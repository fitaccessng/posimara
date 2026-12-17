import { useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { PublicStyles } from '../../PublicPagesShared.jsx';
import PageSkeleton from '../PageSkeleton.jsx';
import { useSession } from '../../useSession.js';

const tourSteps = [
  {
    section: '01 / A clear overview',
    title: 'Start with the Dashboard.',
    description: 'See how the business is performing at a glance, then move into the details that need your attention.',
    pages: ['Dashboard'],
  },
  {
    section: '02 / Sales',
    title: 'Serve customers and follow every sale.',
    description: 'Ring up a sale in the POS terminal, then use Orders, Transactions, Receipts, and Refunds to follow its full journey.',
    pages: ['POS terminal', 'Orders', 'Transactions', 'Receipts', 'Refunds'],
  },
  {
    section: '03 / Catalogue & stock',
    title: 'Keep products and inventory in step.',
    description: 'Organize Products, Categories, Variations, and Barcodes. Inventory pages cover stock levels, adjustments, history, returns, and transfers.',
    pages: ['Products', 'Categories', 'Variations', 'Inventory', 'Stock history'],
  },
  {
    section: '04 / People & purchasing',
    title: 'Bring your team and suppliers together.',
    description: 'Manage Customers, Suppliers, Purchase orders, Branches, Staff access, and roles from their own dedicated pages.',
    pages: ['Customers', 'Suppliers', 'Purchase orders', 'Branches', 'Staff'],
  },
  {
    section: '05 / Insights & connections',
    title: 'Understand what is working.',
    description: 'Reports break down sales, revenue, products, inventory, payments, expenses, and branch performance. Integrations and offline tools live nearby.',
    pages: ['Reports', 'Integrations', 'Offline sales'],
  },
  {
    section: '06 / Your workspace',
    title: 'Make the workspace yours.',
    description: 'Settings hold your business and personal profile, payment setup, taxes, discounts, subscription, billing history, and support.',
    pages: ['Business profile', 'Payment settings', 'Subscription', 'Billing history', 'Help & support'],
  },
];

export default function SignupWelcome() {
  const { status } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const [stepIndex, setStepIndex] = useState(0);
  const continueButton = useRef(null);
  const step = tourSteps[stepIndex];

  useEffect(() => {
    continueButton.current?.focus();
  }, [stepIndex]);

  if (status === 'loading') return <PageSkeleton />;
  if (status !== 'authenticated') return <Navigate to="/register" replace />;
  if (location.state?.newSignup !== true) return <Navigate to="/subscription" replace />;

  function openPlans() {
    navigate('/subscription', { replace: true });
  }

  return (
    <main className="imara-public signup-welcome">
      <PublicStyles />
      <style>{`
        .signup-welcome {
          min-height: 100dvh;
          display: grid;
          place-items: center;
          padding: clamp(18px, 5vw, 64px);
          background:
            radial-gradient(ellipse at 10% 12%, rgba(201, 218, 198, .42), transparent 35%),
            radial-gradient(ellipse at 92% 90%, rgba(228, 213, 180, .24), transparent 36%),
            #f7f9f7;
        }
        .signup-welcome-card {
          width: min(940px, 100%);
          overflow: hidden;
          display: grid;
          grid-template-columns: minmax(210px, .75fr) 1.4fr;
          background: #fff;
          border: 1px solid #e1e8e1;
          box-shadow: 0 32px 90px rgba(31, 54, 39, .14);
        }
        .signup-welcome-rail {
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          min-height: 490px;
          padding: clamp(24px, 4vw, 40px);
          color: #f7f9f7;
          background:
            linear-gradient(155deg, rgba(20, 83, 45, .96), rgba(11, 51, 30, .98)),
            #14532d;
        }
        .signup-welcome-mark {
          display: inline-grid;
          width: 40px;
          height: 40px;
          place-items: center;
          border: 1px solid rgba(235, 205, 143, .7);
          color: #e7c98b;
          font: 22px/1 Georgia, serif;
        }
        .signup-welcome-progress {
          display: grid;
          gap: 12px;
        }
        .signup-welcome-progress-label {
          margin: 0;
          color: #d3ddcf;
          font-size: 10px;
          letter-spacing: .16em;
          text-transform: uppercase;
        }
        .signup-welcome-dots { display: flex; gap: 7px; }
        .signup-welcome-dots span {
          width: 23px;
          height: 3px;
          background: rgba(255,255,255,.25);
        }
        .signup-welcome-dots span.is-current { background: #e7c98b; }
        .signup-welcome-index {
          margin: 0;
          color: #e7c98b;
          font: clamp(48px, 7vw, 72px)/1 Georgia, serif;
          letter-spacing: -.06em;
        }
        .signup-welcome-content {
          display: flex;
          flex-direction: column;
          justify-content: center;
          min-height: 490px;
          padding: clamp(28px, 5vw, 58px);
        }
        .signup-welcome-top {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 14px;
          margin-bottom: clamp(30px, 5vw, 54px);
        }
        .signup-welcome-top strong {
          color: #14532d;
          font-size: 11px;
          letter-spacing: .18em;
        }
        .signup-welcome-skip {
          border: 0;
          padding: 6px 0;
          color: #68746b;
          background: transparent;
          font-size: 12px;
          text-decoration: underline;
          text-underline-offset: 4px;
          cursor: pointer;
        }
        .signup-welcome-content .imara-kicker { margin-bottom: 16px; }
        .signup-welcome-content h1 {
          max-width: 520px;
          margin: 0;
          color: #14532d;
          font: 400 clamp(32px, 4.5vw, 48px)/1.08 "Iowan Old Style", Georgia, serif;
          letter-spacing: -.045em;
        }
        .signup-welcome-copy {
          max-width: 520px;
          margin: 18px 0 0;
          color: #68746b;
          font-size: 14px;
          line-height: 1.8;
        }
        .signup-welcome-pages {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin: 27px 0 38px;
        }
        .signup-welcome-pages span {
          padding: 7px 10px;
          border: 1px solid #e5eae5;
          color: #3f5645;
          background: #f7f9f7;
          font-size: 11px;
        }
        .signup-welcome-actions {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 16px;
          margin-top: auto;
        }
        .signup-welcome-back {
          border: 0;
          padding: 12px 0;
          color: #68746b;
          background: transparent;
          font-size: 12px;
          cursor: pointer;
        }
        .signup-welcome-back:disabled { visibility: hidden; }
        @media (max-width: 640px) {
          .signup-welcome { padding: 12px; }
          .signup-welcome-card { grid-template-columns: 1fr; }
          .signup-welcome-rail { min-height: auto; gap: 24px; padding: 20px 24px; }
          .signup-welcome-progress { gap: 8px; }
          .signup-welcome-index { display: none; }
          .signup-welcome-content { min-height: 430px; padding: 26px 24px; }
          .signup-welcome-top { margin-bottom: 32px; }
        }
      `}</style>
      <section className="signup-welcome-card" role="dialog" aria-modal="true" aria-labelledby="signup-welcome-title" aria-describedby="signup-welcome-description">
        <aside className="signup-welcome-rail" aria-hidden="true">
          <span className="signup-welcome-mark">i</span>
          <div className="signup-welcome-progress">
            <p className="signup-welcome-progress-label">A short workspace tour</p>
            <div className="signup-welcome-dots">
              {tourSteps.map((item, index) => (
                <span key={item.section} className={index === stepIndex ? 'is-current' : undefined} />
              ))}
            </div>
          </div>
          <p className="signup-welcome-index">{String(stepIndex + 1).padStart(2, '0')}</p>
        </aside>
        <div className="signup-welcome-content">
          <div className="signup-welcome-top">
            <strong>POS.IMARA</strong>
            <button type="button" className="signup-welcome-skip" onClick={openPlans}>Skip tour</button>
          </div>
          <p className="imara-kicker">{step.section}</p>
          <h1 id="signup-welcome-title" className="imara-serif">{step.title}</h1>
          <p id="signup-welcome-description" className="signup-welcome-copy">{step.description}</p>
          <div className="signup-welcome-pages" aria-label="Pages in this section">
            {step.pages.map((page) => <span key={page}>{page}</span>)}
          </div>
          <div className="signup-welcome-actions">
            <button
              type="button"
              className="signup-welcome-back"
              onClick={() => setStepIndex((current) => Math.max(0, current - 1))}
              disabled={stepIndex === 0}
            >
              Back
            </button>
            <button
              ref={continueButton}
              type="button"
              className="imara-button"
              onClick={() => stepIndex === tourSteps.length - 1 ? openPlans() : setStepIndex((current) => current + 1)}
            >
              {stepIndex === tourSteps.length - 1 ? 'Explore plans' : 'Next section'}
              <span aria-hidden="true">↗</span>
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}
