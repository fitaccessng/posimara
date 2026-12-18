const TOKEN_KEY = 'posimara-token';
const USER_KEY = 'posimara-user';
const SESSION_EXPIRED_EVENT = 'posimara:session-expired';

const API_BLOCKER_MESSAGES = {
  BACHS_CREDENTIALS_NOT_CONFIGURED: 'The server needs valid Bachs credentials.',
  BACHS_WEBHOOK_SECRET_NOT_CONFIGURED: 'The server needs the Bachs webhook signing secret.',
  CONNECTED_ACCOUNT_NOT_READY: 'Finish Bachs account provisioning and onboarding in Payment settings.',
  NGN_CARD_COLLECTION_NOT_CONFIRMED: 'Bachs must confirm active NGN card collection for this account.',
  PUBLIC_APP_URL_NOT_CONFIGURED: 'The administrator must set PUBLIC_APP_URL to the app public address and restart the server.',
  BACHS_CONNECT_PLATFORM_NOT_CONFIRMED: 'The administrator must confirm Bachs Connect is active before enabling live checkout.',
  BACHS_CHECKOUT_EXPIRY_NOT_CONFIRMED: 'The administrator must verify Bachs checkout expiry compatibility before enabling live checkout.',
  BACHS_LIVE_ENVIRONMENT_REQUIRED_FOR_PRODUCTION: 'Production checkout requires Bachs live mode.',
  BACHS_LIVE_MODE_REQUIRED: 'Live Bachs credentials are required for production checkout.',
  BACHS_SANDBOX_ONLY_OUTSIDE_PRODUCTION: 'Use Bachs sandbox credentials outside production.',
};

export function describeApiBlockers(blockers) {
  if (!Array.isArray(blockers) || blockers.length === 0) return '';
  return [...new Set(blockers)]
    .map((blocker) => API_BLOCKER_MESSAGES[blocker] || `Resolve the ${String(blocker).replaceAll('_', ' ').toLowerCase()} setup requirement.`)
    .join(' ');
}

export function getSessionToken() {
  return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY);
}

export function saveSession(token, remember = false) {
  clearSession();
  const storage = remember ? localStorage : sessionStorage;
  storage.setItem(TOKEN_KEY, token);
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
  clearCachedUser();
}

export function clearCachedUser() {
  localStorage.removeItem(USER_KEY);
  sessionStorage.removeItem(USER_KEY);
}

export async function apiRequest(path, options = {}) {
  const apiPath = path.startsWith('/api/')
    ? path
    : `/api${path.startsWith('/') ? path : `/${path}`}`;
  const headers = new Headers(options.headers);
  const token = getSessionToken();
  const method = (options.method || 'GET').toUpperCase();
  const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  const isPaymentStatusPoll = method === 'GET' && (
    /\/qr-payments\/[^/?]+$/.test(apiPath)
    || /\/public\/qr-payments\/[^/?]+$/.test(apiPath)
  );

  headers.set('Accept', 'application/json');
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response;
  try {
    response = await fetch(apiPath, { ...options, headers });
  } catch (cause) {
    if (!options.suppressFeedback && (isMutation || !isPaymentStatusPoll) && cause.name !== 'AbortError') {
      window.dispatchEvent(new CustomEvent('posimara:feedback', {
        detail: {
          type: 'error',
          title: 'Unable to reach the server',
          message: cause.message || 'Check your connection and try again.',
        },
      }));
    }
    throw cause;
  }
  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json') ? await response.json() : null;

  if (response.status === 401 && token) {
    clearSession();
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  if (!response.ok) {
    const setupDetails = describeApiBlockers(payload?.blockers);
    const defaultMessage = payload?.code === 'BACHS_NOT_CONFIGURED'
      ? 'Bachs checkout is not configured. Contact the system administrator.'
      : `Request failed (${response.status})`;
    const message = payload?.message || defaultMessage;
    const isPlanCheckout = apiPath === '/api/business/subscription/checkout';
    const supportDetails = isPlanCheckout && payload?.code?.startsWith('BACHS_PROVIDER_REJECTED_')
      ? ` Support code: ${payload.code}${payload.requestId ? ` (request ${payload.requestId})` : ''}.`
      : '';
    const error = new Error(`${message}${setupDetails ? ` ${setupDetails}` : ''}${supportDetails}`);
    error.status = response.status;
    error.code = payload?.code;
    error.payload = payload;
    const expectedMissingSubscription = response.status === 404 && apiPath === '/api/business/subscription';
    if (!options.suppressFeedback && (isMutation || !isPaymentStatusPoll) && response.status !== 401 && !expectedMissingSubscription) {
      window.dispatchEvent(new CustomEvent('posimara:feedback', {
        detail: { type: 'error', title: 'Unable to complete that action', message: error.message },
      }));
    }
    throw error;
  }

  if (isMutation) {
    window.dispatchEvent(new CustomEvent('posimara:feedback', {
      detail: {
        type: 'success',
        title: 'Changes saved',
        message: payload?.message || 'Your changes have been saved successfully.',
      },
    }));
  }

  return payload;
}

export { SESSION_EXPIRED_EVENT };
