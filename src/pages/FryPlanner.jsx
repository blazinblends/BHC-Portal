// Fry Planner (master only, test): how much chicken and fries to drop, and when, per store and hour
import React, { useEffect, useMemo, useState } from 'react'
import { sb, check } from '../lib.js'
import Icon from '../Icon.jsx'

const TZ = 'America/Chicago'
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toLocaleDateString('en-CA') }
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const DAY_NAMES = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' }
const dayKey = (d) => DAYS[new Date(d + 'T12:00:00').getDay()]
const toMin = (t) => { const [h, m] = (t || '').split(':').map(Number); return isNaN(h) ? null : h * 60 + (m || 0) }
const clock = (min) => { const h = Math.floor(min / 60) % 24, m = Math.round(min % 60); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` }
const hourLabel = (h) => `${((h + 11) % 12) + 1} ${h < 12 ? 'AM' : 'PM'}`
const longDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })

// comparable days: the same weekday in the last 4 weeks (newest weighs most) and the same weekday a year ago
function plan(date) {
  const recent = [1, 2, 3, 4].map((w) => ({ d: addDays(date, -7 * w), w: 5 - w }))
  const ly = addDays(date, -364)
  const lyBase = [1, 2, 3, 4].map((w) => addDays(ly, -7 * w))
  return { recent, ly, lyBase, all: [...recent.map((x) => x.d), ly, ...lyBase] }
}

// drops: a new batch is ready each time the previous one still has `overlap`% of its life left
function drops(perHour, openMin, closeMin, cook, hold, overlap, handling, min, max) {
  const cadence = Math.max(1, hold * (1 - overlap / 100))
  const lead = cook + handling
  const rate = (t) => (perHour[Math.floor(t / 60) % 24] || 0) / 60
  const out = []
  for (let ready = openMin; ready < closeMin; ready += cadence) {
    const end = Math.min(ready + cadence, closeMin)
    let need = 0
    for (let t = ready; t < end; t += 1) need += rate(t) * Math.min(1, end - t)
    if (need < 0.05) continue
    const qty = Math.max(Math.ceil(need), min || 0)
    out.push({ drop: ready - lead, ready, qty, baskets: max ? Math.ceil(qty / max) : 1 })
  }
  return { list: out, cadence }
}

export default function FryPlanner({ ref_, reloadRef, route }) {
  const tab = route[0] === 'settings' ? 'settings' : 'plan'
  const [cfg, setCfg] = useState(null)
  const [items, setItems] = useState(null)
  const reloadCfg = async () => {
    const [s, i] = await Promise.all([sb.from('fry_settings').select('*').eq('id', 1).maybeSingle(), sb.from('fry_items').select('*')])
    setCfg(s.data || {}); setItems(Object.fromEntries((i.data || []).map((x) => [x.item_name, x])))
  }
  useEffect(() => { reloadCfg() }, [])
  return (
    <>
      <nav className="tabs">
        <a href="#fryplanner" className={tab === 'plan' ? 'on' : ''}>Plan</a>
        <a href="#fryplanner/settings" className={'tabgear' + (tab === 'settings' ? ' on' : '')} title="Settings"><Icon name="settings" size={20} /> <span>Settings</span></a>
      </nav>
      <main>
        {!cfg || !items ? <p className="muted">Loading…</p>
          : tab === 'plan' ? <Plan ref_={ref_} cfg={cfg} map={items} />
          : <Settings ref_={ref_} reloadRef={reloadRef} cfg={cfg} map={items} onSaved={reloadCfg} />}
      </main>
    </>
  )
}

async function bring(datesToBring, setBusy, setM) {
  for (let i = 0; i < datesToBring.length; i++) {
    setBusy(`Bringing ${datesToBring[i]} from Toast (${i + 1} of ${datesToBring.length})…`)
    const { data, error } = await sb.functions.invoke('toast-sync', { body: { action: 'sync', date: datesToBring[i] } })
    if (error || data?.error) { let msg = data?.error || error.message; try { msg = (await error.context.json()).error || msg } catch { /* */ } setM({ err: `${datesToBring[i]}: ${msg}` }); break }
  }
  setBusy('')
}

function Plan({ ref_, cfg, map }) {
  const linked = ref_.stores.filter((s) => s.toast_guid && s.active)
  const [store, setStore] = useState(() => { try { return localStorage.getItem('fryStore') || '' } catch { return '' } })
  const [date, setDate] = useState(addDays(today(), 1))
  const [rows, setRows] = useState(null)
  const [have, setHave] = useState(new Set())
  const [busy, setBusy] = useState('')
  const [m, setM] = useState(null)
  const st = linked.find((s) => s.code === store) || linked[0]
  const P = useMemo(() => plan(date), [date])

  const load = async () => {
    if (!st) return
    setRows(null)
    const all = []
    for (let page = 0; page < 30; page++) {
      const { data, error } = await sb.from('toast_item_hours').select('business_date,hour,item_name,qty').eq('store_code', st.code).in('business_date', P.all).range(page * 1000, page * 1000 + 999)
      if (error) { setM({ err: error.message }); break }
      all.push(...data); if (data.length < 1000) break
    }
    const { data: d } = await sb.from('toast_daily').select('business_date').eq('items_synced', true).in('business_date', P.all)
    setHave(new Set((d || []).map((x) => x.business_date))); setRows(all)
  }
  useEffect(() => { load() }, [st?.code, date])
  useEffect(() => { try { if (st) localStorage.setItem('fryStore', st.code) } catch { /* */ } }, [st?.code])

  if (!linked.length) return <p className="notice">Link the stores to Toast first (menu → Integrations).</p>
  const yesterday = addDays(today(), -1)
  const missing = P.all.filter((d) => d <= yesterday && !have.has(d))

  // pieces and fries per date and hour
  const per = {}, unmapped = {}
  for (const r of rows || []) {
    const it = map[r.item_name]
    if (!it) { unmapped[r.item_name] = (unmapped[r.item_name] || 0) + Number(r.qty); continue }
    const k = r.business_date
    per[k] ||= { pc: {}, fr: {} }
    per[k].pc[r.hour] = (per[k].pc[r.hour] || 0) + Number(r.qty) * Number(it.pieces || 0)
    per[k].fr[r.hour] = (per[k].fr[r.hour] || 0) + Number(r.qty) * Number(it.fries || 0)
  }
  const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0)
  const forecast = (kind) => {
    const rec = P.recent.filter((x) => have.has(x.d))
    const wsum = rec.reduce((a, x) => a + x.w, 0)
    const out = {}
    for (let h = 0; h < 24; h++) out[h] = wsum ? rec.reduce((a, x) => a + x.w * (per[x.d]?.[kind]?.[h] || 0), 0) / wsum : 0
    if (have.has(P.ly)) {   // last year, scaled by how the store sells now vs then
      const base = P.lyBase.filter((d) => have.has(d))
      const nowAvg = rec.length ? rec.reduce((a, x) => a + sum(per[x.d]?.[kind]), 0) / rec.length : 0
      const thenAvg = base.length ? base.reduce((a, d) => a + sum(per[d]?.[kind]), 0) / base.length : 0
      const trend = thenAvg ? nowAvg / thenAvg : 1
      for (let h = 0; h < 24; h++) out[h] = 0.8 * out[h] + 0.2 * (per[P.ly]?.[kind]?.[h] || 0) * trend
    }
    return out
  }
  const fc = forecast('pc'), ff = forecast('fr')
  const lastWeek = per[P.recent[0].d]

  // opening hours: the store's schedule, or the hours it sold the same weekday recently
  const hrs = st.hours?.[dayKey(date)]
  let openMin = toMin(hrs?.open), closeMin = toMin(hrs?.close), hoursFrom = 'store schedule'
  if (openMin == null || closeMin == null) {
    const sold = Object.keys(fc).map(Number).filter((h) => fc[h] > 0.3)
    openMin = sold.length ? Math.min(...sold) * 60 : 11 * 60; closeMin = sold.length ? (Math.max(...sold) + 1) * 60 : 22 * 60; hoursFrom = 'recent sales'
  }
  if (closeMin <= openMin) closeMin += 24 * 60
  const chick = drops(fc, openMin, closeMin, +cfg.chicken_cook, +cfg.chicken_hold, +cfg.chicken_overlap, +cfg.handling, +cfg.chicken_min, cfg.chicken_max ? +cfg.chicken_max : null)
  const fryD = drops(ff, openMin, closeMin, +cfg.fries_cook, +cfg.fries_hold, +cfg.fries_overlap, +cfg.handling, +cfg.fries_min, null)
  const hours = []; for (let h = Math.floor(openMin / 60); h < Math.ceil(closeMin / 60); h++) hours.push(h % 24)
  const maxPc = Math.max(1, ...hours.map((h) => fc[h] || 0))
  const topUnmapped = Object.entries(unmapped).sort((a, b) => b[1] - a[1]).slice(0, 5)
  const basket = (p) => cfg.fries_per_basket ? `${(p / cfg.fries_per_basket).toFixed(1)} basket${p / cfg.fries_per_basket > 1.05 ? 's' : ''}` : ''
  const noData = !P.recent.some((x) => have.has(x.d))

  return (
    <section>
      <div className="row"><h2>Fry Planner</h2><span className="tag beta">Test</span></div>
      <div className="ofilters"><div className="ofields">
        <label>Store<select value={st.code} onChange={(e) => setStore(e.target.value)}>{linked.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>
        <label>Day<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <span className="muted small" style={{ alignSelf: 'flex-end', paddingBottom: 10 }}>{longDate(date)} · open {clock(openMin)} – {clock(closeMin)} <span className="muted">({hoursFrom})</span></span>
      </div></div>

      {busy ? <p className="notice">{busy}</p> : missing.length > 0 && (
        <p className="notice">The plan uses {P.all.length} past days; {missing.length} not brought from Toast yet. <button className="link" onClick={async () => { setM(null); await bring(missing, setBusy, setM); load() }}>Bring them now</button> <span className="muted small">(about {Math.ceil(missing.length * 0.3)} min)</span></p>)}
      {m && <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p>}
      {topUnmapped.length > 0 && !noData && <p className="notice small">Items sold without pieces or fries set: {topUnmapped.map(([n]) => n).join(', ')}{Object.keys(unmapped).length > 5 ? '…' : ''}. <a href="#fryplanner/settings">Set them in Settings</a></p>}

      {!rows ? <p className="muted">Loading…</p> : noData ? <p className="muted">No sales history for this store and weekday yet. Bring the days above.</p> : <>
        <div className="plstats">
          <div className="plstat main"><span>Chicken</span><b>{Math.round(sum(fc))}</b><small>pieces forecast</small></div>
          <div className="plstat"><span>Fries</span><b>{Math.round(sum(ff))}</b><small>portions{cfg.fries_per_basket ? ' · ' + basket(sum(ff)) : ''}</small></div>
          <div className="plstat"><span>Chicken drops</span><b>{chick.list.length}</b><small>one every {Math.round(chick.cadence)} min</small></div>
          <div className="plstat"><span>Last week</span><b>{lastWeek ? Math.round(sum(lastWeek.pc)) : '—'}</b><small>pieces sold {P.recent[0].d.slice(5)}</small></div>
        </div>

        <div className="plcard">
          <div className="plcardhead"><div><h3>Hour by hour</h3><span className="muted small">Forecast vs. the same day last week</span></div></div>
          <div className="scroll"><table className="grid pltable">
            <thead><tr><th className="left">Hour</th><th>Chicken pcs</th><th className="left" style={{ width: '35%' }}></th><th>Last week</th><th>Fries</th></tr></thead>
            <tbody>{hours.map((h) => (
              <tr key={h}><td className="left"><b>{hourLabel(h)}</b></td><td><b>{Math.round(fc[h] || 0)}</b></td>
                <td className="left"><span className="hourbar ok" style={{ width: (100 * (fc[h] || 0)) / maxPc + '%' }} /></td>
                <td className="muted">{lastWeek ? Math.round(lastWeek.pc[h] || 0) : '—'}</td><td>{Math.round(ff[h] || 0)}</td></tr>))}</tbody>
          </table></div>
        </div>

        <div className="frygrid">
          <DropCard title="Chicken drops" sub={`Cook ${cfg.chicken_cook} min · hold ${cfg.chicken_hold} min · ${cfg.chicken_overlap}% overlap`} list={chick.list} unit="pcs" maxNote={cfg.chicken_max} />
          <DropCard title="Fries drops" sub={`Cook ${cfg.fries_cook} min · hold ${cfg.fries_hold} min · ${cfg.fries_overlap}% overlap`} list={fryD.list} unit="portions" basket={basket} />
        </div>
      </>}
      <p className="muted small">Forecast = same weekday of the last 4 weeks (the newest counts most), plus 20% from the same day last year adjusted to how the store sells now. A new drop is ready each time the batch in the warmer still has {cfg.chicken_overlap}% of its life left.</p>
    </section>
  )
}

function DropCard({ title, sub, list, unit, maxNote, basket }) {
  const byHour = {}
  for (const d of list) (byHour[Math.floor(d.ready / 60) % 24] ||= []).push(d)
  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>{title}</h3><span className="muted small">{sub}</span></div></div>
      <div className="scroll"><table className="grid pltable droptable">
        <thead><tr><th className="left">Drop at</th><th className="left">Ready</th><th>{unit === 'pcs' ? 'Pieces' : 'Portions'}</th></tr></thead>
        <tbody>{Object.entries(byHour).map(([h, ds]) => (
          <React.Fragment key={h}>
            <tr className="hourrow"><td colSpan="3">{hourLabel(Number(h))} · {ds.reduce((a, d) => a + d.qty, 0)} {unit}</td></tr>
            {ds.map((d, i) => (
              <tr key={i}><td className="left"><b>{clock(d.drop)}</b></td><td className="left muted">{clock(d.ready)}</td>
                <td><b>{d.qty}</b>{maxNote && d.baskets > 1 ? <span className="muted small"> · {d.baskets} baskets</span> : basket ? <span className="muted small"> {basket(d.qty)}</span> : null}</td></tr>))}
          </React.Fragment>))}</tbody>
      </table></div>
    </div>
  )
}

function Settings({ ref_, reloadRef, cfg, map, onSaved }) {
  const [c, setC] = useState(cfg)
  const [sold, setSold] = useState(null)
  const [edit, setEdit] = useState({})
  const [q, setQ] = useState('')
  const [onlyNew, setOnlyNew] = useState(false)
  const [m, setM] = useState(null)
  const [busy, setBusy] = useState('')
  useEffect(() => { (async () => {
    const from = addDays(today(), -35), agg = {}
    for (let page = 0; page < 40; page++) {
      const { data, error } = await sb.from('toast_item_hours').select('item_name,is_modifier,qty').gte('business_date', from).range(page * 1000, page * 1000 + 999)
      if (error) break
      for (const r of data) { const k = r.item_name; agg[k] ||= { name: k, qty: 0, mod: r.is_modifier }; agg[k].qty += Number(r.qty) }
      if (data.length < 1000) break
    }
    setSold(Object.values(agg).sort((a, b) => b.qty - a.qty))
  })() }, [])
  const val = (n, k) => edit[n]?.[k] ?? map[n]?.[k] ?? ''
  const setVal = (n, k, v) => setEdit({ ...edit, [n]: { ...(edit[n] || {}), [k]: v } })
  async function saveCfg() {
    try {
      const num = (v) => v === '' || v == null ? null : Number(v)
      check(await sb.from('fry_settings').upsert({ id: 1, chicken_cook: num(c.chicken_cook), chicken_hold: num(c.chicken_hold), chicken_overlap: num(c.chicken_overlap), chicken_min: num(c.chicken_min), chicken_max: num(c.chicken_max),
        fries_cook: num(c.fries_cook), fries_hold: num(c.fries_hold), fries_overlap: num(c.fries_overlap), fries_min: num(c.fries_min), fries_per_basket: num(c.fries_per_basket), handling: num(c.handling) }))
      setM({ ok: 'Frying settings saved.' }); onSaved()
    } catch (e) { setM({ err: e.message }) }
  }
  async function saveItems() {
    try {
      const rows = Object.entries(edit).map(([n, v]) => ({ item_name: n, pieces: Number(v.pieces ?? map[n]?.pieces ?? 0) || 0, fries: Number(v.fries ?? map[n]?.fries ?? 0) || 0, updated_at: new Date().toISOString() }))
      if (rows.length) check(await sb.from('fry_items').upsert(rows))
      setEdit({}); setM({ ok: `${rows.length} item(s) saved.` }); onSaved()
    } catch (e) { setM({ err: e.message }) }
  }
  async function hoursFromToast() {
    setBusy('hours'); setM(null)
    const { data, error } = await sb.functions.invoke('toast-sync', { body: { action: 'hours' } })
    setBusy('')
    if (error || data?.error) return setM({ err: data?.error || error.message })
    const bad = (data.stores || []).filter((x) => x.error)
    await reloadRef(); setM(bad.length ? { err: `Hours saved for ${data.stores.length - bad.length} stores. Not found for: ${bad.map((x) => x.store_code).join(', ')}` } : { ok: 'Opening hours brought from Toast.' })
  }
  async function setHour(code, day, k, v) {
    const s = ref_.stores.find((x) => x.code === code)
    const hours = { ...(s.hours || {}), [day]: { ...(s.hours?.[day] || {}), [k]: v } }
    try { check(await sb.from('stores').update({ hours }).eq('code', code)); await reloadRef() } catch (e) { setM({ err: e.message }) }
  }
  const field = (k, label, unit) => <label>{label}<span className="unitin"><input type="number" min="0" step="any" value={c[k] ?? ''} onChange={(e) => setC({ ...c, [k]: e.target.value })} />{unit && <i>{unit}</i>}</span></label>
  const cad = (h, o) => Math.max(1, Number(h) * (1 - Number(o) / 100))
  const list = (sold || []).filter((x) => (!q || x.name.toLowerCase().includes(q.toLowerCase())) && (!onlyNew || !map[x.name]))
  const changed = Object.keys(edit).length
  const stores = ref_.stores.filter((s) => s.toast_guid && s.active)
  return (
    <section>
      <h2 className="settingstitle"><Icon name="settings" size={24} /> Settings</h2>
      {m && <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p>}
      <div className="frygrid">
        <div className="plcard">
          <div className="plcardhead"><div><h3>Chicken</h3><span className="muted small">A new drop is ready every {Math.round(cad(c.chicken_hold, c.chicken_overlap))} min</span></div></div>
          <div className="detailsbody"><div className="detailgrid">
            {field('chicken_cook', 'Cook time', 'min')}{field('chicken_hold', 'Max hold time', 'min')}
            {field('chicken_overlap', 'Overlap', '%')}{field('handling', 'Fryer to warmer', 'min')}
            {field('chicken_min', 'Smallest drop', 'pcs')}{field('chicken_max', 'Basket capacity', 'pcs')}
          </div></div>
        </div>
        <div className="plcard">
          <div className="plcardhead"><div><h3>Fries</h3><span className="muted small">A new drop is ready every {Math.round(cad(c.fries_hold, c.fries_overlap))} min</span></div></div>
          <div className="detailsbody"><div className="detailgrid">
            {field('fries_cook', 'Cook time', 'min')}{field('fries_hold', 'Max hold time', 'min')}
            {field('fries_overlap', 'Overlap', '%')}{field('fries_min', 'Smallest drop', 'portions')}
            {field('fries_per_basket', 'Portions per basket', '')}
          </div></div>
        </div>
      </div>
      <div className="actions"><button className="primary" onClick={saveCfg}>Save frying settings</button></div>

      <div className="plcard">
        <div className="plcardhead"><div><h3>Items</h3><span className="muted small">Chicken pieces and fry portions in one of each item (sold in the last 5 weeks)</span></div>
          {changed > 0 && <button className="primary" style={{ marginLeft: 'auto' }} onClick={saveItems}>Save {changed} item{changed > 1 ? 's' : ''}</button>}</div>
        <div className="detailsbody">
          <div className="row" style={{ gap: 10, justifyContent: 'flex-start', flexWrap: 'wrap' }}>
            <label className="searchbox"><Icon name="search" size={18} /><input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search items" /></label>
            <label className="check"><input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} /> Only items not set yet</label>
          </div>
          {!sold ? <p className="muted">Loading…</p> : !sold.length ? <p className="muted">No items yet. Bring some days from Toast in the Plan tab first.</p> : (
          <div className="scroll"><table className="grid pltable">
            <thead><tr><th className="left">Item</th><th>Sold</th><th>Chicken pieces</th><th>Fry portions</th></tr></thead>
            <tbody>{list.slice(0, 300).map((x) => (
              <tr key={x.name} className={map[x.name] || edit[x.name] ? '' : 'unset'}>
                <td className="left">{x.name}{x.mod && <span className="tag weight">add-on</span>}</td><td className="muted">{Math.round(x.qty)}</td>
                <td><input className="num sm" type="number" min="0" step="any" value={val(x.name, 'pieces')} placeholder="0" onChange={(e) => setVal(x.name, 'pieces', e.target.value)} /></td>
                <td><input className="num sm" type="number" min="0" step="any" value={val(x.name, 'fries')} placeholder="0" onChange={(e) => setVal(x.name, 'fries', e.target.value)} /></td>
              </tr>))}</tbody>
          </table></div>)}
        </div>
      </div>

      <div className="plcard">
        <div className="plcardhead"><div><h3>Opening hours</h3><span className="muted small">The first drop is ready at opening; the last one ends at closing</span></div>
          <button style={{ marginLeft: 'auto' }} onClick={hoursFromToast} disabled={busy === 'hours'}>{busy === 'hours' ? 'Asking Toast…' : 'Bring hours from Toast'}</button></div>
        <div className="scroll"><table className="grid pltable">
          <thead><tr><th className="left">Store</th>{Object.keys(DAY_NAMES).map((d) => <th key={d}>{DAY_NAMES[d].slice(0, 3)}</th>)}</tr></thead>
          <tbody>{stores.map((s) => (
            <tr key={s.code}><td className="left"><b>{s.code}</b> · {s.name}</td>
              {Object.keys(DAY_NAMES).map((d) => (
                <td key={d} className="hourcell">
                  <input type="time" value={s.hours?.[d]?.open || ''} onChange={(e) => setHour(s.code, d, 'open', e.target.value)} aria-label={`${s.code} ${DAY_NAMES[d]} opens`} />
                  <input type="time" value={s.hours?.[d]?.close || ''} onChange={(e) => setHour(s.code, d, 'close', e.target.value)} aria-label={`${s.code} ${DAY_NAMES[d]} closes`} />
                </td>))}</tr>))}</tbody>
        </table></div>
      </div>
    </section>
  )
}
