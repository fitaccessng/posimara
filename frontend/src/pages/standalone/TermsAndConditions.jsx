import { pageStyles } from "../IntegrationSupportShared.jsx";
import "../core-pages.css";

export function TermsAndConditions() {
  return (
    <main className="isp isp-legal">
      <style>{pageStyles}</style>
      <div className="isp-shell">
        <header className="isp-topline"><span className="isp-brand"><i className="isp-mark">IM</i> IMARA / LEGAL</span><span>Public information&nbsp; / &nbsp;Terms</span></header>
        <div className="isp-legal-head"><div className="isp-kicker">Terms of use</div><h1>Clear terms build trust.</h1><p className="isp-lede">A terms and conditions page prepared for review.</p><span className="isp-legal-date">DRAFT · APPROVED TERMS NOT PROVIDED</span></div>
        <div className="isp-legal-grid"><nav className="isp-legal-nav"><span>01 &nbsp; Agreement</span><span>02 &nbsp; The service</span><span>03 &nbsp; Responsibilities</span><span>04 &nbsp; Changes &amp; contact</span></nav><article className="isp-legal-body">
          <section><h2>01 · Agreement to terms</h2><p>Insert the reviewed terms governing access to and use of the product. Specify the contracting entity, eligible users, and how agreement is obtained.</p></section>
          <section><h2>02 · The service</h2><p>Describe the actual service features, limitations, availability, and any integrations or offline functionality that are supported. Do not promise features that are not active.</p></section>
          <section><h2>03 · User responsibilities</h2><p>Define account security, acceptable use, and responsibilities for information entered into the service. Add payment, subscription, and cancellation terms only when verified.</p></section>
          <section><h2>04 · Liability and changes</h2><p>Add provisions reviewed for the jurisdictions where the service is offered, including warranties, liability, dispute resolution, and how material changes are communicated.</p></section>
          <section><h2>Contact</h2><p>Terms-related contact information has not been provided. Add a monitored channel before publication.</p></section>
        </article></div>
        <div className="isp-notice"><span className="isp-notice-icon">ⓘ</span><div><strong>Legal review required before publication</strong><p>This page is a content scaffold and is not a binding agreement or legal advice.</p></div></div>
        <footer className="isp-footer"><span>Terms and conditions · Draft</span><span>Effective date: not established</span></footer>
      </div>
    </main>
  );
}

export default TermsAndConditions;
