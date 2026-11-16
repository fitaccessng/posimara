import { useEffect, useState } from 'react';
import { apiRequest, getSessionToken } from '../api.js';

const resourceCache = new Map()

const styles = `
.imara-page{--ink:#172820;--muted:#758278;--line:#e4e9e2;--paper:#fbfcf8;--green:#246344;--mint:#e8f3e8;--lime:#d8f16a;--orange:#f3a65b;--red:#b64b3d;color:var(--ink);font-family:ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;min-height:100vh;padding:clamp(20px,4vw,48px);background:radial-gradient(ellipse at 86% 0%,#edf4df 0,transparent 35%),linear-gradient(145deg,#f7f8f2,#fff 55%,#f3f5ef)}
.imara-page *{box-sizing:border-box}.imara-page button,.imara-page input,.imara-page select,.imara-page textarea{font:inherit}.imara-page button{cursor:pointer}.imara-page h1,.imara-page h2,.imara-page h3,.imara-page p{margin-top:0}.imara-page h1{font:500 clamp(2.2rem,4vw,3.8rem)/1.04 Georgia,serif;letter-spacing:-.045em;margin-bottom:12px}.imara-page h2{font:500 1.65rem/1.1 Georgia,serif;letter-spacing:-.025em}.imara-page h3{font-size:1rem;margin-bottom:8px}.imara-page p{line-height:1.55}.imara-page .kicker{color:var(--green);font-size:.72rem;font-weight:800;letter-spacing:.16em;text-transform:uppercase;margin-bottom:12px}.imara-page .lede{max-width:620px;color:var(--muted);margin:0}.imara-page .mast{display:flex;justify-content:space-between;align-items:flex-end;gap:24px;margin-bottom:30px}.imara-page .mast-meta{color:var(--muted);font-size:.82rem;text-align:right}.imara-page .mast-meta b{display:block;color:var(--green);font-size:.88rem;margin-bottom:4px}.imara-page .btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border:1px solid var(--ink);background:var(--ink);color:#fff;border-radius:4px;padding:11px 16px;font-weight:700;font-size:.84rem;text-decoration:none;transition:transform .18s,background .18s}.imara-page .btn:hover{transform:translateY(-2px);background:var(--green)}.imara-page .btn.secondary{background:transparent;color:var(--ink);border-color:#cdd5cb}.imara-page .btn:disabled{opacity:.55;cursor:not-allowed;transform:none}.imara-page .paper{background:rgba(255,255,255,.82);border:1px solid var(--line);border-radius:8px;box-shadow:0 12px 35px #273c2810}.imara-page .pad{padding:24px}.imara-page .stat-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:20px 0}.imara-page .stat{padding:19px;border-top:3px solid var(--green)}.imara-page .stat small{display:block;color:var(--muted);font-size:.75rem;letter-spacing:.08em;text-transform:uppercase}.imara-page .stat strong{display:block;font:500 1.85rem Georgia,serif;margin-top:8px}.imara-page .split{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(250px,.7fr);gap:18px}.imara-page .toolbar{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:16px 0}.imara-page .search{min-width:220px;flex:1}.imara-page input,.imara-page select,.imara-page textarea{width:100%;border:1px solid #dce3db;background:#fff;border-radius:4px;padding:11px 12px;color:var(--ink);outline:none}.imara-page input:focus,.imara-page select:focus,.imara-page textarea:focus{border-color:var(--green);box-shadow:0 0 0 3px #24634418}.imara-page label{display:grid;gap:7px;color:#47574b;font-size:.82rem;font-weight:700}.imara-page .form-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.imara-page .wide{grid-column:1/-1}.imara-page .table-wrap{overflow:auto}.imara-page table{width:100%;border-collapse:collapse;min-width:560px}.imara-page th{text-align:left;color:var(--muted);font-size:.7rem;letter-spacing:.09em;text-transform:uppercase;padding:13px 15px;border-bottom:1px solid var(--line)}.imara-page td{padding:15px;border-bottom:1px solid #edf0ea;font-size:.88rem}.imara-page tbody tr:last-child td{border-bottom:0}.imara-page .pill{display:inline-flex;padding:5px 9px;border-radius:99px;background:var(--mint);color:var(--green);font-size:.72rem;font-weight:800}.imara-page .pill.warn{background:#fff1df;color:#94551a}.imara-page .pill.error{background:#fae9e4;color:#9e3b2e}.imara-page .quiet{color:var(--muted);font-size:.86rem}.imara-page .alert{padding:12px 14px;border:1px solid #f1d0a6;background:#fff6e8;color:#81521c;border-radius:4px;font-size:.86rem;margin:14px 0}.imara-page .alert.error{border-color:#f1c1b9;background:#fff0ed;color:#913b31}.imara-page .alert.success{border-color:#c9e2cb;background:#eef8ec;color:#286542}.imara-page .empty{padding:35px;text-align:center;color:var(--muted);border:1px dashed #cdd7cb;border-radius:6px}.imara-page .backline{display:flex;align-items:center;gap:10px;color:var(--muted);font-size:.79rem;margin-bottom:23px}.imara-page .backline span{width:24px;height:1px;background:var(--orange)}.imara-page .id-stamp{display:inline-block;background:var(--ink);color:var(--lime);padding:8px 11px;font:700 .72rem ui-monospace,monospace;letter-spacing:.08em}.imara-page .tile-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:13px}.imara-page .tile{padding:19px;min-height:140px;border:1px solid var(--line);border-radius:6px;background:linear-gradient(145deg,#fff,#f8faf4)}.imara-page .tile .number{font:500 2rem Georgia,serif;color:var(--green);display:block;margin:10px 0}.imara-page .rail{border-left:2px solid #dce5d8;padding-left:22px;display:grid;gap:17px}.imara-page .rail-item{position:relative}.imara-page .rail-item:before{content:"";position:absolute;width:9px;height:9px;border-radius:100%;background:var(--orange);left:-28px;top:5px}.imara-page .banner{padding:22px;background:var(--ink);color:#fff;border-radius:6px;position:relative;overflow:hidden}.imara-page .banner:after{content:"";position:absolute;right:-28px;top:-50px;width:170px;height:170px;border:1px solid #ffffff24;border-radius:50%;box-shadow:0 0 0 22px #ffffff0b,0 0 0 46px #ffffff08}.imara-page .banner h2{position:relative;z-index:1}.imara-page .banner p{color:#c4d2c7;max-width:420px;position:relative;z-index:1}.imara-page .mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}.imara-page .notice-icon{width:38px;height:38px;border:1px solid #e6c89c;color:#996327;display:grid;place-items:center;border-radius:50%;font-weight:900;margin-bottom:14px}.imara-page .disconnected{max-width:760px;padding:30px;border:1px solid #ead8bd;background:linear-gradient(135deg,#fffaf1,#fff);border-radius:8px}.imara-page .disconnected h2{margin-bottom:10px}.imara-page .disconnected code{background:#f4efe5;padding:3px 6px;border-radius:3px;color:#795324}.imara-page .form-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:20px}.imara-page .barcode{font:700 1.1rem ui-monospace,monospace;letter-spacing:.15em;padding:13px;background:repeating-linear-gradient(90deg,#18251e 0 2px,#fff 2px 4px,#18251e 4px 5px,#fff 5px 8px);color:transparent;width:220px;height:57px}.imara-page .receipt{max-width:440px;margin:auto;background:#fff;padding:30px;border:1px dashed #bcc7ba;font-family:ui-monospace,monospace}.imara-page .receipt h2{text-align:center}.imara-page .receipt-line{display:flex;justify-content:space-between;border-bottom:1px dashed #dbe1d8;padding:8px 0;font-size:.82rem}.imara-page .settings-option{display:flex;justify-content:space-between;align-items:center;padding:15px 0;border-bottom:1px solid var(--line);gap:18px}.imara-page .toggle{width:42px;height:24px;border-radius:99px;background:#dce4da;padding:3px;flex:none}.imara-page .toggle i{display:block;width:18px;height:18px;border-radius:100%;background:white;box-shadow:0 1px 3px #0002}.imara-page .focus-card{padding:28px;background:#f0f5e9;border-radius:6px;border-left:4px solid var(--orange)}.imara-page .actions{display:flex;gap:10px;flex-wrap:wrap}.imara-page .hero-number{font:500 clamp(3rem,7vw,6rem)/.95 Georgia,serif;letter-spacing:-.07em;color:var(--green)}.imara-page .compact-list{list-style:none;padding:0;margin:0}.imara-page .compact-list li{padding:13px 0;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;gap:16px}.imara-page .tabline{display:flex;gap:22px;overflow:auto;border-bottom:1px solid var(--line);margin:22px 0}.imara-page .tabline b{white-space:nowrap;padding:0 0 12px;border-bottom:2px solid var(--green);font-size:.83rem}.imara-page .split-stat{display:flex;align-items:center;justify-content:space-between;padding:18px 0;border-bottom:1px solid var(--line)}.imara-page .chart-bars{height:170px;display:flex;align-items:end;gap:10px;padding:12px 0}.imara-page .chart-bars i{flex:1;min-width:14px;background:linear-gradient(0deg,#246344,#8fb46b);border-radius:3px 3px 0 0}.imara-page .chart-days{display:flex;justify-content:space-between;color:var(--muted);font-size:.68rem}.imara-page .search-note{padding:12px;background:#f3f6ef;color:var(--muted);font-size:.8rem;border-radius:4px}.imara-page .field-note{font-size:.74rem;color:var(--muted);font-weight:400}.imara-page .status-line{min-height:24px;font-size:.82rem;color:var(--muted)}@media(max-width:760px){.imara-page{padding:20px 15px}.imara-page .mast{align-items:flex-start;flex-direction:column}.imara-page .mast-meta{text-align:left}.imara-page .stat-row{grid-template-columns:1fr}.imara-page .split{grid-template-columns:1fr}.imara-page .tile-grid{grid-template-columns:1fr}.imara-page .form-grid{grid-template-columns:1fr}.imara-page .wide{grid-column:auto}.imara-page .pad{padding:18px}.imara-page .toolbar{align-items:stretch}.imara-page .search{min-width:100%}}
`

