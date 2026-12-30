// Finances (management only): P&L report, sales, labor, food cost, goals and analytics.
// Sales, orders and labor come from Toast (toast_daily, one row per store per business day).
// Purchases and expenses are recorded in fin_expenses (by hand for now; later from the purchases mailbox and card alerts).
// Company-wide expenses (no store) are shared among the stores by their share of sales in the period.
// Delivery apps: their commission (a % of the DoorDash / Uber Eats / Grubhub sales Toast reports) is taken off the
// store's sales, and every % is worked out on what is left. Spices & sauces: each store is charged, automatically,
// the recipe cost of what it ordered from Production (the raw ingredients stay out of the store P&L).
import { CardHelp } from '../Help.jsx'
import { HelpTab } from '../Help.jsx'
import { ask } from '../dialog.jsx'
import React, { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import Icon from '../Icon.jsx'
import { sb, check } from '../lib.js'
import { MultiPick } from './Tasks.jsx'
import { money, loadCosts, packCost } from '../cost.js'

const TZ = 'America/Chicago'
const todayCT = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
const addDay = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5) + 1
const dowOf = (d) => (new Date(d + 'T12:00:00Z').getUTCDay() + 6) % 7   // Monday = 0
const mondayOf = (d) => addDay(d, -dowOf(d))
const dshort = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const dlong = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const rangeLabel = (a, b) => (a === b ? dlong(a) : `${dshort(a)} – ${dlong(b)}`)
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

const PERIODS = [['thisweek', 'This week'], ['lastweek', 'Last week'], ['thismonth', 'This month'], ['lastmonth', 'Last month'], ['12w', 'Last 12 weeks'], ['ytd', 'This year'], ['custom', 'Custom']]
function periodRange(p, cFrom, cTo) {
  const t = todayCT(), mon = mondayOf(t), m1 = t.slice(0, 8) + '01'
  const pm = new Date(m1 + 'T12:00:00Z'); pm.setUTCMonth(pm.getUTCMonth() - 1)
  if (p === 'thisweek') return [mon, t]
  if (p === 'lastweek') return [addDay(mon, -7), addDay(mon, -1)]
  if (p === 'thismonth') return [m1, t]
  if (p === 'lastmonth') return [pm.toISOString().slice(0, 10), addDay(m1, -1)]
  if (p === '12w') return [addDay(mon, -77), t]
  if (p === 'ytd') return [t.slice(0, 4) + '-01-01', t]
  if (cFrom && cTo && cFrom <= cTo) return [cFrom, cTo]
  return [addDay(t, -27), t]
}

export const CATS = [
  ['food', 'Food', 'cogs'], ['beverage', 'Beverage', 'cogs'], ['packaging', 'Paper & Packaging', 'cogs'], ['spices', 'Spices & Sauces (from Production)', 'cogs'],
  ['rent', 'Rent', 'opex'], ['utilities', 'Utilities', 'opex'], ['repairs', 'Repairs & Maintenance', 'opex'], ['marketing', 'Marketing', 'opex'],
  ['supplies', 'Chemicals, Cleaning & Supplies', 'opex'], ['fees', 'Fees & Royalties', 'opex'], ['equipment', 'Equipment & Furniture', 'opex'], ['other', 'Other', 'opex'],
  // outside the stores' P&L
  ['production', 'Production & Supply (spice blends)', 'out'],
]
const GROUPS = { cogs: 'Cost of goods (food cost)', opex: 'Operating expenses', out: 'Not in the store P&L' }
const vendorName = (v) => (!v ? 'Other' : /^webstaurant/i.test(v) ? 'Webstaurant' : v)
const catName = (k) => CATS.find((c) => c[0] === k)?.[1] || k
const AUTO = ['spices']   // filled in automatically, never entered by hand
const SOURCES = { manual: 'Entered by hand', email: 'From e-mail', card: 'Card charge', import: 'Imported', recurring: 'Recurring (added by itself)' }
const WDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const ordn = (n) => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th')
// "Every month on the 1st", "Every Monday", "Every year on March 15"
const ruleWhen = (r) => r.freq === 'weekly' ? `Every ${WDAYS[r.day]}` : r.freq === 'yearly' ? `Every year on ${MONTHS[(r.month || 1) - 1]} ${r.day}` : `Every month on the ${Number(r.day) === 0 ? 'last day' : ordn(Number(r.day))}`

// sales: a monthly goal per store (the company's is the sum of the stores'); the % goals: one for the company, a store may have its own
const GOALS = [
  ['sales_month', 'Monthly net sales', '$', 'up'],
  ['food_pct', 'Food cost %', '%', 'down'], ['labor_pct', 'Labor %', '%', 'down'],
  ['prime_pct', 'Prime cost %', '%', 'down'], ['profit_pct', 'Operating profit %', '%', 'up'],
]

const m0 = (v) => money(v, 0)
const pct = (v, d = 1) => (v == null || !isFinite(v) ? '—' : v.toFixed(d) + '%')
// the cards' % / $ switch (P&L Report, Sales, Labor, Food Cost, Cost Summary): one setting, remembered on this device
function useBig() {
  const [big, setBigRaw] = useState(() => { try { return localStorage.getItem('fin.cardsBig') || 'pct' } catch { return 'pct' } })
  useEffect(() => { const f = () => { try { setBigRaw(localStorage.getItem('fin.cardsBig') || 'pct') } catch {} }; addEventListener('finbig', f); return () => removeEventListener('finbig', f) }, [])
  const setBig = (v) => { setBigRaw(v); try { localStorage.setItem('fin.cardsBig', v) } catch {} dispatchEvent(new Event('finbig')) }
  const two = (p, d, extra = '') => (big === 'pct' ? [p == null ? '—' : pct(p), d + extra] : [d, (p == null ? '—' : pct(p)) + extra])
  const bar = <div className="fincardbar finbigbar"><div className="seg" role="group" aria-label="Show big">{[['pct', '%'], ['usd', '$']].map(([k, l]) => <button key={k} className={big === k ? 'on' : ''} onClick={() => setBig(k)} title={k === 'pct' ? 'Percentages big' : 'Dollars big'}>{l}</button>)}</div></div>
  return [big, setBig, two, bar]
}
const over = (v, g) => v != null && g != null && v > g, under = (v, g) => v != null && g != null && v < g
// a goal: whole numbers without decimals, 21.5 as 21.5%
const pctG = (v) => (v == null ? '—' : (Number.isInteger(v) ? v : v.toFixed(1)) + '%')
const share = (a, b) => (b > 0 ? (100 * a) / b : null)
const delta = (cur, prev) => (prev > 0 && cur != null ? (100 * (cur - prev)) / prev : null)

/* ── data ─────────────────────────────────────────── */
// one call: the database returns the Toast days, the expenses and the spice orders already costed (fin_report_data)
async function loadAll(from, to) {
  const { data, error } = await sb.rpc('fin_report_data', { p_from: from, p_to: to })
  if (error) throw new Error(error.message)
  const num = (x, ks) => { for (const k of ks) if (x[k] != null) x[k] = Number(x[k]); return x }
  return {
    days: (data.days || []).map((r) => num(r, ['net_sales', 'third_party_sales', 'orders', 'labor_hours', 'labor_cost'])),
    exps: (data.exps || []).map((r) => num(r, ['amount'])),
    charges: (data.charges || []).map((r) => num(r, ['amount', 'missing'])),
    income: (data.income || []).map((r) => num(r, ['amount'])),
    labor: (data.labor || []).map((r) => num(r, ['amount'])),
  }
}


// totals for one store (or 'all') between two dates
function totals({ days, exps, charges = [], income = [], labor: extraLab = [], feePct = 0 }, from, to, store, burden) {
  const inR = (d) => d >= from && d <= to
  const ds = days.filter((r) => inR(r.business_date))
  const mine = store === 'all' ? ds : ds.filter((r) => r.store_code === store)
  const n = (v) => Number(v) || 0
  const sales = mine.reduce((a, r) => a + n(r.net_sales), 0)
  const allSales = ds.reduce((a, r) => a + n(r.net_sales), 0)
  const orders = mine.reduce((a, r) => a + n(r.orders), 0)
  const hours = mine.reduce((a, r) => a + n(r.labor_hours), 0)
  const wages = mine.reduce((a, r) => a + n(r.labor_cost), 0)
  const third = mine.reduce((a, r) => a + n(r.third_party_sales), 0)
  const fee = third * (feePct / 100)
  // other income (outside Toast): the store's own + its share (by sales) of company-wide income
  const allSales0 = ds.reduce((a, r) => a + n(r.net_sales), 0), part0 = store === 'all' ? 1 : allSales0 > 0 ? sales / allSales0 : 0
  const otherLabor = extraLab.filter((x) => inR(x.paid_on)).reduce((a, x) => a + n(x.amount) * (store === 'all' || x.store_code === store ? 1 : x.store_code == null ? part0 : 0), 0)
  const other = income.filter((x) => inR(x.received_on)).reduce((a, x) => a + n(x.amount) * (store === 'all' || x.store_code === store ? 1 : x.store_code == null ? part0 : 0), 0)
  const rev = sales - fee + other                               // what is left after the delivery apps' commission, plus other income
  const no3p = mine.filter((r) => n(r.net_sales) > 0 && r.third_party_sales == null).length
  const dayset = new Set(mine.filter((r) => n(r.net_sales) > 0).map((r) => r.business_date))
  // expenses: the store's own + its share (by sales) of company-wide ones
  const part = store === 'all' ? 1 : allSales > 0 ? sales / allSales : 0
  const byCat = {}, vend = {}   // vend: category → vendor → amount
  const addV = (c, v, a) => { (vend[c] ||= {}); vend[c][v] = (vend[c][v] || 0) + a }
  let nExp = 0, corp = 0
  for (const e of exps) {
    if (!inR(e.spent_on)) continue
    // corporate (management) expenses belong to no store: only on the company total, below the stores' profit
    if (e.corporate) { if (store === 'all') corp += n(e.amount); continue }
    const k = store === 'all' || e.store_code === store ? 1 : e.store_code == null ? part : 0
    if (!k) continue
    byCat[e.category] = (byCat[e.category] || 0) + n(e.amount) * k
    addV(e.category, vendorName(e.vendor), n(e.amount) * k)
    if (CATS.find((c) => c[0] === e.category)?.[2] !== 'out') nExp++
  }
  for (const c of charges) {
    if (!inR(c.spent_on) || (store !== 'all' && c.store_code !== store)) continue
    byCat.spices = (byCat.spices || 0) + n(c.amount); nExp++
    addV('spices', 'Production (spices & sauces)', n(c.amount))
  }
  const cogs = CATS.filter((c) => c[2] === 'cogs').reduce((a, c) => a + (byCat[c[0]] || 0), 0)
  const opex = CATS.filter((c) => c[2] === 'opex').reduce((a, c) => a + (byCat[c[0]] || 0), 0)
  const outside = CATS.filter((c) => c[2] === 'out').reduce((a, c) => a + (byCat[c[0]] || 0), 0)
  const burdenAmt = wages * (burden / 100)
  const labor = wages + burdenAmt + otherLabor                  // payroll from Toast + taxes & benefits + labor paid outside Toast
  const prime = cogs + labor
  const days_ = dayset.size
  return {
    sales, third, fee, other, otherLabor, corp, rev, no3p, vend, orders, hours, wages, burdenAmt, labor, byCat, cogs, opex, outside, prime, nExp, days: days_,
    profit: rev - prime - opex, avgTicket: orders ? sales / orders : null, splh: hours ? sales / hours : null,
    wage: hours ? wages / hours : null, perDay: days_ ? sales / days_ : null, perWeek: days_ ? (sales / days_) * 7 : null,
    laborPct: share(labor, rev), foodPct: nExp ? share(cogs, rev) : null, primePct: nExp ? share(prime, rev) : null,
    profitPct: nExp ? share(rev - prime - opex, rev) : null, opexPct: share(opex, rev),
    totalExp: prime + opex, totalPct: nExp ? share(prime + opex, rev) : null, feePct: share(fee, sales), thirdPct: share(third, sales),
  }
}

