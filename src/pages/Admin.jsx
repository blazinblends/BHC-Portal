import Icon from '../Icon.jsx'
import React, { useEffect, useState } from 'react'
import { sb, check, fmt } from '../lib.js'
import IngredientCost from './IngredientCost.jsx'

export default function Admin({ ref_, reloadRef, ro }) {
  const [tab, setTab] = useState('pars')
  return (
    <section>
      <div className="row">
        <h2>Admin</h2>
        <div className="seg">
          {[['pars', 'Store PARs'], ['products', 'Products'], ['stores', 'Stores'], ['cost', 'Ingredient Cost'], ...(ro ? [] : [['users', 'People']])].map(([k, l]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
      </div>
      <fieldset disabled={ro} className={'plain' + (ro ? ' ro' : '')}>
      {tab === 'pars' && <Pars ref_={ref_} reloadRef={reloadRef} />}
      {tab === 'products' && <Products ref_={ref_} reloadRef={reloadRef} />}
      {tab === 'stores' && <Stores ref_={ref_} reloadRef={reloadRef} />}
      {tab === 'users' && !ro && <Users ref_={ref_} />}
      </fieldset>
      {tab === 'cost' && <IngredientCost ref_={ref_} ro={ro} reloadRef={reloadRef} />}
    </section>
  )
}

const Msg = ({ m }) => (m ? <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p> : null)

function Pars({ ref_, reloadRef }) {
  const stores = ref_.stores.filter((s) => s.active)
  const products = ref_.products.filter((p) => p.active)
  const key = (s, p) => s + '|' + p
  const [v, setV] = useState(() => Object.fromEntries(ref_.pars.map((x) => [key(x.store_code, x.product_id), x.par])))
  const [m, setM] = useState(null)
  async function save() {
    try {
      const rows = stores.flatMap((s) => products.map((p) => ({ store_code: s.code, product_id: p.id, par: Number(v[key(s.code, p.id)]) || 0 })))
      check(await sb.from('store_pars').upsert(rows))
      await reloadRef(); setM({ ok: 'PARs saved' })
    } catch (e) { setM({ err: e.message }) }
  }
  return (
    <>
      <div className="scroll">
        <table className="grid matrix">
          <thead><tr><th className="left">Product</th>{stores.map((s) => <th key={s.code} title={s.name}>{s.code}</th>)}</tr></thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id}><td className="left strong">{p.name}</td>
                {stores.map((s) => (
                  <td key={s.code}><input className="num sm" type="number" min="0" value={v[key(s.code, p.id)] ?? ''} onChange={(e) => setV({ ...v, [key(s.code, p.id)]: e.target.value })} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="actions"><button className="primary" onClick={save}>Save PARs</button></div>
      <Msg m={m} />
    </>
  )
}

function Products({ ref_, reloadRef }) {
  const [rows, setRows] = useState(() => ref_.products.map((p) => ({ ...p })))
  const [m, setM] = useState(null)
  const upd = (i, k, val) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: val } : r)))
  async function save() {
    try {
      for (const r of rows) {
        const row = { name: r.name.trim(), unit: r.unit, category: r.category, sort: Number(r.sort) || 0, active: r.active, westlake_par: Number(r.westlake_par) || 0 }
        if (!row.name) continue
        if (r.id) check(await sb.from('products').update(row).eq('id', r.id))
        else check(await sb.from('products').insert(row))
      }
      await reloadRef(); setM({ ok: 'Products saved' })
    } catch (e) { setM({ err: e.message }) }
  }
  return (
    <>
      <div className="scroll"><table className="grid">
        <thead><tr><th>#</th><th className="left">Product</th><th>Category</th><th>Unit</th><th>Production PAR</th><th>Active</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id || 'n' + i}>
              <td><input className="num sm" type="number" value={r.sort} onChange={(e) => upd(i, 'sort', e.target.value)} /></td>
              <td className="left"><input value={r.name} onChange={(e) => upd(i, 'name', e.target.value)} /></td>
              <td><select value={r.category} onChange={(e) => upd(i, 'category', e.target.value)}><option>Seasoning</option><option>Sauce</option></select></td>
              <td><select value={r.unit} onChange={(e) => upd(i, 'unit', e.target.value)}><option>Bag</option><option>Bucket</option></select></td>
              <td><input className="num sm" type="number" min="0" value={r.westlake_par} onChange={(e) => upd(i, 'westlake_par', e.target.value)} /></td>
              <td><input type="checkbox" checked={r.active} onChange={(e) => upd(i, 'active', e.target.checked)} /></td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <div className="actions">
        <button onClick={() => setRows([...rows, { name: '', unit: 'Bag', category: 'Seasoning', sort: rows.length + 1, active: true, westlake_par: 0 }])}>+ Add product</button>
        <button className="primary" onClick={save}>Save products</button>
      </div>
      <Msg m={m} />
    </>
  )
}

function Stores({ ref_, reloadRef }) {
  const [rows, setRows] = useState(() => ref_.stores.map((s) => ({ ...s, _new: false })))
  const [m, setM] = useState(null)
  const upd = (i, k, val) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: val } : r)))
  async function save() {
    try {
      const clean = rows.filter((r) => r.code.trim()).map((r) => ({ code: r.code.trim().toUpperCase(), name: r.name.trim(), active: r.active, sort: Number(r.sort) || 0 }))
      check(await sb.from('stores').upsert(clean))
      await reloadRef(); setM({ ok: 'Stores saved' })
    } catch (e) { setM({ err: e.message }) }
  }
  return (
    <>
      <div className="scroll"><table className="grid">
        <thead><tr><th>#</th><th>Code</th><th className="left">Store name</th><th>Active</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td><input className="num sm" type="number" value={r.sort} onChange={(e) => upd(i, 'sort', e.target.value)} /></td>
              <td><input className="sm" value={r.code} disabled={!r._new} onChange={(e) => upd(i, 'code', e.target.value)} /></td>
              <td className="left"><input value={r.name} onChange={(e) => upd(i, 'name', e.target.value)} /></td>
              <td><input type="checkbox" checked={r.active} onChange={(e) => upd(i, 'active', e.target.checked)} /></td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <div className="actions">
        <button onClick={() => setRows([...rows, { code: '', name: '', active: true, sort: rows.length + 1, _new: true }])}>+ Add store</button>
        <button className="primary" onClick={save}>Save stores</button>
      </div>
      <p className="muted small">After adding a store, set its PARs in "Store PARs" and add its manager in "Users".</p>
      <Msg m={m} />
    </>
  )
}

