import React, { useState } from 'react'
import { sb } from '../lib.js'

export default function Login() {
  const [mode, setMode] = useState('in') // in | up
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setMsg(''); setBusy(true)
    try {
      const em = email.trim().toLowerCase()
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
        <label>Password<input type="password" value={pw} onChange={(e) => setPw(e.target.value)} required autoComplete={mode === 'in' ? 'current-password' : 'new-password'} /></label>
        {mode === 'up' && <label>Repeat password<input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} required autoComplete="new-password" /></label>}
        {msg && <p className="error">{msg}</p>}
        <button className="primary" disabled={busy}>{mode === 'in' ? 'Sign in' : 'Create my password'}</button>
        <button type="button" className="link" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setMsg('') }}>
          {mode === 'in' ? 'First time here? Create your password' : 'I already have a password'}
        </button>
        {mode === 'in' && <p className="muted small">Forgot your password? Ask your portal administrator to reset it.</p>}
      </form>
    </div>
  )
}
