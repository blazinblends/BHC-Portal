import { ask } from '../dialog.jsx'
import Icon from '../Icon.jsx'
import React, { useEffect, useState } from 'react'
import { sb, check, loadOrders, OPEN, orderMatches, total, fmt } from '../lib.js'
import { SearchBox } from './IngredientCost.jsx'
import { StatusPill, StatusTrack } from './OrderCard.jsx'

// who can do what is enforced in the database; the buttons just mirror it
const NEXT = { Submitted: ['Prepared', 'prod'], Prepared: ['Shipped', 'prod'], Shipped: ['Delivered', 'admin'], Received: ['Closed', 'admin'] }
const BACK = { Prepared: ['Submitted', 'prod'], Shipped: ['Prepared', 'prod'], Delivered: ['Shipped', 'admin'], Closed: ['Received', 'admin'] }

const TZ = 'America/Chicago'
const dayOf = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ })   // 'YYYY-MM-DD' in Chicago
const STATUS_SETS = [['open', 'Open'], ['closed', 'Closed'], ['cancelled', 'Cancelled'], ['all', 'All']]
const short = (n) => n.replace(' Concentrate', '').replace(' Seasoning', '')

// orders for a status set, shared by Orders and Summary Board
function useOrders(show) {
  const [orders, setOrders] = useState(null)
  const [err, setErr] = useState('')
  const load = async () => {
    try {
      const st = show === 'open' ? OPEN : show === 'closed' ? ['Closed'] : show === 'all' ? null : ['Cancelled']
      const list = await loadOrders(st ? { statuses: st } : {})
      setOrders(show === 'open' ? list : list.reverse())
    } catch (e) { setErr(e.message) }
  }
  useEffect(() => { setOrders(null); load() }, [show])
  return [orders, load, err]
}

