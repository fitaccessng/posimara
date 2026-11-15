import { copyrightYear, PublicStyles, Brand } from "../../PublicPagesShared.jsx";

export function About() {
  return (
    <div className="imara-public">
      <PublicStyles />
      <header className="imara-wrap imara-header"><Brand /><nav className="imara-nav" aria-label="Main navigation"><a href="/about" aria-current="page">Our story</a><a href="/pricing">Pricing</a><a href="/contact">Contact</a><a className="imara-nav-cta" href="/register">Get started <span aria-hidden="true">↗</span></a></nav></header>
      <main>
        <section className="imara-wrap" style={{ display: 'grid', gridTemplateColumns: '1fr .85fr', gap: 80, paddingBlock: 92, alignItems: 'center' }}>
          <div><p className="imara-kicker">Why we’re here</p><h1 className="imara-display imara-serif">Good business<br />should feel <em>good.</em></h1><p className="imara-copy" style={{ marginTop: 27 }}>POS.IMARA began with a simple thought: running a shop is already demanding. Your tools should make the work lighter, not add another layer to it.</p></div>
          <figure style={{ position: 'relative', margin: 0, minHeight: 370, padding: '47px 42px', color: 'var(--paper)', background: 'var(--forest)' }}>
            <span className="imara-serif" style={{ position: 'absolute', top: 21, right: 27, color: '#c7a86f', fontSize: 70, lineHeight: 1 }}>“</span>
            <blockquote className="imara-serif" style={{ position: 'relative', zIndex: 1, maxWidth: 370, margin: '45px 0 27px', fontSize: 31, lineHeight: 1.25 }}>“Make the important things easier to see, and easier to do.”</blockquote>
            <figcaption style={{ color: '#d5d9d0', fontSize: 11, letterSpacing: '.12em', textTransform: 'uppercase' }}>The principle behind every detail</figcaption>
            <div aria-hidden="true" style={{ position: 'absolute', right: -17, bottom: -19, width: 112, height: 112, border: '1px solid var(--brass)', borderRadius: '50%' }} />
          </figure>
        </section>
        <section style={{ borderBlock: '1px solid var(--line)', background: '#f1eee5' }}>
          <div className="imara-wrap" style={{ display: 'grid', gridTemplateColumns: '.65fr 1fr 1fr', gap: 45, paddingBlock: 58 }}>
            <p className="imara-kicker" style={{ margin: 0 }}>Our point of view</p>
            <article><h2 className="imara-serif" style={{ margin: '0 0 12px', color: 'var(--forest)', fontSize: 27, fontWeight: 400 }}>Built around people</h2><p className="imara-copy" style={{ margin: 0, fontSize: 13 }}>The shop floor is where the real work happens. We make the everyday tools feel welcoming, clear and dependable.</p></article>
            <article><h2 className="imara-serif" style={{ margin: '0 0 12px', color: 'var(--forest)', fontSize: 27, fontWeight: 400 }}>Made for the long run</h2><p className="imara-copy" style={{ margin: 0, fontSize: 13 }}>Good systems grow with you. Start with what you need now, and keep a clearer picture as your business finds its next chapter.</p></article>
          </div>
        </section>
        <section className="imara-wrap" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 25, paddingBlock: 65 }}>
          <div><p className="imara-kicker">Let’s make room for what’s next</p><h2 className="imara-serif" style={{ margin: 0, color: 'var(--forest)', fontSize: 42, fontWeight: 400 }}>Your next chapter starts here.</h2></div><a className="imara-button" href="/register">Get started <span aria-hidden="true">↗</span></a>
        </section>
      </main>
      <footer className="imara-wrap imara-footer"><span>© {copyrightYear} POS.IMARA · Commerce, with care.</span><div className="imara-footer-links"><a href="/pricing">Pricing</a><a href="/contact">Contact</a><a href="/login">Sign in</a></div></footer>
      <style>{`@media(max-width:760px){.imara-public main>section:first-child{grid-template-columns:1fr!important;gap:40px!important;padding-block:58px!important}.imara-public main>section:nth-child(2)>div{grid-template-columns:1fr!important;gap:24px!important}.imara-public main>section:nth-child(3){align-items:flex-start!important;flex-direction:column!important}.imara-public main>section:nth-child(3) h2{font-size:34px!important}}`}</style>
    </div>
  );
}

export default About;
