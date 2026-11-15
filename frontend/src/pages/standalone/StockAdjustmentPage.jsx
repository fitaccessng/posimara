
import { useState } from "react";
import {
  styles,
  useResource,
  usePost
} from "../CatalogOperationsShared.jsx";
import { useConfirm } from '../useConfirm.js';

export function StockAdjustmentPage() {
  const confirm = useConfirm();
  const { data = [], error: loadError } = useResource('/products');
  const { data: branches = [], error: branchError } = useResource('/branches');
  const { refresh } = useResource('/inventory');

  const {
    busy,
    message,
    error,
    submit
  } = usePost('/inventory/adjustments', refresh);

  const [productId, setProductId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('cycle count');

  const products = Array.isArray(data) ? data : [];
  const branchList = Array.isArray(branches) ? branches : [];

  const selectedProduct = products.find(
    (item) => String(item.id) === String(productId)
  );

  const numericQuantity = Number(quantity);
  const validQuantity =
    quantity !== '' &&
    Number.isInteger(numericQuantity) &&
    numericQuantity !== 0;

  const isIncrease = numericQuantity > 0;

  async function save(event) {
    event.preventDefault();

    if (!productId || !validQuantity) return;

    if (numericQuantity < 0 && !await confirm({
      title: 'Remove stock?',
      message: `${Math.abs(numericQuantity)} ${Math.abs(numericQuantity) === 1 ? 'unit' : 'units'} of ${selectedProduct?.name || 'this product'} will be removed from ${branchId ? branchList.find((branch) => String(branch.id) === String(branchId))?.name || 'the selected branch' : 'the default branch'}. This creates a permanent inventory movement.`,
      confirmLabel: 'Remove stock',
      danger: true,
    })) return;

    if (await submit({
      productId,
      ...(branchId ? { branchId } : {}),
      quantity: numericQuantity,
      reason
    })) {
      setQuantity('');
      setReason('cycle count');
    }
  }

  return (
    <main className="imara-page">
      <style>{`
        ${styles}

        .imara-page .adjustment-page {
          display: flex;
          flex-direction: column;
          gap: 23px;
        }

        .imara-page .adjustment-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 18px;
          flex-wrap: wrap;
        }

        .imara-page .adjustment-header h1 {
          margin: 5px 0 8px;
          font-size: clamp(28px, 4vw, 36px);
          letter-spacing: -1.4px;
        }

        .imara-page .adjustment-endpoint {
          display: flex;
          flex-direction: column;
          gap: 6px;
          padding: 11px 14px;
          border: 1px solid #e8ebe5;
          border-radius: 12px;
          background: #fff;
          color: #85867e;
          font-size: 10px;
          overflow-wrap: anywhere;
        }

        .imara-page .adjustment-endpoint strong {
          color: #204d3d;
          letter-spacing: .7px;
        }

        .imara-page .adjustment-overview {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 14px;
        }

        .imara-page .adjustment-info-card {
          display: flex;
          align-items: center;
          gap: 13px;
          padding: 17px;
          border: 1px solid #ecebe5;
          border-radius: 15px;
          background: #fff;
        }

        .imara-page .adjustment-info-icon {
          display: grid;
          place-items: center;
          flex-shrink: 0;
          width: 39px;
          height: 39px;
          border-radius: 12px;
          background: #edf3ef;
          color: #204d3d;
          font-size: 18px;
        }

        .imara-page .adjustment-info-card strong {
          display: block;
          margin-bottom: 4px;
          color: #30352f;
          font-size: 13px;
        }

        .imara-page .adjustment-info-card span {
          color: #92938c;
          font-size: 11px;
        }

        .imara-page .adjustment-layout {
          display: grid;
          grid-template-columns: minmax(0, 1.5fr) minmax(270px, .8fr);
          gap: 18px;
          align-items: start;
        }

        .imara-page .adjustment-form-panel {
          min-width: 0;
          padding: 23px;
          border: 1px solid #ecebe5;
          border-radius: 18px;
          background: #fff;
        }

        .imara-page .adjustment-panel-heading {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 14px;
          margin-bottom: 22px;
        }

        .imara-page .adjustment-panel-heading h2 {
          margin: 0 0 6px;
          color: #30352f;
          font-size: 18px;
          letter-spacing: -.4px;
        }

        .imara-page .adjustment-panel-heading p {
          margin: 0;
          color: #85867e;
          font-size: 12px;
          line-height: 1.6;
        }

        .imara-page .adjustment-step {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 30px;
          height: 30px;
          border-radius: 10px;
          background: #edf3ef;
          color: #204d3d;
          font-size: 12px;
          font-weight: 800;
          flex-shrink: 0;
        }

        .imara-page .adjustment-form {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 17px;
        }

        .imara-page .adjustment-form label {
          display: flex;
          flex-direction: column;
          gap: 8px;
          color: #515c53;
          font-size: 12px;
          font-weight: 650;
        }

        .imara-page .adjustment-form label.wide {
          grid-column: 1 / -1;
        }

        .imara-page .adjustment-form input,
        .imara-page .adjustment-form select {
          width: 100%;
          min-height: 46px;
          padding: 11px 13px;
          border: 1px solid #e2e7df;
          border-radius: 10px;
          outline: none;
          background: #fff;
          color: #30352f;
          font: inherit;
          font-size: 12px;
          transition: border-color .2s, box-shadow .2s;
        }

        .imara-page .adjustment-form input:focus,
        .imara-page .adjustment-form select:focus {
          border-color: #204d3d;
          box-shadow: 0 0 0 3px rgba(32,77,61,.08);
        }

        .imara-page .adjustment-form input::placeholder {
          color: #a5a79f;
        }

        .imara-page .adjustment-quantity-wrap {
          position: relative;
        }

        .imara-page .adjustment-quantity-wrap input {
          padding-left: 43px;
          font-size: 15px;
          font-weight: 750;
        }

        .imara-page .adjustment-quantity-prefix {
          position: absolute;
          left: 14px;
          top: 50%;
          transform: translateY(-50%);
          color: #204d3d;
          font-size: 16px;
          font-weight: 800;
          pointer-events: none;
        }

        .imara-page .adjustment-help {
          margin: 7px 0 0;
          color: #92938c;
          font-size: 10px;
          font-weight: 400;
          line-height: 1.5;
        }

        .imara-page .adjustment-direction {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 13px;
          border-radius: 11px;
          background: #f6f8f5;
          border: 1px solid #e9ede7;
        }

        .imara-page .adjustment-direction.increase {
          background: #eff6f0;
          border-color: #dce9de;
        }

        .imara-page .adjustment-direction.decrease {
          background: #fff5eb;
          border-color: #f0e1ce;
        }

        .imara-page .adjustment-direction-icon {
          display: grid;
          place-items: center;
          width: 34px;
          height: 34px;
          border-radius: 10px;
          background: #fff;
          color: #204d3d;
          font-size: 17px;
          font-weight: 800;
        }

        .imara-page .adjustment-direction.decrease .adjustment-direction-icon {
          color: #b47a32;
        }

        .imara-page .adjustment-direction strong {
          display: block;
          margin-bottom: 3px;
          color: #30352f;
          font-size: 12px;
        }

        .imara-page .adjustment-direction span {
          color: #85867e;
          font-size: 10px;
        }

        .imara-page .adjustment-submit-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 15px;
          flex-wrap: wrap;
          padding-top: 18px;
          border-top: 1px solid #eff0eb;
        }

        .imara-page .adjustment-submit-row p {
          margin: 0;
          color: #92938c;
          font-size: 10px;
          line-height: 1.5;
        }

        .imara-page .adjustment-submit {
          border: 0;
          border-radius: 10px;
          padding: 13px 18px;
          background: #204d3d;
          color: #fff;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
          transition: background .2s, transform .2s;
        }

        .imara-page .adjustment-submit:hover:not(:disabled) {
          background: #173c2e;
          transform: translateY(-1px);
        }

        .imara-page .adjustment-submit:disabled {
          opacity: .5;
          cursor: not-allowed;
        }

        .imara-page .adjustment-side {
          display: flex;
          flex-direction: column;
          gap: 15px;
        }

        .imara-page .adjustment-preview {
          padding: 21px;
          border: 1px solid #ecebe5;
          border-radius: 17px;
          background: #fff;
        }

        .imara-page .adjustment-preview h3 {
          margin: 0 0 6px;
          color: #30352f;
          font-size: 16px;
        }

        .imara-page .adjustment-preview > p {
          margin: 0;
          color: #85867e;
          font-size: 11px;
          line-height: 1.6;
        }

        .imara-page .adjustment-preview-value {
          display: flex;
          align-items: center;
          justify-content: center;
          min-height: 120px;
          margin: 17px 0;
          border-radius: 14px;
          background: #f6f8f5;
          color: #204d3d;
          font-size: 42px;
          font-weight: 800;
          letter-spacing: -2px;
        }

        .imara-page .adjustment-preview-value.negative {
          background: #fff5eb;
          color: #b47a32;
        }

        .imara-page .adjustment-preview-meta {
          display: flex;
          flex-direction: column;
          gap: 12px;
          padding-top: 14px;
          border-top: 1px solid #eff0eb;
        }

        .imara-page .adjustment-preview-meta div {
          display: flex;
          justify-content: space-between;
          gap: 10px;
          color: #85867e;
          font-size: 11px;
        }

        .imara-page .adjustment-preview-meta strong {
          color: #30352f;
          text-align: right;
          overflow-wrap: anywhere;
        }

        .imara-page .adjustment-audit {
          padding: 20px;
          border-radius: 17px;
          background: #204d3d;
          color: #fff;
        }

        .imara-page .adjustment-audit .kicker {
          color: #b9d0c1;
        }

        .imara-page .adjustment-audit h3 {
          margin: 10px 0 8px;
          color: #fff;
          font-size: 17px;
        }

        .imara-page .adjustment-audit p {
          margin: 0;
          color: #c5d6ca;
          font-size: 11px;
          line-height: 1.7;
        }

        .imara-page .adjustment-audit-list {
          display: grid;
          gap: 11px;
          margin-top: 18px;
          padding-top: 16px;
          border-top: 1px solid rgba(255,255,255,.15);
        }

        .imara-page .adjustment-audit-list span {
          display: flex;
          align-items: center;
          gap: 9px;
          color: #d3e0d6;
          font-size: 11px;
        }

        .imara-page .adjustment-audit-list b {
          color: #a9d1b1;
        }

        @media (max-width: 950px) {
          .imara-page .adjustment-layout {
            grid-template-columns: 1fr;
          }

          .imara-page .adjustment-side {
            display: grid;
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
        }

        @media (max-width: 650px) {
          .imara-page .adjustment-page {
            gap: 17px;
          }

          .imara-page .adjustment-overview {
            grid-template-columns: 1fr;
            gap: 9px;
          }

          .imara-page .adjustment-info-card {
            padding: 13px;
          }

          .imara-page .adjustment-form-panel {
            padding: 17px;
          }

          .imara-page .adjustment-form {
            grid-template-columns: 1fr;
            gap: 14px;
          }

          .imara-page .adjustment-form label.wide {
            grid-column: auto;
          }

          .imara-page .adjustment-side {
            grid-template-columns: 1fr;
          }

          .imara-page .adjustment-submit-row {
            align-items: stretch;
            flex-direction: column;
          }

          .imara-page .adjustment-submit {
            width: 100%;
          }
        }
      `}</style>

      <div className="adjustment-page">
        <header className="adjustment-header">
          <div>
            <p className="kicker">Inventory / Movement</p>
            <h1>Stock adjustment</h1>
            <p className="lede">
              Correct inventory levels with clear, traceable stock movements.
            </p>
          </div>

          <div className="adjustment-endpoint">
            <strong>ADJUSTMENT ENDPOINT</strong>
            <span>POST /api/inventory/adjustments</span>
          </div>
        </header>

        <section className="adjustment-overview">
          <div className="adjustment-info-card">
            <div className="adjustment-info-icon">＋</div>
            <div>
              <strong>Add stock</strong>
              <span>Use a positive quantity</span>
            </div>
          </div>

          <div className="adjustment-info-card">
            <div className="adjustment-info-icon">−</div>
            <div>
              <strong>Remove stock</strong>
              <span>Use a negative quantity</span>
            </div>
          </div>

          <div className="adjustment-info-card">
            <div className="adjustment-info-icon">✓</div>
            <div>
              <strong>Audit ready</strong>
              <span>Every adjustment has a reason</span>
            </div>
          </div>
        </section>

        <section className="adjustment-layout">
          <div className="adjustment-form-panel">
            <div className="adjustment-panel-heading">
              <div>
                <h2>Adjustment entry</h2>
                <p>
                  Select a product, choose the branch and enter the stock
                  difference you want to record.
                </p>
              </div>
              <span className="adjustment-step">01</span>
            </div>

            <form className="adjustment-form" onSubmit={save}>
              <label className="wide">
                Product
                <select
                  required
                  value={productId}
                  onChange={(event) => setProductId(event.target.value)}
                >
                  <option value="">Choose a product...</option>
                  {products.map((item) => (
                    <option value={item.id} key={item.id}>
                      {item.name} · {item.sku || item.id}
                    </option>
                  ))}
                </select>
                <span className="adjustment-help">
                  Select the product whose inventory you want to adjust.
                </span>
              </label>

              <label>
                Branch
                <select
                  value={branchId}
                  onChange={(event) => setBranchId(event.target.value)}
                >
                  <option value="">Default branch</option>
                  {branchList.map((branch) => (
                    <option value={branch.id} key={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Quantity adjustment
                <div className="adjustment-quantity-wrap">
                  <span className="adjustment-quantity-prefix">
                    {numericQuantity > 0 ? '+' : numericQuantity < 0 ? '−' : '±'}
                  </span>
                  <input
                    required
                    type="number"
                    step="1"
                    value={quantity}
                    onChange={(event) => setQuantity(event.target.value)}
                    placeholder="e.g. 12 or -3"
                  />
                </div>
                <span className="adjustment-help">
                  Enter a whole number. Decimals are not accepted.
                </span>
              </label>

              <div className={`adjustment-direction ${
                validQuantity
                  ? isIncrease ? 'increase' : 'decrease'
                  : ''
              }`}>
                <div className="adjustment-direction-icon">
                  {validQuantity ? (isIncrease ? '↗' : '↘') : '↔'}
                </div>
                <div>
                  <strong>
                    {!validQuantity
                      ? 'Waiting for quantity'
                      : isIncrease
                        ? 'Stock increase'
                        : 'Stock decrease'}
                  </strong>
                  <span>
                    {!validQuantity
                      ? 'Your adjustment direction will appear here.'
                      : isIncrease
                        ? `${Math.abs(numericQuantity)} units will be added.`
                        : `${Math.abs(numericQuantity)} units will be removed.`}
                  </span>
                </div>
              </div>

              <label className="wide">
                Reason for adjustment
                <input
                  required
                  minLength="2"
                  maxLength="200"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Cycle count, receiving, correction..."
                />
                <span className="adjustment-help">
                  Add a clear reason to support inventory auditing.
                </span>
              </label>

              {(loadError || branchError) && (
                <div className="alert error wide" role="alert">
                  {loadError || branchError}
                </div>
              )}

              {error && (
                <div className="alert error wide" role="alert">
                  {error}
                </div>
              )}

              {message && (
                <div className="alert success wide" role="status">
                  {message}
                </div>
              )}

              <div className="adjustment-submit-row wide">
                <p>
                  This action posts a stock movement to your inventory records.
                </p>

                <button
                  type="submit"
                  className="adjustment-submit"
                  disabled={
                    busy ||
                    !productId ||
                    !validQuantity ||
                    !reason.trim()
                  }
                >
                  {busy ? 'Posting adjustment...' : 'Post adjustment ↗'}
                </button>
              </div>
            </form>
          </div>

          <aside className="adjustment-side">
            <div className="adjustment-preview">
              <p className="kicker">Adjustment preview</p>
              <h3>Movement summary</h3>
              <p>
                Review the adjustment details before submitting.
              </p>

              <div className={`adjustment-preview-value ${
                validQuantity && !isIncrease ? 'negative' : ''
              }`}>
                {validQuantity
                  ? `${numericQuantity > 0 ? '+' : ''}${numericQuantity.toLocaleString()}`
                  : '± 0'}
              </div>

              <div className="adjustment-preview-meta">
                <div>
                  <span>Product</span>
                  <strong>{selectedProduct?.name || 'Not selected'}</strong>
                </div>
                <div>
                  <span>Branch</span>
                  <strong>
                    {branchList.find(
                      (branch) => String(branch.id) === String(branchId)
                    )?.name || 'Default branch'}
                  </strong>
                </div>
                <div>
                  <span>Movement</span>
                  <strong>
                    {!validQuantity
                      ? 'Not set'
                      : isIncrease ? 'Stock in' : 'Stock out'}
                  </strong>
                </div>
              </div>
            </div>

            <div className="adjustment-audit">
              <p className="kicker">Inventory integrity</p>
              <h3>Movement, not overwrite.</h3>
              <p>
                Stock adjustments are recorded as signed quantity changes.
                Your selected reason is sent with the movement for audit
                tracking.
              </p>

              <div className="adjustment-audit-list">
                <span><b>✓</b> Product-linked adjustment</span>
                <span><b>✓</b> Optional branch selection</span>
                <span><b>✓</b> Reason recorded with movement</span>
                <span><b>✓</b> Inventory refresh after submission</span>
              </div>
            </div>
          </aside>
        </section>
      </div>
    </main>
  );
}

export default StockAdjustmentPage;
