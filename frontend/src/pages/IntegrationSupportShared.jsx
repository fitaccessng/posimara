import React from 'react';

const pageStyles = `
  .isp {
    --ink: #1d2b27;
    --muted: #718078;
    --line: #e5e9e3;
    --paper: #fbfcf8;
    --green: #245c49;
    --lime: #d7ed9f;
    --orange: #e98553;
    box-sizing: border-box;
    min-height: 100vh;
    padding: clamp(22px, 5vw, 68px);
    color: var(--ink);
    background: var(--paper);
    font-family: "Poppins", sans-serif;
    line-height: 1.55;
  }
  .isp *, .isp *::before, .isp *::after { box-sizing: border-box; }
  .isp h1, .isp h2, .isp h3, .isp p { margin-top: 0; }
  .isp h1, .isp h2 { font-family: inherit; font-weight: 500; letter-spacing: -.035em; }
  .isp h1 { font-size: clamp(2.4rem, 6vw, 5.2rem); line-height: 1.02; margin-bottom: 20px; }
  .isp h2 { font-size: clamp(1.55rem, 3vw, 2.45rem); line-height: 1.12; }
  .isp h3 { font-size: 1.02rem; margin-bottom: 8px; }
  .isp p { color: var(--muted); }
  .isp a { color: inherit; }
  .isp-kicker { display: flex; align-items: center; gap: 9px; margin-bottom: 15px; color: var(--green); font-size: .73rem; font-weight: 750; letter-spacing: .15em; text-transform: uppercase; }
  .isp-kicker::before { content: ""; width: 23px; height: 1px; background: currentColor; }
  .isp-lede { max-width: 640px; font-size: clamp(1rem, 1.7vw, 1.19rem); }
  .isp-shell { width: min(1120px, 100%); margin: 0 auto; }
  .isp-topline { display: flex; align-items: center; justify-content: space-between; gap: 14px; margin-bottom: clamp(44px, 8vw, 92px); color: var(--muted); font-size: .82rem; }
  .isp-brand { display: inline-flex; align-items: center; gap: 10px; color: var(--ink); font-size: .83rem; font-weight: 800; letter-spacing: .03em; }
  .isp-mark { display: grid; width: 30px; height: 30px; place-items: center; border-radius: 9px 9px 9px 2px; color: #fff; background: var(--green); font-size: .73rem; }
  .isp-pill { display: inline-flex; align-items: center; gap: 7px; padding: 6px 11px; border: 1px solid var(--line); border-radius: 999px; color: var(--muted); background: rgba(255,255,255,.62); font-size: .74rem; font-weight: 700; white-space: nowrap; }
  .isp-pill::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: #d08a54; }
  .isp-button { display: inline-flex; align-items: center; justify-content: center; min-height: 45px; padding: 0 17px; border: 0; border-radius: 7px; color: white; background: var(--green); font: inherit; font-size: .84rem; font-weight: 750; text-decoration: none; }
  .isp-button[disabled] { opacity: .58; cursor: not-allowed; }
  .isp-button--quiet { color: var(--green); background: #edf2e8; }
  .isp-card { border: 1px solid var(--line); border-radius: 12px; background: #fff; }
  .isp-notice { display: flex; gap: 13px; align-items: flex-start; padding: 16px 18px; border: 1px solid #e6d9bb; border-radius: 9px; color: #604d2d; background: #fbf7ed; font-size: .88rem; }
  .isp-notice strong { display: block; margin-bottom: 2px; color: inherit; }
  .isp-notice p { margin: 0; color: inherit; font-size: .84rem; }
  .isp-notice-icon { font-size: 1.1rem; line-height: 1.3; }
  .isp-rule { height: 1px; border: 0; background: var(--line); }
  .isp-label { color: var(--muted); font-size: .72rem; font-weight: 750; letter-spacing: .1em; text-transform: uppercase; }
  .isp-footer { display: flex; justify-content: space-between; gap: 20px; margin-top: 76px; padding-top: 19px; border-top: 1px solid var(--line); color: var(--muted); font-size: .76rem; }

  .isp-integrations { background: radial-gradient(ellipse at 92% 10%, #e5efda 0, transparent 26%), var(--paper); }
  .isp-integrations-hero { display: grid; grid-template-columns: 1.4fr .6fr; align-items: end; gap: 36px; margin-bottom: 40px; }
  .isp-integrations-count { padding: 20px 0 5px 25px; border-left: 1px solid #cbd6c4; }
  .isp-integrations-count b { display: block; font-family: Georgia, serif; font-size: 2.1rem; font-weight: 500; }
  .isp-integrations-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin: 27px 0; }
  .isp-integration-card { position: relative; min-height: 210px; padding: 22px; transition: transform .18s ease, box-shadow .18s ease; }
  .isp-integration-card:hover { transform: translateY(-3px); box-shadow: 0 13px 35px #26362b10; }
  .isp-integration-card .isp-pill { position: absolute; top: 17px; right: 17px; }
  .isp-app-icon { display: grid; width: 43px; height: 43px; place-items: center; margin-bottom: 21px; border-radius: 13px; color: #294d3d; background: #edf3e6; font-size: 1.2rem; font-weight: 800; }
  .isp-integration-card p { margin-bottom: 0; font-size: .87rem; }
  .isp-integrations-foot { display: flex; justify-content: space-between; align-items: center; gap: 18px; padding: 21px 0; border-top: 1px solid var(--line); }

  .isp-connect { background: #f3f5ef; }
  .isp-connect .isp-shell { max-width: 1030px; }
  .isp-connect-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; }
  .isp-connect-layout { display: grid; grid-template-columns: .8fr 1.2fr; gap: 18px; margin-top: 38px; }
  .isp-connect-guide { padding: 25px; color: white; background: #244a3a; border-radius: 12px; }
  .isp-connect-guide h2 { color: white; }
  .isp-connect-guide p { color: #d1ded4; font-size: .9rem; }
  .isp-step { display: flex; gap: 13px; padding: 16px 0; border-top: 1px solid #ffffff27; color: #e4ede3; font-size: .87rem; }
  .isp-step b { display: grid; flex: 0 0 25px; width: 25px; height: 25px; place-items: center; border-radius: 50%; color: #244a3a; background: var(--lime); font-size: .75rem; }
  .isp-connect-form { padding: clamp(22px, 4vw, 39px); }
  .isp-connect-form input { width: 100%; margin: 8px 0 20px; padding: 14px; border: 1px solid var(--line); border-radius: 7px; background: #fafbf8; font: inherit; }
  .isp-connect-form input:disabled { color: #68766e; opacity: 1; }
  .isp-connect-form .isp-button { width: 100%; }

  .isp-woo { color: #24231f; background: #f8f6f0; --green: #6554c0; }
  .isp-woo .isp-topline { margin-bottom: 60px; }
  .isp-woo-hero { display: grid; grid-template-columns: 1fr 250px; align-items: center; gap: 28px; padding-bottom: 40px; border-bottom: 1px solid #dedbd1; }
  .isp-woo-emblem { display: grid; width: 160px; height: 160px; place-items: center; justify-self: center; border-radius: 50%; background: #e8e3ff; color: #4a3da1; font-family: Georgia, serif; font-size: 2.3rem; font-weight: 700; box-shadow: 15px 15px 0 #f1e0bb; }
  .isp-woo-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 0; margin: 32px 0; border-block: 1px solid #dedbd1; }
  .isp-woo-fact { padding: 24px; border-right: 1px solid #dedbd1; }
  .isp-woo-fact:last-child { border: 0; }
  .isp-woo-fact p { margin: 8px 0 0; font-size: .86rem; }

  .isp-details { background: #f8f7f2; }
  .isp-details .isp-shell { max-width: 980px; }
  .isp-detail-title { display: flex; align-items: center; gap: 18px; margin-bottom: 35px; }
  .isp-detail-title .isp-app-icon { flex: 0 0 58px; width: 58px; height: 58px; margin: 0; font-size: 1.45rem; }
  .isp-detail-grid { display: grid; grid-template-columns: 1.2fr .8fr; gap: 17px; }
  .isp-detail-main { padding: 28px; }
  .isp-detail-side { padding: 26px; background: #edf2e8; border: 1px solid #dfe7d8; border-radius: 12px; }
  .isp-detail-row { display: flex; justify-content: space-between; gap: 14px; padding: 13px 0; border-bottom: 1px solid var(--line); font-size: .86rem; }
  .isp-detail-row span { color: var(--muted); }
  .isp-detail-side ul { margin: 20px 0 0; padding-left: 19px; color: var(--muted); font-size: .86rem; }

  .isp-history { background: #f7f8f6; }
  .isp-history-heading { display: flex; justify-content: space-between; align-items: end; gap: 24px; margin-bottom: 28px; }
  .isp-history-summary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 25px 0; }
  .isp-history-stat { padding: 18px; }
  .isp-history-stat strong { display: block; margin: 5px 0 2px; font-family: Georgia, serif; font-size: 1.7rem; font-weight: 500; }
  .isp-history-table { overflow-x: auto; }
  .isp-history table { width: 100%; min-width: 620px; border-collapse: collapse; }
  .isp-history th, .isp-history td { padding: 16px 18px; border-bottom: 1px solid var(--line); text-align: left; font-size: .84rem; }
  .isp-history th { color: var(--muted); font-size: .7rem; letter-spacing: .1em; text-transform: uppercase; }
  .isp-history td { color: #52635a; }
  .isp-history-empty { padding: 36px; text-align: center; color: var(--muted); }

  .isp-api { color: #e5e8e4; background: #171d1a; --ink: #e5e8e4; --muted: #a1aaa2; --line: #343c36; --paper: #171d1a; --green: #bddb83; }
  .isp-api .isp-brand { color: #e5e8e4; }
  .isp-api .isp-mark { color: #171d1a; background: var(--lime); }
  .isp-api .isp-kicker { color: var(--lime); }
  .isp-api h1, .isp-api h2, .isp-api h3 { color: #f4f4ed; }
  .isp-api .isp-pill { color: #c1c9c1; background: #202722; }
  .isp-api .isp-pill::before { background: #e2a766; }
  .isp-api .isp-notice { border-color: #49412d; color: #e8d4a9; background: #2a281f; }
  .isp-api .isp-notice p { color: #d8cda9; }
  .isp-api .isp-card { border-color: #343c36; background: #202722; }
  .isp-api .isp-api-grid { display: grid; grid-template-columns: .85fr 1.15fr; gap: 17px; margin: 29px 0; }
  .isp-api .isp-api-panel { padding: 24px; }
  .isp-api .isp-api-panel p { font-size: .88rem; }
  .isp-api .isp-code { padding: 19px; overflow-x: auto; border: 1px solid #363e38; border-radius: 8px; color: #c7d4be; background: #111613; font: .8rem/1.85 ui-monospace, SFMono-Regular, Menlo, monospace; }
  .isp-api .isp-api-code-label { display: flex; justify-content: space-between; gap: 12px; margin-bottom: 14px; color: #a1aaa2; font-size: .72rem; }
  .isp-api .isp-api-feature { display: flex; gap: 13px; padding: 14px 0; border-bottom: 1px solid #343c36; }
  .isp-api .isp-api-feature:last-child { border: 0; }
  .isp-api .isp-api-feature b { color: #d4e4bf; }
  .isp-api .isp-api-feature span { color: #a1aaa2; font-size: .83rem; }

  .isp-offline { background: #f5f1e8; --green: #8c4c28; }
  .isp-offline .isp-shell { max-width: 1040px; }
  .isp-offline-hero { display: grid; grid-template-columns: 1fr .75fr; align-items: center; gap: 40px; }
  .isp-offline .isp-kicker { color: #9c5935; }
  .isp-offline-graphic { display: grid; min-height: 245px; place-items: center; border: 1px solid #e3d6c3; border-radius: 14px; background: repeating-linear-gradient(135deg, #f8f4eb, #f8f4eb 14px, #f3eee3 14px, #f3eee3 15px); }
  .isp-offline-device { width: 156px; padding: 12px; border: 1px solid #c9b99f; border-radius: 17px; background: #fffdf8; box-shadow: 10px 12px 0 #d9cbb5; transform: rotate(-5deg); }
  .isp-offline-screen { display: grid; min-height: 135px; place-items: center; border-radius: 9px; color: #6d482b; background: #f0dfc5; font-family: Georgia, serif; font-size: 2rem; }
  .isp-offline-dots { display: flex; justify-content: center; gap: 5px; padding-top: 10px; }
  .isp-offline-dots i { width: 5px; height: 5px; border-radius: 50%; background: #b7a58d; }
  .isp-offline-lower { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-top: 32px; }
  .isp-offline-feature { padding: 22px; }
  .isp-offline-feature p { margin: 0; font-size: .85rem; }
  .isp-offline .isp-notice { margin-top: 24px; }

  .isp-sync { background: #f3f5ef; }
  .isp-sync .isp-shell { max-width: 950px; }
  .isp-sync-top { display: flex; justify-content: space-between; gap: 20px; align-items: flex-start; }
  .isp-sync-rail { margin: 36px 0; padding: 23px 26px; }
  .isp-sync-step { display: grid; grid-template-columns: 24px 1fr auto; gap: 14px; align-items: center; padding: 17px 0; border-bottom: 1px solid var(--line); }
  .isp-sync-step:last-child { border: 0; }
  .isp-sync-bullet { display: grid; width: 23px; height: 23px; place-items: center; border: 1px solid #d9dfd7; border-radius: 50%; color: #818b83; font-size: .72rem; }
  .isp-sync-step strong { display: block; font-size: .88rem; }
  .isp-sync-step small { color: var(--muted); }
  .isp-sync-summary { padding: 22px 24px; border-radius: 10px; color: #eaf0e8; background: #294b3c; }
  .isp-sync-summary p { margin: 4px 0 0; color: #d0ddd1; font-size: .85rem; }

  .isp-error { background: #faf4ef; --green: #934936; }
  .isp-error .isp-shell { max-width: 930px; }
  .isp-error-banner { display: flex; gap: 16px; padding: 24px; border: 1px solid #edd8cc; border-left: 4px solid #bf6149; border-radius: 9px; background: #fffaf6; }
  .isp-error-icon { display: grid; flex: 0 0 43px; width: 43px; height: 43px; place-items: center; border-radius: 50%; color: #a64833; background: #f8e6de; font-weight: 800; }
  .isp-error-banner p { margin: 0; font-size: .89rem; }
  .isp-error-diagnostic { margin: 19px 0; padding: 22px; border-radius: 9px; color: #e5e7e1; background: #252b27; }
  .isp-error-diagnostic .isp-label { color: #bbc4ba; }
  .isp-error-diagnostic p { margin: 9px 0 0; color: #cbd1c9; font-size: .86rem; }
  .isp-error-actions { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 23px; }
  .isp-error .isp-notice { margin-top: 18px; }

  .isp-help { background: #f8f7f1; }
  .isp-help-hero { display: grid; grid-template-columns: 1fr .6fr; align-items: end; gap: 30px; }
  .isp-help-aside { padding: 20px; border-left: 1px solid #d8ddd2; }
  .isp-help-aside b { display: block; color: var(--green); font-family: Georgia, serif; font-size: 1.6rem; font-weight: 500; }
  .isp-help-search { display: flex; align-items: center; gap: 11px; margin: 35px 0 26px; padding: 14px 17px; border: 1px solid var(--line); border-radius: 8px; color: #829087; background: #fff; }
  .isp-help-search span { font-size: .88rem; }
  .isp-help-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
  .isp-help-topic { min-height: 155px; padding: 21px; text-decoration: none; }
  .isp-help-topic .isp-app-icon { width: 35px; height: 35px; margin-bottom: 16px; font-size: .95rem; }
  .isp-help-topic p { margin: 0; font-size: .82rem; }
  .isp-help-contact { display: flex; justify-content: space-between; align-items: center; gap: 20px; margin-top: 25px; padding: 23px; border-radius: 10px; color: #f3f4ed; background: #2a5140; }
  .isp-help-contact p { margin: 0; color: #d1ddd2; font-size: .86rem; }
  .isp-help-contact h3 { margin-bottom: 3px; }

  .isp-support { background: #edf2e9; }
  .isp-support .isp-shell { max-width: 1000px; }
  .isp-support-hero { padding: clamp(28px, 5vw, 58px); border-radius: 15px; color: white; background: #244b3a; }
  .isp-support-hero h1 { max-width: 680px; color: white; }
  .isp-support-hero .isp-kicker { color: #cde59a; }
  .isp-support-hero p { max-width: 570px; color: #d1ded2; }
  .isp-support-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 14px; margin-top: 19px; }
  .isp-support-card { padding: 22px; }
  .isp-support-card p { margin: 0; font-size: .85rem; }
  .isp-support-card small { display: block; margin-top: 14px; color: #8a938c; }
  .isp-support .isp-notice { margin-top: 18px; }
  .isp-support-section { margin-top: 28px; }
  .isp-support-section h2 { margin: 8px 0 0; font-size: 1.65rem; }
  .isp-support-section .isp-section-heading { display: flex; align-items: end; justify-content: space-between; margin-bottom: 14px; }
  .isp-support-stack { display: grid; gap: 10px; }
  .isp-announcement { padding: 18px 20px; border-left: 3px solid #6f9c67; }
  .isp-announcement--warning { border-left-color: #d29a37; background: #fffdf6; }
  .isp-announcement--critical { border-left-color: #bd5546; background: #fff9f7; }
  .isp-announcement h3 { margin: 6px 0; }
  .isp-announcement p { margin: 0 0 8px; }
  .isp-announcement time, .isp-ticket time { color: var(--muted); font-size: .75rem; }
  .isp-support-empty { padding: 18px; border: 1px dashed #cbd6ca; border-radius: 9px; }
  .isp-support-grid a:not(.isp-button) { display: inline-block; margin-top: 12px; color: #245c49; font-size: .82rem; font-weight: 700; text-decoration-thickness: 1px; text-underline-offset: 3px; }
  .isp-ticket-layout { display: grid; grid-template-columns: minmax(270px, .75fr) 1.25fr; align-items: start; gap: 18px; }
  .isp-ticket-layout .isp-contact-form, .isp-announcement-form { padding: 23px; }
  .isp-ticket-layout .isp-contact-form h2, .isp-announcement-form h2 { margin: 5px 0 18px; font-size: 1.45rem; }
  .isp-ticket-layout .isp-contact-form small { color: var(--muted); }
  .isp-ticket-list { min-width: 0; }
  .isp-ticket-list > .isp-section-heading { margin-bottom: 12px; }
  .isp-ticket { margin-bottom: 10px; padding: 18px; }
  .isp-ticket-title { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .isp-ticket-title h3 { margin: 0; }
  .isp-ticket > p { margin: 10px 0; white-space: pre-wrap; }
  .isp-ticket blockquote { margin: 12px 0; padding: 10px 13px; border-left: 2px solid #759b6f; color: #45554a; background: #f2f6ef; font-size: .85rem; }
  .isp-ticket-status { padding: 5px 9px; border-radius: 999px; color: #6b5a2d; background: #f5eedb; font-size: .7rem; font-weight: 750; text-transform: capitalize; white-space: nowrap; }
  .isp-ticket-status--in_progress { color: #325f83; background: #e8f1f7; }
  .isp-ticket-status--resolved { color: #30644c; background: #e7f2e9; }
  .isp-ticket-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 13px; }
  .isp-ticket-actions .isp-button { min-height: 36px; font-size: .74rem; }
  .isp-announcement-form { display: grid; gap: 6px; max-width: 680px; }
  .isp-announcement-form h2 { margin-bottom: 4px; }
  .isp-announcement-form .isp-button { justify-self: start; min-width: 190px; }
  .isp-support .isp-error, .isp-support .isp-success { margin: 15px 0; }
  .isp-help-search input { width: 100%; border: 0; outline: 0; color: var(--ink); background: transparent; font: inherit; }
  .isp-help-search:focus-within { border-color: #8fa88e; box-shadow: 0 0 0 3px #dce8d7; }
  .isp-help-results { margin: 0 0 10px; color: var(--muted); font-size: .78rem; }
  .isp-help-articles { display: grid; gap: 9px; }
  .isp-help-article { padding: 0 20px; }
  .isp-help-article summary { display: flex; justify-content: space-between; gap: 15px; padding: 18px 0; cursor: pointer; list-style: none; }
  .isp-help-article summary::-webkit-details-marker { display: none; }
  .isp-help-article summary::after { content: "+"; color: var(--green); font-size: 1.25rem; }
  .isp-help-article[open] summary::after { content: "−"; }
  .isp-help-article summary small, .isp-help-article summary strong { display: block; }
  .isp-help-article summary small { margin-bottom: 4px; color: var(--muted); font-size: .69rem; text-transform: uppercase; letter-spacing: .08em; }
  .isp-help-article p { max-width: 780px; margin: 0 0 18px; font-size: .9rem; }
  .isp-help-contact .isp-button { color: #245c49; background: #e6eddf; }
  .isp-offline-summary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 22px 0; }
  .isp-offline-summary > div { padding: 17px 19px; border: 1px solid var(--line); border-radius: 9px; background: #fff; }
  .isp-offline-summary strong { display: block; margin-top: 5px; font-family: Georgia, serif; font-size: 1.65rem; font-weight: 500; }
  .isp-offline-queue { margin: 27px 0; }
  .isp-offline-queue h2 { margin: 5px 0 0; font-size: 1.7rem; }
  .isp-queue-controls { display: flex; flex-wrap: wrap; gap: 8px; }
  .isp-offline-sale { padding: 18px; }
  .isp-offline-sale h3 { margin-top: 5px; }
  .isp-offline-sale-meta { display: flex; justify-content: space-between; gap: 12px; color: var(--muted); font-size: .77rem; }
  .isp-offline-result { margin: 12px 0 0; font-size: .83rem; }
  .isp-offline-result a { margin-left: 8px; color: #245c49; font-weight: 700; }
  .isp-sync-actions { display: flex; flex-wrap: wrap; gap: 9px; margin: 18px 0; }
  .isp-sync-actions .isp-button--quiet { color: #245c49; background: #e6eddf; }
  .isp-server-errors { margin-top: 16px; padding: 21px; }
  .isp-server-errors article, .isp-error-diagnostic article { margin-top: 14px; padding-top: 13px; border-top: 1px solid #ffffff25; }
  .isp-server-errors article p, .isp-error-diagnostic article p { margin: 5px 0; }
  .isp-server-errors article small, .isp-error-diagnostic article small { color: #aeb8af; }

  .isp-faq { background: #f8f7f1; }
  .isp-faq .isp-shell { max-width: 890px; }
  .isp-faq-head { display: flex; justify-content: space-between; align-items: end; gap: 25px; margin-bottom: 32px; }
  .isp-faq-number { color: #bcc7b8; font-family: Georgia, serif; font-size: 4rem; }
  .isp-faq-list { border-top: 1px solid var(--line); }
  .isp-faq details { border-bottom: 1px solid var(--line); }
  .isp-faq summary { display: flex; justify-content: space-between; gap: 18px; padding: 21px 4px; cursor: pointer; font-family: Georgia, serif; font-size: 1.18rem; list-style: none; }
  .isp-faq summary::-webkit-details-marker { display: none; }
  .isp-faq summary::after { content: "+"; color: var(--green); font-family: sans-serif; font-size: 1.2rem; }
  .isp-faq details[open] summary::after { content: "−"; }
  .isp-faq details p { max-width: 690px; padding: 0 28px 17px 4px; font-size: .9rem; }
  .isp-faq .isp-notice { margin-top: 28px; }

  .isp-legal { background: #fbfaf6; }
  .isp-legal .isp-shell { max-width: 920px; }
  .isp-legal-head { padding-bottom: 25px; border-bottom: 1px solid var(--line); }
  .isp-legal-head h1 { max-width: 720px; }
  .isp-legal-date { display: inline-flex; margin-top: 8px; padding: 6px 10px; border-radius: 3px; color: #6b715f; background: #edf0e6; font-size: .74rem; font-weight: 700; }
  .isp-legal-grid { display: grid; grid-template-columns: 205px 1fr; gap: 42px; margin-top: 28px; }
  .isp-legal-nav { position: sticky; top: 22px; align-self: start; padding: 16px 0; }
  .isp-legal-nav span { display: block; padding: 7px 0; color: var(--muted); font-size: .79rem; }
  .isp-legal-body section { padding: 0 0 17px; }
  .isp-legal-body h2 { margin: 0 0 11px; font-size: 1.38rem; }
  .isp-legal-body p { font-size: .89rem; }
  .isp-legal .isp-notice { margin-top: 26px; }

  .isp-contact { background: #f3f1e9; }
  .isp-contact .isp-shell { max-width: 1020px; }
  .isp-contact-layout { display: grid; grid-template-columns: .85fr 1.15fr; gap: 17px; margin-top: 32px; }
  .isp-contact-brief { padding: 27px; color: white; border-radius: 11px; background: #344f41; }
  .isp-contact-brief h2 { color: white; }
  .isp-contact-brief p { color: #d5dfd4; font-size: .88rem; }
  .isp-contact-brief .isp-label { color: #d4e5bb; }
  .isp-contact-form { padding: 27px; }
  .isp-contact-form label { display: block; margin-bottom: 14px; color: #64736a; font-size: .77rem; font-weight: 700; }
  .isp-contact-form input, .isp-contact-form textarea, .isp-contact-form select { width: 100%; margin-top: 6px; padding: 11px 12px; border: 1px solid var(--line); border-radius: 6px; color: #67746d; background: #f8f9f5; font: inherit; font-size: .85rem; }
  .isp-contact-form textarea { min-height: 100px; resize: vertical; }
  .isp-contact-form :disabled { opacity: .78; cursor: not-allowed; }
  .isp-contact-form .isp-button { width: 100%; }
  .isp-contact .isp-notice { margin-top: 17px; }

  @media (max-width: 760px) {
    .isp-integrations-hero, .isp-woo-hero, .isp-offline-hero, .isp-help-hero { grid-template-columns: 1fr; }
    .isp-integrations-count { padding: 14px 0 0; border: 0; }
    .isp-integrations-grid, .isp-help-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .isp-connect-layout, .isp-detail-grid, .isp-api .isp-api-grid, .isp-contact-layout, .isp-ticket-layout { grid-template-columns: 1fr; }
    .isp-woo-emblem { justify-self: start; width: 110px; height: 110px; font-size: 1.8rem; }
    .isp-woo-grid { grid-template-columns: 1fr; }
    .isp-woo-fact { border-right: 0; border-bottom: 1px solid #dedbd1; }
    .isp-woo-fact:last-child { border: 0; }
    .isp-offline-lower, .isp-history-summary, .isp-offline-summary { grid-template-columns: 1fr; }
    .isp-history-heading, .isp-connect-header, .isp-sync-top, .isp-faq-head { align-items: flex-start; flex-direction: column; }
    .isp-support-grid { grid-template-columns: 1fr; }
    .isp-legal-grid { grid-template-columns: 1fr; gap: 10px; }
    .isp-legal-nav { position: static; display: flex; flex-wrap: wrap; gap: 4px 15px; padding: 0; }
    .isp-legal-nav span { padding: 3px 0; }
    .isp-faq-number { display: none; }
  }
  @media (max-width: 480px) {
    .isp { padding: 23px 18px; }
    .isp-topline { margin-bottom: 50px; }
    .isp-topline > span:last-child { text-align: right; }
    .isp-integrations-grid { grid-template-columns: 1fr; }
    .isp-integrations-foot, .isp-help-contact, .isp-footer { align-items: flex-start; flex-direction: column; }
    .isp-sync-step { grid-template-columns: 24px 1fr; }
    .isp-sync-step .isp-pill { grid-column: 2; justify-self: start; }
  }
`;


export { pageStyles };
