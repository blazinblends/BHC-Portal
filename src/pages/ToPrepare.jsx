import { ask } from '../dialog.jsx'
import Icon from '../Icon.jsx'
import React, { useEffect, useState } from 'react'
import { sb, check, loadOrders, fmt, total } from '../lib.js'

export default function ToPrepare({ ref_, ro }) {
  const [orders, setOrders] = useState(null)
  const load = async () => setOrders(await loadOrders({ statuses: ['Submitted'] }))
  useEffect(() => { load() }, [])
  if (!orders) return <p className="muted">Loading…</p>

  const products = ref_.products.filter((p) => p.active)
  const q = (o, p) => o.order_lines.find((l) => l.product_id === p.id)?.final_qty || 0
  const colTotal = (p) => orders.reduce((s, o) => s + q(o, p), 0)
  const grand = orders.reduce((s, o) => s + total(o), 0)

  async function prepared(o) {
    try { check(await sb.rpc('set_order_status', { p_order: o.id, p_status: 'Prepared' })); load() } catch (e) { ask.alert(e.message) }
  }
  return (
    <section>
      <div className="row"><h2>To Prepare</h2><div className="big">{grand} units</div></div>
      <p className="muted">Every order still <b>Submitted</b>, oldest first.</p>
      <div className="scroll">
        <table className="grid matrix">
          <thead>
            <tr><th className="left">Order</th>{products.map((p) => <th key={p.id} className="rot">{p.name.replace(' Concentrate', '').replace(' Seasoning', '')}</th>)}<th>Total</th><th></th></tr>
            <tr className="totals"><td className="left strong">TOTAL</td>{products.map((p) => <td key={p.id} className="strong">{colTotal(p) || ''}</td>)}<td className="strong">{grand}</td><td></td></tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td className="left"><div className="strong">{o.store_code} · {ref_.stores.find((s) => s.code === o.store_code)?.name}</div><div className="muted small">{fmt(o.placed_at)}</div></td>
                {products.map((p) => <td key={p.id}>{q(o, p) || ''}</td>)}
                <td className="strong">{total(o)}</td>
                <td>{!ro && <button className="primary small" onClick={() => prepared(o)}><Icon name="check" /> Prepared</button>}</td>
              </tr>
            ))}
            {!orders.length && <tr><td colSpan={products.length + 3} className="muted">Nothing to prepare.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  )
}
