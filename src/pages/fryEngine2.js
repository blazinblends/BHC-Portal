// New fry engine (v2): smoothed order-level forecast + inventory-based drops with a safety buffer.
// Chicken only. Times in ms; rates in pieces per minute.
//
// Forecast (Layer 0 + Layer 1): the same weekday of the last N weeks, newest weighing most
// (weight halves every `halflife` weeks). Each order counts in full up to `big` pieces and
// `bigPct`% above that; the trimmed part is added back spread over the day. Weeks far below
// the others (closures, holidays) are left out. The curve is smoothed ±`smooth` minutes.
//
// Decision: at any minute, project the warmer to the moment a batch dropped now would be ready
// (cook + carry), then drop if the usable stock then is below
//   target = what is still owed + expected sales over the next `cover` minutes
//            + buffer × √(variability × expected sales until then)
// `buffer` is the service knob: higher = fewer customers wait, more chicken thrown away.
// At most `slots` batches with chicken in the warmer, at least `gap` minutes between drops,
// smallest drop `min` (skipped unless orders are waiting), at most baskets × pieces per basket.
const MIN = 60e3

export const V2_DEFAULTS = { mode: 'shadow', z: 1.5, cover: 5, gap: 4, slots: 2, weeks: 8, halflife: 3, big: 4, bigPct: 20, smooth: 45, phi: 4.9,
  surge: true, surgeWin: 60, surgeTrig: 2.5, surgeStr: 50, surgeCap: 3, surgeAhead: 40, surgeStay: 30, ctoBelow: 0 }

export const v2Cfg = (cfg) => ({
  mode: cfg.v2_mode || V2_DEFAULTS.mode,
  z: num(cfg.v2_z, V2_DEFAULTS.z), cover: num(cfg.v2_cover, V2_DEFAULTS.cover), gap: num(cfg.v2_gap, V2_DEFAULTS.gap),
  slots: num(cfg.v2_slots, V2_DEFAULTS.slots), weeks: num(cfg.v2_weeks, V2_DEFAULTS.weeks), halflife: num(cfg.v2_halflife, V2_DEFAULTS.halflife),
  big: num(cfg.v2_big, V2_DEFAULTS.big), bigPct: num(cfg.v2_big_pct, V2_DEFAULTS.bigPct), smooth: num(cfg.v2_smooth, V2_DEFAULTS.smooth), phi: num(cfg.v2_phi, V2_DEFAULTS.phi),
  surge: cfg.v2_surge == null ? V2_DEFAULTS.surge : cfg.v2_surge !== false, surgeWin: num(cfg.v2_surge_win, V2_DEFAULTS.surgeWin), surgeTrig: num(cfg.v2_surge_trig, V2_DEFAULTS.surgeTrig),
  surgeStr: num(cfg.v2_surge_str, V2_DEFAULTS.surgeStr), surgeCap: num(cfg.v2_surge_cap, V2_DEFAULTS.surgeCap), surgeAhead: num(cfg.v2_surge_ahead, V2_DEFAULTS.surgeAhead), surgeStay: num(cfg.v2_surge_stay, V2_DEFAULTS.surgeStay),
  ctoBelow: num(cfg.v2_cto_below, V2_DEFAULTS.ctoBelow),
  // demand zones: a buffer for slow, normal and busy hours (each falls back to the single buffer)
  zones: cfg.v2_zones === true,
  zSlow: num(cfg.v2_z_slow, num(cfg.v2_z, V2_DEFAULTS.z)), zNormal: num(cfg.v2_z_normal, num(cfg.v2_z, V2_DEFAULTS.z)), zBusy: num(cfg.v2_z_busy, num(cfg.v2_z, V2_DEFAULTS.z)),
  cook: num(cfg.chicken_cook, 7), handling: num(cfg.handling, 1) + num(cfg.chicken_breading_sec, 0) / 60,   // breading happens before the drop: it adds to the time until the chicken is in the warmer
  hold: num(cfg.chicken_hold, 20), min: num(cfg.chicken_min, 3),
  cap: num(cfg.chicken_max, 20) * num(cfg.chicken_fryers, 1) * num(cfg.chicken_baskets, 2),
  perBasket: num(cfg.chicken_max, 20), baskets: num(cfg.chicken_fryers, 1) * num(cfg.chicken_baskets, 2),
})
function num(v, d) { const x = Number(v); return v === '' || v == null || !isFinite(x) ? d : x }