// status buttons always visible; dates and the rest open from the filter icon
export function Filters({ show, setShow, from, setFrom, to, setTo, onRefresh, active = 0, onClear, children, sets = STATUS_SETS }) {
  const [open, setOpen] = useState(false)
  const n = (from ? 1 : 0) + (to ? 1 : 0) + active
  const quick = (k) => {
    const t = new Date().toLocaleDateString('en-CA', { timeZone: TZ })
    const d = (n) => { const x = new Date(t + 'T12:00:00'); x.setDate(x.getDate() - n); return x.toLocaleDateString('en-CA') }
    if (k === 'today') { setFrom(t); setTo(t) }
    if (k === '7') { setFrom(d(6)); setTo(t) }
    if (k === '30') { setFrom(d(29)); setTo(t) }
    if (k === 'month') { setFrom(t.slice(0, 8) + '01'); setTo(t) }
  }
  return (
    <div className={'ofilters' + (open ? ' open' : '')}>
      <div className="ofilterbar">
        {sets.length > 0 && <div className="seg">{sets.map(([k, l]) => <button key={k} className={show === k ? 'on' : ''} onClick={() => setShow(k)}>{l}</button>)}</div>}
        <div className="ofilterbtns">
          <button className={'filterbtn' + (n ? ' has' : '')} onClick={() => setOpen(!open)} aria-expanded={open}>
            <Icon name="filter" size={17} /> Filters{n > 0 && <span className="fcount">{n}</span>}</button>
          <button className="iconbtn refreshbtn" onClick={onRefresh} aria-label="Refresh" title="Refresh"><Icon name="refresh" size={18} /></button>
        </div>
      </div>
      {open && <div className="ofilterpanel">
        <div className="quickdates">
          {[['today', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['month', 'This month']].map(([k, l]) => <button key={k} className="small" onClick={() => quick(k)}>{l}</button>)}
        </div>
        <div className="ofields">
          <label>From<input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>To<input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></label>
          {children}
        </div>
        {n > 0 && <button className="link small" onClick={() => { setFrom(''); setTo(''); onClear && onClear() }}>Clear filters</button>}
      </div>}
    </div>
  )
}
const inDates = (o, from, to) => { const d = dayOf(o.placed_at); return (!from || d >= from) && (!to || d <= to) }

/* ── Orders: every order, stacked, with its actions ── */
export default function Orders({ me, ref_, ro }) {
  const [show, setShow] = useState('open')
  const [orders, load, err] = useOrders(show)
  const [q, setQ] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [store, setStore] = useState('')
  const [prod, setProd] = useState('')
  const [editing, setEditing] = useState(null)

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
  const products = ref_.products.filter((p) => p.active)
  const shown = (orders || []).filter((o) => orderMatches(o, q, ref_) && inDates(o, from, to) && (!store || o.store_code === store)
    && (!prod || o.order_lines.some((l) => String(l.product_id) === prod && l.final_qty > 0)))
  const delivered = (orders || []).filter((o) => o.status === 'Delivered')
  return (
    <section>
      <div className="row"><h2>Spice Orders</h2><span className="muted small">{orders ? `${shown.length} ${shown.length === 1 ? 'order' : 'orders'} · ${shown.reduce((s, o) => s + total(o), 0)} units` : ''}</span></div>
      <Filters {...{ show, setShow, from, setFrom, to, setTo }} onRefresh={load} active={(store ? 1 : 0) + (prod ? 1 : 0)} onClear={() => { setStore(''); setProd('') }}>
        <label>Store<select value={store} onChange={(e) => setStore(e.target.value)}><option value="">All stores</option>
          {ref_.stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>
        <label>Product<select value={prod} onChange={(e) => setProd(e.target.value)}><option value="">All products</option>
          {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      </Filters>
      <div className="row listtools"><SearchBox value={q} onChange={setQ} placeholder="Search orders: number, store, item, name…" /></div>
      {err && <p className="error">{err}</p>}
      {orders && shown.length > 0 && <OrdersResume orders={shown} ref_={ref_} />}
      {show === 'open' && delivered.length > 0 && (
        <p className="notice"><Icon name="truck" /> {delivered.length} delivered order(s) waiting for the store to confirm: {[...new Set(delivered.map((o) => o.store_code))].join(', ')}</p>)}
      {!orders ? <p className="muted">Loading…</p> : !shown.length ? <p className="muted">No orders match these filters.</p> : (
        <div className="olist">
          {shown.map((o) => (
            <OrderRow key={o.id} o={o} ref_={ref_}>
              {BACK[o.status] && can(BACK[o.status][1]) && <button className="small" onClick={() => setStatus(o, BACK[o.status][0])}>Back to {BACK[o.status][0]}</button>}
              {NEXT[o.status] && can(NEXT[o.status][1]) && <button className="small primary" onClick={() => setStatus(o, NEXT[o.status][0])}>Mark {NEXT[o.status][0]}</button>}
              {['Shipped', 'Delivered', 'Received', 'Closed'].includes(o.status) && <a className="btn small" href={'#receipt/' + encodeURIComponent(o.id)} target="_blank">Receipt</a>}
              {!ro && me.is_admin && ['Submitted', 'Prepared', 'Shipped', 'Delivered'].includes(o.status) && <>
                <button className="small" onClick={async () => { if (await ask.confirm(`Close ${o.id} now, without the store confirming it?`)) setStatus(o, 'Closed') }}>Close</button>
                {['Submitted', 'Prepared'].includes(o.status) && <button className="small" onClick={() => setEditing(o)}><Icon name="edit" /> Edit</button>}
                {o.status !== 'Delivered' && <button className="small danger" onClick={() => cancel(o)}>Cancel</button>}
              </>}
              {!ro && me.is_admin && o.status === 'Cancelled' && <button className="small" onClick={() => run('restore_order', { p_order: o.id })}>Restore</button>}
            </OrderRow>
          ))}
        </div>
      )}
      {editing && <EditDialog o={editing} ref_={ref_} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
    </section>
  )
}

// totals per item of the orders on screen (follows the status, filters and search); can be folded away
function OrdersResume({ orders, ref_ }) {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem('ordersResume') !== '0' } catch { return true } })
  useEffect(() => { try { localStorage.setItem('ordersResume', open ? '1' : '0') } catch { /* */ } }, [open])
  const sums = {}
  for (const o of orders) for (const l of o.order_lines) if (l.final_qty > 0) sums[l.product_id] = (sums[l.product_id] || 0) + Number(l.final_qty)
  const items = ref_.products.filter((p) => sums[p.id]).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
  const grand = orders.reduce((s, o) => s + total(o), 0)
  return (
    <div className={'oresume' + (open ? ' open' : '')}>
      <button className="oresumehead" onClick={() => setOpen(!open)} aria-expanded={open} title={open ? 'Hide' : 'Show'}>
        <span className="oresumetitle">Orders Summary</span>
        <span className="oresumesub">{orders.length} {orders.length === 1 ? 'order' : 'orders'} · <b>{grand}</b> units</span>
        <span className="oresumetoggle">{open ? 'Hide' : 'Show'}
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></span>
      </button>
      {open && <div className="oresumeitems">{items.map((p) => <div key={p.id} className="oresumeitem"><span>{short(p.name)}</span><b>{sums[p.id]}</b></div>)}</div>}
    </div>
  )
}

// one order as a long card: who/when · items · total · actions
function OrderRow({ o, ref_, children }) {
  const pr = (id) => ref_.products.find((p) => p.id === id)
  const store = ref_.stores.find((s) => s.code === o.store_code)
  const lines = o.order_lines.filter((l) => l.final_qty > 0 || l.admin_edit_was).sort((a, b) => (pr(a.product_id)?.sort ?? 0) - (pr(b.product_id)?.sort ?? 0))
  const last = o.cancelled_at ? `Cancelled ${fmt(o.cancelled_at)} — ${o.cancel_reason || ''}` : o.closed_at ? `Closed ${fmt(o.closed_at)}`
    : o.received_at ? `Confirmed by store ${fmt(o.received_at)}` : o.delivered_at ? `Delivered ${fmt(o.delivered_at)}${o.delivered_to ? ' · received by ' + o.delivered_to : ''}`
    : o.shipped_at ? `Shipped ${fmt(o.shipped_at)}` : o.prepared_at ? `Prepared ${fmt(o.prepared_at)}` : ''
  return (
    <article className={'orow st-' + o.status.toLowerCase()}>
      <div className="orowtop"><div><b>{o.store_code}</b> · {store?.name} <StatusPill s={o.status} /></div><StatusTrack o={o} /></div>
      <div className="orowwho">
        <div className="muted small">{o.id} · placed {fmt(o.placed_at)} by {o.placed_by}</div>
        {last && <div className={'small ' + (o.cancelled_at ? 'error' : 'muted')}>{last}</div>}
      </div>
      <div className="orowitems">
        {lines.map((l) => <span key={l.product_id} className="item">{short(pr(l.product_id)?.name || '')}
          <b>{l.admin_edit_was != null && l.admin_edit_was !== l.final_qty && <s className="muted">{l.admin_edit_was}</s>} {l.final_qty}</b></span>)}
        {o.notes && <div className="small muted orownote">{o.notes}</div>}
      </div>
      <div className="orowtotal"><b>{total(o)}</b><span>units</span></div>
      {children && <div className="orowact">{children}</div>}
    </article>
  )
}

/* ── Summary Board: stores × products for the orders in the filters ── */
export function SummaryBoard({ ref_ }) {
  const [show, setShow] = useState('open')
  const [orders, load, err] = useOrders(show)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [store, setStore] = useState('')
  const shown = (orders || []).filter((o) => inDates(o, from, to) && (!store || o.store_code === store))
  return (
    <section>
      <div className="row"><h2>Summary Board</h2></div>
      <Filters {...{ show, setShow, from, setFrom, to, setTo }} onRefresh={load} active={store ? 1 : 0} onClear={() => setStore('')}>
        <label>Store<select value={store} onChange={(e) => setStore(e.target.value)}><option value="">All stores</option>
          {ref_.stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>
      </Filters>
      {err && <p className="error">{err}</p>}
      {!orders ? <p className="muted">Loading…</p> : !shown.length ? <p className="muted">No orders match these filters.</p>
        : <Summary orders={shown} ref_={ref_} label={{ open: 'open', closed: 'closed', cancelled: 'cancelled', all: '' }[show]} range={from || to ? `${from || '…'} → ${to || '…'}` : ''} />}
    </section>
  )
}

function Summary({ orders, ref_, label, range }) {
  const products = ref_.products.filter((p) => p.active)
  const q = (o, p) => o.order_lines.find((l) => l.product_id === p.id)?.final_qty || 0
  const stores = ref_.stores.map((st) => ({ st, list: orders.filter((o) => o.store_code === st.code) })).filter((x) => x.list.length)
  const sum = (list, p) => list.reduce((s, o) => s + q(o, p), 0)
  const grand = orders.reduce((s, o) => s + total(o), 0)
  const used = products.filter((p) => sum(orders, p) > 0)
  return (
    <div className="sumcard">
      <div className="sumhead">
        <div><div className="sumtitle">Orders summary</div><div className="sumsub">{orders.length} {label} {orders.length === 1 ? 'order' : 'orders'} · {stores.length} {stores.length === 1 ? 'store' : 'stores'}{range ? ' · ' + range : ''}</div></div>
        <div className="sumgrand"><b>{grand}</b><span>units</span></div>
      </div>
      <div className="sumprods">{used.map((p) => <div key={p.id} className="sumprod"><span>{short(p.name)}</span><b>{sum(orders, p)}</b></div>)}</div>
      <div className="scroll"><table className="sumgrid">
        <thead><tr><th className="left">Store</th>{products.map((p) => <th key={p.id}>{short(p.name)}</th>)}<th className="tot">Total</th></tr></thead>
        <tbody>{stores.map(({ st, list }) => (
          <tr key={st.code}>
            <td className="left"><span className="scode">{st.code}</span> {st.name}<span className="muted small"> · {list.length} {list.length === 1 ? 'order' : 'orders'}</span></td>
            {products.map((p) => { const v = sum(list, p); return <td key={p.id} className={v ? 'has' : 'zero'}>{v || '·'}</td> })}
            <td className="tot">{list.reduce((s, o) => s + total(o), 0)}</td>
          </tr>))}</tbody>
        <tfoot><tr><td className="left">All stores</td>{products.map((p) => <td key={p.id}>{sum(orders, p) || '·'}</td>)}<td className="tot">{grand}</td></tr></tfoot>
      </table></div>
    </div>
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
        <div className="actions"><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save</button></div>
      </div>
    </div>
  )
}
