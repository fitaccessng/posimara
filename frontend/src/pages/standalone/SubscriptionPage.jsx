import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest, describeApiBlockers } from '../../api.js';
import { plans } from '../../plan-catalog.js';
import { PageStyles } from '../AnalyticsSettingsShared.jsx';
import '../settings-pages.css';

const ANNUAL_DISCOUNT_RATE = 0.2;

function getTierPricing(plan, billingCycle) {
  const monthlyPrice = Number(plan.price) || 0;
  if (billingCycle === 'annual') {
    const annualTotal =
      typeof plan.annualPrice === 'number'
        ? plan.annualPrice
        : Math.round(monthlyPrice * 12 * (1 - ANNUAL_DISCOUNT_RATE));
    const effectiveMonthly = Math.round(annualTotal / 12);
    return {
      displayPrice: effectiveMonthly,
      billingNote: `Billed $${annualTotal.toLocaleString()} / year`,
      savingsLabel: `Save ${Math.round(ANNUAL_DISCOUNT_RATE * 100)}%`,
    };
  }
  return {
    displayPrice: monthlyPrice,
    billingNote: 'Billed monthly',
    savingsLabel: null,
  };
}

function PricingStyles() {
  return (
    <style>{`
      .pricing-hero {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: flex-end;
        gap: 1.25rem;
        margin-bottom: 1.5rem;
      }
      .pricing-billing-toggle {
        display: inline-flex;
        align-items: center;
        gap: 0.35rem;
        padding: 0.3rem;
        border-radius: 999px;
        background: var(--surface-muted, #f1f5f9);
        border: 1px solid var(--border-subtle, #e2e8f0);
      }
      .pricing-cycle-btn {
        border: 0;
        background: transparent;
        padding: 0.45rem 0.9rem;
        border-radius: 999px;
        font-size: 0.875rem;
        font-weight: 600;
        color: var(--text-muted, #475569);
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
      }
      .pricing-cycle-btn[aria-pressed="true"] {
        background: var(--surface-card, #ffffff);
        color: var(--text-primary, #0f172a);
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
      }
      .pricing-save-pill {
        font-size: 0.72rem;
        font-weight: 700;
        padding: 0.12rem 0.45rem;
        border-radius: 999px;
        background: #dcfce7;
        color: #166534;
      }
      .pricing-banner {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 1rem;
        padding: 1rem 1.25rem;
        border-radius: 12px;
        border: 1px solid var(--border-subtle, #e2e8f0);
        background: var(--surface-card, #ffffff);
        margin-bottom: 1.25rem;
      }
      .pricing-banner-stats {
        display: flex;
        flex-wrap: wrap;
        gap: 1.5rem;
        font-size: 0.9rem;
      }
      .pricing-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
        gap: 1.25rem;
        align-items: stretch;
        margin-top: 1.25rem;
      }
      .pricing-card {
        position: relative;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        padding: 1.5rem;
        border-radius: 14px;
        border: 1px solid var(--border-subtle, #e2e8f0);
        background: var(--surface-card, #ffffff);
      }
      .pricing-card.is-featured {
        border-color: var(--accent, #2563eb);
        box-shadow: 0 10px 25px -5px rgba(37, 99, 235, 0.12);
      }
      .pricing-card.is-active {
        border-color: #16a34a;
      }
      .pricing-card-header {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 0.5rem;
      }
      .pricing-badge {
        font-size: 0.75rem;
        font-weight: 700;
        padding: 0.2rem 0.6rem;
        border-radius: 999px;
        background: #eff6ff;
        color: #1d4ed8;
        white-space: nowrap;
      }
      .pricing-badge.is-current {
        background: #dcfce7;
        color: #15803d;
      }
      .pricing-price-block {
        margin: 1rem 0 0.5rem;
        display: flex;
        align-items: baseline;
        gap: 0.35rem;
      }
      .pricing-amount {
        font-size: 2.25rem;
        font-weight: 800;
        line-height: 1.1;
        letter-spacing: -0.02em;
      }
      .pricing-period {
        font-size: 0.9rem;
        color: var(--text-muted, #64748b);
      }
      .pricing-billing-note {
        font-size: 0.82rem;
        color: var(--text-muted, #64748b);
        margin: 0 0 1.1rem;
      }
      .pricing-limits {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 0.5rem;
        padding: 0.75rem;
        border-radius: 10px;
        background: var(--surface-muted, #f8fafc);
        margin-bottom: 1.1rem;
        text-align: center;
        font-size: 0.8rem;
      }
      .pricing-limits strong {
        display: block;
        font-size: 0.95rem;
      }
      .pricing-features {
        list-style: none;
        padding: 0;
        margin: 0 0 1.5rem;
        display: grid;
        gap: 0.55rem;
        font-size: 0.9rem;
      }
      .pricing-features li::before {
        content: "✓ ";
        font-weight: 700;
        color: #16a34a;
      }
      .pricing-btn-green {
        width: 100%;
        margin-top: auto;
        padding: 0.72rem 1.1rem;
        border: 0;
        border-radius: 10px;
        background: #16a34a;
        color: #ffffff;
        font-size: 0.92rem;
        font-weight: 700;
        line-height: 1.25;
        cursor: pointer;
        transition: background-color 0.15s ease, transform 0.1s ease, box-shadow 0.15s ease;
        box-shadow: 0 2px 6px rgba(22, 163, 74, 0.25);
      }
      .pricing-btn-green:hover:not(:disabled) {
        background: #15803d;
        box-shadow: 0 4px 10px rgba(21, 128, 61, 0.3);
      }
      .pricing-btn-green:active:not(:disabled) {
        background: #166534;
        transform: translateY(1px);
      }
      .pricing-btn-green:focus-visible {
        outline: 3px solid #86efac;
        outline-offset: 2px;
      }
      .pricing-btn-green:disabled {
        background: #86efac;
        color: #14532d;
        cursor: not-allowed;
        box-shadow: none;
      }
      .pricing-current-label {
        text-align: center;
        padding: 0.65rem 1rem;
        border-radius: 8px;
        background: #f0fdf4;
        color: #15803d;
        font-weight: 600;
        font-size: 0.9rem;
      }
      .pricing-footer-links {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        gap: 1rem;
        margin-top: 1.75rem;
        padding-top: 1.25rem;
        border-top: 1px solid var(--border-subtle, #e2e8f0);
      }
    `}</style>
  );
}

