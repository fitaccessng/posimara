
import {
  ArrowUpRight,
  ArrowRight,
  Boxes,
  ChartNoAxesCombined,
  ShoppingCart,
  Package,
  ReceiptText,
  TrendingUp,
  ShieldCheck,
  Clock3,
  Check,
  Menu,
  X,
  Wallet,
  ScanLine,
  BarChart3,
  Store,
  Users,
  Zap,
} from "lucide-react";

import { useState } from "react";
import {
  copyrightYear,
  PublicStyles,
  Brand,
} from "../../PublicPagesShared.jsx";

const capabilities = [
  {
    number: "01",
    title: "Sell without the stress.",
    copy: "A straightforward checkout experience that helps you serve customers, process sales and keep business moving.",
    icon: ShoppingCart,
    tag: "SMART CHECKOUT",
  },
  {
    number: "02",
    title: "Always know your stock.",
    copy: "Keep track of products, monitor stock levels and know when it is time to restock.",
    icon: Boxes,
    tag: "INVENTORY CONTROL",
  },
  {
    number: "03",
    title: "Understand your numbers.",
    copy: "See how your business is performing with useful sales reports and clear business insights.",
    icon: ChartNoAxesCombined,
    tag: "BUSINESS INSIGHTS",
  },
];

const steps = [
  {
    number: "01",
    icon: Store,
    title: "Set up your shop",
    copy: "Create your business space and add the products you sell.",
  },
  {
    number: "02",
    icon: ScanLine,
    title: "Start making sales",
    copy: "Record transactions, manage orders and serve customers.",
  },
  {
    number: "03",
    icon: BarChart3,
    title: "Stay in control",
    copy: "Monitor your inventory and understand your business performance.",
  },
];

const benefits = [
  "Keep sales records organised",
  "Monitor products and stock levels",
  "Reduce manual calculations",
  "Understand daily business performance",
  "Manage your operations in one place",
  "Make more informed business decisions",
];

function DashboardPreview() {
  return (
    <div className="pos-visual">
      <div className="pos-orbit pos-orbit-one" />
      <div className="pos-orbit pos-orbit-two" />

      <div className="pos-floating-tag pos-tag-top">
        <span className="pos-tag-icon"><TrendingUp size={16} /></span>
        <div>
          <strong>Business overview</strong>
          <small>Your business at a glance</small>
        </div>
      </div>

      <div className="pos-dashboard">
        <div className="pos-dash-header">
          <div className="pos-dash-brand">
            <span className="pos-dash-mark">i</span>
            <div>
              <strong>IMARA POS</strong>
              <small>Business dashboard</small>
            </div>
          </div>
          <span className="pos-live"><i /> Live overview</span>
        </div>

        <div className="pos-dash-welcome">
          <div>
            <small>YOUR BUSINESS</small>
            <h3>Good business starts here.</h3>
            <p>Your operations, all in one place.</p>
          </div>
          <span className="pos-welcome-icon"><Store size={23} /></span>
        </div>

        <div className="pos-stat-grid">
          <div className="pos-stat-card">
            <span className="pos-stat-icon"><Wallet size={17} /></span>
            <small>Sales overview</small>
            <strong>Track sales</strong>
            <span className="pos-stat-note">Monitor transactions</span>
          </div>

          <div className="pos-stat-card">
            <span className="pos-stat-icon"><Package size={17} /></span>
            <small>Inventory</small>
            <strong>Track stock</strong>
            <span className="pos-stat-note">Manage products</span>
          </div>

          <div className="pos-stat-card">
            <span className="pos-stat-icon"><ReceiptText size={17} /></span>
            <small>Transactions</small>
            <strong>Stay organised</strong>
            <span className="pos-stat-note">Keep sales records</span>
          </div>

          <div className="pos-stat-card">
            <span className="pos-stat-icon"><ChartNoAxesCombined size={17} /></span>
            <small>Reports</small>
            <strong>See performance</strong>
            <span className="pos-stat-note">Understand your numbers</span>
          </div>
        </div>

        <div className="pos-dash-bottom">
          <div>
            <span className="pos-bottom-dot" />
            <span>Everything connected.</span>
          </div>
          <span>POS.IMARA</span>
        </div>
      </div>

      <div className="pos-floating-tag pos-tag-bottom">
        <span className="pos-check-circle"><Check size={15} /></span>
        <div>
          <strong>Less manual work</strong>
          <small>More control over your shop</small>
        </div>
      </div>
    </div>
  );
}