// read-only: roles are set by the master account in the Workspace → Users & Permissions
function Users({ ref_ }) {
  const [rows, setRows] = useState(null)
  const [q, setQ] = useState('')
  useEffect(() => { (async () => {
    const [u, g] = await Promise.all([sb.from('app_users').select('*').order('store_code', { nullsFirst: true }).order('name'), sb.from('user_modules').select('email').eq('module_key', 'production')])
    const inMod = new Set(check(g).map((x) => x.email))
    setRows(check(u).filter((r) => inMod.has(r.email) || r.is_ws_admin))
  })() }, [])
  if (!rows) return <p className="muted">Loading…</p>
  const storeName = (c) => ref_.stores.find((s) => s.code === c)?.name || ''
  const role = (r) => r.is_ws_admin ? 'Master account' : r.is_admin ? 'Admin' : r.is_production ? 'Chief of Production' : r.is_driver ? 'Driver' : r.is_viewer ? 'Viewer'
    : r.store_code ? `Store Manager · ${r.store_code} ${storeName(r.store_code)}` : 'No role'
  const shown = rows.filter((r) => !q || `${r.name} ${r.email} ${r.store_code || ''}`.toLowerCase().includes(q.toLowerCase()))
  return (
    <>
      <p className="muted">Who works in Production &amp; Logistics and their role. People and roles are set by the master account in the desktop menu → Users &amp; Permissions.</p>
      <div className="row listtools"><label className="searchbox"><Icon name="search" size={18} /><input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" aria-label="Search people" /></label></div>
      <div className="scroll"><table className="grid">
        <thead><tr><th className="left">Person</th><th className="left">Role</th></tr></thead>
        <tbody>{shown.map((r) => (
          <tr key={r.email} className={r.active ? '' : 'inactive'}>
            <td className="left"><b>{r.name || r.email}</b><div className="muted small">{r.email}{r.active ? '' : ' · inactive'}</div></td>
            <td className="left"><span className="role">{role(r)}</span></td>
          </tr>))}</tbody>
      </table></div>
    </>
  )
}
