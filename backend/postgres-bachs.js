'use strict';

const dns = require('node:dns/promises');
const https = require('node:https');
const net = require('node:net');
const { randomUUID } = require('node:crypto');

const MAX_ATTEMPTS = 8;
const RETRY_BASE_MS = 30 * 1000;
const RETRY_MAX_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 8000;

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
      lookup(hostname, options, callback) {
        const done = typeof options === 'function' ? options : callback;
        done(null, pinnedAddress, net.isIP(pinnedAddress));
      },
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
      && account.onboarding_status === 'complete'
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
      returnUrl = `${parsed.origin}/settings/payments?bachs=complete`;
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
      { return_url: returnUrl, refresh_url: `${new URL(appUrl).origin}/settings/payments?bachs=refresh`, type: 'onboarding' },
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

  return { configure, drain, status, retry, createOnboardingLink, start, stop, getConfiguration };
}

module.exports = { createPostgresBachsService, getConfiguration, isPublicAddress };
