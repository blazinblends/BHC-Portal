import React, { useEffect, useState } from 'react'
import { sb, check, fmt, fmtDate } from '../lib.js'

export default function ProductionList({ me, ro }) {
  const [rows, setRows] = useState(null)
  const [made, setMade] = useState({})       // qty typed per product
  const [batches, setBatches] = useState([]) // today's batches
  const [err, setErr] = useState('')
  const [ready, setReady] = useState(false)   // batches table exists
  const canMake = ready && !ro && (me?.is_production || me?.is_admin)
  const load = async () => {
    try {
      setRows(check(await sb.from('production_list').select('*').order('sort')))
      const start = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }) + 'T00:00:00-06:00').toISOString()
      const b = await sb.from('production_batches').select('*').gte('at', start).order('at')
      if (!b.error) { setBatches(b.data); setReady(true) }
    } catch (e) { setErr(e.message) }
  }
  useEffect(() => { load() }, [])
  async function addBatch(r) {
    const q = Number(made[r.product_id] ?? r.produce)
    if (!q || q <= 0) return alert('Type how many ' + r.unit.toLowerCase() + 's were produced.')
    if (!confirm(`Add ${q} ${r.unit.toLowerCase()}${q === 1 ? '' : 's'} of ${r.name} to Production Stock?`)) return
    try { check(await sb.rpc('record_production', { p_product: r.product_id, p_qty: q })); setMade({ ...made, [r.product_id]: undefined }); load() }
    catch (e) { alert(e.message) }
  }
  async function undoBatch(b) {
    if (!confirm('Remove this batch and take it back out of stock?')) return
    try { check(await sb.rpc('delete_production', { p_batch: b.id })); load() } catch (e) { alert(e.message) }
  }
  if (err) return <p className="error">{err}</p>
  if (!rows) return <p className="muted">Loading…</p>

  const counted = rows.map((r) => r.counted_at).filter(Boolean).sort().pop()
  const sum = (k) => rows.reduce((s, r) => s + (r[k] || 0), 0)
  const status = (r) => {
    const d = r.on_hand - r.par
    let s = d > 0 ? `Above PAR (+${d})` : d < 0 ? `Below PAR (${d})` : 'At PAR'
    if (r.left_after_orders < 0) s += ' · Short for orders'
    return s
  }
  return (
    <section>
      <div className="row">
        <h2>Production List</h2>
        <button onClick={() => print()}>🖨 Print</button>
      </div>
      <p className="muted">Open orders = orders still <b>Submitted</b>. Produce = PAR − (on hand − open orders), rounded up to an even number of units. Production stock goes down automatically when an order is marked Prepared, and goes up when a finished batch is added below; last manual count {counted ? fmt(counted) : '—'}.</p>

      <h3>1 · What to produce</h3>
      <table className="grid">
        <thead><tr><th className="left">Product</th><th>Open orders</th><th>PRODUCE</th><th>Extra (even batch)</th><th className="noprint">{canMake ? 'Produced → add to stock' : 'Produced today'}</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const need = Math.max(0, r.par - r.left_after_orders)
            return (
              <tr key={r.product_id}>
                <td className="left strong">{r.name} <span className="muted small">({r.unit.toLowerCase()}s)</span></td>
                <td>{r.open_orders}</td>
                <td className="produce">{r.produce || '–'}</td>
                <td className="muted">{r.produce - need || ''}</td>
                <td className="noprint left">
                  {canMake && <span className="addbatch">
                    <input className="num sm" type="number" min="1" placeholder={r.produce || ''} value={made[r.product_id] ?? ''} onChange={(e) => setMade({ ...made, [r.product_id]: e.target.value })} />
                    <button className="small primary" onClick={() => addBatch(r)}>＋ Add</button>
                  </span>}
                  {batches.filter((b) => b.product_id === r.product_id).map((b) => (
                    <span key={b.id} className="batch">✔ {b.qty} at {new Date(b.at).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' })}
                      {me?.is_admin && !ro && <button className="link small" onClick={() => undoBatch(b)}> undo</button>}</span>))}
                </td>
              </tr>
            )
          })}
          <tr className="totals"><td className="left">TOTAL</td><td>{sum('open_orders')}</td><td className="produce">{sum('produce')}</td><td></td><td className="noprint"></td></tr>
        </tbody>
      </table>

      <h3>2 · Production stock vs PAR</h3>
      <table className="grid">
        <thead><tr><th className="left">Product</th><th>PAR</th><th>On hand</th><th>Open orders</th><th>Left after orders</th><th>Produce</th><th>After production</th><th className="left">Status now</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.product_id}>
              <td className="left strong">{r.name}</td>
              <td>{r.par}</td><td>{r.on_hand}</td><td>{r.open_orders}</td>
              <td className={r.left_after_orders < 0 ? 'error' : ''}>{r.left_after_orders}</td>
              <td>{r.produce}</td><td>{r.left_after_orders + r.produce}</td>
              <td className={'left ' + (r.on_hand < r.par ? 'below' : r.on_hand > r.par ? 'above' : '')}>{status(r)}</td>
            </tr>
          ))}
          <tr className="totals"><td className="left">TOTAL</td><td>{sum('par')}</td><td>{sum('on_hand')}</td><td>{sum('open_orders')}</td><td>{sum('left_after_orders')}</td><td>{sum('produce')}</td><td>{sum('left_after_orders') + sum('produce')}</td><td></td></tr>
        </tbody>
      </table>
      <p className="muted small">Printed {fmtDate(new Date())}</p>
    </section>
  )
}
