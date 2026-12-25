import { ask } from '../dialog.jsx'
import React, { useMemo, useState } from 'react'
import { sb, check } from '../lib.js'

export default function NewOrder({ me, ref_ }) {
  const products = ref_.products.filter((p) => p.active)
  const par = (pid) => ref_.pars.find((x) => x.store_code === me.store_code && x.product_id === pid)?.par ?? 0
  const [onHand, setOnHand] = useState({})
  const [qty, setQty] = useState({})
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null)

  const suggested = (p) => {
    const oh = onHand[p.id]
    if (oh === undefined || oh === '') return null
    return Math.max(0, Math.ceil(par(p.id) - Number(oh)))
  }
  const finalQty = (p) => (qty[p.id] !== undefined && qty[p.id] !== '' ? Number(qty[p.id]) : suggested(p) ?? 0)
  const totalUnits = useMemo(() => products.reduce((s, p) => s + (finalQty(p) || 0), 0), [onHand, qty])
  const missing = products.filter((p) => onHand[p.id] === undefined || onHand[p.id] === '').length

  async function submit() {
    setMsg(null)
    if (missing) return setMsg({ err: `Count every product first (${missing} missing).` })
    if (!name.trim()) return setMsg({ err: 'Type your name.' })
    if (!totalUnits) return setMsg({ err: 'Nothing to order.' })
    if (!await ask.confirm(`Submit order for ${totalUnits} units?`)) return
    setBusy(true)
    try {
      const lines = products.map((p) => ({ product_id: p.id, on_hand: Number(onHand[p.id]), qty: finalQty(p) }))
      const id = check(await sb.rpc('place_order', { p_store: me.store_code, p_placed_by: name.trim(), p_lines: lines }))
      setMsg({ ok: `Order ${id} submitted` })
      setOnHand({}); setQty({})
    } catch (e) { setMsg({ err: e.message }) } finally { setBusy(false) }
  }

  const group = (cat) => products.filter((p) => p.category === cat)
  return (
    <section>
      <h2>New Order</h2>
      <p className="muted">Count what you have on hand. The order is suggested to bring you back to PAR — you can change it.</p>
      {['Seasoning', 'Sauce'].map((cat) => (
        <div className="plcard" key={cat}>
        <div className="plcardhead"><div><h3>{cat === 'Seasoning' ? 'Seasonings' : 'Sauce concentrates'}</h3><span className="small">{cat === 'Seasoning' ? 'In bags' : 'In buckets'}</span></div></div>
        <div className="scroll"><table className="grid pltable orderform invgrid">
          <thead>
            <tr><th className="left">Item</th><th>PAR</th><th>On hand</th><th>To order</th><th>Actual order</th></tr>
          </thead>
          <tbody>
            {group(cat).map((p) => (
              <tr key={p.id}>
                <td className="left strong">{p.name}</td>
                <td>{par(p.id)}</td>
                <td><input className="num sm" type="number" min="0" step="0.5" inputMode="decimal" value={onHand[p.id] ?? ''} onChange={(e) => setOnHand({ ...onHand, [p.id]: e.target.value })} /></td>
                <td className={'invto' + ((suggested(p) || 0) > 0 ? ' pos' : '')}>{suggested(p) ?? '—'}</td>
                <td><input className="num sm order" type="number" min="0" step="1" inputMode="numeric" placeholder={suggested(p) ?? ''} value={qty[p.id] ?? ''} onChange={(e) => setQty({ ...qty, [p.id]: e.target.value })} /></td>
              </tr>
            ))}
          </tbody>
        </table></div>
        </div>
      ))}
      <div className="submitbar">
        <label>Your name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Manager name" /></label>
        <div className="big">{totalUnits} units</div>
        <button className="primary" disabled={busy} onClick={submit}>Submit order</button>
      </div>
      {msg?.err && <p className="error">{msg.err}</p>}
      {msg?.ok && <p className="ok">{msg.ok}</p>}
    </section>
  )
}
