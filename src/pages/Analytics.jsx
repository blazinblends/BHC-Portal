import Icon from '../Icon.jsx'
import React, { useEffect, useMemo, useState } from 'react'
import { sb, check, TZ } from '../lib.js'
import { loadCosts, money } from '../cost.js'

const CAT = { Seasoning: '#e30b0b', Sauce: '#f9b21e' }  // brand red and yellow: seasonings, sauces
const BAR = '#e30b0b'                                   // single-series bars: brand red
const DAY = 86400000

const isoDay = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ }) // YYYY-MM-DD in Chicago
function weekStart(d) { // Sunday-start week, as YYYY-MM-DD
  const t = new Date(isoDay(d) + 'T12:00:00'); t.setDate(t.getDate() - t.getDay()); return t.toISOString().slice(0, 10)
}
const monthKey = (d) => isoDay(d).slice(0, 7)
const fmtKey = (k, g) => g === 'month'
  ? new Date(k + '-15T12:00:00').toLocaleDateString('en-US', { month: 'short', year: '2-digit' })
  : new Date(k + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

const PRESETS = [['4w', 'Last 4 weeks', 28], ['12w', 'Last 12 weeks', 84], ['6m', 'Last 6 months', 183], ['ytd', 'This year', null], ['all', 'All time', 0]]

export default function Analytics({ ref_ }) {
  const [preset, setPreset] = useState('12w')
  const [from, setFrom] = useState(''); const [to, setTo] = useState('')
  const [store, setStore] = useState('all')
  const [product, setProduct] = useState('all')
  const [cat, setCat] = useState('all')
  const [group, setGroup] = useState('week')
  const [rows, setRows] = useState(null)
  const [err, setErr] = useState('')
  const [tip, setTip] = useState(null)
  const [costs, setCosts] = useState(null)      // null = loading / not allowed
  const [metrics, setMetrics] = useState({ units: true, cost: false })
  const [batches, setBatches] = useState([])
  useEffect(() => { loadCosts().then((d) => setCosts(d.ings.length ? d : false)).catch(() => setCosts(false)) }, [])

  useEffect(() => {
    const today = isoDay(new Date())
    const p = PRESETS.find((x) => x[0] === preset)
    if (!p) return
    if (p[0] === 'ytd') setFrom(today.slice(0, 4) + '-01-01')
    else if (p[2] === 0) setFrom('2026-01-01')
    else setFrom(isoDay(Date.now() - p[2] * DAY))
    setTo(today)
  }, [preset])

  useEffect(() => {
    if (!from || !to) return
    ;(async () => {
      try {
        setRows(null)
        const data = check(await sb.from('orders').select('id, store_code, placed_at, status, order_lines(product_id, final_qty)')
          .neq('status', 'Cancelled').gte('placed_at', from + 'T00:00:00-06:00').lte('placed_at', to + 'T23:59:59-06:00')
          .order('placed_at').limit(5000))
        setRows(data)
        const b = await sb.from('production_batches').select('product_id, qty, at').gte('at', from + 'T00:00:00-06:00').lte('at', to + 'T23:59:59-06:00')
        setBatches(b.error ? [] : b.data)
      } catch (e) { setErr(e.message) }
    })()
  }, [from, to])

  const P = (id) => ref_.products.find((p) => p.id === id)
  const storeName = (c) => ref_.stores.find((s) => s.code === c)?.name || c

  // flatten to lines that pass the filters
  const lines = useMemo(() => {
    if (!rows) return []
    const out = []
    for (const o of rows) {
      if (store !== 'all' && o.store_code !== store) continue
      for (const l of o.order_lines) {
        const p = P(l.product_id)
        if (!p || !l.final_qty) continue
        if (product !== 'all' && String(p.id) !== product) continue
        if (cat !== 'all' && p.category !== cat) continue
        out.push({ order: o.id, store: o.store_code, at: o.placed_at, p, qty: l.final_qty })
      }
    }
    return out
  }, [rows, store, product, cat])

  if (err) return <p className="error">{err}</p>

  const sum = (arr) => arr.reduce((s, x) => s + x.qty, 0)
  const orders = new Set(lines.map((l) => l.order))
  const units = sum(lines)
  const bags = sum(lines.filter((l) => l.p.unit === 'Bag'))
  const buckets = sum(lines.filter((l) => l.p.unit === 'Bucket'))

  // time series (fill empty periods so gaps show as zero)
  const keyOf = (d) => (group === 'month' ? monthKey(d) : weekStart(d))
  const periods = []
  if (from && to) {
    let t = new Date((group === 'month' ? from.slice(0, 7) + '-01' : weekStart(from + 'T12:00:00')) + 'T12:00:00')
    const end = new Date(to + 'T12:00:00')
    while (t <= end && periods.length < 200) {
      periods.push(group === 'month' ? t.toISOString().slice(0, 7) : t.toISOString().slice(0, 10))
      if (group === 'month') t.setMonth(t.getMonth() + 1); else t.setDate(t.getDate() + 7)
    }
  }
  const per = costs ? Object.fromEntries(ref_.products.map((p) => [p.id, costs.costOf(p.id).perUnit])) : {}
  // each order at the prices of its day; per[] (today's prices) only tells which products have a cost
  const dayOf = (t) => (t ? new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }) : null)
  const costSum = (arr) => arr.reduce((s, x) => s + x.qty * ((costs && costs.costOfAt(x.p.id, dayOf(x.at)).perUnit) || 0), 0)
  const showUnits = metrics.units || !costs, showCost = !!costs && metrics.cost
  const byPeriod = periods.map((k) => { const ls = lines.filter((l) => keyOf(l.at) === k); return { k, v: sum(ls), c: costSum(ls) } })
  const byStore = ref_.stores.map((s) => { const ls = lines.filter((l) => l.store === s.code); return { k: s.code, label: `${s.code} · ${s.name}`, v: sum(ls), c: costSum(ls) } })
    .filter((x) => x.v > 0).sort((a, b) => (showUnits ? b.v - a.v : b.c - a.c))
  const byProduct = ref_.products.map((p) => { const ls = lines.filter((l) => l.p.id === p.id); return { k: p.id, label: p.name, cat: p.category, unit: p.unit, v: sum(ls), c: costSum(ls), noCost: per[p.id] == null } })
    .filter((x) => x.v > 0).sort((a, b) => (showUnits ? b.v - a.v : b.c - a.c))
  const COST = '#1f1f1f'
  const M = [showUnits && { get: (x) => x.v, fmt: (v) => v, unit: 'units' }, showCost && { get: (x) => x.c, fmt: (v) => money(v, 0), unit: 'cost', color: COST }].filter(Boolean)
  const tipFor = (x, unitWord) => [showUnits && `${x.v} ${unitWord}`, showCost && (x.noCost ? 'no cost yet' : money(x.c))].filter(Boolean).join(' · ')
  const storesShown = ref_.stores.filter((s) => lines.some((l) => l.store === s.code))
  const prodsShown = ref_.products.filter((p) => lines.some((l) => l.p.id === p.id))
  const cell = (s, p) => sum(lines.filter((l) => l.store === s && l.p.id === p))

  function csv() {
    const head = ['Store', ...prodsShown.map((p) => p.name), 'Total']
    const body = storesShown.map((s) => [`${s.code} ${s.name}`, ...prodsShown.map((p) => cell(s.code, p.id)), sum(lines.filter((l) => l.store === s.code))])
    const txt = [head, ...body].map((r) => r.map((x) => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\n')
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv' }))
    a.download = `BHC analytics ${from} to ${to}.csv`; a.click()
  }

  return (
    <section className="analytics" onMouseLeave={() => setTip(null)}>
      <h2>Analytics</h2>
      <div className="filters">
        <label>Period<select value={preset} onChange={(e) => setPreset(e.target.value)}>
          {PRESETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}<option value="custom">Custom…</option></select></label>
        {preset === 'custom' && <>
          <label>From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </>}
        <label>Store<select value={store} onChange={(e) => setStore(e.target.value)}>
          <option value="all">All stores</option>{ref_.stores.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}</select></label>
        <label>Category<select value={cat} onChange={(e) => { setCat(e.target.value); setProduct('all') }}>
          <option value="all">All</option><option value="Seasoning">Seasonings (bags)</option><option value="Sauce">Sauces (buckets)</option></select></label>
        <label>Item<select value={product} onChange={(e) => setProduct(e.target.value)}>
          <option value="all">All items</option>{ref_.products.filter((p) => cat === 'all' || p.category === cat).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label>Group by<select value={group} onChange={(e) => setGroup(e.target.value)}><option value="week">Week</option><option value="month">Month</option></select></label>
      </div>
      <p className="muted small">Quantities ordered (final quantities after any admin edits). Cancelled orders are excluded.</p>
      {costs && <div className="metricbar" role="group" aria-label="Values to show">
        <span className="muted small">Show:</span>
        {[['units', 'Units ordered'], ['cost', 'Ingredient cost']].map(([k, l]) => (
          <button key={k} className={'chip' + (metrics[k] ? ' on' : '')} aria-pressed={!!metrics[k]}
            onClick={() => setMetrics((m) => { const n = { ...m, [k]: !m[k] }; return n.units || n.cost ? n : m })}>
            {metrics[k] && <Icon name="check" size={14} />} {l}</button>))}
      </div>}

      {!rows ? <p className="muted">Loading…</p> : <>
        <div className="kpis">
          {[['Orders', orders.size], ['Units', units], ['Bags', bags], ['Buckets', buckets], ['Avg units / order', orders.size ? (units / orders.size).toFixed(1) : '–'], ['Stores ordering', new Set(lines.map((l) => l.store)).size]].map(([k, v]) => (
            <div key={k} className="kpi"><div className="muted small">{k}</div><div className="kv">{v}</div></div>))}
        </div>

        {showUnits && <div className="chartcard">
          <h3>Units ordered per {group}</h3>
          <Columns data={byPeriod.map((x) => ({ ...x, label: fmtKey(x.k, group) }))} color={BAR} onTip={setTip}
            tipText={(x) => `${group === 'week' ? 'Week of ' : ''}${fmtKey(x.k, group)}: ${x.v} units`} />
        </div>}
        {showCost && <div className="chartcard">
          <h3>Ingredient cost per {group}</h3>
          <Columns data={byPeriod.map((x) => ({ ...x, v: x.c, label: fmtKey(x.k, group) }))} color={COST} onTip={setTip} fmt={(v) => money(v, 0)}
            tipText={(x) => `${group === 'week' ? 'Week of ' : ''}${fmtKey(x.k, group)}: ${money(x.v)}`} />
        </div>}

        <div className="chartgrid">
          <div className="chartcard">
            <h3>{[showUnits && 'Units', showCost && 'Ingredient cost'].filter(Boolean).join(' & ')} by store</h3>
            {M.length > 1 && <div className="legend"><span><i style={{ background: BAR }} />Units</span><span><i style={{ background: COST }} />Ingredient cost</span></div>}
            <HBars data={byStore} metrics={M.map((m) => ({ ...m, color: m.color || BAR }))} onTip={setTip} tipText={(x) => `${x.label}: ${tipFor(x, 'units')}`} />
          </div>
          <div className="chartcard">
            <h3>{[showUnits && 'Units', showCost && 'Ingredient cost'].filter(Boolean).join(' & ')} by item</h3>
            <div className="legend">{showUnits && <><span><i style={{ background: CAT.Seasoning }} />Seasonings (bags)</span><span><i style={{ background: CAT.Sauce }} />Sauces (buckets)</span></>}{showCost && <span><i style={{ background: COST }} />Ingredient cost</span>}</div>
            <HBars data={byProduct} metrics={M.map((m) => ({ ...m, color: m.color || ((x) => CAT[x.cat]) }))} onTip={setTip} tipText={(x) => `${x.label}: ${tipFor(x, x.unit.toLowerCase() + 's')}`} />
          </div>
        </div>

        <div className="plcard">
          <div className="plcardhead"><div><h3>Store × item table</h3><span className="small">Units each store ordered of each item</span></div><button style={{ marginLeft: "auto" }} onClick={csv}>Download CSV</button></div>
          <div className="scroll">
            <table className="grid pltable matrix storeitem">
              <thead><tr><th className="left">Store</th>{prodsShown.map((p) => <th key={p.id}>{p.name.replace(' Concentrate', '').replace(' Seasoning', '')}</th>)}<th>Total</th></tr></thead>
              <tbody>
                {storesShown.map((s) => (
                  <tr key={s.code}><td className="left strong">{s.code} · {s.name}</td>
                    {prodsShown.map((p) => <td key={p.id}>{cell(s.code, p.id) || ''}</td>)}
                    <td className="strong">{sum(lines.filter((l) => l.store === s.code))}</td></tr>))}
                <tr className="totals"><td className="left">TOTAL</td>{prodsShown.map((p) => <td key={p.id}>{sum(lines.filter((l) => l.p.id === p.id))}</td>)}<td>{units}</td></tr>
              </tbody>
            </table>
          </div>
          {!lines.length && <p className="muted" style={{ padding: '0 16px 12px' }}>No orders match these filters.</p>}
        </div>
        {costs && <CostSection costs={costs} lines={lines} batches={batches} ref_={ref_} storeName={storeName} onTip={setTip} />}
      </>}
      {tip && <div className="tip" style={{ left: tip.x + 14, top: tip.y + 14 }}>{tip.text}</div>}
    </section>
  )
}

function niceMax(v) { if (v <= 0) return 4; const p = 10 ** Math.floor(Math.log10(v)); for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p; return v }

function Columns({ data, color, onTip, tipText, fmt = (v) => v }) {
  const W = 900, H = 240, B = 34, T = 10
  const L = Math.max(40, 12 + 8 * String(fmt(niceMax(Math.max(0, ...data.map((d) => d.v))))).length)
  const max = niceMax(Math.max(0, ...data.map((d) => d.v)))
  const n = Math.max(1, data.length), slot = (W - L - 10) / n, bw = Math.max(4, Math.min(42, slot - 6))
  const y = (v) => T + (H - T - B) * (1 - v / max)
  const ticks = [0, max / 2, max]
  const every = Math.ceil(n / 12)
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="chart" role="img" aria-label="Units per period">
      {ticks.map((t) => <g key={t}><line x1={L} x2={W - 10} y1={y(t)} y2={y(t)} stroke="#e6e2da" /><text x={L - 6} y={y(t) + 4} textAnchor="end" className="ax">{fmt(t)}</text></g>)}
      {data.map((d, i) => {
        const x = L + i * slot + (slot - bw) / 2, h = y(0) - y(d.v)
        return <g key={d.k} onMouseMove={(e) => onTip({ x: e.clientX, y: e.clientY, text: tipText(d) })} onMouseLeave={() => onTip(null)}>
          <rect x={L + i * slot} y={T} width={slot} height={H - T - B} fill="transparent" />
          {d.v > 0 && <path d={`M${x},${y(0)} V${y(d.v) + 4} q0,-4 4,-4 h${bw - 8} q4,0 4,4 V${y(0)} Z`} fill={color} />}
          {d.v > 0 && n <= 16 && <text x={x + bw / 2} y={y(d.v) - 5} textAnchor="middle" className="vl">{fmt(d.v)}</text>}
          {i % every === 0 && <text x={x + bw / 2} y={H - 12} textAnchor="middle" className="ax">{d.label}</text>}
        </g>
      })}
    </svg>
  )
}

function HBars({ data, color, onTip, tipText, fmt = (v) => v, metrics }) {
  if (!data.length) return <p className="muted small">No data.</p>
  const ms = metrics || [{ get: (x) => x.v, fmt, color }]
  const maxes = ms.map((m) => Math.max(0, ...data.map(m.get)) || 1)
  return (
    <div className={'hbars' + (ms.length > 1 ? ' multi' : '')}>
      {data.map((d) => (
        <div key={d.k} className="hb" onMouseMove={(e) => onTip({ x: e.clientX, y: e.clientY, text: tipText(d) })} onMouseLeave={() => onTip(null)}>
          <div className="hl">{d.label}</div>
          <div className="hts">{ms.map((m, i) => <div key={i} className="ht"><div className="hf" style={{ width: `${(m.get(d) / maxes[i]) * 100}%`, background: typeof m.color === 'function' ? m.color(d) : m.color }} /></div>)}</div>
          <div className="hvs">{ms.map((m, i) => <div key={i} className="hv">{d.noCost && m.unit === 'cost' ? '—' : m.fmt(m.get(d))}</div>)}</div>
        </div>
      ))}
    </div>
  )
}

function CostSection({ costs, lines, batches, ref_, storeName, onTip }) {
  const per = Object.fromEntries(ref_.products.map((p) => [p.id, costs.costOf(p.id).perUnit]))
  const priced = lines.filter((l) => per[l.p.id] != null)
  const unpricedUnits = lines.filter((l) => per[l.p.id] == null).reduce((s, l) => s + l.qty, 0)
  const dayOf = (t) => (t ? new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }) : null)
  const at = (l) => costs.costOfAt(l.p.id, dayOf(l.at)).perUnit ?? per[l.p.id]   // each order at the prices of its day
  const shipped = priced.reduce((s, l) => s + l.qty * at(l), 0)
  const made = batches.filter((b) => per[b.product_id] != null).reduce((s, b) => s + b.qty * per[b.product_id], 0)
  const madeUnits = batches.reduce((s, b) => s + b.qty, 0)
  const byStore = ref_.stores.map((s) => ({ k: s.code, label: `${s.code} · ${s.name}`, v: priced.filter((l) => l.store === s.code).reduce((t, l) => t + l.qty * at(l), 0) }))
    .filter((x) => x.v > 0).sort((a, b) => b.v - a.v)
  const prods = ref_.products.filter((p) => p.active).map((p) => {
    const q = lines.filter((l) => l.p.id === p.id).reduce((s, l) => s + l.qty, 0)
    return { p, per: per[p.id], q, total: per[p.id] != null ? lines.filter((l) => l.p.id === p.id).reduce((s, l) => s + l.qty * at(l), 0) : null }
  })
  const missing = ref_.products.filter((p) => p.active && per[p.id] == null)
  return (
    <div className="costblock">
      <h3 className="sectiontitle">Ingredient cost</h3>
      <p className="muted small">Ingredients only, at today's prices (newest purchase of each ingredient). Set prices and recipes in Admin → Ingredient Cost.</p>
      <div className="kpis">
        <div className="kpi"><div className="muted small">Ingredient cost of orders</div><div className="kv">{money(shipped, 0)}</div></div>
        <div className="kpi"><div className="muted small">Avg cost / order</div><div className="kv">{money(new Set(priced.map((l) => l.order)).size ? shipped / new Set(priced.map((l) => l.order)).size : null, 0)}</div></div>
        <div className="kpi"><div className="muted small">Produced ({madeUnits} units)</div><div className="kv">{money(made, 0)}</div></div>
      </div>
      {missing.length > 0 && <p className="notice small">No cost per unit yet for: {missing.map((p) => p.name).join(', ')}{unpricedUnits ? ` (${unpricedUnits} units in this period are left out of the totals)` : ''}. Set how many {missing.some((p) => p.unit === 'Bag') ? 'bags' : 'units'} one batch gives in Admin → Ingredient Cost → Recipes.</p>}
      <div className="chartgrid">
        <div className="chartcard">
          <h3>Ingredient cost by store</h3>
          <HBars data={byStore} color={() => BAR} onTip={onTip} tipText={(x) => `${x.label}: ${money(x.v)}`} fmt={(v) => money(v, 0)} />
        </div>
        <div className="chartcard">
          <h3>Cost per unit</h3>
          <div className="scroll"><table className="grid pltable">
            <thead><tr><th className="left">Item</th><th>Cost / unit</th><th>Units</th><th>Total</th></tr></thead>
            <tbody>
              {prods.map((x) => <tr key={x.p.id}><td className="left">{x.p.name} <span className="muted small">({x.p.unit.toLowerCase()})</span></td>
                <td>{x.per != null ? money(x.per) : <span className="muted">—</span>}</td><td>{x.q || ''}</td><td className="strong">{x.total != null && x.q ? money(x.total, 0) : ''}</td></tr>)}
              <tr className="totals"><td className="left">TOTAL</td><td></td><td>{lines.reduce((s, l) => s + l.qty, 0)}</td><td>{money(shipped, 0)}</td></tr>
            </tbody>
          </table></div>
        </div>
      </div>
    </div>
  )
}
