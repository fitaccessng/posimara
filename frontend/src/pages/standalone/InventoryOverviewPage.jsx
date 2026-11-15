
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { styles, useResource, valueOf } from "../CatalogOperationsShared.jsx";

export function InventoryOverviewPage() {
  const { data = [], error, loading } = useResource('/inventory');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');

  const inventory = Array.isArray(data) ? data : [];

  const getQuantity = (row) =>
    Number(valueOf(row, 'quantity') || 0);

  const getMinimum = (row) =>
    Number(valueOf(row, 'min_stock', 'minStock') || 0);

  const low = inventory.filter(
    (row) => getQuantity(row) <= getMinimum(row)
  );

  const units = inventory.reduce(
    (sum, row) => sum + getQuantity(row),
    0
  );

  const healthy = inventory.length - low.length;

  const filteredInventory = useMemo(() => {
    const term = search.trim().toLowerCase();

    return inventory.filter((row) => {
      const name = String(
        valueOf(row, 'product_name', 'name') || ''
      ).toLowerCase();

      const branch = String(
        valueOf(row, 'branch_name', 'branch') || ''
      ).toLowerCase();

      const matchesSearch =
        !term || name.includes(term) || branch.includes(term);

      const isLow = getQuantity(row) <= getMinimum(row);

      const matchesFilter =
        filter === 'all' ||
        (filter === 'low' && isLow) ||
        (filter === 'healthy' && !isLow);

      return matchesSearch && matchesFilter;
    });
  }, [inventory, search, filter]);

  return (
    <main className="imara-page">
      <style>{`
        ${styles}

        .imara-page .inventory-page {
          display: flex;
          flex-direction: column;
          gap: 23px;
        }

        .imara-page .inventory-header {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 20px;
          flex-wrap: wrap;
        }

        .imara-page .inventory-header h1 {
          margin: 5px 0 8px;
          font-size: clamp(28px, 4vw, 36px);
          letter-spacing: -1.4px;
        }

        .imara-page .inventory-header-actions {
          display: flex;
          align-items: center;
          gap: 12px;
          flex-wrap: wrap;
        }

        .imara-page .inventory-live {
          display: flex;
          flex-direction: column;
          gap: 5px;
          padding: 10px 14px;
          border: 1px solid #eaece6;
          border-radius: 12px;
          background: #fff;
          color: #85867e;
          font-size: 11px;
        }

        .imara-page .inventory-live b {
          color: #204d3d;
          font-size: 10px;
          letter-spacing: .7px;
        }

        .imara-page .inventory-stats {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 14px;
        }

        .imara-page .inventory-stat {
          min-width: 0;
          padding: 19px;
          background: #fff;
          border: 1px solid #ecebe5;
          border-radius: 16px;
        }

        .imara-page .inventory-stat-top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          margin-bottom: 17px;
        }

        .imara-page .inventory-stat-label {
          color: #85867e;
          font-size: 12px;
          font-weight: 500;
        }

        .imara-page .inventory-stat-icon {
          display: grid;
          place-items: center;
          width: 35px;
          height: 35px;
          border-radius: 11px;
          background: #edf3ef;
          color: #204d3d;
          font-size: 17px;
        }

        .imara-page .inventory-stat-icon.warning {
          background: #fff3e2;
          color: #b47a28;
        }

        .imara-page .inventory-stat-icon.neutral {
          background: #f1f2ef;
          color: #777c72;
        }

        .imara-page .inventory-stat-value {
          margin: 0;
          color: #292e29;
          font-size: 27px;
          line-height: 1.2;
          font-weight: 750;
          letter-spacing: -1px;
        }

        .imara-page .inventory-stat-note {
          margin: 6px 0 0;
          color: #92938c;
          font-size: 11px;
        }

        .imara-page .inventory-main-grid {
          display: grid;
          grid-template-columns: minmax(0, 1fr) 290px;
          align-items: start;
          gap: 18px;
        }

        .imara-page .inventory-table-panel {
          min-width: 0;
          padding: 21px;
          background: #fff;
          border: 1px solid #ecebe5;
          border-radius: 18px;
        }

        .imara-page .inventory-panel-heading {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 14px;
          margin-bottom: 20px;
        }

        .imara-page .inventory-panel-heading h2 {
          margin: 0 0 5px;
          color: #292e29;
          font-size: 17px;
          letter-spacing: -.4px;
        }

        .imara-page .inventory-panel-heading p {
          margin: 0;
          color: #92938c;
          font-size: 12px;
        }

        .imara-page .inventory-toolbar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          margin-bottom: 17px;
          flex-wrap: wrap;
        }

        .imara-page .inventory-search {
          display: flex;
          align-items: center;
          gap: 9px;
          flex: 1;
          min-width: 180px;
          max-width: 320px;
          padding: 0 12px;
          height: 42px;
          border: 1px solid #e8e9e3;
          border-radius: 10px;
          background: #fff;
          color: #85867e;
        }

        .imara-page .inventory-search input {
          width: 100%;
          min-width: 0;
          border: 0;
          outline: 0;
          background: transparent;
          color: #30352f;
          font-size: 12px;
        }

        .imara-page .inventory-search input::placeholder {
          color: #a0a198;
        }

        .imara-page .inventory-filters {
          display: flex;
          align-items: center;
          gap: 6px;
          flex-wrap: wrap;
        }

        .imara-page .inventory-filter {
          border: 1px solid #e8e9e3;
          background: #fff;
          color: #777c72;
          border-radius: 9px;
          padding: 8px 11px;
          font-size: 11px;
          font-weight: 600;
          cursor: pointer;
        }

        .imara-page .inventory-filter.active {
          color: #204d3d;
          background: #edf3ef;
          border-color: #dce8df;
        }

        .imara-page .inventory-table-wrap {
          width: 100%;
          overflow-x: auto;
        }

        .imara-page .inventory-table {
          width: 100%;
          border-collapse: collapse;
          min-width: 570px;
        }

        .imara-page .inventory-table th {
          padding: 12px 13px;
          background: #f8f9f6;
          color: #85867e;
          font-size: 10px;
          font-weight: 700;
          text-align: left;
          text-transform: uppercase;
          letter-spacing: .55px;
          white-space: nowrap;
        }

        .imara-page .inventory-table th:first-child {
          border-radius: 8px 0 0 8px;
        }

        .imara-page .inventory-table th:last-child {
          border-radius: 0 8px 8px 0;
        }

        .imara-page .inventory-table td {
          padding: 15px 13px;
          border-bottom: 1px solid #f0f0eb;
          color: #64685f;
          font-size: 12px;
          white-space: nowrap;
        }

        .imara-page .inventory-table tr:last-child td {
          border-bottom: 0;
        }

        .imara-page .inventory-product {
          display: flex;
          align-items: center;
          gap: 10px;
          color: #30352f;
          font-weight: 650;
        }

        .imara-page .inventory-product-icon {
          display: grid;
          place-items: center;
          width: 34px;
          height: 34px;
          flex-shrink: 0;
          border-radius: 10px;
          background: #edf3ef;
          color: #204d3d;
          font-size: 14px;
        }

        .imara-page .inventory-quantity {
          color: #30352f;
          font-weight: 750;
        }

        .imara-page .inventory-stock-badge {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 6px 9px;
          border-radius: 999px;
          font-size: 10px;
          font-weight: 700;
        }

        .imara-page .inventory-stock-badge.low {
          color: #a56b20;
          background: #fff3e2;
        }

        .imara-page .inventory-stock-badge.good {
          color: #28704c;
          background: #edf5ef;
        }

        .imara-page .inventory-health {
          padding: 21px;
          background: #204d3d;
          border-radius: 18px;
          color: #fff;
        }

        .imara-page .inventory-health .kicker {
          color: #b9d0c1;
        }

        .imara-page .inventory-health h2 {
          margin: 10px 0 7px;
          color: #fff;
          font-size: 28px;
          letter-spacing: -1px;
          line-height: 1.2;
        }

        .imara-page .inventory-health > p {
          margin: 0;
          color: #c5d6ca;
          font-size: 12px;
          line-height: 1.6;
        }

        .imara-page .inventory-health-bar {
          display: flex;
          width: 100%;
          height: 8px;
          margin: 21px 0 12px;
          overflow: hidden;
          border-radius: 99px;
          background: #496c5d;
        }

        .imara-page .inventory-health-good {
          height: 100%;
          background: #a7d2af;
        }

        .imara-page .inventory-health-low {
          height: 100%;
          background: #e9b76b;
        }

        .imara-page .inventory-health-legend {
          display: flex;
          justify-content: space-between;
          gap: 10px;
          color: #d0dfd3;
          font-size: 10px;
        }

        .imara-page .inventory-health-divider {
          height: 1px;
          margin: 19px 0;
          background: rgba(255,255,255,.16);
        }

        .imara-page .inventory-health-item {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          margin-top: 13px;
          color: #d0dfd3;
          font-size: 12px;
        }

        .imara-page .inventory-health-item strong {
          color: #fff;
          font-size: 14px;
        }

        .imara-page .inventory-health-warning {
          margin-top: 20px;
          padding: 12px;
          border: 1px solid rgba(255,255,255,.16);
          border-radius: 11px;
          background: rgba(255,255,255,.08);
          color: #e7d9bc;
          font-size: 11px;
          line-height: 1.55;
        }

        .imara-page .inventory-empty {
          padding: 35px 20px;
          text-align: center;
          color: #92938c;
          font-size: 13px;
        }

        .imara-page .inventory-empty-icon {
          display: grid;
          place-items: center;
          width: 44px;
          height: 44px;
          margin: 0 auto 12px;
          border-radius: 13px;
          background: #edf3ef;
          color: #204d3d;
          font-size: 19px;
        }

        @media (max-width: 1050px) {
          .imara-page .inventory-main-grid {
            grid-template-columns: 1fr;
          }
        }

        @media (max-width: 760px) {
          .imara-page .inventory-stats {
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 10px;
          }

          .imara-page .inventory-stat {
            padding: 15px;
          }

          .imara-page .inventory-stat-value {
            font-size: 23px;
          }
        }

        @media (max-width: 520px) {
          .imara-page .inventory-page {
            gap: 17px;
          }

          .imara-page .inventory-header-actions {
            width: 100%;
          }

          .imara-page .inventory-header-actions .btn {
            flex: 1;
            text-align: center;
          }

          .imara-page .inventory-live {
            flex: 1;
          }

          .imara-page .inventory-table-panel {
            padding: 15px;
          }

          .imara-page .inventory-toolbar {
            align-items: stretch;
          }

          .imara-page .inventory-search {
            max-width: none;
            flex-basis: 100%;
          }

          .imara-page .inventory-filters {
            width: 100%;
          }
        }
      `}</style>

      <div className="inventory-page">
        <header className="inventory-header">
          <div>
            <p className="kicker">Inventory / Control room</p>
            <h1>Inventory overview</h1>
            <p className="lede">
              Keep track of your products, available units and stock levels.
            </p>
          </div>

          <div className="inventory-header-actions">
            <div className="inventory-live">
              <b>STOCK POSITION</b>
              <span>
                {loading
                  ? 'Loading live inventory...'
                  : `${inventory.length} inventory lines returned`}
              </span>
            </div>

            <Link className="btn" to="/products/new">
              + Add product
            </Link>
          </div>
        </header>

        <section className="inventory-stats">
          <div className="inventory-stat">
            <div className="inventory-stat-top">
              <span className="inventory-stat-label">Active lines</span>
              <span className="inventory-stat-icon">▦</span>
            </div>
            <p className="inventory-stat-value">
              {loading ? '—' : inventory.length.toLocaleString()}
            </p>
            <p className="inventory-stat-note">Products tracked in inventory</p>
          </div>

          <div className="inventory-stat">
            <div className="inventory-stat-top">
              <span className="inventory-stat-label">Units on hand</span>
              <span className="inventory-stat-icon">▤</span>
            </div>
            <p className="inventory-stat-value">
              {loading ? '—' : units.toLocaleString()}
            </p>
            <p className="inventory-stat-note">Total available quantity</p>
          </div>

          <div className="inventory-stat">
            <div className="inventory-stat-top">
              <span className="inventory-stat-label">Low stock</span>
              <span className="inventory-stat-icon warning">!</span>
            </div>
            <p className="inventory-stat-value">
              {loading ? '—' : low.length.toLocaleString()}
            </p>
            <p className="inventory-stat-note">At or below reorder point</p>
          </div>

          <div className="inventory-stat">
            <div className="inventory-stat-top">
              <span className="inventory-stat-label">Healthy stock</span>
              <span className="inventory-stat-icon neutral">✓</span>
            </div>
            <p className="inventory-stat-value">
              {loading ? '—' : healthy.toLocaleString()}
            </p>
            <p className="inventory-stat-note">Above reorder point</p>
          </div>
        </section>

        <section className="inventory-main-grid">
          <div className="inventory-table-panel">
            <div className="inventory-panel-heading">
              <div>
                <h2>Inventory by product</h2>
                <p>Review stock quantities across your branches.</p>
              </div>
            </div>

            {error && (
              <div className="alert error" role="alert">
                {error}
              </div>
            )}

            <div className="inventory-toolbar">
              <div className="inventory-search">
                <span>⌕</span>
                <input
                  type="search"
                  placeholder="Search product or branch..."
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  aria-label="Search inventory"
                />
              </div>

              <div className="inventory-filters">
                <button
                  type="button"
                  className={`inventory-filter ${filter === 'all' ? 'active' : ''}`}
                  onClick={() => setFilter('all')}
                >
                  All
                </button>
                <button
                  type="button"
                  className={`inventory-filter ${filter === 'low' ? 'active' : ''}`}
                  onClick={() => setFilter('low')}
                >
                  Low stock
                </button>
                <button
                  type="button"
                  className={`inventory-filter ${filter === 'healthy' ? 'active' : ''}`}
                  onClick={() => setFilter('healthy')}
                >
                  Healthy
                </button>
              </div>
            </div>

            {loading ? (
              <div className="inventory-empty">
                Loading inventory records...
              </div>
            ) : inventory.length ? (
              filteredInventory.length ? (
                <div className="inventory-table-wrap">
                  <table className="inventory-table">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th>Branch</th>
                        <th>Available</th>
                        <th>Reorder point</th>
                        <th>Stock status</th>
                      </tr>
                    </thead>

                    <tbody>
                      {filteredInventory.map((row) => {
                        const quantity = getQuantity(row);
                        const minimum = getMinimum(row);
                        const isLow = quantity <= minimum;

                        return (
                          <tr key={row.id || row.product_id}>
                            <td>
                              <div className="inventory-product">
                                <span className="inventory-product-icon">
                                  ▦
                                </span>
                                <span>
                                  {valueOf(row, 'product_name', 'name') ||
                                    'Unnamed product'}
                                </span>
                              </div>
                            </td>

                            <td>
                              {valueOf(row, 'branch_name', 'branch') ||
                                'Main branch'}
                            </td>

                            <td>
                              <span className="inventory-quantity">
                                {quantity.toLocaleString()}
                              </span>
                            </td>

                            <td>{minimum.toLocaleString()}</td>

                            <td>
                              <span
                                className={`inventory-stock-badge ${
                                  isLow ? 'low' : 'good'
                                }`}
                              >
                                {isLow ? '● Low stock' : '● Healthy'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="inventory-empty">
                  <div className="inventory-empty-icon">⌕</div>
                  <strong>No matching products</strong>
                  <p>Try another search term or stock filter.</p>
                </div>
              )
            ) : (
              <div className="inventory-empty">
                <div className="inventory-empty-icon">▦</div>
                <strong>No inventory records yet</strong>
                <p>Add products to start tracking your stock.</p>
              </div>
            )}
          </div>

         
        </section>
      </div>
    </main>
  );
}

export default InventoryOverviewPage;