// Service levels measured at Ryan St (Nov 21–Dec 20 2026 test month, cover 5 min, 2 batches):
// buffer → share of orders waiting over 2 min, share of cooked chicken thrown away.
export const V2_LEVELS = [
  { z: 0, wait: 37, waste: 9 }, { z: 0.25, wait: 27, waste: 12 }, { z: 0.5, wait: 19, waste: 16 }, { z: 0.75, wait: 14, waste: 20 }, { z: 1, wait: 10, waste: 23 },
  { z: 1.25, wait: 7, waste: 27 }, { z: 1.5, wait: 5, waste: 31 }, { z: 1.75, wait: 3, waste: 35 }, { z: 2, wait: 2.4, waste: 39 },
]
export function levelOf(z) {
  const L = V2_LEVELS
  if (z <= L[0].z) return L[0]
  for (let i = 0; i + 1 < L.length; i++) if (z <= L[i + 1].z) { const f = (z - L[i].z) / (L[i + 1].z - L[i].z); return { z, wait: L[i].wait + f * (L[i + 1].wait - L[i].wait), waste: L[i].waste + f * (L[i + 1].waste - L[i].waste) } }
  return L[L.length - 1]
}

// days: [{ weeksAgo, orders: [{ m: minutes since that day's midnight, n: pieces }] }]
// returns pieces per minute for each minute 0…48h after that day's midnight, or null without history
export function forecast2(days, c) {
  const B = 5, NB = (48 * 60) / B
  const totals = days.map((d) => d.orders.reduce((a, o) => a + o.n, 0))
  const sorted = [...totals].filter((x) => x > 0).sort((a, b) => a - b)
  const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0
  const reg = new Float64Array(NB)
  let extra = 0, ws = 0
  days.forEach((d, i) => {
    if (!totals[i] || totals[i] < 0.4 * median) return            // closed or a very unusual day: leave it out
    const w = 2 ** (-(d.weeksAgo - 1) / c.halflife)
    ws += w
    for (const o of d.orders) {
      const b = Math.floor(o.m / B); if (b < 0 || b >= NB) continue
      const kept = Math.min(o.n, c.big) + (c.bigPct / 100) * Math.max(0, o.n - c.big)
      reg[b] += w * kept; extra += w * (o.n - kept)
    }
  })
  if (!ws) return null
  const rs = reg.reduce((a, v) => a + v, 0) || 1
  const base = Array.from(reg, (v) => (v + (extra * v) / rs) / ws)
  const k = Math.round(c.smooth / B), out = new Float64Array(NB)
  for (let i = 0; i < NB; i++) { let s = 0, n = 0; for (let j = -k; j <= k; j++) if (i + j >= 0 && i + j < NB) { s += base[i + j]; n++ } out[i] = s / n }
  return Array.from({ length: NB * B }, (_, m) => out[Math.floor(m / B)] / B)   // per minute
}

