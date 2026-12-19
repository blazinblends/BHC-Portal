import { ask } from '../dialog.jsx'
import Icon from '../Icon.jsx'
import React, { useEffect, useState } from 'react'
import { sb, check, loadOrders, OPEN, orderMatches, fmt, total } from '../lib.js'
import { SearchBox } from './IngredientCost.jsx'
import OrderCard from './OrderCard.jsx'

// who can do what is enforced in the database; the buttons just mirror it
const NEXT = { Submitted: ['Prepared', 'prod'], Prepared: ['Shipped', 'prod'], Shipped: ['Delivered', 'admin'], Received: ['Closed', 'admin'] }
const BACK = { Prepared: ['Submitted', 'prod'], Shipped: ['Prepared', 'prod'], Delivered: ['Shipped', 'admin'], Closed: ['Received', 'admin'] }

export default function Board({ me, ref_, ro }) {
  const [orders, setOrders] = useState(null)
  const [show, setShow] = useState('open') // open | closed | cancelled | all
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState(null)
  const [err, setErr] = useState('')

  const load = async () => {
    try {
      const st = show === 'open' ? OPEN : show === 'closed' ? ['Closed'] : show === 'all' ? null : ['Cancelled']
      const list = await loadOrders(st ? { statuses: st } : {})
      setOrders(show === 'open' ? list : list.reverse())
    } catch (e) { setErr(e.message) }
  }
  useEffect(() => { load() }, [show])

  const run = async (fn, args) => {
    try { check(await sb.rpc(fn, args)); await load() } catch (e) { ask.alert(e.message) }
  }
  const setStatus = async (o, s) => {
    if (s === 'Delivered') {
      const who = await ask.prompt(`Mark ${o.id} as Delivered.\nName of the person who received it at the store:`)
      if (!who) return
      return run('set_order_status', { p_order: o.id, p_status: s, p_received_by: who })
    }
    run('set_order_status', { p_order: o.id, p_status: s })
  }
  const can = (lvl) => !ro && (lvl === 'admin' ? me.is_admin : (me.is_admin || me.is_production))
  const cancel = async (o) => {
    const r = await ask.prompt(`Cancel ${o.id}?\nCancel reason:`)
    if (r) run('cancel_order', { p_order: o.id, p_reason: r })
  }

  if (!orders) return <p className="muted">Loading…</p>
  const shown = orders.filter((o) => orderMatches(o, q, ref_))
  const stores = ref_.stores.filter((s) => shown.some((o) => o.store_code === s.code))
  return (
    <section>
      <div className="row">
        <h2>Order Board</h2>
        <div className="seg">
          {[['open', 'Open'], ['closed', 'Closed'], ['cancelled', 'Cancelled'], ['all', 'All']].map(([k, l]) => (
            <button key={k} className={show === k ? 'on' : ''} onClick={() => setShow(k)}>{l}</button>
          ))}
          <button onClick={load}><Icon name="refresh" /> Refresh</button>
        </div>
      </div>
      <div className="row listtools">
        <SearchBox value={q} onChange={setQ} placeholder="Search orders: number, store, item, name…" />
        {q && <span className="muted small">{shown.length} of {orders.length} {show === 'all' ? '' : show + ' '}orders{show !== 'all' && <> · <button className="link small" onClick={() => setShow('all')}>search all orders</button></>}</span>}
      </div>
      {err && <p className="error">{err}</p>}
      {show === 'open' && orders.some((o) => o.status === 'Delivered') && (
        <p className="notice"><Icon name="truck" /> {orders.filter((o) => o.status === 'Delivered').length} delivered order(s) waiting for the store to confirm:{' '}
          {[...new Set(orders.filter((o) => o.status === 'Delivered').map((o) => o.store_code))].join(', ')}</p>)}
      {shown.length > 0 && <Summary orders={shown} ref_={ref_} label={{ open: 'open', closed: 'closed', cancelled: 'cancelled', all: '' }[show]} />}
      {!shown.length && <p className="muted">{q ? 'No order matches your search.' : 'No orders here.'}</p>}
      {stores.map((s) => (
        <div key={s.code} className="storegroup">
          <h3>{s.code} · {s.name}</h3>
          <div className="cards">
            {shown.filter((o) => o.store_code === s.code).map((o) => (
              <OrderCard key={o.id} o={o} ref_={ref_} showStore={false}>
                {BACK[o.status] && can(BACK[o.status][1]) && <button onClick={() => setStatus(o, BACK[o.status][0])}><Icon name="left" /> {BACK[o.status][0]}</button>}
                {NEXT[o.status] && can(NEXT[o.status][1]) && <button className="primary" onClick={() => setStatus(o, NEXT[o.status][0])}>Mark {NEXT[o.status][0]} <Icon name="right" /></button>}
                {o.status === 'Shipped' && <span className="muted small">With the driver</span>}
                {o.status === 'Delivered' && <span className="muted small">Waiting for the store to confirm</span>}
                {['Shipped', 'Delivered', 'Received', 'Closed'].includes(o.status) && <a className="btn" href={'#receipt/' + encodeURIComponent(o.id)} target="_blank"><Icon name="printer" /> Receipt</a>}
                {!ro && me.is_admin && ['Submitted', 'Prepared', 'Shipped', 'Delivered'].includes(o.status) && (
                  <>
                    <button onClick={async () => { if (await ask.confirm(`Close ${o.id} now, without the store confirming it?`)) setStatus(o, 'Closed') }}>Close</button>
                    {['Submitted', 'Prepared'].includes(o.status) && <button onClick={() => setEditing(o)}><Icon name="edit" /> Edit</button>}
                    {o.status !== 'Delivered' && <button className="danger" onClick={() => cancel(o)}><Icon name="x" /> Cancel</button>}
                  </>
                )}
                {!ro && me.is_admin && o.status === 'Cancelled' && <button onClick={() => run('restore_order', { p_order: o.id })}><Icon name="undo" /> Restore</button>}
              </OrderCard>
            ))}
          </div>
        </div>
      ))}
      {editing && <EditDialog o={editing} ref_={ref_} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
    </section>
  )
}

function EditDialog({ o, ref_, onClose, onSaved }) {
  const [vals, setVals] = useState(() => Object.fromEntries(ref_.products.map((p) => [p.id, o.order_lines.find((l) => l.product_id === p.id)?.final_qty ?? 0])))
  const [reason, setReason] = useState('')
  async function save() {
    try {
      check(await sb.rpc('edit_order', { p_order: o.id, p_reason: reason, p_lines: Object.entries(vals).map(([k, v]) => ({ product_id: Number(k), qty: Number(v) || 0 })) }))
      onSaved()
    } catch (e) { ask.alert(e.message) }
  }
  return (
    <div className="modal" onClick={onClose}>
      <div className="card" onClick={(e) => e.stopPropagation()}>
        <h3>Edit {o.id}</h3>
        <div className="scroll"><table className="grid">
          <tbody>
            {ref_.products.filter((p) => p.active).map((p) => (
              <tr key={p.id}><td className="left">{p.name}</td>
                <td><input className="num" type="number" min="0" value={vals[p.id]} onChange={(e) => setVals({ ...vals, [p.id]: e.target.value })} /></td></tr>
            ))}
          </tbody>
        </table></div>
        <label>Edit reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        <div className="actions"><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}><Icon name="check" /> Save</button></div>
      </div>
    </div>
  )
}

