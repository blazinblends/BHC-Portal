// Store Inventory: each store counts the vendors it will order from today; the order is PAR − on hand
// (rounded up), or the quantity typed in Actual order. Same system as the "BHC – Admin & History" Google Sheets.
import { HelpTab, CardHelp } from '../Help.jsx'
import { ask } from '../dialog.jsx'
import React, { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import Icon from '../Icon.jsx'
import { sb, check, fmt } from '../lib.js'
import { Greeting } from '../Workspace.jsx'

// periods in Chicago calendar days: weeks run Monday to Sunday, months are calendar months
const TZ = 'America/Chicago'
const todayCT = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
const addDay = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const tzMid = (d) => { const g = Date.parse(d + 'T00:00:00Z'); const h = Number(new Date(g).toLocaleString('en-US', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' })); return new Date(g + ((24 - h) % 24) * 3600e3) }
function periodRange(p, cFrom, cTo) {
  const t = todayCT(), dow = (new Date(t + 'T12:00:00Z').getUTCDay() + 6) % 7   // Monday = 0
  const mon = addDay(t, -dow), m1 = t.slice(0, 8) + '01'
  const pm = new Date(m1 + 'T12:00:00Z'); pm.setUTCMonth(pm.getUTCMonth() - 1)
  if (p === 'thisweek') return [mon, t]
  if (p === 'lastweek') return [addDay(mon, -7), addDay(mon, -1)]
  if (p === 'thismonth') return [m1, t]
  if (p === 'lastmonth') return [pm.toISOString().slice(0, 10), addDay(m1, -1)]
  if (p === 'custom') return [cFrom || null, cTo || null]
  return [null, null]
}
const dshort = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const rangeLabel = (a, b) => a && b ? `${dshort(a)} – ${dshort(b)}` : a ? 'from ' + dshort(a) : ''

const UNITS = ['CS', 'BG', 'BK', 'BX', 'PK', 'BT', 'EA', 'ROLL', 'GAL', 'LB']
const num = (v) => (v === '' || v == null ? null : Number(v))
const toOrder = (par, onHand) => (onHand == null ? null : Math.max(0, Math.ceil((par || 0) - onHand)))

export default function Inventory({ me, ref_, route }) {
  const [gslot, setGslot] = useState(null)
  useEffect(() => { setGslot(document.getElementById('greetslot')) }, [])
  const [role, setRole] = useState(undefined)
  const [myStore, setMyStore] = useState(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    ;(async () => {
      try {
        const [r, s] = await Promise.all([sb.rpc('inv_role'), sb.rpc('inv_my_store')])
        setRole(check(r)); setMyStore(check(s))
      } catch (e) { setErr(e.message) }
    })()
  }, [])
  if (err) return <main><p className="error">{err}</p></main>
  if (role === undefined) return <main><p className="muted">Loading…</p></main>
  if (!role) return <main><p className="notice">You have access to Store Inventory, but no role yet. Ask management to set your role in Users &amp; Permissions.</p></main>
  const isAdmin = role === 'admin'
  const canCount = role === 'admin' || role === 'store'
  const [sub] = route
  const tabs = []
  if (canCount) tabs.push(['count', 'Count & Orders'])
  tabs.push(['status', 'Inventory Status'])
  tabs.push(['history', 'History'])
  if (isAdmin) tabs.push(['settings', 'Settings', true])
  const cur = tabs.find((t) => t[0] === sub) ? sub : tabs[0][0]
  const ctx = { me, ref_, role, isAdmin, myStore }
  return (
    <>
      <nav className="tabs">
        {tabs.filter((t) => !t[2]).map(([k, l]) => <a key={k} href={'#inv/' + k} className={k === cur ? 'on' : ''}>{l}</a>)}
        <HelpTab />
        {isAdmin && <a href="#inv/settings" className={'tabgear' + (cur === 'settings' ? ' on' : '')} aria-label="Store Inventory settings" title="Settings"><Icon name="settings" size={20} /> <span>Settings</span></a>}
      </nav>
      {gslot && createPortal(<Greeting me={me} roles={[{ admin: 'Admin', viewer: 'Viewer' }[role] || `Store Manager · ${myStore}`]} />, gslot)}
      {role === 'viewer' && <div className="viewbar"><Icon name="eye" /> View only — you can see every store’s orders, but you can’t count or change anything.</div>}
      <main>
        {cur === 'count' && <Count {...ctx} />}
        {cur === 'status' && <Status {...ctx} />}
        {cur === 'history' && <History {...ctx} />}
        {cur === 'settings' && <Settings {...ctx} />}
      </main>
    </>
  )
}

async function loadCatalog(store) {
  const [i, p] = await Promise.all([
    sb.from('inv_items').select('*').order('sort').order('id'),
    store ? sb.from('inv_pars').select('*').eq('store_code', store) : sb.from('inv_pars').select('*'),
  ])
  return { items: check(i), pars: check(p) }
}
const vendorsOf = (items) => [...new Set(items.map((i) => i.vendor))]

// ---------- Count & Order ----------
// Every count covers every item (so each count is a full inventory of the store);
// only the vendors ticked for today go into the order.
function Count({ ref_, isAdmin, myStore }) {
  const stores = ref_.stores.filter((s) => s.active)
  const [store, setStore] = useState(myStore || '')
  const [cat, setCat] = useState(null)
  const [manager, setManager] = useState('')
  const [on, setOn] = useState({})          // vendor -> ordering from it today
  const [shut, setShut] = useState({})      // vendor -> section collapsed
  const [v, setV] = useState({})            // item id -> { oh, ao }
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (!store) return; setCat(null); loadCatalog(store).then(setCat).catch((e) => setMsg({ err: e.message })) }, [store])
  const items = cat ? cat.items.filter((i) => i.active) : []
  const parOf = useMemo(() => Object.fromEntries((cat?.pars || []).map((p) => [p.item_id, Number(p.par)])), [cat])
  const vendors = vendorsOf(items)
  const set = (id, k, val) => setV({ ...v, [id]: { ...v[id], [k]: val } })
  const line = (i) => { const oh = num(v[i.id]?.oh), ao = num(v[i.id]?.ao), to = toOrder(parOf[i.id], oh); return { oh, ao, to, qty: ao != null ? ao : to } }
  const counted = items.filter((i) => line(i).oh != null)
  const missing = items.filter((i) => line(i).oh == null)
  const toBuy = items.filter((i) => on[i.vendor] && (line(i).qty || 0) > 0)

  async function submit() {
    if (!manager.trim()) return ask.alert('Type your name first.')
    if (missing.length) return ask.alert(`Count every item (type 0 if there is none). ${missing.length} item(s) still empty: ${missing.slice(0, 6).map((i) => i.name).join(', ')}${missing.length > 6 ? '…' : ''}`)
    const vend = vendors.filter((x) => on[x])
    if (!await ask.confirm(vend.length ? `Submit the count for ${store}? Order from ${vend.join(', ')}: ${toBuy.length} item(s).` : `Submit the count for ${store} with no order today?`)) return
    setBusy(true)
    try {
      const lines = items.map((i) => { const l = line(i); return { item_id: i.id, on_hand: l.oh, actual_order: on[i.vendor] ? l.ao : null, order: !!on[i.vendor] } })
      const code = check(await sb.rpc('submit_inventory', { p_store: store, p_manager: manager.trim(), p_lines: lines }))
      setV({}); setOn({})
      setMsg({ ok: true, code, order: toBuy.map((i) => ({ vendor: i.vendor, name: i.name, unit: i.unit, qty: line(i).qty })) })
    } catch (e) { ask.alert(e.message) } finally { setBusy(false) }
  }

  return (
    <section>
      <div className="row">
        <h2>Count &amp; Orders</h2>
        {isAdmin && <label className="inline">Store <select value={store} onChange={(e) => { setStore(e.target.value); setV({}); setOn({}); setMsg(null) }}>
          <option value="">Choose a store…</option>
          {stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>}
      </div>
      {!store && <p className="muted">Choose the store you are counting.</p>}
      {store && !cat && <p className="muted">Loading…</p>}
      {msg?.err && <p className="error">{msg.err}</p>}
      {msg?.ok && <div className="plcard"><div className="plcardhead"><div><h3>Count submitted</h3><span className="small">{msg.code}</span></div></div>
        <div className="scroll">{msg.order.length ? <OrderByVendor lines={msg.order} /> : <p className="muted">Count saved. Nothing to order this time.</p>}</div></div>}
      {cat && <>
        <p className="muted small">Count every item (ON HAND, type 0 if there is none) — each count is the store’s full inventory. Then tick the vendors you will order from today: only those go into the order. TO ORDER is PAR − ON HAND, rounded up. Type ACTUAL ORDER only when you need a different quantity — or 0 to skip an item.</p>
        {vendors.map((vend) => {
          const its = items.filter((i) => i.vendor === vend)
          const done = its.filter((i) => line(i).oh != null).length
          return (
            <div key={vend} className={'plcard invvendor' + (on[vend] ? ' on' : '')}>
              <div className="plcardhead invvhead">
                <label className="invorderchk"><input type="checkbox" checked={!!on[vend]} onChange={(e) => setOn({ ...on, [vend]: e.target.checked })} /> Order today</label>
                <button className="invvtitle" onClick={() => setShut({ ...shut, [vend]: !shut[vend] })} aria-expanded={!shut[vend]}>
                  <h3>{vend}</h3><span className="small">{done} of {its.length} counted{on[vend] ? ` · ${its.filter((i) => (line(i).qty || 0) > 0).length} to order` : ''}</span>
                </button>
              </div>
              {!shut[vend] && <div className="scroll"><table className={'grid pltable invgrid' + (on[vend] ? '' : ' noorder')}>
                <thead><tr><th className="left">Item</th><th>Unit</th><th>PAR</th><th>On hand</th><th>To order</th><th>Actual order</th></tr></thead>
                <tbody>{its.map((i) => { const l = line(i); return (
                  <tr key={i.id} className={on[vend] && (l.qty || 0) > 0 ? 'need' : ''}>
                    <td className="left strong">{i.name}</td><td>{i.unit}</td><td>{parOf[i.id] ?? 0}</td>
                    <td><input className={'num sm oh' + (l.oh == null ? ' empty' : '')} type="number" min="0" step="0.5" inputMode="decimal" value={v[i.id]?.oh ?? ''} onChange={(e) => set(i.id, 'oh', e.target.value)} aria-label={'On hand ' + i.name} /></td>
                    <td className={'invto' + ((l.to || 0) > 0 ? ' pos' : '')}>{l.to ?? '—'}</td>
                    <td><input className="num sm ao order" type="number" min="0" step="1" inputMode="numeric" disabled={!on[vend]} value={v[i.id]?.ao ?? ''} onChange={(e) => set(i.id, 'ao', e.target.value)} aria-label={'Actual order ' + i.name} /></td>
                  </tr>) })}</tbody>
              </table></div>}
            </div>)
        })}
        <div className="submitbar">
          <label>Your name<input value={manager} onChange={(e) => setManager(e.target.value)} placeholder="Manager name" /></label>
          <div><div className="big">{counted.length} / {items.length}</div><div className="muted small">counted{vendors.filter((x) => on[x]).length ? ` · ${toBuy.length} to order` : ''}</div></div>
          <button className="primary" disabled={busy} onClick={submit}>{busy ? 'Submitting…' : 'Submit count'}</button>
        </div>
        {!!missing.length && <p className="muted small">{missing.length} item(s) left to count</p>}
      </>}
    </section>
  )
}

// the detail of one count: the order (vendors ticked that day) and the full count, grouped by vendor in catalog order
// admin only: change ON HAND and ACTUAL ORDER of a submitted count; every change is kept with who and when
function EditCount({ s, ls, rank, onCancel, onSaved }) {
  const pos = (l) => rank[l.vendor + '|' + l.item] ?? 99999
  const sorted = [...ls].sort((a, b) => pos(a) - pos(b) || a.item.localeCompare(b.item))
  const vendors = [...new Set(sorted.map((l) => l.vendor))]
  const k = (l) => l.vendor + '|' + l.item
  const [v, setV] = useState(() => Object.fromEntries(ls.map((l) => [k(l), { oh: l.on_hand ?? '', ao: l.actual_order ?? '' }])))
  const [busy, setBusy] = useState(false)
  const num = (x) => (x === '' || x == null ? null : Number(x))
  const changed = ls.filter((l) => num(v[k(l)].oh) !== num(l.on_hand) || num(v[k(l)].ao) !== num(l.actual_order))
  async function save() {
    if (!changed.length) return onCancel()
    if (changed.some((l) => v[k(l)].oh === '')) return ask.alert('On hand can\'t be empty (type 0 if there is none).')
    setBusy(true)
    try {
      check(await sb.rpc('inv_edit_count', { p_id: s.id, p_lines: changed.map((l) => ({ vendor: l.vendor, item: l.item, on_hand: v[k(l)].oh, actual_order: v[k(l)].ao })) }))
      const fresh = check(await sb.from('inv_lines').select('*').eq('submission_id', s.id))
      const sub = check(await sb.from('inv_submissions').select('edited_at,edited_by').eq('id', s.id).single())
      onSaved(fresh, sub)
    } catch (e) { ask.alert(e.message) } finally { setBusy(false) }
  }
  const set = (l, f, x) => setV({ ...v, [k(l)]: { ...v[k(l)], [f]: x } })
  return (
    <div>
      <p className="muted small">Change what was on hand or the actual order. TO ORDER is worked out again from the PAR. Every change is saved with your name and the time.</p>
      <div className="scroll"><table className="grid pltable"><thead><tr><th className="left">Item</th><th>Unit</th><th>PAR</th><th>On hand</th><th>To order</th><th>Actual order</th></tr></thead>
        <tbody>{vendors.map((vd) => <React.Fragment key={vd}>
          <tr className="invvrow"><td className="left" colSpan={6}>{vd}</td></tr>
          {sorted.filter((l) => l.vendor === vd).map((l) => { const x = v[k(l)], oh = num(x.oh); return (
            <tr key={l.item} className={changed.includes(l) ? 'invedited' : ''}><td className="left">{l.item}</td><td>{l.unit}</td><td>{Number(l.par)}</td>
              <td><input className="num sm" type="number" min="0" step="any" value={x.oh} onChange={(e) => set(l, 'oh', e.target.value)} /></td>
              <td>{oh == null ? '—' : Math.max(0, Math.ceil(Number(l.par || 0) - oh))}</td>
              <td><input className="num sm" type="number" min="0" step="any" value={x.ao} placeholder="—" onChange={(e) => set(l, 'ao', e.target.value)} /></td></tr>) })}
        </React.Fragment>)}</tbody></table></div>
      <div className="plcardfoot"><span className="muted small" style={{ marginRight: 'auto' }}>{changed.length} item(s) changed</span>
        <button className="small" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="small" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button></div>
    </div>)
}

function InvDetail({ ls, rank, order }) {
  const pos = (l) => rank[l.vendor + '|' + l.item] ?? 99999
  const sorted = [...ls].sort((a, b) => pos(a) - pos(b) || a.item.localeCompare(b.item))
  const vendors = [...new Set(sorted.map((l) => l.vendor))]
  const ordV = [...new Set(sorted.filter((l) => order.some((o) => o.vendor === l.vendor && o.item === l.item)).map((l) => l.vendor))]
  const qtyOf = (l) => (l.actual_order != null ? Number(l.actual_order) : Number(l.to_order || 0))
  return (
    <div className="invcols">
      <div>
        <div className="invsec">Order</div>
        {!order.length ? <p className="muted small">Nothing to order.</p>
          : <table className="grid pltable"><thead><tr><th className="left">Item</th><th>Qty</th></tr></thead>
            <tbody>{ordV.map((v) => <React.Fragment key={v}>
              <tr className="invvrow"><td className="left" colSpan={2}>{v}</td></tr>
              {sorted.filter((l) => l.vendor === v && l.ordered !== false && qtyOf(l) > 0).map((l) => <tr key={l.item}><td className="left">{l.item}</td><td className="strong">{qtyOf(l)} {l.unit}</td></tr>)}
            </React.Fragment>)}</tbody></table>}
      </div>
      <div>
        <div className="invsec">Full count</div>
        <table className="grid pltable"><thead><tr><th className="left">Item</th><th>Unit</th><th>PAR</th><th>On hand</th><th>To order</th><th>Actual</th></tr></thead>
          <tbody>{vendors.map((v) => { const g = sorted.filter((l) => l.vendor === v); const only = g.every((l) => l.ordered === false); return <React.Fragment key={v}>
            <tr className="invvrow"><td className="left" colSpan={6}>{v}{only ? <span className="muted small"> · count only</span> : null}</td></tr>
            {g.map((l) => <tr key={l.item} className={l.ordered === false ? 'noord' : ''}><td className="left">{l.item}</td><td>{l.unit}</td><td>{Number(l.par)}</td><td>{l.on_hand ?? '—'}</td>
              <td className={l.ordered !== false && Number(l.to_order) > 0 ? 'strong' : ''}>{l.to_order ?? '—'}</td><td>{l.actual_order ?? ''}</td></tr>)}
          </React.Fragment> })}</tbody></table>
      </div>
    </div>)
}

function OrderByVendor({ lines }) {
  const vend = [...new Set(lines.map((l) => l.vendor))]
  return vend.map((vn) => (
    <div key={vn} className="invorder">
      <b>{vn}</b>
      <ul>{lines.filter((l) => l.vendor === vn).map((l) => <li key={l.name}><span>{l.name}</span><b>{l.qty} {l.unit}</b></li>)}</ul>
    </div>))
}

// ---------- History of counts and orders ----------
function History({ ref_, role, myStore }) {
  const [rows, setRows] = useState(null)
  const [store, setStore] = useState(myStore || '')
  const [period, setPeriod] = useState('all')   // all | thisweek | lastweek | thismonth | lastmonth | custom
  const [cFrom, setCFrom] = useState('')
  const [cTo, setCTo] = useState('')
  const [open, setOpen] = useState(null)
  const [lines, setLines] = useState({})
  const [err, setErr] = useState('')
  const [rank, setRank] = useState({})   // "vendor|item" -> catalog position, to show lines in count order
  const [editing, setEditing] = useState(null)
  async function del(s) {
    if (!await ask.confirm(`Delete the count ${s.code} (${s.store_code}, ${fmt(s.created_at)})? Its order and every line go too. This can't be undone.`)) return
    try { check(await sb.from('inv_submissions').delete().eq('id', s.id)); setRows(rows.filter((x) => x.id !== s.id)) } catch (e) { ask.alert(e.message) }
  }
  useEffect(() => { sb.from('inv_items').select('vendor,name,sort,id').order('sort').order('id').then((r) => { if (!r.error) setRank(Object.fromEntries(r.data.map((x, k) => [x.vendor + '|' + x.name, k]))) }) }, [])
  useEffect(() => {
    let live = true
    ;(async () => {
      try {
        setRows(null)
        let q = sb.from('inv_submissions').select('*').order('created_at', { ascending: false }).limit(1000)
        if (store) q = q.eq('store_code', store)
        const [a, b] = periodRange(period, cFrom, cTo)
        if (a) q = q.gte('created_at', tzMid(a).toISOString())
        if (b) q = q.lt('created_at', tzMid(addDay(b, 1)).toISOString())
        const r = check(await q)
        if (live) setRows(r)
      } catch (e) { if (live) setErr(e.message) }
    })()
    return () => { live = false }
  }, [store, period, cFrom, cTo])
  async function toggle(s) {
    if (open === s.id) return setOpen(null)
    setOpen(s.id)
    if (!lines[s.id]) {
      try { setLines({ ...lines, [s.id]: check(await sb.from('inv_lines').select('*').eq('submission_id', s.id)) }) } catch (e) { setErr(e.message) }
    }
  }
  const storeName = (c) => ref_.stores.find((s) => s.code === c)?.name || c
  return (
    <section>
      <h2>History</h2>
      <div className="row filters">
        {role !== 'store' && <label>Store<select value={store} onChange={(e) => setStore(e.target.value)}>
          <option value="">All stores</option>
          {ref_.stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>}
        <label>Period<select value={period} onChange={(e) => setPeriod(e.target.value)}>
          <option value="all">All counts</option><option value="thisweek">This week</option><option value="lastweek">Last week</option><option value="thismonth">This month</option><option value="lastmonth">Last month</option><option value="custom">Custom dates</option></select></label>
        {period === 'custom' && <><label>From<input type="date" value={cFrom} onChange={(e) => setCFrom(e.target.value)} /></label>
          <label>To<input type="date" value={cTo} onChange={(e) => setCTo(e.target.value)} /></label></>}
        {rows && <span className="muted small">{rows.length} count(s){period !== 'all' && periodRange(period, cFrom, cTo)[0] ? ' · ' + rangeLabel(...periodRange(period, cFrom, cTo)) : ''}</span>}
      </div>
      {err && <p className="error">{err}</p>}
      {!rows && !err && <p className="muted">Loading…</p>}
      {rows && !rows.length && <p className="muted">No counts in this period.</p>}
      {rows && rows.map((s) => {
        const ls = lines[s.id]
        const order = ls ? ls.filter((l) => l.ordered !== false).map((l) => ({ ...l, name: l.item, qty: l.actual_order != null ? Number(l.actual_order) : Number(l.to_order || 0) })).filter((l) => l.qty > 0) : null
        return (
          <div key={s.id} className="plcard invsub">
            <div className="plcardhead"><div><h3>{s.store_code} · {storeName(s.store_code)}</h3><span className="small">{fmt(s.created_at)} · by {s.manager}{s.edited_at ? ` · edited ${fmt(s.edited_at)} by ${s.edited_by}` : ''}</span></div></div>
            <div className="invsubbar"><span className="muted small">{s.code}</span>
              <span className="invsubbtns">
                {role === 'admin' && open === s.id && ls && editing !== s.id && <button className="small" onClick={() => setEditing(s.id)}>Edit</button>}
                {role === 'admin' && <button className="small" onClick={() => del(s)}>Delete</button>}
                <button className="small" onClick={() => { setEditing(null); toggle(s) }} aria-expanded={open === s.id}>{open === s.id ? 'Hide' : 'Show order and count'}</button></span></div>
            {open === s.id && <div className="invdetail">
              {!ls ? <p className="muted">Loading…</p> : editing === s.id
                ? <EditCount s={s} ls={ls} rank={rank} onCancel={() => setEditing(null)} onSaved={(fresh, sub) => { setLines({ ...lines, [s.id]: fresh }); setRows(rows.map((x) => x.id === s.id ? { ...x, ...sub } : x)); setEditing(null) }} />
                : <InvDetail ls={ls} rank={rank} order={order} />}
            </div>}
          </div>)
      })}
    </section>
  )
}

// ---------- Inventory Status: every store's last count against PAR ----------
const daysAgo = (ts) => Math.max(0, Math.round((tzMid(todayCT()) - tzMid(new Date(ts).toLocaleDateString('en-CA', { timeZone: TZ }))) / 864e5))
function Status({ ref_, role, myStore }) {
  const [data, setData] = useState(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState(null)
  const [all, setAll] = useState(false)
  const [rank, setRank] = useState({})
  useEffect(() => {
    ;(async () => {
      try {
        const it = check(await sb.from('inv_items').select('vendor,name,sort,id').order('sort').order('id'))
        setRank(Object.fromEntries(it.map((x, k) => [x.vendor + '|' + x.name, k])))
        let q = sb.from('inv_submissions').select('*').order('created_at', { ascending: false }).limit(1000)
        if (role === 'store') q = q.eq('store_code', myStore)
        const subs = check(await q), last = {}, count = {}
        for (const x of subs) { if (!last[x.store_code]) last[x.store_code] = x; count[x.store_code] = (count[x.store_code] || 0) + 1 }
        const ids = Object.values(last).map((x) => x.id), lines = []
        for (let i = 0; ids.length && i < 20; i++) { const r = check(await sb.from('inv_lines').select('*').in('submission_id', ids).order('submission_id').order('vendor').order('item').range(i * 1000, i * 1000 + 999)); lines.push(...r); if (r.length < 1000) break }
        const by = {}; lines.forEach((l) => (by[l.submission_id] ||= []).push(l))
        setData({ last, count, by })
      } catch (e) { setErr(e.message) }
    })()
  }, [role, myStore])
  if (err) return <p className="error">{err}</p>
  if (!data) return <p className="muted">Loading…</p>
  const stores = ref_.stores.filter((s) => s.active !== false && (role !== 'store' || s.code === myStore))
  const low = (l) => l.par != null && Number(l.par) > 0 && l.on_hand != null && Number(l.on_hand) < Number(l.par)
  const out = (l) => l.on_hand != null && Number(l.on_hand) === 0 && Number(l.par || 0) > 0
  const info = stores.map((s) => { const x = data.last[s.code]; const ls = x ? data.by[x.id] || [] : []; return { s, x, ls, low: ls.filter(low), out: ls.filter(out), d: x ? daysAgo(x.created_at) : null } })
  const age = (d) => d == null ? 'even' : d > 7 ? 'bad' : d > 3 ? 'warn' : 'ok'
  const sortL = (a, b) => (rank[a.vendor + '|' + a.item] ?? 1e9) - (rank[b.vendor + '|' + b.item] ?? 1e9)
  return (
    <section>
      <h2>Inventory Status</h2>
      <p className="muted">{role === 'store' ? 'Your store’s last count against its PAR.' : 'Each store’s last count against its PAR.'} Red: below PAR. Counts older than a week are marked.</p>
      <div className="plcard">
        <div className="plcardhead"><div><h3>Inventory Summary</h3><span className="small">{role === 'store' ? `${myStore} · ${ref_.stores.find((x) => x.code === myStore)?.name || ''} · your last count` : 'All stores · last count of each store'}</span></div></div>
        <div className="scroll"><table className="grid pltable">
          <thead><tr><th className="left">Store</th><th className="left">Last count</th><th>Days ago</th><th>Items</th><th>Below PAR</th><th>Out</th><th></th></tr></thead>
          <tbody>{info.map(({ s, x, ls, low: lo, out: ou, d }) => (
            <tr key={s.code}>
              <td className="left"><b>{s.code}</b> · {s.name}</td>
              <td className="left">{x ? <>{fmt(x.created_at)}<div className="muted small">by {x.manager} · {data.count[s.code]} count(s) in all</div></> : <span className="muted">No counts yet</span>}</td>
              <td>{x ? <span className={'spill ' + age(d)}>{d === 0 ? 'Today' : d === 1 ? '1 day' : d + ' days'}</span> : '—'}</td>
              <td>{x ? ls.length : '—'}</td>
              <td>{x ? <span className={'spill ' + (lo.length ? 'bad' : 'ok')}>{lo.length}</span> : '—'}</td>
              <td>{x ? (ou.length ? <b className="error">{ou.length}</b> : 0) : '—'}</td>
              <td>{x && <button className="small" onClick={() => setOpen(open === s.code ? null : s.code)} aria-expanded={open === s.code}>{open === s.code ? 'Hide' : 'Show items'}</button>}</td>
            </tr>))}</tbody>
        </table></div>
      </div>
      {info.filter((r) => r.x && (open === r.s.code || role === 'store')).map(({ s, x, ls, low: lo }) => {
        const shown = (all ? ls : lo).slice().sort(sortL)
        const vendors = [...new Set(shown.map((l) => l.vendor))]
        return (
          <div key={s.code} className="plcard">
            <div className="plcardhead"><div><h3>Last Count Details</h3><span className="small">{s.code} · {s.name} · counted {fmt(x.created_at)} by {x.manager} · {lo.length} below PAR</span></div></div>
            <div className="invsubbar"><span className="muted small">{x.code}</span>
              <label className="check small"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show every item</label></div>
            <div className="scroll">{!shown.length ? <p className="muted">Everything is at or above PAR.</p> : <table className="grid pltable">
              <thead><tr><th className="left">Item</th><th>On hand</th><th>PAR</th><th>Short</th></tr></thead>
              <tbody>{vendors.map((v) => <React.Fragment key={v}>
                <tr className="invvrow"><td className="left" colSpan={4}><b>{v}</b></td></tr>
                {shown.filter((l) => l.vendor === v).map((l) => { const short = low(l) ? Number(l.par) - Number(l.on_hand) : 0; return (
                  <tr key={l.vendor + l.item} className={short ? 'invlow' : ''}>
                    <td className="left">{l.item}{l.unit ? <span className="muted small"> · {l.unit}</span> : ''}</td>
                    <td>{l.on_hand ?? '—'}</td><td>{l.par ?? '—'}</td>
                    <td>{short ? <b>{Math.round(short * 100) / 100}</b> : <span className="muted">—</span>}</td>
                  </tr>) })}
              </React.Fragment>)}</tbody>
            </table>}</div>
          </div>)
      })}
    </section>
  )
}

// ---------- Settings: items and PARs ----------
function Settings({ ref_ }) {
  const [tab, setTab] = useState('items')
  const [cat, setCat] = useState(null)
  const [err, setErr] = useState('')
  const reload = () => loadCatalog(null).then(setCat).catch((e) => setErr(e.message))
  useEffect(() => { reload() }, [])
  return (
    <section>
      <div className="row">
        <h2 className="settingstitle"><Icon name="settings" size={24} /> Settings</h2>
        <div className="seg">{[['items', 'Items & vendors'], ['pars', 'Store PARs']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      </div>
      {err && <p className="error">{err}</p>}
      {!cat && !err && <p className="muted">Loading…</p>}
      {cat && tab === 'items' && <Items cat={cat} reload={reload} />}
      {cat && tab === 'pars' && <Pars cat={cat} ref_={ref_} reload={reload} />}
    </section>
  )
}

function Items({ cat, reload }) {
  const [rows, setRows] = useState(() => cat.items.map((i) => ({ ...i })))
  const [m, setM] = useState(null)
  const [fv, setFv] = useState('')
  const vendors = vendorsOf(rows.filter((r) => r.vendor))
  const upd = (i, k, val) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: val } : r)))
  async function save() {
    try {
      for (const r of rows) {
        const row = { vendor: (r.vendor || '').trim(), name: (r.name || '').trim(), unit: r.unit, active: r.active, sort: Number(r.sort) || 0 }
        if (!row.vendor || !row.name) continue
        if (r.id) check(await sb.from('inv_items').update(row).eq('id', r.id))
        else check(await sb.from('inv_items').insert(row))
      }
      await reload(); setM({ ok: 'Items saved' })
    } catch (e) { setM({ err: e.message }) }
  }
  const shown = rows.map((r, i) => [r, i]).filter(([r]) => !fv || r.vendor === fv || !r.id)
  return (
    <>
      <p className="muted small"><CardHelp title="Items & vendors" items={[["Vendor", "Who the item is ordered from. The count makes one order per vendor."], ["Order (#)", "Items show on the count screen in this order, grouped by vendor."], ["Unit", "How the item is counted and ordered, for example case or bag."], ["Active", "Off: the item no longer shows in the counts. Its history stays."]]} /> Items are grouped by vendor on the count screen, in this order. Turn an item off to hide it from the counts without losing its history.</p>
      <div className="row filters"><label>Vendor<select value={fv} onChange={(e) => setFv(e.target.value)}><option value="">All vendors</option>{vendors.map((v) => <option key={v}>{v}</option>)}</select></label>
        <span className="muted small">{rows.filter((r) => r.active).length} active items · {vendors.length} vendors</span></div>
      <datalist id="invvendors">{vendors.map((v) => <option key={v} value={v} />)}</datalist>
      <div className="scroll"><table className="grid">
        <thead><tr><th>#</th><th className="left">Vendor</th><th className="left">Item</th><th>Unit</th><th>Active</th></tr></thead>
        <tbody>{shown.map(([r, i]) => (
          <tr key={r.id || 'n' + i}>
            <td><input className="num sm" type="number" value={r.sort} onChange={(e) => upd(i, 'sort', e.target.value)} /></td>
            <td className="left"><input list="invvendors" value={r.vendor} onChange={(e) => upd(i, 'vendor', e.target.value)} /></td>
            <td className="left"><input value={r.name} onChange={(e) => upd(i, 'name', e.target.value)} /></td>
            <td><select value={r.unit} onChange={(e) => upd(i, 'unit', e.target.value)}>{[...new Set([...UNITS, r.unit])].map((u) => <option key={u}>{u}</option>)}</select></td>
            <td><input type="checkbox" checked={r.active} onChange={(e) => upd(i, 'active', e.target.checked)} /></td>
          </tr>))}</tbody>
      </table></div>
      <div className="actions">
        <button onClick={() => setRows([...rows, { vendor: fv || '', name: '', unit: 'CS', active: true, sort: Math.max(0, ...rows.map((r) => Number(r.sort) || 0)) + 1 }])}>+ Add item</button>
        <button className="primary" onClick={save}>Save items</button>
      </div>
      {m && <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p>}
    </>
  )
}

function Pars({ cat, ref_, reload }) {
  const stores = ref_.stores.filter((s) => s.active)
  const items = cat.items.filter((i) => i.active)
  const key = (s, i) => s + '|' + i
  const [v, setV] = useState(() => Object.fromEntries(cat.pars.map((p) => [key(p.store_code, p.item_id), Number(p.par)])))
  const [fv, setFv] = useState('')
  const [m, setM] = useState(null)
  async function save() {
    try {
      const rows = stores.flatMap((s) => items.map((i) => ({ store_code: s.code, item_id: i.id, par: Number(v[key(s.code, i.id)]) || 0 })))
      for (let k = 0; k < rows.length; k += 500) check(await sb.from('inv_pars').upsert(rows.slice(k, k + 500)))
      await reload(); setM({ ok: 'PARs saved' })
    } catch (e) { setM({ err: e.message }) }
  }
  const vendors = vendorsOf(items)
  return (
    <>
      <p className="muted small"><CardHelp title="Store PARs" items={[["PAR", "How much of the item each store should have after its order arrives. The order is the PAR minus what was counted."], ["Empty", "The item is not kept in that store."]]} /> The quantity each store should have on the shelf after an order arrives, in the item’s unit.</p>
      <div className="row filters"><label>Vendor<select value={fv} onChange={(e) => setFv(e.target.value)}><option value="">All vendors</option>{vendors.map((x) => <option key={x}>{x}</option>)}</select></label></div>
      <div className="scroll"><table className="grid matrix">
        <thead><tr><th className="left">Item</th><th>Unit</th>{stores.map((s) => <th key={s.code} title={s.name}>{s.code}</th>)}</tr></thead>
        <tbody>{vendors.filter((x) => !fv || x === fv).map((vend) => (
          <React.Fragment key={vend}>
            <tr className="invvrow"><td className="left" colSpan={stores.length + 2}><b>{vend}</b></td></tr>
            {items.filter((i) => i.vendor === vend).map((i) => (
              <tr key={i.id}><td className="left strong">{i.name}</td><td>{i.unit}</td>
                {stores.map((s) => <td key={s.code}><input className="num sm" type="number" min="0" step="0.5" value={v[key(s.code, i.id)] ?? ''} onChange={(e) => setV({ ...v, [key(s.code, i.id)]: e.target.value })} /></td>)}</tr>))}
          </React.Fragment>))}</tbody>
      </table></div>
      <div className="actions"><button className="primary" onClick={save}>Save PARs</button></div>
      {m && <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p>}
    </>
  )
}
