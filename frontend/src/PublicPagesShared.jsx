import './pages/public-auth-redesign.css';
import { apiRequest } from './api.js';

const copyrightYear = new Date().getFullYear();

const publicPageStyles = `
  .imara-public {
    --ivory: #f7f9f7;
    --paper: #ffffff;
    --forest: #14532d;
    --forest-deep: #104222;
    --moss: #68746b;
    --brass: #16a34a;
    --ink: #17211b;
    --muted: #68746b;
    --line: #e5eae5;
    min-height: 100vh;
    color: var(--ink);
    background: var(--ivory);
    font-family: Inter, Geist, "Segoe UI", sans-serif;
    font-size: 15px;
    line-height: 1.65;
    -webkit-font-smoothing: antialiased;
  }
  .imara-public *,
  .imara-public *::before,
  .imara-public *::after { box-sizing: border-box; }
  .imara-public a { color: inherit; }
  .imara-public button,
  .imara-public input,
  .imara-public textarea { font: inherit; }
  .imara-public button,
  .imara-public a { -webkit-tap-highlight-color: transparent; }
  .imara-public :focus-visible { outline: 3px solid #c69b58; outline-offset: 3px; }
  .imara-serif { font-family: "Iowan Old Style", "Palatino Linotype", "Book Antiqua", Georgia, serif; }
  .imara-wrap { width: min(1180px, calc(100% - 64px)); margin-inline: auto; }
  .imara-header {
    min-height: 88px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 28px;
    border-bottom: 1px solid rgba(29, 41, 36, .12);
  }
  .imara-brand { display: inline-flex; gap: 11px; align-items: center; text-decoration: none; }
  .imara-monogram {
    display: grid;
    place-items: center;
    width: 38px;
    height: 38px;
    border: 1px solid var(--brass);
    color: var(--forest);
    font: 18px/1 Georgia, serif;
    letter-spacing: -.08em;
  }
  .imara-brand-name { color: var(--forest); font-size: 14px; letter-spacing: .19em; font-weight: 700; }
  .imara-nav { display: flex; align-items: center; gap: clamp(18px, 3vw, 38px); }
  .imara-nav a { text-decoration: none; color: #4e5a51; font-size: 13px; transition: color .2s ease; }
  .imara-nav a:hover { color: var(--brass); }
  .imara-nav .imara-nav-cta { padding: 11px 17px; color: var(--paper); background: var(--forest); }
  .imara-nav .imara-nav-cta:hover { color: white; background: var(--forest-deep); }
  .imara-kicker {
    display: inline-flex;
    align-items: center;
    gap: 11px;
    margin: 0 0 20px;
    color: var(--brass);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: .2em;
    line-height: 1.4;
    text-transform: uppercase;
  }
  .imara-kicker::before { width: 28px; height: 1px; background: currentColor; content: ""; }
  .imara-display { margin: 0; color: var(--forest); font-size: clamp(44px, 6.4vw, 82px); font-weight: 400; letter-spacing: -.055em; line-height: .99; }
  .imara-display em { color: var(--brass); font-weight: 400; }
  .imara-copy { max-width: 500px; color: var(--muted); font-size: 15px; line-height: 1.85; }
  .imara-button {
    display: inline-flex;
    min-height: 49px;
    align-items: center;
    justify-content: center;
    gap: 13px;
    padding: 0 22px;
    border: 1px solid var(--forest);
    color: white;
    background: var(--forest);
    text-decoration: none;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: .04em;
    transition: background .2s, color .2s, transform .2s;
  }
  .imara-button:hover { color: var(--forest); background: transparent; transform: translateY(-2px); }
  .imara-button-light { border-color: var(--paper); color: var(--forest); background: var(--paper); }
  .imara-button-light:hover { color: var(--paper); background: transparent; }
  .imara-text-link { color: var(--forest); text-decoration-color: var(--brass); text-underline-offset: 5px; font-size: 13px; }
  .imara-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 22px;
    padding: 25px 0;
    border-top: 1px solid rgba(29, 41, 36, .14);
    color: var(--muted);
    font-size: 11px;
  }
  .imara-footer-links { display: flex; gap: 21px; }
  .imara-footer a { text-decoration: none; }
  .imara-footer a:hover { color: var(--forest); }
  .imara-panel { border: 1px solid var(--line); background: var(--paper); }
  .imara-field { display: grid; gap: 7px; color: var(--forest); font-size: 12px; font-weight: 700; }
  .imara-field input, .imara-field textarea {
    width: 100%;
    min-height: 48px;
    padding: 12px 13px;
    border: 1px solid #d6d2c8;
    border-radius: 0;
    color: var(--ink);
    background: #fffefa;
    font-size: 14px;
    font-weight: 400;
  }
  .imara-field textarea { min-height: 125px; resize: vertical; }
  .imara-field input::placeholder, .imara-field textarea::placeholder { color: #a09f95; }
  .imara-form { display: grid; gap: 17px; }
  .imara-form button:disabled { opacity: .65; cursor: wait; }
  .imara-message { padding: 12px 14px; border-left: 2px solid var(--brass); color: var(--forest); background: #f1eee5; font-size: 13px; }
  .imara-message-error { border-color: #9c4a3e; color: #713a32; background: #f7eeea; }
  .imara-auth {
    min-height: 100vh;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(390px, .82fr);
    background: var(--paper);
  }
  .imara-auth-art {
    position: relative;
    display: flex;
    min-height: 100vh;
    flex-direction: column;
    justify-content: space-between;
    overflow: hidden;
    padding: 42px clamp(36px, 7vw, 100px);
    color: var(--paper);
    background: var(--forest);
  }
  .imara-auth-art::before {
    position: absolute;
    right: -100px;
    bottom: 1%;
    width: min(54vw, 650px);
    aspect-ratio: 1;
    border: 1px solid rgba(231, 210, 165, .22);
    border-radius: 50%;
    content: "";
  }
  .imara-auth-art::after {
    position: absolute;
    right: -30px;
    bottom: 10%;
    width: min(40vw, 490px);
    aspect-ratio: 1;
    border: 1px solid rgba(231, 210, 165, .18);
    border-radius: 50%;
    content: "";
  }
  .imara-auth-art .imara-brand-name { color: var(--paper); }
  .imara-auth-art-copy { position: relative; z-index: 1; max-width: 510px; margin: auto 0; padding: 64px 0; }
  .imara-auth-art-copy h2 { margin: 0 0 24px; font-size: clamp(42px, 5vw, 67px); font-weight: 400; letter-spacing: -.05em; line-height: 1.02; }
  .imara-auth-art-copy p { max-width: 410px; color: rgba(255,253,248,.72); font-size: 14px; line-height: 1.9; }
  .imara-auth-caption { position: relative; z-index: 1; color: rgba(255,253,248,.58); font-size: 11px; letter-spacing: .08em; }
  .imara-auth-content { display: grid; place-items: center; padding: 42px clamp(26px, 5vw, 80px); }
  .imara-auth-form { width: min(100%, 410px); }
  .imara-auth-form h1 { margin: 0 0 9px; color: var(--forest); font-size: clamp(34px, 4vw, 47px); font-weight: 400; letter-spacing: -.045em; line-height: 1.1; }
  .imara-auth-form > p { margin: 0 0 29px; color: var(--muted); font-size: 13px; line-height: 1.8; }
  .imara-auth-options { display: flex; justify-content: space-between; gap: 18px; margin-top: 1px; color: var(--muted); font-size: 12px; }
  .imara-auth-options a, .imara-auth-switch a { color: var(--forest); text-decoration-color: var(--brass); text-underline-offset: 4px; }
  .imara-auth-switch { margin: 22px 0 0 !important; text-align: center; }
  .imara-auth-back { display: inline-block; margin-bottom: 31px; color: var(--muted); font-size: 12px; text-decoration: none; }
  .imara-auth-back:hover { color: var(--forest); }
  .imara-not-connected { margin: 0 0 22px; padding: 14px 15px; border: 1px solid #e4d8bc; color: #5b523e; background: #f6f0e2; font-size: 12px; line-height: 1.75; }
  .imara-page-foot { margin-top: 34px; color: #89887f; font-size: 11px; text-align: center; }
  .imara-pricing-card { display: flex; min-height: 420px; flex-direction: column; padding: 31px; }
  .imara-pricing-card h3 { margin: 0 0 8px; color: var(--forest); font: 29px/1.1 Georgia, serif; }
  .imara-pricing-card p { color: var(--muted); font-size: 13px; }
  .imara-price { margin: 21px 0 8px; color: var(--forest); font: 44px/1 Georgia, serif; letter-spacing: -.04em; }
  .imara-price small { color: var(--muted); font: 12px "Avenir Next", Avenir, sans-serif; letter-spacing: 0; }
  .imara-feature-list { display: grid; gap: 11px; padding: 0; margin: 23px 0 28px; list-style: none; color: #57645a; font-size: 12px; }
  .imara-feature-list li::before { margin-right: 10px; color: var(--brass); content: "✳"; }
  .imara-pricing-card .imara-button { width: 100%; margin-top: auto; }
  @media (max-width: 760px) {
    .imara-wrap { width: min(100% - 38px, 600px); }
    .imara-header { min-height: 72px; }
    .imara-nav { gap: 14px; }
    .imara-nav a { font-size: 11px; }
    .imara-nav .imara-nav-optional { display: none; }
    .imara-nav .imara-nav-cta { padding: 9px 11px; }
    .imara-footer { align-items: flex-start; flex-direction: column; }
    .imara-auth { grid-template-columns: 1fr; }
    .imara-auth-art { min-height: 290px; padding: 24px 25px; }
    .imara-auth-art-copy { padding: 40px 0 25px; }
    .imara-auth-art-copy h2 { max-width: 470px; font-size: clamp(37px, 9vw, 54px); }
    .imara-auth-art-copy p { margin-bottom: 0; }
    .imara-auth-caption { display: none; }
    .imara-auth-content { padding: 44px 24px 55px; }
  }
  @media (max-width: 480px) {
    .imara-brand-name { font-size: 12px; }
    .imara-monogram { width: 34px; height: 34px; }
    .imara-nav { gap: 10px; }
    .imara-nav a { font-size: 10px; }
    .imara-kicker { font-size: 9px; }
  }
  .imara-public {
    --surface: #ffffff;
    background: #f7f9f7;
    color: #17211b;
    font-size: 14px;
    line-height: 1.6;
  }
  .imara-serif,
  .imara-display,
  .imara-auth-form h1,
  .imara-auth-art-copy h2,
  .imara-pricing-card h3,
  .imara-price {
    font-family: var(--app-font) !important;
    letter-spacing: -.035em !important;
  }
  .imara-display {
    max-width: 760px;
    font-size: clamp(38px, 5.3vw, 66px) !important;
    font-weight: 650 !important;
    line-height: 1.04 !important;
  }
  .imara-display em { color: #16803c !important; font-style: normal; }
  .imara-kicker { color: #16803c; font-size: 10px; letter-spacing: .12em; }
  .imara-kicker::before { width: 20px; }
  .imara-copy { max-width: 560px; font-size: 14px; line-height: 1.7; }
  .imara-header { min-height: 72px; border-color: var(--line); }
  .imara-monogram { border: 0; border-radius: 9px; color: white; background: #16803c; font: 700 20px/1 Inter, Geist, sans-serif; letter-spacing: -.05em; }
  .imara-brand-name { color: #17211b; font-size: 13px; letter-spacing: .1em; }
  .imara-nav a { color: #536057; font-size: 12px; }
  .imara-nav a:hover { color: #14532d; }
  .imara-nav .imara-nav-cta,
  .imara-button {
    min-height: 42px;
    border: 1px solid #16803c;
    border-radius: 6px;
    color: #fff;
    background: #16803c;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0;
  }
  .imara-nav .imara-nav-cta { padding: 0 14px; }
  .imara-nav .imara-nav-cta:hover,
  .imara-button:hover { border-color: #14532d; color: #fff; background: #14532d; transform: translateY(-1px); }
  .imara-button-light { border-color: #16803c; color: #fff; background: #16803c; }
  .imara-button-light:hover { color: #fff; background: #14532d; }
  .imara-public a.imara-button,
  .imara-public .imara-nav a.imara-nav-cta { color: #fff; }
  .imara-public a.imara-button:hover,
  .imara-public .imara-nav a.imara-nav-cta:hover { color: #fff; }
  .imara-panel { border-color: var(--line); border-radius: 9px; background: #fff; box-shadow: 0 4px 16px rgba(23, 33, 27, .045); }
  .imara-public figure { overflow: hidden; border-radius: 9px; }
  .imara-footer { border-color: var(--line); }
  .imara-field { color: #34443a; font-size: 12px; }
  .imara-field input,
  .imara-field textarea {
    min-height: 43px;
    border: 1px solid #dfe6df;
    border-radius: 6px;
    background: #fff;
    font-size: 13px;
  }
  .imara-field textarea { min-height: 110px; }
  .imara-field input:focus,
  .imara-field textarea:focus { border-color: #16803c; outline: 3px solid #16803c20; }
  .imara-auth-art { background: #14532d !important; }
  .imara-auth-art::before,
  .imara-auth-art::after { display: none; }
  .imara-auth-art .imara-monogram { color: #14532d; background: #fff; }
  .imara-auth-art-copy h2 {
    max-width: 440px;
    font-size: clamp(34px, 4vw, 52px) !important;
    font-weight: 600 !important;
    line-height: 1.1 !important;
  }
  .imara-auth-form h1 {
    font-size: clamp(30px, 3vw, 39px) !important;
    font-weight: 650 !important;
    line-height: 1.15 !important;
  }
  .imara-auth-options input { width: auto; min-height: auto; accent-color: #16803c; }
  .imara-auth-options a,
  .imara-auth-switch a { color: #14532d; text-decoration-color: #16a34a; }
  .imara-not-connected { border-color: #f3d9a8; border-radius: 6px; background: #fff7e8; }
  .imara-message { border-radius: 0 6px 6px 0; }
  .imara-pricing-card { min-height: 390px; padding: 25px; border-radius: 9px; }
  .imara-pricing-card h3 { font-size: 24px !important; font-weight: 650 !important; }
  .imara-price { font-size: 34px !important; font-weight: 650 !important; }
  .imara-feature-list li::before { content: "✓"; font-weight: 800; }
  @media (max-width: 760px) {
    .imara-wrap { width: min(100% - 32px, 600px); }
    .imara-header { min-height: auto; flex-wrap: wrap; gap: 11px 18px; padding-block: 12px; }
    .imara-nav { width: 100%; justify-content: space-between; gap: 8px; }
    .imara-nav a { font-size: 11px; }
    .imara-nav .imara-nav-cta { padding-inline: 10px; }
    .imara-auth-art { min-height: 245px; padding: 22px 24px; }
    .imara-auth-art-copy { padding: 24px 0; }
    .imara-auth-art-copy h2 { font-size: clamp(30px, 7vw, 42px) !important; }
    .imara-auth-content { padding: 34px 20px 44px; }
    .imara-auth-form { max-width: 440px; }
  }
  @media (max-width: 390px) {
    .imara-brand-name { font-size: 11px; }
    .imara-nav { flex-wrap: wrap; justify-content: flex-start; }
    .imara-nav a { padding-block: 7px; }
    .imara-nav .imara-nav-cta { margin-left: auto; }
    .imara-display { font-size: clamp(34px, 10vw, 42px) !important; }
  }
  @media (prefers-reduced-motion: reduce) {
    .imara-public *, .imara-public *::before, .imara-public *::after { scroll-behavior: auto !important; transition-duration: .01ms !important; animation-duration: .01ms !important; }
  }
`;