export function Landing() {
  const [menuOpen, setMenuOpen] = useState(false);

  const closeMenu = () => setMenuOpen(false);

  return (
    <div className="imara-public pos-home">
      <PublicStyles />

      <style>{`
        .pos-home {
          --pos-green: #16834b;
          --pos-green-dark: #10663a;
          --pos-green-light: #eaf5ed;
          --pos-ink: #17231c;
          --pos-muted: #718078;
          --pos-line: #e9eee9;
          --pos-cream: #f8faf6;
          color: var(--pos-ink);
          background: #fff;
          overflow: hidden;
          font-family: inherit;
        }

        .pos-home * { box-sizing: border-box; }

        .pos-wrap {
          width: min(1160px, calc(100% - 64px));
          margin-inline: auto;
        }

        .pos-home a { text-decoration: none; }

        .pos-home button { font: inherit; }

        .pos-home .pos-header {
          min-height: 82px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          border-bottom: 1px solid var(--pos-line);
          position: relative;
          z-index: 20;
        }

        .pos-nav {
          display: flex;
          align-items: center;
          gap: 34px;
        }

        .pos-nav > a:not(.pos-nav-cta) {
          color: #58645d;
          font-size: 13px;
          font-weight: 500;
          transition: color .2s ease;
        }

        .pos-nav > a:hover { color: var(--pos-green); }

        .pos-nav .pos-nav-cta,
        .pos-home a.pos-button,
        .pos-button {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 12px;
          background: var(--pos-green);
          color: #fff;
          border: 1px solid var(--pos-green);
          border-radius: 7px;
          padding: 14px 21px;
          font-size: 13px;
          font-weight: 600;
          transition: background .25s, transform .25s, box-shadow .25s;
        }

        .pos-nav .pos-nav-cta:hover,
        .pos-home a.pos-button:hover,
        .pos-button:hover {
          color: #fff;
          background: var(--pos-green-dark);
          transform: translateY(-3px);
          box-shadow: 0 10px 25px rgba(22,131,75,.16);
        }

        .pos-menu-toggle {
          display: none;
          background: none;
          border: 0;
          color: var(--pos-ink);
          cursor: pointer;
          padding: 8px;
        }

        /* HERO */

        .pos-hero {
          min-height: 650px;
          display: grid;
          grid-template-columns: 1fr 1.08fr;
          align-items: center;
          gap: 35px;
          padding-block: 85px 100px;
        }

        .pos-hero-copy {
          position: relative;
          z-index: 2;
          animation: pos-enter-left .85s ease both;
        }

        .pos-eyebrow {
          display: inline-flex;
          align-items: center;
          gap: 9px;
          color: var(--pos-green);
          font-size: 10px;
          letter-spacing: 1.7px;
          font-weight: 700;
          text-transform: uppercase;
          margin-bottom: 25px;
        }

        .pos-eyebrow::before {
          content: "";
          width: 22px;
          height: 1px;
          background: var(--pos-green);
        }

        .pos-hero h1 {
          font-family: Georgia, "Times New Roman", serif;
          font-size: clamp(47px, 5.5vw, 76px);
          font-weight: 400;
          line-height: 1.06;
          letter-spacing: -3.8px;
          margin: 0;
          max-width: 620px;
        }

        .pos-hero h1 em {
          color: var(--pos-green);
          font-weight: 400;
        }

        .pos-hero-description {
          color: var(--pos-muted);
          max-width: 445px;
          font-size: 15px;
          line-height: 1.9;
          margin: 25px 0 30px;
        }

        .pos-hero-actions {
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 23px;
        }

        .pos-secondary-link {
          color: var(--pos-ink);
          font-size: 13px;
          font-weight: 600;
          display: inline-flex;
          align-items: center;
          gap: 8px;
        }

        .pos-secondary-link svg {
          color: var(--pos-green);
          transition: transform .2s;
        }

        .pos-secondary-link:hover svg { transform: translateX(4px); }

        .pos-hero-note {
          display: flex;
          align-items: center;
          gap: 9px;
          margin-top: 38px;
          color: var(--pos-muted);
          font-size: 11px;
        }

        .pos-hero-note svg { color: var(--pos-green); }

        /* DASHBOARD VISUAL */

        .pos-visual {
          min-width: 0;
          position: relative;
          min-height: 470px;
          display: flex;
          align-items: center;
          justify-content: center;
          animation: pos-enter-right 1s ease both;
          animation-delay: .15s;
        }

        .pos-orbit {
          position: absolute;
          border: 1px solid rgba(22,131,75,.10);
          border-radius: 50%;
          pointer-events: none;
        }

        .pos-orbit-one {
          width: 480px;
          height: 480px;
        }

        .pos-orbit-two {
          width: 390px;
          height: 390px;
        }

        .pos-dashboard {
          width: min(100%, 460px);
          position: relative;
          z-index: 2;
          background: #fff;
          border: 1px solid #e7eee8;
          border-radius: 13px;
          padding: 23px;
          box-shadow: 0 28px 80px rgba(29,65,43,.11);
          transform: rotate(-2deg);
          animation: pos-float 6s ease-in-out infinite;
        }

        .pos-dash-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          border-bottom: 1px solid var(--pos-line);
          padding-bottom: 17px;
        }

        .pos-dash-brand {
          display: flex;
          align-items: center;
          gap: 10px;
        }

        .pos-dash-mark {
          width: 31px;
          height: 31px;
          border-radius: 8px;
          background: var(--pos-green);
          color: #fff;
          display: grid;
          place-items: center;
          font-family: Georgia, serif;
          font-size: 23px;
        }

        .pos-dash-brand strong,
        .pos-dash-brand small {
          display: block;
        }

        .pos-dash-brand strong { font-size: 11px; letter-spacing: 1px; }
        .pos-dash-brand small { color: var(--pos-muted); font-size: 9px; margin-top: 3px; }

        .pos-live {
          display: flex;
          align-items: center;
          gap: 6px;
          font-size: 9px;
          color: var(--pos-green);
          background: var(--pos-green-light);
          padding: 7px 9px;
          border-radius: 20px;
        }

        .pos-live i, .pos-bottom-dot {
          display: inline-block;
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: #28a768;
        }

        .pos-dash-welcome {
          display: flex;
          align-items: center;
          justify-content: space-between;
          background: var(--pos-cream);
          padding: 17px;
          margin-top: 19px;
          border-radius: 8px;
        }

        .pos-dash-welcome small {
          font-size: 8px;
          letter-spacing: 1.3px;
          color: var(--pos-green);
          font-weight: 700;
        }

        .pos-dash-welcome h3 {
          font-size: 17px;
          margin: 7px 0 4px;
          font-family: Georgia, serif;
          font-weight: 500;
        }

        .pos-dash-welcome p { font-size: 10px; color: var(--pos-muted); margin: 0; }

        .pos-welcome-icon {
          width: 42px;
          height: 42px;
          display: grid;
          place-items: center;
          color: var(--pos-green);
          background: #fff;
          border-radius: 9px;
        }

        .pos-stat-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 11px;
          margin-top: 14px;
        }

        .pos-stat-card {
          border: 1px solid var(--pos-line);
          border-radius: 8px;
          padding: 13px;
          transition: transform .25s, border-color .25s;
        }

        .pos-stat-card:hover {
          transform: translateY(-4px);
          border-color: #b6d7c0;
        }

        .pos-stat-icon {
          width: 29px;
          height: 29px;
          display: grid;
          place-items: center;
          background: var(--pos-green-light);
          color: var(--pos-green);
          border-radius: 7px;
          margin-bottom: 10px;
        }

        .pos-stat-card small,
        .pos-stat-card strong,
        .pos-stat-note { display: block; }

        .pos-stat-card small { color: var(--pos-muted); font-size: 9px; }
        .pos-stat-card strong { font-size: 13px; margin-top: 5px; }
        .pos-stat-note { color: #98a49b; font-size: 9px; margin-top: 5px; }

        .pos-dash-bottom {
          border-top: 1px solid var(--pos-line);
          margin-top: 17px;
          padding-top: 14px;
          display: flex;
          justify-content: space-between;
          color: var(--pos-muted);
          font-size: 9px;
        }

        .pos-dash-bottom div {
          display: flex;
          align-items: center;
          gap: 7px;
        }

        .pos-floating-tag {
          display: flex;
          align-items: center;
          gap: 11px;
          position: absolute;
          z-index: 4;
          background: #fff;
          border: 1px solid var(--pos-line);
          border-radius: 9px;
          padding: 13px 15px;
          box-shadow: 0 12px 35px rgba(29,65,43,.10);
          animation: pos-tag-float 5s ease-in-out infinite;
        }

        .pos-floating-tag strong,
        .pos-floating-tag small { display: block; }

        .pos-floating-tag strong { font-size: 10px; }
        .pos-floating-tag small { color: var(--pos-muted); font-size: 9px; margin-top: 4px; }

        .pos-tag-top { top: 30px; left: -10px; }
        .pos-tag-bottom { right: -5px; bottom: 30px; animation-delay: -2s; }

        .pos-tag-icon {
          width: 34px;
          height: 34px;
          display: grid;
          place-items: center;
          color: var(--pos-green);
          background: var(--pos-green-light);
          border-radius: 8px;
        }

        .pos-check-circle {
          width: 30px;
          height: 30px;
          display: grid;
          place-items: center;
          color: #fff;
          background: var(--pos-green);
          border-radius: 50%;
        }

        /* TRUST STRIP */

        .pos-trust {
          background: var(--pos-green);
          color: #fff;
          padding: 25px 0;
        }

        .pos-trust-inner {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 20px;
        }

        .pos-trust-label {
          font-family: Georgia, serif;
          font-size: 17px;
        }

        .pos-trust-item {
          display: flex;
          align-items: center;
          gap: 10px;
          font-size: 12px;
          color: rgba(255,255,255,.9);
        }

        .pos-trust-item svg { opacity: .85; }

        /* INTRODUCTION */

        .pos-intro {
          text-align: center;
          max-width: 760px;
          padding: 115px 20px 80px;
          margin-inline: auto;
        }

        .pos-section-label {
          color: var(--pos-green);
          font-size: 10px;
          font-weight: 700;
          letter-spacing: 1.7px;
          text-transform: uppercase;
        }

        .pos-section-title {
          font-family: Georgia, "Times New Roman", serif;
          font-size: clamp(34px, 4.5vw, 54px);
          font-weight: 400;
          line-height: 1.15;
          letter-spacing: -1.8px;
          margin: 18px 0;
        }

        .pos-section-title em {
          color: var(--pos-green);
          font-weight: 400;
        }

        .pos-section-copy {
          max-width: 570px;
          margin: auto;
          font-size: 14px;
          line-height: 1.9;
          color: var(--pos-muted);
        }

        /* FEATURES */

        .pos-features {
          background: var(--pos-cream);
          padding: 90px 0 100px;
        }

        .pos-feature-heading {
          display: flex;
          align-items: end;
          justify-content: space-between;
          gap: 30px;
          margin-bottom: 42px;
        }

        .pos-feature-heading .pos-section-title {
          max-width: 520px;
          margin-bottom: 0;
        }

        .pos-feature-heading > p {
          max-width: 310px;
          color: var(--pos-muted);
          font-size: 13px;
          line-height: 1.8;
          margin: 0 0 5px;
        }

        .pos-capability-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 18px;
        }

        .pos-capability {
          background: #fff;
          padding: 29px;
          border: 1px solid var(--pos-line);
          border-radius: 9px;
          min-height: 270px;
          position: relative;
          overflow: hidden;
          transition: transform .3s, box-shadow .3s, border-color .3s;
        }

        .pos-capability:hover {
          transform: translateY(-8px);
          border-color: #c5dfcc;
          box-shadow: 0 20px 45px rgba(29,65,43,.07);
        }

        .pos-capability-top {
          display: flex;
          justify-content: space-between;
          align-items: center;
        }

        .pos-capability-number {
          font-size: 11px;
          color: #a1ada4;
          letter-spacing: 1px;
        }

        .pos-capability-icon {
          width: 43px;
          height: 43px;
          display: grid;
          place-items: center;
          color: var(--pos-green);
          background: var(--pos-green-light);
          border-radius: 9px;
          transition: transform .3s;
        }

        .pos-capability:hover .pos-capability-icon {
          transform: rotate(-8deg) scale(1.08);
        }

        .pos-capability-tag {
          display: inline-block;
          color: var(--pos-green);
          font-size: 8px;
          font-weight: 700;
          letter-spacing: 1.1px;
          margin-top: 32px;
        }

        .pos-capability h3 {
          font-family: Georgia, serif;
          font-size: 24px;
          font-weight: 400;
          margin: 10px 0;
        }

        .pos-capability p {
          color: var(--pos-muted);
          font-size: 12px;
          line-height: 1.9;
          margin: 0;
        }

        /* HOW IT WORKS */

        .pos-how {
          padding: 110px 0;
        }

        .pos-how-heading {
          text-align: center;
          margin-bottom: 55px;
        }

        .pos-step-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 40px;
          position: relative;
        }

        .pos-step-grid::before {
          content: "";
          position: absolute;
          top: 28px;
          left: 16%;
          right: 16%;
          border-top: 1px dashed #cbd9ce;
        }

        .pos-step {
          position: relative;
          z-index: 1;
          text-align: center;
          padding: 0 16px;
        }

        .pos-step-icon {
          width: 58px;
          height: 58px;
          margin: 0 auto 25px;
          display: grid;
          place-items: center;
          border-radius: 50%;
          background: #fff;
          border: 1px solid #dce9df;
          color: var(--pos-green);
          box-shadow: 0 0 0 9px #fff;
          transition: background .25s, color .25s, transform .25s;
        }

        .pos-step:hover .pos-step-icon {
          background: var(--pos-green);
          color: #fff;
          transform: translateY(-5px);
        }

        .pos-step-number {
          font-size: 10px;
          letter-spacing: 1.3px;
          color: var(--pos-green);
          font-weight: 700;
        }

        .pos-step h3 {
          font-family: Georgia, serif;
          font-size: 22px;
          font-weight: 400;
          margin: 10px 0;
        }

        .pos-step p {
          max-width: 270px;
          margin: auto;
          color: var(--pos-muted);
          font-size: 12px;
          line-height: 1.8;
        }

        /* BENEFITS */

        .pos-benefits {
          background: var(--pos-cream);
          padding: 100px 0;
        }

        .pos-benefits-inner {
          display: grid;
          grid-template-columns: 1fr 1fr;
          align-items: center;
          gap: 90px;
        }

        .pos-benefit-copy .pos-section-title {
          font-size: clamp(35px, 4vw, 49px);
        }

        .pos-benefit-copy > p {
          color: var(--pos-muted);
          font-size: 13px;
          line-height: 1.9;
          max-width: 430px;
        }

        .pos-benefit-list {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 19px 15px;
          margin-top: 35px;
        }

        .pos-benefit-item {
          display: flex;
          align-items: flex-start;
          gap: 10px;
          font-size: 11px;
          line-height: 1.7;
          color: #46544a;
        }

        .pos-benefit-item svg {
          flex-shrink: 0;
          color: var(--pos-green);
          margin-top: 1px;
        }

        .pos-benefit-visual {
          min-height: 340px;
          border-radius: 12px;
          background: #eaf3e9;
          position: relative;
          overflow: hidden;
          display: grid;
          place-items: center;
        }

        .pos-benefit-visual::before,
        .pos-benefit-visual::after {
          content: "";
          position: absolute;
          border: 1px solid rgba(22,131,75,.15);
          border-radius: 50%;
        }

        .pos-benefit-visual::before {
          width: 290px;
          height: 290px;
        }

        .pos-benefit-visual::after {
          width: 220px;
          height: 220px;
        }

        .pos-benefit-center {
          position: relative;
          z-index: 1;
          width: 145px;
          height: 145px;
          background: var(--pos-green);
          border-radius: 25px;
          display: grid;
          place-items: center;
          color: white;
          box-shadow: 0 20px 40px rgba(22,131,75,.2);
          transform: rotate(-7deg);
          animation: pos-float 5s ease-in-out infinite;
        }

        .pos-benefit-center span {
          position: absolute;
          font-family: Georgia, serif;
          font-size: 28px;
          bottom: 20px;
        }

        .pos-benefit-center svg { margin-top: -25px; }

        .pos-benefit-chip {
          position: absolute;
          z-index: 2;
          display: flex;
          align-items: center;
          gap: 8px;
          background: white;
          border: 1px solid #e5ece5;
          border-radius: 8px;
          padding: 12px 15px;
          font-size: 10px;
          font-weight: 600;
          box-shadow: 0 8px 25px rgba(29,65,43,.07);
          animation: pos-tag-float 5s ease-in-out infinite;
        }

        .pos-benefit-chip svg { color: var(--pos-green); }

        .pos-chip-one { top: 45px; left: 25px; }
        .pos-chip-two { bottom: 48px; right: 20px; animation-delay: -2s; }

        /* FINAL CTA */

        .pos-final {
          padding: 100px 0;
        }

        .pos-final-inner {
          position: relative;
          overflow: hidden;
          background: #153e2b;
          color: #fff;
          border-radius: 12px;
          padding: 75px 35px;
          text-align: center;
        }

        .pos-final-inner::before,
        .pos-final-inner::after {
          content: "";
          position: absolute;
          border: 1px solid rgba(255,255,255,.09);
          border-radius: 50%;
          pointer-events: none;
        }

        .pos-final-inner::before {
          width: 390px;
          height: 390px;
          top: -240px;
          left: -90px;
        }

        .pos-final-inner::after {
          width: 460px;
          height: 460px;
          bottom: -350px;
          right: -90px;
        }

        .pos-final-inner > * { position: relative; z-index: 1; }

        .pos-final .pos-section-label { color: #a4d5b4; }

        .pos-final h2 {
          font-family: Georgia, serif;
          font-weight: 400;
          font-size: clamp(34px, 5vw, 55px);
          letter-spacing: -1.5px;
          line-height: 1.15;
          margin: 18px auto;
          max-width: 650px;
        }

        .pos-final p {
          max-width: 460px;
          margin: 0 auto 27px;
          color: rgba(255,255,255,.72);
          font-size: 13px;
          line-height: 1.8;
        }

        .pos-final .pos-button {
          background: #fff;
          color: var(--pos-green-dark);
          border-color: #fff;
        }

        .pos-final .pos-button:hover {
          background: #eaf5ed;
          box-shadow: none;
        }

        /* FOOTER */

        .pos-footer {
          border-top: 1px solid var(--pos-line);
          padding: 30px 0;
        }

        .pos-footer-inner {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 20px;
        }

        .pos-footer p {
          color: var(--pos-muted);
          font-size: 11px;
          margin: 0;
        }

        .pos-footer-links {
          display: flex;
          gap: 25px;
        }

        .pos-footer-links a {
          color: #66736a;
          font-size: 11px;
          transition: color .2s;
        }

        .pos-footer-links a:hover { color: var(--pos-green); }

        /* ANIMATIONS */

        @keyframes pos-enter-left {
          from { opacity: 0; transform: translateX(-30px); }
          to { opacity: 1; transform: translateX(0); }
        }

        @keyframes pos-enter-right {
          from { opacity: 0; transform: translateX(30px); }
          to { opacity: 1; transform: translateX(0); }
        }

        @keyframes pos-float {
          0%, 100% { translate: 0 0; }
          50% { translate: 0 -10px; }
        }

        @keyframes pos-tag-float {
          0%, 100% { translate: 0 0; }
          50% { translate: 0 -7px; }
        }

        /* TABLET */

        @media (max-width: 900px) {
          .pos-wrap { width: min(100% - 44px, 760px); }

          .pos-hero {
            grid-template-columns: 1fr;
            padding-block: 75px 65px;
            gap: 35px;
          }

          .pos-hero-copy { max-width: 650px; }
          .pos-hero h1 { max-width: 650px; }
          .pos-hero-description { max-width: 520px; }
          .pos-visual { width: 100%; max-width: 600px; margin: auto; }

          .pos-trust-inner { flex-wrap: wrap; justify-content: center; }
          .pos-trust-label { width: 100%; text-align: center; margin-bottom: 5px; }

          .pos-benefits-inner { gap: 35px; }
          .pos-capability { padding: 23px; }
          .pos-capability h3 { font-size: 21px; }
        }

        /* MOBILE */

        @media (max-width: 640px) {
          .pos-wrap { width: calc(100% - 36px); }

          .pos-home .pos-header { min-height: 70px; }

          .pos-menu-toggle { display: grid; place-items: center; }

          .pos-nav {
            display: none;
            position: absolute;
            top: 69px;
            left: -18px;
            right: -18px;
            background: white;
            padding: 22px 24px 25px;
            border: 1px solid var(--pos-line);
            box-shadow: 0 15px 30px rgba(0,0,0,.07);
            flex-direction: column;
            align-items: stretch;
            gap: 0;
          }

          .pos-nav.pos-nav-open { display: flex; }

          .pos-nav > a:not(.pos-nav-cta) {
            padding: 14px 0;
            border-bottom: 1px solid var(--pos-line);
          }

          .pos-nav .pos-nav-cta { margin-top: 18px; }

          .pos-hero {
            padding-block: 65px 55px;
            min-height: auto;
            gap: 25px;
          }

          .pos-eyebrow { font-size: 9px; margin-bottom: 20px; }

          .pos-hero h1 {
            font-size: clamp(43px, 11vw, 60px);
            letter-spacing: -2.5px;
          }

          .pos-hero-description {
            font-size: 13px;
            line-height: 1.85;
            margin: 20px 0 25px;
          }

          .pos-hero-actions { gap: 18px; }
          .pos-button { padding: 14px 17px; }
          .pos-hero-note { margin-top: 25px; }

          .pos-visual { min-height: 365px; }
          .pos-orbit-one { width: 350px; height: 350px; }
          .pos-orbit-two { width: 280px; height: 280px; }

          .pos-dashboard {
            padding: 14px;
            width: calc(100% - 18px);
            transform: rotate(-1deg);
          }

          .pos-dash-header { padding-bottom: 12px; }
          .pos-dash-welcome { padding: 12px; margin-top: 13px; }
          .pos-dash-welcome h3 { font-size: 14px; }
          .pos-dash-welcome p { font-size: 9px; }
          .pos-stat-grid { gap: 8px; margin-top: 9px; }
          .pos-stat-card { padding: 9px; }
          .pos-stat-card strong { font-size: 11px; }
          .pos-stat-card small, .pos-stat-note { font-size: 8px; }
          .pos-stat-icon { width: 26px; height: 26px; margin-bottom: 7px; }
          .pos-dash-bottom { margin-top: 11px; padding-top: 10px; }

          .pos-floating-tag { padding: 9px 11px; gap: 8px; }
          .pos-floating-tag strong { font-size: 9px; }
          .pos-floating-tag small { font-size: 8px; }
          .pos-tag-top { top: 0; left: -3px; }
          .pos-tag-bottom { bottom: 0; right: -3px; }

          .pos-trust { padding: 25px 0; }
          .pos-trust-inner { gap: 16px 20px; }
          .pos-trust-label { font-size: 16px; }
          .pos-trust-item { font-size: 10px; }

          .pos-intro { padding: 80px 18px 65px; }
          .pos-section-title { font-size: 37px; letter-spacing: -1px; }
          .pos-section-copy { font-size: 12px; }

          .pos-features { padding: 70px 0; }
          .pos-feature-heading {
            display: block;
            margin-bottom: 30px;
          }

          .pos-feature-heading .pos-section-title { margin-bottom: 15px; }
          .pos-feature-heading > p { font-size: 12px; }

          .pos-capability-grid { grid-template-columns: 1fr; gap: 12px; }
          .pos-capability { min-height: auto; padding: 24px; }
          .pos-capability-tag { margin-top: 25px; }

          .pos-how { padding: 75px 0; }
          .pos-how-heading { margin-bottom: 40px; }
          .pos-step-grid { grid-template-columns: 1fr; gap: 38px; }
          .pos-step-grid::before {
            top: 28px;
            bottom: 28px;
            left: 50%;
            right: auto;
            border-top: 0;
            border-left: 1px dashed #cbd9ce;
          }
          .pos-step { background: white; padding: 0 12px; }
          .pos-step-icon { margin-bottom: 17px; }
          .pos-step h3 { font-size: 21px; }

          .pos-benefits { padding: 75px 0; }
          .pos-benefits-inner { grid-template-columns: 1fr; gap: 35px; }
          .pos-benefit-copy .pos-section-title { font-size: 39px; }
          .pos-benefit-copy > p { font-size: 12px; }
          .pos-benefit-list { gap: 16px 10px; }
          .pos-benefit-item { font-size: 10px; }
          .pos-benefit-visual { min-height: 300px; }

          .pos-final { padding: 70px 0; }
          .pos-final-inner { padding: 65px 20px; }
          .pos-final h2 { font-size: 38px; }
          .pos-final p { font-size: 12px; }

          .pos-footer-inner {
            flex-direction: column;
            align-items: flex-start;
          }

          .pos-footer-links { flex-wrap: wrap; gap: 18px; }
        }

        @media (max-width: 380px) {
          .pos-hero h1 { font-size: 42px; }
          .pos-floating-tag { padding: 8px; }
          .pos-floating-tag small { font-size: 7px; }
          .pos-benefit-list { grid-template-columns: 1fr; }
          .pos-trust-item { font-size: 9px; }
        }

        @media (prefers-reduced-motion: reduce) {
          .pos-home *,
          .pos-home *::before,
          .pos-home *::after {
            animation-duration: .01ms !important;
            animation-iteration-count: 1 !important;
            scroll-behavior: auto !important;
            transition-duration: .01ms !important;
          }
        }
      `}</style>

      {/* HEADER */}
      <header className="pos-wrap pos-header">
        <Brand />

        <button
          className="pos-menu-toggle"
          type="button"
          aria-label={menuOpen ? "Close navigation" : "Open navigation"}
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(!menuOpen)}
        >
          {menuOpen ? <X size={23} /> : <Menu size={23} />}
        </button>

        <nav
          className={`pos-nav ${menuOpen ? "pos-nav-open" : ""}`}
          aria-label="Main navigation"
        >
          <a href="/about" onClick={closeMenu}>Our story</a>
          <a href="#features" onClick={closeMenu}>Features</a>
          <a href="#how-it-works" onClick={closeMenu}>How it works</a>
          <a href="/pricing" onClick={closeMenu}>Pricing</a>
          <a href="/contact" onClick={closeMenu}>Contact</a>
          <a href="/login" onClick={closeMenu}>Sign in</a>
          <a className="pos-nav-cta" href="/register" onClick={closeMenu}>
            Get started <ArrowUpRight size={15} />
          </a>
        </nav>
      </header>

      <main>
        {/* HERO */}
        <section className="pos-wrap pos-hero">
          <div className="pos-hero-copy">
            <span className="pos-eyebrow">
              SMARTER RETAIL. SIMPLER BUSINESS.
            </span>

            <h1>
              Running a business should feel <em>easier.</em>
            </h1>

            <p className="pos-hero-description">
              Meet POS.IMARA — a smarter way to manage your shop.
              Handle sales, organise inventory and understand your
              business performance, all from one simple platform.
            </p>

            <div className="pos-hero-actions">
              <a href="/register" className="pos-button">
                Start your business journey <ArrowUpRight size={16} />
              </a>

              <a href="#how-it-works" className="pos-secondary-link">
                See how it works <ArrowRight size={15} />
              </a>
            </div>

            <div className="pos-hero-note">
              <ShieldCheck size={16} />
              <span>Built to make everyday business management simpler.</span>
            </div>
          </div>

          <DashboardPreview />
        </section>

        {/* BRAND PROMISE */}
        <section className="pos-trust">
          <div className="pos-wrap pos-trust-inner">
            <div className="pos-trust-label">
              Everything your shop needs.
            </div>

            <div className="pos-trust-item">
              <ShoppingCart size={17} /> Sales management
            </div>

            <div className="pos-trust-item">
              <Boxes size={17} /> Inventory control
            </div>

            <div className="pos-trust-item">
              <ChartNoAxesCombined size={17} /> Business insights
            </div>
          </div>
        </section>

        {/* INTRODUCTION */}
        <section className="pos-intro">
          <span className="pos-section-label">INTRODUCING POS.IMARA</span>

          <h2 className="pos-section-title">
            Not just a point of sale.
            <br />
            A better way to <em>run your business.</em>
          </h2>

          <p className="pos-section-copy">
            Running a shop involves more than selling products.
            You have stock to monitor, transactions to record and
            decisions to make. POS.IMARA brings these everyday
            activities together, giving you a clearer view of your
            business without unnecessary complexity.
          </p>
        </section>

        {/* FEATURES */}
        <section className="pos-features" id="features">
          <div className="pos-wrap">
            <div className="pos-feature-heading">
              <div>
                <span className="pos-section-label">MADE FOR YOUR EVERYDAY</span>
                <h2 className="pos-section-title">
                  Three things.
                  <br />
                  One smarter <em>system.</em>
                </h2>
              </div>

              <p>
                The essential tools to help you sell, stay organised
                and make better decisions about your business.
              </p>
            </div>

            <div className="pos-capability-grid">
              {capabilities.map(({ number, title, copy, icon: Icon, tag }) => (
                <article className="pos-capability" key={number}>
                  <div className="pos-capability-top">
                    <span className="pos-capability-number">{number}</span>
                    <span className="pos-capability-icon">
                      <Icon size={21} strokeWidth={1.7} />
                    </span>
                  </div>

                  <span className="pos-capability-tag">{tag}</span>
                  <h3>{title}</h3>
                  <p>{copy}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* HOW IT WORKS */}
        <section className="pos-how" id="how-it-works">
          <div className="pos-wrap">
            <div className="pos-how-heading">
              <span className="pos-section-label">SIMPLE FROM THE START</span>

              <h2 className="pos-section-title">
                Getting started is <em>easy.</em>
              </h2>

              <p className="pos-section-copy">
                No complicated processes. Just the tools you need
                to get your business organised.
              </p>
            </div>

            <div className="pos-step-grid">
              {steps.map(({ number, icon: Icon, title, copy }) => (
                <article className="pos-step" key={number}>
                  <div className="pos-step-icon">
                    <Icon size={23} strokeWidth={1.6} />
                  </div>

                  <span className="pos-step-number">STEP {number}</span>
                  <h3>{title}</h3>
                  <p>{copy}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* BENEFITS */}
        <section className="pos-benefits">
          <div className="pos-wrap pos-benefits-inner">
            <div className="pos-benefit-copy">
              <span className="pos-section-label">MORE CONTROL. LESS CHAOS.</span>

              <h2 className="pos-section-title">
                Spend less time managing records.
                <em> More time growing.</em>
              </h2>

              <p>
                Your business deserves more than scattered records
                and manual calculations. POS.IMARA helps bring
                everyday operations into one organised workspace.
              </p>

              <div className="pos-benefit-list">
                {benefits.map((benefit) => (
                  <div className="pos-benefit-item" key={benefit}>
                    <Check size={15} strokeWidth={2.5} />
                    <span>{benefit}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="pos-benefit-visual">
              <div className="pos-benefit-chip pos-chip-one">
                <Clock3 size={15} /> Simplified operations
              </div>

              <div className="pos-benefit-center">
                <Store size={43} strokeWidth={1.5} />
                <span>IMARA</span>
              </div>

              <div className="pos-benefit-chip pos-chip-two">
                <Zap size={15} /> Smarter business decisions
              </div>
            </div>
          </div>
        </section>

        {/* FINAL CTA */}
        <section className="pos-wrap pos-final">
          <div className="pos-final-inner">
            <span className="pos-section-label">
              YOUR BUSINESS. YOUR NEXT CHAPTER.
            </span>

            <h2>
              Ready to make business management easier?
            </h2>

            <p>
              Give your shop a smarter way to manage sales,
              inventory and everyday operations. Start with POS.IMARA.
            </p>

            <a href="/register" className="pos-button">
              Create your account <ArrowUpRight size={16} />
            </a>
          </div>
        </section>
      </main>

      {/* FOOTER */}
      <footer className="pos-footer">
        <div className="pos-wrap pos-footer-inner">
          <p>
            © {copyrightYear} POS.IMARA. Built for business in motion.
          </p>

          <div className="pos-footer-links">
            <a href="/about">About</a>
            <a href="/pricing">Pricing</a>
            <a href="/contact">Contact</a>
            <a href="/login">Sign in</a>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default Landing;
