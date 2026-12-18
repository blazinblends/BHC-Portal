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
          {[['pars', 'Store PARs'], ['products', 'Products'], ['stores', 'Stores'], ['cost', 'Ingredient Cost'], ...(ro ? [] : [['users', 'Users']])].map(([k, l]) => (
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

function Users({ ref_ }) {
  const [rows, setRows] = useState(null)
  const [accts, setAccts] = useState({})
  const [m, setM] = useState(null)
  const load = async () => {
    const a = await sb.rpc('admin_accounts')
    if (!a.error) setAccts(Object.fromEntries(a.data.map((x) => [x.email, x])))
    return loadUsers()
  }
  const loadUsers = async () => setRows(check(await sb.from('app_users').select('*').order('store_code', { nullsFirst: true }).order('email')).map((r) => ({ ...r, _orig: r.email })))
  useEffect(() => { load() }, [])
  if (!rows) return <p className="muted">Loading…</p>
  const upd = (i, k, val) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: val } : r)))
  async function reset(r) {
    const temp = 'Bhc-' + Math.floor(1000 + Math.random() * 9000) + '-' + Math.random().toString(36).slice(2, 6)
    const pw = prompt(`New temporary password for ${r.email}:\n(at least 8 characters — give it to the person, they can change it after signing in)`, temp)
    if (pw === null) return
    try {
      check(await sb.rpc('admin_set_password', { p_email: r.email, p_password: pw }))
      setM({ ok: `Password for ${r.email} is now:  ${pw}  — they can change it with "Change password" after signing in.` })
    } catch (e) { setM({ err: e.message }) }
  }
  async function save() {
    try {
      const clean = rows.filter((r) => r.email.trim()).map((r) => ({
        email: r.email.trim().toLowerCase(), name: r.name || null, store_code: r.store_code || null,
        is_production: !!r.is_production, is_admin: !!r.is_admin, is_viewer: !!r.is_viewer, is_driver: !!r.is_driver, active: !!r.active }))
      check(await sb.from('app_users').upsert(clean))
      setM({ ok: 'Users saved — new people can now open the portal and choose "First time here? Create your password".' }); load()
    } catch (e) { setM({ err: e.message }) }
  }
  return (
    <>
      <div className="scroll"><table className="grid">
        <thead><tr><th className="left">E-mail</th><th className="left">Name</th><th>Store</th><th>Chief of Production</th><th>Driver</th><th>Admin</th><th>View only</th><th>Active</th><th className="left">Account</th><th></th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td className="left"><input value={r.email} disabled={!!r._orig} onChange={(e) => upd(i, 'email', e.target.value)} /></td>
              <td className="left"><input value={r.name || ''} onChange={(e) => upd(i, 'name', e.target.value)} /></td>
              <td><select value={r.store_code || ''} onChange={(e) => upd(i, 'store_code', e.target.value)}>
                <option value="">—</option>{ref_.stores.map((s) => <option key={s.code} value={s.code}>{s.code}</option>)}</select></td>
              <td><input type="checkbox" checked={!!r.is_production} onChange={(e) => upd(i, 'is_production', e.target.checked)} /></td>
              <td><input type="checkbox" checked={!!r.is_driver} onChange={(e) => upd(i, 'is_driver', e.target.checked)} /></td>
              <td><input type="checkbox" checked={!!r.is_admin} onChange={(e) => upd(i, 'is_admin', e.target.checked)} /></td>
              <td><input type="checkbox" checked={!!r.is_viewer} onChange={(e) => upd(i, 'is_viewer', e.target.checked)} /></td>
              <td><input type="checkbox" checked={!!r.active} onChange={(e) => upd(i, 'active', e.target.checked)} /></td>
              <td className="left small">{accts[r.email]
                ? <span><Icon name="done" size={14} /> Created{accts[r.email].last_sign_in_at ? <span className="muted"><br />last in {fmt(accts[r.email].last_sign_in_at)}</span> : ''}</span>
                : <span className="muted">Not yet</span>}</td>
              <td>{accts[r.email] && <button className="small" onClick={() => reset(r)}><Icon name="key" /> Reset password</button>}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <div className="actions">
        <button onClick={() => setRows([...rows, { email: '', name: '', store_code: '', is_production: false, is_admin: false, is_viewer: false, is_driver: false, active: true }])}>+ Add user</button>
        <button className="primary" onClick={save}>Save users</button>
      </div>
      <p className="muted small">Store = the store this person orders for. Chief of Production = Order Board, To Prepare, Production List and Production Stock; marks orders Prepared and Shipped. Driver = only "My Deliveries"; marks orders Delivered. Admin = everything, including cancel / edit / close and this page. View only = sees everything except this user list, and cannot change anything — for owners.</p>
      <Msg m={m} />
    </>
  )
}
