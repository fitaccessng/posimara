const CHANNEL_NAME = 'posimara-customer-display';
const SESSION_KEY = 'posimara-customer-display-session';

export function getCustomerDisplaySessionId() {
  let sessionId = sessionStorage.getItem(SESSION_KEY);
  if (!sessionId) {
    sessionId = crypto.randomUUID();
    sessionStorage.setItem(SESSION_KEY, sessionId);
  }
  return sessionId;
}

export function getCustomerDisplayUrl(sessionId = getCustomerDisplaySessionId()) {
  return `/customer-display?session=${encodeURIComponent(sessionId)}`;
}

export function connectCustomerDisplay(onMessage, sessionId) {
  if (!('BroadcastChannel' in window)) return null;

  const channel = new BroadcastChannel(`${CHANNEL_NAME}:${sessionId}`);
  channel.addEventListener('message', (event) => {
    if (event.data?.type === 'customer-display:ready') {
      onMessage({ type: 'ready' });
    } else if (event.data?.type === 'customer-display:update') {
      onMessage({ type: 'update', state: event.data.state });
    }
  });

  return {
    publish(state) {
      channel.postMessage({ type: 'customer-display:update', state });
    },
    announceReady() {
      channel.postMessage({ type: 'customer-display:ready' });
    },
    close() {
      channel.close();
    },
  };
}

export function publishCustomerDisplay(state, sessionId = getCustomerDisplaySessionId()) {
  if (!('BroadcastChannel' in window)) return false;
  const channel = new BroadcastChannel(`${CHANNEL_NAME}:${sessionId}`);
  channel.postMessage({ type: 'customer-display:update', state });
  channel.close();
  return true;
}
