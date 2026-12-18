import { ask } from '../dialog.jsx'
import Icon from '../Icon.jsx'
import React, { useEffect, useState } from 'react'
import { sb, check, fmt, fmtDate } from '../lib.js'

export default function ProductionList({ me, ro }) {
  const [rows, setRows] = useState(null)
  const [edit, setEdit] = useState({})       // admin: number being typed per product
  const [plan, setPlan] = useState({})       // admin-approved numbers, by product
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
      const pl = await sb.from('production_plan').select('*')
      if (!pl.error) setPlan(Object.fromEntries(pl.data.map((x) => [x.product_id, x.qty])))
    } catch (e) { setErr(e.message) }
  }
  useEffect(() => { load() }, [])
  const finalQty = (r) => plan[r.product_id] ?? (r.produce || 0)   // approved number
  const isAdmin = !!me?.is_admin && !ro
  async function savePlan(r) {
    const v = edit[r.product_id]
    if (v === undefined) return
    const q = v === '' ? null : Number(v)
    if (q !== null && (!Number.isFinite(q) || q < 0)) return ask.alert('Type 0 or more.')
    try { check(await sb.rpc('set_production_plan', { p_product: r.product_id, p_qty: q })); setEdit({ ...edit, [r.product_id]: undefined }); load() }
    catch (e) { ask.alert(e.message) }
  }
  async function addBatch(r) {
    const q = finalQty(r)
    if (!q || q <= 0) return ask.alert('Nothing to produce for ' + r.name + '.')
    if (!await ask.confirm(`Done: add ${q} ${r.unit.toLowerCase()}${q === 1 ? '' : 's'} of ${r.name} to Production Stock?`)) return
    try { check(await sb.rpc('record_production', { p_product: r.product_id, p_qty: isAdmin ? q : null })); load() }
    catch (e) { ask.alert(e.message) }
  }
  async function allDone() {
    const todo = rows.filter((r) => finalQty(r) > 0 && !batches.some((b) => b.product_id === r.product_id))
    if (!todo.length) return ask.alert('Nothing left to mark: every product is already done today or has 0 to produce.')
    const units = todo.reduce((s, r) => s + finalQty(r), 0)
    if (!await ask.confirm(`Mark the list as produced? This adds ${units} units (${todo.length} product(s)) to Production Stock. Each product uses its approved number.`)) return
    try { for (const r of todo) check(await sb.rpc('record_production', { p_product: r.product_id, p_qty: isAdmin ? finalQty(r) : null })); load() }
    catch (e) { ask.alert(e.message); load() }
  }
  async function undoBatch(b) {
    if (!await ask.confirm('Remove this batch and take it back out of stock?')) return
    try { check(await sb.rpc('delete_production', { p_batch: b.id })); load() } catch (e) { ask.alert(e.message) }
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
        <button onClick={() => print()}><Icon name="printer" /> Print</button>
      </div>
      <p className="muted">Open orders = orders still <b>Submitted</b>. Produce = PAR − (on hand − open orders), rounded up to an even number of units. Production stock goes down automatically when an order is marked Prepared, and goes up when a product is marked Done below (it adds the approved number: the suggested one, unless the admin changed it). Only the admin can change a number or undo a Done; last manual count {counted ? fmt(counted) : '—'}.</p>

      <div className="row">
        <h3>1 · What to produce</h3>
      </div>
      <div className="scroll"><table className="grid">
        <thead><tr><th className="left">Product</th><th className="hide-sm">Open orders</th><th>Suggested</th><th>PRODUCE<br /><span className="small muted">(approved)</span></th><th className="hide-sm">Extra (even batch)</th><th className="noprint">{canMake ? 'Done → adds to stock' : 'Produced today'}</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const need = Math.max(0, r.par - r.left_after_orders)
            return (
              <tr key={r.product_id}>
                <td className="left strong">{r.name} <span className="muted small">({r.unit.toLowerCase()}s)</span></td>
                <td className="hide-sm">{r.open_orders}</td>
                <td className="muted">{r.produce || '–'}</td>
                <td className="produce">
                  {isAdmin && ready
                    ? <span className="addbatch"><input className="num sm" type="number" min="0" step="1" inputMode="numeric" value={edit[r.product_id] ?? (plan[r.product_id] ?? '')} placeholder={r.produce || '0'} onChange={(e) => setEdit({ ...edit, [r.product_id]: e.target.value })} />
                        {edit[r.product_id] !== undefined && <button className="small" onClick={() => savePlan(r)}>Save</button>}</span>
                    : (finalQty(r) || '–')}
                  {plan[r.product_id] !== undefined && <div className="small muted">changed by admin</div>}
                </td>
                <td className="muted hide-sm">{r.produce - need || ''}</td>
                <td className="noprint left">
                  {canMake && !batches.some((b) => b.product_id === r.product_id) && finalQty(r) > 0 &&
                    <button className="small primary" onClick={() => addBatch(r)}><Icon name="check" /> Done</button>}
                  {batches.filter((b) => b.product_id === r.product_id).map((b) => (
                    <span key={b.id} className="batch"><Icon name="done" size={14} /> {b.qty} at {new Date(b.at).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' })}
                      {me?.is_admin && !ro && <button className="link small" onClick={() => undoBatch(b)}> undo</button>}</span>))}
                </td>
              </tr>
            )
          })}
          <tr className="totals"><td className="left">TOTAL</td><td className="hide-sm">{sum('open_orders')}</td><td>{sum('produce')}</td><td className="produce">{rows.reduce((s, r) => s + finalQty(r), 0)}</td><td className="hide-sm"></td><td className="noprint"></td></tr>
        </tbody>
      </table></div>

      {canMake && <div className="submitbar noprint">
        <div className="big">{rows.filter((r) => !batches.some((b) => b.product_id === r.product_id)).reduce((s, r) => s + finalQty(r), 0)} units to add</div>
        <button className="primary" onClick={allDone}><Icon name="check" /> Mark list as produced</button>
      </div>}

      <h3>2 · Production stock vs PAR</h3>
      <div className="scroll"><table className="grid">
        <thead><tr><th className="left">Product</th><th>PAR</th><th>On hand</th><th>Open orders</th><th>Left after orders</th><th>Produce</th><th>After production</th><th className="left">Status now</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.product_id}>
              <td className="left strong">{r.name}</td>
              <td>{r.par}</td><td>{r.on_hand}</td><td>{r.open_orders}</td>
              <td className={r.left_after_orders < 0 ? 'error' : ''}>{r.left_after_orders}</td>
              <td>{finalQty(r)}</td><td>{r.left_after_orders + finalQty(r)}</td>
              <td className={'left ' + (r.on_hand < r.par ? 'below' : r.on_hand > r.par ? 'above' : '')}>{status(r)}</td>
            </tr>
          ))}
          <tr className="totals"><td className="left">TOTAL</td><td>{sum('par')}</td><td>{sum('on_hand')}</td><td>{sum('open_orders')}</td><td>{sum('left_after_orders')}</td><td>{rows.reduce((s, r) => s + finalQty(r), 0)}</td><td>{sum('left_after_orders') + rows.reduce((s, r) => s + finalQty(r), 0)}</td><td></td></tr>
        </tbody>
      </table></div>
      <p className="muted small">Printed {fmtDate(new Date())}</p>
    </section>
  )
}