export function SubscriptionPage() {
  const [subscription, setSubscription] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payingPlan, setPayingPlan] = useState(null);
  const [billingCycle, setBillingCycle] = useState('monthly');
  const [checkoutReadiness, setCheckoutReadiness] = useState(null);
  const [checkoutReadinessError, setCheckoutReadinessError] = useState('');
  const [checkoutReadinessLoading, setCheckoutReadinessLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest('/api/business/subscription', { signal: controller.signal })
      .then(setSubscription)
      .catch((cause) => {
        if (cause.name !== 'AbortError') {
          setError(cause.message || 'Plan details could not be loaded.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    apiRequest('/api/business/subscription/checkout-readiness', { signal: controller.signal })
      .then(setCheckoutReadiness)
      .catch((cause) => {
        if (cause.name !== 'AbortError') {
          setCheckoutReadinessError(cause.message || 'Plan checkout readiness could not be checked.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setCheckoutReadinessLoading(false);
      });
    return () => controller.abort();
  }, []);

  const currentPlan = useMemo(
    () => plans.find((plan) => plan.id === subscription?.planId),
    [subscription?.planId]
  );

  const featuredPlanId = useMemo(() => {
    const explicit = plans.find((plan) => plan.popular || plan.recommended);
    if (explicit) return explicit.id;
    return plans.length >= 2 ? plans[Math.floor(plans.length / 2)].id : plans[0]?.id;
  }, []);

  async function payForPlan(plan) {
    setPayingPlan(plan.id);
    setError('');
    try {
      const result = await apiRequest('/api/business/subscription/checkout', {
        method: 'POST',
        body: JSON.stringify({ planId: plan.id, billingCycle }),
      });
      if (typeof result?.checkoutUrl === 'string' && result.checkoutUrl.length > 0) {
        window.location.assign(result.checkoutUrl);
        return;
      }
      setError('Secure plan checkout is unavailable. No payment was taken.');
    } catch (cause) {
      setError(cause.message || 'Secure plan checkout could not be started.');
    } finally {
      setPayingPlan(null);
    }
  }

  const currentPricing = currentPlan ? getTierPricing(currentPlan, billingCycle) : null;

  return (
    <main className="im-page settings-page subscription-page">
      <PageStyles />
      <PricingStyles />
      <div className="im-wrap im-flow">
        <header className="pricing-hero">
          <div>
            <div className="im-eyebrow">Plans &amp; Pricing</div>
            <h1>Choose the right plan for your workspace</h1>
            <p className="im-lede">
              Scale branches, catalog size, and team seats as your business grows. Plan upgrades take effect after payment verification.
            </p>
          </div>

          <div className="pricing-billing-toggle" role="group" aria-label="Billing interval">
            <button
              type="button"
              className="pricing-cycle-btn"
              aria-pressed={billingCycle === 'monthly'}
              onClick={() => setBillingCycle('monthly')}
            >
              Monthly
            </button>
            <button
              type="button"
              className="pricing-cycle-btn"
              aria-pressed={billingCycle === 'annual'}
              onClick={() => setBillingCycle('annual')}
            >
              Annual
              <span className="pricing-save-pill">Save 20%</span>
            </button>
          </div>
        </header>

        <section className="pricing-banner" aria-label="Active subscription summary">
          <div>
            <div className="im-kicker">Active workspace plan</div>
            {loading ? (
              <p className="sub-summary-title" role="status">Loading plan details…</p>
            ) : error ? (
              <p className="sub-summary-title">Status unavailable</p>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                <h2 className="sub-summary-title">
                  {currentPlan?.name || subscription?.planId || 'No active plan'}
                </h2>
                <span className="pricing-badge is-current">
                  {subscription?.status || 'Active'}
                </span>
              </div>
            )}
          </div>

          <div className="pricing-banner-stats">
            <div>
              <strong>Rate: </strong>
              {currentPricing ? `$${currentPricing.displayPrice} / mo` : '—'}
            </div>
            <div>
              <strong>Branches: </strong>
              {currentPlan ? currentPlan.limits.branches : '—'}
            </div>
            <div>
              <strong>Seats: </strong>
              {currentPlan ? currentPlan.limits.seats : '—'}
            </div>
          </div>
        </section>

        {error && (
          <p className="im-status im-status-error" role="alert">
            {error}
          </p>
        )}
        {checkoutReadinessLoading ? (
          <p className="im-note" role="status">Checking secure payment setup…</p>
        ) : checkoutReadinessError ? (
          <p className="im-status im-status-error" role="alert">{checkoutReadinessError}</p>
        ) : checkoutReadiness && !checkoutReadiness.available ? (
          <div className="im-status im-status-error" role="status">
            <strong>Plan checkout is not ready.</strong>
            <p>{describeApiBlockers(checkoutReadiness.blockers)}</p>
            <p>Plan payments are charged to the POS.IMARA platform account, not your business Bachs account. Your system administrator must complete the server-side checkout settings.</p>
          </div>
        ) : null}

        <section className="pricing-grid" aria-label="Workspace pricing plans">
          {plans.map((plan) => {
            const active = plan.id === subscription?.planId;
            const featured = plan.id === featuredPlanId && !active;
            const { displayPrice, billingNote, savingsLabel } = getTierPricing(plan, billingCycle);
            const isStartingCheckout = payingPlan === plan.id;

            return (
              <article
                key={plan.id}
                className={`pricing-card${featured ? ' is-featured' : ''}${active ? ' is-active' : ''}`}
                aria-current={active ? 'true' : undefined}
              >
                <div>
                  <div className="pricing-card-header">
                    <h2>{plan.name}</h2>
                    {active ? (
                      <span className="pricing-badge is-current">Current plan</span>
                    ) : featured ? (
                      <span className="pricing-badge">Most popular</span>
                    ) : savingsLabel ? (
                      <span className="pricing-badge">{savingsLabel}</span>
                    ) : null}
                  </div>

                  {plan.description && (
                    <p className="im-note" style={{ marginTop: '0.35rem', marginBottom: 0 }}>
                      {plan.description}
                    </p>
                  )}

                  <div className="pricing-price-block">
                    <span className="pricing-amount">${displayPrice}</span>
                    <span className="pricing-period">/ month</span>
                  </div>
                  <p className="pricing-billing-note">{billingNote}</p>

                  <div className="pricing-limits" aria-label={`${plan.name} plan limits`}>
                    <div>
                      <strong>{plan.limits.branches}</strong>
                      <span>{plan.limits.branches === 1 ? 'Branch' : 'Branches'}</span>
                    </div>
                    <div>
                      <strong>{plan.limits.products.toLocaleString()}</strong>
                      <span>Products</span>
                    </div>
                    <div>
                      <strong>{plan.limits.seats}</strong>
                      <span>{plan.limits.seats === 1 ? 'Seat' : 'Seats'}</span>
                    </div>
                  </div>

                  <ul className="pricing-features">
                    {plan.features.map((feature) => (
                      <li key={feature}>{feature}</li>
                    ))}
                  </ul>
                </div>

                {active ? (
                  <div className="pricing-current-label">Active on your workspace</div>
                ) : (
                  <button
                    type="button"
                    className="pricing-btn-green"
                    onClick={() => payForPlan(plan)}
                    disabled={Boolean(payingPlan) || checkoutReadinessLoading || checkoutReadiness?.available !== true}
                  >
                    {isStartingCheckout
                      ? 'Starting checkout…'
                      : checkoutReadinessLoading
                        ? 'Checking payment setup…'
                        : checkoutReadiness?.available
                          ? `Choose ${plan.name} · $${displayPrice}/mo`
                          : 'Payment setup required'}
                  </button>
                )}
              </article>
            );
          })}
        </section>

        <footer className="pricing-footer-links">
          <p className="im-note" style={{ margin: 0 }}>
            Need custom volume limits or invoicing? Contact support after reviewing your invoices.
          </p>
          <Link to="/billing/history" className="solo-text-link">
            View billing history →
          </Link>
        </footer>
      </div>
    </main>
  );
}

export default SubscriptionPage;