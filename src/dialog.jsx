// Portal-styled pop-ups that replace the browser's alert / confirm / prompt.
// Usage: await ask.confirm('Delete?') → true/false · await ask.prompt('Name:', 'default') → text or null · ask.alert('Done')
import React, { useEffect, useRef, useState } from 'react'

let push = null
const queue = []
function open(d) {
  return new Promise((resolve) => {
    const item = { ...d, resolve }
    if (push) push(item); else queue.push(item)
  })
}
const DANGER = /\b(delete|remove|cancel order|deactivate|reopen)\b/i
export const ask = {
  alert: (message, o = {}) => open({ kind: 'alert', message, ...o }),
  confirm: (message, o = {}) => open({ kind: 'confirm', message, danger: o.danger ?? DANGER.test(message), ...o }),
  prompt: (message, value = '', o = {}) => open({ kind: 'prompt', message, value: value ?? '', ...o }),
  // several choices: buttons = [{ label, value, cls }]; Esc / outside click gives null
  choose: (message, buttons, o = {}) => open({ kind: 'choose', message, buttons, ...o }),
}

export function DialogHost() {
  const [items, setItems] = useState([])
  useEffect(() => {
    push = (it) => setItems((x) => [...x, it])
    if (queue.length) { setItems((x) => [...x, ...queue]); queue.length = 0 }
    return () => { push = null }
  }, [])
  const d = items[0]
  const [val, setVal] = useState('')
  const okRef = useRef(null), inRef = useRef(null)
  useEffect(() => {
    if (!d) return
    setVal(d.value ?? '')
    setTimeout(() => (d.kind === 'prompt' ? inRef.current?.select() : okRef.current?.focus()), 30)
  }, [d])
  if (!d) return null
  const close = (result) => { d.resolve(result); setItems((x) => x.slice(1)) }
  const ok = () => close(d.kind === 'prompt' ? val : d.kind === 'confirm' ? true : undefined)
  const cancel = () => close(d.kind === 'prompt' || d.kind === 'choose' ? null : d.kind === 'confirm' ? false : undefined)
  const [title, ...rest] = String(d.message).split('\n')
  return (
    <div className="dlgwrap" onMouseDown={(e) => e.target === e.currentTarget && d.kind !== 'alert' && cancel()}
      onKeyDown={(e) => { if (e.key === 'Escape') cancel(); if (e.key === 'Enter' && !e.shiftKey && e.target.tagName !== 'BUTTON' && d.kind !== 'choose') { e.preventDefault(); ok() } }}>
      <div className={'dlg' + (d.danger ? ' danger' : '')} role={d.kind === 'alert' ? 'alertdialog' : 'dialog'} aria-modal="true" aria-labelledby="dlgtitle">
        <p id="dlgtitle" className="dlgtitle">{d.title || title}</p>
        {(d.title ? [title, ...rest] : rest).filter((x) => x.trim()).length > 0 && <p className="dlgtext">{(d.title ? [title, ...rest] : rest).join('\n').trim()}</p>}
        {d.kind === 'prompt' && <input ref={inRef} type={d.password ? 'password' : 'text'} value={val} onChange={(e) => setVal(e.target.value)} placeholder={d.placeholder || ''} aria-label={d.title || title} />}
        {d.kind === 'choose' ? <div className="dlgbtns choose">
          {d.buttons.map((b, i) => <button key={i} ref={i === 0 ? okRef : null} className={b.cls || ''} onClick={() => close(b.value)}>{b.label}</button>)}
        </div> : <div className="dlgbtns">
          {d.kind !== 'alert' && <button onClick={cancel}>{d.cancelText || 'Cancel'}</button>}
          <button ref={okRef} className={d.danger ? 'primary dangerbtn' : 'primary'} onClick={ok}>{d.okText || (d.kind === 'alert' ? 'OK' : d.kind === 'prompt' ? 'Continue' : 'Yes')}</button>
        </div>}
      </div>
    </div>
  )
}