/* ── module ───────────────────────────────────────── */
export default function Finances({ me, ref_, route }) {
  const sub = (route[0] || '').split('?')[0]
  // top tabs; the P&L Report holds its own sections (Summary, Sales, Labor, Food Cost, Expenses)
  // who can do what: master everything; admin adds and edits expenses; viewer only sees. Settings: master only
  const isMaster = !!me.is_ws_admin
  const [finRole, setFinRole] = useState(isMaster ? 'master' : null)
  useEffect(() => { if (!isMaster) sb.rpc('fin_role').then(({ data }) => setFinRole(data || 'viewer')) }, [isMaster])
  const canEdit = finRole === 'master' || finRole === 'admin'
  const tabs = [['pl', 'P&L'], ['production', 'Production & Supply'], ['goals', 'Goals'], ['analytics', 'Analytics'], ...(canEdit ? [['invoices', 'Invoices']] : []), ...(isMaster ? [['settings', 'Settings', true]] : [])]
  // invoices waiting for review: the badge on the Invoices tab
  const [toReview, setToReview] = useState(0)
  const countReview = () => sb.from('fin_invoices').select('id', { count: 'exact', head: true }).eq('status', 'review').then(({ count }) => setToReview(count || 0))
  useEffect(() => { if (!canEdit) return; countReview(); const t = setInterval(countReview, 120000); addEventListener('fininv', countReview); return () => { clearInterval(t); removeEventListener('fininv', countReview) } }, [canEdit])
  const SECTIONS = [['pl', 'P&L Report'], ['sales', 'Sales'], ['labor', 'Labor'], ['food', 'Food Cost'], ['expenses', 'Cost Summary']]
  const cur = [...tabs, ...SECTIONS].find((t) => t[0] === sub) ? sub : 'pl'
  const inPL = SECTIONS.some((t) => t[0] === cur)
  const [preset, setPreset] = useState(() => { try { return sessionStorage.getItem('finPeriod') || 'thismonth' } catch { return 'thismonth' } })
  const [cFrom, setCFrom] = useState(''), [cTo, setCTo] = useState('')
  const [store, setStore] = useState('all')
  const [data, setData] = useState(null)
  const [cfg, setCfg] = useState(null)
  const [err, setErr] = useState('')
  const [tick, setTick] = useState(0)
  const [from, to] = periodRange(preset, cFrom, cTo)
  const len = daysBetween(from, to)
  const pFrom = addDay(from, -len), pTo = addDay(from, -1)                 // the period just before, same length
  const lyFrom = addDay(from, -364), lyTo = addDay(to, -364)               // same weekdays last year
  const ana = cur === 'analytics'   // Analytics: each chart has its own controls; it loads the last 13 months up to today
  const loadFrom = ana ? addDay(todayCT(), -400) : [lyFrom, pFrom, addDay(mondayOf(to), -7 * 25)].sort()[0]
  const loadTo = ana ? todayCT() : to
  useEffect(() => { try { sessionStorage.setItem('finPeriod', preset) } catch {} }, [preset])
  useEffect(() => {
    let live = true
    ;(async () => {
      try {
        setData(null)
        const [d, g, s] = await Promise.all([loadAll(loadFrom, loadTo), sb.from('fin_goals').select('*'), sb.from('fin_settings').select('*').maybeSingle()])
        if (!live) return
        const st = check(s), fp = st?.delivery_fee_pct == null ? 30 : Number(st.delivery_fee_pct)
        const hf = st?.history_from || '2026-01-01'   // the history cut-off: data before it is left out of every report
        const keep = (k) => (r) => r[k] >= hf
        setData({ days: d.days.filter(keep('business_date')), exps: d.exps.filter(keep('spent_on')), charges: d.charges.filter(keep('spent_on')), income: d.income.filter(keep('received_on')), labor: d.labor.filter(keep('paid_on')), feePct: fp })
        setCfg({ goals: check(g), burden: Number(st?.labor_burden_pct) || 0, feePct: fp, historyFrom: hf })
      } catch (e) { if (live) setErr(e.message) }
    })()
    return () => { live = false }
  }, [loadFrom, loadTo, tick])

  const stores = ref_.stores.filter((s) => s.active !== false)
  const storeName = (c) => (c == null ? 'All stores' : `${c} · ${ref_.stores.find((s) => s.code === c)?.name || ''}`)
  const goal = (scope, metric) => {
    if (metric === 'sales_month') {
      if (scope === 'all') { const gs = (cfg?.goals || []).filter((x) => x.metric === 'sales_month' && x.scope !== 'ALL'); return gs.length ? gs.reduce((a, x) => a + Number(x.target), 0) : null }
      const g = cfg?.goals.find((x) => x.scope === scope && x.metric === 'sales_month'); return g ? Number(g.target) : null
    }
    const g = cfg?.goals.find((x) => x.scope === (scope === 'all' ? 'ALL' : scope) && x.metric === metric) || (scope !== 'all' ? cfg?.goals.find((x) => x.scope === 'ALL' && x.metric === metric) : null)
    return g ? Number(g.target) : null
  }
  const ctx = { ref_, stores, storeName, store, from, to, pFrom, pTo, lyFrom, lyTo, data, cfg, goal, reload: () => setTick((t) => t + 1), setCfg, me, canEdit, isMaster }
  return (
    <>
      <nav className="tabs">
        {tabs.filter((t) => !t[2]).map(([k, l]) => <a key={k} href={'#fin/' + k} className={(k === 'pl' ? inPL : k === cur) ? 'on' : ''}>{l}{k === 'invoices' && toReview > 0 && <span className="taskbadge fintabbadge">{toReview}</span>}</a>)}
        <HelpTab />
        {isMaster && <a href="#fin/settings" className={'tabgear' + (cur === 'settings' ? ' on' : '')} aria-label="Finances settings" title="Settings"><Icon name="settings" size={20} /> <span>Settings</span></a>}
      </nav>
      <main className="fin">
        {!ana && cur !== 'invoices' && <div className="ofilters finfilter">
          {inPL && <div className="seg finsections">{SECTIONS.map(([k, l]) => <button key={k} className={cur === k ? 'on' : ''} onClick={() => { location.hash = '#fin/' + k }}>{l}</button>)}</div>}
          <div className="ofilterbar finperiodbar">
            <select value={preset} onChange={(e) => setPreset(e.target.value)} aria-label="Period">{PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <div className="ofilterbtns">
              <select value={store} onChange={(e) => setStore(e.target.value)} aria-label="Store">
                <option value="all">All stores</option>
                {stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
              </select>
              <button className="iconbtn refreshbtn" onClick={() => setTick((t) => t + 1)} aria-label="Refresh" title="Refresh"><Icon name="refresh" size={18} /></button>
            </div>
          </div>
          {preset === 'custom' && <div className="ofields finfields">
            <label>From<input type="date" value={cFrom} max={cTo || undefined} onChange={(e) => setCFrom(e.target.value)} /></label>
            <label>To<input type="date" value={cTo} min={cFrom || undefined} onChange={(e) => setCTo(e.target.value)} /></label>
          </div>}
          <div className="finrange"><b>{rangeLabel(from, to)}</b> · {store === 'all' ? 'All stores' : storeName(store)} <span className="muted">· compared with {rangeLabel(pFrom, pTo)}</span></div>
        </div>}
        {cur === 'invoices' && canEdit && <InvoiceReview stores={stores} storeName={storeName} canEdit={canEdit} reload={() => setTick((t) => t + 1)} />}
        {cur !== 'invoices' && err && <p className="error">{err}</p>}
        {cur !== 'invoices' && !err && (!data || !cfg) && <p className="muted">Loading…</p>}
        {cur !== 'invoices' && !err && data && cfg && <>
          {cur === 'pl' && <PL {...ctx} />}
          {cur === 'sales' && <Sales {...ctx} />}
          {cur === 'expenses' && <Expenses {...ctx} />}
          {cur === 'labor' && <Labor {...ctx} />}
          {cur === 'food' && <Food {...ctx} />}
          {cur === 'goals' && <Goals {...ctx} />}
          {cur === 'analytics' && <Analytics {...ctx} />}
          {cur === 'production' && <Production {...ctx} />}
          {cur === 'settings' && isMaster && <Settings {...ctx} />}
        </>}
      </main>
    </>
  )
}

/* ── shared pieces ────────────────────────────────── */
function Card({ title, sub, right, children, foot }) {
  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>{title}</h3>{sub && <span className="small">{sub}</span>}</div>{right && <div className="finheadright">{right}</div>}</div>
      {children}
      {foot && <div className="plcardfoot">{foot}</div>}
    </div>
  )
}
// goal: the goal shown in the card's top right corner (green when met, red when not)
function Stat({ label, value, note, main, tone, bad, goal, ok }) {
  return <div className={'plstat' + (main ? ' main' : '') + (tone ? ' ' + tone : '')}>{goal != null && <em className={'plgoal' + (ok == null ? '' : ok ? ' ok' : ' no')}>Goal {goal}</em>}<span>{label}</span><b className={bad ? 'bad' : ''}>{value}</b>{note && <small>{note}</small>}</div>
}
// change vs the previous period: green when it moves the good way
function Change({ v, good = 'up', pts }) {
  if (v == null || !isFinite(v)) return <span className="muted">—</span>
  const ok = good === 'up' ? v >= 0 : v <= 0
  return <span className={'spill ' + (Math.abs(v) < 0.05 ? 'even' : ok ? 'ok' : 'bad')}>{v > 0 ? '+' : ''}{v.toFixed(1)}{pts ? ' pts' : '%'}</span>
}
const changeNote = (cur, prev, word = 'previous period') => { const d = delta(cur, prev); return d == null ? `no data for the ${word}` : `${d > 0 ? '+' : ''}${d.toFixed(1)}% vs ${word}` }
function GoalPill({ v, goal, dir, money: isMoney }) {
  if (goal == null || v == null) return null
  const ok = dir === 'up' ? v >= goal : v <= goal
  return <span className={'spill ' + (ok ? 'ok' : 'bad')} title={`Goal ${isMoney ? m0(goal) : pct(goal)}`}>{ok ? 'On goal' : 'Off goal'} · {isMoney ? m0(goal) : pct(goal, 0)}</span>
}
function NoExpenses() {
  return <p className="finnote"><Icon name="wallet" size={16} /><span>No purchases or expenses recorded for this period yet, so food cost, prime cost and profit can’t be calculated. Add them in <a href="#fin/food">Food Cost</a>.</span></p>
}
function useTip() {
  const [tip, setTip] = useState(null)
  return [tip ? <div className="tip" style={{ left: tip.x + 12, top: tip.y + 12 }}>{tip.text}</div> : null, setTip]
}
function csvDownload(name, rows) {
  const esc = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v))
  const blob = new Blob([rows.map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv' })
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

/* ── P&L Statement: sales, then each cost block broken down (food cost by supplier, the rest by kind and supplier) ── */
function groupRows(T, P, cats, by) {
  // by 'vendor': one row per supplier, its categories inside; by 'cat': one row per category, its suppliers inside
  const rows = {}
  const put = (src, which) => { for (const c of cats) for (const [v, a] of Object.entries(src.vend[c] || {})) {
    const [k, sub] = by === 'vendor' ? [v, catName(c)] : [catName(c), v]
    const r = (rows[k] ||= { key: k, cur: 0, prev: 0, kids: {} }); r[which] += a
    const kd = (r.kids[sub] ||= { key: sub, cur: 0, prev: 0 }); kd[which] += a } }
  put(T, 'cur'); put(P, 'prev')
  return Object.values(rows).map((r) => ({ ...r, kids: Object.values(r.kids).sort((a, b) => b.cur - a.cur || b.prev - a.prev) })).sort((a, b) => b.cur - a.cur || b.prev - a.prev)
}
function Statement({ T, P, has, cfg, g }) {
  const [open, setOpen] = useState({})
  const tog = (k) => setOpen((o) => ({ ...o, [k]: !o[k] }))
  const pc = (v, base) => pct(share(v, base))
  const food = groupRows(T, P, CATS.filter((c) => c[2] === 'cogs').map((c) => c[0]), 'vendor')
  const opex = groupRows(T, P, CATS.filter((c) => c[2] === 'opex').map((c) => c[0]), 'cat')
  const out = groupRows(T, P, CATS.filter((c) => c[2] === 'out').map((c) => c[0]), 'cat')
  const maxFood = Math.max(1, ...food.map((r) => r.cur))
  const Row = ({ label, cur, prev, cost, bold, hi, goalKey, base = T.rev, pbase = P.rev, noPct, k, kids, depth = 0, bar, neg }) => (
    <>
      <tr className={(bold ? 'finbold' : '') + (hi ? ' finhi' : '') + (depth ? ' finkid' : '') + (kids?.length ? ' finopen' : '')} onClick={kids?.length ? () => tog(k) : undefined}>
        <td className="left">{kids?.length ? <span className={'fincaret' + (open[k] ? ' on' : '')} /> : depth ? null : <span className="fincaret none" />}{label}
          {goalKey && g(goalKey) != null && <span className="muted small"> · goal {pct(g(goalKey), 0)}</span>}</td>
        <td className={neg && cur < 0 ? 'neg' : ''}>{cur < 0 ? '−' + m0(-cur) : m0(cur)}</td>
        <td>{noPct ? '' : pc(Math.abs(cur), base)}</td>
        <td className="finbarcell">{bar != null && <span className="finvbar"><i style={{ width: `${Math.max(2, 100 * bar)}%` }} /></span>}</td>
        <td className="muted">{prev ? m0(prev) : '—'}</td>
        <td><Change v={delta(Math.abs(cur), Math.abs(prev))} good={cost ? 'down' : 'up'} /></td>
      </tr>
      {kids?.length > 0 && open[k] && kids.map((c) => <Row key={c.key} label={c.key} cur={c.cur} prev={c.prev} cost={cost} depth={1} />)}
    </>
  )
  const Sec = ({ t }) => <tr className="finsec"><td className="left" colSpan={6}>{t}</td></tr>
  const parts = [['Food cost', T.cogs, '#d62828'], ['Labor', T.labor, '#f77f00'], ['Operating expenses', T.opex, '#7a7a7a'], ['Delivery apps', T.fee, '#9b5de5'], [T.sales - T.fee - T.cogs - T.labor - T.opex >= 0 ? 'Profit' : 'Loss', Math.abs(T.sales - T.fee - T.cogs - T.labor - T.opex), T.sales - T.fee - T.cogs - T.labor - T.opex >= 0 ? '#2a9d8f' : '#222']].filter((x) => x[1] > 0)
  const tot = parts.reduce((a, x) => a + x[1], 0)
  return (
    <>
    {has && T.sales > 0 && <div className="finsplit">
      <div className="finsplitlbl">Where each sales dollar went</div>
      <div className="finsplitbar">{parts.map(([l, v, c]) => <i key={l} style={{ width: `${(100 * v) / tot}%`, background: c }} title={`${l}: ${m0(v)}`} />)}</div>
      <div className="finsplitleg">{parts.map(([l, v, c]) => <span key={l}><b style={{ background: c }} />{l} <strong>{pct(share(v, T.sales), 0)}</strong> <span className="muted">{m0(v)}</span></span>)}</div>
    </div>}
    <div className="scroll"><table className="grid pltable fintable finstate">
      <thead><tr><th className="left">Line</th><th>Amount</th><th>% of net sales</th><th></th><th>Previous period</th><th>Change</th></tr></thead>
      <tbody>
        <Sec t="Sales" />
        <Row label="Gross sales (Toast)" cur={T.sales} prev={P.sales} noPct />
        <Row label={`Delivery apps commission (${cfg.feePct}% of ${m0(T.third)} app sales)`} cur={-T.fee} prev={-P.fee} cost />
        <Row label="Net sales" cur={T.rev} prev={P.rev} bold noPct />
        <Sec t="Food cost · by supplier" />
        {!has && <tr><td className="left muted" colSpan={6}>No purchases recorded for this period yet.</td></tr>}
        {food.map((r) => <Row key={r.key} k={'f:' + r.key} label={r.key} cur={r.cur} prev={r.prev} cost kids={r.kids.length > 1 ? r.kids : null} bar={r.cur / maxFood} />)}
        {has && <Row label="Total food cost" cur={T.cogs} prev={P.cogs} cost bold hi goalKey="food_pct" />}
        <Sec t="Labor" />
        <Row label="Wages (Toast)" cur={T.wages} prev={P.wages} cost />
        <Row label={`Payroll taxes & benefits (${cfg.burden}%)`} cur={T.burdenAmt} prev={P.burdenAmt} cost />
        <Row label="Total labor" cur={T.labor} prev={P.labor} cost bold hi goalKey="labor_pct" />
        {has && <Row label="Prime cost (food + labor)" cur={T.prime} prev={P.prime} cost bold goalKey="prime_pct" />}
        <Sec t="Operating expenses · by kind" />
        {!opex.length && <tr><td className="left muted" colSpan={6}>None recorded for this period.</td></tr>}
        {opex.map((r) => <Row key={r.key} k={'o:' + r.key} label={r.key} cur={r.cur} prev={r.prev} cost kids={r.kids} />)}
        {opex.length > 0 && <Row label="Total operating expenses" cur={T.opex} prev={P.opex} cost bold />}
        {has && <Row label="Total cost (food + labor + operating)" cur={T.totalExp} prev={P.totalExp} cost bold hi />}
        {has && <Row label="Operating profit" cur={T.profit} prev={P.profit} bold hi neg goalKey="profit_pct" />}
        {out.length > 0 && <Sec t="Not in the store P&L" />}
        {out.map((r) => <Row key={r.key} k={'x:' + r.key} label={r.key} cur={r.cur} prev={r.prev} cost noPct kids={r.kids} />)}
      </tbody>
    </table></div>
    </>
  )
}

/* ── P&L Report ───────────────────────────────────── */
function PL({ data, cfg, store, stores, storeName, from, to, pFrom, pTo, goal }) {
  const T = totals(data, from, to, store, cfg.burden)
  const P = totals(data, pFrom, pTo, store, cfg.burden)
  const has = T.nExp > 0
  const g = (m) => goal(store, m)
  // the cards show the % big and the dollars small, or the other way round (Net sales is always in dollars)
  const [big, , two, bigBar] = useBig()
  const line = (label, cur, prev, opts = {}) => ({ label, cur, prev, ...opts })
  const L = [
    { head: 'Sales' },
    line('Gross sales (Toast)', T.sales, P.sales, { noPct: true }),
    line(`Delivery apps commission (${cfg.feePct}% of ${m0(T.third)} app sales)`, -T.fee, -P.fee, { gross: true }),
    ...(T.other || P.other ? [line('Other income (outside Toast)', T.other, P.other, { noPct: true })] : []),
    line('Net sales', T.rev, P.rev, { bold: true }),
    line('Orders', T.orders, P.orders, { count: true }),
    line('Average ticket', T.avgTicket, P.avgTicket, { cents: true, noPct: true }),
    { head: 'Cost of goods sold' },
    ...CATS.filter((c) => c[2] === 'cogs').map((c) => line(c[1], T.byCat[c[0]] || 0, P.byCat[c[0]] || 0, { cost: true, needs: true })),
    line('Total cost of goods', T.cogs, P.cogs, { bold: true, cost: true, goal: 'food_pct', needs: true }),
    { head: 'Labor' },
    line('Wages (Toast)', T.wages, P.wages, { cost: true }),
    line(`Payroll taxes & benefits (${cfg.burden}%)`, T.burdenAmt, P.burdenAmt, { cost: true }),
    ...(T.otherLabor || P.otherLabor ? [line('Other labor (outside Toast)', T.otherLabor, P.otherLabor, { cost: true })] : []),
    line('Total labor', T.labor, P.labor, { bold: true, cost: true, goal: 'labor_pct' }),
    line('Prime cost', T.prime, P.prime, { bold: true, cost: true, goal: 'prime_pct', hi: true, needs: true }),
    { head: 'Operating expenses' },
    ...CATS.filter((c) => c[2] === 'opex').map((c) => line(c[1], T.byCat[c[0]] || 0, P.byCat[c[0]] || 0, { cost: true })),
    line('Total operating expenses', T.opex, P.opex, { bold: true, cost: true }),
    line('Operating profit', T.profit, P.profit, { bold: true, hi: true, goal: 'profit_pct', profit: true, needs: true }),
    ...(store === 'all' && (T.corp || P.corp) ? [
      { head: 'Corporate' },
      line('Corporate overhead (management)', T.corp, P.corp, { cost: true }),
      line('Profit after corporate', T.profit - T.corp, P.profit - P.corp, { bold: true, hi: true, profit: true, needs: true })] : []),
    { head: 'Not in the store P&L' },
    ...CATS.filter((c) => c[2] === 'out').map((c) => line(c[1], T.byCat[c[0]] || 0, P.byCat[c[0]] || 0, { cost: true, noPct: true })),
  ]
  const pctOf = (l, v, S, G) => (l.count || l.noPct ? null : share(l.gross ? -v : v, l.gross ? G : S))
  const per = stores.map((s) => ({ s, t: totals(data, from, to, s.code, cfg.burden) })).filter((x) => x.t.sales > 0 || x.t.nExp > 0)
  const all = totals(data, from, to, 'all', cfg.burden)
  const csv = () => csvDownload(`BHC P&L ${from} to ${to}.csv`, [
    ['Store', 'Gross sales', 'Delivery app sales', 'App commission', 'Net sales', 'Orders', 'Avg ticket', 'Food cost', 'Food %', 'Labor', 'Labor %', 'Prime cost', 'Prime %', 'Total cost', 'Total cost %', 'Operating expenses', 'Operating profit', 'Profit %'],
    ...[...per, { s: { code: 'ALL', name: 'All stores' }, t: all }].map(({ s, t }) => [`${s.code} ${s.name}`, t.sales.toFixed(2), t.third.toFixed(2), t.fee.toFixed(2), t.rev.toFixed(2), t.orders, t.avgTicket?.toFixed(2), t.cogs.toFixed(2), t.foodPct?.toFixed(1), t.labor.toFixed(2), t.laborPct?.toFixed(1), t.prime.toFixed(2), t.primePct?.toFixed(1), t.totalExp.toFixed(2), t.totalPct?.toFixed(1), t.opex.toFixed(2), has ? t.profit.toFixed(2) : '', t.profitPct?.toFixed(1)]),
  ])
  return (
    <section>
      {bigBar}
      <div className="plstats plstats3">
        {(() => { const gm = goal(store, 'sales_month'), gp = gm != null ? gm * daysBetween(from, to) / 30.44 : null; return <Stat main label="Net sales" value={m0(T.rev)} note={`${m0(T.sales)} gross · ${m0(T.fee)} app commission${gp ? ` · ${pct(100 * T.rev / gp, 0)} of goal` : ''}`} goal={gp ? m0(gp) : null} ok={gp ? T.rev >= gp : null} /> })()}
        {(() => { const [v, n] = two(T.totalPct, m0(T.totalExp)); const gt = g('profit_pct') != null ? 100 - g('profit_pct') : null; return <Stat tone="dark" label="Total cost" value={has ? v : '—'} note={has ? n : 'needs expenses'} goal={gt != null ? pctG(gt) : null} ok={gt != null && has && T.totalPct != null ? T.totalPct <= gt : null} /> })()}
        {(() => { const [v, n] = two(T.profitPct, (T.profit < 0 ? '-' : '') + m0(Math.abs(T.profit)), ` · ${changeNote(T.profit, P.profit)}`); return <Stat tone={T.profit >= 0 ? 'green' : 'loss'} label={T.profit >= 0 ? 'Profit' : 'Loss'} value={has ? v : '—'} note={has ? n : 'needs expenses'} goal={g('profit_pct') != null ? pctG(g('profit_pct')) : null} ok={has && g('profit_pct') != null ? T.profitPct >= g('profit_pct') : null} /> })()}
      </div>
      <div className="plstats plstats4">
        {(() => { const [v, n] = two(T.foodPct, m0(T.cogs)); return <Stat label="Food cost" value={has ? v : '—'} note={has ? n : 'no purchases yet'} bad={has && g('food_pct') != null && T.foodPct > g('food_pct')} goal={g('food_pct') != null ? pctG(g('food_pct')) : null} ok={g('food_pct') != null && T.foodPct != null ? T.foodPct <= g('food_pct') : null} /> })()}
        {(() => { const [v, n] = two(T.laborPct, m0(T.labor)); return <Stat label="Labor" value={v} note={n} bad={g('labor_pct') != null && T.laborPct > g('labor_pct')} goal={g('labor_pct') != null ? pctG(g('labor_pct')) : null} ok={g('labor_pct') != null && T.laborPct != null ? T.laborPct <= g('labor_pct') : null} /> })()}
        {(() => { const [v, n] = two(T.primePct, m0(T.prime)); return <Stat label="Prime cost" value={has ? v : '—'} note={has ? n : 'needs food cost'} bad={has && g('prime_pct') != null && T.primePct > g('prime_pct')} goal={g('prime_pct') != null ? pctG(g('prime_pct')) : null} ok={g('prime_pct') != null && T.primePct != null ? T.primePct <= g('prime_pct') : null} /> })()}
        {(() => { const [v, n] = two(T.opexPct, m0(T.opex)); return <Stat label="Other expenses" value={has ? v : '—'} note={has ? n : 'needs expenses'} /> })()}
      </div>
      {(() => {   // Toast days still missing in this period → the % are not final
        const last = to < todayCT() ? to : addDay(todayCT(), -1)
        if (last < from) return null
        const want = daysBetween(from, last)
        const got = new Set(data.days.filter((r) => r.business_date >= from && r.business_date <= last && (store === 'all' || r.store_code === store)).map((r) => r.business_date)).size
        return got < want ? <p className="finwarn"><b>Toast sales loaded for {got} of {want} days</b> in this period. Purchases are complete, so the percentages read high until the missing days come in.</p> : null
      })()}
      {!has && <NoExpenses />}
      <Card title="P&L Statement" sub={`${store === 'all' ? 'All stores' : storeName(store)} · ${rangeLabel(from, to)} · tap a line to see what is in it`}>
        <Statement T={T} P={P} has={has} cfg={cfg} g={g} />
      </Card>
      <Card title="P&L by Store" sub={`${rangeLabel(from, to)} · red: off the store's goal`} right={<button onClick={csv}>Download CSV</button>}>
        <div className="scroll"><table className="grid pltable fintable">
          <thead><tr><th className="left">Store</th><th>Gross sales</th><th>App commission</th><th>Net sales</th><th>Orders</th><th>Avg ticket</th><th>Food %</th><th>Labor %</th><th>Prime %</th><th>Total cost %</th><th>Operating profit</th><th>Profit %</th></tr></thead>
          <tbody>
            {per.map(({ s, t }) => (
              <tr key={s.code}>
                <td className="left"><b>{s.code}</b> · {s.name}</td>
                <td>{m0(t.sales)}</td><td>{m0(t.fee)}</td><td>{m0(t.rev)}</td><td>{t.orders.toLocaleString('en-US')}</td><td>{money(t.avgTicket)}</td>
                <td className={over(t.foodPct, goal(s.code, 'food_pct')) ? 'neg' : ''}>{pct(t.foodPct)}</td>
                <td className={over(t.laborPct, goal(s.code, 'labor_pct')) ? 'neg' : ''}>{pct(t.laborPct)}</td>
                <td className={over(t.primePct, goal(s.code, 'prime_pct')) ? 'neg' : ''}>{pct(t.primePct)}</td><td>{pct(t.totalPct)}</td>
                <td className={t.profit < 0 && has ? 'neg' : ''}>{has ? m0(t.profit) : '—'}</td><td className={has && under(t.profitPct, goal(s.code, 'profit_pct')) ? 'neg' : ''}>{pct(t.profitPct)}</td>
              </tr>))}
            <tr className="finbold"><td className="left">All stores</td><td>{m0(all.sales)}</td><td>{m0(all.fee)}</td><td>{m0(all.rev)}</td><td>{all.orders.toLocaleString('en-US')}</td><td>{money(all.avgTicket)}</td><td>{pct(all.foodPct)}</td><td>{pct(all.laborPct)}</td><td>{pct(all.primePct)}</td><td>{pct(all.totalPct)}</td><td>{has ? m0(all.profit) : '—'}</td><td>{pct(all.profitPct)}</td></tr>
          </tbody>
        </table></div>
      </Card>
      {T.no3p > 0 && <p className="muted small">Delivery-app sales are still coming in from Toast for {T.no3p} store-day(s) of this period; their commission is not taken off yet.</p>}
      <p className="muted small">Gross sales are Toast sales net of discounts, before tax and tips. Net sales take off the delivery apps’ commission ({cfg.feePct}% of their sales, set in Settings); food, labor, prime and profit % are on net sales. Spices &amp; Sauces is what each store ordered from Production, at recipe cost. Labor is Toast wages (overtime at 1.5×) plus the payroll taxes &amp; benefits percentage set in Settings. Expenses without a store are shared among the stores by their sales.</p>
    </section>
  )
}

/* ── Sales ────────────────────────────────────────── */
/* ── Expenses: every cost of the period, by kind or by supplier (tap one to see the other) ── */
const KIND_ORDER = ['Food cost', 'Labor', 'Other expenses', 'Production (not in store P&L)']
function expenseLines(t, cfg) {
  // one line per (category, supplier); labor and the delivery-app commission come from Toast
  const out = []
  for (const [c, vs] of Object.entries(t.vend || {})) {
    const kind = CATS.find((x) => x[0] === c)?.[2]
    const group = kind === 'cogs' ? 'Food cost' : kind === 'out' ? 'Production (not in store P&L)' : 'Other expenses'
    for (const [v, a] of Object.entries(vs)) out.push({ cat: catName(c), sup: v, group, a })
  }
  if (t.wages) out.push({ cat: 'Wages', sup: 'Payroll (Toast)', group: 'Labor', a: t.wages })
  if (t.burdenAmt) out.push({ cat: `Payroll taxes & benefits (${cfg.burden}%)`, sup: 'Payroll (Toast)', group: 'Labor', a: t.burdenAmt })
  return out
}
function Expenses(props) {
  const [expForm, setExpForm] = useState(null)
  const { data, cfg, store, from, to, pFrom, pTo, goal } = props
  const [by, setBy] = useState('cat')
  const [open, setOpen] = useState({})
  const [, , two, bigBar] = useBig()
  const T = totals(data, from, to, store, cfg.burden), P = totals(data, pFrom, pTo, store, cfg.burden)
  const cur = expenseLines(T, cfg), prev = expenseLines(P, cfg)
  const inStore = (l) => l.group !== 'Production (not in store P&L)'
  const key = (l) => (by === 'cat' ? l.cat : inStore(l) ? l.sup : `${l.sup} · for Production`), sub = (l) => (by === 'cat' ? l.sup : l.cat)
  const rows = {}
  const put = (ls, w) => { for (const l of ls) {
    const r = (rows[key(l)] ||= { k: key(l), group: l.group, prod: !inStore(l), cur: 0, prev: 0, kids: {} }); r[w] += l.a
    const kd = (r.kids[sub(l)] ||= { k: sub(l), cur: 0, prev: 0 }); kd[w] += l.a } }
  put(cur, 'cur'); put(prev, 'prev')
  const list = Object.values(rows).map((r) => ({ ...r, kids: Object.values(r.kids).sort((a, b) => b.cur - a.cur) }))
  const total = cur.filter(inStore).reduce((a, l) => a + l.a, 0), ptotal = prev.filter(inStore).reduce((a, l) => a + l.a, 0)
  const max = Math.max(1, ...list.map((r) => r.cur))
  const groups = by === 'cat' ? KIND_ORDER.map((g) => [g, list.filter((r) => r.group === g).sort((a, b) => b.cur - a.cur)]).filter(([, l]) => l.length)
    : (() => {
        return [['In the store P&L', list.filter((r) => !r.prod)], ['Production (not in store P&L)', list.filter((r) => r.prod)]]
          .map(([g, l]) => [g, l.sort((x, y) => y.cur - x.cur)]).filter(([, l]) => l.length) })()
  const tog = (k) => setOpen((o) => ({ ...o, [k]: !o[k] }))
  return (
    <section>
      <TopBar show={props.canEdit} label="+ Add expense" onAdd={() => setExpForm(blank())} bar={bigBar} />
      <ExpenseList {...props} part="form" form={expForm} setForm={setExpForm} />
      <div className="plstats plstats3">
        <Stat main label="Net sales" value={m0(T.rev)} note={`${m0(T.sales)} gross − ${m0(T.fee)} app commission`} />
        {(() => { const [v, n] = two(share(total, T.rev), m0(total), ` · ${changeNote(total, ptotal)}`); return <Stat tone="dark" label="Total expenses" value={v} note={n} /> })()}
        {(() => { const [v, n] = two(share(T.rev - total, T.rev), (T.rev - total < 0 ? '-' : '') + m0(Math.abs(T.rev - total))); const gp = goal(store, 'profit_pct'), pp = share(T.rev - total, T.rev); return <Stat tone={T.rev - total >= 0 ? 'green' : 'loss'} label={T.rev - total >= 0 ? 'Profit' : 'Loss'} value={v} note={n} goal={gp != null ? pctG(gp) : null} ok={gp != null && pp != null ? pp >= gp : null} /> })()}
      </div>
      <div className="plstats plstats5">
        {['Food cost', 'Labor', 'Other expenses'].map((g) => { const v = cur.filter((l) => l.group === g).reduce((a, l) => a + l.a, 0); const [a, b] = two(share(v, T.rev), m0(v)); const gk = { 'Food cost': 'food_pct', Labor: 'labor_pct' }[g], gv = gk ? goal(store, gk) : null, pv = share(v, T.rev); return <Stat key={g} label={g} value={a} note={b} goal={gv != null ? pctG(gv) : null} ok={gv != null && pv != null ? pv <= gv : null} /> })}
      </div>
      <Card title="Cost Summary" sub={`${rangeLabel(from, to)} · tap a line to see ${by === 'cat' ? 'the suppliers' : 'the categories'}`}>
        <div className="finexpby"><div className="seg">{[['cat', 'By category'], ['sup', 'By supplier']].map(([k, l]) => <button key={k} className={by === k ? 'on' : ''} onClick={() => { setBy(k); setOpen({}) }}>{l}</button>)}</div></div>
        <div className="scroll"><table className="grid pltable fintable finstate">
          <thead><tr><th className="left">{by === 'cat' ? 'Category' : 'Supplier'}</th><th>Amount</th><th>% of net sales</th><th>% of expenses</th><th></th><th>Previous period</th><th>Change</th></tr></thead>
          <tbody>
            {groups.map(([g, ls]) => (
              <React.Fragment key={g}>
                <tr className="finsec"><td className="left" colSpan={7}>{g}</td></tr>
                {ls.map((r) => (
                  <React.Fragment key={r.k}>
                    <tr className={'finopen'} onClick={() => tog(r.k)}>
                      <td className="left"><span className={'fincaret' + (open[r.k] ? ' on' : '')} />{r.k}</td>
                      <td>{m0(r.cur)}</td>
                      <td>{g.startsWith('Production') ? '' : pct(share(r.cur, T.rev))}</td>
                      <td>{g.startsWith('Production') ? '' : pct(share(r.cur, total))}</td>
                      <td className="finbarcell"><span className="finvbar"><i style={{ width: `${Math.max(2, (100 * r.cur) / max)}%` }} /></span></td>
                      <td className="muted">{r.prev ? m0(r.prev) : '—'}</td>
                      <td><Change v={delta(r.cur, r.prev)} good="down" /></td>
                    </tr>
                    {open[r.k] && r.kids.map((c) => (
                      <tr key={c.k} className="finkid">
                        <td className="left">{c.k}</td><td>{m0(c.cur)}</td><td>{g.startsWith('Production') ? '' : pct(share(c.cur, T.rev))}</td><td>{g.startsWith('Production') ? '' : pct(share(c.cur, total))}</td><td></td>
                        <td className="muted">{c.prev ? m0(c.prev) : '—'}</td><td><Change v={delta(c.cur, c.prev)} good="down" /></td>
                      </tr>))}
                  </React.Fragment>))}
              </React.Fragment>))}
            <tr className="finbold finhi"><td className="left">Total expenses (store)</td><td>{m0(total)}</td><td>{pct(share(total, T.rev))}</td><td>100%</td><td></td><td className="muted">{ptotal ? m0(ptotal) : '—'}</td><td><Change v={delta(total, ptotal)} good="down" /></td></tr>
          </tbody>
        </table></div>
        <p className="muted small">Every % is on net sales: Toast sales minus the delivery apps’ commission (that commission is taken off sales, so it is not listed here as an expense). Shared company bills are split among the stores by their share of net sales. Production buys raw ingredients for the spice blends; the stores pay for them through Spices &amp; Sauces, so Production is shown apart.</p>
      </Card>
      <ExpenseList {...props} form={expForm} setForm={setExpForm} />
    </section>
  )
}

function Sales(props) {
  const { data, cfg, store, stores, from, to, pFrom, pTo, lyFrom, lyTo, goal } = props
  const [, , two, bigBar] = useBig()
  const [tipEl, setTip] = useTip()
  const [vals, setVals] = useState(false)
  const [incForm, setIncForm] = useState(null)
  const T = totals(data, from, to, store, cfg.burden), P = totals(data, pFrom, pTo, store, cfg.burden), LY = totals(data, lyFrom, lyTo, store, cfg.burden)
  const series = bucketSeries(data, from, to, store, cfg.burden, (t) => t.sales)
  const per = stores.map((s) => ({ s, t: totals(data, from, to, s.code, cfg.burden), p: totals(data, pFrom, pTo, s.code, cfg.burden), ly: totals(data, lyFrom, lyTo, s.code, cfg.burden) })).filter((x) => x.t.sales > 0 || x.p.sales > 0)
  const mg = goal(store, 'sales_month'), mgPeriod = mg != null ? mg * daysBetween(from, to) / 30.44 : null   // the monthly goal for this period's days
  // average sales by weekday (days with sales only)
  const wd = (code) => { const sum = Array(7).fill(0), n = Array(7).fill(0); for (const r of data.days) { if (r.business_date < from || r.business_date > to || (code !== 'all' && r.store_code !== code) || !(Number(r.net_sales) > 0)) continue; const k = dowOf(r.business_date); sum[k] += Number(r.net_sales) } const seen = {}; for (const r of data.days) { if (r.business_date < from || r.business_date > to || (code !== 'all' && r.store_code !== code) || !(Number(r.net_sales) > 0)) continue; const key = r.business_date; if (!seen[key]) { seen[key] = 1; n[dowOf(key)]++ } } return sum.map((s, i) => (n[i] ? s / n[i] : null)) }
  const wdRows = [...(store === 'all' ? stores.filter((s) => per.some((x) => x.s.code === s.code)) : stores.filter((s) => s.code === store)).map((s) => ({ k: s.code, label: `${s.code} · ${s.name}`, v: wd(s.code) })), ...(store === 'all' ? [{ k: 'all', label: 'All stores', v: wd('all'), bold: true }] : [])]
  return (
    <section>
      <TopBar show={props.canEdit} label="+ Add income" onAdd={() => setIncForm(blankManual('income'))} bar={bigBar} />
      {props.canEdit && incForm && <ManualForm kind="income" {...props} form={incForm} setForm={setIncForm} />}
      <div className="plstats plstats3">
        <Stat label="Net sales (Toast)" value={m0(T.sales)} note={changeNote(T.sales, P.sales)} />
        {(() => { const [v, n] = two(share(T.fee, T.sales), m0(T.fee), ` · ${cfg.feePct}% of ${m0(T.third)} app sales`); return <Stat tone="dark" label="Delivery apps commission" value={v} note={n} /> })()}
        <Stat main label="Net sales after fees" value={m0(T.rev)} note={mgPeriod ? `${pct(100 * T.rev / mgPeriod, 0)} of goal · ${T.rev >= mgPeriod ? m0(T.rev - mgPeriod) + ' above it' : m0(mgPeriod - T.rev) + ' to go'}` : changeNote(T.rev, P.rev)} goal={mgPeriod != null ? m0(mgPeriod) : null} ok={mgPeriod != null ? T.rev >= mgPeriod : null} />
      </div>
      <div className="plstats plstats3">
        <Stat label="Orders" value={T.orders.toLocaleString('en-US')} note={changeNote(T.orders, P.orders)} />
        <Stat label="Average ticket" value={money(T.avgTicket)} note={changeNote(T.avgTicket, P.avgTicket)} />
        <Stat label="Sales per week" value={m0(T.perWeek)} note={LY.sales ? changeNote(T.sales, LY.sales, 'same days last year') : `${T.days} day(s) with sales`} />
      </div>
      <Card title="Sales Trend" sub={`Net sales (Toast) · ${series.byWeek ? 'week by week (Monday start)' : 'day by day'} · ${rangeLabel(from, to)}`}>
        <div className="fincardbar"><div className="seg"><button className={vals ? 'on' : ''} onClick={() => setVals(!vals)}>{vals ? 'Hide values' : 'Show values'}</button></div></div>
        <div className="finchart"><Columns data={series.pts} color="#3d3d3d" fmt={m0} onTip={setTip} tipText={(d) => `${d.long}: ${m0(d.v)}`} values={vals} /></div>
      </Card>
      <Card title="Sales by Store" sub={`${rangeLabel(from, to)} · vs ${rangeLabel(pFrom, pTo)}, the same days last year, and the monthly goal taken for these days (net sales after fees)`}>
        <div className="scroll"><table className="grid pltable fintable">
          <thead><tr><th className="left">Store</th><th>Net sales</th><th>Share</th><th>Orders</th><th>Avg ticket</th><th>Per week</th><th>Previous period</th><th>Change</th><th>Last year</th><th>Change</th><th>Goal</th><th>Of goal</th></tr></thead>
          <tbody>
            {per.map(({ s, t, p, ly }) => (
              <tr key={s.code}><td className="left"><b>{s.code}</b> · {s.name}</td><td>{m0(t.sales)}</td><td>{pct(share(t.sales, totals(data, from, to, 'all', cfg.burden).sales))}</td>
                <td>{t.orders.toLocaleString('en-US')}</td><td>{money(t.avgTicket)}</td><td>{m0(t.perWeek)}</td>
                <td className="muted">{p.sales ? m0(p.sales) : '—'}</td><td><Change v={delta(t.sales, p.sales)} /></td>
                <td className="muted">{ly.sales ? m0(ly.sales) : '—'}</td><td><Change v={delta(t.sales, ly.sales)} /></td>
                {(() => { const gm = goal(s.code, 'sales_month'), gp = gm != null ? gm * daysBetween(from, to) / 30.44 : null, r = gp ? t.rev / gp : null; return <><td className="muted">{gp ? m0(gp) : '—'}</td><td>{r == null ? '—' : <span className={'spill ' + (r >= 1 ? 'ok' : 'bad')}>{pct(100 * r, 0)}</span>}</td></> })()}</tr>))}
            {store === 'all' && <tr className="finbold"><td className="left">All stores</td><td>{m0(T.sales)}</td><td>100%</td><td>{T.orders.toLocaleString('en-US')}</td><td>{money(T.avgTicket)}</td><td>{m0(T.perWeek)}</td><td className="muted">{P.sales ? m0(P.sales) : '—'}</td><td><Change v={delta(T.sales, P.sales)} /></td><td className="muted">{LY.sales ? m0(LY.sales) : '—'}</td><td><Change v={delta(T.sales, LY.sales)} /></td>{(() => { const r = mgPeriod ? T.rev / mgPeriod : null; return <><td className="muted">{mgPeriod ? m0(mgPeriod) : '—'}</td><td>{r == null ? '—' : <span className={'spill ' + (r >= 1 ? 'ok' : 'bad')}>{pct(100 * r, 0)}</span>}</td></> })()}</tr>}
          </tbody>
        </table></div>
      </Card>
      {(() => { const months = monthList(data, cfg, store, to); return months.length > 1 && mg != null && <Card title="Sales vs Goal by Month" sub={`${store === 'all' ? 'All stores' : stores.find((x) => x.code === store)?.name || store} · net sales after fees against the monthly goal of ${m0(mg)}${months.some((x) => x.partial) ? ' · * month so far, against the goal for its days' : ''}`}>
        <div className="scroll"><table className="grid pltable fintable">
          <thead><tr><th className="left">Month</th><th className="left finbarcol"></th><th>Net sales</th><th>Goal</th><th>Of goal</th><th>Difference</th></tr></thead>
          <tbody>{months.map((x) => { const gp = x.partial ? mg * daysBetween(x.k, x.b) / daysBetween(x.k, addDay(addDay(x.k, 32).slice(0, 7) + '-01', -1)) : mg, r = x.t.rev / gp; return (
            <tr key={x.k}><td className="left"><b>{mlabel(x)}</b></td><td className="left finbarcol"><span className={'finbar' + (r < 1 ? ' bad' : '')}><i style={{ width: `${Math.min(100, r * 100)}%` }} /></span></td>
              <td>{m0(x.t.rev)}</td><td className="muted">{m0(gp)}</td><td><span className={'spill ' + (r >= 1 ? 'ok' : 'bad')}>{pct(100 * r, 0)}</span></td><td className={r >= 1 ? 'good' : 'bad'}>{r >= 1 ? '+' : '-'}{m0(Math.abs(x.t.rev - gp))}</td></tr>) })}</tbody>
        </table></div>
      </Card> })()}
      <Card title="Average Sales by Weekday" sub="Average net sales on the days each store sold, in this period">
        <div className="scroll"><table className="grid pltable fintable">
          <thead><tr><th className="left">Store</th>{WEEKDAYS.map((d) => <th key={d}>{d}</th>)}</tr></thead>
          <tbody>{wdRows.map((r) => { const mx = Math.max(...r.v.filter((x) => x != null)); return (
            <tr key={r.k} className={r.bold ? 'finbold' : ''}><td className="left">{r.label}</td>{r.v.map((v, i) => <td key={i} className={v != null && v === mx ? 'finbest' : ''}>{v == null ? '—' : m0(v)}</td>)}</tr>) })}</tbody>
        </table></div>
        <p className="muted small finpad">The best day of each store is marked.</p>
      </Card>
      <ManualList kind="income" {...props} setForm={(f) => { setIncForm(f); scrollTo({ top: 0, behavior: 'smooth' }) }} />
      {tipEl}
    </section>
  )
}

/* ── Labor ────────────────────────────────────────── */
function Labor(props) {
  const { data, cfg, store, stores, from, to, pFrom, pTo, goal } = props
  const [labForm, setLabForm] = useState(null)
  const [, , two, bigBar] = useBig()
  const [tipEl, setTip] = useTip()
  const [vals, setVals] = useState(false)
  const T = totals(data, from, to, store, cfg.burden), P = totals(data, pFrom, pTo, store, cfg.burden)
  const g = goal(store, 'labor_pct')
  const series = bucketSeries(data, from, to, store, cfg.burden, (t) => t.laborPct)
  const per = stores.map((s) => ({ s, t: totals(data, from, to, s.code, cfg.burden), p: totals(data, pFrom, pTo, s.code, cfg.burden) })).filter((x) => x.t.sales > 0 || x.t.wages > 0)
  return (
    <section>
      <TopBar show={props.canEdit} label="+ Add labor" onAdd={() => setLabForm(blankManual('labor'))} bar={bigBar} />
      {props.canEdit && labForm && <ManualForm kind="labor" {...props} form={labForm} setForm={setLabForm} />}
      <div className="plstats plstats2">
        {(() => { const d = T.laborPct != null && g != null ? T.laborPct - g : null; const [v, n] = two(T.laborPct, m0(T.labor), d == null ? '' : ` · ${Math.abs(d).toFixed(1)} pts ${d > 0 ? 'over' : 'under'} goal${d > 0 ? ` (${m0(T.labor - (g / 100) * T.rev)})` : ''}`); return <Stat main label="Labor" value={v} note={n} goal={g != null ? pctG(g) : null} ok={g != null && T.laborPct != null ? T.laborPct <= g : null} /> })()}
        {(() => { const d = T.laborPct != null && P.laborPct != null ? T.laborPct - P.laborPct : null; return <Stat tone="dark" label="Vs previous period" value={d == null ? '—' : `${d > 0 ? '+' : ''}${d.toFixed(1)} pts`} note={P.laborPct != null ? `${pct(P.laborPct)} · ${rangeLabel(pFrom, pTo)}` : 'no data for the previous period'} /> })()}
      </div>
      <div className="plstats plstats4">
        <Stat label="Wages" value={m0(T.wages)} note={changeNote(T.wages, P.wages)} />
        <Stat label="Taxes & benefits" value={m0(T.burdenAmt)} note={`${cfg.burden}% on top of wages`} />
        <Stat label="Hours" value={Math.round(T.hours).toLocaleString('en-US')} note={changeNote(T.hours, P.hours)} />
        <Stat label="Sales per labor hour" value={money(T.splh)} note={`avg wage ${money(T.wage)} / hr`} />
      </div>
      <Card title="Labor % Trend" sub={`${series.byWeek ? 'Week by week' : 'Day by day'} · labor cost as % of net sales${g != null ? ` · goal ${pctG(g)}` : ''}`}>
        <div className="fincardbar"><div className="seg"><button className={vals ? 'on' : ''} onClick={() => setVals(!vals)}>{vals ? 'Hide values' : 'Show values'}</button></div></div>
        <div className="finchart"><Lines labels={series.pts.map((p) => p.label)} longs={series.pts.map((p) => p.long)} series={[{ name: 'Labor %', color: '#f77f00', v: series.pts.map((p) => p.v) }]} goal={g} zero={false} steps={6} values={vals} vfmt={(v) => v.toFixed(1) + '%'} fmt={(v) => pct(v)} onTip={setTip} /></div>
      </Card>
      <Card title="Labor by Store" sub={`${rangeLabel(from, to)} · payroll taxes & benefits ${cfg.burden}%`}>
        <div className="scroll"><table className="grid pltable fintable">
          <thead><tr><th className="left">Store</th><th>Hours</th><th>Wages</th><th>Taxes &amp; benefits</th><th>Total labor</th><th>Labor %</th><th>Change</th><th>Sales / labor hr</th><th>Avg wage / hr</th><th>Goal</th></tr></thead>
          <tbody>
            {per.map(({ s, t, p }) => (
              <tr key={s.code}><td className="left"><b>{s.code}</b> · {s.name}</td><td>{Math.round(t.hours).toLocaleString('en-US')}</td><td>{m0(t.wages)}</td><td>{m0(t.burdenAmt)}</td><td>{m0(t.labor)}</td>
                <td><b>{pct(t.laborPct)}</b></td><td><Change v={t.laborPct != null && p.laborPct != null ? t.laborPct - p.laborPct : null} good="down" pts /></td>
                <td>{money(t.splh)}</td><td>{money(t.wage)}</td><td><GoalPill v={t.laborPct} goal={goal(s.code, 'labor_pct')} dir="down" /></td></tr>))}
            {store === 'all' && <tr className="finbold"><td className="left">All stores</td><td>{Math.round(T.hours).toLocaleString('en-US')}</td><td>{m0(T.wages)}</td><td>{m0(T.burdenAmt)}</td><td>{m0(T.labor)}</td><td>{pct(T.laborPct)}</td><td><Change v={T.laborPct != null && P.laborPct != null ? T.laborPct - P.laborPct : null} good="down" pts /></td><td>{money(T.splh)}</td><td>{money(T.wage)}</td><td><GoalPill v={T.laborPct} goal={goal('all', 'labor_pct')} dir="down" /></td></tr>}
          </tbody>
        </table></div>
      </Card>
      {(() => { const months = monthList(data, cfg, store, to); return months.length > 1 && <Card title="Labor Trend by Month" sub={`${store === 'all' ? 'All stores' : stores.find((x) => x.code === store)?.name || store} · labor as % of net sales${g != null ? ` · goal ${pctG(g)}` : ''}${months.some((x) => x.partial) ? ' · * month so far' : ''}`}>
        <div className="finchart"><Lines labels={months.map(mlabel)} longs={months.map(mlabel)} goal={g} zero={false} steps={6} values series={[{ name: 'Labor %', color: '#f77f00', v: months.map((x) => x.t.laborPct) }]} fmt={(v) => pct(v)} vfmt={(v) => v.toFixed(1) + '%'} onTip={setTip} /></div>
        <div className="scroll"><table className="grid pltable fintable">
          <thead><tr><th className="left">Month</th><th>Net sales</th><th>Wages</th><th>Taxes &amp; benefits</th><th>Total labor</th><th>Labor %</th><th>Hours</th><th>Sales / labor hr</th></tr></thead>
          <tbody>{months.map((x) => <tr key={x.k}><td className="left"><b>{mlabel(x)}</b></td><td>{m0(x.t.rev)}</td><td>{m0(x.t.wages)}</td><td>{m0(x.t.burdenAmt)}</td><td>{m0(x.t.labor)}</td><td className={g != null && x.t.laborPct > g ? 'bad' : ''}><b>{pct(x.t.laborPct)}</b></td><td>{Math.round(x.t.hours).toLocaleString('en-US')}</td><td>{money(x.t.splh)}</td></tr>)}</tbody>
        </table></div>
      </Card> })()}
      <ManualList kind="labor" {...props} setForm={(f) => { setLabForm(f); scrollTo({ top: 0, behavior: 'smooth' }) }} />
      {tipEl}
    </section>
  )
}

/* ── Other income: money in outside Toast (catering by check, a refund, a supplier rebate...) ── */
// money entered by hand outside Toast: other income (Sales) and other labor (Labor). Same shape: store, date, source, amount, note.
const MANUAL = {
  income: { table: 'fin_income', day: 'received_on', key: 'income', name: 'Income', h2: 'Other Income', from: 'From', ph: 'e.g. Catering, PFG rebate, refund',
    sub: 'Money that came in outside Toast: a catering paid by check, a refund, a supplier rebate', add: '+ Add income', how: 'it is added to net sales as “Other income”' },
  labor: { table: 'fin_labor', day: 'paid_on', key: 'labor', name: 'Labor', h2: 'Other Labor', from: 'Paid to / for', ph: 'e.g. Contractor, bonus, temp agency',
    sub: 'Labor paid outside Toast payroll: a contractor, a bonus, a temp agency', add: '+ Add labor', how: 'it is added to labor as “Other labor”' },
}
const blankManual = (m) => ({ [MANUAL[m].day]: todayCT(), store_code: '', source: '', amount: '', note: '' })
// the new / edit form, shown at the top of the tab under its "+ Add" button
function ManualForm({ kind, stores, reload, form, setForm }) {
  const M = MANUAL[kind]
  const [busy, setBusy] = useState(false)
  async function save() {
    const f = form
    if (!f.source.trim()) return ask.alert(`Write the “${M.from}”.`)
    const amt = Number(f.amount)
    if (f.amount === '' || !isFinite(amt) || amt === 0) return ask.alert('Write the amount.')
    const row = { [M.day]: f[M.day], store_code: f.store_code || null, source: f.source.trim(), amount: amt, note: f.note.trim() || null, updated_at: new Date().toISOString() }
    setBusy(true)
    try {
      if (f.id) check(await sb.from(M.table).update(row).eq('id', f.id))
      else check(await sb.from(M.table).insert(row))
      setForm(null); reload()
    } catch (e) { ask.alert(e.message) } finally { setBusy(false) }
  }
  const set = (k) => (ev) => setForm({ ...form, [k]: ev.target.value })
  return <Card title={`${form.id ? 'Edit' : 'New'} ${M.name}`} sub={M.sub} foot={<><button className="small" onClick={() => setForm(null)}>Cancel</button><button className="small" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
    <div className="finform">
      <label>Date<input type="date" value={form[M.day]} onChange={set(M.day)} /></label>
      <label>Store<select value={form.store_code} onChange={set('store_code')}><option value="">Whole company (shared by sales)</option>{stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>
      <label>{M.from}<input value={form.source} onChange={set('source')} placeholder={M.ph} /></label>
      <label>Amount ($)<input type="number" step="0.01" inputMode="decimal" value={form.amount} onChange={set('amount')} /></label>
      <label className="finwide">Note<input value={form.note} onChange={set('note')} placeholder="optional" /></label>
    </div>
  </Card>
}
// the list at the end of the tab: one row each; tap a row for its detail (Edit and Delete there)
function ManualList({ kind, data, store, storeName, from, to, reload, canEdit, setForm }) {
  const M = MANUAL[kind]
  const [open, setOpen] = useState(null)
  const list = (data[M.key] || []).filter((x) => x[M.day] >= from && x[M.day] <= to && (store === 'all' || x.store_code === store || x.store_code == null))
  const total = list.reduce((a, x) => a + Number(x.amount || 0), 0)
  async function del(x) {
    if (!await ask.confirm(`Delete ${x.source} · ${money(x.amount)} from ${dlong(x[M.day])}? This can’t be undone.`)) return false
    try { check(await sb.from(M.table).delete().eq('id', x.id)); reload(); return true } catch (e) { ask.alert(e.message); return false }
  }
  const where = (x) => (x.store_code ? storeName(x.store_code) : 'Whole company (shared)')
  return (
    <section>
      <h2 className="finh2">{M.h2}</h2>
      {!list.length ? <p className="muted">Nothing in this period. Use “{M.add}” at the top; {M.how}.</p> : <div className="finxlist">
        <div className="finxrow finxhead"><span>Date</span><span>{M.from}</span><span>Store</span><span></span><span className="finxamt">Amount</span></div>
        {list.map((x) => (
          <div key={x.id} role="button" tabIndex={0} className="finxrow" onClick={() => setOpen(x)} onKeyDown={(ev) => ev.key === 'Enter' && setOpen(x)}>
            <span className="finxdate">{drow(x[M.day])}</span>
            <span className="finxven"><b>{x.source}</b>{x.note && <small> · {x.note}</small>}</span>
            <span className="finxstore">{where(x)}</span>
            <span className="finxcat"></span>
            <span className="finxamt">{money(x.amount)}</span>
          </div>))}
        <div className="finxrow finxhead"><span></span><span>Total</span><span></span><span></span><span className="finxamt">{money(total)}</span></div>
      </div>}
      {open && createPortal(<div className="menuwrap cardwrap" onClick={() => setOpen(null)}>
        <div className="permcard finxcard" role="dialog" aria-label={M.name} onClick={(ev) => ev.stopPropagation()}>
          <div className="permhead">
            <span className="pwho"><b>{open.source}</b><span className="pemail">{dlong(open[M.day])} · {where(open)}</span></span>
            <button type="button" className="iconbtn" onClick={() => setOpen(null)} aria-label="Close"><Icon name="x" size={20} /></button>
          </div>
          <div className="finxinfo">
            <div><span>Amount</span><b>{money(open.amount)}</b></div>
            <div><span>Store</span><b>{where(open)}</b></div>
            {open.note && <div className="finwide"><span>Note</span><b>{open.note}</b></div>}
          </div>
          {canEdit && <div className="finxbtns"><button className="small" onClick={() => { const x = open; setOpen(null); setForm({ ...x, store_code: x.store_code || '', amount: String(x.amount), note: x.note || '' }) }}>Edit</button><button className="small" onClick={async () => { if (await del(open)) setOpen(null) }}>Delete</button></div>}
        </div>
      </div>, document.body)}
    </section>)
}
// the row above the cards: the tab's "+ Add" on the left, the %/$ switch on the right
function TopBar({ show, label, onAdd, bar }) {
  return <div className="fintopbar">{show ? <button className="primary" onClick={onAdd}>{label}</button> : <span />}{bar}</div>
}

/* ── one purchase opened from the list: what it is and, for supplier invoices, what was bought ── */
const drow = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit', timeZone: 'UTC' })
function ExpenseDetail({ e, storeName, canEdit, onClose, onEdit, onDelete }) {
  const [items, setItems] = useState(null)
  const [file, setFile] = useState(null)
  useEffect(() => {
    if (e.source === 'email') sb.from('fin_invoices').select('file_path').eq('expense_id', e.id).maybeSingle().then(({ data }) => data?.file_path && sb.storage.from('invoices').createSignedUrl(data.file_path, 3600).then(({ data: u }) => setFile(u?.signedUrl || null)))
    const k = (ev) => ev.key === 'Escape' && onClose(); addEventListener('keydown', k)
    if (e.invoice_no) sb.from('fin_expense_items').select('item,brand,pack,qty,unit_price,amount').eq('vendor', e.vendor).eq('invoice_no', e.invoice_no).order('id').then(({ data }) => setItems(data || []))
    else setItems([])
    return () => removeEventListener('keydown', k)
  }, [e.id])
  const tot = (items || []).reduce((a, x) => a + Number(x.amount || 0), 0)
  return createPortal(<div className="menuwrap cardwrap" onClick={onClose}>
    <div className="permcard finxcard" role="dialog" aria-label={`${e.vendor} purchase`} onClick={(ev) => ev.stopPropagation()}>
      <div className="permhead">
        <span className="pwho"><b>{e.vendor}</b><span className="pemail">{dlong(e.spent_on)} · {e.corporate ? 'Corporate (management)' : e.store_code ? storeName(e.store_code) : 'Whole company (shared)'}</span></span>
        <button type="button" className="iconbtn" onClick={onClose} aria-label="Close"><Icon name="x" size={20} /></button>
      </div>
      <div className="finxinfo">
        <div><span>Amount</span><b>{money(e.amount)}</b></div>
        <div><span>Category</span><b>{catName(e.category)}</b></div>
        <div><span>Invoice</span><b>{e.invoice_no || '—'}</b></div>
        <div><span>Source</span><b>{SOURCES[e.source] || e.source}</b></div>
        {e.note && <div className="finwide"><span>Note</span><b>{e.note}</b></div>}
      </div>
      <div className="finxitems">
        <h4>What was bought</h4>
        {items == null ? <p className="muted small">Loading…</p> : !items.length ? <p className="muted small">{e.invoice_no ? 'No product detail for this invoice.' : 'No invoice number, so there is no product detail.'}</p> : <>
          <div className="scroll"><table className="grid pltable fintable">
            <thead><tr><th className="left">Product</th><th>Qty</th><th>Unit price</th><th>Total</th></tr></thead>
            <tbody>{items.map((x, i) => <tr key={i}><td className="left">{x.item}{(x.brand || x.pack) && <div className="muted small">{[x.brand, x.pack].filter(Boolean).join(' · ')}</div>}</td><td>{x.qty != null ? Number(x.qty).toLocaleString('en-US') : '—'}</td><td>{x.unit_price != null ? money(x.unit_price) : '—'}</td><td>{x.amount != null ? money(x.amount) : '—'}</td></tr>)}</tbody>
            <tfoot><tr className="finbold"><td className="left">{items.length} products{Math.abs(tot - e.amount) > 0.5 ? ' · the whole invoice (split by category in the list)' : ''}</td><td></td><td></td><td>{money(tot)}</td></tr></tfoot>
          </table></div></>}
      </div>
      {(canEdit || file) && <div className="finxbtns">{file && <a className="btnlink small" href={file} target="_blank" rel="noreferrer">Invoice file</a>}{canEdit && <><button className="small" onClick={onEdit}>Edit</button><button className="small" onClick={onDelete}>Delete</button></>}</div>}
    </div>
  </div>, document.body)
}

/* ── Food Cost (purchases & expenses) ─────────────── */
const blank = () => ({ spent_on: todayCT(), store_code: '', vendor: '', category: 'food', amount: '', invoice_no: '', note: '' })
// purchases & expenses: the list, with add / edit / delete for admins. only='cogs' shows just the food cost purchases
// part="form": only the new / edit card (shown at the top of the tab); part="list": the list. The form state lives in the tab.
// recurring expenses: one compact row per rule; tap for the detail (Edit / Stop repeating there)
function RecurringList({ storeName, store, canEdit, onEdit }) {
  const [rules, setRules] = useState(null)
  const [open, setOpen] = useState(null)
  const load = () => sb.from('fin_recurring').select('*').eq('active', true).order('vendor').then(({ data }) => setRules(data || []))
  useEffect(() => { load(); const f = () => load(); addEventListener('finrec', f); return () => removeEventListener('finrec', f) }, [])
  const list = (rules || []).filter((r) => store === 'all' || r.store_code === store || (r.store_code == null && !r.corporate))
  if (!list.length) return null
  async function stop(r) {
    if (!await ask.confirm(`Stop repeating ${r.vendor}${r.note ? ' · ' + r.note : ''}? The charges already added stay; no new ones will be added.`)) return
    try { check(await sb.from('fin_recurring').update({ active: false, updated_at: new Date().toISOString() }).eq('id', r.id)); setOpen(null); load() } catch (e) { ask.alert(e.message) }
  }
  return (<>
    <h3 className="finh3">Recurring Expenses</h3>
    <div className="finxlist">
      <div className="finxrow finxhead"><span>Repeats</span><span>Vendor</span><span>Store</span><span>Category</span><span className="finxamt">Amount</span></div>
      {list.map((r) => <div key={r.id} role="button" tabIndex={0} className="finxrow" onClick={() => setOpen(r)} onKeyDown={(ev) => ev.key === 'Enter' && setOpen(r)}>
        <span className="finxdate">{ruleWhen(r).replace('Every month on the ', 'Monthly · ').replace('Every year on ', 'Yearly · ').replace('Every ', 'Weekly · ')}</span>
        <span className="finxven"><b>{r.vendor}</b>{r.note && <small> · {r.note}</small>}</span>
        <span className="finxstore">{r.corporate ? 'Corporate' : r.store_code ? storeName(r.store_code) : 'Shared'}</span>
        <span className="finxcat"><i className={'finxdot fin-' + (CATS.find((c) => c[0] === r.category)?.[2] || 'opex')} />{catName(r.category)}</span>
        <span className="finxamt">{money(r.amount)}</span></div>)}
    </div>
    {open && createPortal(<div className="menuwrap cardwrap" onClick={() => setOpen(null)}>
      <div className="permcard finxcard" role="dialog" aria-label={`${open.vendor} recurring expense`} onClick={(ev) => ev.stopPropagation()}>
        <div className="permhead">
          <span className="pwho"><b>{open.vendor}</b><span className="pemail">{ruleWhen(open)} · {open.corporate ? 'Corporate (management)' : open.store_code ? storeName(open.store_code) : 'Whole company (shared)'}</span></span>
          <button type="button" className="iconbtn" onClick={() => setOpen(null)} aria-label="Close"><Icon name="x" size={20} /></button>
        </div>
        <div className="finxinfo">
          <div><span>Amount</span><b>{money(open.amount)}</b></div>
          <div><span>Category</span><b>{catName(open.category)}</b></div>
          <div><span>Since</span><b>{dlong(open.start_on)}</b></div>
          <div><span>Repeats</span><b>{ruleWhen(open)}</b></div>
          {open.note && <div className="finwide"><span>Note</span><b>{open.note}</b></div>}
        </div>
        {canEdit && <div className="finrowbtns" style={{ padding: '0 16px 16px' }}><button className="small" onClick={() => { const r = open; setOpen(null); onEdit(r) }}>Edit</button><button className="small" onClick={() => stop(open)}>Stop repeating</button></div>}
      </div></div>, document.body)}
  </>)
}

function ExpenseList({ data, store, stores, storeName, from, to, reload, canEdit, only = null, form, setForm, part = 'list' }) {
  const [busy, setBusy] = useState(false)
  const [q, setQ] = useState('')
  const [kind, setKind] = useState(only || 'all')
  const [more, setMore] = useState(60)
  const [open, setOpen] = useState(null)
  // group by day and vendor: vendors charge the bank once for all of a day's invoices
  const [grouped, setGrouped] = useState(() => { try { return localStorage.getItem('finGroup') === '1' } catch { return false } })
  const [openG, setOpenG] = useState(null)
  const list = data.exps.filter((e) => e.spent_on >= from && e.spent_on <= to && (store === 'all' || e.store_code === store || (e.store_code == null && !e.corporate))
    && (kind === 'all' || kind === CATS.find((c) => c[0] === e.category)?.[2]) && (!q || `${e.vendor} ${e.invoice_no || ''} ${e.note || ''}`.toLowerCase().includes(q.toLowerCase())))
  const vendors = [...new Set(data.exps.map((e) => e.vendor))].sort()
  async function save() {
    const f = form
    if (!f.vendor.trim()) return ask.alert('Write the vendor.')
    const amt = Number(f.amount)
    if (!(amt >= 0) || f.amount === '') return ask.alert('Write the amount.')
    const row = { spent_on: f.spent_on, store_code: f.store_code && f.store_code !== '__corp' ? f.store_code : null, corporate: f.store_code === '__corp', vendor: f.vendor.trim(), category: f.category, amount: amt, invoice_no: f.invoice_no.trim() || null, note: f.note.trim() || null, updated_at: new Date().toISOString() }
    setBusy(true)
    if (f.recurring) {
      // a rule: it writes the charges itself (now for what is already due, then every morning)
      const d = new Date(f.spent_on + 'T12:00:00')
      const rule = { store_code: row.store_code, corporate: row.corporate, vendor: row.vendor, category: row.category, amount: amt, note: row.note, freq: f.freq || 'monthly',
        day: f.freq === 'weekly' ? Number(f.wday ?? d.getDay()) : f.freq === 'yearly' ? d.getDate() : Number(f.mday ?? d.getDate()), month: f.freq === 'yearly' ? d.getMonth() + 1 : null,
        start_on: f.spent_on, updated_at: row.updated_at }
      try {
        let id = f.ruleId
        if (id) check(await sb.from('fin_recurring').update(rule).eq('id', id))
        else { const r = await sb.from('fin_recurring').insert(rule).select('id').single(); check(r); id = r.data.id }
        check(await sb.rpc('fin_recurring_run', { p_id: id }))
        setForm(null); reload(); dispatchEvent(new Event('finrec'))
      } catch (e) { ask.alert(e.message) } finally { setBusy(false) }
      return
    }
    try {
      if (f.id) check(await sb.from('fin_expenses').update(row).eq('id', f.id))
      else check(await sb.from('fin_expenses').insert(row))
      setForm(null); reload()
    } catch (e) { ask.alert(e.message) } finally { setBusy(false) }
  }
  async function del(e) {
    if (!await ask.confirm(`Delete ${e.vendor} · ${money(e.amount)} from ${dlong(e.spent_on)}? This can’t be undone.`)) return false
    try { check(await sb.from('fin_expenses').delete().eq('id', e.id)); reload(); return true } catch (x) { ask.alert(x.message); return false }
  }
  const set = (k) => (ev) => setForm({ ...form, [k]: ev.target.value })
  if (part === 'form') return canEdit && form ? <Card title={form.id ? 'Edit Expense' : form.ruleId ? 'Edit Recurring Expense' : 'New Expense'} sub={form.recurring ? 'A charge that repeats: rent, utilities, a subscription' : 'An invoice, a bill or a card charge'} foot={<><button className="small" onClick={() => setForm(null)}>Cancel</button><button className="small" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></>}>
        <div className="finform">
          <label>{form.recurring ? 'First charge' : 'Date'}<input type="date" value={form.spent_on} onChange={set('spent_on')} /></label>
          <label>Store<select value={form.store_code} onChange={set('store_code')}><option value="">Whole company (shared)</option><option value="__corp">Corporate (management, in no store P&amp;L)</option>{stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>
          <label>Vendor<input list="finvendors" value={form.vendor} onChange={set('vendor')} placeholder="e.g. Sysco" /><datalist id="finvendors">{vendors.map((v) => <option key={v} value={v} />)}</datalist></label>
          <label>Category<select value={form.category} onChange={set('category')}>
            <optgroup label="Cost of goods (food cost)">{CATS.filter((c) => c[2] === 'cogs' && !AUTO.includes(c[0])).map((c) => <option key={c[0]} value={c[0]}>{c[1]}</option>)}</optgroup>
            <optgroup label="Operating expenses">{CATS.filter((c) => c[2] === 'opex').map((c) => <option key={c[0]} value={c[0]}>{c[1]}</option>)}</optgroup>
            <optgroup label="Not in the store P&L">{CATS.filter((c) => c[2] === 'out').map((c) => <option key={c[0]} value={c[0]}>{c[1]}</option>)}</optgroup></select></label>
          <label>Amount ($)<input type="number" min="0" step="0.01" inputMode="decimal" value={form.amount} onChange={set('amount')} /></label>
          <label>Invoice #<input value={form.invoice_no} onChange={set('invoice_no')} placeholder="optional" /></label>
          <label className="finwide">Note<input value={form.note} onChange={set('note')} placeholder={form.recurring ? 'what it is, e.g. Rent Ryan St' : 'optional'} /></label>
          {!form.id && <label className="chk finwide"><input type="checkbox" checked={!!form.recurring} onChange={(e) => setForm({ ...form, recurring: e.target.checked, freq: form.freq || 'monthly' })} /> Recurring: it adds itself again on a schedule</label>}
          {form.recurring && <>
            <label>Repeats<select value={form.freq || 'monthly'} onChange={set('freq')}><option value="monthly">Every month</option><option value="weekly">Every week</option><option value="yearly">Every year</option></select></label>
            {(form.freq || 'monthly') === 'monthly' && <label>On day<select value={form.mday ?? new Date(form.spent_on + 'T12:00:00').getDate()} onChange={set('mday')}>
              {Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={i + 1}>{ordn(i + 1)}</option>)}<option value={0}>Last day of the month</option></select></label>}
            {form.freq === 'weekly' && <label>On<select value={form.wday ?? new Date(form.spent_on + 'T12:00:00').getDay()} onChange={set('wday')}>{WDAYS.map((w, i) => <option key={w} value={i}>{w}</option>)}</select></label>}
            {form.freq === 'yearly' && <p className="muted small finwide">Every year on {MONTHS[new Date(form.spent_on + 'T12:00:00').getMonth()]} {new Date(form.spent_on + 'T12:00:00').getDate()} (the first charge date).</p>}
            <p className="muted small finwide">Each charge goes in by itself on its day, from the first charge on. Charges already due are added when you save. Changing the amount later changes the charges still to come.</p>
          </>}
        </div>
      </Card> : null
  return (
    <section>

      <h2 className="finh2">{only === 'cogs' ? 'Food Cost Purchases' : 'Purchases & Expenses'}</h2>
      <div className="ofilters"><div className="ofilterbar">
        {!only && <div className="seg">{[['all', 'All'], ['cogs', 'Food cost'], ['opex', 'Operating'], ['out', 'Production & equipment']].map(([k, l]) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k)}>{l}</button>)}</div>}
        <div className="ofilterbtns"><input className="finsearch" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search vendor, invoice or note" aria-label="Search" />
          <label className="chk fingroupchk"><input type="checkbox" checked={grouped} onChange={(e) => { setGrouped(e.target.checked); setOpenG(null); try { localStorage.setItem('finGroup', e.target.checked ? '1' : '0') } catch { /* */ } }} /> Group by day &amp; vendor</label></div>
      </div></div>
      {!list.length && <p className="muted">No purchases or expenses in this period{q || kind !== 'all' ? ' with these filters' : ''}. {canEdit ? 'Use “+ Add expense” to record one. ' : ''}Soon, invoices sent to the purchases mailbox and card charges will show up here by themselves.</p>}
      {!only && <RecurringList stores={stores} storeName={storeName} store={store} canEdit={canEdit} onEdit={(r) => { setForm({ ...blank(), ...r, ruleId: r.id, id: undefined, recurring: true, store_code: r.corporate ? '__corp' : r.store_code || '', amount: String(r.amount), invoice_no: '', note: r.note || '', spent_on: r.start_on, mday: r.freq === 'monthly' ? r.day : undefined, wday: r.freq === 'weekly' ? r.day : undefined }); scrollTo({ top: 0, behavior: 'smooth' }) }} />}
      {only === 'cogs' && <p className="muted small">Spices &amp; sauces are not purchases: each store is charged for what it ordered from Production, at recipe cost (see the supplier table above).</p>}
      {list.length > 0 && grouped && <GroupedExpenses list={list} more={more} storeName={storeName} openG={openG} setOpenG={setOpenG} onOpen={setOpen} />}
      {list.length > 0 && !grouped && <div className="finxlist">
        <div className="finxrow finxhead"><span>Date</span><span>Vendor</span><span>Store</span><span>Category</span><span className="finxamt">Amount</span></div>
        {list.slice(0, more).map((e) => (
          <div key={e.id} role="button" tabIndex={0} className="finxrow" onClick={() => setOpen(e)} onKeyDown={(ev) => ev.key === 'Enter' && setOpen(e)}>
            <span className="finxdate">{drow(e.spent_on)}</span>
            <span className="finxven"><b>{e.vendor}</b>{e.invoice_no && <small> · #{e.invoice_no}</small>}</span>
            <span className="finxstore">{e.corporate ? 'Corporate' : e.store_code ? storeName(e.store_code) : 'Shared'}</span>
            <span className="finxcat"><i className={'finxdot fin-' + (CATS.find((c) => c[0] === e.category)?.[2] || 'opex')} />{catName(e.category)}</span>
            <span className="finxamt">{money(e.amount)}</span>
          </div>))}
      </div>}
      {open && <ExpenseDetail e={open} storeName={storeName} canEdit={canEdit} onClose={() => setOpen(null)}
        onEdit={() => { const e = open; setOpen(null); setForm({ ...e, store_code: e.corporate ? '__corp' : e.store_code || '', amount: String(e.amount), invoice_no: e.invoice_no || '', note: e.note || '' }); scrollTo({ top: 0, behavior: 'smooth' }) }}
        onDelete={async () => { if (await del(open)) setOpen(null) }} />}
      {!grouped && list.length > more && <p><button className="small" onClick={() => setMore(more + 60)}>Show more ({list.length - more} left)</button></p>}
    </section>
  )
}

// expenses of the same day and vendor as one row with the combined amount (to match the bank charge); tap to see them
function GroupedExpenses({ list, more, storeName, openG, setOpenG, onOpen }) {
  const [show, setShow] = useState(more)
  const groups = []
  const at = new Map()
  for (const e of list) {
    const k = e.spent_on + '|' + e.vendor
    if (!at.has(k)) { at.set(k, groups.length); groups.push({ k, day: e.spent_on, vendor: e.vendor, rows: [] }) }
    groups[at.get(k)].rows.push(e)
  }
  const where = (e) => (e.corporate ? 'Corporate' : e.store_code ? storeName(e.store_code) : 'Shared')
  return (<>
    <div className="finxlist fingrouped">
      <div className="finxrow finxhead"><span>Date</span><span>Vendor</span><span>Stores</span><span>Invoices</span><span className="finxamt">Total</span></div>
      {groups.slice(0, show).map((g) => {
        const invs = new Set(g.rows.map((e) => e.invoice_no || 'id' + e.id)).size
        const sts = [...new Set(g.rows.map(where))]
        const tot = g.rows.reduce((a, e) => a + Number(e.amount), 0)
        const on = openG === g.k
        return (<React.Fragment key={g.k}>
          <div role="button" tabIndex={0} aria-expanded={on} className={'finxrow fingrouprow' + (on ? ' on' : '')} onClick={() => setOpenG(on ? null : g.k)} onKeyDown={(ev) => ev.key === 'Enter' && setOpenG(on ? null : g.k)}>
            <span className="finxdate">{drow(g.day)}</span>
            <span className="finxven"><b>{g.vendor}</b></span>
            <span className="finxstore">{sts.length === 1 ? sts[0] : `${sts.length} stores`}</span>
            <span className="finxcat">{invs} invoice{invs === 1 ? '' : 's'}</span>
            <span className="finxamt"><b>{money(tot)}</b></span>
          </div>
          {on && g.rows.map((e) => (
            <div key={e.id} role="button" tabIndex={0} className="finxrow fingroupsub" onClick={() => onOpen(e)} onKeyDown={(ev) => ev.key === 'Enter' && onOpen(e)}>
              <span className="finxdate" />
              <span className="finxven">{e.invoice_no ? `#${e.invoice_no}` : e.note || '—'}</span>
              <span className="finxstore">{where(e)}</span>
              <span className="finxcat"><i className={'finxdot fin-' + (CATS.find((c) => c[0] === e.category)?.[2] || 'opex')} />{catName(e.category)}</span>
              <span className="finxamt">{money(e.amount)}</span>
            </div>))}
        </React.Fragment>)
      })}
    </div>
    {groups.length > show && <p><button className="small" onClick={() => setShow(show + 60)}>Show more ({groups.length - show} left)</button></p>}
  </>)
}


// Food Cost: only what makes up the food cost — where it comes from (supplier, category, store), how it moves, and the purchases
const FOODCATS = CATS.filter((c) => c[2] === 'cogs')
function Food(props) {
  const [expForm, setExpForm] = useState(null)
  const { data, cfg, store, stores, storeName, from, to, pFrom, pTo, goal } = props
  const [, , two, bigBar] = useBig()
  const [tipEl, setTip] = useTip()
  const T = totals(data, from, to, store, cfg.burden), P = totals(data, pFrom, pTo, store, cfg.burden)
  const g = goal(store, 'food_pct'), has = T.nExp > 0
  const pts = (a, b) => (a == null || b == null ? null : a - b)
  const ptsNote = (d, what) => (d == null ? '' : `${d > 0 ? '+' : ''}${d.toFixed(1)} pts ${what}`)
  // supplier × category
  const sup = {}
  for (const [c] of FOODCATS) for (const [v, a] of Object.entries(T.vend[c] || {})) { (sup[v] ||= { v, total: 0 }); sup[v][c] = (sup[v][c] || 0) + a; sup[v].total += a }
  const prevSup = {}
  for (const [c] of FOODCATS) for (const [v, a] of Object.entries(P.vend[c] || {})) prevSup[v] = (prevSup[v] || 0) + a
  const rows = Object.values(sup).sort((a, b) => b.total - a.total)
  const maxSup = Math.max(1, ...rows.map((r) => r.total))
  // per store
  const per = store === 'all' ? stores.map((st) => ({ st, t: totals(data, from, to, st.code, cfg.burden), p: totals(data, pFrom, pTo, st.code, cfg.burden) })).filter((x) => x.t.sales > 0) : []
  // month by month (complete months only)
  const months = monthList(data, cfg, store, to)
  const dPrev = pts(T.foodPct, P.foodPct), dGoal = pts(T.foodPct, g)
  return (
    <section>
      <TopBar show={props.canEdit} label="+ Add expense" onAdd={() => setExpForm(blank())} bar={bigBar} />
      <ExpenseList {...props} only="cogs" part="form" form={expForm} setForm={setExpForm} />
      <div className="plstats plstats2">
        {(() => { const [v, n] = two(T.foodPct, m0(T.cogs), dGoal == null ? '' : ` · ${Math.abs(dGoal).toFixed(1)} pts ${dGoal > 0 ? 'over' : 'under'} goal${dGoal > 0 ? ` (${m0(T.cogs - (g / 100) * T.rev)})` : ''}`); return <Stat main label="Food cost" value={has ? v : '—'} note={has ? n : 'no purchases yet'} goal={g != null ? pctG(g) : null} ok={g != null && has ? T.foodPct <= g : null} /> })()}
        <Stat tone="dark" label="Vs previous period" value={dPrev == null ? '—' : `${dPrev > 0 ? '+' : ''}${dPrev.toFixed(1)} pts`} note={P.foodPct != null ? `${pct(P.foodPct)} · ${rangeLabel(pFrom, pTo)}` : 'no data for the previous period'} />
      </div>
      <div className="plstats plstats4">
        {FOODCATS.map(([c, l]) => { const a = T.byCat[c] || 0; const [v, n] = two(share(a, T.rev), m0(a), ` · ${pct(share(a, T.cogs), 0)} of food cost`); return <Stat key={c} label={l} value={has ? v : '—'} note={has ? n : ''} /> })}
      </div>
      <Card title="Where the Food Cost Comes From" sub={`${store === 'all' ? 'All stores' : storeName(store) + ' · own purchases + its share of company ones'} · by supplier and category · ${rangeLabel(from, to)}`}>
        <div className="scroll"><table className="grid pltable fintable">
          <thead><tr><th className="left">Supplier</th><th className="left finbarcol"></th>{FOODCATS.map(([c, l]) => <th key={c}>{l.split(' ')[0]}</th>)}<th>Total</th><th>% of net sales</th><th>% of food cost</th><th>Previous period</th><th>Change</th></tr></thead>
          <tbody>
            {rows.map((r) => <tr key={r.v}><td className="left"><b>{r.v}</b></td>
              <td className="left finbarcol"><span className="finbar"><i style={{ width: `${(100 * r.total) / maxSup}%` }} /></span></td>
              {FOODCATS.map(([c]) => <td key={c}>{r[c] ? m0(r[c]) : <span className="muted">—</span>}</td>)}
              <td><b>{m0(r.total)}</b></td><td>{pct(share(r.total, T.rev))}</td><td>{pct(share(r.total, T.cogs), 0)}</td>
              <td className="muted">{prevSup[r.v] ? m0(prevSup[r.v]) : '—'}</td><td><Change v={delta(r.total, prevSup[r.v] || 0)} good="down" /></td></tr>)}
            <tr className="finbold"><td className="left">Food cost</td><td></td>{FOODCATS.map(([c]) => <td key={c}>{m0(T.byCat[c] || 0)}</td>)}<td>{m0(T.cogs)}</td><td>{pct(T.foodPct)}</td><td>100%</td><td className="muted">{m0(P.cogs)}</td><td><Change v={delta(T.cogs, P.cogs)} good="down" /></td></tr>
          </tbody>
        </table></div>
        {!rows.length && <p className="muted small finpad">No food cost purchases in this period.</p>}
      </Card>
      {per.length > 1 && <Card title="Food Cost by Store" sub={`${rangeLabel(from, to)} · each store’s own purchases + its share of company ones · highest first`}>
        <div className="scroll"><table className="grid pltable fintable">
          <thead><tr><th className="left">Store</th><th className="left finbarcol"></th><th>Net sales</th><th>Food cost</th><th>Food cost %</th><th>Goal</th><th>Previous period</th><th>Change</th></tr></thead>
          <tbody>{per.map((x) => ({ ...x, few: x.t.rev < 2000 })).sort((a, b) => (a.few - b.few) || ((b.t.foodPct ?? -1) - (a.t.foodPct ?? -1))).map(({ st, t, p, few }) => { const gg = goal(st.code, 'food_pct'), d = few ? null : pts(t.foodPct, p.foodPct); if (few) return <tr key={st.code}><td className="left"><b>{st.code}</b> · {st.name}</td><td className="left finbarcol"></td><td>{m0(t.rev)}</td><td>{m0(t.cogs)}</td><td colSpan={4} className="muted">too few sales for a % (opening or closed)</td></tr>; return (
            <tr key={st.code}><td className="left"><b>{st.code}</b> · {st.name}</td>
              <td className="left finbarcol"><span className={'finbar' + (gg != null && t.foodPct > gg ? ' bad' : '')}><i style={{ width: `${Math.min(100, (t.foodPct || 0) * 1.6)}%` }} /></span></td>
              <td>{m0(t.rev)}</td><td>{m0(t.cogs)}</td><td><b className={gg != null && t.foodPct > gg ? 'bad' : ''}>{pct(t.foodPct)}</b></td><td className="muted">{gg != null ? pctG(gg) : '—'}</td>
              <td className="muted">{pct(p.foodPct)}</td><td>{d == null ? '—' : <span className={d > 0 ? 'bad' : 'good'}>{d > 0 ? '+' : ''}{d.toFixed(1)} pts</span>}</td></tr>) })}</tbody>
        </table></div>
      </Card>}
      {months.length > 1 && <Card title="Food Cost Trend" sub={`${store === 'all' ? 'All stores' : storeName(store)} · food cost as % of net sales, month by month${g != null ? ` · goal ${pctG(g)}` : ''}${months.some((x) => x.partial) ? ' · * month so far' : ''}`}>
        <div className="finchart"><Lines labels={months.map(mlabel)} longs={months.map(mlabel)} goal={g} zero={false} steps={6} values
          series={[{ name: 'Food cost', color: '#d62828', v: months.map((x) => x.t.foodPct) }]} fmt={(v) => pct(v)} vfmt={(v) => v.toFixed(1) + '%'} onTip={setTip} /></div>
        <div className="scroll"><table className="grid pltable fintable">
          <thead><tr><th className="left">Month</th><th>Net sales</th>{FOODCATS.map(([c, l]) => <th key={c}>{l.split(' ')[0]}</th>)}<th>Food cost</th><th>Food cost %</th></tr></thead>
          <tbody>{months.map((x) => <tr key={x.k}><td className="left"><b>{mlabel(x)}</b></td><td>{m0(x.t.rev)}</td>{FOODCATS.map(([c]) => <td key={c}>{m0(x.t.byCat[c] || 0)}</td>)}<td>{m0(x.t.cogs)}</td><td><b>{pct(x.t.foodPct)}</b></td></tr>)}</tbody>
        </table></div>
      </Card>}
      <ExpenseList {...props} only="cogs" form={expForm} setForm={setExpForm} />
      {tipEl}
    </section>
  )
}

/* ── Goals ────────────────────────────────────────── */
function Goals({ data, cfg, setCfg, stores, from, to, goal, reload, isMaster }) {
  const rows = [{ k: 'all', label: 'All stores', bold: true }, ...stores.map((s) => ({ k: s.code, label: `${s.code} · ${s.name}` }))]
  const actual = (t, m) => ({ sales_month: t.rev, food_pct: t.foodPct, labor_pct: t.laborPct, prime_pct: t.primePct, profit_pct: t.profitPct }[m])
  const share = daysBetween(from, to) / 30.44   // a monthly sales goal, for the days of the period
  const goalFor = (k, m) => { const g = goal(k, m); return g != null && m === 'sales_month' ? g * share : g }
  return (
    <section>
      <Card title="Business Goals" sub={`The targets each store is measured against.${isMaster ? ' Change them in Settings.' : ' Only the master account changes them.'}`}>
        <div className="scroll"><table className="grid pltable fintable">
          <thead><tr><th className="left">Goal</th><th>All stores</th>{stores.map((s) => <th key={s.code}>{s.code}</th>)}</tr></thead>
          <tbody>{GOALS.map(([m, label, unit, dir]) => (
            <tr key={m}><td className="left">{label}<div className="muted small">{dir === 'up' ? 'at least' : 'at most'} · {unit === '$' ? 'dollars a month' : '% of net sales'}</div></td>
              {['all', ...stores.map((s) => s.code)].map((k) => { const v = goal(k, m); return <td key={k}>{v == null ? '—' : unit === '$' ? m0(v) : pct(v)}</td> })}</tr>))}</tbody>
        </table></div>
      </Card>
      <Card title="Goal Tracking" sub={`${rangeLabel(from, to)} · each store against its goals (the monthly sales goal is taken for these days)`}>
        <div className="scroll"><table className="grid pltable fintable">
          <thead><tr><th className="left">Store</th>{GOALS.map(([m, l]) => <th key={m}>{l}</th>)}</tr></thead>
          <tbody>{rows.map((r) => { const t = totals(data, from, to, r.k, cfg.burden); return (
            <tr key={r.k} className={r.bold ? 'finbold' : ''}><td className="left">{r.label}</td>
              {GOALS.map(([m, , unit, dir]) => { const v = actual(t, m), g = goalFor(r.k, m); return (
                <td key={m}><div>{unit === '$' ? m0(v) : pct(v)}</div>{g != null && v != null && <GoalPill v={v} goal={g} dir={dir} money={unit === '$'} />}</td>) })}</tr>) })}</tbody>
        </table></div>
      </Card>
    </section>
  )
}


const GOAL_TIPS = {
  sales_month: 'Net sales each store should reach in a month. The company goal is the sum of the stores. For a shorter period it is taken for those days.',
  food_pct: 'Highest food cost, as a % of net sales. A store left blank uses the company goal.',
  labor_pct: 'Highest labor, as a % of net sales. A store left blank uses the company goal.',
  prime_pct: 'Highest food cost plus labor, as a % of net sales.',
  profit_pct: 'Lowest profit, as a % of net sales, after food, labor and other expenses.',
}
// Settings › Business Goals: the master account sets the goals here
function GoalsEditor({ cfg, stores, reload }) {
  const isMaster = true
  const scopes = [{ k: 'ALL', label: 'All stores' }, ...stores.map((s) => ({ k: s.code, label: s.code }))]
  const init = () => Object.fromEntries(cfg.goals.map((g) => [g.scope + '|' + g.metric, String(Number(g.target))]))
  const [vals, setVals] = useState(init)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  async function save() {
    setBusy(true); setMsg('')
    try {
      const up = [], del = []
      for (const sc of scopes) for (const [m] of GOALS) { if (m === 'sales_month' && sc.k === 'ALL') continue; const v = vals[sc.k + '|' + m]; if (v === undefined || v === '') del.push([sc.k, m]); else up.push({ scope: sc.k, metric: m, target: Number(v), updated_at: new Date().toISOString() }) }
      if (up.length) check(await sb.from('fin_goals').upsert(up))
      for (const [s, m] of del) if (cfg.goals.some((g) => g.scope === s && g.metric === m)) check(await sb.from('fin_goals').delete().eq('scope', s).eq('metric', m))
      setMsg('Saved.'); reload()
    } catch (e) { ask.alert(e.message) } finally { setBusy(false) }
  }
  return (
    <section>
      <Card title="Business Goals" right={<CardHelp title="Business Goals" items={GOALS.map(([m, l]) => [l, GOAL_TIPS[m]])} />} sub={`Monthly net sales: one goal per store; the company's is their sum. The % goals: the company's, and a store's own when it is filled in.${isMaster ? '' : ' Only the master account changes them.'}`} foot={isMaster ? <>{msg && <span className="pwok">{msg}</span>}<button className="small" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save goals'}</button></> : null}>
        <div className="scroll"><table className="grid pltable fintable fingoals">
          <thead><tr><th className="left">Goal</th>{scopes.map((s) => <th key={s.k}>{s.label}</th>)}</tr></thead>
          <tbody>{GOALS.map(([m, label, unit, dir]) => (
            <tr key={m}><td className="left">{label}<div className="muted small">{dir === 'up' ? 'at least' : 'at most'} · {unit === '$' ? 'dollars a month' : '% of net sales'}</div></td>
              {scopes.map((s) => <td key={s.k}>{m === 'sales_month' && s.k === 'ALL' ? <span className="muted">{m0(scopes.slice(1).reduce((a, x) => a + (Number(vals[x.k + '|sales_month']) || 0), 0)) || '—'}</span> : <input type="number" disabled={!isMaster} step={unit === '$' ? '1' : '0.1'} min="0" value={vals[s.k + '|' + m] ?? ''} placeholder={s.k === 'ALL' || m === 'sales_month' ? '—' : vals['ALL|' + m] || '—'}
                onChange={(e) => setVals({ ...vals, [s.k + '|' + m]: e.target.value })} aria-label={`${label} · ${s.label}`} />}</td>)}</tr>))}</tbody>
        </table></div>
      </Card>
    </section>
  )
}

/* ── Production & Supply: what Production buys (raw ingredients) against what it charges the stores ── */
function Production({ data, cfg, stores, storeName, from, to, pFrom, pTo }) {
  const [by, setBy] = useState('sup')
  const [stock, setStock] = useState(null)   // what is in the plant now, at cost, from the Production counts
  useEffect(() => {
    (async () => {
      const [c, st, pl] = await Promise.all([loadCosts(), sb.from('ingredient_stock').select('ingredient_id,on_hand,counted_at'), sb.from('production_list').select('product_id,name,on_hand,counted_at')])
      let ing = 0, fin = 0, last = null, missing = 0
      for (const r of check(st)) { const i = c.ingById[r.ingredient_id], pc = packCost(c.priceById[r.ingredient_id]); if (!i || !Number(r.on_hand)) continue; if (pc == null) { missing++; continue } ing += Number(r.on_hand) * pc; if (r.counted_at && (!last || r.counted_at > last)) last = r.counted_at }
      for (const r of check(pl)) { if (!Number(r.on_hand)) continue; const u = c.costOf(r.product_id).perUnit; if (u == null) { missing++; continue } fin += Number(r.on_hand) * u; if (r.counted_at && (!last || r.counted_at > last)) last = r.counted_at }
      setStock({ ing, fin, last, missing })
    })().catch(() => setStock({ err: true }))
  }, [])
  const sum = (f, a, b) => {
    const inR = (d) => d >= a && d <= b
    const buys = data.exps.filter((e) => e.category === 'production' && inR(e.spent_on))
    const charged = [...data.exps.filter((e) => e.category === 'spices' && inR(e.spent_on)), ...(data.charges || []).filter((c) => inR(c.spent_on))]
    return f(buys, charged)
  }
  const tot = (a, b) => sum((buys, ch) => ({ buys: buys.reduce((x, e) => x + Number(e.amount), 0), ch: ch.reduce((x, e) => x + Number(e.amount), 0) }), a, b)
  const T = tot(from, to), P = tot(pFrom, pTo)
  const margin = T.ch - T.buys, pm = P.ch - P.buys
  const groupBy = (list, k) => { const o = {}; for (const e of list) { const key = k(e); o[key] = (o[key] || 0) + Number(e.amount) } return Object.entries(o).sort((a, b) => b[1] - a[1]) }
  const buys = sum((b) => b, from, to), pbuys = sum((b) => b, pFrom, pTo)
  const ch = sum((b, c) => c, from, to), pch = sum((b, c) => c, pFrom, pTo)
  const key = by === 'sup' ? (e) => vendorName(e.vendor) : (e) => (e.store_code ? storeName(e.store_code) : 'Company')
  const rows = groupBy(buys, key), prow = Object.fromEntries(groupBy(pbuys, key))
  const stRows = groupBy(ch, (e) => storeName(e.store_code)), pst = Object.fromEntries(groupBy(pch, (e) => storeName(e.store_code)))
  const max = Math.max(1, ...rows.map((r) => r[1]))
  return (
    <section>
      <div className="plstats plstats3">
        <Stat main label="Charged to the stores" value={m0(T.ch)} note={`spices & sauces · ${changeNote(T.ch, P.ch)}`} />
        <Stat tone="dark" label="Ingredient purchases" value={m0(T.buys)} note={changeNote(T.buys, P.buys)} />
        <Stat tone="green" label="Stock in the plant (now)" value={!stock ? '…' : stock.err ? '—' : m0(stock.ing + stock.fin)}
          note={!stock || stock.err ? 'from the Production counts' : `${m0(stock.ing)} ingredients · ${m0(stock.fin)} finished blends${stock.last ? ` · counted ${new Date(stock.last).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}`} />
      </div>
      <Card title="Ingredient Purchases" sub={`${rangeLabel(from, to)} · raw ingredients and supplies bought for the spice blends and sauces, all accounts`}>
        <div className="finexpby"><div className="seg">{[['sup', 'By supplier'], ['acct', 'By account it was billed to']].map(([k, l]) => <button key={k} className={by === k ? 'on' : ''} onClick={() => setBy(k)}>{l}</button>)}</div></div>
        <div className="scroll"><table className="grid pltable fintable finstate">
          <thead><tr><th className="left">{by === 'sup' ? 'Supplier' : 'Account'}</th><th>Amount</th><th>% of purchases</th><th></th><th>Previous period</th><th>Change</th></tr></thead>
          <tbody>
            {!rows.length && <tr><td className="left muted" colSpan={6}>No ingredient purchases in this period.</td></tr>}
            {rows.map(([k, v]) => <tr key={k}><td className="left">{k}</td><td>{m0(v)}</td><td>{pct(share(v, T.buys))}</td><td className="finbarcell"><span className="finvbar"><i style={{ width: `${Math.max(2, (100 * v) / max)}%` }} /></span></td><td className="muted">{prow[k] ? m0(prow[k]) : '—'}</td><td><Change v={delta(v, prow[k] || 0)} good="down" /></td></tr>)}
            {rows.length > 0 && <tr className="finbold finhi"><td className="left">Total purchases</td><td>{m0(T.buys)}</td><td>100%</td><td></td><td className="muted">{P.buys ? m0(P.buys) : '—'}</td><td><Change v={delta(T.buys, P.buys)} good="down" /></td></tr>}
          </tbody>
        </table></div>
      </Card>
      <Card title="Charged to Each Store" sub={`${rangeLabel(from, to)} · spices & sauces each store received, at recipe cost (from the portal orders; before November, from the Corporate P&L report)`}>
        <div className="scroll"><table className="grid pltable fintable">
          <thead><tr><th className="left">Store</th><th>Charged</th><th>% of total</th><th>Previous period</th><th>Change</th></tr></thead>
          <tbody>
            {!stRows.length && <tr><td className="left muted" colSpan={5}>Nothing charged in this period.</td></tr>}
            {stRows.map(([k, v]) => <tr key={k}><td className="left">{k}</td><td>{m0(v)}</td><td>{pct(share(v, T.ch))}</td><td className="muted">{pst[k] ? m0(pst[k]) : '—'}</td><td><Change v={delta(v, pst[k] || 0)} good="up" /></td></tr>)}
            {stRows.length > 0 && <tr className="finbold finhi"><td className="left">All stores</td><td>{m0(T.ch)}</td><td>100%</td><td className="muted">{P.ch ? m0(P.ch) : '—'}</td><td><Change v={delta(T.ch, P.ch)} good="up" /></td></tr>}
          </tbody>
        </table></div>
        <p className="muted small">Production charges the stores only the recipe cost, so it makes no profit. In this period it bought {m0(T.buys)} and charged {m0(T.ch)}: the {m0(Math.abs(margin))} {margin < 0 ? 'more it bought' : 'more it charged'} {margin < 0 ? 'went into the plant’s stock or was lost' : 'came out of stock bought before'}. Stock in the plant is today’s count, at the latest prices and recipe cost.</p>
      </Card>
    </section>
  )
}

/* ── Settings: numbers every report uses, and the rules that sort supplier items into categories ── */
function Settings({ cfg, reload, stores }) {
  const [burden, setBurden] = useState(String(cfg.burden))
  const [feePct, setFeePct] = useState(String(cfg.feePct))
  const [hFrom, setHFrom] = useState(cfg.historyFrom)
  const [rules, setRules] = useState(null)
  const [nr, setNr] = useState({ pattern: '', category: 'production', note: '' })
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const loadRules = async () => setRules(check(await sb.from('fin_item_rules').select('*').order('category').order('pattern')))
  useEffect(() => { loadRules().catch((e) => ask.alert(e.message)) }, [])
  async function saveCfg() {
    setBusy(true); setMsg('')
    try { check(await sb.from('fin_settings').update({ labor_burden_pct: Number(burden) || 0, delivery_fee_pct: Number(feePct) || 0, history_from: hFrom || '2026-01-01', updated_at: new Date().toISOString() }).eq('id', 1)); setMsg('Saved.'); reload() }
    catch (e) { ask.alert(e.message) } finally { setBusy(false) }
  }
  async function addRule() {
    const pattern = nr.pattern.trim().toLowerCase(); if (!pattern) return
    try { check(await sb.from('fin_item_rules').insert({ pattern, category: nr.category, note: nr.note.trim() || null })); setNr({ ...nr, pattern: '', note: '' }); loadRules() } catch (e) { ask.alert(e.message) }
  }
  async function setCat(r, category) { try { check(await sb.from('fin_item_rules').update({ category }).eq('id', r.id)); loadRules() } catch (e) { ask.alert(e.message) } }
  async function del(r) { if (!(await ask.confirm(`Delete the rule "${r.pattern}"?`))) return; try { check(await sb.from('fin_item_rules').delete().eq('id', r.id)); loadRules() } catch (e) { ask.alert(e.message) } }
  const opts = CATS.filter((c) => !AUTO.includes(c[0]))
  return (
    <section>
      <InvoiceInboxes />
      <ScanPeople />
      <VendorList />
      <GoalsEditor cfg={cfg} stores={stores} reload={reload} />
      <Card title="Report Settings" sub="Used by every Finances report" right={<CardHelp title="Report Settings" items={[["History starts on", "Reports leave out everything before this date: sales, purchases and expenses. Use the first month with complete data."], ["Delivery apps commission", "Taken off the delivery apps' sales to get net sales. Every % in the reports is on net sales."], ["Payroll taxes & benefits", "Added on top of the wages from Toast, so Labor counts payroll taxes and benefits too."]]} />} foot={<>{msg && <span className="pwok">{msg}</span>}<button className="small" disabled={busy} onClick={saveCfg}>{busy ? 'Saving…' : 'Save settings'}</button></>}>
        <div className="finform finburden">
          <label>History starts on<input type="date" value={hFrom} onChange={(e) => setHFrom(e.target.value)} /></label>
          <p className="muted small">The cut-off for complete, consistent data. Sales, purchases and expenses before this date are left out of every report.</p>
        </div>
        <div className="finform finburden">
          <label>Delivery apps commission (% of DoorDash, Uber Eats and Grubhub sales)<input type="number" min="0" max="100" step="0.1" value={feePct} onChange={(e) => setFeePct(e.target.value)} /></label>
          <p className="muted small">Taken off each store’s sales; food, labor and profit % are worked out on what is left (net sales).</p>
        </div>
        <div className="finform finburden">
          <label>Payroll taxes &amp; benefits (% on top of Toast wages)<input type="number" min="0" step="0.1" value={burden} onChange={(e) => setBurden(e.target.value)} /></label>
          <p className="muted small">Toast only gives wages. Employer payroll taxes, workers’ comp and benefits usually add 10–15%. It is added to labor in every report.</p>
        </div>
      </Card>
      <Card title="Category Rules" right={<CardHelp title="Category Rules" items={[["Text in the item description", "A purchase whose description has this text goes to the category chosen. It applies to new purchases."], ["Category", "Where those purchases count: food cost, an operating expense, or production (outside the store P&L)."], ["Note", "Optional: why the rule exists."]]} />} sub="When supplier purchases are brought in, any item whose description contains this text goes to the category chosen here">
        <div className="finform finrule">
          <label>Text in the item description<input value={nr.pattern} onChange={(e) => setNr({ ...nr, pattern: e.target.value })} placeholder="e.g. paprika" /></label>
          <label>Category<select value={nr.category} onChange={(e) => setNr({ ...nr, category: e.target.value })}>{opts.map((c) => <option key={c[0]} value={c[0]}>{c[1]}</option>)}</select></label>
          <label>Note<input value={nr.note} onChange={(e) => setNr({ ...nr, note: e.target.value })} placeholder="optional" /></label>
          <button className="small" onClick={addRule} disabled={!nr.pattern.trim()}>Add rule</button>
        </div>
        <div className="scroll"><table className="grid pltable fintable">
          <thead><tr><th className="left">Text in the description</th><th className="left">Category</th><th className="left">Note</th><th></th></tr></thead>
          <tbody>
            {!rules && <tr><td className="left muted" colSpan={4}>Loading…</td></tr>}
            {rules?.map((r) => (
              <tr key={r.id}><td className="left"><b>{r.pattern}</b></td>
                <td className="left"><select value={r.category} onChange={(e) => setCat(r, e.target.value)}>{opts.map((c) => <option key={c[0]} value={c[0]}>{c[1]}</option>)}</select></td>
                <td className="left muted">{r.note || ''}</td><td><button className="small" onClick={() => del(r)}>Delete</button></td></tr>))}
          </tbody>
        </table></div>
        <p className="muted small">Rules sort new purchases as they come in. They do not move purchases that are already recorded; to change one of those, edit it in Food Cost.</p>
      </Card>
    </section>
  )
}

/* ── Analytics ────────────────────────────────────── */
const PALETTE = ['#e30b0b', '#111111', '#f08c00', '#1971c2', '#2b8a3e', '#9c36b5', '#0c8599', '#868e96', '#c2255c']
// Store Comparison: one chart, a button per measure
const METRICS = [
  ['splh', 'Sales per labor hour', (t) => t.splh, (v) => money(v), 'up'], ['sales', 'Net sales', (t) => t.rev, m0, 'up'],
  ['food', 'Food cost %', (t) => t.foodPct, (v) => pct(v), 'down'], ['labor', 'Labor %', (t) => t.laborPct, (v) => pct(v), 'down'],
  ['profit', 'Profit %', (t) => t.profitPct, (v) => pct(v), 'up'],
]
// month by month: each bar is the month's net sales, filled by what each cost took of it; what is left on top is the profit
// same colors as the P&L Report's "Where each sales dollar went" bar
const TREND = [['cogs', 'foodPct', 'Food cost', '#d62828'], ['labor', 'laborPct', 'Labor', '#f77f00'], ['opex', 'opexPct', 'Operating expenses', '#7a7a7a']]
// the last 12 months up to `to`, only the run with Toast sales for (nearly) every day: a month with missing days would look wrong
function monthList(data, cfg, store, to) {
  const startData = [...data.days].map((r) => r.business_date).sort()[0] || to
  const months = []
  let m = to.slice(0, 7) + '-01'
  for (let i = 0; i < 12; i++) {
    const end = addDay(addDay(m, 32).slice(0, 7) + '-01', -1), b = end > to ? to : end
    if (m < startData) break
    const t = totals(data, m, b, store, cfg.burden)
    if (!(t.sales > 0) || t.days < 0.9 * daysBetween(m, b)) { if (months.length) break } else months.unshift({ k: m, b, partial: b < end, t })
    m = addDay(m, -1).slice(0, 7) + '-01'
  }
  return months
}
const mname = (d) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
// an axis label like "Jul 2026" goes on two lines: the month, and the year under it
const two = (l) => /^\S+ \d{4}\*?$/.test(l)
function AxisLabel({ x, y, l }) {
  if (!two(l)) return <text x={x} y={y} textAnchor="middle" className="ax">{l}</text>
  const [m, yr] = l.split(' ')
  return <text x={x} y={y - 12} textAnchor="middle" className="ax">{m + (yr.endsWith('*') ? '*' : '')}<tspan x={x} dy="13">{yr.replace('*', '')}</tspan></text>
}
const mlabel = (x) => mname(x.k) + (x.partial ? '*' : '')
function MonthlyTrend({ data, cfg, stores, storeName, to, onTip }) {
  const [store, setStore] = useState('all')
  const months = monthList(data, cfg, store, to)
  const label = mlabel
  const tip = (x) => `${label(x)} · Net sales ${m0(x.t.rev)} · ` + TREND.map(([k, pk, l]) => `${l} ${m0(x.t[k])} (${pct(x.t[pk])})`).join(' · ') + ` · ${x.t.profit < 0 ? 'Loss' : 'Profit'} ${m0(x.t.profit)} (${pct(x.t.profitPct)})`
  return (
    <Card title="P&L Trend" sub={`${store === 'all' ? 'All stores' : storeName(store)} · each bar is the month's net sales (after the delivery apps' commission), filled by what each cost took of it${months.some((x) => x.partial) ? ' · * month so far' : ''}`}>
      <div className="fincardbar"><select className="finview" value={store} onChange={(e) => setStore(e.target.value)} aria-label="Store">
        <option value="all">All stores</option>{stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></div>
      <div className="finlegend">{[...TREND.map(([, , l, c]) => [l, c]), ['Profit', '#2a9d8f']].map(([l, c]) => <span key={l} className="finkey"><i style={{ background: c }} />{l}</span>)}</div>
      {!months.length ? <p className="muted small finpad">No complete months of sales for this store yet.</p> : <>
      <div className="finchart"><Stacked months={months} label={label} onTip={onTip} tip={tip} /></div>
      <div className="scroll"><table className="grid pltable fintable">
        <thead><tr><th className="left">Month</th><th>Net sales</th>{TREND.map(([k, , l]) => <th key={k}>{l} %</th>)}<th>Profit %</th><th>Profit</th></tr></thead>
        <tbody>{months.map((x) => <tr key={x.k}><td className="left"><b>{label(x)}</b></td><td>{m0(x.t.rev)}</td>{TREND.map(([k, pk]) => <td key={k}>{pct(x.t[pk])}</td>)}<td>{pct(x.t.profitPct)}</td><td>{m0(x.t.profit)}</td></tr>)}</tbody>
      </table></div></>}
    </Card>
  )
}
function Stacked({ months, label, onTip, tip }) {
  const W = 900, H = 312, B = 42, T = 18, L = 64
  const raw = Math.max(...months.map((x) => Math.max(x.t.rev, x.t.cogs + x.t.labor + x.t.opex))) * 1.08
  const step = 10 ** Math.floor(Math.log10(raw || 1)) / 2, max = Math.ceil(raw / step) * step
  const n = months.length, slot = (W - L - 10) / n, bw = Math.max(14, Math.min(70, slot - 14))
  const y = (v) => T + (H - T - B) * (1 - v / max), h = (v) => ((H - T - B) * v) / max
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Monthly net sales and costs">
      {[0, max / 2, max].map((t) => <g key={t}><line x1={L} x2={W - 10} y1={y(t)} y2={y(t)} stroke="#ececec" /><text x={L - 8} y={y(t) + 4} textAnchor="end" className="ax">{short(m0)(t)}</text></g>)}
      {months.map((x, i) => {
        const bx = L + i * slot + (slot - bw) / 2
        let acc = 0
        const segs = TREND.map(([k, pk, , c]) => { const v = Math.max(0, x.t[k]); const s = { y0: acc, v, c, p: x.t[pk] }; acc += v; return s })
        if (x.t.profit > 0) segs.push({ y0: acc, v: x.t.profit, c: '#2a9d8f', p: x.t.profitPct })
        return (
          <g key={x.k} onMouseMove={(e) => onTip({ x: e.clientX, y: e.clientY, text: tip(x) })} onMouseLeave={() => onTip(null)}>
            <rect x={L + i * slot} y={T} width={slot} height={H - T - B} fill="transparent" />
            {segs.map((s, j) => s.v > 0 && <g key={j}>
              <rect x={bx} y={y(s.y0 + s.v)} width={bw} height={h(s.v)} fill={s.c} />
              {h(s.v) >= 15 && bw >= 30 && <text x={bx + bw / 2} y={y(s.y0 + s.v / 2) + 4} textAnchor="middle" className="vl" fill="#fff">{pct(s.p, 0)}</text>}
            </g>)}
            {x.t.profit < 0 && <line x1={bx - 4} x2={bx + bw + 4} y1={y(x.t.rev)} y2={y(x.t.rev)} stroke="#222" strokeWidth="2.5" />}
            <text x={bx + bw / 2} y={y(Math.max(x.t.rev, acc)) - 6} textAnchor="middle" className="vl">{short(m0)(x.t.rev)}</text>
            <AxisLabel x={bx + bw / 2} y={H - 10} l={label(x)} />
          </g>)
      })}
    </svg>
  )
}

function Analytics({ data, cfg, storeName, stores }) {
  const [tipEl, setTip] = useTip()
  // its own periods: the charts run up to today; the ranking has its own period list
  const to = todayCT()
  const [rp, setRp] = useState('lastmonth')
  const [rFrom, rTo] = periodRange(rp, '', '')
  const rLen = daysBetween(rFrom, rTo), pFrom = addDay(rFrom, -rLen), pTo = addDay(rFrom, -1), lyFrom = addDay(rFrom, -364), lyTo = addDay(rTo, -364)
  const from = addDay(to, -29)   // daily view: the last 30 days
  const [metric, setMetric] = useState('splh')
  const [vals, setVals] = useState(false)
  const [view, setView] = useState('month')
  const live = stores.filter((s) => data.days.some((r) => r.store_code === s.code && Number(r.net_sales) > 0))
  // the stores ticked in Store Comparison are remembered on this device
  const [on, setOnRaw] = useState(() => { try { const v = JSON.parse(localStorage.getItem('fin.cmpStores') || 'null'); if (v && typeof v === 'object') return v } catch {} return Object.fromEntries(live.map((s) => [s.code, true])) })
  const setOn = (v) => { setOnRaw(v); try { localStorage.setItem('fin.cmpStores', JSON.stringify(v)) } catch {} }
  const M = METRICS.find((m) => m[0] === metric)
  const pctMetric = M[0] === 'labor' || M[0] === 'food' || M[0] === 'profit'
  // purchases come by invoice day: a daily food cost or profit % means nothing
  const noDaily = M[0] === 'food' || M[0] === 'profit'
  const grp = view === 'day' && noDaily ? 'week' : view
  const end = to
  // monthly: the same months as the Monthly Trend; weekly: the last 26 weeks; daily: the days of the period chosen above
  let keys, labels
  if (grp === 'month') { const ms = monthList(data, cfg, 'all', to); keys = ms.map((x) => [x.k, x.b]); labels = ms.map(mlabel) }
  else if (grp === 'week') {
    keys = []; const first = data.days.find((r) => Number(r.net_sales) > 0)?.business_date
    let w = addDay(mondayOf(end), -7 * 25); if (first && mondayOf(first) > w) w = mondayOf(first)
    while (w <= end) { keys.push([w, addDay(w, 6) > end ? end : addDay(w, 6)]); w = addDay(w, 7) }
    labels = keys.map(([a]) => dshort(a))
  } else { keys = []; let d = from; while (d <= end && keys.length < 120) { keys.push([d, d]); d = addDay(d, 1) } labels = keys.map(([a]) => dshort(a)) }
  const longs = keys.map(([a, b], i) => (grp === 'month' ? labels[i] : grp === 'week' ? `Week of ${dshort(a)}` : dlong(a)))
  // weekly net sales: short weeks and closed days scaled to 7 days
  const weekly = (t) => (grp === 'week' && metric === 'sales' && t.days ? (t.rev / t.days) * 7 : M[2](t))
  // a % needs real sales behind it: an opening week or month with a few days, or a % beyond ±150, would flatten every other line
  const usable = (t) => t.sales > 0 && (!pctMetric || grp === 'day' || (t.days >= 3 && t.rev >= 2000))
  const lines = live.map((s, i) => ({ code: s.code, name: `${s.code} · ${s.name}`, color: PALETTE[i % PALETTE.length], v: keys.map(([a, b]) => { const t = totals(data, a, b, s.code, cfg.burden); if (!usable(t)) return null; const v = weekly(t); return pctMetric && v != null && Math.abs(v) > 150 ? null : v }) }))
  const shown = lines.filter((l) => on[l.code] !== false)
  const rank = live.map((s) => { const t = totals(data, rFrom, rTo, s.code, cfg.burden), p = totals(data, pFrom, pTo, s.code, cfg.burden), ly = totals(data, lyFrom, lyTo, s.code, cfg.burden); return { s, v: t.sales ? M[2](t) : null, p: p.sales ? M[2](p) : null, ly: ly.sales ? M[2](ly) : null } })
    .sort((a, b) => ((M[4] === 'up' ? -1 : 1) * ((a.v ?? -1e12) - (b.v ?? -1e12))))
  const max = Math.max(1e-9, ...rank.map((r) => r.v || 0))
  return (
    <section>
      <MonthlyTrend data={data} cfg={cfg} stores={stores} storeName={storeName} to={to} onTip={setTip} />
      <Card title="Store Comparison" sub={`${M[1]} · ` + (grp === 'month' ? `month by month up to ${dlong(end)}${labels.some((l) => l.endsWith('*')) ? ' · * month so far' : ''}` : grp === 'week' ? `week by week up to ${dlong(end)}${metric === 'sales' ? ' · short weeks scaled to 7 days' : ''}` : `day by day · ${rangeLabel(from, to)}`)}>
        <div className="fincardbar">
          <div className="seg">{METRICS.map(([k, l]) => <button key={k} className={metric === k ? 'on' : ''} onClick={() => setMetric(k)}>{l}</button>)}</div>
          <select className="finview" value={grp} onChange={(e) => setView(e.target.value)} aria-label="View">
            <option value="month">Monthly</option><option value="week">Weekly</option><option value="day" disabled={noDaily}>Daily · last 30 days{noDaily ? ' (not for food cost or profit)' : ''}</option>
          </select>
          <div className="seg"><button className={vals ? 'on' : ''} onClick={() => setVals(!vals)}>{vals ? 'Hide values' : 'Show values'}</button></div>
        </div>
        <StorePick lines={lines} on={on} setOn={setOn} />
        {!shown.length ? <p className="muted small finpad">Pick the stores to compare in the list above.</p> : <div className="finchart"><Lines labels={labels} longs={longs} series={shown.map((l) => ({ name: l.code, color: l.color, v: l.v }))} fmt={M[3]} onTip={setTip} zero={false} H={440} steps={8} values={vals}
          vfmt={M[0] === 'sales' ? short(m0) : pctMetric ? (v) => v.toFixed(0) + '%' : (v) => '$' + Math.round(v)} /></div>}
        {shown.length > 0 && <div className="finlegend finlegendfoot">{shown.map((l) => <span key={l.code} className="finkey"><i style={{ background: l.color }} /><b>{l.code}</b>&nbsp;· {l.name.split(' · ')[1]}</span>)}</div>}
        {(M[0] === 'food' || M[0] === 'profit') && !data.exps.length && <NoExpenses />}
      </Card>
      <Card title="Store Ranking" sub={`${M[1]} · ${rangeLabel(rFrom, rTo)} · ${M[4] === 'up' ? 'highest' : 'lowest'} first · vs ${rangeLabel(pFrom, pTo)} and the same days last year`}>
        <div className="fincardbar"><select className="finview" value={rp} onChange={(e) => setRp(e.target.value)} aria-label="Ranking period">
          {PERIODS.filter(([k]) => k !== 'custom').map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
        <div className="scroll"><table className="grid pltable fintable">
          <thead><tr><th className="left">#</th><th className="left">Store</th><th className="left finbarcol"></th><th>{M[1]}</th><th>Previous period</th><th>Change</th><th>Same days last year</th><th>Change</th></tr></thead>
          <tbody>{rank.map((r, i) => (
            <tr key={r.s.code}><td className="left">{i + 1}</td><td className="left"><b>{r.s.code}</b> · {r.s.name}</td>
              <td className="left finbarcol"><div className="finbar"><div style={{ width: `${Math.max(0, (100 * (r.v || 0)) / max)}%` }} /></div></td>
              <td><b>{r.v == null ? '—' : M[3](r.v)}</b></td>
              <td className="muted">{r.p == null ? '—' : M[3](r.p)}</td><td><Change v={pctMetric ? (r.v != null && r.p != null ? r.v - r.p : null) : delta(r.v, r.p)} good={M[4]} pts={pctMetric} /></td>
              <td className="muted">{r.ly == null ? '—' : M[3](r.ly)}</td><td><Change v={pctMetric ? (r.v != null && r.ly != null ? r.v - r.ly : null) : delta(r.v, r.ly)} good={M[4]} pts={pctMetric} /></td></tr>))}</tbody>
        </table></div>
      </Card>
      {tipEl}
    </section>
  )
}

// a drop-down list of the stores on the chart: each with its line's color, ticked when shown
function StorePick({ lines, on, setOn }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const n = lines.filter((l) => on[l.code] !== false).length
  useEffect(() => { if (!open) return; const close = () => setOpen(false); document.addEventListener('click', close); return () => document.removeEventListener('click', close) }, [open])
  const all = (v) => setOn(Object.fromEntries(lines.map((l) => [l.code, v])))
  return (
    <div className="finpick" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="small finpickbtn" onClick={() => setOpen(!open)} aria-expanded={open}>
        
        Stores: {n === lines.length ? 'all' : `${n} of ${lines.length}`} shown <span className="finpickcaret"><Icon name="right" size={14} /></span></button>
      {open && <div className="finpickmenu">
        <div className="finpickall"><button type="button" className="small" onClick={() => all(true)}>Show all</button><button type="button" className="small" onClick={() => all(false)}>Hide all</button></div>
        <div className="finpicksearch"><input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search stores" aria-label="Search stores" /></div>
        <div className="finpicklist">{lines.filter((l) => !q || l.name.toLowerCase().includes(q.toLowerCase())).map((l) => <label key={l.code} className="finpickrow"><input type="checkbox" checked={on[l.code] !== false} onChange={() => setOn({ ...on, [l.code]: on[l.code] === false })} />
          <i style={{ background: l.color }} /><span><b>{l.code}</b> · {l.name.split(' · ')[1]}</span></label>)}</div>
      </div>}
    </div>)
}

/* ── charts ───────────────────────────────────────── */
// day by day for up to 45 days, otherwise week by week (Monday start)
function bucketSeries(data, from, to, store, burden, get) {
  const len = daysBetween(from, to), byWeek = len > 45, pts = []
  if (byWeek) { let w = mondayOf(from); while (w <= to) { const a = w < from ? from : w, b = addDay(w, 6) > to ? to : addDay(w, 6); const t = totals(data, a, b, store, burden); pts.push({ k: w, label: dshort(w), long: `Week of ${dshort(w)}`, v: t.sales > 0 ? get(t) : null }); w = addDay(w, 7) } }
  else { let d = from; while (d <= to) { const t = totals(data, d, d, store, burden); pts.push({ k: d, label: len > 14 ? dshort(d) : `${WEEKDAYS[dowOf(d)]} ${dshort(d)}`, long: `${WEEKDAYS[dowOf(d)]} ${dlong(d)}`, v: t.sales > 0 ? get(t) : null }); d = addDay(d, 1) } }
  return { byWeek, pts }
}
function niceMax(v) { if (!(v > 0)) return 1; const p = 10 ** Math.floor(Math.log10(v)); for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p; return v }
// axis and bar labels: $12.5k instead of $12,500
const short = (fmt) => (v) => { const s = fmt(v); if (s[0] !== '$' || !(Math.abs(v) >= 1000)) return s; const k = v / 1000; return '$' + (Math.abs(k) >= 100 || Number.isInteger(k) ? Math.round(k) : k.toFixed(1)) + 'k' }
function Columns({ data, color, fmt, onTip, tipText, values = null }) {
  const W = 900, H = 250, B = 30, T = 14
  const max = niceMax(Math.max(0, ...data.map((d) => d.v || 0)))
  const L = 64, n = Math.max(1, data.length), slot = (W - L - 10) / n, bw = Math.max(3, Math.min(40, slot - 6))
  const y = (v) => T + (H - T - B) * (1 - v / max), every = Math.ceil(n / 12)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Chart">
      {[0, max / 2, max].map((t) => <g key={t}><line x1={L} x2={W - 10} y1={y(t)} y2={y(t)} stroke="#ececec" /><text x={L - 8} y={y(t) + 4} textAnchor="end" className="ax">{short(fmt)(t)}</text></g>)}
      {data.map((d, i) => { const x = L + i * slot + (slot - bw) / 2; return (
        <g key={d.k} onMouseMove={(e) => onTip({ x: e.clientX, y: e.clientY, text: d.v == null ? `${d.long}: no sales` : tipText(d) })} onMouseLeave={() => onTip(null)}>
          <rect x={L + i * slot} y={T} width={slot} height={H - T - B} fill="transparent" />
          {d.v > 0 && <path d={`M${x},${y(0)} V${y(d.v) + 3} q0,-3 3,-3 h${bw - 6} q3,0 3,3 V${y(0)} Z`} fill={color} />}
          {d.v > 0 && (values == null ? n <= 16 : values) && <text x={x + bw / 2} y={y(d.v) - 5} textAnchor="middle" className="vl" style={n > 16 ? { fontSize: 9 } : undefined}>{short(fmt)(d.v)}</text>}
          {i % every === 0 && <text x={x + bw / 2} y={H - 10} textAnchor="middle" className="ax">{d.label}</text>}
        </g>) })}
    </svg>
  )
}
// ticks: 3 by default; with steps, about that many round steps fitted to the data (the axis does not have to start at 0)
function niceStep(v) { const p = 10 ** Math.floor(Math.log10(v)); for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p; return 10 * p }
function Lines({ labels, longs, series, fmt, onTip, goal = null, zero = true, H = 260, steps = 0, values = false, vfmt = null }) {
  const W = 900, B = labels.some(two) ? 42 : 30, T = values ? 22 : 14, L = 64
  const all = series.flatMap((s) => s.v).filter((v) => v != null).concat(goal != null ? [goal] : [])
  if (!all.length) return <p className="muted small finpad">No data for this period.</p>
  let hi, lo, ticks
  if (steps) {
    const mn = Math.min(...all), mx = Math.max(...all), st = niceStep(Math.max(mx - mn, Math.abs(mx) * 0.1, 1e-6) / steps)
    lo = zero && mn >= 0 ? 0 : Math.floor(mn / st) * st; hi = Math.ceil(mx / st) * st; if (hi === lo) hi = lo + st
    if (!zero && mn >= 0 && lo < 0) lo = 0
    ticks = []; for (let t = lo; t <= hi + st / 2; t += st) ticks.push(Math.round(t * 1e6) / 1e6)
  } else {
    hi = niceMax(Math.max(...all) * 1.05); const lo0 = Math.min(...all)
    lo = lo0 < 0 ? -niceMax(-lo0 * 1.1) : zero ? 0 : Math.max(0, Math.floor((lo0 * 0.9) / (hi / 10)) * (hi / 10))
    ticks = [lo, (lo + hi) / 2, hi]
  }
  const n = labels.length, x = (i) => L + (n === 1 ? (W - L - 10) / 2 : (i * (W - L - 20)) / (n - 1))
  const y = (v) => T + (H - T - B) * (1 - (v - lo) / (hi - lo || 1)), every = Math.ceil(n / 12)
  const path = (vs) => { let d = '', pen = false; vs.forEach((v, i) => { if (v == null) { pen = false; return } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)} `; pen = true }); return d }
  const thin = steps > 0
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Chart">
      {ticks.map((t) => <g key={t}><line x1={L} x2={W - 10} y1={y(t)} y2={y(t)} stroke={t === 0 && lo < 0 ? '#bbb' : '#ececec'} /><text x={L - 8} y={y(t) + 4} textAnchor="end" className="ax">{short(fmt)(t)}</text></g>)}
      {goal != null && <g><line x1={L} x2={W - 10} y1={y(goal)} y2={y(goal)} stroke="#2b8a3e" strokeWidth="2" strokeDasharray="6 5" /><text x={W - 12} y={y(goal) - 6} textAnchor="end" className="ax" fill="#2b8a3e">Goal {fmt(goal)}</text></g>}
      {labels.map((l, i) => i % every === 0 && <AxisLabel key={i} x={x(i)} y={H - 10} l={l} />)}
      {series.map((s) => <g key={s.name}><path d={path(s.v)} fill="none" stroke={s.color} strokeWidth={thin ? 1.6 : 2.5} strokeLinejoin="round" strokeLinecap="round" />
        {s.v.map((v, i) => v != null && (n <= 40 || s.v[i - 1] == null) && <circle key={i} cx={x(i)} cy={y(v)} r={thin ? 2.5 : n <= 40 ? 3 : 2} fill={s.color} />)}
        {values && s.v.map((v, i) => v != null && <text key={'t' + i} x={x(i)} y={y(v) - 6} textAnchor="middle" className="ptl" fill={s.color}>{(vfmt || fmt)(v)}</text>)}</g>)}
      {labels.map((l, i) => { const w = (W - L - 10) / Math.max(1, n); return <rect key={i} x={x(i) - w / 2} y={T} width={w} height={H - T - B} fill="transparent"
        onMouseMove={(e) => onTip({ x: e.clientX, y: e.clientY, text: `${longs[i]} · ` + series.map((s) => `${series.length > 1 ? s.name + ' ' : ''}${s.v[i] == null ? '—' : fmt(s.v[i])}`).join(' · ') })} onMouseLeave={() => onTip(null)} /> })}
    </svg>
  )
}

/* ── invoices from the mailboxes ───────────────────── */
const KIND_NAMES = { invoice: 'Invoice', estimate: 'Estimate', receipt: 'Receipt', statement: 'Statement', credit: 'Credit', other: 'Not a bill?' }
const timeCT = (t) => (t ? new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: TZ }) : '—')
const dayCT = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: TZ })
function CatSelect({ value, onChange }) {
  return <select value={value} onChange={onChange}>
    <optgroup label="Cost of goods (food cost)">{CATS.filter((c) => c[2] === 'cogs' && !AUTO.includes(c[0])).map((c) => <option key={c[0]} value={c[0]}>{c[1]}</option>)}</optgroup>
    <optgroup label="Operating expenses">{CATS.filter((c) => c[2] === 'opex').map((c) => <option key={c[0]} value={c[0]}>{c[1]}</option>)}</optgroup>
    <optgroup label="Not in the store P&L">{CATS.filter((c) => c[2] === 'out').map((c) => <option key={c[0]} value={c[0]}>{c[1]}</option>)}</optgroup></select>
}
function Modal({ label, title, sub, onClose, wide, children }) {
  useEffect(() => { const k = (ev) => ev.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [])
  return createPortal(<div className="menuwrap cardwrap" onClick={onClose}>
    <div className={'permcard finxcard' + (wide ? ' fininvcard' : '')} role="dialog" aria-label={label} onClick={(ev) => ev.stopPropagation()}>
      <div className="permhead">
        <span className="pwho"><b>{title}</b>{sub && <span className="pemail">{sub}</span>}</span>
        <button type="button" className="iconbtn" onClick={onClose} aria-label="Close"><Icon name="x" size={20} /></button>
      </div>
      {children}
    </div></div>, document.body)
}

// Invoices to Review: what came in by e-mail, one compact row each; tap to check it against the file and approve it
function InvoiceReview({ stores, storeName, reload, canEdit }) {
  const [rows, setRows] = useState(null)
  const [vendors, setVendors] = useState([])
  const [open, setOpen] = useState(null)
  const [fStat, setFStat] = useState(null)
  const [q, setQ] = useState('')
  const [fVen, setFVen] = useState(null), [fSto, setFSto] = useState(null), [fKind, setFKind] = useState(null)
  const [dFrom, setDFrom] = useState(''), [dTo, setDTo] = useState('')
  const [sel, setSel] = useState(() => new Set())
  const [busy, setBusy] = useState('')
  const dirty = React.useRef(false)
  const load = async () => {
    const [a, b] = await Promise.all([sb.from('fin_invoices').select('*').eq('status', 'review').order('received_at', { ascending: false }).limit(500),
      sb.from('fin_vendors').select('id,name,category,senders').eq('active', true).order('name')])
    setRows(a.data || []); setVendors(b.data || [])
  }
  useEffect(() => { load(); return () => { if (dirty.current) reload() } }, [])
  if (!canEdit) return null
  const vname = (r) => vendors.find((v) => v.id === r.vendor_id)?.name
  const dup = (r) => !!(r.duplicate_of || r.dup_expense_id)
  const vkey = (r) => vname(r) || r.vendor_guess || r.from_name || '—'
  // search: anything on the invoice or the e-mail — vendor, invoice #, store, amount, note, subject, products
  const hay = (r) => [vkey(r), r.from_name, r.from_email, r.subject, r.invoice_no, r.summary, r.store_code, r.store_code && storeName(r.store_code), KIND_NAMES[r.kind],
    r.total != null && String(r.total), r.total != null && money(r.total), r.invoice_date, ...(Array.isArray(r.lines) ? r.lines.map((l) => `${l.item || ''} ${l.amount ?? ''}`) : [])].filter(Boolean).join(' ').toLowerCase()
  const words = q.toLowerCase().replace(/[$,]/g, ' ').split(/\s+/).filter(Boolean)
  const list = (rows || []).filter((r) => (!fStat || fStat.includes(dup(r) ? 'dup' : 'new'))
    && (!fVen || fVen.includes(vkey(r))) && (!fSto || fSto.includes(r.store_code || '—')) && (!fKind || fKind.includes(r.kind))
    && (!dFrom || dayCT(r.received_at) >= dFrom) && (!dTo || dayCT(r.received_at) <= dTo)
    && (!words.length || (() => { const h = hay(r).replace(/[$,]/g, ''); return words.every((w) => h.includes(w)) })()))
  const opts = (f) => [...new Set((rows || []).map(f))].sort()
  const pick = (cur, set) => (k) => { const v = cur || []; const nv = v.includes(k) ? v.filter((x) => x !== k) : [...v, k]; set(nv.length ? nv : null); setSel(new Set()) }
  const filtered = !!(q || fStat || fVen || fSto || fKind || dFrom || dTo)
  // handled: off the list, the next one opens; the report data is refreshed when you leave the tab
  function done(r, changedVendors) {
    dirty.current = true
    const at = list.findIndex((x) => x.id === r.id)
    const rest = list.filter((x) => x.id !== r.id)
    setRows((rs) => rs.filter((x) => x.id !== r.id))
    setOpen(rest[at] || rest[at - 1] || null)
    dispatchEvent(new Event('fininv'))
    if (changedVendors) load()
  }
  const nDup = (rows || []).filter(dup).length
  const picked = list.filter((r) => sel.has(r.id))
  const allOn = list.length > 0 && picked.length === list.length
  const flip = (id) => setSel((s0) => { const s1 = new Set(s0); s1.has(id) ? s1.delete(id) : s1.add(id); return s1 })
  const finish = (ids) => { dirty.current = true; setRows((rs) => rs.filter((x) => !ids.includes(x.id))); setSel(new Set()); setOpen(null); dispatchEvent(new Event('fininv')) }
  const now = () => new Date().toISOString()
  // several at once: Approve (each with what was read from it), Already recorded (link to the expense that exists), Discard
  async function approveSel() {
    const ok = picked.filter((r) => (vname(r) || r.vendor_guess) && r.total != null)
    const skip = picked.length - ok.length, nd = ok.filter(dup).length, ne = ok.filter((r) => r.kind === 'estimate').length
    if (!ok.length) return ask.alert('None of these can be approved as they are: open each one and fill in the vendor and the amount.')
    const warn = [nd && `${nd} ${nd === 1 ? 'has its' : 'have their'} invoice # already in the expenses with a different total: check ${nd === 1 ? 'it' : 'them'} first, or approving records ${nd === 1 ? 'it' : 'them'} twice`, ne && `${ne} ${ne === 1 ? 'is an estimate' : 'are estimates'}, not bills`, skip && `${skip} without vendor or amount will stay on the list`].filter(Boolean)
    if (!(await ask.confirm(`Approve ${ok.length} invoice${ok.length === 1 ? '' : 's'} as expenses, with the vendor, store, category, date and amount read from each?${warn.length ? '\n\n' + warn.join('.\n') + '.' : ''}`))) return
    setBusy('approve'); const done = []
    for (const r of ok) {
      const { error } = await sb.rpc('fin_invoice_approve', { p_id: r.id, p_vendor: vname(r) || r.vendor_guess, p_store: r.store_code || null, p_corporate: false,
        p_category: r.category || vendors.find((v) => v.id === r.vendor_id)?.category || 'other', p_amount: Number(r.total), p_invoice_no: r.invoice_no || '', p_date: r.invoice_date || dayCT(r.received_at), p_note: r.summary || '' })
      if (!error) done.push(r.id)
    }
    setBusy(''); finish(done); if (done.length < ok.length) ask.alert(`${ok.length - done.length} could not be approved; they stay on the list.`)
  }
  async function recordedSel() {
    const ok = picked.filter((r) => r.dup_expense_id)
    if (!ok.length) return ask.alert('None of these is in the expenses yet. “Already recorded” is for the ones marked Check total, whose invoice # is already in the expenses.')
    if (!(await ask.confirm(`Mark ${ok.length} as already recorded? Each one is linked to the expense that is already there (its file stays with it). Nothing new is added.${picked.length > ok.length ? `\n\n${picked.length - ok.length} not in the expenses stay on the list.` : ''}`))) return
    setBusy('rec'); const done = []
    for (const r of ok) { const { error } = await sb.from('fin_invoices').update({ status: 'approved', expense_id: r.dup_expense_id, decided_at: now() }).eq('id', r.id); if (!error) done.push(r.id) }
    setBusy(''); finish(done)
  }
  async function discardSel() {
    if (!(await ask.confirm(`Discard ${picked.length} invoice${picked.length === 1 ? '' : 's'}? They will not be recorded as expenses.`))) return
    setBusy('disc')
    const { error } = await sb.from('fin_invoices').update({ status: 'discarded', decided_at: now() }).in('id', picked.map((r) => r.id))
    setBusy(''); if (error) return ask.alert(error.message); finish(picked.map((r) => r.id))
  }
  return (<section>
    <div className="fintopbar"><h2 className="finh2" style={{ margin: 0 }}>Invoices to Review</h2></div>
    <p className="muted small">Invoices that came to the invoice mailboxes. Tap one to check it against the file: Approve records it as an expense, Discard leaves it out. The next one opens by itself.</p>
    {rows?.length > 0 && <div className="ofilters fininvfilters">
      <input className="finsearch" type="search" value={q} onChange={(e) => { setQ(e.target.value); setSel(new Set()) }} placeholder="Search vendor, invoice #, amount, product…" aria-label="Search invoices" />
      <div className="fininvpicks">
        <MultiPick label="statuses" all="All statuses" value={fStat} onAll={() => setFStat(null)} items={[{ key: 'new', text: `New (${(rows || []).length - nDup})` }, { key: 'dup', text: `Same # recorded, different total (${nDup})` }]} toggle={pick(fStat, setFStat)} />
        <MultiPick label="vendors" all="All vendors" value={fVen} onAll={() => setFVen(null)} items={opts(vkey).map((k) => ({ key: k, text: k }))} toggle={pick(fVen, setFVen)} />
        <MultiPick label="stores" all="All stores" value={fSto} onAll={() => setFSto(null)} items={opts((r) => r.store_code || '—').map((k) => ({ key: k, text: k === '—' ? 'No store' : storeName(k) }))} toggle={pick(fSto, setFSto)} />
        <MultiPick label="types" all="All types" value={fKind} onAll={() => setFKind(null)} items={opts((r) => r.kind).map((k) => ({ key: k, text: KIND_NAMES[k] || k }))} toggle={pick(fKind, setFKind)} />
        <label className="fininvdate">Received from<input type="date" value={dFrom} max={dTo || undefined} onChange={(e) => setDFrom(e.target.value)} /></label>
        <label className="fininvdate">to<input type="date" value={dTo} min={dFrom || undefined} onChange={(e) => setDTo(e.target.value)} /></label>
        {filtered && <button className="small" onClick={() => { setQ(''); setFStat(null); setFVen(null); setFSto(null); setFKind(null); setDFrom(''); setDTo(''); setSel(new Set()) }}>Clear filters</button>}
      </div>
    </div>}
    {rows == null && <p className="muted">Loading…</p>}
    {rows && !list.length && <p className="muted">{rows.length ? 'No invoice matches these filters.' : 'Nothing to review. New invoices come in every 15 minutes.'}</p>}
    {list.length > 0 && <div className="fininvbulk">
      <span className="muted small">{picked.length ? `${picked.length} selected` : 'Check the boxes to handle several at once'}</span>
      {picked.length > 0 && <><button className="small" onClick={approveSel} disabled={!!busy}>{busy === 'approve' ? 'Approving…' : 'Approve selected'}</button>
        <button className="small" onClick={recordedSel} disabled={!!busy}>{busy === 'rec' ? 'Saving…' : 'Already recorded'}</button>
        <button className="small" onClick={discardSel} disabled={!!busy}>{busy === 'disc' ? 'Discarding…' : 'Discard selected'}</button></>}
    </div>}
    {list.length > 0 && <div className="finxlist fininvlist">
      <div className="finxrow finxhead"><span><input type="checkbox" aria-label="Select all" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(list.map((r) => r.id)))} /></span><span>Received</span><span>Vendor</span><span>Store</span><span>Type</span><span className="finxamt">Total</span></div>
      {list.map((r) => (
        <div key={r.id} role="button" tabIndex={0} className={'finxrow' + (open?.id === r.id || sel.has(r.id) ? ' on' : '')} onClick={() => setOpen(r)} onKeyDown={(ev) => ev.key === 'Enter' && setOpen(r)}>
          <span className="fininvchk" onClick={(ev) => ev.stopPropagation()}><input type="checkbox" aria-label="Select" checked={sel.has(r.id)} onChange={() => flip(r.id)} /></span>
          <span className="finxdate">{drow(dayCT(r.received_at))}</span>
          <span className="finxven"><b>{vname(r) || r.vendor_guess || r.from_name}</b>{r.invoice_no && <small> · #{r.invoice_no}</small>}
            {!r.vendor_id && <span className="spill warn fininvpill">New vendor</span>}{dup(r) && <span className="spill bad fininvpill">Check total</span>}</span>
          <span className="finxstore">{r.store_code ? storeName(r.store_code) : '—'}</span>
          <span className="finxcat">{r.read_error ? 'Could not read' : KIND_NAMES[r.kind]}</span>
          <span className="finxamt">{r.total != null ? money(r.total) : '—'}</span>
        </div>))}
    </div>}
    {open && <InvoiceDetail key={open.id} inv={open} vendors={vendors} stores={stores} storeName={storeName} vname={vname(open)} onClose={() => setOpen(null)}
      onDone={(changedVendors) => done(open, changedVendors)}
      onAdded={async () => { const id = open.id; await load(); const { data } = await sb.from('fin_invoices').select('*').eq('id', id).maybeSingle(); setOpen(data) }} />}
  </section>)
}

