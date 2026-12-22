// Accuracy Test: every batch on the clock, from the fryer to its expiry, with the orders it served,
// the orders that had to wait for it and what was thrown away.
import React, { useEffect, useMemo, useRef, useState } from 'react'

const MIN = 60e3, TZ = 'America/Chicago'
const clock = (t) => new Date(t).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' })
const hm = (t) => clock(t).replace(/ [AP]M/, '')
const num = (v) => +v.toFixed(1)
const mins = (ms) => (ms < MIN ? '<1' : String(Math.round(ms / MIN)))

export default function BatchTimeline({ data, labels }) {
  const ref = useRef(null)
  const [view, setView] = useState(0)
  const [sel, setSel] = useState(null)
  useEffect(() => {
    const el = ref.current; if (!el) return
    const fit = () => setView(el.clientWidth)
    fit()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(fit); ro.observe(el); return () => ro.disconnect()
  }, [!data?.batches.length])

  const L = useMemo(() => {
    if (!data?.batches.length) return null
    const { orders, takes, now } = data
    const B = [...data.batches].sort((a, b) => a.from - b.from).map((b) => {
      // the batch goes down step by step, order by order
      let level = b.qty
      const mine = takes.filter((k) => k.id === b.id).sort((x, y) => x.at - y.at || x.t - y.t).map((k) => { const s = { ...k, top: level, late: k.at > k.t }; level -= k.n; return s })
      return { ...b, takes: mine }
    })
    // the part of each order that did not come out of the warmer at once
    const late = takes.filter((k) => k.at > k.t).map((k) => ({ o: k.o, t: k.t, n: k.n, at: k.at, id: k.id }))
    const got = orders.map(() => 0); for (const k of takes) got[k.o] += k.n
    orders.forEach((o, i) => { if (o.n - got[i] > 0.05) late.push({ o: i, t: o.t, n: o.n - got[i], at: null, id: null }) })
    late.sort((a, b) => a.t - b.t)
    const all = [...B.map((b) => b.from), ...late.map((w) => w.t)], stop = [...B.map((b) => b.to), ...late.map((w) => w.t)]
    const t0 = Math.floor((Math.min(...all) - 2 * MIN) / (10 * MIN)) * 10 * MIN, t1 = Math.ceil((Math.max(...stop) + 2 * MIN) / (10 * MIN)) * 10 * MIN
    return { B, late, t0, t1, maxQ: Math.max(...B.map((b) => b.qty)), now }
  }, [data])

  // about two hours at a time on a computer; never so tight that the numbers cannot be read
  const pad = 14, ppm = Math.max(6, (view || 960) / 120)
  const nowX = L?.now ? pad + ((L.now - L.t0) / MIN) * ppm : null
  useEffect(() => { const el = ref.current; if (el && view && nowX) el.scrollLeft = Math.max(0, nowX - el.clientWidth * 0.8) }, [view > 0])

  if (!L) return null
  const x = (t) => pad + ((t - L.t0) / MIN) * ppm
  const W = x(L.t1) + pad, bw = 16, ph = Math.max(12, Math.min(16, 150 / L.maxQ))
  // orders that waited: side by side, or stacked when they came in together
  const rowEnd = []
  const late = L.late.map((w) => { const cx = x(w.t); let r = rowEnd.findIndex((e) => e <= cx - 17); if (r < 0) r = rowEnd.length; rowEnd[r] = cx + 17; return { ...w, cx, r } })
  const rowH = 38, top = 8 + rowEnd.length * rowH + (rowEnd.length ? 10 : 0)
  // batches that are in the warmer together go one under the other, each in the first gap where it fits
  const spot = new Map()
  for (const b of L.B) {
    const h = b.qty * ph + 24, busy = L.B.filter((o) => spot.has(o.id) && o.to + MIN > b.from).map((o) => [spot.get(o.id), spot.get(o.id) + o.qty * ph + 24]).sort((p, q) => p[0] - q[0])
    let y = top; for (const [a, z] of busy) { if (y + h <= a) break; y = Math.max(y, z) }
    spot.set(b.id, y)
  }
  const base = (b) => spot.get(b.id) + b.qty * ph
  const H = Math.max(...L.B.map(base)) + 48
  const byId = new Map(L.B.map((b) => [b.id, b]))
  const ticks = []; for (let t = L.t0; t <= L.t1; t += 10 * MIN) ticks.push(t)
  const pick = (o) => setSel(sel === o ? null : o)

  const info = () => {
    const o = sel == null ? null : data.orders[sel]
    if (!o) return <span className="muted">Tap an order to see which batch it came from.</span>
    const parts = [
      ...data.takes.filter((k) => k.o === sel).map((k) => k.at > k.t ? `${num(k.n)} waited ${mins(k.at - k.t)} min for the ${clock(byId.get(k.id).from)} batch` : `${num(k.n)} at once from the ${clock(byId.get(k.id).from)} batch`),
      ...L.late.filter((w) => w.o === sel && w.at == null).map((w) => `${num(w.n)} with no batch to serve it`)]
    return <>Order at {clock(o.t)}, {num(o.n)} pcs: {parts.join('; ')}.</>
  }

  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>Every batch and its orders</h3><span className="muted small">Each bar runs from the time the batch came out of the fryer to the time it expired, and goes down with each order. Boxes on top: orders that came in without enough chicken ready, with the minutes they waited. The replay uses the oldest chicken first. Scroll sideways for the rest of the day.</span></div></div>
      <div className="accchart">
        <div className="hscroll" ref={ref} tabIndex={0} role="region" aria-label="Every batch and its orders, scrolls sideways">
          <svg className="bt" viewBox={`0 0 ${W} ${H}`} style={{ width: W }} role="img" aria-label="Each batch over its life in the warmer, the orders it served and what was thrown away">
            {ticks.map((t) => <g key={t}><line x1={x(t)} x2={x(t)} y1={0} y2={H - 20} className="gridl" /><text x={x(t)} y={H - 6} textAnchor="middle" className="axl">{hm(t)}</text></g>)}
            {L.B.map((b) => {
              const y0 = base(b), end = L.now ? Math.min(b.to, Math.max(b.from, L.now)) : b.to
              // chicken left between one order and the next
              const steps = []; let from = b.from, lv = b.qty
              for (const k of b.takes) { const at = Math.min(k.at, end); if (at > from) steps.push([from, at, lv]); from = Math.max(from, at); lv -= k.n }
              if (end > from) steps.push([from, end, lv])
              return (
                <g key={b.id}>
                  <rect x={x(b.from)} y={y0 - b.qty * ph} width={x(b.to) - x(b.from)} height={b.qty * ph} className={'life' + (L.now && b.from > L.now ? ' fryer' : '')}>
                    <title>{`${clock(b.from)} to ${clock(b.to)}: cooked ${b.qty}, sold ${num(b.qty - b.thrown - b.left)}${b.thrown > 0.05 ? `, thrown away ${num(b.thrown)}` : ''}${b.left > 0.05 ? `, ${num(b.left)} left now` : ''}`}</title></rect>
                  {steps.map(([a, z, v], i) => v > 0.01 && <rect key={i} x={x(a)} y={y0 - v * ph} width={x(z) - x(a)} height={v * ph} className="chk-left" shapeRendering="crispEdges" pointerEvents="none" />)}
                  {b.left > 0.05 && end < b.to && <g><rect x={x(end)} y={y0 - b.left * ph} width={x(b.to) - x(end)} height={b.left * ph} className="chk-now" pointerEvents="none" />
                    {labels && x(b.to) - x(end) > 18 && <text x={(x(end) + x(b.to)) / 2} y={y0 - (b.left * ph) / 2 + 4} textAnchor="middle" className="num">{num(b.left)}</text>}</g>}
                  {b.thrown > 0.05 && <g><rect x={x(b.to) - 22} y={y0 - b.thrown * ph} width={22} height={b.thrown * ph} className="thrown"><title>{`Thrown away at ${clock(b.to)}: ${num(b.thrown)}`}</title></rect>
                    {labels && <text x={x(b.to) - 11} y={y0 - (b.thrown * ph) / 2 + 4} textAnchor="middle" className="num inv">{num(b.thrown)}</text>}</g>}
                  <text x={x(b.from) + 1} y={y0 + 13}>{hm(b.from)}</text>
                  <text x={(x(b.from) + x(b.to)) / 2} y={y0 + 13} textAnchor="middle" className="num">{b.qty} pcs</text>
                  <text x={x(b.to) - 1} y={y0 + 13} textAnchor="end" className="axl">{hm(b.to)}</text>
                </g>)
            })}
            {nowX && <g><line x1={nowX} x2={nowX} y1={0} y2={H - 20} className="nowl" /><text x={nowX + 4} y={H - 24} className="axl nowt">now</text></g>}
            {late.map((w, i) => { const b = byId.get(w.id); if (!b) return null
              const y = 8 + w.r * rowH + 23, tx = x(w.at), to = base(b) - b.qty * ph
              return <path key={i} className={'wline' + (sel === w.o ? ' on' : '')} d={tx > w.cx + 10 ? `M${w.cx + 10},${y}H${tx}V${to}` : `M${tx},${y + 9}V${to}`} /> })}
            {L.B.map((b) => b.takes.map((k, i) => {
              const X = Math.min(x(k.at), x(b.to) - bw), Y = base(b) - k.top * ph, h = k.n * ph
              return <g key={b.id + '-' + i} className={'ord' + (k.late ? ' late' : '') + (sel === k.o ? ' on' : '')} onClick={() => pick(k.o)}>
                <rect x={X} y={Y} width={bw} height={h}><title>{`Order at ${clock(k.t)}: ${num(k.n)} from this batch${k.late ? `, waited ${mins(k.at - k.t)} min` : ''}`}</title></rect>
                {labels && <text x={X + bw / 2} y={Y + h / 2 + 4} textAnchor="middle" className="num">{num(k.n)}</text>}</g> }))}
            {late.map((w, i) => { const y = 8 + w.r * rowH
              return <g key={i} className={'ord late' + (sel === w.o ? ' on' : '')} onClick={() => pick(w.o)}>
                <text x={w.cx} y={y + 9} textAnchor="middle">{w.at == null ? 'none' : `${mins(w.at - w.t)} min`}</text>
                <rect x={w.cx - 10} y={y + 14} width={20} height={18}><title>{`Order at ${clock(w.t)}: ${num(w.n)} ${w.at == null ? 'with no batch to serve it' : `waited ${mins(w.at - w.t)} min`}`}</title></rect>
                <text x={w.cx} y={y + 27} textAnchor="middle" className="num">{num(w.n)}</text></g> })}
          </svg>
        </div>
        <p className="btinfo" aria-live="polite">{info()}</p>
        <div className="acclegend"><span><i className="k-bleft" />In the warmer</span><span><i className="k-bsold" />Already sold</span><span><i className="k-bord" />Order served at once</span><span><i className="k-blate" />Order that waited</span><span><i className="k-bthrown" />Thrown away</span>{L.now && <span><i className="k-bnow" />Left now</span>}</div>
      </div>
    </div>
  )
}
