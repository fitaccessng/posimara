
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { styles, usePost, useResource } from '../CatalogOperationsShared.jsx';

const EMPTY_TRANSFER = {
  productId: '',
  fromBranchId: '',
  toBranchId: '',
  quantity: '',
  note: '',
};

export function StockTransfersPage() {
  const transfers = useResource('/inventory/transfers');
  const products = useResource('/products');
  const branches = useResource('/branches');

  const {
    busy,
    message,
    error,
    submit,
  } = usePost('/inventory/transfers', transfers.refresh);

  const [form, setForm] = useState(EMPTY_TRANSFER);

  const activeBranches = branches.data.filter(
    (branch) => branch.is_active
  );

  const selectedProduct = products.data.find(
    (product) => String(product.id) === String(form.productId)
  );

  const sourceBranch = activeBranches.find(
    (branch) => String(branch.id) === String(form.fromBranchId)
  );

  const destinationBranch = activeBranches.find(
    (branch) => String(branch.id) === String(form.toBranchId)
  );

  const set = (key) => (event) => {
    setForm((current) => ({
      ...current,
      [key]: event.target.value,
    }));
  };

  const validQuantity =
    Number.isInteger(Number(form.quantity)) &&
    Number(form.quantity) > 0;

  const validBranches =
    form.fromBranchId &&
    form.toBranchId &&
    form.fromBranchId !== form.toBranchId;

  const canSubmit =
    !busy &&
    activeBranches.length >= 2 &&
    form.productId &&
    validQuantity &&
    validBranches;

  async function save(event) {
    event.preventDefault();

    if (!canSubmit) return;

    const saved = await submit({
      ...form,
      quantity: Number(form.quantity),
    });

    if (saved) {
      setForm((current) => ({
        ...EMPTY_TRANSFER,
        productId: current.productId,
      }));
    }
  }

  const totalTransfers = transfers.data.length;

  const totalMoved = transfers.data.reduce(
    (sum, transfer) => sum + (Number(transfer.quantity) || 0),
    0
  );

  return (
    <main className="imara-page">
      <style>{styles}</style>

      <style>{`
        .stock-transfer-page {
          --st-green: #204D3D;
          --st-green-light: #EAF2ED;
          --st-border: #E9EDE9;
          --st-muted: #849087;
          --st-text: #1C2A22;
          color: var(--st-text);
        }

        .stock-transfer-page .st-toolbar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          flex-wrap: wrap;
        }

        .stock-transfer-page .st-back {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          color: #748078;
          font-size: 12px;
          font-weight: 650;
          text-decoration: none;
          transition: color .2s;
        }

        .stock-transfer-page .st-back:hover {
          color: var(--st-green);
        }

        .stock-transfer-page .st-heading {
          display: flex;
          justify-content: space-between;
          align-items: flex-end;
          gap: 20px;
          flex-wrap: wrap;
        }

        .stock-transfer-page .st-heading h1 {
          margin: 7px 0 9px;
          color: var(--st-text);
          font-size: clamp(27px, 3vw, 35px);
          line-height: 1.12;
          font-weight: 780;
          letter-spacing: -1.2px;
        }

        .stock-transfer-page .st-heading .lede {
          max-width: 570px;
          margin: 0;
          color: var(--st-muted);
          font-size: 13px;
          line-height: 1.7;
        }

        .stock-transfer-page .st-eyebrow {
          color: var(--st-green);
          font-size: 10px;
          font-weight: 800;
          letter-spacing: 1.4px;
          text-transform: uppercase;
        }

        .stock-transfer-page .st-button {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          min-height: 40px;
          padding: 0 15px;
          border-radius: 9px;
          font-size: 12px;
          font-weight: 700;
          text-decoration: none;
          cursor: pointer;
          transition: .2s ease;
        }

        .stock-transfer-page .st-button-light {
          border: 1px solid var(--st-border);
          background: white;
          color: #506057;
        }

        .stock-transfer-page .st-button-light:hover {
          border-color: #B7C9BC;
          color: var(--st-green);
          background: #F8FAF8;
        }

        .stock-transfer-page .st-button-green {
          border: 1px solid var(--st-green);
          background: var(--st-green);
          color: white;
        }

        .stock-transfer-page .st-button-green:hover:not(:disabled) {
          background: #173C2F;
        }

        .stock-transfer-page .st-button-green:disabled {
          opacity: .55;
          cursor: not-allowed;
        }

        .stock-transfer-page .st-overview {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 14px;
        }

        .stock-transfer-page .st-stat {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 14px;
          padding: 18px 19px;
          background: white;
          border: 1px solid var(--st-border);
          border-radius: 13px;
        }

        .stock-transfer-page .st-stat-label {
          display: block;
          margin-bottom: 10px;
          color: #7C8981;
          font-size: 11px;
          font-weight: 650;
        }

        .stock-transfer-page .st-stat-value {
          display: block;
          color: #203329;
          font-size: 27px;
          line-height: 1;
          font-weight: 800;
          letter-spacing: -1px;
          font-variant-numeric: tabular-nums;
        }

        .stock-transfer-page .st-stat-icon {
          display: grid;
          place-items: center;
          width: 39px;
          height: 39px;
          flex: 0 0 39px;
          border-radius: 11px;
          background: var(--st-green-light);
          color: var(--st-green);
          font-size: 17px;
        }

        .stock-transfer-page .st-stat-note {
          display: block;
          margin-top: 8px;
          color: #98A29B;
          font-size: 10px;
        }

        .stock-transfer-page .st-layout {
          display: grid;
          grid-template-columns: minmax(0, 1.55fr) minmax(245px, .75fr);
          align-items: start;
          gap: 17px;
        }

        .stock-transfer-page .st-panel {
          min-width: 0;
          padding: 23px;
          background: white;
          border: 1px solid var(--st-border);
          border-radius: 15px;
        }

        .stock-transfer-page .st-panel-heading {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 12px;
          margin-bottom: 23px;
        }

        .stock-transfer-page .st-panel-heading h2 {
          margin: 5px 0 6px;
          color: #1E3026;
          font-size: 18px;
          font-weight: 760;
          letter-spacing: -.5px;
        }

        .stock-transfer-page .st-panel-heading p {
          margin: 0;
          color: #8A968E;
          font-size: 11px;
          line-height: 1.6;
        }

        .stock-transfer-page .st-form-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 17px 14px;
        }

        .stock-transfer-page .st-field {
          display: flex;
          flex-direction: column;
          gap: 8px;
          min-width: 0;
        }

        .stock-transfer-page .st-field.full {
          grid-column: 1 / -1;
        }

        .stock-transfer-page .st-field label {
          color: #435349;
          font-size: 11px;
          font-weight: 700;
        }

        .stock-transfer-page .st-field select,
        .stock-transfer-page .st-field input {
          width: 100%;
          min-width: 0;
          height: 44px;
          padding: 0 12px;
          border: 1px solid #E4EAE5;
          border-radius: 9px;
          outline: none;
          background: #FCFDFC;
          color: #26382D;
          font: inherit;
          font-size: 12px;
          transition: border .2s, box-shadow .2s;
        }

        .stock-transfer-page .st-field select:focus,
        .stock-transfer-page .st-field input:focus {
          border-color: #739984;
          box-shadow: 0 0 0 3px rgba(32,77,61,.08);
          background: white;
        }

        .stock-transfer-page .st-field input::placeholder {
          color: #A5AEA8;
        }

        .stock-transfer-page .st-route {
          display: grid;
          grid-template-columns: minmax(0, 1fr) 40px minmax(0, 1fr);
          align-items: center;
          gap: 9px;
          margin: 21px 0;
          padding: 15px;
          border: 1px solid #E7EDE8;
          border-radius: 12px;
          background: #FAFCFA;
        }

        .stock-transfer-page .st-route-node {
          min-width: 0;
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .stock-transfer-page .st-route-icon {
          display: grid;
          place-items: center;
          width: 35px;
          height: 35px;
          flex: 0 0 35px;
          border-radius: 10px;
          background: #EAF2ED;
          color: var(--st-green);
          font-size: 15px;
        }

        .stock-transfer-page .st-route-node.destination .st-route-icon {
          background: #EEF1F7;
          color: #66769B;
        }

        .stock-transfer-page .st-route-label {
          display: block;
          margin-bottom: 4px;
          color: #96A198;
          font-size: 9px;
          font-weight: 750;
          letter-spacing: .7px;
          text-transform: uppercase;
        }

        .stock-transfer-page .st-route-name {
          display: block;
          overflow: hidden;
          color: #32453A;
          font-size: 11px;
          font-weight: 750;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .stock-transfer-page .st-route-arrow {
          display: grid;
          place-items: center;
          color: #8BA095;
          font-size: 20px;
        }

        .stock-transfer-page .st-form-footer {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          flex-wrap: wrap;
          margin-top: 21px;
          padding-top: 19px;
          border-top: 1px solid #EEF1EE;
        }

        .stock-transfer-page .st-form-hint {
          max-width: 330px;
          margin: 0;
          color: #929D95;
          font-size: 10px;
          line-height: 1.6;
        }

        .stock-transfer-page .st-side-panel {
          padding: 22px;
          border-radius: 15px;
          background: var(--st-green);
          color: white;
        }

        .stock-transfer-page .st-side-panel .st-eyebrow {
          color: #BFD7C8;
        }

        .stock-transfer-page .st-side-panel h2 {
          margin: 14px 0 10px;
          color: white;
          font-size: 23px;
          line-height: 1.25;
          letter-spacing: -.7px;
        }

        .stock-transfer-page .st-side-panel > p {
          margin: 0;
          color: #D0E0D6;
          font-size: 11px;
          line-height: 1.8;
        }

        .stock-transfer-page .st-side-divider {
          height: 1px;
          margin: 21px 0;
          background: rgba(255,255,255,.16);
        }

        .stock-transfer-page .st-rule {
          display: flex;
          align-items: flex-start;
          gap: 10px;
          margin: 14px 0;
        }

        .stock-transfer-page .st-rule-icon {
          display: grid;
          place-items: center;
          width: 25px;
          height: 25px;
          flex: 0 0 25px;
          border-radius: 8px;
          background: rgba(255,255,255,.12);
          color: #D8E9DD;
          font-size: 11px;
        }

        .stock-transfer-page .st-rule strong {
          display: block;
          margin-bottom: 3px;
          color: white;
          font-size: 11px;
        }

        .stock-transfer-page .st-rule span {
          display: block;
          color: #C2D7C9;
          font-size: 10px;
          line-height: 1.6;
        }

        .stock-transfer-page .st-side-links {
          display: grid;
          gap: 9px;
        }

        .stock-transfer-page .st-side-links a {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 10px;
          padding: 11px 12px;
          border: 1px solid rgba(255,255,255,.2);
          border-radius: 9px;
          color: white;
          text-decoration: none;
          font-size: 11px;
          font-weight: 650;
          transition: background .2s;
        }

        .stock-transfer-page .st-side-links a:hover {
          background: rgba(255,255,255,.1);
        }

        .stock-transfer-page .st-history {
          padding: 22px;
          background: white;
          border: 1px solid var(--st-border);
          border-radius: 15px;
        }

        .stock-transfer-page .st-history-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 15px;
          flex-wrap: wrap;
          margin-bottom: 20px;
        }

        .stock-transfer-page .st-history-header h2 {
          margin: 5px 0 6px;
          color: #1E3026;
          font-size: 18px;
          font-weight: 760;
          letter-spacing: -.5px;
        }

        .stock-transfer-page .st-history-header p {
          margin: 0;
          color: #89958D;
          font-size: 11px;
        }

        .stock-transfer-page .st-history-badge {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          padding: 8px 11px;
          border-radius: 8px;
          background: #F0F5F1;
          color: var(--st-green);
          font-size: 10px;
          font-weight: 750;
        }

        .stock-transfer-page .st-table-wrap {
          width: 100%;
          overflow-x: auto;
        }

        .stock-transfer-page .st-table {
          width: 100%;
          min-width: 730px;
          border-collapse: collapse;
          text-align: left;
        }

        .stock-transfer-page .st-table th {
          padding: 12px 13px;
          border-bottom: 1px solid #E9EDE9;
          background: #FAFBFA;
          color: #8A968E;
          font-size: 9px;
          font-weight: 800;
          letter-spacing: .7px;
          text-transform: uppercase;
          white-space: nowrap;
        }

        .stock-transfer-page .st-table td {
          padding: 14px 13px;
          border-bottom: 1px solid #F0F2F0;
          color: #536158;
          font-size: 11px;
          vertical-align: middle;
        }

        .stock-transfer-page .st-table tbody tr:last-child td {
          border-bottom: 0;
        }

        .stock-transfer-page .st-table tbody tr:hover {
          background: #FBFCFB;
        }

        .stock-transfer-page .st-product-name {
          color: #26392E;
          font-weight: 750;
        }

        .stock-transfer-page .st-quantity {
          display: inline-flex;
          padding: 6px 9px;
          border-radius: 7px;
          background: #EAF2ED;
          color: var(--st-green);
          font-size: 11px;
          font-weight: 800;
          font-variant-numeric: tabular-nums;
        }

        .stock-transfer-page .st-branch {
          color: #506157;
          font-weight: 650;
        }

        .stock-transfer-page .st-date {
          color: #7D8981;
          white-space: nowrap;
        }

        .stock-transfer-page .st-empty {
          padding: 38px 15px;
          text-align: center;
          color: #89958D;
        }

        .stock-transfer-page .st-empty-icon {
          display: grid;
          place-items: center;
          width: 43px;
          height: 43px;
          margin: 0 auto 12px;
          border-radius: 13px;
          background: #EFF4F0;
          color: var(--st-green);
          font-size: 19px;
        }

        .stock-transfer-page .st-empty strong {
          display: block;
          margin-bottom: 6px;
          color: #405247;
          font-size: 13px;
        }

        .stock-transfer-page .st-empty span {
          font-size: 11px;
        }

        .stock-transfer-page .st-catalog-note {
          margin: 15px 0 0;
          color: #929D95;
          font-size: 10px;
        }

        @media (max-width: 950px) {
          .stock-transfer-page .st-layout {
            grid-template-columns: 1fr;
          }

          .stock-transfer-page .st-side-panel {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 20px;
          }

          .stock-transfer-page .st-side-panel > div:first-child {
            grid-column: 1 / -1;
          }

          .stock-transfer-page .st-side-divider {
            display: none;
          }
        }

        @media (max-width: 650px) {
          .stock-transfer-page .st-overview {
            grid-template-columns: 1fr 1fr;
            gap: 9px;
          }

          .stock-transfer-page .st-stat {
            padding: 14px;
          }

          .stock-transfer-page .st-stat-value {
            font-size: 23px;
          }

          .stock-transfer-page .st-stat-icon {
            width: 32px;
            height: 32px;
            flex-basis: 32px;
          }

          .stock-transfer-page .st-panel,
          .stock-transfer-page .st-history {
            padding: 16px;
          }

          .stock-transfer-page .st-side-panel {
            display: block;
          }

          .stock-transfer-page .st-side-divider {
            display: block;
          }

          .stock-transfer-page .st-heading {
            align-items: flex-start;
          }

          .stock-transfer-page .st-form-footer {
            align-items: stretch;
          }

          .stock-transfer-page .st-form-footer .st-button {
            width: 100%;
          }
        }

        @media (max-width: 420px) {
          .stock-transfer-page .st-form-grid {
            grid-template-columns: 1fr;
          }

          .stock-transfer-page .st-field.full {
            grid-column: auto;
          }

          .stock-transfer-page .st-route {
            grid-template-columns: minmax(0, 1fr) 24px minmax(0, 1fr);
            gap: 5px;
            padding: 12px 9px;
          }

          .stock-transfer-page .st-route-node {
            gap: 6px;
          }

          .stock-transfer-page .st-route-icon {
            width: 28px;
            height: 28px;
            flex-basis: 28px;
            font-size: 12px;
          }

          .stock-transfer-page .st-route-name {
            font-size: 9px;
          }
        }
      `}</style>

      <div className="imara-page stock-transfer-page">
        <div className="im-flow">

          {/* Navigation */}
          <div className="st-toolbar">
            <Link className="st-back" to="/branches">
              ← Branch network
            </Link>

            <Link
              className="st-button st-button-light"
              to="/reports/inventory"
            >
              View inventory report ↗
            </Link>
          </div>

          {/* Heading */}
          <header className="st-heading">
            <div>
              <p className="st-eyebrow">Inventory / Between locations</p>
              <h1>Stock transfers</h1>
              <p className="lede">
                Move products between your business locations.
                Keep every movement recorded and traceable.
              </p>
            </div>
          </header>

          {/* Overview */}
          <section className="st-overview">

            <article className="st-stat">
              <div>
                <span className="st-stat-label">Total transfers</span>
                <strong className="st-stat-value">
                  {transfers.loading ? '—' : totalTransfers.toLocaleString()}
                </strong>
                <span className="st-stat-note">
                  Recorded movements
                </span>
              </div>
              <span className="st-stat-icon">⇄</span>
            </article>

            <article className="st-stat">
              <div>
                <span className="st-stat-label">Units transferred</span>
                <strong className="st-stat-value">
                  {transfers.loading ? '—' : totalMoved.toLocaleString()}
                </strong>
                <span className="st-stat-note">
                  Total quantity in transfer history
                </span>
              </div>
              <span className="st-stat-icon">▤</span>
            </article>

            <article className="st-stat">
              <div>
                <span className="st-stat-label">Active branches</span>
                <strong className="st-stat-value">
                  {branches.loading ? '—' : activeBranches.length}
                </strong>
                <span className="st-stat-note">
                  Available transfer locations
                </span>
              </div>
              <span className="st-stat-icon">⌖</span>
            </article>

          </section>

          {/* Feedback */}
          {error && (
            <div className="alert error" role="alert">
              {error}
            </div>
          )}

          {message && (
            <div className="alert success" role="status">
              {message}
            </div>
          )}

          {/* Main workspace */}
          <section className="st-layout">

            {/* Transfer form */}
            <form className="st-panel" onSubmit={save}>
              <div className="st-panel-heading">
                <div>
                  <p className="st-eyebrow">Transfer stock</p>
                  <h2>New stock movement</h2>
                  <p>
                    Select a product, choose both locations and
                    specify the quantity to move.
                  </p>
                </div>
              </div>

              <div className="st-form-grid">

                <div className="st-field full">
                  <label htmlFor="transfer-product">
                    Product
                  </label>

                  <select
                    id="transfer-product"
                    required
                    value={form.productId}
                    onChange={set('productId')}
                  >
                    <option value="">Select a product...</option>

                    {products.data.map((product) => (
                      <option value={product.id} key={product.id}>
                        {product.name}
                        {product.sku ? ` · ${product.sku}` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="st-field">
                  <label htmlFor="transfer-source">
                    Source branch
                  </label>

                  <select
                    id="transfer-source"
                    required
                    value={form.fromBranchId}
                    onChange={set('fromBranchId')}
                  >
                    <option value="">Choose source...</option>

                    {activeBranches.map((branch) => (
                      <option value={branch.id} key={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="st-field">
                  <label htmlFor="transfer-destination">
                    Destination branch
                  </label>

                  <select
                    id="transfer-destination"
                    required
                    value={form.toBranchId}
                    onChange={set('toBranchId')}
                  >
                    <option value="">Choose destination...</option>

                    {activeBranches
                      .filter(
                        (branch) =>
                          String(branch.id) !== String(form.fromBranchId)
                      )
                      .map((branch) => (
                        <option value={branch.id} key={branch.id}>
                          {branch.name}
                        </option>
                      ))}
                  </select>
                </div>

                <div className="st-field">
                  <label htmlFor="transfer-quantity">
                    Quantity to transfer
                  </label>

                  <input
                    id="transfer-quantity"
                    required
                    type="number"
                    min="1"
                    step="1"
                    value={form.quantity}
                    onChange={set('quantity')}
                    placeholder="e.g. 25"
                  />
                </div>

                <div className="st-field full">
                  <label htmlFor="transfer-note">
                    Transfer note <span style={{ color: '#9AA49D', fontWeight: 400 }}>(Optional)</span>
                  </label>

                  <input
                    id="transfer-note"
                    maxLength="500"
                    value={form.note}
                    onChange={set('note')}
                    placeholder="Add a reference or reason for this movement"
                  />
                </div>

              </div>

              {/* Route preview */}
              <div className="st-route">
                <div className="st-route-node">
                  <span className="st-route-icon">⌖</span>
                  <div style={{ minWidth: 0 }}>
                    <span className="st-route-label">From</span>
                    <strong className="st-route-name">
                      {sourceBranch?.name || 'Source branch'}
                    </strong>
                  </div>
                </div>

                <span className="st-route-arrow">→</span>

                <div className="st-route-node destination">
                  <span className="st-route-icon">⌖</span>
                  <div style={{ minWidth: 0 }}>
                    <span className="st-route-label">To</span>
                    <strong className="st-route-name">
                      {destinationBranch?.name || 'Destination branch'}
                    </strong>
                  </div>
                </div>
              </div>

              {branches.error && (
                <div className="alert error" role="alert">
                  {branches.error}
                </div>
              )}

              {products.error && (
                <div className="alert error" role="alert">
                  {products.error}
                </div>
              )}

              {activeBranches.length < 2 && (
                <p className="quiet">
                  At least two active, accessible branches are required
                  to create a stock transfer.
                </p>
              )}

              {form.fromBranchId &&
                form.toBranchId &&
                form.fromBranchId === form.toBranchId && (
                  <div className="alert error" role="alert">
                    Source and destination branches must be different.
                  </div>
                )}

              <div className="st-form-footer">
                <p className="st-form-hint">
                  Transfers update both branch inventories and the
                  movement ledger atomically. Reserved stock remains
                  protected.
                </p>

                <button
                  className="st-button st-button-green"
                  type="submit"
                  disabled={!canSubmit}
                >
                  {busy ? 'Recording transfer...' : 'Confirm transfer ↗'}
                </button>
              </div>
            </form>

            {/* Information panel */}
            <aside className="st-side-panel">
              <div>
                <p className="st-eyebrow">Inventory control</p>
                <h2>Every unit has a home.</h2>
                <p>
                  Keep stock balanced across your locations.
                  Every successful transfer is recorded for
                  accountability and inventory tracking.
                </p>
              </div>

              <div>
                <div className="st-side-divider" />

                <div className="st-rule">
                  <span className="st-rule-icon">✓</span>
                  <div>
                    <strong>Recorded movement</strong>
                    <span>
                      Each transfer creates a traceable inventory ledger entry.
                    </span>
                  </div>
                </div>

                <div className="st-rule">
                  <span className="st-rule-icon">⇄</span>
                  <div>
                    <strong>Two-location update</strong>
                    <span>
                      Source and destination stock are updated together.
                    </span>
                  </div>
                </div>

                <div className="st-rule">
                  <span className="st-rule-icon">⌑</span>
                  <div>
                    <strong>Protected reservations</strong>
                    <span>
                      Source stock must be sufficient without using reserved units.
                    </span>
                  </div>
                </div>

                <div className="st-side-divider" />

                <div className="st-side-links">
                  <Link to="/inventory/history">
                    Stock movement history <span>↗</span>
                  </Link>

                  <Link to="/branches">
                    Manage branches <span>↗</span>
                  </Link>
                </div>
              </div>
            </aside>

          </section>

          {/* Transfer history */}
          <section className="st-history">
            <div className="st-history-header">
              <div>
                <p className="st-eyebrow">Movement ledger</p>
                <h2>Recent transfers</h2>
                <p>
                  Review stock movements between your business locations.
                </p>
              </div>

              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <span className="st-history-badge">
                  {transfers.data.length.toLocaleString()} records
                </span>

                <button
                  className="st-button st-button-light"
                  type="button"
                  onClick={transfers.refresh}
                  disabled={transfers.loading}
                >
                  {transfers.loading ? 'Refreshing...' : '↻ Refresh'}
                </button>
              </div>
            </div>

            {transfers.error && (
              <div className="alert error" role="alert">
                {transfers.error}
              </div>
            )}

            {transfers.loading ? (
              <div className="st-empty">
                <div className="st-empty-icon">↻</div>
                <strong>Loading transfer history</strong>
                <span>Please wait while your records are retrieved.</span>
              </div>
            ) : transfers.data.length ? (
              <div className="st-table-wrap">
                <table className="st-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Product</th>
                      <th>Source branch</th>
                      <th>Destination</th>
                      <th>Quantity</th>
                      <th>Note</th>
                    </tr>
                  </thead>

                  <tbody>
                    {transfers.data.map((transfer) => (
                      <tr key={transfer.id}>
                        <td className="st-date">
                          {transfer.created_at
                            ? new Date(transfer.created_at).toLocaleString()
                            : '—'}
                        </td>

                        <td>
                          <span className="st-product-name">
                            {transfer.product_name || '—'}
                          </span>
                        </td>

                        <td>
                          <span className="st-branch">
                            {transfer.from_branch_name || '—'}
                          </span>
                        </td>

                        <td>
                          <span className="st-branch">
                            {transfer.to_branch_name || '—'}
                          </span>
                        </td>

                        <td>
                          <span className="st-quantity">
                            {Number(transfer.quantity).toLocaleString()}
                          </span>
                        </td>

                        <td>{transfer.note || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="st-empty">
                <div className="st-empty-icon">⇄</div>
                <strong>No stock transfers yet</strong>
                <span>
                  Your completed stock transfers will appear here.
                </span>
              </div>
            )}

            {products.data.length > 0 && (
              <p className="st-catalog-note">
                {products.data.length.toLocaleString()} catalog products
                {' · '}
                Branch inventory may differ by location.
              </p>
            )}
          </section>

        </div>
      </div>
    </main>
  );
}

export default StockTransfersPage;
