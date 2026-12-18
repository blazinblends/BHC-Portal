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
        {me.is_admin && <a href="#workspace" onClick={go} className={current === 'workspace' ? 'on' : ''}><Icon name="users" size={18} /> Users &amp; Access</a>}
        <button className="drawerbtn" onClick={() => { onClose(); onPassword() }}><Icon name="lock" size={18} /> Change password</button>
        <div className="drawerfill" />
        <div className="drawerwho"><b>{me.name || me.email}</b><span className="muted small">{me.email}</span></div>
        <button className="drawerbtn" onClick={() => sb.auth.signOut()}><Icon name="logout" size={18} /> Sign out</button>
      </nav>
    </div>
  )
}

// admin: which modules each person sees
export function Access({ ws, reloadWs }) {
  const [users, setUsers] = useState(null)
  const [grants, setGrants] = useState([])
  const [q, setQ] = useState('')
  const [err, setErr] = useState('')
  const load = async () => {
    try {
      const [u, g] = await Promise.all([sb.from('app_users').select('*').order('name'), sb.from('user_modules').select('*')])
      setUsers(check(u)); setGrants(check(g))
    } catch (e) { setErr(e.message) }
  }
  useEffect(() => { load() }, [])
  if (!ws.ready) return <section><h2>Users &amp; Access</h2><p className="notice">The workspace tables are not set up yet.</p></section>
  if (err) return <p className="error">{err}</p>
  if (!users) return <p className="muted">Loading…</p>
  const has = (email, key) => grants.some((g) => g.email === email && g.module_key === key)
  async function toggle(email, key) {
    try {
      if (has(email, key)) check(await sb.from('user_modules').delete().eq('email', email).eq('module_key', key))
      else check(await sb.from('user_modules').insert({ email, module_key: key }))
      await load(); reloadWs()
    } catch (e) { alert(e.message) }
  }
  const fold = (t) => (t || '').toLowerCase()
  const shown = users.filter((u) => !q || fold(u.name + ' ' + u.email + ' ' + (u.store_code || '')).includes(fold(q)))
  return (
    <section>
      <h2>Users &amp; Access</h2>
      <p className="muted">Choose which modules each person sees on their desktop. What they can do inside a module is set in that module (for Production &amp; Logistics: Admin → Users).</p>
      <div className="row listtools">
        <label className="searchbox"><Icon name="search" size={18} /><input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" aria-label="Search people" /></label>
      </div>
      <div className="scroll"><table className="grid access">
        <thead><tr><th className="left">Person</th>{ws.modules.map((m) => <th key={m.key}>{m.name}</th>)}</tr></thead>
        <tbody>{shown.map((u) => (
          <tr key={u.email} className={u.active ? '' : 'muted'}>
            <td className="left"><b>{u.name || u.email}</b><div className="muted small">{u.email}{u.active ? '' : ' · inactive'}</div></td>
            {ws.modules.map((m) => <td key={m.key}><label className="check"><input type="checkbox" checked={has(u.email, m.key)} onChange={() => toggle(u.email, m.key)} aria-label={`${m.name} for ${u.name || u.email}`} /></label></td>)}
          </tr>))}
        </tbody>
      </table></div>
      <p className="muted small">New people are added in Production &amp; Logistics → Admin → Users, and get that module automatically.</p>
    </section>
  )
}