async function request(path, options = {}) {
  const token = getSessionToken()
  const data = await apiRequest(`/api${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  })
  return data
}

function useResource(path) {
  const cacheKey = `${getSessionToken() || 'anonymous'}:${path}`
  const [data, setData] = useState(() => resourceCache.get(cacheKey) || [])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(() => !resourceCache.has(cacheKey))
  const [loadedKey, setLoadedKey] = useState(() => resourceCache.has(cacheKey) ? cacheKey : '')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    const key = `${getSessionToken() || 'anonymous'}:${path}`
    request(path).then((result) => {
      if (active) {
        const rows = Array.isArray(result) ? result : result?.items || result?.products || result?.customers || result?.branches || result?.staff || result?.inventory || []
        resourceCache.set(key, rows)
        setData(rows)
        setError('')
      }
    }).catch((failure) => {
      if (active) setError(failure.message || 'Unable to load records.')
    }).finally(() => {
      if (active) {
        setLoading(false)
        setLoadedKey(key)
      }
    })
    return () => { active = false }
  }, [path, revision])
  const cachedData = resourceCache.get(cacheKey)
  return {
    data: cachedData ?? data,
    error,
    loading: resourceCache.has(cacheKey) ? false : loading || loadedKey !== cacheKey,
    refresh: () => {
      if (!resourceCache.has(cacheKey)) setLoading(true)
      setRevision((value) => value + 1)
    },
    setData,
  }
}

function money(value) {
  const amount = Number(String(value ?? 0).replace(/[^0-9.-]/g, ''))
  return new Intl.NumberFormat('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.isFinite(amount) ? amount : 0)
}

function valueOf(object, ...keys) {
  for (const key of keys) if (object?.[key] !== undefined && object?.[key] !== null) return object[key]
  return ''
}

function usePost(path, refresh) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  async function submit(payload) {
    setBusy(true); setMessage(''); setError('')
    try {
      await request(path, { method: 'POST', body: JSON.stringify(payload) })
      setMessage('Saved to POS.IMARA.')
      refresh?.()
      return true
    } catch (failure) {
      setError(failure.message || 'Could not save this record.')
      return false
    } finally { setBusy(false) }
  }
  return { busy, message, error, submit }
}


export { styles, request, useResource, money, valueOf, usePost };