// preparation summary of the orders on screen (follows the Open / Closed / Cancelled / All filter and the search)
function Summary({ orders, ref_, label }) {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('boardSummary') === '1' } catch { return false } })
  const toggle = () => { setOpen(!open); try { localStorage.setItem('boardSummary', open ? '0' : '1') } catch {} }
  const products = ref_.products.filter((p) => p.active)
  const q = (o, p) => o.order_lines.find((l) => l.product_id === p.id)?.final_qty || 0
  const colTotal = (p) => orders.reduce((s, o) => s + q(o, p), 0)
  const grand = orders.reduce((s, o) => s + total(o), 0)
  const short = (n) => n.replace(' Concentrate', '').replace(' Seasoning', '')
  const list = [...orders].sort((a, b) => new Date(a.placed_at) - new Date(b.placed_at))
  return (
    <div className={'boardsum' + (open ? ' open' : '')}>
      <button className="boardsumhead" onClick={toggle} aria-expanded={open}>
        <Icon name="clipboard" size={18} />
        <span className="strong">Preparation summary</span>
        <span className="muted small">{orders.length} {label} {orders.length === 1 ? 'order' : 'orders'}</span>
        <span className="sumunits">{grand} units</span>
        <span className="sumtoggle">{open ? 'Hide' : 'Show'} <Icon name={open ? 'left' : 'right'} size={14} /></span>
      </button>
      {!open && <div className="sumchips">{products.filter((p) => colTotal(p)).map((p) => <span key={p.id} className="sumchip">{short(p.name)} <b>{colTotal(p)}</b></span>)}</div>}
      {open && <div className="scroll"><table className="grid matrix">
        <thead>
          <tr><th className="left">Order</th>{products.map((p) => <th key={p.id} className="rot">{short(p.name)}</th>)}<th>Total</th></tr>
          <tr className="totals"><td className="left strong">TOTAL</td>{products.map((p) => <td key={p.id} className="strong">{colTotal(p) || ''}</td>)}<td className="strong">{grand}</td></tr>
        </thead>
        <tbody>{list.map((o) => (
          <tr key={o.id}>
            <td className="left"><div className="strong">{o.store_code} · {ref_.stores.find((s) => s.code === o.store_code)?.name}</div><div className="muted small">{o.id} · {fmt(o.placed_at)} · {o.status}</div></td>
            {products.map((p) => <td key={p.id}>{q(o, p) || ''}</td>)}
            <td className="strong">{total(o)}</td>
          </tr>))}</tbody>
      </table></div>}
    </div>
  )
}
