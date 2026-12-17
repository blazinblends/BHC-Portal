import React, { useEffect, useState } from 'react'
import { sb, check, fmt, fmtDate } from '../lib.js'

export default function ProductionList() {
  const [rows, setRows] = useState(null)
  const [done, setDone] = useState({})
  const [err, setErr] = useState('')
  useEffect(() => {
    sb.from('production_list').select('*').order('sort').then((r) => { try { setRows(check(r)) } catch (e) { setErr(e.message) } })
  }, [])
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
      <p className="muted">Open orders = orders still <b>Submitted</b>. Produce = PAR − (on hand − open orders), rounded up to an even number of units. Production stock goes down automatically when an order is marked Prepared; last manual count {counted ? fmt(counted) : '—'}.</p>

      <h3>1 · What to produce</h3>
      <table className="grid">
        <thead><tr><th className="left">Product</th><th>Open orders</th><th>PRODUCE</th><th>Extra (even batch)</th><th className="noprint">Done</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const need = Math.max(0, r.par - r.left_after_orders)
            return (
              <tr key={r.product_id} className={done[r.product_id] ? 'done' : ''}>
                <td className="left strong">{r.name} <span className="muted small">({r.unit.toLowerCase()}s)</span></td>
                <td>{r.open_orders}</td>
                <td className="produce">{r.produce || '–'}</td>
                <td className="muted">{r.produce - need || ''}</td>
                <td className="noprint"><input type="checkbox" checked={!!done[r.product_id]} onChange={(e) => setDone({ ...done, [r.product_id]: e.target.checked })} /></td>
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