function InvoiceDetail({ inv, vendors, stores, storeName, vname, onClose, onDone, onAdded }) {
  const [src, setSrc] = useState(null)
  const [busy, setBusy] = useState(false)
  const v0 = vendors.find((v) => v.id === inv.vendor_id)
  const [f, setF] = useState({ vendor: vname || inv.vendor_guess || '', store_code: inv.store_code || '', category: inv.category || v0?.category || 'other',
    spent_on: inv.invoice_date || dayCT(inv.received_at), amount: inv.total != null ? String(inv.total) : '', invoice_no: inv.invoice_no || '', note: inv.summary || '' })
  // a scan can have several pages (photos)
  const [more, setMore] = useState([])
  useEffect(() => {
    if (inv.file_path) sb.storage.from('invoices').createSignedUrl(inv.file_path, 3600).then(({ data }) => setSrc(data?.signedUrl || ''))
    const rest = (inv.files || []).filter((x) => x !== inv.file_path)
    if (rest.length) sb.storage.from('invoices').createSignedUrls(rest, 3600).then(({ data }) => setMore((data || []).map((d) => d.signedUrl).filter(Boolean)))
  }, [inv.id])
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const lines = Array.isArray(inv.lines) ? inv.lines : []
  async function approve() {
    const amt = Number(f.amount)
    if (!f.vendor.trim()) return ask.alert('Write the vendor.')
    if (f.amount === '' || !isFinite(amt)) return ask.alert('Write the amount.')
    if (inv.kind === 'estimate' && !(await ask.confirm('This is an estimate, not a bill. Record it as an expense anyway?'))) return
    setBusy(true)
    try {
      check(await sb.rpc('fin_invoice_approve', { p_id: inv.id, p_vendor: f.vendor.trim(), p_store: f.store_code === '__corp' ? null : f.store_code || null, p_corporate: f.store_code === '__corp',
        p_category: f.category, p_amount: amt, p_invoice_no: f.invoice_no, p_date: f.spent_on, p_note: f.note }))
      onDone()
    } catch (e) { ask.alert(e.message) } finally { setBusy(false) }
  }
  async function discard() {
    if (!(await ask.confirm('Discard this file? It will not be recorded as an expense.'))) return
    try { check(await sb.from('fin_invoices').update({ status: 'discarded', decided_at: new Date().toISOString() }).eq('id', inv.id)); onDone() } catch (e) { ask.alert(e.message) }
  }
  async function addVendor() {
    const name = f.vendor.trim(); if (!name) return ask.alert('Write the vendor name first.')
    try {
      const ex = vendors.find((v) => v.name.toLowerCase() === name.toLowerCase())
      let id = ex?.id
      // a scan's sender is the person who scanned it, not the vendor
      const sender = inv.scanned_by ? null : inv.from_email
      if (ex) { if (sender && !(ex.senders || []).includes(inv.from_email)) check(await sb.from('fin_vendors').update({ senders: [...(ex.senders || []), sender] }).eq('id', ex.id)) }
      else { const r = await sb.from('fin_vendors').insert({ name, category: f.category, senders: sender ? [sender] : [] }).select('id').single(); check(r); id = r.data.id }
      if (sender) check(await sb.from('fin_invoices').update({ vendor_id: id }).eq('status', 'review').eq('from_email', sender).is('vendor_id', null))
      else check(await sb.from('fin_invoices').update({ vendor_id: id }).eq('id', inv.id))
      onAdded(id)
    } catch (e) { ask.alert(e.message) }
  }
  async function notVendor() {
    const who = inv.from_email || ''
    if (!who) return discard()
    if (!(await ask.confirm(`${who} is not a vendor? Its mail will not be read again, and its files waiting here are taken off the list.`))) return
    try {
      check(await sb.from('fin_ignored_senders').upsert({ sender: who }))
      check(await sb.from('fin_invoices').update({ status: 'ignored', decided_at: new Date().toISOString() }).eq('status', 'review').eq('from_email', who))
      onDone(true)
    } catch (e) { ask.alert(e.message) }
  }
  return (
    <Modal label="Invoice to review" wide onClose={onClose} title={vname || inv.vendor_guess || inv.from_name}
      sub={`${KIND_NAMES[inv.kind]} · received ${timeCT(inv.received_at)}${inv.vendor_id ? '' : ' · new vendor'}`}>
      <div className="fininvbody">
        <div className="fininvfile">
          {src == null ? <p className="muted small">Loading the file…</p> : !src ? <p className="muted small">The file is not available.</p>
            : /pdf/.test(inv.mime || '') ? <iframe title="Invoice file" src={src} /> : <img alt="Invoice file" src={src} />}
          {more.map((u, i) => <img key={u} alt={`Page ${i + 2}`} src={u} />)}
          {src && <a className="small" href={src} target="_blank" rel="noreferrer">Open the file</a>}
        </div>
        <div className="fininvside">
          {inv.read_error && <p className="notice small">The file could not be read by itself ({inv.read_error}). Fill in the details from the file.</p>}
          {inv.dup_expense_id && <p className="notice small">This invoice # is already in the expenses for this vendor, with a different total. Check the amount: it may be a corrected invoice, or the same one twice.</p>}
          {!inv.dup_expense_id && inv.duplicate_of && <p className="notice small">The same invoice came in another e-mail too. It may be repeated.</p>}
          {!inv.vendor_id && !inv.scanned_by && <p className="notice small">New vendor: <b>{inv.from_name}</b> ({inv.from_email}). Add it so its invoices come in with the vendor set, or mark it as not a vendor so its mail is skipped.</p>}
          {!inv.vendor_id && inv.scanned_by && <p className="notice small">New vendor{inv.vendor_guess ? `: ${inv.vendor_guess}` : ''}. Add it to the vendors list, or just approve it with the name above.</p>}
          <div className="finform">
            <label>Vendor<input list="fininvvendors" value={f.vendor} onChange={set('vendor')} /><datalist id="fininvvendors">{vendors.map((v) => <option key={v.id} value={v.name} />)}</datalist></label>
            <label>Store<select value={f.store_code} onChange={set('store_code')}><option value="">Whole company (shared)</option><option value="__corp">Corporate (management, in no store P&amp;L)</option>{stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>
            <label>Category<CatSelect value={f.category} onChange={set('category')} /></label>
            <label>Date<input type="date" value={f.spent_on} onChange={set('spent_on')} /></label>
            <label>Invoice #<input value={f.invoice_no} onChange={set('invoice_no')} /></label>
            <label>Amount ($)<input type="number" step="0.01" inputMode="decimal" value={f.amount} onChange={set('amount')} /></label>
            <label className="finwide">Note<input value={f.note} onChange={set('note')} /></label>
          </div>
          <p className="muted small">{inv.scanned_by ? 'Scanned by ' : 'From '}{inv.from_name}{inv.from_email ? ` <${inv.from_email}>` : ''} · “{inv.subject}”{inv.due_date ? ` · due ${dlong(inv.due_date)}` : ''}{lines.length ? ` · ${lines.length} products, saved with the expense` : ''}</p>
          <div className="finxbtns fininvbtns">
            {!inv.vendor_id && <button className="small" onClick={addVendor} disabled={busy}>Add vendor</button>}
            {!inv.vendor_id && !inv.scanned_by && <button className="small" onClick={notVendor} disabled={busy}>Not a vendor</button>}
            <button className="small" onClick={discard} disabled={busy}>Discard</button>
            <button className="small" onClick={approve} disabled={busy}>{busy ? 'Saving…' : 'Approve'}</button>
          </div>
        </div>
      </div>
    </Modal>)
}

// Settings: the mailboxes that receive invoices
function InvoiceInboxes() {
  const [rows, setRows] = useState(null)
  const [open, setOpen] = useState(null)
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState(() => { const m = location.hash.match(/inbox=([^&]+)/); return m ? decodeURIComponent(m[1]) : '' })
  const load = async () => setRows(check(await sb.from('fin_inboxes').select('*').order('email')))
  useEffect(() => { load().catch((e) => ask.alert(e.message)); if (note) history.replaceState(null, '', '#fin/settings') }, [])
  async function connect(email) {
    setBusy('connect')
    const { data, error } = await sb.functions.invoke('invoice-inbox', { body: { action: 'connect', email } })
    let msg = data?.error || error?.message
    if (error) { try { msg = (await error.context.json()).error || msg } catch { /* */ } }
    if (data?.url) { location.href = data.url; return }
    setBusy(''); ask.alert(msg || 'Could not start the Google sign-in.')
  }
  async function checkNow(r) {
    setBusy('check')
    const { data, error } = await sb.functions.invoke('invoice-inbox', { body: { action: 'check', inbox_id: r.id } })
    let msg = data?.error || error?.message
    if (error) { try { msg = (await error.context.json()).error || msg } catch { /* */ } }
    setBusy(''); await load(); setOpen(null)
    const res = data?.results?.[0]
    ask.alert(msg ? msg : res?.error ? res.error : res ? `${res.found} new invoice file${res.found === 1 ? '' : 's'} found${res.finished ? '.' : '. There is more mail to read; it continues on its own every 15 minutes.'}` : 'Done.')
  }
  async function upd(r, ch) { try { check(await sb.from('fin_inboxes').update(ch).eq('id', r.id)); await load(); setOpen(null) } catch (e) { ask.alert(e.message) } }
  async function remove(r) {
    if (!(await ask.confirm(`Remove ${r.email}? The portal stops reading it and forgets its Google access. Invoices already found stay.`))) return
    try { check(await sb.from('fin_inboxes').delete().eq('id', r.id)); await load(); setOpen(null) } catch (e) { ask.alert(e.message) }
  }
  const state = (r) => (!r.active ? ['Off', 'warn'] : !r.connected ? ['Connect again', 'bad'] : r.last_error ? ['Error', 'bad'] : ['Connected', 'ok'])
  return (
    <Card title="Invoice Inboxes" sub="The mailboxes where vendors send invoices. Read every 15 minutes (read only)"
      right={<button className="small" onClick={() => connect('')} disabled={!!busy}>{busy === 'connect' ? 'Opening Google…' : '+ Add inbox'}</button>}>
      {note && <p className={/^connected:/.test(note) ? 'ok' : 'error'} style={{ margin: '8px 16px' }}>{/^connected:/.test(note) ? `${note.slice(10)} is connected. Its invoices start coming in within 15 minutes.` : note}</p>}
      {rows && !rows.length && <p className="muted small" style={{ margin: '10px 16px' }}>No inbox yet. Tap “+ Add inbox” and sign in with the mailbox that gets the invoices (for example ap@blazinhotchicken.com).</p>}
      {rows?.length > 0 && <div className="finxlist fininboxes">
        {rows.map((r) => { const [s, t] = state(r); return (
          <div key={r.id} role="button" tabIndex={0} className="finxrow fininboxrow" onClick={() => setOpen(r)} onKeyDown={(ev) => ev.key === 'Enter' && setOpen(r)}>
            <span className="finxven"><b>{r.email}</b></span>
            <span className="finxstore">{r.last_checked ? `Checked ${timeCT(r.last_checked)}${r.last_found ? ` · ${r.last_found} found` : ''}` : 'Not checked yet'}</span>
            <span className="finxamt"><span className={'spill ' + t}>{s}</span></span>
          </div>) })}
      </div>}
      {open && <Modal label={open.email} title={open.email} sub={state(open)[0]} onClose={() => setOpen(null)}>
        {open.last_error && <p className="notice small">{open.last_error}</p>}
        <div className="finxinfo">
          <div><span>Reads mail since</span><b>{dlong(open.since)}</b></div>
          <div><span>Last checked</span><b>{timeCT(open.last_checked)}</b></div>
          <div><span>Added by</span><b>{open.added_by}</b></div>
        </div>
        <div className="finxbtns">
          {open.connected && open.active && <button className="small" onClick={() => checkNow(open)} disabled={!!busy}>{busy === 'check' ? 'Reading…' : 'Check now'}</button>}
          <button className="small" onClick={() => connect(open.email)} disabled={!!busy}>Connect again</button>
          <button className="small" onClick={() => upd(open, { active: !open.active })}>{open.active ? 'Turn off' : 'Turn on'}</button>
          <button className="small" onClick={() => remove(open)}>Remove</button>
        </div>
      </Modal>}
    </Card>)
}

// Settings: vendors (their invoice senders) and the senders that are not vendors
function VendorList() {
  const [rows, setRows] = useState(null)
  const [ign, setIgn] = useState([])
  const [open, setOpen] = useState(null)
  const load = async () => {
    const [a, b] = await Promise.all([sb.from('fin_vendors').select('*').order('name'), sb.from('fin_ignored_senders').select('*').order('sender')])
    setRows(check(a)); setIgn(check(b))
  }
  useEffect(() => { load().catch((e) => ask.alert(e.message)) }, [])
  const list = (s) => s.split(',').map((x) => x.trim()).filter(Boolean)
  async function save() {
    const f = open
    if (!f.name.trim()) return ask.alert('Write the vendor name.')
    const row = { name: f.name.trim(), aliases: list(f.aliasesT), senders: list(f.sendersT).map((x) => x.toLowerCase()), category: f.category || null, active: f.active !== false }
    try { if (f.id) check(await sb.from('fin_vendors').update(row).eq('id', f.id)); else check(await sb.from('fin_vendors').insert(row)); setOpen(null); load() } catch (e) { ask.alert(e.message) }
  }
  async function del(f) {
    if (!(await ask.confirm(`Delete the vendor ${f.name}? Its expenses stay; its new invoices will come in as a new vendor.`))) return
    try { check(await sb.from('fin_vendors').delete().eq('id', f.id)); setOpen(null); load() } catch (e) { ask.alert(e.message) }
  }
  async function readAgain(s) {
    if (!(await ask.confirm(`Read mail from ${s.sender} again?`))) return
    try { check(await sb.from('fin_ignored_senders').delete().eq('sender', s.sender)); load() } catch (e) { ask.alert(e.message) }
  }
  const edit = (v) => setOpen({ ...v, aliasesT: (v.aliases || []).join(', '), sendersT: (v.senders || []).join(', ') })
  return (
    <Card title="Vendors" sub="Invoices from these senders come in with the vendor set"
      right={<button className="small" onClick={() => edit({ name: '', aliases: [], senders: [], category: '', active: true })}>+ Add vendor</button>}>
      <div className="finxlist">
        {(rows || []).map((v) => (
          <div key={v.id} role="button" tabIndex={0} className="finxrow fininboxrow" onClick={() => edit(v)} onKeyDown={(ev) => ev.key === 'Enter' && edit(v)}>
            <span className="finxven"><b>{v.name}</b>{!v.active && <small> · off</small>}</span>
            <span className="finxstore">{v.senders?.length ? v.senders.join(', ') : 'No sender yet'}</span>
            <span className="finxamt muted">{v.category ? catName(v.category) : ''}</span>
          </div>))}
      </div>
      {ign.length > 0 && <>
        <h4 className="fininvh4">Not vendors (their mail is skipped)</h4>
        <div className="finxlist">{ign.map((s) => (
          <div key={s.sender} role="button" tabIndex={0} className="finxrow fininboxrow" onClick={() => readAgain(s)} onKeyDown={(ev) => ev.key === 'Enter' && readAgain(s)}>
            <span className="finxven">{s.sender}</span><span className="finxstore">{drow(dayCT(s.created_at))}</span><span className="finxamt muted small">Tap to read again</span>
          </div>))}</div></>}
      {open && <Modal label="Vendor" title={open.id ? open.name : 'New vendor'} onClose={() => setOpen(null)}>
        <div className="finform">
          <label>Name<input value={open.name} onChange={(e) => setOpen({ ...open, name: e.target.value })} /></label>
          <label>Usual category<select value={open.category || ''} onChange={(e) => setOpen({ ...open, category: e.target.value })}><option value="">—</option>{CATS.filter((c) => !AUTO.includes(c[0])).map((c) => <option key={c[0]} value={c[0]}>{c[1]}</option>)}</select></label>
          <label className="finwide">Senders (e-mail addresses or @domain, separated by commas)<input value={open.sendersT} onChange={(e) => setOpen({ ...open, sendersT: e.target.value })} placeholder="e.g. billing@vendor.com, @vendor.com" /></label>
          <label className="finwide">Other names on its invoices (separated by commas)<input value={open.aliasesT} onChange={(e) => setOpen({ ...open, aliasesT: e.target.value })} /></label>
          <label className="chk finwide"><input type="checkbox" checked={open.active !== false} onChange={(e) => setOpen({ ...open, active: e.target.checked })} /> Active</label>
        </div>
        <div className="finxbtns">{open.id && <button className="small" onClick={() => del(open)}>Delete</button>}<button className="small" onClick={save}>Save</button></div>
      </Modal>}
    </Card>)
}

// Settings: who may scan invoices with the phone camera (the master always can)
function ScanPeople() {
  const [users, setUsers] = useState([])
  const [on, setOn] = useState(null)
  const load = async () => {
    const [a, b] = await Promise.all([sb.from('app_users').select('email,name,active').eq('active', true).order('name'), sb.from('fin_scan_users').select('email')])
    setUsers(check(a)); setOn(check(b).map((x) => x.email))
  }
  useEffect(() => { load().catch((e) => ask.alert(e.message)) }, [])
  async function toggle(email) {
    try {
      if (on.includes(email)) check(await sb.from('fin_scan_users').delete().eq('email', email))
      else check(await sb.from('fin_scan_users').insert({ email }))
      await load()
    } catch (e) { ask.alert(e.message) }
  }
  async function none() {
    if (!on?.length || !(await ask.confirm('Take the scanning away from everyone? (The master account keeps it.)'))) return
    try { check(await sb.from('fin_scan_users').delete().in('email', on)); await load() } catch (e) { ask.alert(e.message) }
  }
  const nameOf = (e) => users.find((u) => u.email === e)?.name || e
  return (
    <Card title="Scan Invoices" sub="Who sees “Scan an invoice” on their home page. Their scans come to Invoices for approval">
      <div className="detailsbody">
        <MultiPick label="people" all="Nobody (only the master account)" value={on || []} onAll={none}
          items={users.filter((u) => !/blazinblends@/.test(u.email)).map((u) => ({ key: u.email, text: `${u.name || u.email} · ${u.email}` }))} toggle={toggle} />
        {on?.length > 0 && <div className="finxlist" style={{ marginTop: 10 }}>{on.map((e) => (
          <div key={e} className="finxrow fininboxrow"><span className="finxven"><b>{nameOf(e)}</b></span><span className="finxstore">{e}</span><span className="finxamt"><span className="spill ok">Can scan</span></span></div>))}</div>}
      </div>
    </Card>)
}
