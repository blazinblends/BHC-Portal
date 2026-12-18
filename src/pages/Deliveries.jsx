import { ask } from '../dialog.jsx'
import Icon from '../Icon.jsx'
import React, { useEffect, useState } from 'react'
import { sb, check, loadOrders, fmt } from '../lib.js'
import OrderCard from './OrderCard.jsx'

export default function Deliveries({ ref_ }) {
  const [orders, setOrders] = useState(null)
  const [err, setErr] = useState('')
  const load = async () => { try { setOrders(await loadOrders({ statuses: ['Shipped', 'Delivered'] })) } catch (e) { setErr(e.message) } }
  useEffect(() => { load() }, [])
  if (err) return <p className="error">{err}</p>
  if (!orders) return <p className="muted">Loading…</p>

  const today = new Date().toLocaleDateString('en-US', { timeZone: 'America/Chicago' })
  const toDeliver = orders.filter((o) => o.status === 'Shipped')
  const doneToday = orders.filter((o) => o.status === 'Delivered' && new Date(o.delivered_at).toLocaleDateString('en-US', { timeZone: 'America/Chicago' }) === today)
  const unit = (pid) => ref_.products.find((p) => p.id === pid)?.unit
  const count = (u) => toDeliver.reduce((s, o) => s + o.order_lines.filter((l) => unit(l.product_id) === u).reduce((a, l) => a + l.final_qty, 0), 0)

  async function deliver(o) {
    const store = ref_.stores.find((s) => s.code === o.store_code)?.name
    const who = await ask.prompt(`Delivered to ${o.store_code} · ${store}\n\nName of the person who received it:`)
    if (!who || !who.trim()) return
    try { check(await sb.rpc('set_order_status', { p_order: o.id, p_status: 'Delivered', p_received_by: who.trim() })); load() }
    catch (e) { ask.alert(e.message) }
  }

  return (
    <section>
      <div className="row"><h2>My Deliveries</h2><button onClick={load}><Icon name="refresh" /> Refresh</button></div>
      <div className="loadbar">
        <div><div className="big">{toDeliver.length}</div><div className="muted small">stops</div></div>
        <div><div className="big">{count('Bag')}</div><div className="muted small">bags</div></div>
        <div><div className="big">{count('Bucket')}</div><div className="muted small">buckets</div></div>
      </div>
      {!toDeliver.length && <p className="muted">Nothing to deliver right now.</p>}
      <div className="cards">
        {toDeliver.map((o) => (
          <OrderCard key={o.id} o={o} ref_={ref_}>
            <a className="btn" href={'#receipt/' + encodeURIComponent(o.id)} target="_blank"><Icon name="printer" /> Receipt</a>
            <button className="primary" onClick={() => deliver(o)}><Icon name="check" /> Mark DELIVERED</button>
          </OrderCard>
        ))}
      </div>
      {doneToday.length > 0 && (
        <>
          <h3>Delivered today</h3>
          <div className="cards">{doneToday.map((o) => <OrderCard key={o.id} o={o} ref_={ref_} />)}</div>
        </>
      )}
    </section>
  )
}
