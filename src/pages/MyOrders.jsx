import { ask } from '../dialog.jsx'
import Icon from '../Icon.jsx'
import React, { useEffect, useState } from 'react'
import { sb, check, loadOrders, orderMatches } from '../lib.js'
import { SearchBox } from './IngredientCost.jsx'
import OrderCard from './OrderCard.jsx'

export default function MyOrders({ me, ref_ }) {
  const [orders, setOrders] = useState(null)
  const [showOld, setShowOld] = useState(false)
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')

  const load = async () => {
    try { setOrders((await loadOrders({ store: me.store_code })).reverse()) } catch (e) { setErr(e.message) }
  }
  useEffect(() => { load() }, [])

  async function receive(o) {
    const who = await ask.prompt('Received by (your name):', me.name || '')
    if (who === null) return
    try { check(await sb.rpc('set_order_status', { p_order: o.id, p_status: 'Received', p_received_by: who })); load() }
    catch (e) { ask.alert(e.message) }
  }

  if (!orders) return <p className="muted">Loading…</p>
  const list = orders.filter((o) => (q || showOld || !['Closed', 'Cancelled'].includes(o.status)) && orderMatches(o, q, ref_))
  return (
    <section>
      <div className="row">
        <h2>My Orders</h2>
        <label className="check"><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} /> Show closed &amp; cancelled</label>
      </div>
      <div className="row listtools"><SearchBox value={q} onChange={setQ} placeholder="Search my orders: number, item, date…" /></div>
      {err && <p className="error">{err}</p>}
      {!list.length && <p className="muted">{q ? 'No order matches your search.' : 'No open orders.'}</p>}
      <div className="cards">
        {list.map((o) => (
          <OrderCard key={o.id} o={o} ref_={ref_} showStore={false}>
            {o.status === 'Shipped' && <span className="muted small"><Icon name="truck" /> On its way — the driver will mark it Delivered.</span>}
            {o.status === 'Delivered' && <button className="primary" onClick={() => receive(o)}><Icon name="check" /> Mark RECEIVED</button>}
            {o.status === 'Cancelled' && <span className="error small">Cancelled by management</span>}
          </OrderCard>
        ))}
      </div>
    </section>
  )
}
