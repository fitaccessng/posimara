import './core-pages.css';
import { apiRequest } from '../api.js';

const money = (value) => `₦${Number(value || 0).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`;
const parseAmount = (value) => Number(String(value || 0).replace(/[₦,\s]/g, '')) || 0;

function readableAction(action) {
  return String(action || 'Business activity')
    .split(/[._-]/)
    .filter(Boolean)
    .map((word) => `${word[0].toUpperCase()}${word.slice(1)}`)
    .join(' ');
}

function formatActivityDate(value) {
  if (!value) return 'Time unavailable';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Time unavailable' : date.toLocaleString();
}

function SalesOverview({ rows, error }) {
  if (error) return <p className="feed-message" role="status">Sales overview unavailable: {error}</p>;
  if (!rows) return <p className="feed-message" role="status">Loading sales overview…</p>;
  if (!rows.length) return <p className="feed-message">Sales history will appear here as paid orders are recorded.</p>;

  const chartRows = [...rows].reverse();
  const highestRevenue = Math.max(...chartRows.map((row) => parseAmount(row.revenue)), 1);
  return (
    <div className="sales-overview-chart" role="img" aria-label="Daily sales revenue for the latest recorded sales days">
      {chartRows.map((row) => {
        const revenue = parseAmount(row.revenue);
        const date = new Date(`${row.day}T00:00:00`);
        const label = Number.isNaN(date.getTime()) ? row.day : date.toLocaleDateString(undefined, { weekday: 'short' });
        return (
          <div className="sales-chart-column" key={row.day} title={`${row.day}: ${money(revenue)}`}>
            <span className="sales-chart-amount">{money(revenue)}</span>
            <div className="sales-chart-track"><span style={{ height: `${Math.max((revenue / highestRevenue) * 100, 4)}%` }} /></div>
            <span className="sales-chart-day">{label}</span>
            <span className="sales-chart-count">{row.orders} orders</span>
          </div>
        );
      })}
    </div>
  );
}

const request = apiRequest;

export { money, parseAmount, readableAction, formatActivityDate, SalesOverview, request };
