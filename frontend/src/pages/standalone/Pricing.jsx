import { PublicStyles } from "../../PublicPagesShared.jsx";
import { PublicSiteFooter, PublicSiteHeader } from "../../PublicSiteChrome.jsx";
import { plans } from '../../plan-catalog.js';

export function Pricing() {
  const planDescriptions = {
    free: 'Essential sales and inventory tools to get started.',
    basic: 'More room for your catalog and everyday operations.',
    pro: 'More control for growing teams and operations.',
    business: 'Higher capacity and advanced business tools.',
  };
  return (
    <div className="imara-public">
      <PublicStyles />
      <PublicSiteHeader active="pricing" />
      <main>
        <section className="imara-wrap" style={{ paddingBlock: '78px 40px', textAlign: 'center' }}>
          <p className="imara-kicker" style={{ justifyContent: 'center' }}>Clear tools. Room to grow.</p><h1 className="imara-display imara-serif" style={{ fontSize: 'clamp(43px, 6vw, 68px)' }}>The right plan for<br /><em>your next chapter.</em></h1><p className="imara-copy" style={{ margin: '21px auto 0' }}>Every plan includes dependable point of sale and inventory tools. Choose the capacity your business needs.</p>
        </section>
        <section className="imara-wrap imara-pricing-grid">
          {plans.map((plan) => (
            <article className={`imara-panel imara-pricing-card${plan.id === 'pro' ? ' is-featured' : ''}`} key={plan.id}>
              <p className="imara-kicker">{plan.price === 0 ? 'For getting started' : planDescriptions[plan.id]}</p>
              <h3 className="imara-serif">{plan.name}</h3>
              <p>{planDescriptions[plan.id]}</p>
              <div className="imara-price">{plan.price === 0 ? 'Free' : `$${plan.price}`}<small>{plan.price === 0 ? ' forever' : ' / month'}</small></div>
              <ul className="imara-feature-list">
                {plan.features.map((feature) => <li key={feature}>{feature}</li>)}
                <li>{plan.limits.branches} {plan.limits.branches === 1 ? 'branch' : 'branches'}</li>
                <li>{plan.limits.products.toLocaleString()} products · {plan.limits.seats} team seats</li>
              </ul>
              <a className="imara-button" href="/register">Start free <span aria-hidden="true">↗</span></a>
            </article>
          ))}
        </section>
        <p className="imara-wrap" style={{ paddingBlock: '7px 46px', color: 'var(--muted)', fontSize: 11, textAlign: 'center' }}>Paid plans are billed monthly in USD. Upgrades activate after Bachs verifies payment.</p>
      </main>
      <PublicSiteFooter />
      <style>{`.imara-pricing-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:17px;padding-block:27px;align-items:stretch}.imara-pricing-card{display:flex;flex-direction:column;align-items:flex-start;gap:12px}.imara-pricing-card h3{margin:0}.imara-pricing-card>p:not(.imara-kicker){min-height:36px;margin:0}.imara-pricing-card .imara-price{margin:5px 0}.imara-pricing-card .imara-price small{font-size:12px;color:var(--muted)}.imara-pricing-card .imara-feature-list{flex:1}.imara-pricing-card.is-featured{border-color:var(--forest);box-shadow:0 12px 30px rgba(20,50,35,.12)}.imara-pricing-card .imara-button{margin-top:auto}@media(max-width:980px){.imara-pricing-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:600px){.imara-pricing-grid{grid-template-columns:1fr}.imara-pricing-card>p:not(.imara-kicker){min-height:0}.imara-public main>section:first-child{padding-block:58px 25px!important}}`}</style>
    </div>
  );
}

export default Pricing;
