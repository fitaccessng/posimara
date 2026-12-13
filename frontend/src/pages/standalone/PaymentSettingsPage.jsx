import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../api.js';
import { PageStyles } from '../AnalyticsSettingsShared.jsx';
import { currencyOptions } from '../currency-options.js';
import '../settings-pages.css';
import { useConfirm } from '../useConfirm.js';

function formatCurrency(value, currency = 'NGN') {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(Number(value || 0));
  } catch {
    return `${currency} ${Number(value || 0).toFixed(2)}`;
  }
}

function safeBachsUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !(url.hostname === 'bachs.io' || url.hostname.endsWith('.bachs.io'))) {
    throw new Error('Bachs returned an invalid onboarding link. Please try again or contact support.');
  }
  return url.href;
}

const paymentMethodLabels = [
  ['cash', 'Cash', 'Recorded as received when a cash sale is completed.'],
  ['card', 'Card', 'Use an external terminal or a provider checkout that is enabled for this business.'],
  ['transfer', 'Bank transfer', 'Staff must verify the funds before recording a manual transfer as paid.'],
  ['qr', 'QR scan-to-pay', 'Requires an active supported provider; only verified provider events complete payment.'],
];

export function PaymentSettingsPage() {
  const confirm = useConfirm();
  const [account, setAccount] = useState(null);
  const [balance, setBalance] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [transactionsAvailable, setTransactionsAvailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [financeError, setFinanceError] = useState('');
  const [onboarding, setOnboarding] = useState(false);
  const [provisioningRetry, setProvisioningRetry] = useState(false);
  const [paymentMethods, setPaymentMethods] = useState({ cash: true, card: true, transfer: true, qr: true });
  const [paymentMethodsSaving, setPaymentMethodsSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [bankAccounts, setBankAccounts] = useState([]);
  const [bankSaving, setBankSaving] = useState(false);
  const [bankError, setBankError] = useState('');
  const [bankDraft, setBankDraft] = useState({ bankName: '', accountName: '', accountNumber: '', currency: '' });

  const load = useCallback(async (showLoading = false) => {
    if (showLoading) {
      setLoading(true);
      setError('');
      setFinanceError('');
    }
    try {
      const [accountResult, methodsResult, businessResult] = await Promise.all([
        apiRequest('/api/bachs/account'),
        apiRequest('/api/settings/payment-methods'),
        apiRequest('/api/business'),
      ]);
      setAccount(accountResult);
      setPaymentMethods(methodsResult);
      setBankDraft((current) => ({ ...current, currency: current.currency || businessResult.currency || '' }));
      try {
        const bankAccountsResult = await apiRequest('/api/settings/bank-accounts');
        setBankAccounts(Array.isArray(bankAccountsResult) ? bankAccountsResult : []);
        setBankError('');
      } catch (cause) {
        setBankAccounts([]);
        setBankError(cause.message || 'Bank transfer accounts could not be loaded.');
      }

      if (accountResult.accountId && accountResult.configured) {
        const [balanceResult, transactionResult] = await Promise.allSettled([
          apiRequest('/api/bachs/balance'),
          apiRequest('/api/bachs/transactions'),
        ]);
        if (balanceResult.status === 'fulfilled') setBalance(balanceResult.value);
        else setBalance(null);
        if (transactionResult.status === 'fulfilled' && Array.isArray(transactionResult.value)) {
          setTransactions(transactionResult.value);
          setTransactionsAvailable(true);
        } else {
          setTransactions([]);
          setTransactionsAvailable(false);
        }
        const failures = [balanceResult, transactionResult].filter((result) => result.status === 'rejected');
        if (failures.length) setFinanceError('Balance or transaction details are temporarily unavailable. Refresh to try again.');
      } else {
        setBalance(null);
        setTransactions([]);
        setTransactionsAvailable(false);
      }
    } catch (cause) {
      setError(cause.message || 'Payment settings could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void load(); });
    return () => { active = false; };
  }, [load]);

  const beginOnboarding = async () => {
    setOnboarding(true);
    setError('');
    try {
      const result = await apiRequest('/api/bachs/onboarding-link', { method: 'POST' });
      window.location.assign(safeBachsUrl(result.url));
    } catch (cause) {
      setError(cause.message || 'The Bachs onboarding link could not be created.');
      setOnboarding(false);
    }
  };

  const retryProvisioning = async () => {
    setProvisioningRetry(true);
    setError('');
    setMessage('');
    try {
      const result = await apiRequest('/api/payments/bachs/provisioning/retry', { method: 'POST' });
      setMessage(result.message || 'Bachs account provisioning was queued.');
      await load(true);
    } catch (cause) {
      setError(cause.message || 'Bachs account provisioning could not be retried.');
    } finally {
      setProvisioningRetry(false);
    }
  };

  const savePaymentMethods = async (event) => {
    event.preventDefault();
    setPaymentMethodsSaving(true);
    setError('');
    setMessage('');
    try {
      const saved = await apiRequest('/api/settings/payment-methods', {
        method: 'PUT',
        body: JSON.stringify(paymentMethods),
      });
      setPaymentMethods(saved);
      setMessage('Checkout payment methods were updated.');
    } catch (cause) {
      setError(cause.message || 'Payment methods could not be saved.');
    } finally {
      setPaymentMethodsSaving(false);
    }
  };

  const saveBankAccount = async (event) => {
    event.preventDefault();
    setBankSaving(true);
    setBankError('');
    setMessage('');
    try {
      const created = await apiRequest('/api/settings/bank-accounts', {
        method: 'POST',
        body: JSON.stringify(bankDraft),
      });
      setBankAccounts((current) => [created, ...current]);
      setBankDraft((current) => ({ ...current, bankName: '', accountName: '', accountNumber: '' }));
      setMessage('Bank transfer destination added.');
    } catch (cause) {
      setBankError(cause.message || 'Bank transfer destination could not be saved.');
    } finally {
      setBankSaving(false);
    }
  };

  const removeBankAccount = async (bankAccount) => {
    if (!await confirm({
      title: 'Remove transfer account?',
      message: `Remove ${bankAccount.bankName} ending in ${bankAccount.accountNumberLast4} from customer transfer instructions?`,
      confirmLabel: 'Remove account',
    })) return;
    setBankError('');
    try {
      await apiRequest(`/api/settings/bank-accounts/${encodeURIComponent(bankAccount.id)}`, { method: 'DELETE' });
      setBankAccounts((current) => current.filter((entry) => entry.id !== bankAccount.id));
      setMessage('Bank transfer destination removed.');
    } catch (cause) {
      setBankError(cause.message || 'Bank transfer destination could not be removed.');
    }
  };

  return (
    <main className="im-page settings-page payment-settings-page">
      <PageStyles />
      <div className="im-wrap im-flow">
        <header className="im-head">
          <div>
            <div className="im-eyebrow">Payments / Connected account</div>
            <h1>Payment settings</h1>
            <p className="im-lede">Your Bachs account receives online sales directly. POS.IMARA does not hold your business proceeds.</p>
          </div>
          <span className="im-tag">BACHS CONNECT</span>
        </header>

        {loading ? <div className="im-status im-status-loading" role="status"><span className="im-spinner" />Loading payment account…</div>
          : error && !account ? <div className="im-status im-status-error" role="alert">{error}<button className="im-button" type="button" onClick={() => load(true)}>Retry</button></div>
            : <>
              <section className="im-panel">
                <div className="im-panel-top">
                  <div><div className="im-kicker">Merchant account</div><h2>Connected account status</h2></div>
                  <button className="im-button" type="button" onClick={() => load(true)}>Refresh</button>
                </div>
                {!account?.configured
                  ? <div className="im-note"><strong>Setup pending.</strong> Bachs Connect is not configured on the server. POS cash sales still work.</div>
                  : <ul className="im-list">
                    <li><span>Account provisioning</span><strong>{account?.provisioningStatus || 'Unknown'}</strong></li>
                    <li><span>Provider account state</span><strong>{account?.accountStatus || 'Not confirmed'}</strong></li>
                    <li><span>Online collection</span><strong>{account?.collectionReady ? 'Ready' : 'Not available'}</strong></li>
                  </ul>}
                {account?.message && <p className="im-muted">{account.message}</p>}
                {account?.configured && !account?.accountId && <p className="im-muted">Account setup is automatic. Once Bachs creates it, complete business verification here. Bachs reviews and activates payment capabilities; there is no approval step in POS.IMARA.</p>}
                {account?.lastProvisioningError?.startsWith('BACHS_PROVIDER_REJECTED_403') && !account?.accountId && <p className="im-status im-status-error" role="alert">Bachs denied account creation. The platform administrator must enable connected-account creation for the Bachs API key. Business owners cannot approve this inside POS.IMARA.</p>}
                {account?.configured && !account?.accountId && ['pending', 'failed'].includes(account.provisioningStatus) && <div className="im-form-actions">
                  <button className="im-button" type="button" onClick={retryProvisioning} disabled={provisioningRetry}>
                    {provisioningRetry ? 'Queuing retry…' : 'Retry setup'}
                  </button>
                </div>}
                {account?.onboardingRequired && account?.accountId && <div className="im-form-actions">
                  <button className="im-button" type="button" onClick={beginOnboarding} disabled={onboarding}>
                    {onboarding ? 'Opening secure onboarding…' : 'Complete business verification and link bank'}
                  </button>
                </div>}
                {error && <p className="im-status im-status-error" role="alert">{error}</p>}
              </section>

              <section className="im-panel">
                <div className="im-panel-top">
                  <div><div className="im-kicker">Checkout configuration</div><h2>Enabled payment methods</h2></div>
                </div>
                <p className="im-muted">Choose which tenders cashiers may select for new orders. Disabling a method does not alter existing payments. Provider collection must also be active before a QR or hosted checkout can collect money.</p>
                <form className="im-flow" onSubmit={savePaymentMethods}>
                  {paymentMethodLabels.map(([key, label, description]) => (
                    <label className="im-slab" key={key} style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <input
                        type="checkbox"
                        checked={Boolean(paymentMethods[key])}
                        onChange={(event) => setPaymentMethods((current) => ({ ...current, [key]: event.target.checked }))}
                        style={{ width: 18, minHeight: 18, padding: 0, accentColor: '#204d3d' }}
                      />
                      <span><strong>{label}</strong><small>{description}</small></span>
                    </label>
                  ))}
                  <div className="im-form-actions">
                    <button className="im-button" type="submit" disabled={paymentMethodsSaving || !Object.values(paymentMethods).some(Boolean)}>
                      {paymentMethodsSaving ? 'Saving…' : 'Save enabled methods'}
                    </button>
                    {!Object.values(paymentMethods).some(Boolean) && <small>Keep at least one method enabled.</small>}
                  </div>
                </form>
              </section>

              <div className="im-grid im-grid-3">
                <article className="im-card">
                  <div className="im-card-label">Available balance</div>
                  <p className="im-stat">{balance?.available !== null && balance?.available !== undefined
                    ? formatCurrency(balance.available, balance.currency) : '—'}</p>
                  <p className="im-stat-sub">{balance?.available !== null && balance?.available !== undefined
                    ? 'Held in your connected Bachs account.'
                    : 'Balance unavailable.'}</p>
                </article>
                <article className="im-card">
                  <div className="im-card-label">Pending balance</div>
                  <p className="im-stat">{balance?.pending !== null && balance?.pending !== undefined
                    ? formatCurrency(balance.pending, balance.currency) : '—'}</p>
                  <p className="im-stat-sub">{balance?.pending !== null && balance?.pending !== undefined
                    ? 'Funds processing in your connected account.'
                    : 'Pending balance unavailable.'}</p>
                </article>
                <article className="im-card im-card-dark">
                  <div className="im-card-label">Settlement model</div>
                  <p className="im-stat">Direct</p>
                  <p className="im-stat-sub">Payments settle to your account, subject to provider approval and terms.</p>
                </article>
              </div>

              {financeError && <p className="im-status im-status-error" role="alert">{financeError}</p>}
              {message && <p className="im-note" role="status">{message}</p>}

              <section className="im-panel">
                <div className="im-panel-top">
                  <div><div className="im-kicker">Customer bank transfers</div><h2>Transfer destination accounts</h2><p>These are the business accounts customers can pay into. Bank numbers are encrypted at rest.</p></div>
                </div>
                {bankError && <p className="im-status im-status-error" role="alert">{bankError}</p>}
                {bankAccounts.length ? (
                  <div className="bank-list">
                    {bankAccounts.map((bankAccount) => (
                      <article className="bank-item" key={bankAccount.id}>
                        <div className="bank-item-details">
                          <span className="bank-item-bank">{bankAccount.bankName}</span>
                          <strong>{bankAccount.accountName}</strong>
                          <span className="bank-item-number">{bankAccount.accountNumber} · {bankAccount.currency}</span>
                        </div>
                        <button className="im-text-button" type="button" onClick={() => removeBankAccount(bankAccount)}>Remove</button>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="bank-empty">No customer transfer accounts added. Add one below so staff can share the correct receiving details.</p>
                )}
                <form className="bank-account-form" onSubmit={saveBankAccount}>
                  <label>Bank name<input required minLength="2" maxLength="100" value={bankDraft.bankName} onChange={(event) => setBankDraft((current) => ({ ...current, bankName: event.target.value }))} /></label>
                  <label>Account holder<input required minLength="2" maxLength="160" value={bankDraft.accountName} onChange={(event) => setBankDraft((current) => ({ ...current, accountName: event.target.value }))} /></label>
                  <label>Account number<input required inputMode="numeric" autoComplete="off" pattern="[0-9]{6,34}" value={bankDraft.accountNumber} onChange={(event) => setBankDraft((current) => ({ ...current, accountNumber: event.target.value.replace(/\D/g, '') }))} /></label>
                  <label>Currency<select required value={bankDraft.currency} onChange={(event) => setBankDraft((current) => ({ ...current, currency: event.target.value }))}>
                    {!currencyOptions.some((option) => option.code === bankDraft.currency) && bankDraft.currency && <option value={bankDraft.currency}>{bankDraft.currency}</option>}
                    {currencyOptions.map(({ code, name }) => <option key={code} value={code}>{name} ({code})</option>)}
                  </select></label>
                  <div className="bank-form-actions"><button className="im-button" type="submit" disabled={bankSaving}>{bankSaving ? 'Saving account…' : 'Add transfer account'}</button></div>
                </form>
              </section>

              <section className="im-panel">
                <div className="im-panel-top"><div><div className="im-kicker">Account activity</div><h2>Recent Bachs transactions</h2></div></div>
                {!transactionsAvailable && account?.accountId ? <div className="im-status im-status-empty"><strong>Transaction activity unavailable</strong><span>The connected account transaction list could not be loaded. Refresh to try again.</span></div>
                  : transactions.length ? <div className="im-table-scroll">
                  <table className="im-table">
                    <thead><tr><th>Reference</th><th>Amount</th><th>Status</th><th>Date</th></tr></thead>
                    <tbody>{transactions.map((transaction) => <tr key={transaction.id}>
                      <td>{transaction.reference || transaction.id}</td>
                      <td>{formatCurrency(transaction.amount, transaction.currency)}</td>
                      <td>{transaction.status}</td>
                      <td>{transaction.createdAt ? new Date(transaction.createdAt).toLocaleString() : '0'}</td>
                    </tr>)}</tbody>
                  </table>
                </div> : <div className="im-status im-status-empty"><strong>No provider transactions yet</strong><span>Transactions will appear after Bachs Connect is enabled and payments are received.</span></div>}
              </section>
            </>}
      </div>
    </main>
  );
}

export default PaymentSettingsPage;
