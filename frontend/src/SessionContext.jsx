import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest, clearCachedUser, clearSession, getSessionToken, saveSession, SESSION_EXPIRED_EVENT } from './api.js';
import { SessionContext } from './session-context.js';

export function SessionProvider({ children }) {
  const [session, setSession] = useState(() => {
    return getSessionToken()
      ? { status: 'loading', user: null, error: '' }
      : { status: 'unauthenticated', user: null, error: '' };
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    clearCachedUser();
    const handleSessionExpired = () => {
      if (active) setSession({ status: 'unauthenticated', user: null, error: '' });
    };
    const handleOnline = () => {
      if (getSessionToken()) setAttempt((value) => value + 1);
    };

    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
    window.addEventListener('online', handleOnline);
    const token = getSessionToken();
    if (!token) {
      return () => {
        active = false;
        window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
        window.removeEventListener('online', handleOnline);
      };
    }

    apiRequest('/auth/session')
      .then(({ user }) => {
        if (active) {
          setSession({ status: 'authenticated', user, error: '' });
        }
      })
      .catch((error) => {
        if (!active) return;
        if (!getSessionToken()) {
          setSession({ status: 'unauthenticated', user: null, error: '' });
        } else {
          setSession({ status: 'error', user: null, error: error.message });
        }
      });

    return () => {
      active = false;
      window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
      window.removeEventListener('online', handleOnline);
    };
  }, [attempt]);

  const signIn = useCallback((payload) => {
    if (!payload?.token || !payload?.user) {
      throw new Error('The server response was incomplete. Please try again.');
    }
    saveSession(payload.token, payload.remember);
    setSession({ status: 'authenticated', user: payload.user, error: '' });
  }, []);

  const signOut = useCallback(() => {
    clearSession();
    setSession({ status: 'unauthenticated', user: null, error: '' });
  }, []);

  const retry = useCallback(() => {
    setSession(
      getSessionToken()
        ? { status: 'loading', user: null, error: '' }
        : { status: 'unauthenticated', user: null, error: '' },
    );
    setAttempt((value) => value + 1);
  }, []);
  const value = useMemo(() => ({ ...session, signIn, signOut, retry }), [session, signIn, signOut, retry]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
