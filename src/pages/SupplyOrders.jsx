// Supply Orders: products the company buys and distributes to the stores (paper goods, merch, uniforms...).
// For now it shows the catalog; ordering from the stores comes next.
import React, { useEffect, useState } from 'react'
import { sb, check } from '../lib.js'

export const SUPPLY_CATEGORIES = ['Paper goods', 'Packaging', 'Uniforms', 'Merchandise', 'Other']

export default function SupplyOrders({ me }) {
  const [items, setItems] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => { sb.from('supply_items').select('*').eq('active', true).order('sort').order('id').then((r) => { try { setItems(check(r)) } catch (e) { setErr(e.message) } }) }, [])
  const cats = items ? [...new Set(items.map((i) => i.category))] : []
  return (
    <section>
      <h2>Supply Orders</h2>
      <p className="notice">Store orders for the products Blazin’ Hot Chicken supplies will show here. For now this page shows the catalog{me.is_admin ? ' — add products in Settings → Supply Items' : ''}.</p>
      {err && <p className="error">{err}</p>}
      {!items && !err && <p className="muted">Loading…</p>}
      {items && !items.length && <p className="muted">No supply products yet.</p>}
      {cats.map((c) => (
        <div key={c} className="plcard">
          <div className="plcardhead"><div><h3>{c}</h3><span className="small">{items.filter((i) => i.category === c).length} products</span></div></div>
          <div className="scroll"><table className="grid">
            <thead><tr><th className="left">Product</th><th>Unit</th><th>Pack</th></tr></thead>
            <tbody>{items.filter((i) => i.category === c).map((i) => <tr key={i.id}><td className="left strong">{i.name}</td><td>{i.unit}</td><td>{i.pack || ''}</td></tr>)}</tbody>
          </table></div>
        </div>))}
    </section>
  )
}
