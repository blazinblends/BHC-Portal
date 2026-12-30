import React, { useEffect, useRef, useState } from 'react'
import Icon from '../Icon.jsx'
import { sb } from '../lib.js'
import { ask } from '../dialog.jsx'

// Scan an invoice or receipt with the phone camera: the photos are read like the e-mailed invoices and go to
// Finances > Invoices for approval. Who may scan is set in Finances > Settings > Scan Invoices.
const money = (v) => (v == null ? '—' : Number(v).toLocaleString('en-US', { style: 'currency', currency: 'USD' }))
const STATUS = { review: ['Waiting for approval', 'warn'], approved: ['Approved', 'ok'], discarded: ['Discarded', 'bad'], ignored: ['Discarded', 'bad'] }

// phone photo (3–8 MB) → JPEG of at most 2200 px on the long side, sharp enough to read small print
function shrink(file) {
  if (!file.type.startsWith('image/')) return Promise.resolve(file)
  return new Promise((resolve) => {
    const img = new Image(), src = URL.createObjectURL(file)
    img.onload = () => {
      const k = Math.min(1, 2200 / Math.max(img.naturalWidth, img.naturalHeight))
      const c = document.createElement('canvas')
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k)
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
      URL.revokeObjectURL(src)
      c.toBlob((b) => resolve(b || file), 'image/jpeg', 0.85)
    }
    img.onerror = () => { URL.revokeObjectURL(src); resolve(file) }
    img.src = src
  })
}

export default function ScanInvoice({ me, ref_ }) {
  const [pages, setPages] = useState([])      // [{ file, url }]
  const [store, setStore] = useState(me.store_code || '')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const [done, setDone] = useState(null)
  const [mine, setMine] = useState(null)
  const cam = useRef(null), pick = useRef(null)
  const stores = (ref_?.stores || []).filter((s) => s.active)
  const loadMine = () => sb.from('fin_invoices').select('id,status,total,vendor_guess,invoice_no,created_at,store_code,kind').eq('scanned_by', me.email).order('created_at', { ascending: false }).limit(10)
    .then(({ data }) => setMine(data || []))
  useEffect(() => { loadMine() }, [])
  useEffect(() => () => pages.forEach((p) => p.url && URL.revokeObjectURL(p.url)), [])

  const add = (list) => {
    const fs = [...(list || [])].filter((f) => f.type.startsWith('image/') || f.type === 'application/pdf')
    if (!fs.length) return
    setDone(null)
    setPages((ps) => [...ps, ...fs.map((file) => ({ file, url: file.type.startsWith('image/') ? URL.createObjectURL(file) : null }))].slice(0, 10))
  }
  async function send() {
    if (!pages.length) return
    setBusy('Uploading…')
    try {
      const id = crypto.randomUUID()
      const paths = []
      for (let i = 0; i < pages.length; i++) {
        const f = pages[i].file
        const isPdf = f.type === 'application/pdf'
        const body = await shrink(f)
        const path = `scan/${id}/page-${i + 1}.${isPdf ? 'pdf' : 'jpg'}`
        const { error } = await sb.storage.from('invoices').upload(path, body, { contentType: isPdf ? 'application/pdf' : 'image/jpeg' })
        if (error) throw error
        paths.push(path)
      }
      setBusy('Reading the invoice…')
      const { data, error } = await sb.functions.invoke('invoice-inbox', { body: { action: 'scan', id, paths, store_code: store, note } })
      let msg = data?.error || error?.message
      if (error) { try { msg = (await error.context.json()).error || msg } catch { /* */ } }
      if (msg && !data?.invoices) throw new Error(msg)
      pages.forEach((p) => p.url && URL.revokeObjectURL(p.url))
      // back to the home page, with a short confirmation there
      const d = (data.invoices || [])[0]
      try { sessionStorage.setItem('scanSent', `Invoice sent for approval${d ? ` · ${d.vendor || d.vendor_guess || 'vendor not read'}${d.total != null ? ' · ' + money(d.total) : ''}` : ''}`) } catch { /* */ }
      setPages([]); setNote('')
      location.hash = '#home'
    } catch (e) { ask.alert(e.message || String(e)) } finally { setBusy('') }
  }

  return (
    <main className="scanpage">
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { add(e.target.files); e.target.value = '' }} />
      <input ref={pick} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = '' }} />
      {!pages.length && <button className="primary scanbig" onClick={() => cam.current?.click()} disabled={!!busy}><Icon name="camera" size={30} /> Take photo</button>}
      <div className="plcard">
        <div className="plcardhead"><div><h3>Scan an Invoice</h3><span className="small">Take a photo of the invoice or receipt. It is read by itself and sent to Finances for approval.</span></div>
          <button className="iconbtn scanclose" aria-label="Close, back to home" disabled={!!busy} onClick={() => { pages.forEach((p) => p.url && URL.revokeObjectURL(p.url)); setPages([]); location.hash = '#home' }}><Icon name="x" size={22} /></button></div>
        <div className="detailsbody">
          {!pages.length ? <p className="muted">No photo yet. Tap “Take photo” above.</p> : (
            <div className="scanpages">
              {pages.map((p, i) => (
                <div key={i} className="scanthumb">
                  {p.url ? <img src={p.url} alt={`Page ${i + 1}`} /> : <span className="scanpdf">PDF<br /><small>{p.file.name}</small></span>}
                  <button className="iconbtn" aria-label={`Remove page ${i + 1}`} onClick={() => setPages(pages.filter((_, j) => j !== i))} disabled={!!busy}><Icon name="x" size={16} /></button>
                  <span className="scannum">{i + 1}</span>
                </div>))}
              {pages.length < 10 && <button className="small scanadd" onClick={() => cam.current?.click()} disabled={!!busy}><Icon name="camera" size={18} /> Add page</button>}
            </div>
          )}
          <p className="small muted">One invoice per scan. If it has several pages, add a photo of each page. <button className="link small" onClick={() => pick.current?.click()} disabled={!!busy}>Choose a photo or PDF instead</button></p>
          <div className="finform scanform">
            <label>Store<select value={store} onChange={(e) => setStore(e.target.value)}>
              <option value="">Read it from the invoice</option>
              {stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
              <option value="__shared">Whole company (shared)</option><option value="__corp">Corporate</option></select></label>
            <label>Note (optional)<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. cleaning supplies for the lobby" /></label>
          </div>
          <div className="scanactions"><button className="small" onClick={send} disabled={!pages.length || !!busy}>{busy || 'Send for approval'}</button></div>
          {done && <div className="notice scandone">
            {done.map((d) => <p key={d.id}><b>Sent.</b> {d.vendor || d.vendor_guess || 'Vendor not read'}{d.invoice_no ? ` · #${d.invoice_no}` : ''} · {money(d.total)}{d.status === 'approved' ? ' · it was already recorded' : ' · waiting for approval'}</p>)}
          </div>}
        </div>
      </div>
      {mine?.length > 0 && <div className="plcard">
        <div className="plcardhead"><div><h3>My Recent Scans</h3></div></div>
        <div className="finxlist scanmine">{mine.map((r) => { const [t, c] = STATUS[r.status] || ['—', 'warn']; return (
          <div key={r.id} className="finxrow scanrow">
            <span className="finxdate">{new Date(r.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
            <span className="finxven"><b>{r.vendor_guess || '—'}</b>{r.invoice_no && <small> · #{r.invoice_no}</small>}</span>
            <span className="finxamt">{money(r.total)}</span>
            <span><span className={'spill ' + c}>{t}</span></span>
          </div>) })}</div>
      </div>}
    </main>
  )
}
