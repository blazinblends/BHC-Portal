// Supply Orders: products the company buys (e.g. from China) and distributes to the stores.
// Inventory (stock = movements: initial count, receipts, adjustments, shipments), purchase orders with receipts, movement history.
// Store orders come next.
import { ask } from '../dialog.jsx'
import React, { useEffect, useState } from 'react'
import { sb, check, fmt, fmtDate } from '../lib.js'

export const SUPPLY_CATEGORIES = ['Paper goods', 'Packaging', 'Uniforms', 'Merchandise', 'Other']
const n0 = (v) => (Math.round(Number(v || 0) * 100) / 100).toLocaleString('en-US')
const KIND = { initial: 'Initial count', receive: 'Received', adjust: 'Adjustment', ship: 'Shipped to store' }

export default function SupplyOrders({ me, ro }) {
  const [tab, setTab] = useState('stock')
  const [items, setItems] = useState(null)
  const [err, setErr] = useState('')
  const canEdit = !ro && (me.is_admin || me.is_production || me.is_ws_admin)
  const loadItems = async () => { try { setItems(check(await sb.from('supply_items').select('*').order('sort').order('id'))) } catch (e) { setErr(e.message) } }
  useEffect(() => { loadItems() }, [])
  return (
    <section>
      <div className="row">
        <h2>Supply Orders</h2>
        <div className="seg">{[['stock', 'Inventory'], ['pos', 'Purchase orders'], ['moves', 'Movements'], ['orders', 'Store orders']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      </div>
      {err && <p className="error">{err}</p>}
      {!items && !err && <p className="muted">Loading…</p>}
      {items && !items.length && <p className="notice">No supply products yet.{me.is_admin ? ' Add them in Settings → Supply Items.' : ''}</p>}
      {items && !!items.length && <>
        {tab === 'stock' && <Stock items={items} canEdit={canEdit} />}
        {tab === 'pos' && <POs items={items} canEdit={canEdit} />}
        {tab === 'moves' && <Moves items={items} />}
        {tab === 'orders' && <p className="notice">Store orders for supply products will show here: the stores order, you prepare and ship, and each shipment comes out of the inventory automatically.</p>}
      </>}
    </section>
  )
}

function Stock({ items, canEdit }) {
  const [stock, setStock] = useState(null)
  const [edit, setEdit] = useState(null)     // { item, kind, qty, note }
  const [err, setErr] = useState('')
  const load = async () => { try { setStock(Object.fromEntries(check(await sb.from('supply_stock').select('*')).map((s) => [s.item_id, s]))) } catch (e) { setErr(e.message) } }
  useEffect(() => { load() }, [])
  async function save() {
    try {
      const q = Number(edit.qty)
      if (edit.qty === '' || Number.isNaN(q)) throw new Error('Type a quantity.')
      if (edit.kind === 'initial' && q < 0) throw new Error('The count can’t be negative.')
      check(await sb.rpc('supply_adjust', { p_item: edit.item.id, p_kind: edit.kind, p_qty: q, p_note: edit.note || null }))
      setEdit(null); load()
    } catch (e) { ask.alert(e.message) }
  }
  if (err) return <p className="error">{err}</p>
  if (!stock) return <p className="muted">Loading…</p>
  const cats = [...new Set(items.filter((i) => i.active).map((i) => i.category))]
  return (
    <>
      <p className="muted small">On hand goes up when a purchase order is received and down when an order ships to a store. Use Count to set the real number after counting the shelf, or Adjust for a damaged or lost case (with the reason).</p>
      {cats.map((c) => (
        <div key={c} className="plcard">
          <div className="plcardhead"><div><h3>{c}</h3></div></div>
          <div className="scroll"><table className="grid pltable">
            <thead><tr><th className="left">Product</th><th>Unit</th><th>On hand</th><th>On order</th><th>Last movement</th>{canEdit && <th></th>}</tr></thead>
            <tbody>{items.filter((i) => i.active && i.category === c).map((i) => { const s = stock[i.id] || {}; return (
              <tr key={i.id}><td className="left strong">{i.name}{i.pack ? <span className="muted small"> · {i.pack}</span> : null}</td><td>{i.unit}</td>
                <td className={'strong' + (Number(s.on_hand) < 0 ? ' below' : '')}>{n0(s.on_hand)}</td>
                <td>{Number(s.on_order) ? n0(s.on_order) : '—'}</td>
                <td className="small">{s.last_move ? fmt(s.last_move) : 'Never'}</td>
                {canEdit && <td><button className="small" onClick={() => setEdit({ item: i, kind: 'initial', qty: String(Number(s.on_hand || 0)), note: '' })}>Count</button> <button className="small" onClick={() => setEdit({ item: i, kind: 'adjust', qty: '', note: '' })}>Adjust</button></td>}
              </tr>) })}</tbody>
          </table></div>
        </div>))}
      {edit && (
        <div className="menuwrap cardwrap" onClick={() => setEdit(null)}>
          <div className="permcard" role="dialog" aria-label={edit.kind === 'initial' ? 'Count' : 'Adjust'} onClick={(e) => e.stopPropagation()}>
            <div className="permhead"><span className="pwho"><b>{edit.kind === 'initial' ? 'Count' : 'Adjust'} · {edit.item.name}</b>
              <span className="pemail">{edit.kind === 'initial' ? 'Type what is on the shelf now. The difference is recorded as a movement.' : 'Add (+) or take out (−) a quantity, with the reason.'}</span></span></div>
            <div className="inline">
              <label style={{ flex: '1 1 140px' }}>{edit.kind === 'initial' ? 'On hand now' : 'Quantity (+ / −)'} ({edit.item.unit})<input type="number" step="any" value={edit.qty} autoFocus onChange={(e) => setEdit({ ...edit, qty: e.target.value })} /></label>
              <label style={{ flex: '2 1 240px' }}>{edit.kind === 'initial' ? 'Note (optional)' : 'Reason'}<input value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} placeholder={edit.kind === 'initial' ? 'e.g. initial inventory' : 'e.g. 2 cases damaged in the warehouse'} /></label>
            </div>
            <div className="actions permfoot"><button onClick={() => setEdit(null)}>Cancel</button><button className="primary" onClick={save}>Save</button></div>
          </div>
        </div>)}
    </>
  )
}

function POs({ items, canEdit }) {
  const [pos, setPos] = useState(null)
  const [lines, setLines] = useState([])
  const [open, setOpen] = useState(null)
  const [form, setForm] = useState(null)   // new PO
  const [rec, setRec] = useState(null)     // { po, qty: {item_id: v}, note }
  const [show, setShow] = useState('open')
  const [err, setErr] = useState('')
  const name = (id) => items.find((i) => i.id === id)?.name || '#' + id
  const unit = (id) => items.find((i) => i.id === id)?.unit || ''
  const load = async () => {
    try {
      const [p, l] = await Promise.all([sb.from('supply_pos').select('*').order('ordered_on', { ascending: false }).order('id', { ascending: false }), sb.from('supply_po_lines').select('*')])
      setPos(check(p)); setLines(check(l))
    } catch (e) { setErr(e.message) }
  }
  useEffect(() => { load() }, [])
  async function create() {
    try {
      const f = form
      if (!f.po_number.trim()) throw new Error('Type the order number.')
      if (!f.supplier.trim()) throw new Error('Type the supplier.')
      const ls = f.lines.filter((l) => l.item_id && Number(l.qty) > 0)
      if (!ls.length) throw new Error('Add at least one product with its quantity.')
      if (new Set(ls.map((l) => l.item_id)).size !== ls.length) throw new Error('A product is twice in the list.')
      const po = check(await sb.from('supply_pos').insert({ po_number: f.po_number.trim(), supplier: f.supplier.trim(), ordered_on: f.ordered_on, expected_on: f.expected_on || null, note: f.note.trim() || null }).select().single())
      const ins = await sb.from('supply_po_lines').insert(ls.map((l) => ({ po_id: po.id, item_id: Number(l.item_id), qty_ordered: Number(l.qty), unit_cost: l.cost === '' ? null : Number(l.cost) })))
      if (ins.error) { await sb.from('supply_pos').delete().eq('id', po.id); throw new Error(ins.error.message) }
      setForm(null); load()
    } catch (e) { ask.alert(e.message) }
  }
  async function receive() {
    try {
      const ls = Object.entries(rec.qty).map(([id, q]) => ({ item_id: Number(id), qty: Number(q) })).filter((l) => l.qty > 0)
      if (!ls.length) throw new Error('Type what arrived.')
      const st = check(await sb.rpc('supply_receive', { p_po: rec.po.id, p_lines: ls, p_note: rec.note || null }))
      setRec(null); load(); ask.alert(`Received. The order is now: ${st}. The stock went up.`)
    } catch (e) { ask.alert(e.message) }
  }
  async function cancel(po) {
    if (!await ask.confirm(`Cancel purchase order ${po.po_number}? What was already received stays in the stock.`)) return
    try { check(await sb.from('supply_pos').update({ status: 'Cancelled' }).eq('id', po.id)); load() } catch (e) { ask.alert(e.message) }
  }
  if (err) return <p className="error">{err}</p>
  if (!pos) return <p className="muted">Loading…</p>
  const active = items.filter((i) => i.active)
  const shown = pos.filter((p) => show === 'all' || (show === 'open' ? ['Ordered', 'Partially received'].includes(p.status) : p.status === show))
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
  return (
    <>
      <div className="row filters">
        <label>Show<select value={show} onChange={(e) => setShow(e.target.value)}><option value="open">Open</option><option value="Received">Received</option><option value="Cancelled">Cancelled</option><option value="all">All</option></select></label>
        <span className="muted small">{shown.length} order(s)</span>
        {canEdit && <button className="primary" onClick={() => setForm({ po_number: '', supplier: '', ordered_on: today, expected_on: '', note: '', lines: [{ item_id: '', qty: '', cost: '' }] })}>+ New purchase order</button>}
      </div>
      {!shown.length && <p className="muted">No purchase orders here.</p>}
      {shown.map((p) => {
        const ls = lines.filter((l) => l.po_id === p.id)
        const tot = ls.reduce((a, l) => a + Number(l.qty_ordered), 0), got = ls.reduce((a, l) => a + Number(l.qty_received), 0)
        return (
          <div key={p.id} className="plcard invsub">
            <div className="plcardhead"><div><h3>PO {p.po_number} · {p.supplier}</h3><span className="small">Ordered {fmtDate(p.ordered_on + 'T12:00:00')}{p.expected_on ? ` · expected ${fmtDate(p.expected_on + 'T12:00:00')}` : ''}</span></div></div>
            <div className="invsubbar"><span className={'pill st-' + p.status.split(' ')[0].toLowerCase()}>{p.status}</span><span className="muted small">{n0(got)} of {n0(tot)} received</span>
              <button className="small" onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id}>{open === p.id ? 'Hide' : 'Show products'}</button></div>
            {open === p.id && <div className="scroll">
              <table className="grid pltable"><thead><tr><th className="left">Product</th><th>Unit</th><th>Ordered</th><th>Received</th><th>Pending</th><th>Unit cost</th></tr></thead>
                <tbody>{ls.map((l) => <tr key={l.item_id}><td className="left">{name(l.item_id)}</td><td>{unit(l.item_id)}</td><td>{n0(l.qty_ordered)}</td><td>{n0(l.qty_received)}</td><td className={Number(l.qty_ordered) - Number(l.qty_received) > 0 ? 'strong' : ''}>{n0(Math.max(0, l.qty_ordered - l.qty_received))}</td><td>{l.unit_cost != null ? '$' + Number(l.unit_cost).toFixed(2) : ''}</td></tr>)}</tbody></table>
              {p.note && <p className="small">{p.note}</p>}
              {canEdit && ['Ordered', 'Partially received'].includes(p.status) && <div className="actions">
                <button className="primary" onClick={() => setRec({ po: p, qty: Object.fromEntries(ls.map((l) => [l.item_id, String(Math.max(0, l.qty_ordered - l.qty_received))])), note: '' })}>Receive</button>
                <button onClick={() => cancel(p)}>Cancel order</button></div>}
            </div>}
          </div>)
      })}

      {form && (
        <div className="menuwrap cardwrap" onClick={() => setForm(null)}>
          <div className="permcard" role="dialog" aria-label="New purchase order" onClick={(e) => e.stopPropagation()}>
            <div className="permhead"><span className="pwho"><b>New purchase order</b><span className="pemail">What you ordered from the supplier. The stock goes up when you receive it.</span></span></div>
            <div className="inline">
              <label style={{ flex: '1 1 150px' }}>Order number<input value={form.po_number} autoFocus onChange={(e) => setForm({ ...form, po_number: e.target.value })} placeholder="e.g. CN-2026-014" /></label>
              <label style={{ flex: '1 1 180px' }}>Supplier<input value={form.supplier} onChange={(e) => setForm({ ...form, supplier: e.target.value })} placeholder="e.g. Guangzhou Packaging" /></label>
              <label style={{ flex: '1 1 130px' }}>Ordered on<input type="date" value={form.ordered_on} onChange={(e) => setForm({ ...form, ordered_on: e.target.value })} /></label>
              <label style={{ flex: '1 1 130px' }}>Expected<input type="date" value={form.expected_on} onChange={(e) => setForm({ ...form, expected_on: e.target.value })} /></label>
            </div>
            <div className="permsec">Products</div>
            {form.lines.map((l, k) => (
              <div key={k} className="inline">
                <label style={{ flex: '3 1 200px' }}>Product<select value={l.item_id} onChange={(e) => setForm({ ...form, lines: form.lines.map((x, j) => j === k ? { ...x, item_id: e.target.value } : x) })}>
                  <option value="">Choose…</option>{active.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}</select></label>
                <label style={{ flex: '1 1 90px' }}>Quantity<input type="number" min="0" step="any" value={l.qty} onChange={(e) => setForm({ ...form, lines: form.lines.map((x, j) => j === k ? { ...x, qty: e.target.value } : x) })} /></label>
                <label style={{ flex: '1 1 90px' }}>Unit cost $<input type="number" min="0" step="any" value={l.cost} onChange={(e) => setForm({ ...form, lines: form.lines.map((x, j) => j === k ? { ...x, cost: e.target.value } : x) })} placeholder="optional" /></label>
              </div>))}
            <button className="small" onClick={() => setForm({ ...form, lines: [...form.lines, { item_id: '', qty: '', cost: '' }] })}>+ Add product</button>
            <label>Note<input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="optional" /></label>
            <div className="actions permfoot"><button onClick={() => setForm(null)}>Cancel</button><button className="primary" onClick={create}>Save purchase order</button></div>
          </div>
        </div>)}

      {rec && (
        <div className="menuwrap cardwrap" onClick={() => setRec(null)}>
          <div className="permcard" role="dialog" aria-label="Receive purchase order" onClick={(e) => e.stopPropagation()}>
            <div className="permhead"><span className="pwho"><b>Receive PO {rec.po.po_number}</b><span className="pemail">Type what arrived. If only part came, receive it now and the rest later.</span></span></div>
            <table className="grid"><thead><tr><th className="left">Product</th><th>Pending</th><th>Arrived now</th></tr></thead>
              <tbody>{lines.filter((l) => l.po_id === rec.po.id).map((l) => <tr key={l.item_id}><td className="left">{name(l.item_id)}</td><td>{n0(Math.max(0, l.qty_ordered - l.qty_received))} {unit(l.item_id)}</td>
                <td><input className="num sm" type="number" min="0" step="any" value={rec.qty[l.item_id] ?? ''} onChange={(e) => setRec({ ...rec, qty: { ...rec.qty, [l.item_id]: e.target.value } })} /></td></tr>)}</tbody></table>
            <label>Note<input value={rec.note} onChange={(e) => setRec({ ...rec, note: e.target.value })} placeholder="optional, e.g. container 2 of 3" /></label>
            <div className="actions permfoot"><button onClick={() => setRec(null)}>Cancel</button><button className="primary" onClick={receive}>Receive into stock</button></div>
          </div>
        </div>)}
    </>
  )
}

