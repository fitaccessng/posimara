import { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader } from '@zxing/browser';
import JsBarcode from 'jsbarcode';
import { styles, useResource } from '../CatalogOperationsShared.jsx';

function BarcodeLabel({ product }) {
  const svgRef = useRef(null);
  const barcode = String(product.barcode || '').trim();
  const canEncode = barcode.length > 0
    && [...barcode].every((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) <= 126);

  useEffect(() => {
    if (!svgRef.current) return;
    svgRef.current.replaceChildren();
    if (canEncode) {
      JsBarcode(svgRef.current, barcode, {
        format: 'CODE128',
        displayValue: true,
        fontSize: 14,
        fontOptions: 'bold',
        height: 90,
        width: 2.2,
        margin: 10,
        marginTop: 6,
        marginBottom: 6,
        background: '#ffffff',
        lineColor: '#14221a',
      });
    }
  }, [barcode, canEncode]);

  return (
    <div className="barcode-label">
      {canEncode
        ? <svg ref={svgRef} role="img" aria-label={`Scannable barcode ${barcode}`} />
        : <div className="barcode-missing">{barcode ? 'Barcode format cannot be rendered' : 'No barcode assigned'}</div>}
      <strong>{product.name}</strong>
      {barcode && <small>{barcode}</small>}
    </div>
  );
}

export function BarcodeManagementPage() {
  const { data = [], error, loading } = useResource('/products');
  const [query, setQuery] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [scanNotice, setScanNotice] = useState('');
  const videoRef = useRef(null);
  const products = Array.isArray(data) ? data : [];
  const records = products.filter((item) => (
    `${item.name || ''} ${item.sku || ''} ${item.barcode || ''}`.toLowerCase().includes(query.toLowerCase())
  ));

  useEffect(() => {
    if (!cameraOpen) return undefined;
    if (!navigator.mediaDevices?.getUserMedia) return undefined;

    let active = true;
    let controls;
    const reader = new BrowserMultiFormatReader();
    reader.decodeFromConstraints({ audio: false, video: { facingMode: { ideal: 'environment' } } }, videoRef.current, (result) => {
      if (!active || !result) return;
      const value = result.getText().trim();
      if (!value) return;
      setQuery(value);
      setScanNotice(`Scanned ${value}. Matching products are shown below.`);
      setCameraOpen(false);
      controls?.stop();
    }).then((nextControls) => {
      controls = nextControls;
      if (!active) controls.stop();
    }).catch((cause) => {
      if (active) setCameraError(cause.message || 'The camera could not be started. Check browser camera permission.');
    });

    return () => {
      active = false;
      controls?.stop();
    };
  }, [cameraOpen]);

  function startCamera() {
    setScanNotice('');
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera scanning requires a supported browser and a secure connection (HTTPS or localhost).');
    }
    setCameraOpen(true);
  }

  return (
    <main className="imara-page">
      <style>{styles}</style>
      <style>{`
        .imara-page .barcode-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
        .imara-page .barcode-toolbar .search{flex:1;min-width:220px}
        .imara-page .barcode-toolbar .btn{white-space:nowrap}
        .imara-page .barcode-label{display:grid;justify-items:center;gap:5px;width:210px;min-height:110px;padding:8px;background:#fff;border:1px solid #dfe5dc;border-radius:4px}
        .imara-page .barcode-label svg{width:100%;height:58px}
        .imara-page .barcode-label strong{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.73rem}
        .imara-page .barcode-label small{font: .66rem ui-monospace,monospace;overflow-wrap:anywhere}
        .imara-page .barcode-missing{height:58px;display:grid;place-items:center;color:#8b5248;font-size:.76rem}
        .imara-page .camera-backdrop{position:fixed;inset:0;z-index:1000;display:grid;place-items:center;padding:18px;background:#101b16cc}
        .imara-page .camera-dialog{width:min(560px,100%);padding:22px;background:#fbfcf8;border-radius:12px;box-shadow:0 24px 80px #0005}
        .imara-page .camera-dialog video{display:block;width:100%;max-height:58vh;object-fit:cover;border-radius:8px;background:#111}
        .imara-page .camera-dialog-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:16px}
        @media print{.imara-page .mast,.imara-page .barcode-toolbar,.imara-page .barcode-note,.imara-page th:nth-child(3){display:none}.imara-page .barcode-label{border:1px solid #777;break-inside:avoid}}
      `}</style>
      <header className="mast">
        <div>
          <p className="kicker">Catalog / Scanning</p>
          <h1>Barcode management</h1>
          <p className="lede">Print real product labels or scan a barcode with this device’s camera to find it in your live catalogue.</p>
        </div>
        <div className="mast-meta"><b>LIVE CATALOG</b>CODE128 label previews</div>
      </header>
      <section className="paper pad">
        <div className="barcode-toolbar">
          <input className="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find an item, SKU or barcode…" aria-label="Find a product barcode" />
          <button className="btn" type="button" onClick={startCamera}>Scan with camera</button>
          <button className="btn secondary" type="button" onClick={() => window.print()}>Print labels</button>
          <span className="pill">{records.filter((item) => item.barcode).length} coded</span>
        </div>
        {scanNotice && <p className="alert success" role="status">{scanNotice}</p>}
        {error && <div className="alert error" role="alert">{error}</div>}
        {loading ? <p className="quiet" role="status">Loading catalogue…</p> : records.length ? (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Item</th><th>SKU</th><th>Barcode value</th><th>Scannable label</th></tr></thead>
              <tbody>{records.map((item) => <tr key={item.id || item.sku}>
                <td><b>{item.name}</b></td>
                <td className="mono">{item.sku || '—'}</td>
                <td className="mono">{item.barcode || <span className="pill warn">Missing</span>}</td>
                <td><BarcodeLabel product={item} /></td>
              </tr>)}</tbody>
            </table>
          </div>
        ) : <div className="empty">No catalog items match.</div>}
      </section>
      <p className="quiet barcode-note" style={{ marginTop: 14 }}>Labels encode the stored barcode value. Products without a barcode need one assigned before they can be scanned. Camera access requires HTTPS (or localhost) and browser permission.</p>

      {cameraOpen && <div className="camera-backdrop">
        <section className="camera-dialog" role="dialog" aria-modal="true" aria-labelledby="camera-title">
          <p className="kicker">Live barcode scanner</p>
          <h2 id="camera-title">Point the camera at a barcode</h2>
          <p className="quiet">Hold the barcode steady in the frame. The camera stops automatically after a code is detected.</p>
          <video ref={videoRef} autoPlay muted playsInline aria-label="Camera barcode scanner" />
          {cameraError && <p className="alert error" role="alert">{cameraError}</p>}
          <div className="camera-dialog-actions"><button className="btn secondary" type="button" onClick={() => setCameraOpen(false)}>Close camera</button></div>
        </section>
      </div>}
    </main>
  );
}

export default BarcodeManagementPage;
