import { pageStyles } from "../IntegrationSupportShared.jsx";
import "../core-pages.css";

export function PrivacyPolicy() {
  return (
    <main className="isp isp-legal">
      <style>{pageStyles}</style>
      <div className="isp-shell">
        <header className="isp-topline"><span className="isp-brand"><i className="isp-mark">IM</i> IMARA / LEGAL</span><span>Public information&nbsp; / &nbsp;Privacy</span></header>
        <div className="isp-legal-head"><div className="isp-kicker">Privacy</div><h1>Your information deserves care.</h1><p className="isp-lede">A privacy policy page for review before publication.</p><span className="isp-legal-date">DRAFT · APPROVED POLICY NOT PROVIDED</span></div>
        <div className="isp-legal-grid"><nav className="isp-legal-nav"><span>01 &nbsp; Data we collect</span><span>02 &nbsp; How we use it</span><span>03 &nbsp; Sharing &amp; storage</span><span>04 &nbsp; Your choices</span></nav><article className="isp-legal-body">
          <section><h2>01 · Data we collect</h2><p>Insert the approved description of personal information collected through the product, website, point of sale, and support channels. Identify the source of each data category and whether it is required.</p></section>
          <section><h2>02 · How information is used</h2><p>Describe the specific purposes for processing information, the applicable legal bases, and the retention periods. Do not publish this draft as a statement of current data practices.</p></section>
          <section><h2>03 · Sharing and storage</h2><p>List approved service providers, integration partners, data locations, transfer safeguards, and any circumstances in which information is disclosed.</p></section>
          <section><h2>04 · Your choices and rights</h2><p>Add the verified privacy rights available in relevant jurisdictions and the process people can use to make a request. Provide a monitored contact channel before publication.</p></section>
          <section><h2>Questions</h2><p>Privacy contact details have not been provided. Add an approved and monitored privacy contact before making this policy public.</p></section>
        </article></div>
        <div className="isp-notice"><span className="isp-notice-icon">ⓘ</span><div><strong>Publication review required</strong><p>This is a drafting scaffold, not legal advice or a statement of verified data practices.</p></div></div>
        <footer className="isp-footer"><span>Privacy policy · Draft</span><span>Effective date: not established</span></footer>
      </div>
    </main>
  );
}

export default PrivacyPolicy;
