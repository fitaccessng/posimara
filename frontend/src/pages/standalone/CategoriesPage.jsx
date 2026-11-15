
import { useState, useMemo } from 'react';
import { request, styles, useResource } from '../CatalogOperationsShared.jsx';
import { useConfirm } from '../useConfirm.js';

export function CategoriesPage() {
  const {
    data: categories = [],
    error: loadError,
    loading,
    refresh,
  } = useResource('/categories');

  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [query, setQuery] = useState('');

  const confirm = useConfirm();

  const metrics = useMemo(() => {
    const totalProducts = categories.reduce(
      (sum, category) => sum + Number(category.product_count || 0),
      0
    );

    const emptyCategories = categories.filter(
      (category) => Number(category.product_count || 0) === 0
    ).length;

    return {
      total: categories.length,
      products: totalProducts,
      active: categories.length - emptyCategories,
      empty: emptyCategories,
    };
  }, [categories]);

  const filteredCategories = useMemo(() => {
    return categories.filter((category) =>
      String(category.name || '')
        .toLowerCase()
        .includes(query.toLowerCase())
    );
  }, [categories, query]);

  async function save(event) {
    event.preventDefault();

    setBusy(true);
    setError('');
    setMessage('');

    try {
      await request(
        editingId ? `/categories/${editingId}` : '/categories',
        {
          method: editingId ? 'PATCH' : 'POST',
          body: JSON.stringify({ name: name.trim() }),
        }
      );

      setName('');
      setEditingId('');
      setMessage(
        editingId
          ? 'Category updated successfully.'
          : 'Category created successfully.'
      );

      refresh();
    } catch (failure) {
      setError(failure.message || 'Could not save this category.');
    } finally {
      setBusy(false);
    }
  }

  function editCategory(category) {
    setEditingId(category.id);
    setName(category.name);
    setError('');
    setMessage('');

    window.scrollTo({
      top: 0,
      behavior: 'smooth',
    });
  }

  function cancelEdit() {
    setEditingId('');
    setName('');
    setError('');
    setMessage('');
  }

  async function remove(category) {
    if (
      !await confirm({
        title: 'Delete category?',
        message: `Delete "${category.name}"? Products in this category will remain in your catalogue.`,
        confirmLabel: 'Delete category',
        danger: true,
      })
    ) return;

    setBusy(true);
    setError('');
    setMessage('');

    try {
      await request(`/categories/${category.id}`, {
        method: 'DELETE',
      });

      if (editingId === category.id) {
        cancelEdit();
      }

      setMessage('Category deleted successfully.');
      refresh();
    } catch (failure) {
      setError(failure.message || 'Could not delete this category.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="imara-page">
      <style>{styles}</style>

      <style>{`
        .imara-page .cat-dashboard {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 15px;
          margin: 24px 0;
        }

        .imara-page .cat-metric {
          background: #fff;
          border: 1px solid #e7ece7;
          border-radius: 15px;
          padding: 19px;
          display: flex;
          flex-direction: column;
          gap: 15px;
          min-width: 0;
          transition: .2s ease;
        }

        .imara-page .cat-metric:hover {
          border-color: #bfd1c3;
          box-shadow: 0 7px 22px rgba(32,77,61,.06);
          transform: translateY(-2px);
        }

        .imara-page .cat-metric-top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }

        .imara-page .cat-metric-label {
          color: #77837b;
          font-size: .78rem;
          font-weight: 650;
        }

        .imara-page .cat-metric-icon {
          width: 36px;
          height: 36px;
          border-radius: 10px;
          display: grid;
          place-items: center;
          font-size: 17px;
          font-weight: 700;
          flex-shrink: 0;
        }

        .imara-page .cat-metric-icon.green {
          background: #eaf3eb;
          color: #245b40;
        }

        .imara-page .cat-metric-icon.blue {
          background: #edf2f9;
          color: #456b9b;
        }

        .imara-page .cat-metric-icon.orange {
          background: #fff3df;
          color: #a36a18;
        }

        .imara-page .cat-metric-value {
          color: #203a2e;
          font-size: clamp(1.55rem, 2.3vw, 2rem);
          font-weight: 750;
          letter-spacing: -1px;
          line-height: 1.2;
          font-variant-numeric: tabular-nums;
        }

        .imara-page .cat-metric-sub {
          color: #89938d;
          font-size: .74rem;
          margin-top: -9px;
        }

        .imara-page .cat-workspace {
          display: grid;
          grid-template-columns: minmax(260px, .85fr) minmax(0, 1.65fr);
          align-items: start;
          gap: 20px;
        }

        .imara-page .cat-form-panel {
          position: sticky;
          top: 20px;
        }

        .imara-page .cat-form-heading {
          display: flex;
          align-items: flex-start;
          gap: 12px;
          margin-bottom: 23px;
        }

        .imara-page .cat-form-icon {
          width: 42px;
          height: 42px;
          display: grid;
          place-items: center;
          flex-shrink: 0;
          border-radius: 12px;
          background: #eaf3eb;
          color: #204d3d;
          font-size: 20px;
        }

        .imara-page .cat-form-heading h2 {
          margin: 0 0 5px;
        }

        .imara-page .cat-form-heading p {
          margin: 0;
          color: #829087;
          font-size: .78rem;
          line-height: 1.5;
        }

        .imara-page .cat-input-group {
          display: grid;
          gap: 8px;
        }

        .imara-page .cat-input-group label {
          color: #52645a;
          font-size: .79rem;
          font-weight: 700;
        }

        .imara-page .cat-input-group input {
          width: 100%;
          min-height: 46px;
          border: 1px solid #dce5da;
          border-radius: 10px;
          padding: 11px 13px;
          color: #203a2e;
          background: #fff;
          outline: none;
          transition: border-color .2s, box-shadow .2s;
        }

        .imara-page .cat-input-group input:focus {
          border-color: #56816b;
          box-shadow: 0 0 0 3px rgba(32,77,61,.08);
        }

        .imara-page .cat-form-actions {
          display: flex;
          gap: 9px;
          margin-top: 18px;
        }

        .imara-page .cat-form-actions button {
          flex: 1;
          min-height: 43px;
        }

        .imara-page .cat-list-header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 14px;
          margin-bottom: 19px;
        }

        .imara-page .cat-list-header h2 {
          margin: 0 0 5px;
        }

        .imara-page .cat-list-header p {
          margin: 0;
          color: #849087;
          font-size: .77rem;
        }

        .imara-page .cat-search {
          position: relative;
          margin-bottom: 15px;
        }

        .imara-page .cat-search input {
          width: 100%;
          min-height: 43px;
          padding: 10px 13px 10px 38px;
          border: 1px solid #e1e8e1;
          border-radius: 10px;
          background: #fbfcfa;
          color: #203a2e;
          outline: none;
        }

        .imara-page .cat-search input:focus {
          border-color: #7d9c85;
        }

        .imara-page .cat-search span {
          position: absolute;
          left: 13px;
          top: 50%;
          transform: translateY(-50%);
          color: #839087;
          pointer-events: none;
        }

        .imara-page .cat-list {
          display: grid;
          gap: 9px;
        }

        .imara-page .cat-item {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 14px;
          padding: 14px;
          border: 1px solid #e8ede8;
          border-radius: 12px;
          background: #fff;
          transition: .2s ease;
          min-width: 0;
        }

        .imara-page .cat-item:hover {
          border-color: #c8d8cb;
          background: #fcfdfb;
        }

        .imara-page .cat-item-main {
          display: flex;
          align-items: center;
          gap: 12px;
          min-width: 0;
        }

        .imara-page .cat-item-icon {
          width: 40px;
          height: 40px;
          border-radius: 11px;
          display: grid;
          place-items: center;
          flex-shrink: 0;
          background: #edf4ed;
          color: #28543c;
          font-size: 17px;
        }

        .imara-page .cat-item-info {
          min-width: 0;
        }

        .imara-page .cat-item-info strong {
          display: block;
          color: #263e31;
          font-size: .88rem;
          overflow-wrap: anywhere;
        }

        .imara-page .cat-item-info span {
          display: block;
          color: #89938d;
          font-size: .74rem;
          margin-top: 4px;
        }

        .imara-page .cat-item-actions {
          display: flex;
          align-items: center;
          gap: 7px;
          flex-shrink: 0;
        }

        .imara-page .cat-action {
          width: 34px;
          height: 34px;
          border: 1px solid #e4eae4;
          border-radius: 9px;
          background: #fff;
          color: #52645a;
          display: grid;
          place-items: center;
          cursor: pointer;
          font-size: 15px;
          transition: .2s ease;
        }

        .imara-page .cat-action:hover {
          background: #edf4ed;
          border-color: #c8d8cb;
          color: #204d3d;
        }

        .imara-page .cat-action.delete:hover {
          background: #fff0f0;
          border-color: #f0cece;
          color: #b54747;
        }

        .imara-page .cat-action:disabled {
          opacity: .45;
          cursor: not-allowed;
        }

        .imara-page .cat-empty {
          text-align: center;
          padding: 45px 20px;
          border: 1px dashed #dce5da;
          border-radius: 12px;
          background: #fbfcfa;
        }

        .imara-page .cat-empty-icon {
          width: 48px;
          height: 48px;
          margin: 0 auto 13px;
          display: grid;
          place-items: center;
          border-radius: 14px;
          background: #edf4ed;
          color: #28543c;
          font-size: 21px;
        }

        .imara-page .cat-empty strong {
          display: block;
          color: #304a39;
          margin-bottom: 5px;
        }

        .imara-page .cat-empty p {
          color: #89938d;
          font-size: .79rem;
          margin: 0;
        }

        .imara-page .cat-count {
          color: #75827a;
          font-size: .76rem;
          white-space: nowrap;
        }

        @media(max-width: 1000px) {
          .imara-page .cat-workspace {
            grid-template-columns: 1fr;
          }

          .imara-page .cat-form-panel {
            position: static;
          }
        }

        @media(max-width: 850px) {
          .imara-page .cat-dashboard {
            grid-template-columns: repeat(2, minmax(0,1fr));
          }
        }

        @media(max-width: 520px) {
          .imara-page .cat-dashboard {
            gap: 10px;
          }

          .imara-page .cat-metric {
            padding: 14px;
            gap: 13px;
          }

          .imara-page .cat-metric-value {
            font-size: 1.45rem;
          }

          .imara-page .cat-item {
            align-items: flex-start;
          }

          .imara-page .cat-item-actions {
            gap: 5px;
          }

          .imara-page .cat-action {
            width: 32px;
            height: 32px;
          }

          .imara-page .cat-list-header {
            align-items: flex-start;
          }
        }
      `}</style>

      <div className="wrap">

        {/* HEADER */}
        <header className="mast">
          <div>
            <p className="kicker">Catalog / Taxonomy</p>
            <h1>Categories</h1>
            <p className="lede">
              Organize your products into categories and keep your
              business catalogue structured.
            </p>
          </div>

          <span className="id-stamp">LIVE CATALOG</span>
        </header>

        {/* METRIC CARDS */}
        <section className="cat-dashboard">

          <article className="cat-metric">
            <div className="cat-metric-top">
              <span className="cat-metric-label">Total categories</span>
              <span className="cat-metric-icon green">▦</span>
            </div>
            <div className="cat-metric-value">
              {metrics.total}
            </div>
            <div className="cat-metric-sub">
              Categories in your catalogue
            </div>
          </article>

          <article className="cat-metric">
            <div className="cat-metric-top">
              <span className="cat-metric-label">Products assigned</span>
              <span className="cat-metric-icon blue">▤</span>
            </div>
            <div className="cat-metric-value">
              {metrics.products.toLocaleString()}
            </div>
            <div className="cat-metric-sub">
              Products across all categories
            </div>
          </article>

          <article className="cat-metric">
            <div className="cat-metric-top">
              <span className="cat-metric-label">Categories in use</span>
              <span className="cat-metric-icon green">✓</span>
            </div>
            <div className="cat-metric-value">
              {metrics.active}
            </div>
            <div className="cat-metric-sub">
              Categories with products
            </div>
          </article>

          <article className="cat-metric">
            <div className="cat-metric-top">
              <span className="cat-metric-label">Empty categories</span>
              <span className="cat-metric-icon orange">○</span>
            </div>
            <div className="cat-metric-value">
              {metrics.empty}
            </div>
            <div className="cat-metric-sub">
              Categories without products
            </div>
          </article>

        </section>

        {/* FEEDBACK */}
        {(error || message || loadError) && (
          <div
            className={`alert ${error || loadError ? 'error' : 'success'}`}
            role={error || loadError ? 'alert' : 'status'}
          >
            {error || loadError || message}
          </div>
        )}

        {/* MAIN WORKSPACE */}
        <section className="cat-workspace">

          {/* CATEGORY FORM */}
          <form
            className="paper pad cat-form-panel"
            onSubmit={save}
          >
            <div className="cat-form-heading">
              <div className="cat-form-icon">
                {editingId ? '✎' : '+'}
              </div>

              <div>
                <h2>
                  {editingId ? 'Edit category' : 'Create category'}
                </h2>
                <p>
                  {editingId
                    ? 'Update the name of your existing category.'
                    : 'Add a new category to organize your products.'}
                </p>
              </div>
            </div>

            <div className="cat-input-group">
              <label htmlFor="category-name">Category name</label>
              <input
                id="category-name"
                required
                minLength="2"
                maxLength="80"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Electronics, Fashion, Groceries"
              />
            </div>

            <div className="cat-form-actions">
              {editingId && (
                <button
                  className="btn secondary"
                  type="button"
                  disabled={busy}
                  onClick={cancelEdit}
                >
                  Cancel
                </button>
              )}

              <button
                className="btn"
                type="submit"
                disabled={busy || !name.trim()}
              >
                {busy
                  ? 'Saving...'
                  : editingId
                    ? 'Save changes'
                    : 'Create category'}
              </button>
            </div>
          </form>

          {/* CATEGORY LIST */}
          <section className="paper pad" aria-labelledby="category-list-title">

            <div className="cat-list-header">
              <div>
                <h2 id="category-list-title">Your categories</h2>
                <p>Manage and organize your product groups.</p>
              </div>

              <button
                className="btn secondary"
                type="button"
                disabled={loading}
                onClick={refresh}
              >
                ↻ Refresh
              </button>
            </div>

            <div className="cat-search">
              <span>⌕</span>
              <input
                aria-label="Search categories"
                placeholder="Search categories..."
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>

            <div className="cat-count">
              Showing {filteredCategories.length} of {categories.length} categories
            </div>

            <div style={{ marginTop: 13 }}>
              {loading ? (
                <div className="cat-empty">
                  <p>Loading categories...</p>
                </div>
              ) : filteredCategories.length ? (
                <div className="cat-list">
                  {filteredCategories.map((category) => (
                    <article className="cat-item" key={category.id}>

                      <div className="cat-item-main">
                        <div className="cat-item-icon">
                          ▦
                        </div>

                        <div className="cat-item-info">
                          <strong>{category.name}</strong>
                          <span>
                            {Number(category.product_count || 0).toLocaleString()}
                            {' '}
                            {Number(category.product_count || 0) === 1
                              ? 'product'
                              : 'products'}
                          </span>
                        </div>
                      </div>

                      <div className="cat-item-actions">
                        <button
                          className="cat-action"
                          type="button"
                          title="Edit category"
                          aria-label={`Edit ${category.name}`}
                          disabled={busy}
                          onClick={() => editCategory(category)}
                        >
                          ✎
                        </button>

                        <button
                          className="cat-action delete"
                          type="button"
                          title="Delete category"
                          aria-label={`Delete ${category.name}`}
                          disabled={busy}
                          onClick={() => remove(category)}
                        >
                          ×
                        </button>
                      </div>

                    </article>
                  ))}
                </div>
              ) : (
                <div className="cat-empty">
                  <div className="cat-empty-icon">▦</div>

                  <strong>
                    {query
                      ? 'No matching categories'
                      : 'No categories yet'}
                  </strong>

                  <p>
                    {query
                      ? 'Try another search term.'
                      : 'Create your first category to start organizing your products.'}
                  </p>
                </div>
              )}
            </div>

          </section>

        </section>
      </div>
    </main>
  );
}

export default CategoriesPage;
