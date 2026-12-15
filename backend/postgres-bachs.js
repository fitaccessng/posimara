'use strict';

const dns = require('node:dns/promises');
const https = require('node:https');
const net = require('node:net');
const {
  createHash,
  createHmac,
  randomUUID,
  timingSafeEqual,
} = require('node:crypto');
const { createPinnedHttpsLookup } = require('./pinned-https-lookup');

const MAX_ATTEMPTS = 8;
const RETRY_BASE_MS = 30 * 1000;
const RETRY_MAX_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8000;
const WEBHOOK_MAX_AGE_SECONDS = 5 * 60;

function isPublicAddress(address) {
  const version = net.isIP(address);
  if (version === 4) {
    const octets = address.split('.').map(Number);
    const value = (((octets[0] * 256 + octets[1]) * 256 + octets[2]) * 256 + octets[3]) >>> 0;
    const inRange = (network, prefix) => {
      const base = network.split('.').map(Number);
      const baseValue = (((base[0] * 256 + base[1]) * 256 + base[2]) * 256 + base[3]) >>> 0;
      const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
      return (value & mask) === (baseValue & mask);
    };
    return ![
      ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
      ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
      ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
      ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
    ].some(([network, prefix]) => inRange(network, prefix));
  }
  if (version !== 6) return false;
  // Provider traffic is restricted to globally routable unicast, not mapped/transition ranges.
  const groups = address.toLowerCase().split(':');
  const first = parseInt(groups[0] || '0', 16);
  if ((first & 0xe000) !== 0x2000) return false;
  if (first === 0x2001) {
    const second = parseInt(groups[1] || '0', 16);
    if (second <= 0x01ff || second === 0x0db8) return false;
  }
  return first !== 0x2002;
}

function getConfiguration(env) {
  const environment = String(env.BACHS_ENV || '').trim().toLowerCase();
  const secretKey = String(env.BACHS_SECRET_KEY || '').trim();
  const expectedPrefix = environment === 'sandbox' ? 'sk_sandbox_' : environment === 'live' ? 'sk_live_' : null;
  if (!expectedPrefix || !secretKey.startsWith(expectedPrefix) || secretKey.length <= expectedPrefix.length) {
    return { configured: false, code: 'BACHS_CREDENTIALS_NOT_CONFIGURED' };
  }
  return {
    configured: true,
    environment,
    secretKey,
    baseUrl: environment === 'sandbox' ? 'https://sandbox-api.bachs.io' : 'https://api.bachs.io',
  };
}

function safeErrorCode(error) {
  return /^[A-Z0-9_]{1,60}$/.test(error?.code || '') ? error.code : 'BACHS_REQUEST_FAILED';
}

function nativeRequest(url, headers, pinnedAddress, { method, body, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const request = https.request(url, {
      method,
      headers,
      servername: url.hostname,
      lookup: createPinnedHttpsLookup(pinnedAddress),
    }, (response) => {
      let received = 0;
      const chunks = [];
      response.on('data', (chunk) => {
        received += chunk.length;
        if (received > 64 * 1024) response.destroy(new Error('response too large'));
        else chunks.push(chunk);
      });
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let responseBody = null;
        try { responseBody = text ? JSON.parse(text) : null; } catch { /* Invalid provider JSON is handled by caller. */ }
        resolve({ statusCode: response.statusCode || 0, body: responseBody });
      });
      response.on('error', () => reject(Object.assign(new Error('Bachs request failed.'), { code: 'BACHS_REQUEST_FAILED' })));
    });
    request.setTimeout(timeoutMs, () => request.destroy(Object.assign(new Error('timeout'), { code: 'BACHS_TIMEOUT' })));
    request.on('error', (error) => reject(Object.assign(new Error('Bachs request failed.'), {
      code: error.code === 'BACHS_TIMEOUT' ? 'BACHS_TIMEOUT' : 'BACHS_REQUEST_FAILED',
    })));
    request.end(body ? JSON.stringify(body) : undefined);
  });
}