// Surge adjustment: when the orders of the last `surgeWin` minutes reach `surgeTrig` times what the forecast expected
// (orders × average pieces per order, so one big order doesn't set it off), the forecast of the next `surgeAhead` minutes
// is raised by `surgeStr`% of the excess (at most `surgeCap` times). It stays on `surgeStay` minutes after the last time
// the signal was above the trigger. Tested at Ryan St, Aug 16 – Dec 23 2026: normal days unchanged; on Dec 24 the share
// waiting over 2 min went from 43% to 33% with no more chicken thrown away (60 min, 2.5×, 50%, 3×, 40 min, 30 min).
export function avgPerOrder(days) {
  let p = 0, n = 0
  for (const d of days || []) for (const o of d.orders) if (o.n > 0) { p += o.n; n++ }
  return n ? p / n : 3
}
// orders: [{ t, n }] sorted or not (only those at or before `now` count); rate: the plain forecast
export function surgeFactor({ orders, now, rate, c, apo, openAt }) {
  if (!c.surge) return { factor: 1 }
  const W = c.surgeWin * MIN
  const ts = orders.filter((o) => o.n > 0 && o.t <= now).map((o) => o.t)
  const ratioAt = (s) => {
    if (openAt != null && s - openAt < W) return null
    let cnt = 0; for (const t of ts) if (t > s - W && t <= s) cnt++
    let exp = 0; for (let T = s - W; T < s; T += MIN) exp += rate(T)
    return exp >= 10 ? (cnt * apo) / exp : null
  }
  for (let s = now; s >= now - c.surgeStay * MIN; s -= MIN) {
    const r = ratioAt(s)
    if (r != null && r >= c.surgeTrig) return { factor: Math.min(c.surgeCap, 1 + (c.surgeStr / 100) * (r - 1)), ratio: r, at: s }
  }
  return { factor: 1 }
}
// the forecast with the surge applied to the next `surgeAhead` minutes from `now`
export const surged = (rate, now, sf, c) => (sf.factor > 1 ? (T) => rate(T) * (T < now + c.surgeAhead * MIN ? sf.factor : 1) : rate)

// rate(T): pieces per minute at time T (ms). batches: [{ qty, left, ready, exp, drop }] (as the station sees them)
// Cook to order: when fewer than `ctoBelow` orders an hour are expected (next 30 min, at `apo` pieces per order),
// nothing is kept waiting in the warmer: a drop is made only for chicken already owed to orders.
// Tested at Ryan St (Aug 16 – Dec 23 2026) at 5 orders/h: about 9 fewer pieces thrown a day; about 4 orders a day
// (opening and late night) wait about 6.5 min; waits over 2 min for the whole day 13.9% -> 15.1%.
export function ctoActive({ now, rate, c, apo }) {
  if (!(c.ctoBelow > 0) || !apo) return false
  let s = 0; for (let T = now; T < now + 30 * MIN; T += MIN) s += rate(T)
  return (s * 2) / apo < c.ctoBelow
}

export function decide2({ now, batches, owed, rate, c, openAt, closeAt, lastDrop, apo = null }) {
  const lead = (c.cook + c.handling) * MIN, R = now + lead
  if (R >= closeAt) return { done: true }
  if (now < openAt - lead) return { wait: true, at: openAt - lead }
  if (ctoActive({ now, rate, c, apo })) {
    const coming = batches.filter((b) => b.ready > now).reduce((a, b) => a + b.left, 0)
    const need = owed - coming
    const cookMs = c.cook * MIN, per = c.perBasket || 20, all = c.baskets || 2
    const outAt = (b) => (b.cooked != null ? b.cooked : b.drop + cookMs)
    const busy = batches.filter((b) => b.drop != null && b.drop <= now && now < outAt(b)).reduce((a, b) => a + Math.ceil(b.qty / per), 0)
    const free = Math.max(0, all - busy)
    const qty = need > 0.5 && free ? Math.min(Math.ceil(need), c.cap, free * per) : 0
    return { qty, why: qty ? 'order' : 'cto', cto: true, ready: R, at: now }
  }
  const mu = (a, b) => { let s = 0; for (let T = a; T < b; T += MIN) s += rate(T); return s }
  const muLead = mu(now, R), muC = mu(R, R + c.cover * MIN)
  // the warmer at R: expected sales until then eat the oldest chicken first; what expires before R is lost
  let need = muLead + owed, stockR = 0, live = 0
  for (const b of [...batches].filter((b) => b.left > 0 || b.ready > now).sort((a, b) => a.exp - b.exp)) {
    const use = Math.min(b.left, need); need -= use
    const rest = b.left - use
    if (b.exp > R) { stockR += rest; if (rest > 0.5) live++ }
  }
  const shortR = need
  const buffer = (c.zf ? c.zf(now) : c.z) * Math.sqrt(c.phi * (muLead + muC))
  const target = shortR + muC + buffer
  const info = { stockR, target, forecast: muC, buffer, shortR, ready: R }
  if (lastDrop && now - lastDrop < c.gap * MIN && owed < 0.5) return { ...info, qty: 0, why: 'gap', at: lastDrop + c.gap * MIN }
  if (live >= c.slots) return { ...info, qty: 0, why: 'full' }
  if (stockR >= target) return { ...info, qty: 0, why: 'covered' }
  // the fryer: each batch fills ceil(qty / pieces per basket) baskets while it cooks; only free baskets can take a new one
  const cookMs = c.cook * MIN, per = c.perBasket || 20, all = c.baskets || 2
  const outAt = (b) => (b.cooked != null ? b.cooked : b.drop + cookMs)   // the station knows when a basket was tapped out
  const cooking = batches.filter((b) => b.drop != null && b.drop <= now && now < outAt(b))
  const busy = cooking.reduce((a, b) => a + Math.ceil(b.qty / per), 0), free = Math.max(0, all - busy)
  if (!free) return { ...info, qty: 0, why: 'fryer', at: Math.min(...cooking.map(outAt)) }
  let qty = Math.ceil(target - stockR)
  if (qty < c.min) qty = shortR > 0.5 || owed > 0.5 ? c.min : 0
  qty = Math.min(qty, c.cap, free * per)
  return { ...info, qty, why: qty ? (owed > 0.5 || shortR > 0.5 ? 'short' : 'below') : 'small', at: now }
}

