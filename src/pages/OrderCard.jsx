import React from 'react'
import { fmt, total } from '../lib.js'
import Icon from '../Icon.jsx'

// the order's way, step by step: a green line that fills as the order moves on
const STEPS = [['Submitted', 'placed_at'], ['Prepared', 'prepared_at'], ['Shipped', 'shipped_at'], ['Delivered', 'delivered_at'], ['Received', 'received_at'], ['Closed', 'closed_at']]
const short = (d) => d ? new Date(d).toLocaleString('en-US', { timeZone: 'America/Chicago', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''
export function StatusTrack({ o }) {
  const cancelled = o.status === 'Cancelled'
  let at = STEPS.findIndex(([n]) => n === o.status)
  if (at < 0) at = STEPS.reduce((k, [, f], i) => o[f] ? i : k, 0)   // cancelled: up to the last step it reached
  const pct = (100 * at) / (STEPS.length - 1)
  return (
    <div className={'track' + (cancelled ? ' cancelled' : '')} aria-label={'Status: ' + o.status}>
      <div className="trackline"><i style={{ width: pct + '%' }} /></div>
      <ol>{STEPS.map(([n, f], i) => (
        <li key={n} className={i < at || (i === at && i === STEPS.length - 1 && !cancelled) ? 'done' : i === at ? (cancelled ? 'stop' : 'now') : ''}>
          <span className="dot" /><b>{i === at && cancelled ? 'Cancelled' : n}</b><small>{i === at && cancelled ? short(o.cancelled_at) : short(o[f])}</small>
        </li>))}</ol>
    </div>)
}

export function StatusPill({ s }) {
  return <span className={'pill ' + s.toLowerCase()}>{s}</span>
}

const phoneFmt = (p) => { const d = (p || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p || '' }
// opens the store in the phone's maps app (Apple Maps on iPhone/iPad, Google Maps elsewhere), ready for directions
function mapsUrl(st) {
  const to = st.latitude && st.longitude ? `${st.latitude},${st.longitude}` : st.address
  const ios = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document
  return ios ? `https://maps.apple.com/?daddr=${encodeURIComponent(to)}&q=${encodeURIComponent(st.address || st.name)}`
    : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(st.address || to)}`
}
// for the driver: where the stop is and how to reach the store
export function StoreStop({ st }) {
  if (!st) return null
  return (
    <div className="stopbox">
      <div className="stopaddr"><Icon name="pin" size={18} /><span>{st.address || <span className="muted">No address yet — sync the store with Toast in Stores</span>}</span></div>
      <div className="stopbtns">
        {st.address && <a className="btn primary" href={mapsUrl(st)} target="_blank" rel="noopener"><Icon name="pin" size={16} /> Open in Maps</a>}
        {st.phone && <a className="btn" href={'tel:' + st.phone.replace(/[^\d+]/g, '')}><Icon name="phone" size={16} /> Call {phoneFmt(st.phone)}</a>}
      </div>
    </div>)
}

export default function OrderCard({ o, ref_, children, showStore = true, stop = false }) {
  const pname = (id) => ref_.products.find((p) => p.id === id)
  const lines = (o.order_lines || [])
    .filter((l) => l.final_qty > 0 || l.admin_edit_was)
    .sort((a, b) => (pname(a.product_id)?.sort ?? 0) - (pname(b.product_id)?.sort ?? 0))
  const store = ref_.stores.find((s) => s.code === o.store_code)
  return (
    <div className={'plcard ordercard ' + o.status.toLowerCase()}>
      <div className="plcardhead">
        <div className="ohtitle">
          <h3>{showStore ? `${o.store_code} · ${store?.name || ''}` : o.id}</h3>
          <span className="small">{showStore ? o.id + ' · ' : ''}Placed {fmt(o.placed_at)} by {o.placed_by}</span>
        </div>
        <div className="ohright"><StatusPill s={o.status} /><span className="ohtotal">{total(o)}<small> units</small></span></div>
      </div>
      <div className="detailsbody">
        {stop && <StoreStop st={ref_.stores.find((s) => s.code === o.store_code)} />}
        <table className="grid pltable olines">
          <thead><tr><th className="left">Item</th><th>Qty</th></tr></thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.product_id}>
                <td className="left">{pname(l.product_id)?.name}</td>
                <td className="qty">
                  {l.admin_edit_was != null && l.admin_edit_was !== l.final_qty && <s className="muted">{l.admin_edit_was}</s>} <b>{l.final_qty}</b>
                  <span className="muted small"> {pname(l.product_id)?.unit?.toLowerCase()}{l.final_qty === 1 ? '' : 's'}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="times small muted">
          {o.prepared_at && <span>Prepared {fmt(o.prepared_at)}</span>}
          {o.shipped_at && <span>Shipped {fmt(o.shipped_at)}</span>}
          {o.delivered_at && <span>Delivered {fmt(o.delivered_at)}{o.delivered_to ? ` · received by ${o.delivered_to}` : ''}</span>}
          {o.received_at && <span>Confirmed by store {fmt(o.received_at)}{o.received_by ? ` · ${o.received_by}` : ''}</span>}
          {o.closed_at && <span>Closed {fmt(o.closed_at)}</span>}
          {o.cancelled_at && <span className="error">Cancelled {fmt(o.cancelled_at)} — {o.cancel_reason}</span>}
        </div>
        {o.notes && <pre className="notes">{o.notes}</pre>}
      </div>
      {children && <div className="plcardfoot ofoot">{children}</div>}
    </div>
  )
}
