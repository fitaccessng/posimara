import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Download, FileSpreadsheet, Upload } from 'lucide-react';
import { apiRequest } from '../../api.js';
import { styles } from '../CatalogOperationsShared.jsx';
import { parseProductCsv, PRODUCT_CSV_TEMPLATE } from '../productCsv.js';
import '../product-import.css';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_PRODUCTS = 500;

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([PRODUCT_CSV_TEMPLATE], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'pos-imara-product-template.csv';
  anchor.click();
  URL.revokeObjectURL(url);
}

export function ProductImportPage() {
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState([]);
  const [parseError, setParseError] = useState('');
  const [serverError, setServerError] = useState('');
  const [busy, setBusy] = useState(false);
  const [importedCount, setImportedCount] = useState(0);

  async function selectFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    setRows([]);
    setFileName('');
    setParseError('');
    setServerError('');
    setImportedCount(0);
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setParseError('Choose a .csv file. Excel files must be saved as CSV first.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setParseError('This file is larger than 2 MB. Split the catalog into smaller CSV files.');
      return;
    }

    try {
      const parsed = parseProductCsv(await file.text());
      setFileName(file.name);
      setRows(parsed);
      if (parsed.length > MAX_PRODUCTS) {
        setParseError(`This file has ${parsed.length} products. Import up to ${MAX_PRODUCTS} at a time.`);
      }
    } catch (error) {
      setParseError(error.message || 'The CSV file could not be read.');
    }
  }

  const invalidRows = rows.filter((row) => row.errors.length > 0);
  const canImport = rows.length > 0 && rows.length <= MAX_PRODUCTS && invalidRows.length === 0 && !busy;

  async function importProducts() {
    setBusy(true);
    setServerError('');
    try {
      const result = await apiRequest('/products/bulk', {
        method: 'POST',
        body: JSON.stringify({ products: rows.map((row) => row.product) }),
      });
      setImportedCount(result.created);
      setRows([]);
      setFileName('');
    } catch (error) {
      const rowErrors = error.payload?.errors;
      const detail = Array.isArray(rowErrors)
        ? rowErrors.map((item) => item.row === null || item.row === undefined
          ? item.message
          : `Row ${Number(item.row) + 1}: ${item.message}`).join(' ')
        : error.message;
      setServerError(detail || 'The products could not be imported. Review the CSV and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="imara-page product-import-page">
      <style>{styles}</style>
      <div className="backline"><span /> CATALOG / PRODUCT IMPORT</div>
      <header className="mast">
        <div>
          <p className="kicker">Product Management</p>
          <h1>Import your catalog</h1>
          <p className="lede">Bring product details and opening stock into POS.IMARA from a spreadsheet.</p>
        </div>
        <div className="product-import-actions">
          <Link className="btn secondary" to="/products"><ArrowLeft size={16} aria-hidden="true" /> Products</Link>
          <button className="btn secondary" type="button" onClick={downloadTemplate}><Download size={16} aria-hidden="true" /> Download template</button>
        </div>
      </header>

      <div className="product-import-layout">
        <section className="paper pad" aria-labelledby="product-import-upload-title">
          <p className="kicker">Step 01 / Choose file</p>
          <h2 id="product-import-upload-title">Upload a CSV spreadsheet</h2>
          <p className="quiet">We’ll check every row before anything is added. Imports are all-or-nothing, so a failed row won’t leave a partial catalog.</p>
          <label className="product-import-picker">
            <FileSpreadsheet size={28} color="#246344" aria-hidden="true" />
            <strong>{fileName || 'Select your prepared CSV file'}</strong>
            <span className="quiet">CSV only · up to 2 MB · maximum {MAX_PRODUCTS} products per upload</span>
            <input type="file" accept=".csv,text/csv" aria-label="Select product CSV file" onChange={selectFile} />
          </label>
          {parseError && <div className="alert error" role="alert">{parseError}</div>}
          {serverError && <div className="alert error" role="alert">{serverError}</div>}
          {importedCount > 0 && (
            <div className="product-import-success" role="status">
              <strong>{importedCount} {importedCount === 1 ? 'product was' : 'products were'} imported successfully.</strong>
              {' '}<Link to="/products">View your catalog</Link>
            </div>
          )}
          {rows.length > 0 && (
            <section className="product-import-preview" aria-labelledby="product-import-preview-title">
              <div className="product-import-preview-head">
                <div>
                  <p className="kicker">Step 02 / Review</p>
                  <h2 id="product-import-preview-title">Preview {rows.length} {rows.length === 1 ? 'product' : 'products'}</h2>
                </div>
                <span className={`pill ${invalidRows.length ? 'warn' : ''}`}>
                  {invalidRows.length ? `${invalidRows.length} rows need attention` : 'Ready to import'}
                </span>
              </div>
              {invalidRows.length > 0 && (
                <div className="alert error" role="status">
                  Fix the highlighted rows in your spreadsheet, then choose the file again.
                </div>
              )}
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Row</th><th>Product</th><th>Sell price</th><th>Cost</th><th>Quantity</th><th>Image</th><th>Check</th></tr></thead>
                  <tbody>
                    {rows.slice(0, 50).map(({ rowNumber, product, errors }) => (
                      <tr key={rowNumber}>
                        <td>{rowNumber}</td>
                        <td><b>{product.name || 'Unnamed'}</b></td>
                        <td>{Number.isFinite(product.sellingPrice) ? product.sellingPrice.toFixed(2) : '—'}</td>
                        <td>{Number.isFinite(product.costPrice) ? product.costPrice.toFixed(2) : '—'}</td>
                        <td>{Number.isInteger(product.quantity) ? product.quantity : '—'}</td>
                        <td>{product.image ? new URL(product.image).hostname : '—'}</td>
                        <td>{errors.length
                          ? errors.map((message) => <span className="product-import-row-error" key={message}>{message}</span>)
                          : <span className="pill">Valid</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {rows.length > 50 && <p className="quiet">Showing the first 50 rows. All {rows.length} rows will be checked and imported.</p>}
              <div className="form-actions">
                <button className="btn" type="button" disabled={!canImport} onClick={importProducts}>
                  <Upload size={16} aria-hidden="true" /> {busy ? 'Importing…' : `Import ${rows.length} products`}
                </button>
              </div>
            </section>
          )}
        </section>

        <aside className="banner product-import-specs">
          <div>
            <p className="kicker">Spreadsheet guide</p>
            <h2>One row per product.</h2>
            <p>Use a public image URL so the product photo can be reached by your devices. We store the URL; we don’t copy or host the image file.</p>
          </div>
          <dl>
            <div><dt>Required columns</dt><dd><code>name</code>, <code>selling_price</code>, <code>cost_price</code>, <code>quantity</code></dd></div>
            <div><dt>Optional columns</dt><dd><code>description</code>, <code>image_url</code>, <code>sku</code>, <code>category</code>, <code>barcode</code>, <code>min_stock</code></dd></div>
            <div><dt>Images</dt><dd>Paste a public <code>https://</code> or <code>http://</code> address in the <code>image_url</code> column.</dd></div>
            <div><dt>Prices</dt><dd>Enter plain numbers without currency symbols, for example <code>18.50</code>.</dd></div>
            <div><dt>Example row</dt><dd><code>Tea,Green tea,12.50,7,4,https://example.com/tea.jpg</code></dd></div>
          </dl>
          <p>Duplicate SKUs and invalid values are rejected before any products are saved.</p>
        </aside>
      </div>
    </main>
  );
}

export default ProductImportPage;
