import Icon from '../Icon.jsx'
import React, { useEffect, useState } from 'react'
import { sb, check, fmt, total } from '../lib.js'

export default function Receipt({ id, ref_ }) {
  const [o, setO] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    sb.from('orders').select('*, order_lines(*)').eq('id', id).single()
      .then((r) => { try { setO(check(r)) } catch (e) { setErr(e.message) } })
  }, [id])
  if (err) return <p className="error center">{err}</p>
  if (!o) return <p className="muted center">Loading…</p>
  const store = ref_.stores.find((s) => s.code === o.store_code)
  const p = (pid) => ref_.products.find((x) => x.id === pid)
  const lines = o.order_lines.filter((l) => l.final_qty > 0).sort((a, b) => p(a.product_id).sort - p(b.product_id).sort)
  return (
    <div className="receipt">
      <div className="noprint actions"><button className="primary" onClick={() => print()}><Icon name="printer" /> Print</button></div>
      <div className="rhead">
        <img src="/logo.png" alt="BHC" />
        <div>
          <div className="b1">BLAZIN' HOT CHICKEN — DELIVERY RECEIPT</div>
          <div className="muted">Spices &amp; Sauces · Production → Store</div>
        </div>
      </div>
      <p><b>Order:</b> {o.id}<br /><b>Deliver to:</b> {o.store_code} · {store?.name}<br />
        <b>Placed:</b> {fmt(o.placed_at)} by {o.placed_by}<br /><b>Shipped:</b> {fmt(o.shipped_at)}</p>
      <div className="scroll"><table className="grid">
        <thead><tr><th className="left">Product</th><th>Unit</th><th>Qty sent</th><th>Qty received</th></tr></thead>
        <tbody>
          {lines.map((l) => <tr key={l.product_id}><td className="left">{p(l.product_id).name}</td><td>{p(l.product_id).unit}</td><td className="strong">{l.final_qty}</td><td></td></tr>)}
          <tr className="totals"><td className="left">TOTAL</td><td></td><td>{total(o)}</td><td></td></tr>
        </tbody>
      </table></div>
      <div className="sigs">
        <div>Driver (name &amp; signature)</div>
        <div>Received by (name &amp; signature)</div>
        <div>Date / time</div>
      </div>
      <p className="muted small">Notes / missing items:</p>
      <div className="notesbox"></div>
    </div>
  )
}
