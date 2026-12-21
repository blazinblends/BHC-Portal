// Fry Lab: layered forecast for testing on history (not part of the app).
// Usage in a page: new Function(src + '; return FryLab')()(fryLogicSource, data)
function FryLab(logicSrc, D) {
  const MIN = 60e3, Q = 15 * MIN
  // engine: the app's own logic, with two hooks: a live factor function and a safety margin
  let src = logicSrc.replace(/export /g, '')
  src = src.replace('export function replay', 'function replay')
  src = src.replace("function replay({ events, orders, now, cook, hold, handling, grace }) {", "function replay({ events, orders, now, cook, hold, handling, grace, log, all }) {")
  if (!src.includes('log.push')) {
    const a = "      sold += e.qty\n      let rest = take(e.t, e.qty, true)"
    src = src.replace(a, a + "\n      if (log) { const nx = batches.filter((b) => b.left > 0 && b.ready > e.t).reduce((m, b) => Math.min(m, b.ready), Infinity); log.push(rest > 0 ? Math.min(isFinite(nx) ? nx - e.t : 15 * MIN, 15 * MIN) : 0) }")
  }
  src = src.replace("function nextDrop({ state, now, cfg, rate, openAt, closeAt }) {",
    "function nextDrop({ state, now, cfg, rate: rate1, openAt, closeAt }) {\n  const rate = cfg.z ? (T) => { const r = rate1(T); return r + cfg.z * Math.sqrt(r * (cfg.disp || 1) / 15) } : rate1")
  src = src.replace("const lf = fut ? { factor: frozen } : liveFactor({ orders: seen, now: T, rate0, openAt, live: cfg.live })",
    "const lf = fut ? { factor: frozen } : (cfg.liveFn ? cfg.liveFn(seen, T) : liveFactor({ orders: seen, now: T, rate0, openAt, live: cfg.live }))")
  src = src.replace("const lf = fut ? { factor: frozen } : liveFactor({ orders: seen, now: T, rate0, openAt })",
    "const lf = fut ? { factor: frozen } : (cfg.liveFn ? cfg.liveFn(seen, T) : liveFactor({ orders: seen, now: T, rate0, openAt }))")
  src = src.replace(/const end = replay\(\{ events, orders: real, now: partial \? closeAt : endAt \+ 2 \* life, \.\.\.cfg(, log: waits, all: true)? \}\)/,
    "const waits2 = []\n  const end = replay({ events, orders: real, now: partial ? closeAt : endAt + 2 * life, ...cfg, log: waits2, all: true }); end.waits = waits2")
  const L = new Function(src + '\nreturn { replay, nextDrop, liveFactor, simulateDay }')()

  const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) }
  const dayStart = (d) => { const h = Number(new Date(d + 'T12:00:00Z').toLocaleString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hour12: false })); return Date.parse(d + 'T00:00:00Z') + (12 - h) * 3600e3 }
  const dow = (d) => new Date(d + 'T12:00:00Z').getUTCDay()
  const dayKey = (d) => ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][dow(d)]
  const toMin = (s) => { const [h, m] = s.split(':').map(Number); return h * 60 + m }
  // pieces and orders per quarter of the business day (96 quarters from midnight; past midnight wraps to 96+)
  const QD = {}
  for (const d of Object.keys(D.orders)) {
    const d0 = dayStart(d), pc = new Float64Array(120), oc = new Float64Array(120)
    for (const [m, n] of D.orders[d]) { const q = Math.floor((m * MIN - d0) / Q); if (q >= 0 && q < 120) { pc[q] += n; oc[q] += 1 } }
    QD[d] = { pc, oc, total: D.orders[d].reduce((a, o) => a + o[1], 0) }
  }
  const has = (d) => QD[d] && QD[d].total > 20   // closed or broken days left out

  // forecast per quarter for a date, from days before it only
  function forecast(date, P) {
    const W = P.w || [4, 3, 2, 1]
    const weeks = W.map((w, i) => ({ d: addDays(date, -7 * (i + 1)), w })).filter((x) => x.w > 0 && has(x.d))
    const ws = weeks.reduce((a, x) => a + x.w, 0)
    const fq = new Float64Array(120), fo = new Float64Array(120)
    if (!ws) return { fq, fo, ok: false }
    // hourly level from the weighted weeks
    const H = new Float64Array(30), HO = new Float64Array(30)
    for (const x of weeks) for (let q = 0; q < 120; q++) { H[q >> 2] += x.w * QD[x.d].pc[q] / ws; HO[q >> 2] += x.w * QD[x.d].oc[q] / ws }
    // within-hour shape: same weekday over the last `shapeWeeks` weeks, shrunk toward even quarters
    let sh = null
    if (P.shapeWeeks) {
      const cnt = new Float64Array(120)
      for (let i = 1; i <= P.shapeWeeks; i++) { const d = addDays(date, -7 * i); if (has(d)) for (let q = 0; q < 120; q++) cnt[q] += QD[d].pc[q] }
      sh = new Float64Array(120)
      for (let h = 0; h < 30; h++) { const t = cnt[4 * h] + cnt[4 * h + 1] + cnt[4 * h + 2] + cnt[4 * h + 3]; for (let k = 0; k < 4; k++) sh[4 * h + k] = (cnt[4 * h + k] + (P.shapeK ?? 8) * 0.25) / (t + (P.shapeK ?? 8)) }
    }
    // trend: last 7 days against the 4 weeks before, damped and capped
    let trend = 1
    if (P.trend) {
      let a = 0, na = 0, b = 0, nb = 0
      for (let i = 1; i <= 7; i++) { const d = addDays(date, -i); if (has(d)) { a += QD[d].total; na++ } }
      for (let i = 8; i <= 35; i++) { const d = addDays(date, -i); if (has(d)) { b += QD[d].total; nb++ } }
      if (na >= 5 && nb >= 20) trend = Math.min(P.trendCap || 1.25, Math.max(1 / (P.trendCap || 1.25), Math.pow((a / na) / (b / nb), P.trend)))
    }
    for (let q = 0; q < 120; q++) { const h = q >> 2; fq[q] = trend * H[h] * (sh ? sh[q] : 0.25); fo[q] = trend * HO[h] * (sh ? sh[q] : 0.25) }
    return { fq, fo, ok: true, trend }
  }

  // live factor from orders (not pieces): a slow and a fast moving average of actual vs expected
  function liveFnFor(P, rateO, openAt) {
    const aS = Math.exp(-1 / (P.slow || 45)), aF = Math.exp(-1 / (P.fast || 10))
    let last = openAt, sA = 0, sE = 0, fA = 0, fE = 0, i = 0
    return (seen, T) => {
      if (T < openAt + (P.warm || 20) * MIN) { last = T; return { factor: 1 } }
      while (last < T) {
        let a = 0
        while (i < seen.length && seen[i].t <= last + MIN) { if (seen[i].t > last) a++; i++ }
        const e = rateO(last)
        sA = aS * sA + (1 - aS) * a; sE = aS * sE + (1 - aS) * e; fA = aF * fA + (1 - aF) * a; fE = aF * fE + (1 - aF) * e
        last += MIN
      }
      if (sE * (P.slow || 45) < (P.minExp || 4)) return { factor: 1 }
      const rs = sA / sE, rf = fE > 0 ? fA / fE : rs
      let f = 1 + (P.follow ?? 0.7) * (rs - 1) + (P.accel ?? 0.3) * (rf - rs)
      return { factor: Math.min(P.cap || 1.6, Math.max(P.floor || 0.4, f)) }
    }
  }

  function runDay(date, P) {
    const fc = forecast(date, P)
    const hrs = D.storeHours[dayKey(date)]
    let o = toMin(P.open || hrs.open), c = toMin(hrs.close); if (c <= o) c += 1440
    const d0 = dayStart(date), openAt = d0 + o * MIN, closeAt = d0 + c * MIN
    const qOf = (t) => Math.floor((t - d0) / Q)
    const rate0 = (t) => (t < openAt || t >= closeAt) ? 0 : (fc.fq[qOf(t)] || 0) / 15
    const rateO = (t) => (t < openAt || t >= closeAt) ? 0 : (fc.fo[qOf(t)] || 0) / 15
    const orders = D.orders[date].map(([m, n]) => ({ t: m * MIN, n }))
    const cfg = { cook: 7, hold: P.hold || 20, overlap: P.overlap ?? 50, handling: 1, min: P.min ?? 3, max: 20, baskets: 2, trigger: P.trigger ?? 50, before: P.before || null, gap: P.gap || null,
      grace: 2, skipSmall: P.skip ?? true, z: P.z || 0, disp: P.disp || 2.5,
      live: { window: 60, warmup: 20, up: 60, down: 60, floor: 60, cap: 160, minExpected: 6 } }
    if (P.liveOrders) cfg.liveFn = liveFnFor(P, rateO, openAt)
    const r = L.simulateDay({ orders, cfg, rate0, openAt, closeAt, endAt: closeAt })
    const made = r.drops.reduce((a, x) => a + x.qty, 0), thrown = r.end.expired + r.end.wasted
    return { made, thrown, sold: orders.reduce((a, x) => a + x.n, 0), waits: r.end.waits || [] }
  }

  function kpi(dates, P) {
    let made = 0, thrown = 0, sold = 0, w = []
    for (const d of dates) { const r = runDay(d, P); made += r.made; thrown += r.thrown; sold += r.sold; w = w.concat(r.waits) }
    const waited = w.filter((x) => x > 0)
    return { waste: +(100 * thrown / made).toFixed(1), atOnce: +(100 - 100 * waited.length / w.length).toFixed(1),
      over2: +(100 * w.filter((x) => x > 2 * MIN).length / w.length).toFixed(1), avgWait: waited.length ? +(waited.reduce((a, b) => a + b, 0) / waited.length / MIN).toFixed(1) : 0, orders: w.length, made, sold: Math.round(sold) }
  }

  // forecast accuracy per hour (pieces) and per quarter, for checking the layers on their own
  function fcAcc(dates, P) {
    let e1 = 0, e4 = 0, s = 0
    for (const d of dates) { const f = forecast(d, P); if (!f.ok) continue; const a = QD[d].pc
      for (let h = 0; h < 30; h++) { let fh = 0, ah = 0; for (let k = 0; k < 4; k++) { const q = 4 * h + k; fh += f.fq[q]; ah += a[q]; e4 += Math.abs(f.fq[q] - a[q]) } e1 += Math.abs(fh - ah); s += ah } }
    return { hourly: +(100 * (1 - e1 / s)).toFixed(1), quarter: +(100 * (1 - e4 / s)).toFixed(1) }
  }

  // how much sales vary beyond pure chance: variance / mean of pieces per quarter around the forecast
  function dispersion(dates, P) {
    let num = 0, den = 0
    for (const d of dates) { const f = forecast(d, P); if (!f.ok) continue; for (let q = 0; q < 120; q++) if (f.fq[q] > 1) { num += (QD[d].pc[q] - f.fq[q]) ** 2; den += f.fq[q] } }
    return den ? +(num / den).toFixed(2) : 1
  }
  return { runDay, kpi, fcAcc, dispersion, forecast, has, days: Object.keys(D.orders).sort() }
}
