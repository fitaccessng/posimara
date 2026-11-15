
import { useState } from 'react';
import {
  apiPaths,
  mutateApi,
  useApiCollection,
  formatNumber,
  ApiStatus,
  RecordTable,
  PageStyles,
} from "../AnalyticsSettingsShared.jsx";
import { useConfirm } from '../useConfirm.js';

const newReturnLine = () => ({
  key: crypto.randomUUID(),
  productId: '',
  quantity: '1',
  restock: false,
});

export function RefundsPage({
  endpoint = apiPaths.refunds,
  title = 'Refunds',
} = {}) {
  const data = useApiCollection(endpoint, title.toLowerCase());
  const orders = useApiCollection(apiPaths.orders, 'orders for refunds');
  const confirm = useConfirm();

  const [query, setQuery] = useState('');
  const [orderId, setOrderId] = useState(
    () => new URLSearchParams(window.location.search).get('orderId') || ''
  );
  const [orderSearch, setOrderSearch] = useState('');
  const [paymentId, setPaymentId] = useState(
    () => new URLSearchParams(window.location.search).get('paymentId') || ''
  );
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [returnLines, setReturnLines] = useState([]);
  const [busy, setBusy] = useState(false);
  const [busyRefundId, setBusyRefundId] = useState('');
  const [mutationError, setMutationError] = useState('');
  const [message, setMessage] = useState('');

  const filtered = data.records.filter((record) =>
    JSON.stringify(record).toLowerCase().includes(query.toLowerCase())
  );

  const eligibleOrders = orders.records.filter((order) =>
    ['paid', 'partially_refunded'].includes(
      String(order.payment_status || '').toLowerCase()
    )
  );

  const selectedOrder = eligibleOrders.find((order) => order.id === orderId);
  const orderSearchValue = selectedOrder?.order_number || orderSearch;

  const returnedItems = returnLines
    .filter((line) => line.productId && Number(line.quantity) > 0)
    .map(({ productId, quantity, restock }) => ({
      productId,
      quantity: Number(quantity),
      restock,
    }));

  // Dynamic metrics
  const refundMetrics = {
    total: data.records
      .filter((record) => record.status === 'approved')
      .reduce((sum, record) => sum + Number(record.amount || 0), 0),

    pending: data.records.filter(
      (record) => record.status === 'pending'
    ).length,

    approved: data.records.filter(
      (record) => record.status === 'approved'
    ).length,

    rejected: data.records.filter(
      (record) => record.status === 'rejected'
    ).length,
  };

  function remainingReturnQuantity(productId) {
    const purchasedQuantity = Number(
      selectedOrder?.items?.find(
        (item) => item.product_id === productId
      )?.quantity || 0
    );

    const reservedQuantity = data.records
      .filter(
        (record) =>
          record.order_id === orderId &&
          ['pending', 'approved'].includes(record.status)
      )
      .flatMap((record) => record.returnedItems || [])
      .filter((item) => item.productId === productId)
      .reduce((sum, item) => sum + Number(item.quantity || 0), 0);

    return Math.max(0, purchasedQuantity - reservedQuantity);
  }

  function updateReturnLine(key, field, value) {
    setReturnLines((current) =>
      current.map((line) =>
        line.key === key ? { ...line, [field]: value } : line
      )
    );
  }

  async function submitRequest(event) {
    event.preventDefault();
    setMutationError('');
    setMessage('');
    setBusy(true);

    try {
      await mutateApi(endpoint, 'POST', {
        orderId,
        ...(paymentId ? { paymentId } : {}),
        ...(amount.trim() ? { amount: Number(amount) } : {}),
        reason: reason.trim(),
        returnedItems,
      });

      setAmount('');
      setReason('');
      setReturnLines([]);

      setMessage(
        returnedItems.length
          ? 'Refund request created. The server calculated the maximum for returned quantities when no amount was entered; money and stock change only after approval.'
          : 'Refund request created as pending. No money or stock changes until approval.'
      );

      data.retry();
    } catch (error) {
      setMutationError(
        error.message || 'Refund request could not be created.'
      );
    } finally {
      setBusy(false);
    }
  }

  async function transitionRefund(refundId, status) {
    if (
      !await confirm({
        title: `${status === 'approved' ? 'Approve' : 'Reject'} ${title.toLowerCase()}?`,
        message:
          status === 'approved'
            ? 'Approving changes the payment ledger and may restock items marked resalable.'
            : 'Rejecting closes this request without changing stock.',
        confirmLabel:
          status === 'approved' ? 'Approve request' : 'Reject request',
        danger: status === 'rejected',
      })
    ) return;

    setMutationError('');
    setMessage('');
    setBusyRefundId(refundId);

    try {
      await mutateApi(
        `${endpoint}/${encodeURIComponent(refundId)}`,
        'PATCH',
        { status }
      );

      setMessage(`${title.slice(0, -1)} ${status}.`);
      data.retry();
      orders.retry();
    } catch (error) {
      setMutationError(
        error.message || `Refund could not be ${status}.`
      );
    } finally {
      setBusyRefundId('');
    }
  }

  return (
    <main className="im-page">
      <PageStyles />

      <style>{`
        .im-page .im-metrics-grid {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 16px;
          margin: 22px 0;
        }

        .im-page .im-metric-card {
          display: flex;
          flex-direction: column;
          gap: 17px;
          min-width: 0;
          padding: 20px;
          background: #fff;
          border: 1px solid #e8ede8;
          border-radius: 15px;
          transition: transform .2s ease, box-shadow .2s ease,
            border-color .2s ease;
        }

        .im-page .im-metric-card:hover {
          transform: translateY(-2px);
          border-color: #c5d6c9;
          box-shadow: 0 8px 24px rgba(32,77,61,.06);
        }

        .im-page .im-metric-top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
        }

        .im-page .im-metric-label {
          color: #75827a;
          font-size: .8rem;
          font-weight: 600;
        }

        .im-page .im-metric-icon {
          width: 38px;
          height: 38px;
          display: grid;
          place-items: center;
          flex-shrink: 0;
          border-radius: 11px;
          font-size: 19px;
          font-weight: 700;
        }

        .im-page .im-metric-icon.green {
          color: #245b40;
          background: #e9f3eb;
        }

        .im-page .im-metric-icon.orange {
          color: #a36a18;
          background: #fff3df;
        }

        .im-page .im-metric-icon.red {
          color: #b54c4c;
          background: #fcecec;
        }

        .im-page .im-metric-value {
          color: #203a2e;
          font-size: clamp(1.5rem, 2.2vw, 2rem);
          font-weight: 750;
          letter-spacing: -1.2px;
          line-height: 1.2;
          overflow-wrap: anywhere;
          font-variant-numeric: tabular-nums;
        }

        .im-page .im-metric-description {
          color: #89938d;
          font-size: .75rem;
          margin-top: -10px;
        }

        .im-page .im-refund-form {
          display: grid;
          grid-template-columns: repeat(2,minmax(0,1fr));
          gap: 14px;
          align-items: end;
        }

        .im-page .im-refund-form label {
          display: grid;
          gap: 7px;
          color: #52645a;
          font-size: .78rem;
          font-weight: 700;
        }

        .im-page .im-refund-form input,
        .im-page .im-refund-form select {
          width: 100%;
          min-height: 44px;
          padding: 10px 12px;
          border: 1px solid #dce5da;
          border-radius: 9px;
          background: #fff;
          color: #203a2e;
        }

        .im-page .im-primary-button {
          border: 0;
          border-radius: 9px;
          padding: 10px 13px;
          background: #204d3d;
          color: #fff;
          font: 700 .77rem ui-sans-serif,system-ui;
          cursor: pointer;
        }

        .im-page .im-primary-button:disabled {
          opacity: .55;
          cursor: wait;
        }

        .im-page .im-refund-actions {
          display: grid;
          gap: 10px;
          margin-top: 16px;
        }

        .im-page .im-refund-actions article {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 14px;
          padding: 14px;
          border: 1px solid #e4e9e3;
          border-radius: 12px;
          background: #fbfcf8;
        }

        .im-page .im-refund-actions article > div:first-child {
          display: grid;
          gap: 4px;
        }

        .im-page .im-refund-actions span,
        .im-page .im-refund-actions small {
          color: #75817b;
          font-size: .76rem;
        }

        .im-page .im-refund-actions article > div:last-child {
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .im-page .im-return-line {
          display: grid;
          grid-template-columns: minmax(0,1.3fr) minmax(85px,.5fr) minmax(165px,.8fr) auto;
          gap: 9px;
          align-items: end;
        }

        .im-page .im-check-label {
          display: flex !important;
          align-items: center;
          gap: 8px;
          min-height: 44px;
        }

        .im-page .im-check-label input {
          width: auto;
          min-height: 0;
        }

        .im-page .im-muted-action {
          border: 1px solid #dce5da;
          border-radius: 8px;
          background: #fff;
          padding: 10px 12px;
          color: #204d3d;
          font-weight: 700;
          cursor: pointer;
        }

        .im-page .im-muted-action:disabled {
          opacity: .5;
          cursor: not-allowed;
        }

        @media(max-width: 900px) {
          .im-page .im-metrics-grid {
            grid-template-columns: repeat(2,minmax(0,1fr));
          }
        }

        @media(max-width: 680px) {
          .im-page .im-refund-form {
            grid-template-columns: 1fr;
          }

          .im-page .im-refund-actions article {
            align-items: flex-start;
            flex-direction: column;
          }

          .im-page .im-return-line {
            grid-template-columns: 1fr 1fr;
          }

          .im-page .im-return-line label:first-child {
            grid-column: 1/-1;
          }
        }

        @media(max-width: 480px) {
          .im-page .im-metrics-grid {
            gap: 10px;
          }

          .im-page .im-metric-card {
            padding: 15px;
            gap: 14px;
            border-radius: 13px;
          }

          .im-page .im-metric-value {
            font-size: 1.4rem;
          }

          .im-page .im-metric-label {
            font-size: .73rem;
          }
        }
      `}</style>

      <div className="im-wrap im-flow">

        {/* PAGE HEADER */}
        <header className="im-head">
          <div>
            <div className="im-eyebrow">Payments / Returns</div>
            <h1>{title}</h1>
            <p className="im-lede">
              Search the original paid order, record a reason and returned
              products, then review the request before it changes the
              payment ledger or stock.
            </p>
          </div>

          <div className="im-head-aside">
            <strong>
              <i className="im-live-dot" /> {title} source
            </strong>
            GET {endpoint}
          </div>
        </header>

        {/* METRIC CARDS */}
        <section className="im-metrics-grid" aria-label="Refund metrics">

          <article className="im-metric-card">
            <div className="im-metric-top">
              <span className="im-metric-label">Total refunded</span>
              <span className="im-metric-icon green">₦</span>
            </div>
            <div className="im-metric-value">
              ₦{formatNumber(refundMetrics.total)}
            </div>
            <div className="im-metric-description">
              Successfully approved refunds
            </div>
          </article>

          <article className="im-metric-card">
            <div className="im-metric-top">
              <span className="im-metric-label">Pending requests</span>
              <span className="im-metric-icon orange">◷</span>
            </div>
            <div className="im-metric-value">
              {formatNumber(refundMetrics.pending)}
            </div>
            <div className="im-metric-description">
              Awaiting review and approval
            </div>
          </article>

          <article className="im-metric-card">
            <div className="im-metric-top">
              <span className="im-metric-label">Approved refunds</span>
              <span className="im-metric-icon green">✓</span>
            </div>
            <div className="im-metric-value">
              {formatNumber(refundMetrics.approved)}
            </div>
            <div className="im-metric-description">
              Successfully processed requests
            </div>
          </article>

          <article className="im-metric-card">
            <div className="im-metric-top">
              <span className="im-metric-label">Rejected requests</span>
              <span className="im-metric-icon red">×</span>
            </div>
            <div className="im-metric-value">
              {formatNumber(refundMetrics.rejected)}
            </div>
            <div className="im-metric-description">
              Requests that were declined
            </div>
          </article>

        </section>

        {/* FEEDBACK */}
        {(mutationError || message) && (
          <div
            className={mutationError ? 'im-status im-status-error' : 'im-note'}
            role={mutationError ? 'alert' : 'status'}
          >
            {mutationError || message}
          </div>
        )}

        {/* NEW REFUND REQUEST */}
        <section className="im-panel">
          <div className="im-panel-top">
            <div>
              <div className="im-kicker">New request</div>
              <h2>Request a refund</h2>
              <p>
                Only paid orders with a remaining refundable balance can
                be selected. A pending request reserves its balance and
                returned quantities.
              </p>
            </div>
            <span className="im-tag">POST {endpoint}</span>
          </div>

          <form className="im-refund-form" onSubmit={submitRequest}>
            <label>
              Search original order / transaction

              <input
                required
                list="refund-order-options"
                value={orderSearchValue}
                onChange={(event) => {
                  const value = event.target.value.trim();

                  const match = eligibleOrders.find((order) =>
                    [
                      order.order_number,
                      order.payment_reference,
                      order.id,
                    ].some(
                      (candidate) =>
                        String(candidate || '').toLowerCase() ===
                        value.toLowerCase()
                    )
                  );

                  setOrderSearch(value);
                  setOrderId(match?.id || '');
                  setPaymentId(match?.payment_id || '');
                  setReturnLines([]);
                }}
                placeholder="Search order number or payment reference"
              />

              <datalist id="refund-order-options">
                {eligibleOrders.flatMap((order) => [
                  <option
                    value={order.order_number}
                    label={`${order.payment_reference || order.id} · ${formatNumber(order.total)}`}
                    key={`${order.id}-number`}
                  />,
                  ...(order.payment_reference
                    ? [
                        <option
                          value={order.payment_reference}
                          label={`${order.order_number} · ${formatNumber(order.total)}`}
                          key={`${order.id}-payment`}
                        />,
                      ]
                    : []),
                ])}
              </datalist>
            </label>

            <label>
              Refund amount
              <input
                type="number"
                min="0.01"
                step="0.01"
                required={returnedItems.length === 0}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder={
                  returnedItems.length
                    ? 'Calculated by server'
                    : 'Required for a no-return refund'
                }
              />
            </label>

            <label className="wide">
              Reason
              <input
                required
                minLength="2"
                maxLength="500"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="e.g. damaged item, customer changed their mind"
              />
            </label>

            {returnLines.map((line) => {
              const maxQuantity = remainingReturnQuantity(line.productId);

              return (
                <div className="im-return-line wide" key={line.key}>
                  <label>
                    Returned product
                    <select
                      required
                      value={line.productId}
                      disabled={!selectedOrder}
                      onChange={(event) =>
                        updateReturnLine(
                          line.key,
                          'productId',
                          event.target.value
                        )
                      }
                    >
                      <option value="">Select product</option>

                      {selectedOrder?.items?.map((item) => (
                        <option
                          value={item.product_id}
                          key={item.id}
                          disabled={
                            remainingReturnQuantity(item.product_id) < 1 ||
                            returnLines.some(
                              (other) =>
                                other.key !== line.key &&
                                other.productId === item.product_id
                            )
                          }
                        >
                          {item.product_name} · bought {item.quantity}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label>
                    Quantity
                    <input
                      required
                      type="number"
                      min="1"
                      max={maxQuantity || 1}
                      step="1"
                      value={line.quantity}
                      onChange={(event) =>
                        updateReturnLine(
                          line.key,
                          'quantity',
                          event.target.value
                        )
                      }
                    />
                  </label>

                  <label className="im-check-label">
                    <input
                      type="checkbox"
                      checked={line.restock}
                      onChange={(event) =>
                        updateReturnLine(
                          line.key,
                          'restock',
                          event.target.checked
                        )
                      }
                    />
                    Resalable; restock after approval
                  </label>

                  <button
                    type="button"
                    className="im-muted-action"
                    aria-label="Remove returned product"
                    onClick={() =>
                      setReturnLines((current) =>
                        current.filter((entry) => entry.key !== line.key)
                      )
                    }
                  >
                    Remove
                  </button>
                </div>
              );
            })}

            <button
              type="button"
              className="im-muted-action"
              disabled={!selectedOrder}
              onClick={() =>
                setReturnLines((current) => [
                  ...current,
                  newReturnLine(),
                ])
              }
            >
              + Add returned product
            </button>

            <button
              type="submit"
              className="im-primary-button"
              disabled={
                busy ||
                orders.status === 'loading' ||
                !eligibleOrders.length
              }
            >
              {busy ? 'Submitting…' : 'Create pending request'}
            </button>
          </form>

          {orders.status === 'error' && (
            <ApiStatus resource={orders} emptyText="" />
          )}

          {orders.status === 'ready' && !eligibleOrders.length && (
            <div className="im-note">
              No paid or partially refunded orders are available to
              request a refund against.
            </div>
          )}
        </section>

        {/* REFUND QUEUE */}
        <section className="im-panel">
          <div className="im-panel-top">
            <div>
              <div className="im-kicker">Refund queue</div>
              <h2>All refund requests</h2>
              <p>
                Request and approval staff, payment/order links and item
                restock decisions are included in each record.
              </p>
            </div>
            <span className="im-tag">GET {endpoint}</span>
          </div>

          <input
            className="im-search"
            aria-label="Search refunds"
            placeholder="Search order, refund, staff or reason"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />

          <div className="im-offset">
            {data.status !== 'ready' || !data.records.length ? (
              <ApiStatus
                resource={data}
                emptyText="No refunds have been returned."
              />
            ) : filtered.length ? (
              <>
                <RecordTable records={filtered} />

                <div className="im-refund-actions">
                  {filtered
                    .filter((record) => record.status === 'pending')
                    .map((record) => (
                      <article key={record.id}>
                        <div>
                          <strong>
                            {record.order_number || record.order_id}
                          </strong>

                          <span>
                            {formatNumber(record.amount)} ·{' '}
                            {record.reason || 'No reason provided'}
                          </span>

                          <small>
                            Requested by {record.requested_by_name || 'staff'}
                            {' · '}
                            {record.returnedItems?.length
                              ? `${record.returnedItems.length} return line(s)`
                              : 'No inventory return'}
                          </small>
                        </div>

                        <div>
                          <button
                            type="button"
                            className="im-text-button"
                            disabled={busyRefundId === record.id}
                            onClick={() =>
                              transitionRefund(record.id, 'rejected')
                            }
                          >
                            Reject
                          </button>

                          <button
                            type="button"
                            className="im-primary-button"
                            disabled={busyRefundId === record.id}
                            onClick={() =>
                              transitionRefund(record.id, 'approved')
                            }
                          >
                            {busyRefundId === record.id
                              ? 'Saving…'
                              : 'Approve'}
                          </button>
                        </div>
                      </article>
                    ))}
                </div>
              </>
            ) : (
              <div className="im-status im-status-empty">
                <strong>No matches</strong>
                <span>Try a different search term.</span>
              </div>
            )}
          </div>
        </section>

      </div>
    </main>
  );
}

export function ReturnsPage() {
  return <RefundsPage endpoint="/api/returns" title="Returns" />;
}

export default RefundsPage;
