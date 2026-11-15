import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Barcode, MonitorUp, Printer, ScanLine } from 'lucide-react';
import {
  getSerialPrinterOptions,
  pairSerialPrinter,
  printSerialTestPage,
  selectSerialPrinter,
} from '../../hardwareDevices.js';
import { getCustomerDisplaySessionId, getCustomerDisplayUrl } from '../../customerDisplay.js';

const pageStyles = `
  .device-page{--device-ink:#1d2c22;--device-muted:#6d7b70;--device-line:#e1e8df;min-height:calc(100vh - 118px);padding:clamp(24px,4vw,54px);color:var(--device-ink);background:#f6f8f4;font-family:"Avenir Next",Avenir,"Segoe UI",sans-serif}
  .device-page *{box-sizing:border-box}
  .device-head{display:flex;align-items:flex-end;justify-content:space-between;gap:22px;padding-bottom:24px;border-bottom:1px solid var(--device-line)}
  .device-kicker{margin:0 0 9px;color:#a77935;font-size:.65rem;font-weight:800;letter-spacing:.16em;text-transform:uppercase}
  .device-head h1{margin:0;font:400 clamp(2.4rem,5vw,4.2rem)/1 Georgia,serif;letter-spacing:-.045em}
  .device-head p:last-child{max-width:590px;margin:12px 0 0;color:var(--device-muted);font-size:.86rem;line-height:1.7}
  .device-head-link{display:inline-flex;align-items:center;gap:7px;min-height:38px;padding:0 12px;border:1px solid var(--device-line);border-radius:5px;color:#285d38;background:#fff;font-size:.72rem;font-weight:700;text-decoration:none;white-space:nowrap}
  .device-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:22px}
  .device-card{min-width:0;padding:clamp(18px,3vw,28px);border:1px solid var(--device-line);background:#fff;box-shadow:0 10px 28px #193b2608}
  .device-card-head{display:flex;align-items:center;gap:12px}
  .device-icon{display:grid;width:40px;height:40px;flex:0 0 40px;place-items:center;border:1px solid #e3ebe1;border-radius:8px;color:#27613b;background:#f3f8f1}
  .device-card-head small{color:#7b887e;font-size:.62rem;font-weight:800;letter-spacing:.13em;text-transform:uppercase}
  .device-card h2{margin:3px 0 0;font:400 1.55rem Georgia,serif}
  .device-card>p{margin:16px 0;color:var(--device-muted);font-size:.78rem;line-height:1.7}
  .device-status{display:flex;align-items:center;gap:8px;margin:18px 0;padding:11px 12px;border:1px solid #e7ede5;background:#f8faf7;color:#526357;font-size:.72rem;line-height:1.5}
  .device-status:before{width:7px;height:7px;flex:0 0 7px;border-radius:50%;background:#a9b5aa;content:""}
  .device-status.is-ready{border-color:#d8e9d8;color:#285d38;background:#f1f8f0}
  .device-status.is-ready:before{background:#31834a}
  .device-status.is-error{border-color:#f0d7d1;color:#873f31;background:#fff8f6}
  .device-status.is-error:before{background:#b55340}
  .device-controls{display:flex;flex-wrap:wrap;gap:9px;margin-top:17px}
  .device-controls button{min-height:38px;padding:0 13px;border:1px solid #dfe7dd;border-radius:5px;color:#2b5d3b;background:#f8faf7;font:inherit;font-size:.72rem;font-weight:700;cursor:pointer}
  .device-controls button.primary{border-color:#205b36;color:#fff;background:#205b36}
  .device-controls button:disabled{opacity:.55;cursor:not-allowed}
  .device-card select,.device-card input{width:100%;min-height:42px;padding:9px 11px;border:1px solid #dfe7dd;border-radius:4px;color:#24362a;background:#fff;font:inherit;font-size:.75rem}
  .device-card label{display:grid;gap:7px;margin-top:15px;color:#536257;font-size:.68rem;font-weight:700}
  .device-note{margin-top:22px;padding:15px 17px;border-left:3px solid #cda85e;background:#f0f3eb;color:#66746a;font-size:.72rem;line-height:1.7}
  .device-alert{margin-top:14px;padding:10px 12px;border-left:3px solid #b55340;color:#873f31;background:#fff5f2;font-size:.74rem;line-height:1.6}
  .device-success{margin-top:14px;padding:10px 12px;border-left:3px solid #31834a;color:#285d38;background:#f1f8f0;font-size:.74rem;line-height:1.6}
  @media(max-width:720px){.device-head{align-items:flex-start;flex-direction:column}.device-grid{grid-template-columns:1fr}}
`;

