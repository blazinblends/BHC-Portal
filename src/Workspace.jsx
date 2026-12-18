import { ask } from './dialog.jsx'
// BHC Workspace: the desktop of modules, the side menu, and who sees which module.
import React, { useEffect, useState } from 'react'
import Icon from './Icon.jsx'
import { sb, check } from './lib.js'
import ModuleArt, { hasArt } from './ModuleArt.jsx'

// where each module opens (its first page is chosen by the module itself)
const MENU_ICON = { production: 'truck', evaluations: 'clipboard' }
export const MODULE_HOME = { production: '#prod', evaluations: '#eval' }
// fallback when the workspace tables are not there yet
export const FALLBACK_MODULES = [{ key: 'production', name: 'Production & Logistics', description: 'Spice & sauce orders, production list, stock and ingredient cost', icon: 'box', sort: 1, active: true }]

export async function loadWorkspace(email) {
  const [m, um] = await Promise.all([
    sb.from('modules').select('*').eq('active', true).order('sort'),
    sb.from('user_modules').select('module_key').eq('email', email),
  ])
  if (m.error || um.error) return { modules: FALLBACK_MODULES, mine: ['production'], ready: false }
  return { modules: m.data, mine: um.data.map((x) => x.module_key), ready: true }
}

export function Desktop({ me, ws }) {
  const mods = ws.modules.filter((m) => ws.mine.includes(m.key))
  const first = (me.name || '').split(/[\s/]/)[0]
  return (
    <section className="desktop">
      <h2>{first ? `Hi, ${first}` : 'Welcome'}</h2>
      <p className="muted">Choose where you want to work.</p>
      {!mods.length && <p className="notice">You don't have access to any module yet. Ask management to give you access.</p>}
      <div className="tiles">
        {mods.map((m) => (
          <a key={m.key} className="tile" href={MODULE_HOME[m.key] || '#home'}>
            <span className="tileicon">{hasArt(m.key) ? <ModuleArt name={m.key} size={58} /> : <Icon name={m.icon || 'grid'} size={38} />}</span>
            <span className="tilename">{m.name}</span>
            {m.description && <span className="tiledesc">{m.description}</span>}
          </a>
        ))}
      </div>
    </section>
  )
}

export function Menu({ open, onClose, me, ws, current, onPassword }) {
  useEffect(() => {
    if (!open) return
    const f = (e) => e.key === 'Escape' && onClose()
    addEventListener('keydown', f); return () => removeEventListener('keydown', f)
  }, [open])
  if (!open) return null
  const mods = ws.modules.filter((m) => ws.mine.includes(m.key))
  const go = () => onClose()
  return (
    <div className="menuwrap" onClick={onClose}>
      <nav className="drawer" aria-label="Workspace menu" onClick={(e) => e.stopPropagation()}>
        <div className="drawertop">
          <img src="/logo.png" alt="" />
          <button className="iconbtn" onClick={onClose} aria-label="Close menu"><Icon name="x" size={20} /></button>
        </div>
        <a href="#home" onClick={go} className={current === 'home' ? 'on' : ''}><Icon name="grid" size={18} /> Desktop</a>
        <div className="drawerlabel">MODULES</div>
        {mods.map((m) => <a key={m.key} href={MODULE_HOME[m.key] || '#home'} onClick={go} className={current === m.key ? 'on' : ''}><Icon name={MENU_ICON[m.key] || m.icon || 'grid'} size={18} /> {m.name}</a>)}
        <div className="drawerlabel">SETTINGS</div>
        {me.is_ws_admin && <a href="#workspace" onClick={go} className={current === 'workspace' ? 'on' : ''}><Icon name="users" size={18} /> Users &amp; Access</a>}
        <button className="drawerbtn" onClick={() => { onClose(); onPassword() }}><Icon name="lock" size={18} /> Change password</button>
        <div className="drawerfill" />
        <div className="drawerwho"><b>{me.name || me.email}</b><span className="muted small">{me.email}</span></div>
        <button className="drawerbtn" onClick={() => { location.hash = '#home'; sb.auth.signOut() }}><Icon name="logout" size={18} /> Sign out</button>
      </nav>
    </div>
  )
}

// workspace admin: add people, choose their modules, activate/deactivate, reset passwords
export function Access({ ws, reloadWs, ref_ }) {
  const [users, setUsers] = useState(null)
  const [grants, setGrants] = useState([])
  const [accts, setAccts] = useState({})
  const [q, setQ] = useState('')
  const [adding, setAdding] = useState(null)
  const [edit, setEdit] = useState({})
  const [m, setM] = useState(null)
  const load = async () => {
    try {
      const [u, g, a] = await Promise.all([sb.from('app_users').select('*').order('name'), sb.from('user_modules').select('*'), sb.rpc('admin_accounts')])
      setUsers(check(u)); setGrants(check(g)); if (!a.error) setAccts(Object.fromEntries(a.data.map((x) => [x.email, x])))
    } catch (e) { setM({ err: e.message }) }
  }
  useEffect(() => { load() }, [])
  if (!ws.ready) return <section><h2>Users &amp; Access</h2><p className="notice">The workspace tables are not set up yet.</p></section>
  if (!users) return <p className="muted">Loading…</p>
  const has = (email, key) => grants.some((g) => g.email === email && g.module_key === key)
  const storeName = (c) => ref_.stores.find((s) => s.code === c)?.name || c
  async function toggle(u, key) {
    const on = !has(u.email, key)
    const mod = ws.modules.find((x) => x.key === key)
    if (!on && !await ask.confirm(`Remove ${u.name || u.email} from ${mod.name}? Their role inside that module is cleared too.`)) return
    try { check(await sb.rpc('set_module_access', { p_email: u.email, p_module: key, p_on: on })); await load(); reloadWs() } catch (e) { ask.alert(e.message) }
  }
  async function addPerson() {
    try {
      const email = adding.email.trim().toLowerCase()
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('Type a valid e-mail.')
      if (users.some((u) => u.email === email)) throw new Error('This e-mail is already in the workspace.')
      check(await sb.from('app_users').insert({ email, name: adding.name.trim() || null, store_code: adding.store || null, active: true }))
      for (const k of adding.mods) check(await sb.rpc('set_module_access', { p_email: email, p_module: k, p_on: true }))
      setAdding(null); setM({ ok: `${adding.name || email} added. Next: set their role inside each module. They create their own password with "First time here? Create your password".` })
      await load(); reloadWs()
    } catch (e) { setM({ err: e.message }) }
  }
  async function saveRow(u) {
    try {
      const e = edit[u.email]
      check(await sb.from('app_users').update({ name: e.name.trim() || null, store_code: e.store || null }).eq('email', u.email))
      setEdit({ ...edit, [u.email]: undefined }); load()
    } catch (x) { ask.alert(x.message) }
  }
  async function setActive(u, active) {
    if (!active && !await ask.confirm(`Deactivate ${u.name || u.email}? They won’t be able to sign in to any module.`)) return
    try { check(await sb.from('app_users').update({ active }).eq('email', u.email)); load() } catch (x) { ask.alert(x.message) }
  }
  async function reset(u) {
    const temp = 'Bhc-' + Math.floor(1000 + Math.random() * 9000) + '-' + Math.random().toString(36).slice(2, 6)
    const pw = await ask.prompt(`New temporary password for ${u.email}:\n(at least 8 characters — give it to the person; they can change it from the menu)`, temp)
    if (pw === null) return
    try { check(await sb.rpc('admin_set_password', { p_email: u.email, p_password: pw })); setM({ ok: `Password for ${u.email} is now:  ${pw}` }) } catch (x) { setM({ err: x.message }) }
  }
  const fold = (t) => (t || '').toLowerCase()
  const shown = users.filter((u) => !q || fold(`${u.name} ${u.email} ${u.store_code || ''} ${storeName(u.store_code)}`).includes(fold(q)))
  const StoreSel = ({ value, onChange }) => (
    <select value={value || ''} onChange={(e) => onChange(e.target.value)}><option value="">No store</option>
      {ref_.stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select>)
  return (
    <section>
      <h2>Users &amp; Access</h2>
      <p className="muted">1) Add the person here and choose their modules. 2) Inside each module, set their role (Production &amp; Logistics → Admin → Users · Evaluations → Settings → People &amp; roles).</p>
      {adding ? (
        <div className="ingcard editing stack">
          <div className="ingname">New person</div>
          <div className="inline">
            <label style={{ flex: '1 1 200px' }}>Name<input value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} placeholder="e.g. Maria Lopez" autoFocus /></label>
            <label style={{ flex: '1 1 240px' }}>E-mail<input type="email" value={adding.email} onChange={(e) => setAdding({ ...adding, email: e.target.value })} placeholder="name@blazinhotchicken.com" /></label>
          </div>
          <label>Store (only for store accounts)<StoreSel value={adding.store} onChange={(v) => setAdding({ ...adding, store: v })} /></label>
          <div className="drawerlabel" style={{ padding: '8px 0 0' }}>MODULES</div>
          <div className="inline">{ws.modules.map((mo) => (
            <label key={mo.key} className="check modcheck"><input type="checkbox" checked={adding.mods.includes(mo.key)}
              onChange={(e) => setAdding({ ...adding, mods: e.target.checked ? [...adding.mods, mo.key] : adding.mods.filter((k) => k !== mo.key) })} /> {mo.name}</label>))}</div>
          <div className="actions"><button onClick={() => setAdding(null)}>Cancel</button><button className="primary" onClick={addPerson}><Icon name="check" /> Add person</button></div>
        </div>
      ) : null}
      <div className="row listtools">
        <label className="searchbox"><Icon name="search" size={18} /><input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people or stores" aria-label="Search people" /></label>
        {!adding && <button className="primary" onClick={() => { setM(null); setAdding({ name: '', email: '', store: '', mods: [] }) }}>+ Add person</button>}
      </div>
      {m && <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p>}
      <div className="scroll"><table className="grid access">
        <thead><tr><th className="left">Person</th><th className="left">Store</th>{ws.modules.map((mo) => <th key={mo.key}>{mo.name}</th>)}<th>Active</th><th className="left">Account</th></tr></thead>
        <tbody>{shown.map((u) => {
          const e = edit[u.email]
          return (
            <tr key={u.email} className={u.active ? '' : 'inactive'}>
              <td className="left">{e
                ? <input value={e.name} onChange={(x) => setEdit({ ...edit, [u.email]: { ...e, name: x.target.value } })} aria-label="Name" />
                : <><b>{u.name || u.email}</b>{u.is_ws_admin && <span className="role">Workspace admin</span>}</>}
                <div className="muted small">{u.email}</div></td>
              <td className="left">{e
                ? <><StoreSel value={e.store} onChange={(v) => setEdit({ ...edit, [u.email]: { ...e, store: v } })} />
                    <div className="actions"><button className="small" onClick={() => setEdit({ ...edit, [u.email]: undefined })}>Cancel</button><button className="small primary" onClick={() => saveRow(u)}>Save</button></div></>
                : <span className="small">{u.store_code ? `${u.store_code} · ${storeName(u.store_code)}` : '—'} <button className="link small" onClick={() => setEdit({ ...edit, [u.email]: { name: u.name || '', store: u.store_code || '' } })} aria-label={'Edit ' + (u.name || u.email)}><Icon name="edit" size={14} /></button></span>}</td>
              {ws.modules.map((mo) => <td key={mo.key}><label className="check"><input type="checkbox" checked={has(u.email, mo.key)} onChange={() => toggle(u, mo.key)} aria-label={`${mo.name} for ${u.name || u.email}`} /></label></td>)}
              <td><label className="check"><input type="checkbox" checked={!!u.active} onChange={(x) => setActive(u, x.target.checked)} aria-label={'Active: ' + (u.name || u.email)} /></label></td>
              <td className="left small">{accts[u.email]
                ? <><span><Icon name="done" size={14} /> Created</span><br /><button className="link small" onClick={() => reset(u)}><Icon name="key" size={14} /> Reset password</button></>
                : <span className="muted">No password yet</span>}</td>
            </tr>)
        })}</tbody>
      </table></div>
      <p className="muted small">Removing a module also clears the person’s role inside it. Deactivating blocks them from every module, without deleting their history.</p>
    </section>
  )
}
