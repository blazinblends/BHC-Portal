import React from 'react'
import { fmt, total } from '../lib.js'

export function StatusPill({ s }) {
  return <span className={'pill ' + s.toLowerCase()}>{s}</span>
}

export default function OrderCard({ o, ref_, children, showStore = true }) {
  const pname = (id) => ref_.products.find((p) => p.id === id)
  const lines = (o.order_lines || [])
    .filter((l) => l.final_qty > 0 || l.admin_edit_was)
    .sort((a, b) => (pname(a.product_id)?.sort ?? 0) - (pname(b.product_id)?.sort ?? 0))
  const store = ref_.stores.find((s) => s.code === o.store_code)
  return (
    <div className={'order ' + o.status.toLowerCase()}>
      <div className="ohead">
        <div>
          {showStore && <div className="strong">{o.store_code} · {store?.name}</div>}
          <div className="muted small">{o.id} · placed {fmt(o.placed_at)} by {o.placed_by}</div>
        </div>
        <div className="right"><StatusPill s={o.status} /><div className="big">{total(o)}</div></div>
      </div>
      <table className="lines">
        <tbody>
          {lines.map((l) => (
            <tr key={l.product_id}>
              <td>{pname(l.product_id)?.name}</td>
              <td className="qty">
                {l.admin_edit_was != null && l.admin_edit_was !== l.final_qty && <s className="muted">{l.admin_edit_was}</s>} {l.final_qty}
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
        {false && o.received_at && <span>Received {fmt(o.received_at)}{o.received_by ? ` by ${o.received_by}` : ''}</span>}
        {o.closed_at && <span>Closed {fmt(o.closed_at)}</span>}
        {o.cancelled_at && <span className="error">Cancelled {fmt(o.cancelled_at)} — {o.cancel_reason}</span>}
      </div>
      {o.notes && <pre className="notes">{o.notes}</pre>}
      {children && <div className="actions">{children}</div>}
    </div>
  )
}