function createPostgresBachsService({ database, env = process.env, dependencies = {} } = {}) {
  if (!database || typeof database.query !== 'function') throw new TypeError('A PostgreSQL database is required.');
  let resolveHost = dependencies.resolveHost
    || ((hostname) => dns.lookup(hostname, { all: true, verbatim: true }));
  let transport = dependencies.transport || null;
  let timer = null;
  let drainActive = false;

  function configure(next = {}) {
    resolveHost = next.resolveHost || ((hostname) => dns.lookup(hostname, { all: true, verbatim: true }));
    transport = next.transport || null;
  }

  async function request(configuration, method, pathname, body = null, idempotencyKey = null) {
    if (env.NODE_ENV === 'test' && !transport) {
      throw Object.assign(new Error('A mocked Bachs transport is required in tests.'), {
        code: 'BACHS_TEST_TRANSPORT_REQUIRED',
      });
    }
    if (typeof pathname !== 'string' || !pathname.startsWith('/') || pathname.startsWith('//')) {
      throw Object.assign(new Error('Invalid Bachs API path.'), { code: 'INVALID_URL' });
    }
    const url = new URL(pathname.replace(/^\/+/, ''), `${configuration.baseUrl}/`);
    if (url.protocol !== 'https:' || url.origin !== configuration.baseUrl) {
      throw Object.assign(new Error('Invalid Bachs API URL.'), { code: 'INVALID_URL' });
    }
    let addresses;
    try { addresses = await resolveHost(url.hostname); } catch {
      throw Object.assign(new Error('Bachs API host could not be resolved.'), { code: 'BACHS_DNS_FAILURE' });
    }
    if (!Array.isArray(addresses) || addresses.length === 0
      || addresses.some((entry) => !entry || !isPublicAddress(entry.address))) {
      throw Object.assign(new Error('Bachs API host resolved to a private or reserved address.'), { code: 'BACHS_DNS_BLOCKED' });
    }
    const headers = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${configuration.secretKey}`,
      'User-Agent': 'POS.IMARA-Bachs-Connect/1.0',
    };
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    let response;
    try {
      response = transport
        ? await transport({ url, headers, method, body, timeoutMs: REQUEST_TIMEOUT_MS, pinnedAddress: addresses[0].address })
        : await nativeRequest(url, headers, addresses[0].address, { method, body, timeoutMs: REQUEST_TIMEOUT_MS });
    } catch (error) {
      if (error?.code && /^[A-Z0-9_]{1,60}$/.test(error.code)) throw error;
      throw Object.assign(new Error('Bachs request failed.'), { code: 'BACHS_REQUEST_FAILED' });
    }
    const statusCode = Number(response?.statusCode);
    if (!Number.isInteger(statusCode) || statusCode < 200 || statusCode >= 300) {
      throw Object.assign(new Error('Bachs rejected the request.'), {
        code: 'BACHS_PROVIDER_REJECTED',
        statusCode: Number.isInteger(statusCode) ? statusCode : null,
      });
    }
    return response.body || null;
  }

  async function provision(row) {
    const configuration = getConfiguration(env);
    if (!configuration.configured) {
      await database.query(
        `UPDATE bachs_business_accounts SET last_error_code=$1,updated_at=CURRENT_TIMESTAMP
         WHERE business_id=$2 AND account_id IS NULL`,
        [configuration.code, row.business_id],
      );
      return 'blocked';
    }
    const result = await database.query('SELECT name,email FROM businesses WHERE id=$1', [row.business_id]);
    const business = result.rows[0];
    if (!business) throw Object.assign(new Error('Business not found.'), { code: 'BUSINESS_NOT_FOUND' });
    if (typeof business.email !== 'string' || !business.email.trim()) {
      throw Object.assign(new Error('Bachs requires a contact email.'), { code: 'BACHS_CONTACT_EMAIL_REQUIRED' });
    }
    const response = await request(configuration, 'POST', '/v1/accounts', {
      contact_email: business.email.trim(),
      display_name: business.name,
      country: 'NG',
      entity_type: 'company',
      configuration: {
        merchant: { capabilities: {
          ngn_card_collection: { requested: true },
          bank_transfer: { requested: true },
        } },
        recipient: { capabilities: { payouts: { requested: true } } },
      },
    }, row.idempotency_key);
    const account = response?.data && typeof response.data === 'object' ? response.data : response;
    if (typeof account?.id !== 'string' || !/^acct_[A-Za-z0-9_-]{1,120}$/.test(account.id)) {
      throw Object.assign(new Error('Invalid Bachs connected-account response.'), { code: 'BACHS_INVALID_ACCOUNT_RESPONSE' });
    }
    const capabilities = {};
    if (account.capabilities && typeof account.capabilities === 'object' && !Array.isArray(account.capabilities)) {
      for (const [name, capability] of Object.entries(account.capabilities)) {
        if (!capability || typeof capability !== 'object' || Array.isArray(capability)) continue;
        capabilities[name] = {
          status: typeof capability.status === 'string' ? capability.status : 'unconfirmed',
          ...(typeof capability.requested === 'boolean' ? { requested: capability.requested } : {}),
          confirmed: false,
        };
      }
    }
    await database.query(
      `UPDATE bachs_business_accounts
       SET account_id=$1,status='active',capabilities_json=$2,last_error_code=NULL,updated_at=CURRENT_TIMESTAMP
       WHERE business_id=$3 AND idempotency_key=$4 AND account_id IS NULL`,
      [account.id, JSON.stringify(capabilities), row.business_id, row.idempotency_key],
    );
    return 'succeeded';
  }

  async function drain({ limit = 20 } = {}) {
    if (drainActive) return { processed: 0, succeeded: 0, failed: 0, blocked: 0, busy: true };
    drainActive = true;
    const counts = { processed: 0, succeeded: 0, failed: 0, blocked: 0 };
    try {
      if (env.NODE_ENV === 'test' && !transport) {
        const blocked = await database.query(
          `UPDATE bachs_business_accounts SET last_error_code='BACHS_TEST_TRANSPORT_REQUIRED',
           updated_at=CURRENT_TIMESTAMP
           WHERE account_id IS NULL AND status='pending' AND next_attempt_at<=CURRENT_TIMESTAMP
           RETURNING business_id`,
        );
        counts.blocked = blocked.rowCount ?? blocked.rows.length;
        return counts;
      }
      const configuration = getConfiguration(env);
      if (!configuration.configured) {
        const blocked = await database.query(
          `UPDATE bachs_business_accounts SET last_error_code=$1,updated_at=CURRENT_TIMESTAMP
           WHERE account_id IS NULL AND status='pending' AND next_attempt_at<=CURRENT_TIMESTAMP
           RETURNING business_id`,
          [configuration.code],
        );
        counts.blocked = blocked.rowCount ?? blocked.rows.length;
        return counts;
      }
      await database.query(
        `UPDATE bachs_business_accounts
         SET status=CASE WHEN attempts >= $1 THEN 'failed' ELSE 'pending' END,
             last_error_code=CASE WHEN attempts >= $1 THEN 'WORKER_INTERRUPTED' ELSE last_error_code END,
             updated_at=CURRENT_TIMESTAMP
         WHERE status='processing' AND updated_at < CURRENT_TIMESTAMP - INTERVAL '2 minutes'`,
        [MAX_ATTEMPTS],
      );
      const batchLimit = Math.min(Math.max(Number(limit) || 1, 1), 100);
      for (let i = 0; i < batchLimit; i += 1) {
        const claim = await database.query(
          `WITH candidate AS (
             SELECT business_id FROM bachs_business_accounts
             WHERE account_id IS NULL AND status='pending' AND next_attempt_at<=CURRENT_TIMESTAMP
             ORDER BY updated_at,business_id LIMIT 1 FOR UPDATE SKIP LOCKED
           )
           UPDATE bachs_business_accounts a
           SET status='processing',attempts=a.attempts+1,updated_at=CURRENT_TIMESTAMP
           FROM candidate c WHERE a.business_id=c.business_id
           RETURNING a.business_id,a.idempotency_key,a.attempts`,
        );
        const row = claim.rows[0];
        if (!row) break;
        counts.processed += 1;
        try {
          const result = await provision(row);
          if (result === 'blocked') {
            await database.query(
              `UPDATE bachs_business_accounts SET status='pending',updated_at=CURRENT_TIMESTAMP
               WHERE business_id=$1 AND status='processing'`,
              [row.business_id],
            );
            counts.blocked += 1;
          } else {
            counts.succeeded += 1;
          }
        } catch (error) {
          const delay = Math.min(RETRY_BASE_MS * (2 ** (row.attempts - 1)), RETRY_MAX_MS);
          const nextAttempt = new Date(Date.now() + delay);
          await database.query(
            `UPDATE bachs_business_accounts
             SET status=$1,last_error_code=$2,next_attempt_at=$3,updated_at=CURRENT_TIMESTAMP
             WHERE business_id=$4 AND account_id IS NULL`,
            [row.attempts >= MAX_ATTEMPTS ? 'failed' : 'pending', safeErrorCode(error), nextAttempt, row.business_id],
          );
          counts.failed += 1;
        }
      }
      return counts;
    } finally {
      drainActive = false;
    }
  }

  async function status(businessId) {
    const result = await database.query(
      `SELECT status,account_id,capabilities_json,attempts,last_error_code,onboarding_status
       FROM bachs_business_accounts WHERE business_id=$1`,
      [businessId],
    );
    const account = result.rows[0] || null;
    const configuration = getConfiguration(env);
    let capabilities = {};
    try { capabilities = JSON.parse(account?.capabilities_json || '{}'); } catch { capabilities = {}; }
    const capabilityState = (name) => {
      const item = capabilities[name] && typeof capabilities[name] === 'object' ? capabilities[name] : {};
      return { status: item.status || 'unconfirmed', confirmed: item.confirmed === true };
    };
    const merchantCapabilities = {
      ngn_card_collection: capabilityState('ngn_card_collection'),
      bank_transfer: capabilityState('bank_transfer'),
    };
    const liveReady = Boolean(configuration.configured && configuration.environment === 'live'
      && account?.account_id && merchantCapabilities.ngn_card_collection.confirmed
      && merchantCapabilities.ngn_card_collection.status === 'active'
      && ['submitted', 'complete'].includes(account.onboarding_status)
      && String(env.BACHS_WEBHOOK_SECRET || '').trim()
      && String(env.PUBLIC_APP_URL || env.APP_URL || '').trim()
      && String(env.BACHS_CONNECT_PLATFORM_ACTIVE || '').toLowerCase() === 'true'
      && String(env.BACHS_CHECKOUT_EXPIRY_COMPATIBLE || '').toLowerCase() === 'true');
    let message = configuration.configured ? 'Connected account is not ready for live collection.' : 'Bachs is not configured on this server.';
    if (configuration.configured && !account?.account_id) {
      message = `Connected-account provisioning is ${account?.status || 'not_started'}.`;
    } else if (liveReady) {
      message = 'Bachs live collection is ready.';
    }
    return {
      configured: Boolean(configuration.configured),
      provisioningStatus: account?.status || 'not_started',
      accountStatus: account?.account_id ? account.status : null,
      accountId: account?.account_id || null,
      collectionReady: liveReady,
      payoutsReady: false,
      merchantCapabilities,
      onboardingRequired: !account?.account_id || !['submitted', 'complete'].includes(account.onboarding_status),
      message,
      ...(account ? {
        attempts: account.attempts,
        lastProvisioningError: account.last_error_code || null,
        onboardingStatus: account.onboarding_status || 'not_started',
      } : {}),
    };
  }

  async function retry(businessId) {
    return database.query(
      `UPDATE bachs_business_accounts
       SET status='pending',attempts=0,next_attempt_at=CURRENT_TIMESTAMP,last_error_code=NULL,updated_at=CURRENT_TIMESTAMP
       WHERE business_id=$1 AND account_id IS NULL AND status IN ('pending','failed')
       RETURNING business_id`,
      [businessId],
    );
  }

  async function createOnboardingLink(businessId) {
    const configuration = getConfiguration(env);
    if (!configuration.configured) {
      throw Object.assign(new Error('Bachs is not configured.'), { code: configuration.code });
    }
    const appUrl = String(env.PUBLIC_APP_URL || env.APP_URL || '').trim();
    let returnUrl;
    try {
      const parsed = new URL(appUrl);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error();
      if (parsed.search || parsed.hash) throw new Error();
      const base = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
      returnUrl = `${base}/settings/payments?bachs=complete`;
    } catch {
      throw Object.assign(new Error('Public application URL is not configured.'), { code: 'PUBLIC_APP_URL_NOT_CONFIGURED' });
    }
    const result = await database.query(
      `SELECT account_id,onboarding_status FROM bachs_business_accounts WHERE business_id=$1`,
      [businessId],
    );
    const account = result.rows[0];
    if (!account?.account_id) {
      throw Object.assign(new Error('Connected account is still being provisioned.'), { code: 'CONNECTED_ACCOUNT_NOT_READY' });
    }
    const body = await request(configuration, 'POST',
      `/v1/accounts/${encodeURIComponent(account.account_id)}/account-links`,
      {
        return_url: returnUrl,
        refresh_url: `${new URL(appUrl).origin}${new URL(appUrl).pathname.replace(/\/+$/, '')}/settings/payments?bachs=refresh`,
        type: 'onboarding',
      },
      `bachs-onboarding-${randomUUID()}`);
    const link = body?.data && typeof body.data === 'object' ? body.data : body;
    let parsed;
    try { parsed = new URL(link?.url || link?.account_link?.url); } catch { parsed = null; }
    if (!parsed || parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      throw Object.assign(new Error('Invalid secure Bachs onboarding URL.'), { code: 'BACHS_INVALID_LINK_RESPONSE' });
    }
    await database.query(
      `UPDATE bachs_business_accounts
       SET onboarding_status=CASE WHEN onboarding_status='submitted' THEN onboarding_status ELSE 'link_issued' END,
           updated_at=CURRENT_TIMESTAMP WHERE business_id=$1 AND account_id=$2`,
      [businessId, account.account_id],
    );
    return { url: parsed.toString(), ...(typeof link.expires_at === 'string' ? { expiresAt: link.expires_at } : {}) };
  }

  async function createSubscriptionCheckout({ purchase, businessId, planId, billingCycle, appUrl }) {
    const configuration = getConfiguration(env);
    if (!configuration.configured) {
      throw Object.assign(new Error('Bachs is not configured.'), { code: configuration.code });
    }
    const normalizedAppUrl = new URL(appUrl);
    if (normalizedAppUrl.protocol !== 'https:' || normalizedAppUrl.username || normalizedAppUrl.password
      || normalizedAppUrl.search || normalizedAppUrl.hash) {
      throw Object.assign(new Error('Public application URL is invalid.'), { code: 'PUBLIC_APP_URL_NOT_CONFIGURED' });
    }
    const appBaseUrl = `${normalizedAppUrl.origin}${normalizedAppUrl.pathname.replace(/\/+$/, '')}`;
    const body = await request(configuration, 'POST', '/v1/checkout-sessions', {
      pricing: {
        amount: (Number(purchase.amount) / 100).toFixed(2),
        currency: purchase.currency,
      },
      reference: purchase.external_reference,
      metadata: {
        posimara_subscription_purchase_id: purchase.id,
        posimara_business_id: businessId,
        posimara_plan_id: planId,
        posimara_billing_cycle: billingCycle,
      },
      success_url: `${appBaseUrl}/subscription?payment=success&reference=${encodeURIComponent(purchase.external_reference)}`,
      cancel_url: `${appBaseUrl}/subscription?payment=cancelled&reference=${encodeURIComponent(purchase.external_reference)}`,
    }, `bachs-subscription-${purchase.id}`);
    const session = body?.data && typeof body.data === 'object' ? body.data : body;
    const checkoutId = session?.checkout_id;
    let checkoutUrl;
    try { checkoutUrl = new URL(session?.checkout_url); } catch { checkoutUrl = null; }
    const expiryMs = typeof session?.expires_at === 'string' ? Date.parse(session.expires_at) : NaN;
    const expiresAt = Number.isFinite(expiryMs) ? Math.floor(expiryMs / 1000) : null;
    if (typeof checkoutId !== 'string' || checkoutId.length === 0 || checkoutId.length > 200
      || !checkoutUrl || checkoutUrl.protocol !== 'https:'
      || checkoutUrl.username || checkoutUrl.password
      || (configuration.environment === 'live'
        && (String(env.BACHS_CHECKOUT_EXPIRY_COMPATIBLE || '').toLowerCase() !== 'true'
          || !expiresAt || expiresAt <= Math.floor(Date.now() / 1000)))) {
      throw Object.assign(new Error('Bachs did not return a valid hosted checkout.'), {
        code: 'BACHS_INVALID_CHECKOUT_RESPONSE',
      });
    }
    return {
      checkoutId,
      checkoutUrl: checkoutUrl.toString(),
      checkoutExpiresAt: expiresAt,
    };
  }

  function verifyWebhookSignature(headers, rawBody) {
    if (!Buffer.isBuffer(rawBody) || rawBody.length > 1024 * 1024) return false;
    const secret = String(env.BACHS_WEBHOOK_SECRET || '').trim();
    if (!secret) return false;
    const getHeader = (name) => {
      if (typeof headers?.get === 'function') return headers.get(name) || '';
      const key = Object.keys(headers || {}).find((item) => item.toLowerCase() === name.toLowerCase());
      return key ? String(headers[key] || '') : '';
    };
    const v2 = getHeader('X-Bachs-Signature-V2');
    let timestamp;
    let signatures = [];
    if (v2) {
      const fields = v2.split(',').map((field) => field.trim());
      timestamp = fields.find((field) => field.startsWith('t='))?.slice(2);
      signatures = fields.filter((field) => field.startsWith('v1=')).map((field) => field.slice(3));
    } else {
      timestamp = getHeader('X-Bachs-Timestamp');
      signatures = getHeader('X-Bachs-Signature').split(',')
        .map((signature) => signature.trim().replace(/^sha256=/i, ''));
    }
    if (!/^\d{1,12}$/.test(timestamp || '') || !signatures.length
      || signatures.some((signature) => !/^[a-f0-9]{64}$/i.test(signature))) return false;
    const seconds = Number(timestamp);
    if (!Number.isSafeInteger(seconds)
      || Math.abs(Math.floor(Date.now() / 1000) - seconds) > WEBHOOK_MAX_AGE_SECONDS) return false;
    const expected = createHmac('sha256', secret)
      .update(timestamp).update('.').update(rawBody).digest();
    return signatures.some((signature) => {
      const received = Buffer.from(signature, 'hex');
      return received.length === expected.length && timingSafeEqual(received, expected);
    });
  }

  const providerAmountToMinorUnits = (value) => {
    if (typeof value !== 'string' || !/^\d{1,12}(?:\.\d{1,2})?$/.test(value)) return null;
    const [whole, fraction = ''] = value.split('.');
    const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    return Number.isSafeInteger(amount) ? amount : null;
  };

  async function handleWebhook({ headers, rawBody, event } = {}) {
    const configuration = getConfiguration(env);
    if (!configuration.configured || !String(env.BACHS_WEBHOOK_SECRET || '').trim()) {
      return { status: 503, body: { code: 'BACHS_WEBHOOK_NOT_CONFIGURED', message: 'Bachs webhook verification is not configured.' } };
    }
    if (!verifyWebhookSignature(headers, rawBody)) {
      return { status: 401, body: { code: 'INVALID_BACHS_SIGNATURE', message: 'Webhook signature is invalid or expired.' } };
    }
    const eventId = event?.id || event?.event_id;
    const eventType = event?.type || event?.event_type;
    const data = event?.data && typeof event.data === 'object'
      ? (event.data.object && typeof event.data.object === 'object' ? event.data.object : event.data)
      : null;
    if (typeof eventId !== 'string' || !eventId || eventId.length > 200
      || typeof eventType !== 'string' || !data
      || (event?.event_source && !['connect', 'all'].includes(event.event_source))) {
      return { status: 400, body: { code: 'INVALID_BACHS_EVENT', message: 'Webhook event payload is invalid.' } };
    }

    const payloadHash = createHash('sha256').update(rawBody).digest('hex');
    const accountValue = event.account;
    const accountFromEvent = typeof accountValue === 'string' ? accountValue
      : accountValue && typeof accountValue.id === 'string' ? accountValue.id
        : typeof event.organization_id === 'string' ? event.organization_id : null;
    const nestedAccount = data.account;
    const nestedAccountId = typeof nestedAccount === 'string' ? nestedAccount
      : nestedAccount && typeof nestedAccount.id === 'string' ? nestedAccount.id : null;
    const connectedAccountId = event.account_id || event.connected_account_id
      || data.account_id || accountFromEvent;

    try {
      const result = await database.transaction(async (tx) => {
        const seen = await tx.query(
          'SELECT payload_hash FROM bachs_webhook_events WHERE event_id=$1',
          [eventId],
        );
        if (seen.rows[0]) {
          return seen.rows[0].payload_hash === payloadHash
            ? { duplicate: true }
            : { error: 'event_id_reused' };
        }
        const saveEvent = () => tx.query(
          'INSERT INTO bachs_webhook_events (event_id,payload_hash,event_type) VALUES ($1,$2,$3)',
          [eventId, payloadHash, eventType],
        );

        if (eventType === 'account.updated' || eventType === 'capability.updated') {
          if (typeof connectedAccountId !== 'string'
            || !/^acct_[A-Za-z0-9_-]{1,120}$/.test(connectedAccountId)) {
            return { error: 'invalid_account' };
          }
          if (nestedAccountId && nestedAccountId !== connectedAccountId) return { error: 'account_mismatch' };
          const accountResult = await tx.query(
            `SELECT business_id,capabilities_json FROM bachs_business_accounts WHERE account_id=$1 FOR UPDATE`,
            [connectedAccountId],
          );
          const account = accountResult.rows[0];
          if (!account) return { error: 'account_not_found' };
          if (eventType === 'account.updated') {
            if (!Array.isArray(data.outstanding)
              || data.outstanding.some((item) => typeof item !== 'string')) return { error: 'invalid_account_event' };
            const onboardingStatus = data.outstanding.length === 0 ? 'submitted' : 'in_progress';
            await tx.query(
              `UPDATE bachs_business_accounts SET onboarding_status=$1,updated_at=CURRENT_TIMESTAMP
               WHERE business_id=$2 AND account_id=$3`,
              [onboardingStatus, account.business_id, connectedAccountId],
            );
          } else {
            const capabilityName = data.capability;
            const capabilityStatus = data.status;
            if (typeof capabilityName !== 'string' || !/^[a-z][a-z0-9_]{0,80}$/.test(capabilityName)
              || !['active', 'restricted', 'pending', 'unrequested', 'unsupported'].includes(capabilityStatus)) {
              return { error: 'invalid_capability_event' };
            }
            let capabilities = account.capabilities_json || {};
            if (typeof capabilities === 'string') {
              try { capabilities = JSON.parse(capabilities); } catch { capabilities = {}; }
            }
            if (!capabilities || typeof capabilities !== 'object' || Array.isArray(capabilities)) capabilities = {};
            const previous = capabilities[capabilityName] && typeof capabilities[capabilityName] === 'object'
              ? capabilities[capabilityName] : {};
            capabilities[capabilityName] = {
              ...previous,
              status: capabilityStatus,
              ...(typeof data.requested === 'boolean' ? { requested: data.requested } : {}),
              confirmed: true,
            };
            await tx.query(
              `UPDATE bachs_business_accounts SET capabilities_json=$1,updated_at=CURRENT_TIMESTAMP
               WHERE business_id=$2 AND account_id=$3`,
              [JSON.stringify(capabilities), account.business_id, connectedAccountId],
            );
          }
          await saveEvent();
          return { updated: true };
        }

        if (eventType === 'checkout.completed' || eventType === 'collection.succeeded') {
          const checkoutId = data.checkout_id || data.checkout_session_id || data.id;
          if (typeof checkoutId !== 'string') return { error: 'invalid_checkout_event' };
          const purchaseResult = await tx.query(
            `SELECT id,business_id,plan_id,amount,currency,status FROM subscription_purchases
             WHERE checkout_id=$1 FOR UPDATE`,
            [checkoutId],
          );
          const purchase = purchaseResult.rows[0];
          if (!purchase) {
            await saveEvent();
            return { ignored: true };
          }
          const platformAccountId = String(env.BACHS_PLATFORM_ACCOUNT_ID || '').trim();
          if (platformAccountId && connectedAccountId !== platformAccountId) return { error: 'account_mismatch' };
          if (data.amount === undefined
            || providerAmountToMinorUnits(data.amount) !== Number(purchase.amount)
            || String(data.currency || '').toUpperCase() !== String(purchase.currency || '').toUpperCase()) {
            return { error: 'amount_or_currency_mismatch' };
          }
          const collectionSucceeded = eventType === 'collection.succeeded'
            || data.status === 'SUCCEEDED'
            || data.collection?.status === 'succeeded'
            || data.collection_status === 'succeeded'
            || data.collection_succeeded === true;
          const paymentPaid = eventType === 'checkout.completed' && data.payment_status === 'paid';
          if (!collectionSucceeded && !paymentPaid) {
            await saveEvent();
            return { ignored: true };
          }
          if (purchase.status !== 'pending') {
            await saveEvent();
            return { duplicate: true };
          }
          await tx.query(
            `UPDATE subscription_purchases SET status='paid',external_reference=$1,updated_at=CURRENT_TIMESTAMP
             WHERE id=$2 AND status='pending'`,
            [checkoutId, purchase.id],
          );
          await tx.query(
            `UPDATE business_subscriptions
             SET plan_id=$1,status='active',assignment_source='paid',assigned_by=NULL,updated_at=CURRENT_TIMESTAMP
             WHERE business_id=$2`,
            [purchase.plan_id, purchase.business_id],
          );
          await tx.query(
            `INSERT INTO audit_logs (id,business_id,actor_id,action,details)
             VALUES ($1,$2,NULL,'subscription.paid',$3::jsonb)`,
            [randomUUID(), purchase.business_id, JSON.stringify({
              purchaseId: purchase.id, planId: purchase.plan_id, checkoutId,
            })],
          );
          await saveEvent();
          return { activated: true };
        }

        await saveEvent();
        return { ignored: true };
      });
      if (result.error === 'event_id_reused') {
        return { status: 409, body: { code: 'BACHS_EVENT_ID_REUSED', message: 'Event ID was reused with a different payload.' } };
      }
      if (result.error === 'invalid_account' || result.error === 'invalid_account_event'
        || result.error === 'invalid_capability_event' || result.error === 'invalid_checkout_event') {
        return { status: 400, body: { code: 'INVALID_BACHS_EVENT', message: 'Webhook event payload is invalid.' } };
      }
      if (result.error === 'account_not_found') {
        return { status: 404, body: { code: 'BACHS_ACCOUNT_NOT_FOUND', message: 'Connect event does not match a provisioned business account.' } };
      }
      if (result.error === 'account_mismatch') {
        return { status: 409, body: { code: 'BACHS_ACCOUNT_MISMATCH', message: 'Webhook account does not match the expected account.' } };
      }
      if (result.error === 'amount_or_currency_mismatch') {
        return { status: 409, body: { code: 'BACHS_AMOUNT_OR_CURRENCY_MISMATCH', message: 'Provider amount or currency does not match the subscription purchase.' } };
      }
      return {
        status: 200,
        body: {
          received: true,
          duplicate: Boolean(result.duplicate),
          ignored: Boolean(result.ignored),
          activated: Boolean(result.activated),
          updated: Boolean(result.updated),
        },
      };
    } catch {
      return { status: 500, body: { code: 'BACHS_WEBHOOK_PROCESSING_FAILED', message: 'Verified provider event could not be committed; provider retry is safe.' } };
    }
  }

  function start() {
    if (!timer) {
      timer = setInterval(() => {
        drain().catch((error) => console.error('Bachs account provisioning drain failed:', safeErrorCode(error)));
      }, 5000);
      timer.unref?.();
    }
    return timer;
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  return {
    configure,
    drain,
    status,
    retry,
    createOnboardingLink,
    createSubscriptionCheckout,
    handleWebhook,
    start,
    stop,
    getConfiguration: () => getConfiguration(env),
  };
}

module.exports = { createPostgresBachsService, getConfiguration, isPublicAddress };
