
import {
  apiPaths,
  useApiCollection,
  valueFor,
  numberFor,
  formatNumber,
  ApiStatus,
  RecordTable,
  PageStyles,
} from '../AnalyticsSettingsShared.jsx';

export function InventoryReportsPage() {
  const data = useApiCollection(
    apiPaths.inventory,
    'inventory report data'
  );

  const records = data.records || [];

  const units = records.reduce(
    (sum, row) => sum + (numberFor(valueFor(row, ['quantity'])) || 0),
    0
  );

  const reserved = records.reduce(
    (sum, row) => sum + (numberFor(valueFor(row, ['reserved'])) || 0),
    0
  );

  const available = units - reserved;

  const lowStock = records.filter((row) => {
    const quantity = numberFor(valueFor(row, ['quantity']));
    const minimum = numberFor(valueFor(row, ['min_stock']));

    return (
      quantity !== undefined &&
      minimum !== undefined &&
      quantity <= minimum
    );
  }).length;

  const healthyStock = data.status === 'ready'
    ? Math.max(records.length - lowStock, 0)
    : 0;

  const lowStockPercentage = records.length
    ? Math.round((lowStock / records.length) * 100)
    : 0;

  return (
    <main className="im-page">
      <PageStyles />

      <style>{`
        .inventory-report {
          --report-green: #204D3D;
          --report-green-soft: #EAF2ED;
          --report-muted: #7C8982;
          --report-border: #E9EDE9;
          --report-surface: #FFFFFF;
          color: #17251E;
        }

        .inventory-report .report-heading {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 24px;
          flex-wrap: wrap;
        }

        .inventory-report .report-heading h1 {
          margin: 7px 0 9px;
          font-size: clamp(26px, 3vw, 34px);
          line-height: 1.15;
          letter-spacing: -1.2px;
          font-weight: 750;
          color: #17251E;
        }

        .inventory-report .report-heading .im-lede {
          max-width: 560px;
          margin: 0;
          color: var(--report-muted);
          font-size: 14px;
          line-height: 1.65;
        }

        .inventory-report .report-eyebrow {
          color: var(--report-green);
          font-size: 11px;
          font-weight: 800;
          text-transform: uppercase;
          letter-spacing: 1.5px;
        }

        .inventory-report .report-endpoint {
          display: inline-flex;
          align-items: center;
          gap: 9px;
          padding: 10px 13px;
          border: 1px solid var(--report-border);
          border-radius: 10px;
          background: #fff;
          color: #68766E;
          font-size: 11px;
          font-weight: 650;
          white-space: nowrap;
        }

        .inventory-report .report-live-dot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: #299B69;
          box-shadow: 0 0 0 3px #E4F4EA;
        }

        .inventory-report .report-kpis {
          display: grid;
          grid-template-columns: repeat(4, minmax(0, 1fr));
          gap: 15px;
        }

        .inventory-report .report-kpi {
          position: relative;
          min-width: 0;
          padding: 21px;
          background: #fff;
          border: 1px solid var(--report-border);
          border-radius: 15px;
          overflow: hidden;
        }

        .inventory-report .report-kpi.primary {
          background: var(--report-green);
          border-color: var(--report-green);
          color: #fff;
        }

        .inventory-report .report-kpi.danger {
          background: #FFF9F7;
          border-color: #F2E5DF;
        }

        .inventory-report .report-kpi-top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
        }

        .inventory-report .report-kpi-label {
          color: #78867E;
          font-size: 12px;
          font-weight: 650;
        }

        .inventory-report .primary .report-kpi-label {
          color: #D4E5DB;
        }

        .inventory-report .report-kpi-icon {
          display: grid;
          place-items: center;
          width: 34px;
          height: 34px;
          border-radius: 10px;
          background: #F0F5F1;
          color: var(--report-green);
          font-size: 16px;
        }

        .inventory-report .primary .report-kpi-icon {
          color: white;
          background: rgba(255,255,255,.13);
        }

        .inventory-report .danger .report-kpi-icon {
          color: #B65B43;
          background: #FBECE6;
        }

        .inventory-report .report-kpi-value {
          margin: 19px 0 5px;
          font-size: clamp(27px, 3vw, 35px);
          line-height: 1;
          font-weight: 780;
          letter-spacing: -1.3px;
          font-variant-numeric: tabular-nums;
        }

        .inventory-report .report-kpi-note {
          margin: 0;
          color: #8A968F;
          font-size: 11px;
          line-height: 1.5;
        }

        .inventory-report .primary .report-kpi-note {
          color: #D0E0D6;
        }

        .inventory-report .report-section {
          padding: 22px;
          background: #fff;
          border: 1px solid var(--report-border);
          border-radius: 16px;
        }

        .inventory-report .report-section-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 15px;
          flex-wrap: wrap;
          margin-bottom: 22px;
        }

        .inventory-report .report-section-header h2 {
          margin: 5px 0 6px;
          color: #1C2C23;
          font-size: 18px;
          font-weight: 750;
          letter-spacing: -.4px;
        }

        .inventory-report .report-section-header p {
          margin: 0;
          color: #87928B;
          font-size: 12px;
          line-height: 1.6;
        }

        .inventory-report .report-section-label {
          color: var(--report-green);
          font-size: 10px;
          font-weight: 800;
          letter-spacing: 1.3px;
          text-transform: uppercase;
        }

        .inventory-report .report-stock-overview {
          display: grid;
          grid-template-columns: minmax(0, 1.4fr) minmax(220px, .8fr);
          gap: 22px;
        }

        .inventory-report .report-health-card {
          padding: 19px;
          border: 1px solid var(--report-border);
          border-radius: 13px;
          background: #FCFDFC;
        }

        .inventory-report .report-health-title {
          margin: 0 0 18px;
          color: #536159;
          font-size: 12px;
          font-weight: 700;
        }

        .inventory-report .report-health-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          margin-bottom: 10px;
          font-size: 12px;
        }

        .inventory-report .report-health-row span:first-child {
          color: #78867E;
        }

        .inventory-report .report-health-row strong {
          color: #25372D;
          font-weight: 750;
          font-variant-numeric: tabular-nums;
        }

        .inventory-report .report-progress {
          display: flex;
          width: 100%;
          height: 9px;
          margin: 15px 0;
          overflow: hidden;
          border-radius: 20px;
          background: #EEF1EE;
        }

        .inventory-report .report-progress-healthy {
          background: #398665;
          transition: width .2s ease;
        }

        .inventory-report .report-progress-low {
          background: #D47B5E;
          transition: width .2s ease;
        }

        .inventory-report .report-health-legend {
          display: flex;
          flex-wrap: wrap;
          gap: 16px;
          margin-top: 14px;
        }

        .inventory-report .report-legend-item {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          color: #78867E;
          font-size: 11px;
        }

        .inventory-report .report-legend-dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
        }

        .inventory-report .report-reserved-card {
          padding: 19px;
          border-radius: 13px;
          background: #F1F5F1;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          min-height: 155px;
        }

        .inventory-report .report-reserved-card .reserved-label {
          color: #718078;
          font-size: 12px;
          font-weight: 650;
        }

        .inventory-report .report-reserved-card .reserved-value {
          margin: 16px 0 5px;
          color: var(--report-green);
          font-size: 31px;
          font-weight: 800;
          letter-spacing: -1px;
          font-variant-numeric: tabular-nums;
        }

        .inventory-report .report-reserved-card .reserved-note {
          margin: 0;
          color: #829087;
          font-size: 11px;
          line-height: 1.5;
        }

        .inventory-report .report-table-panel {
          overflow: hidden;
        }

        .inventory-report .report-table-panel .report-section-header {
          margin-bottom: 17px;
        }

        .inventory-report .report-table-meta {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          padding: 7px 10px;
          border-radius: 8px;
          background: #F2F5F2;
          color: #627168;
          font-size: 11px;
          font-weight: 650;
        }

        .inventory-report .report-table-wrap {
          width: 100%;
          overflow-x: auto;
        }

        .inventory-report .report-table-wrap > * {
          min-width: 600px;
        }

        @media (max-width: 1050px) {
          .inventory-report .report-kpis {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
        }

        @media (max-width: 650px) {
          .inventory-report .report-kpis {
            grid-template-columns: 1fr 1fr;
            gap: 10px;
          }

          .inventory-report .report-kpi {
            padding: 15px;
          }

          .inventory-report .report-kpi-value {
            font-size: 26px;
            margin-top: 15px;
          }

          .inventory-report .report-kpi-icon {
            width: 29px;
            height: 29px;
            font-size: 14px;
          }

          .inventory-report .report-stock-overview {
            grid-template-columns: 1fr;
          }

          .inventory-report .report-section {
            padding: 16px;
          }

          .inventory-report .report-endpoint {
            font-size: 10px;
          }
        }

        @media (max-width: 390px) {
          .inventory-report .report-kpi {
            padding: 12px;
          }

          .inventory-report .report-kpi-label {
            font-size: 10px;
          }

          .inventory-report .report-kpi-value {
            font-size: 23px;
          }
        }
      `}</style>

      <div className="im-wrap im-flow inventory-report">

        {/* Page heading */}
        <header className="report-heading">
          <div>
            <div className="report-eyebrow">Reports / Stockroom</div>
            <h1>Inventory reports</h1>
            <p className="im-lede">
              Get a clear picture of your stock, reserved units and
              products that need restocking.
            </p>
          </div>

          <span className="report-endpoint">
            <i className="report-live-dot" />
            GET /api/reports/inventory
          </span>
        </header>

        {/* KPI cards */}
        <section className="report-kpis">

          <article className="report-kpi primary">
            <div className="report-kpi-top">
              <span className="report-kpi-label">Inventory records</span>
              <span className="report-kpi-icon">▦</span>
            </div>
            <p className="report-kpi-value">
              {data.status === 'ready'
                ? formatNumber(records.length)
                : '—'}
            </p>
            <p className="report-kpi-note">
              Product and branch stock entries
            </p>
          </article>

          <article className="report-kpi">
            <div className="report-kpi-top">
              <span className="report-kpi-label">Units on hand</span>
              <span className="report-kpi-icon">▤</span>
            </div>
            <p className="report-kpi-value">
              {data.status === 'ready' ? formatNumber(units) : '—'}
            </p>
            <p className="report-kpi-note">
              Total recorded stock quantity
            </p>
          </article>

          <article className="report-kpi">
            <div className="report-kpi-top">
              <span className="report-kpi-label">Available units</span>
              <span className="report-kpi-icon">✓</span>
            </div>
            <p className="report-kpi-value">
              {data.status === 'ready' ? formatNumber(available) : '—'}
            </p>
            <p className="report-kpi-note">
              On hand minus reserved units
            </p>
          </article>

          <article className="report-kpi danger">
            <div className="report-kpi-top">
              <span className="report-kpi-label">Low stock records</span>
              <span className="report-kpi-icon">!</span>
            </div>
            <p className="report-kpi-value">
              {data.status === 'ready' ? formatNumber(lowStock) : '—'}
            </p>
            <p className="report-kpi-note">
              At or below minimum threshold
            </p>
          </article>

        </section>

        {/* Stock health */}
        <section className="report-section">
          <div className="report-section-header">
            <div>
              <div className="report-section-label">Inventory overview</div>
              <h2>Stock health</h2>
              <p>
                A summary of inventory records against their configured
                minimum stock levels.
              </p>
            </div>
          </div>

          {data.status !== 'ready' ? (
            <ApiStatus
              resource={data}
              emptyText="Stock health will appear when inventory data is available."
            />
          ) : records.length === 0 ? (
            <ApiStatus
              resource={data}
              emptyText="No inventory has been recorded yet."
            />
          ) : (
            <div className="report-stock-overview">
              <div className="report-health-card">
                <h3 className="report-health-title">
                  Inventory threshold status
                </h3>

                <div className="report-health-row">
                  <span>Healthy stock records</span>
                  <strong>{formatNumber(healthyStock)}</strong>
                </div>

                <div className="report-health-row">
                  <span>Low stock records</span>
                  <strong>{formatNumber(lowStock)}</strong>
                </div>

                <div className="report-progress">
                  <div
                    className="report-progress-healthy"
                    style={{
                      width: `${100 - lowStockPercentage}%`,
                    }}
                  />
                  <div
                    className="report-progress-low"
                    style={{
                      width: `${lowStockPercentage}%`,
                    }}
                  />
                </div>

                <div className="report-health-legend">
                  <span className="report-legend-item">
                    <i
                      className="report-legend-dot"
                      style={{ background: '#398665' }}
                    />
                    Healthy
                  </span>

                  <span className="report-legend-item">
                    <i
                      className="report-legend-dot"
                      style={{ background: '#D47B5E' }}
                    />
                    At or below minimum
                  </span>
                </div>
              </div>

              <div className="report-reserved-card">
                <div>
                  <span className="reserved-label">
                    Reserved inventory
                  </span>
                  <p className="reserved-value">
                    {formatNumber(reserved)}
                  </p>
                </div>

                <p className="reserved-note">
                  Units currently marked as reserved across your
                  inventory records.
                </p>
              </div>
            </div>
          )}
        </section>

        {/* Inventory table */}
        <section className="report-section report-table-panel">
          <div className="report-section-header">
            <div>
              <div className="report-section-label">Detailed breakdown</div>
              <h2>Inventory by branch</h2>
              <p>
                Review stock quantities, reservations and reorder
                thresholds for each inventory record.
              </p>
            </div>

            {data.status === 'ready' && records.length > 0 && (
              <span className="report-table-meta">
                {formatNumber(records.length)} records
              </span>
            )}
          </div>

          <div className="report-table-wrap">
            {data.status !== 'ready' || records.length === 0 ? (
              <ApiStatus
                resource={data}
                emptyText="No inventory has been recorded yet."
              />
            ) : (
              <RecordTable
                records={records}
                fields={[
                  'name',
                  'branch_name',
                  'quantity',
                  'reserved',
                  'min_stock',
                ]}
              />
            )}
          </div>
        </section>

      </div>
    </main>
  );
}

export default InventoryReportsPage;
