import { useCallback, useEffect, useRef, useState } from 'react';
import { ConfirmContext } from './useConfirm.js';
import './confirmation-modal.css';

export function ConfirmProvider({ children }) {
  const [dialog, setDialog] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const pendingRef = useRef(null);

  const confirm = useCallback((options) => new Promise((resolve) => {
    pendingRef.current?.(false);
    pendingRef.current = resolve;
    setDialog({
      title: options.title,
      message: options.message,
      confirmLabel: options.confirmLabel || 'Confirm',
      danger: Boolean(options.danger),
    });
  }), []);

  const close = useCallback((accepted) => {
    const resolve = pendingRef.current;
    pendingRef.current = null;
    setDialog(null);
    resolve?.(accepted);
  }, []);

  useEffect(() => {
    if (!dialog) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') close(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dialog, close]);

  useEffect(() => {
    const showFeedback = (event) => setFeedback(event.detail);
    window.addEventListener('posimara:feedback', showFeedback);
    return () => window.removeEventListener('posimara:feedback', showFeedback);
  }, []);

  useEffect(() => () => pendingRef.current?.(false), []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {dialog && (
        <div className="im-confirm-backdrop">
          <section className="im-confirm-dialog" role="alertdialog" aria-modal="true" aria-labelledby="im-confirm-title" aria-describedby="im-confirm-message">
            <span className="im-confirm-mark" aria-hidden="true">{dialog.danger ? '!' : '?'}</span>
            <div>
              <p className="im-confirm-eyebrow">Please confirm</p>
              <h2 id="im-confirm-title">{dialog.title}</h2>
              <p id="im-confirm-message">{dialog.message}</p>
            </div>
            <div className="im-confirm-actions">
              <button type="button" className="im-confirm-cancel" onClick={() => close(false)}>Cancel</button>
              <button
                type="button"
                autoFocus
                className={dialog.danger ? 'im-confirm-accept is-danger' : 'im-confirm-accept'}
                onClick={() => close(true)}
              >
                {dialog.confirmLabel}
              </button>
            </div>
          </section>
        </div>
      )}
      {feedback && (
        <div className="im-feedback-backdrop">
          <section className={`im-feedback-dialog is-${feedback.type}`} role="alertdialog" aria-modal="true" aria-labelledby="im-feedback-title" aria-describedby="im-feedback-message">
            <span className="im-feedback-mark" aria-hidden="true">{feedback.type === 'success' ? '✓' : '!'}</span>
            <div className="im-feedback-copy">
              <p className="im-confirm-eyebrow">{feedback.type === 'success' ? 'Completed' : 'Action needed'}</p>
              <h2 id="im-feedback-title">{feedback.title}</h2>
              <p id="im-feedback-message">{feedback.message}</p>
            </div>
            <div className="im-confirm-actions">
              <button type="button" className="im-confirm-accept" autoFocus onClick={() => setFeedback(null)}>Continue</button>
            </div>
          </section>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}