// when the next drop will be needed if sales follow the forecast (looks ahead up to 90 min)
export function nextDrop2({ now, batches, owed, rate, c, openAt, closeAt, lastDrop, apo = null }) {
  let bs = batches.filter((b) => b.left > 0 || b.ready > now).map((b) => ({ ...b })), ow = owed
  for (let T = now; T < now + 90 * MIN; T += MIN) {
    const d = decide2({ now: T, batches: bs, owed: ow, rate, c, openAt, closeAt, lastDrop, apo })
    if (d.done) return { done: true }
    if (d.qty > 0) return { ...d, at: T }
    // one minute of expected sales
    let q = rate(T)
    for (const b of bs.sort((a, b) => a.exp - b.exp)) { if (q <= 0) break; if (b.left <= 0 || b.ready > T || b.exp <= T) continue; const k = Math.min(b.left, q); b.left -= k; q -= k }
    bs = bs.filter((b) => b.exp > T + MIN)
    ow += Math.max(0, q)
  }
  return { qty: 0, why: 'covered', at: null }
}

// replay a day: orders [{ t, n }], returns drops and the result counted order by order
// (served at once, or the time it waited until chicken was there)
export function simulateDay2({ orders, rate, c, openAt, closeAt, apo = null }) {
  const lead = (c.cook + c.handling) * MIN, hold = c.hold * MIN
  const os = [...orders].sort((a, b) => a.t - b.t)
  let batches = [], owedQ = [], oi = 0, made = 0, waste = 0, lastDrop = 0
  const drops = [], waits = []
  const take = (T, q) => { for (const b of batches) { if (q <= 0) break; if (b.ready > T || b.left <= 0) continue; const k = Math.min(b.left, q); b.left -= k; q -= k } return q }
  const end = Math.max(closeAt, os.length ? os[os.length - 1].t : closeAt) + hold + lead
  for (let T = openAt - lead; T <= end; T += MIN) {
    batches = batches.filter((b) => { if (b.exp <= T) { waste += b.left; b.expiredLeft = b.left; return false } return true })
    while (owedQ.length) { const w = owedQ[0]; w.n = take(T, w.n); if (w.n > 1e-9) break; waits.push(T - w.t); owedQ.shift() }
    while (oi < os.length && os[oi].t <= T) { const o = os[oi++]; const rest = owedQ.length ? o.n : take(T, o.n); if (rest > 1e-9) owedQ.push({ t: o.t, n: rest }); else waits.push(0) }
    if (T >= closeAt) continue
    const owed = owedQ.reduce((a, w) => a + w.n, 0)
    const r = apo ? surged(rate, T, surgeFactor({ orders: os.slice(0, oi), now: T, rate, c, apo, openAt }), c) : rate
    const d = decide2({ now: T, batches, owed, rate: r, c, openAt, closeAt, lastDrop, apo })
    if (d.qty > 0) { const b = { qty: d.qty, left: d.qty, drop: T, ready: T + lead, exp: T + lead + hold }; batches.push(b); drops.push({ t: T, qty: d.qty, why: d.why, b }); made += d.qty; lastDrop = T }
  }
  for (const w of owedQ) waits.push(15 * MIN)
  return { drops, made, waste, waits }
}

