import { copyrightYear, PublicStyles, Brand } from "../../PublicPagesShared.jsx";

export function Pricing() {
  return (
    <div className="imara-public">
      <PublicStyles />
      <header className="imara-wrap imara-header"><Brand /><nav className="imara-nav" aria-label="Main navigation"><a href="/about">Our story</a><a href="/pricing" aria-current="page">Pricing</a><a href="/contact">Contact</a><a className="imara-nav-cta" href="/register">Get started <span aria-hidden="true">↗</span></a></nav></header>
      <main>
        <section className="imara-wrap" style={{ paddingBlock: '78px 40px', textAlign: 'center' }}>
          <p className="imara-kicker" style={{ justifyContent: 'center' }}>A clear start, a steady next step</p><h1 className="imara-display imara-serif" style={{ fontSize: 'clamp(43px, 6vw, 68px)' }}>Simple plans for<br /><em>real-world retail.</em></h1><p className="imara-copy" style={{ margin: '21px auto 0' }}>Everything you need to bring your shop into focus. No clutter, no surprises—just a good place to begin.</p>
        </section>
        <section className="imara-wrap" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 17, paddingBlock: 27, alignItems: 'stretch' }}>
          <article className="imara-panel imara-pricing-card"><p className="imara-kicker">For a fresh start</p><h3 className="imara-serif">Essentials</h3><p>The core tools for a single shop finding its rhythm.</p><div className="imara-price">Let’s talk</div><small style={{ color: 'var(--muted)', fontSize: 11 }}>Ask us for current plan details.</small><ul className="imara-feature-list"><li>Point of sale</li><li>Product and stock management</li><li>Sales overview</li><li>One location</li></ul><a className="imara-button" href="/contact">Ask about Essentials <span aria-hidden="true">↗</span></a></article>
          <article className="imara-pricing-card" style={{ position: 'relative', color: 'var(--paper)', background: 'var(--forest)' }}><span style={{ position: 'absolute', top: 20, right: 20, padding: '5px 9px', border: '1px solid #c5a366', color: '#e4c990', fontSize: 9, letterSpacing: '.12em', textTransform: 'uppercase' }}>Most considered</span><p className="imara-kicker">For a growing shop</p><h3 className="imara-serif" style={{ color: 'var(--paper)' }}>Growth</h3><p style={{ color: '#d0d6cb' }}>More visibility and room to keep your momentum.</p><div className="imara-price" style={{ color: 'var(--paper)' }}>Let’s talk</div><small style={{ color: '#d0d6cb', fontSize: 11 }}>A plan shaped around your operation.</small><ul className="imara-feature-list" style={{ color: '#e1e4dc' }}><li>Everything in Essentials</li><li>Multi-location visibility</li><li>Deeper sales reporting</li><li>Priority guidance</li></ul><a className="imara-button imara-button-light" href="/contact">Talk to our team <span aria-hidden="true">↗</span></a></article>
          <article className="imara-panel imara-pricing-card"><p className="imara-kicker">For a bigger picture</p><h3 className="imara-serif">Custom</h3><p>Thoughtful support for a more complex business.</p><div className="imara-price">Made for you</div><small style={{ color: 'var(--muted)', fontSize: 11 }}>We’ll start with a conversation.</small><ul className="imara-feature-list"><li>Multi-branch operations</li><li>Tailored onboarding</li><li>Flexible team workflows</li><li>Dedicated support</li></ul><a className="imara-button" href="/contact">Find your fit <span aria-hidden="true">↗</span></a></article>
        </section>
        <p className="imara-wrap" style={{ paddingBlock: '7px 46px', color: 'var(--muted)', fontSize: 11, textAlign: 'center' }}>Plan pricing and availability may vary. <a className="imara-text-link" href="/contact">Ask us for current details.</a></p>
      </main>
      <footer className="imara-wrap imara-footer"><span>© {copyrightYear} POS.IMARA · Straightforward tools, thoughtfully made.</span><div className="imara-footer-links"><a href="/about">About</a><a href="/contact">Contact</a><a href="/login">Sign in</a></div></footer>
      <style>{`@media(max-width:760px){.imara-public main>section:nth-child(2){grid-template-columns:1fr!important}.imara-public main>section:nth-child(2)>article{min-height:0}.imara-public main>section:first-child{padding-block:58px 25px!important}}`}</style>
    </div>
  );
}

export default Pricing;