function PublicStyles() {
  return <style>{publicPageStyles}</style>;
}

function Brand() {
  return (
    <a className="imara-brand" href="/" aria-label="POS.IMARA home">
      <span className="imara-monogram" aria-hidden="true">i.</span>
      <span className="imara-brand-name">POS.IMARA</span>
    </a>
  );
}

function AuthBrandPanel({ eyebrow, heading, body, caption }) {
  return (
    <aside className="imara-auth-art">
      <Brand />
      <div className="imara-auth-art-copy">
        <p className="imara-kicker">{eyebrow}</p>
        <h2 className="imara-serif">{heading}</h2>
        <p>{body}</p>
      </div>
      <div className="imara-auth-ledger" aria-hidden="true">
        <div className="imara-auth-ledger-head"><span>THE DAILY BOOK</span><span>IMARA / 01</span></div>
        <div className="imara-auth-ledger-line"><span>Sales</span><span className="imara-ledger-rule" /><b>In view</b></div>
        <div className="imara-auth-ledger-line"><span>Stock</span><span className="imara-ledger-rule" /><b>In hand</b></div>
        <div className="imara-auth-ledger-line"><span>Next step</span><span className="imara-ledger-rule" /><b>Yours</b></div>
      </div>
      <div className="imara-auth-caption">{caption}</div>
    </aside>
  );
}

async function postAuth(endpoint, payload) {
  const result = await apiRequest(`/auth/${endpoint}`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!result.token || !result.user) throw new Error('The server response was incomplete. Please try again.');
  return result;
}


export { copyrightYear, publicPageStyles, PublicStyles, Brand, AuthBrandPanel, postAuth };
