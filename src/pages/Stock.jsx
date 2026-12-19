import { ask } from '../dialog.jsx'
import Icon from '../Icon.jsx'
import React, { useEffect, useState } from 'react'
import { sb, check, fmt } from '../lib.js'

const REASON = { order: 'Order prepared', 'order undo': 'Order moved back', cancel: 'Order cancelled', restore: 'Order restored', edit: 'Order edited', count: 'Manual count', production: 'Batch produced', 'production undo': 'Batch removed' }

export default function Stock({ ref_, ro }) {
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
      <div className="plcardhead"><span className="plnum">1</span><div><h3>Stock on hand</h3><span className="muted small">{ro ? 'Finished stock at Westlake vs its PAR' : 'Count the shelf and type the real number to correct it'}</span></div></div>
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
      {!ro && <div className="plcardfoot"><span className="muted small">{entered.length ? `${entered.length} product(s) counted` : 'Only the products you type are changed'}</span><button className="primary" onClick={save}><Icon name="check" /> Save count</button></div>}
      </div>
      {msg?.ok && <p className="ok">{msg.ok}</p>}
      {msg?.err && <p className="error">{msg.err}</p>}

      <div className="plcard">
      <div className="plcardhead"><span className="plnum">2</span><div><h3>Recent movements</h3><span className="muted small">Last 40 changes to the stock</span></div></div>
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