// count any engine's drops the same way: ready after cook + carry, thrown away after the hold time
export function scoreDrops({ orders, drops, c }) {
  const lead = (c.cook + c.handling) * MIN, hold = c.hold * MIN
  const ev = [...drops.map((d) => ({ t: d.t + lead, k: 0, q: d.qty })), ...orders.map((o) => ({ t: o.t, k: 1, q: o.n }))].sort((a, b) => a.t - b.t || a.k - b.k)
  let bs = [], owed = [], made = 0, waste = 0
  const waits = []
  const expire = (T) => { bs = bs.filter((b) => { if (b.exp <= T) { waste += b.left; return false } return true }) }
  const take = (q) => { for (const b of bs) { if (q <= 0) break; const k = Math.min(b.left, q); b.left -= k; q -= k } bs = bs.filter((b) => b.left > 1e-9); return q }
  for (const e of ev) {
    expire(e.t)
    if (e.k === 0) {
      made += e.q; bs.push({ left: e.q, exp: e.t + hold }); bs.sort((a, b) => a.exp - b.exp)
      while (owed.length) { owed[0].n = take(owed[0].n); if (owed[0].n > 1e-9) break; waits.push(e.t - owed[0].t); owed.shift() }
    } else { const rest = owed.length ? e.q : take(e.q); if (rest > 1e-9) owed.push({ t: e.t, n: rest }); else waits.push(0) }
  }
  expire(Infinity)
  for (const w of owed) waits.push(15 * MIN)
  return { made, waste, waits }
}

export const summary = (r) => {
  const n = r.waits.length, late = r.waits.filter((w) => w > 2 * MIN).length, waited = r.waits.filter((w) => w > 0)
  return { orders: n, atOnce: n ? 100 - (100 * waited.length) / n : null, over2: n ? (100 * late) / n : null,
    avgWait: waited.length ? waited.reduce((a, b) => a + b, 0) / waited.length / MIN : 0, made: r.made, waste: r.waste, wastePct: r.made ? (100 * r.waste) / r.made : 0 }
}

// Demand zones. Every hour the store was open in the order history (from its first to its last order of the day,
// empty hours included), sorted by orders: the slowest 25% of hours are "slow", the busiest 25% "busy", the rest "normal".
// The cuts come from each store's own history, so a busier store gets higher cuts by itself.
export function zoneCuts(days) {
  const vals = []
  for (const d of days || []) {
    if (!d.orders.length) continue
    const cnt = {}
    let a = Infinity, b = -Infinity
    for (const o of d.orders) { const h = Math.floor(o.m / 60); cnt[h] = (cnt[h] || 0) + 1; a = Math.min(a, h); b = Math.max(b, h) }
    for (let h = a; h <= b; h++) vals.push(cnt[h] || 0)
  }
  if (vals.length < 8) return null
  vals.sort((x, y) => x - y)
  return { slow: vals[Math.floor(0.25 * (vals.length - 1))], busy: vals[Math.floor(0.75 * (vals.length - 1))] }
}
// orders expected in the next hour (forecast pieces ÷ pieces per order) decide the zone; returns the engine settings with
// the zone's buffer (c.zf), or the settings unchanged when zones are off
export function withZones(c, days, rate, apo) {
  if (!c.zones || !apo) return c
  const cuts = zoneCuts(days)
  if (!cuts) return c
  const zoneAt = (T) => { let s = 0; for (let t = T; t < T + 60 * MIN; t += MIN) s += rate(t); const v = s / apo; return v <= cuts.slow ? 'slow' : v >= cuts.busy ? 'busy' : 'normal' }
  return { ...c, cuts, zoneAt, zf: (T) => { const z = zoneAt(T); return z === 'slow' ? c.zSlow : z === 'busy' ? c.zBusy : c.zNormal } }
}
