import React, { useState } from 'react'
import { sb } from '../lib.js'

// accounts that can reset their own password by e-mail; everyone else asks the master account
const SELF_RESET = ['blazinblends@blazinhotchicken.com', 'operations@blazinhotchicken.com']

export default function Login() {
  const [mode, setMode] = useState('in') // in | up | forgot
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [msg, setMsg] = useState('')
  const [ok, setOk] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setMsg(''); setOk(''); setBusy(true)
    try {
      const em = email.trim().toLowerCase()
      if (mode === 'forgot') {
        if (!SELF_RESET.includes(em)) throw new Error('Only management accounts can reset their password by e-mail. Ask the portal administrator to reset yours.')
        const { error } = await sb.auth.resetPasswordForEmail(em, { redirectTo: location.origin + '/' })
        if (error) throw error
        setOk(`We sent a link to ${em}. Open it on this device to choose a new password. It can take a minute or two to arrive — check spam too.`)
        return
      }
      if (mode === 'in') {
        const { error } = await sb.auth.signInWithPassword({ email: em, password: pw })
        if (error) throw error
        location.hash = '#home'   // every sign-in starts on the desktop
      } else {
        if (pw.length < 8) throw new Error('Use at least 8 characters.')
        if (pw !== pw2) throw new Error('The passwords do not match.')
        const { data, error } = await sb.auth.signUp({ email: em, password: pw })
        if (error) throw error
        if (data.session) location.hash = '#home'
        if (!data.session) setMsg('Account created. Check your e-mail to confirm it, then sign in.')
      }
    } catch (e) {
      const m = e.message || String(e)
      setMsg(/Database error saving new user|not authorized/i.test(m)
        ? 'This e-mail is not authorized for the BHC Portal. Ask management to add it.'
        : m === 'Invalid login credentials' ? 'Wrong e-mail or password.' : m)
    } finally { setBusy(false) }
  }

  return (
    <div className="login">
      <form className="card" onSubmit={submit}>
        <img src="/logo.png" alt="BHC" className="logo" />
        <h1>BHC Workspace</h1>
        <p className="muted">Blazin' Hot Chicken team portal</p>
        <label>E-mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" /></label>
        {mode === 'forgot' && <p className="muted small">Type your e-mail and we’ll send you a link to choose a new password.</p>}
        {mode !== 'forgot' && <label>Password<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} required autoComplete={mode === 'in' ? 'current-password' : 'new-password'} /></label>}
        {mode === 'up' && <label>Repeat password<input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} required autoComplete="new-password" /></label>}
        {msg && <p className="error">{msg}</p>}
        {ok && <p className="ok">{ok}</p>}
        <button className="primary" disabled={busy}>{mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create my password' : 'Send reset link'}</button>
        {mode === 'forgot'
          ? <button type="button" className="link" onClick={() => { setMode('in'); setMsg(''); setOk('') }}>Back to sign in</button>
          : <button type="button" className="link" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setMsg(''); setOk('') }}>
              {mode === 'in' ? 'First time here? Create your password' : 'I already have a password'}
            </button>}
        {mode === 'in' && <button type="button" className="link small" onClick={() => { setMode('forgot'); setMsg(''); setOk('') }}>Forgot your password?</button>}
      </form>
    </div>
  )
}

// shown after opening the reset link from the e-mail: choose the new password
export function NewPassword({ onDone }) {
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(e) {
    e.preventDefault(); setMsg('')
    if (pw.length < 8) return setMsg('Use at least 8 characters.')
    if (pw !== pw2) return setMsg('The passwords do not match.')
    setBusy(true)
    const { error } = await sb.auth.updateUser({ password: pw })
    setBusy(false)
    if (error) return setMsg(error.message)
    location.hash = '#home'; onDone()
  }
  return (
    <div className="login">
      <form className="card" onSubmit={submit}>
        <img src="/logo.png" alt="BHC" className="logo" />
        <h1>New password</h1>
        <p className="muted">Choose a new password for your account.</p>
        <label>New password<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} required autoComplete="new-password" autoFocus /></label>
        <label>Repeat password<input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} required autoComplete="new-password" /></label>
        {msg && <p className="error">{msg}</p>}
        <button className="primary" disabled={busy}>Save new password</button>
      </form>
    </div>
  )
}
