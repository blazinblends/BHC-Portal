import { ask } from '../dialog.jsx'
import Icon from '../Icon.jsx'
import React, { useEffect, useState } from 'react'
import { sb, check, fmt } from '../lib.js'
import { UNITS, unitLabel } from '../cost.js'

const REASON = { order: 'Order prepared', 'order undo': 'Order moved back', cancel: 'Order cancelled', restore: 'Order restored', edit: 'Order edited', count: 'Manual count', production: 'Batch produced', 'production undo': 'Batch removed' }

export default function Stock({ me, ref_, ro }) {
  const [stock, setStock] = useState(null)
  const [moves, setMoves] = useState([])
  const [vals, setVals] = useState({})
  const [msg, setMsg] = useState(null)
  const load = async () => {
    setStock(check(await sb.from('westlake_stock').select('*')))
    const m = await sb.from('stock_moves').select('*').order('id', { ascending: false }).limit(40)
    if (!m.error) setMoves(m.data)
    setVals({})
  }
  useEffect(() => { load() }, [])
  if (!stock) return <p className="muted">Loading…</p>
  const products = ref_.products.filter((p) => p.active)
  const cur = (pid) => stock.find((x) => x.product_id === pid)
  const entered = products.filter((p) => vals[p.id] !== undefined && vals[p.id] !== '')

  async function save() {
    setMsg(null)
    if (!entered.length) return setMsg({ err: 'Type at least one count.' })
    if (!await ask.confirm(`Save the count for ${entered.length} product(s)? The stock will be set to these numbers.`)) return
    try {
      check(await sb.rpc('save_westlake_count', { p_counts: entered.map((p) => ({ product_id: p.id, on_hand: Number(vals[p.id]) || 0 })) }))
      setMsg({ ok: 'Count saved — stock adjusted.' }); load()
    } catch (e) { setMsg({ err: e.message }) }
  }
  const pname = (id) => ref_.products.find((p) => p.id === id)?.name
  return (
    <section>
      <h2>Production Stock</h2>
      <div className="plstats">
        <div className="plstat main"><span>On hand</span><b>{products.reduce((t, p) => t + (cur(p.id)?.on_hand ?? 0), 0)}</b><small>units in stock</small></div>
        <div className="plstat"><span>Total PAR</span><b>{products.reduce((t, p) => t + (p.westlake_par || 0), 0)}</b><small>units</small></div>
        <div className="plstat"><span>Below PAR</span><b className={products.some((p) => (cur(p.id)?.on_hand ?? 0) < p.westlake_par) ? 'bad' : ''}>{products.filter((p) => (cur(p.id)?.on_hand ?? 0) < p.westlake_par).length}</b><small>of {products.length} products</small></div>
        <div className="plstat"><span>Last count</span><b className="sm">{(() => { const d = stock.map((x) => x.counted_at).filter(Boolean).sort().pop(); return d ? new Date(d).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' }) : '—' })()}</b><small>manual count</small></div>
      </div>
      <details className="plhow noprint"><summary><Icon name="eye" size={14} /> How the stock moves</summary>
      <p className="muted">Finished backup stock at Westlake. It <b>goes down automatically</b> when an order is marked Prepared (and comes back if the order is moved back or cancelled), and <b>goes up automatically</b> when a finished batch is added in the Production List.
        {!ro && <> To correct it, count the shelf, type the real number under <b>Count</b> and save — only the products you type are changed.</>}</p></details>
      <div className="plcard">
      <div className="plcardhead"><div><h3>Stock on hand</h3><span className="muted small">{ro ? 'Finished stock at Westlake vs its PAR' : 'Count the shelf and type the real number to correct it'}</span></div></div>
      <div className="scroll"><table className="grid pltable">
        <thead><tr><th className="left">Product</th><th>PAR</th><th>On hand</th>{!ro && <><th>Count</th><th>Difference</th></>}<th className="left">Status</th><th className="left">Last manual count</th></tr></thead>
        <tbody>
          {products.map((p) => {
            const s = cur(p.id); const oh = s?.on_hand ?? 0
            const v = vals[p.id]; const diff = v === undefined || v === '' ? null : Number(v) - oh
            return (
              <tr key={p.id}>
                <td className="left strong">{p.name}</td>
                <td>{p.westlake_par}</td>
                <td className={'onhand ' + (oh < p.westlake_par ? 'neg' : '')}>{oh}</td>
                {!ro && <>
                  <td><input className="num sm" type="number" min="0" inputMode="numeric" value={v ?? ''} placeholder="–" onChange={(e) => setVals({ ...vals, [p.id]: e.target.value })} /></td>
                  <td>{diff === null || diff === 0 ? <span className="muted">{diff === 0 ? '0' : ''}</span> : <span className={'spill ' + (diff < 0 ? 'bad' : 'ok')}>{diff > 0 ? '+' + diff : diff}</span>}</td>
                </>}
                <td className="left"><span className={'spill ' + (oh > p.westlake_par ? 'ok' : oh < p.westlake_par ? 'bad' : 'even')}>{oh > p.westlake_par ? `Above PAR +${oh - p.westlake_par}` : oh < p.westlake_par ? `Below PAR ${oh - p.westlake_par}` : 'At PAR'}</span></td>
                <td className="left muted small">{s?.counted_at ? fmt(s.counted_at) : '—'}</td>
              </tr>
            )
          })}
        </tbody>
      </table></div>
      {!ro && <div className="plcardfoot"><span className="muted small">{entered.length ? `${entered.length} product(s) counted` : 'Only the products you type are changed'}</span><button className="primary" onClick={save}>Save count</button></div>}
      </div>
      {msg?.ok && <p className="ok">{msg.ok}</p>}
      {msg?.err && <p className="error">{msg.err}</p>}

      <IngredientStock ref_={ref_} ro={ro} isAdmin={!!me?.is_admin && !ro} />

      <div className="plcard">
      <div className="plcardhead"><div><h3>Recent movements</h3><span className="muted small">Last 40 changes to the stock</span></div></div>
      <div className="scroll"><table className="grid pltable">
        <thead><tr><th className="left">When</th><th className="left">Product</th><th>Change</th><th className="left">Reason</th><th className="left">Order</th></tr></thead>
        <tbody>
          {moves.map((m) => (
            <tr key={m.id}>
              <td className="left small">{fmt(m.at)}</td>
              <td className="left">{pname(m.product_id)}</td>
              <td><span className={'spill ' + (m.delta < 0 ? 'bad' : 'ok')}>{m.delta > 0 ? '+' + m.delta : m.delta}</span></td>
              <td className="left">{REASON[m.reason] || m.reason}</td>
              <td className="left small muted">{m.order_id || ''}</td>
            </tr>
          ))}
          {!moves.length && <tr><td colSpan="5" className="muted">No movements yet.</td></tr>}
        </tbody>
      </table></div>
      </div>
    </section>
  )
}

// amount of a recipe line in the ingredient's own unit (volume ↔ weight through the weight of 1 cup)
function inPackUnit(ing, qty, unit) {
  const [pk, pf] = UNITS[ing.pack_unit] || [], [uk, uf] = UNITS[unit] || []
  if (!pk || !uk) return null
  let base = Number(qty) * uf
  if (uk !== pk) {
    if (!ing.cup_weight_oz || uk === 'e' || pk === 'e') return null
    base = uk === 'v' ? (base / 8) * Number(ing.cup_weight_oz) : (base / Number(ing.cup_weight_oz)) * 8
  }
  return base / pf
}
const nice = (n, d = 1) => (n == null || !isFinite(n) ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d }))

/* ── Ingredient stock: counted by hand, against what the recipes need for the PAR × cover ── */
function IngredientStock({ ref_, ro, isAdmin }) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState('')
  const [vals, setVals] = useState({})
  const [cover, setCover] = useState('')
  const [msg, setMsg] = useState(null)
  const load = async () => {
    try { const r = check(await sb.rpc('ingredient_stock_data')); setD(r); setCover(r ? String(Number(r.cover)) : ''); setVals({}) } catch (e) { setErr(e.message) }
  }
  useEffect(() => { load() }, [])
  if (err) return <p className="error">{err}</p>
  if (!d) return null
  const products = ref_.products.filter((p) => p.active)
  const yieldOf = (pid) => Number(d.recipes.find((r) => r.product_id === pid)?.batch_yield) || null
  const k = Number(cover)
  // what 1 × PAR of finished product uses of each ingredient, in its own unit
  const per = {}, problems = new Set()
  for (const p of products) {
    const y = yieldOf(p.id), par = Number(p.westlake_par) || 0
    if (!par) continue
    for (const l of d.lines.filter((x) => x.product_id === p.id)) {
      const ing = d.ings.find((i) => i.id === l.ingredient_id); if (!ing) continue
      const a = inPackUnit(ing, l.qty, l.unit)
      if (a == null || !y) { problems.add(ing.name); continue }
      per[ing.id] = (per[ing.id] || 0) + (a / y) * par
    }
  }
  const stockOf = (id) => d.stock.find((s) => s.ingredient_id === id)
  const rows = d.ings.filter((i) => per[i.id] || stockOf(i.id)).map((i) => {
    const need = (per[i.id] || 0) * (isFinite(k) ? k : 0), packs = need / Number(i.pack_qty)
    const oh = Number(stockOf(i.id)?.on_hand ?? 0)
    return { i, need, packs, oh, short: Math.max(0, Math.ceil((packs - oh) * 10) / 10) }
  })
  const entered = rows.filter((r) => vals[r.i.id] !== undefined && vals[r.i.id] !== '')
  const below = rows.filter((r) => r.oh < r.packs).length
  async function saveCover() {
    const v = Number(cover)
    if (cover === '' || !isFinite(v) || v < 0) return setMsg({ err: 'Type 0 or more.' })
    try { check(await sb.rpc('set_ingredient_cover', { p_cover: v })); setMsg({ ok: 'Saved.' }); load() } catch (e) { setMsg({ err: e.message }) }
  }
  async function saveCount() {
    if (!entered.length) return setMsg({ err: 'Type at least one count.' })
    if (!await ask.confirm(`Save the count for ${entered.length} ingredient(s)?`)) return
    try { check(await sb.rpc('save_ingredient_count', { p_counts: entered.map((r) => ({ ingredient_id: r.i.id, on_hand: Number(vals[r.i.id]) || 0 })) })); setMsg({ ok: 'Ingredient count saved.' }); load() }
    catch (e) { setMsg({ err: e.message }) }
  }
  const savedCover = Number(d.cover)
  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>Ingredient stock</h3><span className="muted small">Ingredients to keep on hand to make the finished-product PAR, from the recipes</span></div></div>
      <div className="detailsbody">
        <div className="coverrow">
          <span className="coverbox">Keep ingredients for
            {isAdmin
              ? <input className="num" type="number" min="0" step="any" value={cover} onChange={(e) => setCover(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && saveCover()} aria-label="Times the PAR" />
              : <b>{nice(savedCover, 2)}</b>}
            <span className="x">× PAR</span>
            {isAdmin && Number(cover) !== savedCover && <button className="small primary" onClick={saveCover}>Save</button>}
          </span>
          <span className={'small covernote ' + (below ? 'down' : 'muted')}>{below ? `${below} ingredient${below > 1 ? 's' : ''} below the recommended stock` : rows.length ? 'Every ingredient is at or above the recommended stock' : ''}</span>
        </div>
        {problems.size > 0 && <p className="notice small">Can’t work out: {[...problems].join(', ')} — the recipe unit can’t be turned into how it’s bought (add the weight of 1 cup in Ingredient Cost) or the recipe has no yield.</p>}
      </div>
      <div className="scroll"><table className="grid pltable">
        <thead><tr><th className="left">Ingredient</th><th className="left hide-sm">Comes as</th><th>Recommended</th><th>On hand</th>{!ro && <th>Count</th>}<th className="left">Status</th><th className="left hide-sm">Last count</th></tr></thead>
        <tbody>{rows.map(({ i, need, packs, oh, short }) => {
          const unit = unitLabel(i.pack_unit), v = vals[i.id]
          return (
            <tr key={i.id}>
              <td className="left strong">{i.name}</td>
              <td className="left muted small hide-sm">{i.pack_desc || `${nice(i.pack_qty)} ${unit}`}</td>
              <td><b>{nice(packs)}</b> <span className="muted small">packs</span><div className="muted small">{nice(need)} {unit}</div></td>
              <td className={oh < packs ? 'neg' : ''}>{nice(oh)} <span className="muted small">packs</span><div className="muted small">{nice(oh * Number(i.pack_qty))} {unit}</div></td>
              {!ro && <td><input className="num sm" type="number" min="0" step="any" inputMode="decimal" value={v ?? ''} placeholder="packs" onChange={(e) => setVals({ ...vals, [i.id]: e.target.value })} /></td>}
              <td className="left"><span className={'spill ' + (oh >= packs ? 'ok' : 'bad')}>{oh >= packs ? 'OK' : `Short ${nice(short)} packs`}</span></td>
              <td className="left muted small hide-sm">{stockOf(i.id)?.counted_at ? fmt(stockOf(i.id).counted_at) : '—'}</td>
            </tr>)
        })}
          {!rows.length && <tr><td colSpan="7" className="muted">No recipes with ingredients yet (Admin → Ingredient Cost).</td></tr>}</tbody>
      </table></div>
      {!ro && <div className="plcardfoot"><span className="muted small">Count in packs as they come (e.g. 2.5 cases). Only the ingredients you type are changed.</span><button className="primary" onClick={saveCount}>Save ingredient count</button></div>}
      {msg && <p className={msg.err ? 'error' : 'ok'} style={{ padding: '0 16px' }}>{msg.err || msg.ok}</p>}
    </div>
  )
}
