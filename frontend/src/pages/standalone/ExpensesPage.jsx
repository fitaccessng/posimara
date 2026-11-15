import { useEffect, useMemo, useState } from 'react';
import { useSession } from '../../useSession.js';
import { formatNumber, PageStyles } from '../AnalyticsSettingsShared.jsx';
import { money, request } from '../CoreBusinessShared.jsx';

const expenseRoles = new Set(['Owner', 'Administrator', 'Manager', 'Accountant']);
const today = () => new Date().toISOString().slice(0, 10);

export function ExpensesPage() {
  const { user } = useSession();
  const canCreate = expenseRoles.has(user?.role);
  const [expenses, setExpenses] = useState([]);
  const [branches, setBranches] = useState([]);
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [amount, setAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState(today);
  const [branchId, setBranchId] = useState('');
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const loadExpenses = async () => {
    const [expenseRows, branchRows] = await Promise.all([
      request('/expenses'),
      request('/branches'),
    ]);
    setExpenses(expenseRows);
    setBranches(branchRows);
  };

  useEffect(() => {
    let active = true;
    Promise.all([request('/expenses'), request('/branches')])
      .then(([expenseRows, branchRows]) => {
        if (active) {
          setExpenses(expenseRows);
          setBranches(branchRows);
        }
      })
      .catch((cause) => {
        if (active) setError(cause.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  const visibleExpenses = useMemo(
    () => filter === 'all' ? expenses : expenses.filter((expense) => expense.category === filter),
    [expenses, filter],
  );
  const total = expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const categories = [...new Set(expenses.map((expense) => expense.category))].sort();

  const createExpense = async (event) => {
    event.preventDefault();
    setError('');
    setMessage('');
    setSaving(true);
    try {
      await request('/expenses', {
        method: 'POST',
        body: JSON.stringify({
          description: description.trim(),
          category: category.trim(),
          amount: Number(amount),
          expenseDate,
          branchId: branchId || null,
        }),
      });
      await loadExpenses();
      setDescription('');
      setCategory('');
      setAmount('');
      setExpenseDate(today());
      setBranchId('');
      setMessage('Expense recorded.');
    } catch (cause) {
      setError(cause.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="im-page">
      <PageStyles />
      <style>{`
        .expense-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px;align-items:end}
        .expense-form label{display:grid;gap:6px;color:#47574b;font-size:.8rem;font-weight:700}
        .expense-form input,.expense-form select{min-width:0;width:100%;min-height:42px;padding:9px 11px;border:1px solid #dfe6df;border-radius:6px;background:#fff;color:#17211b;font:inherit}
        .expense-form button{min-height:42px;padding:0 15px;border:0;border-radius:6px;background:#16803c;color:#fff;font:inherit;font-weight:700}
        .expense-form button:disabled{opacity:.6;cursor:not-allowed}
        .expense-table-link{color:#246344;font-weight:700}
        @media(max-width:680px){.expense-form{grid-template-columns:1fr}}
      `}</style>
      <div className="im-wrap im-flow">
        <header className="im-head">
          <div><div className="im-eyebrow">Reports / Cost control</div><h1>Expenses</h1><p className="im-lede">Record and review operating expenses saved to your business ledger.</p></div>
          <span className="im-tag">{loading ? 'Loading ledger' : `${expenses.length} records`}</span>
        </header>
        <div className="im-grid im-grid-3">
          <article className="im-card im-card-dark"><div className="im-card-label">Recorded expenses</div><p className="im-stat">{loading ? '—' : money(total)}</p><p className="im-stat-sub">Across the available expense ledger</p></article>
          <article className="im-card"><div className="im-card-label">Expense records</div><p className="im-stat">{loading ? '—' : formatNumber(expenses.length)}</p><p className="im-stat-sub">Latest records are listed below</p></article>
          <article className="im-card im-card-lime"><div className="im-card-label">Categories</div><p className="im-stat">{loading ? '—' : categories.length}</p><p className="im-stat-sub">Categories represented in saved records</p></article>
        </div>
        {canCreate && <section className="im-panel">
          <div className="im-panel-top"><div><div className="im-kicker">New record</div><h2>Record an expense</h2><p>The amount and business scope are validated by the server.</p></div></div>
          <form className="expense-form" onSubmit={createExpense}>
            <label>Description<input required minLength={2} maxLength={200} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
            <label>Category<input required minLength={2} maxLength={80} value={category} onChange={(event) => setCategory(event.target.value)} placeholder="Rent, utilities, supplies…" /></label>
            <label>Amount<input required type="number" min="0.01" max="1000000000" step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
            <label>Date<input required type="date" value={expenseDate} onChange={(event) => setExpenseDate(event.target.value)} /></label>
            <label>Branch<select value={branchId} onChange={(event) => setBranchId(event.target.value)}><option value="">Business-wide</option>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
            <button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save expense'}</button>
          </form>
        </section>}
        {!canCreate && <div className="im-note">Your role can view expenses but cannot add records.</div>}
        {error && <div className="im-status im-status-error" role="alert">{error}</div>}
        {message && <div className="im-note" role="status">{message}</div>}
        <section className="im-panel">
          <div className="im-panel-top">
            <div><div className="im-kicker">Saved records</div><h2>Expense ledger</h2><p>Entries are loaded from this business’s database.</p></div>
            <label className="im-muted">Category <select value={filter} onChange={(event) => setFilter(event.target.value)}><option value="all">All categories</option>{categories.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
          </div>
          {loading ? <div className="im-status im-status-loading" role="status"><span className="im-spinner" /> Loading expense records…</div>
            : visibleExpenses.length ? <div className="im-table-scroll"><table className="im-table"><thead><tr><th>Date</th><th>Description</th><th>Category</th><th>Branch</th><th>Entered by</th><th>Amount</th></tr></thead><tbody>
              {visibleExpenses.map((expense) => <tr key={expense.id}><td>{expense.expense_date}</td><td>{expense.description}</td><td>{expense.category}</td><td>{expense.branch_name || 'Business-wide'}</td><td>{expense.created_by_name || '—'}</td><td>{money(expense.amount)}</td></tr>)}
            </tbody></table></div> : <div className="im-status im-status-empty"><strong>{expenses.length ? 'No entries in this category' : 'No expenses recorded'}</strong><span>Saved expense entries will appear here.</span></div>}
        </section>
      </div>
    </main>
  );
}

export default ExpensesPage;