function Moves({ items }) {
  const [rows, setRows] = useState(null)
  const [item, setItem] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => {
    ;(async () => {
      try {
        let q = sb.from('supply_moves').select('*').order('created_at', { ascending: false }).limit(300)
        if (item) q = q.eq('item_id', item)
        setRows(check(await q))
      } catch (e) { setErr(e.message) }
    })()
  }, [item])
  const name = (id) => items.find((i) => i.id === id)?.name || '#' + id
  return (
    <>
      <div className="row filters"><label>Product<select value={item} onChange={(e) => setItem(e.target.value)}><option value="">All products</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></label></div>
      {err && <p className="error">{err}</p>}
      {rows && !rows.length && <p className="muted">No movements yet.</p>}
      {rows && !!rows.length && <div className="scroll"><table className="grid">
        <thead><tr><th className="left">When</th><th className="left">Product</th><th>Movement</th><th>Qty</th><th className="left">Reference / note</th><th className="left">By</th></tr></thead>
        <tbody>{rows.map((m) => <tr key={m.id}><td className="left small">{fmt(m.created_at)}</td><td className="left">{name(m.item_id)}</td><td>{KIND[m.kind]}</td>
          <td className={Number(m.qty) < 0 ? 'below' : 'above'}>{Number(m.qty) > 0 ? '+' : ''}{n0(m.qty)}</td>
          <td className="left small">{[m.ref && (m.kind === 'receive' ? 'PO ' + m.ref : m.ref), m.note].filter(Boolean).join(' · ')}</td><td className="left small">{m.created_by}</td></tr>)}</tbody>
      </table></div>}
    </>
  )
}