export default function HardwareDevicesPage() {
  const [printers, setPrinters] = useState([]);
  const [selectedKey, setSelectedKey] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [barcode, setBarcode] = useState('');
  const [scannedBarcode, setScannedBarcode] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const printerSupported = 'serial' in navigator;
  const selectedPrinter = useMemo(() => printers.find((printer) => printer.key === selectedKey), [printers, selectedKey]);

  async function loadPrinters() {
    const options = await getSerialPrinterOptions();
    setPrinters(options);
    const selected = options.find((option) => option.selected) || (options.length === 1 ? options[0] : null);
    setSelectedKey(selected?.key || '');
    if (selected && !options.some((option) => option.selected)) selectSerialPrinter(selected.key);
  }

  useEffect(() => {
    let active = true;
    getSerialPrinterOptions()
      .then((options) => {
        if (!active) return;
        setPrinters(options);
        const selected = options.find((option) => option.selected) || (options.length === 1 ? options[0] : null);
        setSelectedKey(selected?.key || '');
        if (selected && !options.some((option) => option.selected)) selectSerialPrinter(selected.key);
      })
      .catch((cause) => {
        if (active) setError(cause.message || 'Unable to list authorized serial devices.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  async function connectPrinter() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const paired = await pairSerialPrinter();
      await loadPrinters();
      setSelectedKey(paired.key);
      setMessage(`${paired.label} is authorized for this browser. You can now send a printer test.`);
    } catch (cause) {
      setError(cause.message || 'The printer could not be connected.');
    } finally {
      setBusy(false);
    }
  }

  async function testPrinter() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await printSerialTestPage();
      setMessage('The test page was sent to the selected serial printer.');
    } catch (cause) {
      setError(cause.message || 'The printer test did not complete.');
    } finally {
      setBusy(false);
    }
  }

  function choosePrinter(event) {
    const key = event.target.value;
    setSelectedKey(key);
    selectSerialPrinter(key);
    setMessage('');
    setError('');
  }

  function acceptBarcode(event) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const value = barcode.trim();
    if (!value) {
      setError('No barcode was received. Focus this field and scan again.');
      return;
    }
    setScannedBarcode(value);
    setBarcode('');
    setError('');
    setMessage('A barcode was received from the keyboard scanner.');
  }

  return (
    <main className="device-page settings-page">
      <style>{pageStyles}</style>
      <header className="device-head">
        <div><p className="device-kicker">Register setup / Local hardware</p><h1>Hardware devices</h1><p>Connect an in-person receipt printer, verify a barcode scanner, and open the live customer screen. Device authorization belongs to this browser and register.</p></div>
        <button className="device-head-link" type="button" onClick={() => {
          const sessionId = getCustomerDisplaySessionId();
          window.open(getCustomerDisplayUrl(sessionId), `posimara-customer-display-${sessionId}`);
        }}><MonitorUp size={15} /> Open customer screen</button>
      </header>
      {error && <p className="device-alert" role="alert">{error}</p>}
      {message && <p className="device-success" role="status">{message}</p>}
      <div className="device-grid">
        <section className="device-card">
          <div className="device-card-head"><span className="device-icon"><Printer size={19} /></span><div><small>Receipt output</small><h2>Thermal printer</h2></div></div>
          <p>Pair a serial receipt printer for direct ESC/POS output. Other printers can still be selected through the operating system’s print dialog from receipt preview.</p>
          <div className={`device-status${selectedPrinter ? ' is-ready' : ''}`} role="status">
            {!printerSupported
              ? 'Direct serial pairing is not supported in this browser; system printing remains available.'
              : loading
                ? 'Checking browser-authorized printers…'
                : selectedPrinter
                  ? `Authorized here: ${selectedPrinter.label}`
                  : 'No serial printer is linked to this browser.'}
          </div>
          {printers.length > 1 && <label>Selected printer
            <select value={selectedKey} onChange={choosePrinter}>
              {printers.map((printer, index) => <option value={printer.key} key={`${printer.key}-${index}`}>{printer.label}</option>)}
            </select>
          </label>}
          <div className="device-controls">
            <button className="primary" type="button" onClick={connectPrinter} disabled={!printerSupported || busy}>{busy ? 'Connecting…' : 'Pair serial printer'}</button>
            <button type="button" onClick={testPrinter} disabled={!selectedPrinter || busy}>Print test page</button>
          </div>
        </section>

        <section className="device-card">
          <div className="device-card-head"><span className="device-icon"><ScanLine size={19} /></span><div><small>Product input</small><h2>Barcode scanner</h2></div></div>
          <p>USB scanners in keyboard-wedge mode send a barcode as keystrokes, so the browser does not need to claim or install the device. POS also supports camera scanning.</p>
          <div className="device-status is-ready">Scanner-ready input · Scan ends with Enter</div>
          <label htmlFor="device-barcode-test">Focus this field, then scan a product barcode
            <input id="device-barcode-test" value={barcode} onChange={(event) => setBarcode(event.target.value)} onKeyDown={acceptBarcode} placeholder="Scan here to test input" autoComplete="off" />
          </label>
          {scannedBarcode && <p className="device-success"><Barcode size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />Last received value: <strong>{scannedBarcode}</strong></p>}
          <div className="device-controls"><Link className="device-head-link" to="/pos">Open POS barcode search</Link><Link className="device-head-link" to="/barcodes">Camera scanner & labels</Link></div>
        </section>
      </div>
      <p className="device-note">Serial printer pairing requires a supported Chromium browser over HTTPS (or localhost), permission from the person operating the register, and a printer exposed as a serial device. Network/Bluetooth printers and USB printer protocols vary; when serial output is unavailable, the receipt’s regular print action uses the configured system printer. Keyboard scanners are not reported as physically connected because browsers cannot identify them reliably.</p>
    </main>
  );
}
