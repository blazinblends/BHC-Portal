// Fry Station logic: what is in the warmer now, and what to drop next.
// Times are in ms. A batch: dropped → ready (cook + handling) → expires (ready + hold).
const MIN = 60e3

// Replay today: drops add batches; orders take pieces from the oldest ready batch, then from the
// batch still cooking (those customers wait for it); waste and counts correct the warmer.
export function replay({ events, orders, now, cook, hold, handling }) {
  const lead = (cook + handling) * MIN, life = hold * MIN
  const batches = []
  let sold = 0, expired = 0, wasted = 0, short = 0, dropped = 0
  // the station counts from the first drop or count of the day; earlier orders were served some other way
  const start = events.filter((e) => e.type === 'drop' || e.type === 'count').reduce((a, e) => Math.min(a, e.t), Infinity)
  for (const o of orders) if (o.t <= now && o.t < start) sold += o.n
  const tl = [
    ...events.filter((e) => e.t <= now).map((e) => ({ ...e })),
    ...orders.filter((o) => o.t <= now && o.t >= start && o.n > 0).map((o) => ({ type: 'order', t: o.t, qty: o.n })),
  ].sort((a, b) => a.t - b.t || (a.type === 'drop' ? -1 : 1))
  // pieces owed to orders that are waiting; after 15 min an order is assumed served (with chicken not logged)
  let owedQ = []
  const owedNow = (T) => { owedQ = owedQ.filter((x) => x.n > 0 && T - x.t < 15 * MIN); return owedQ.reduce((a, x) => a + x.n, 0) }
  const payOwed = (b, T) => { owedNow(T); for (const x of owedQ) { const k = Math.min(x.n, b.left); x.n -= k; b.left -= k; if (b.left <= 0) break } }
  const expire = (T) => { for (const b of batches) if (b.left > 0 && b.exp <= T) { expired += b.left; b.expiredLeft = b.left; b.left = 0 } }
  const take = (T, n, readyOnly) => {
    for (const b of batches) {
      if (n <= 0) break
      if (b.left <= 0 || (readyOnly && b.ready > T)) continue
      const k = Math.min(b.left, n); b.left -= k; n -= k
    }
    return n
  }
  const readyLeft = (T) => batches.filter((b) => b.left > 0 && b.ready <= T).reduce((a, b) => a + b.left, 0)
  for (const e of tl) {
    expire(e.t)
    if (e.type === 'drop') {
      const b = { id: e.id, qty: e.qty, left: e.qty, drop: e.t, ready: e.t + lead, exp: e.t + lead + life, by: e.by }
      batches.push(b); dropped += e.qty
      payOwed(b, e.t)
    } else if (e.type === 'order') {
      sold += e.qty
      let rest = take(e.t, e.qty, true)
      rest = take(e.t, rest, false)
      if (rest > 0) { owedQ.push({ t: e.t, n: rest }); short += rest }
    } else if (e.type === 'waste') {
      const before = readyLeft(e.t); take(e.t, e.qty, true); wasted += before - readyLeft(e.t)
    } else if (e.type === 'count') {
      const have = readyLeft(e.t)
      if (e.qty < have) { take(e.t, have - e.qty, true); wasted += have - e.qty }
      else if (e.qty > have) batches.push({ id: 'c' + e.id, qty: e.qty - have, left: e.qty - have, drop: e.t - lead, ready: e.t, exp: e.t + life / 2, counted: true })
      owedQ = []
    }
  }
  expire(now)
  return { batches, owed: owedNow(now), sold, expired, wasted, short, dropped, started: isFinite(start) }
}

// Walk forward minute by minute with no new drops: when does the warmer run out, and what goes to waste.
export function forward({ batches, owed, now, until, rate, splitAt }) {
  const bs = batches.filter((b) => b.left > 0).map((b) => ({ ...b }))
  let shortBefore = owed, shortAfter = 0, runOut = owed > 0.5 ? now : null, expiring = 0
  for (let T = now + MIN; T <= until; T += MIN) {
    for (const b of bs) if (b.left > 0 && b.exp <= T) { if (T <= splitAt) expiring += b.left; b.left = 0 }
    let n = rate(T - MIN / 2)
    for (const b of bs) { if (n <= 0) break; if (b.left <= 0 || b.ready > T) continue; const k = Math.min(b.left, n); b.left -= k; n -= k }
    if (n > 1e-6) {
      if (T <= splitAt) { shortBefore += n; if (runOut == null && shortBefore >= 0.5) runOut = T }
      else shortAfter += n
    }
  }
  return { shortBefore, shortAfter, runOut, expiring }
}

// The next drop: on schedule (each batch is ready when the previous one still has `overlap`% of its life),
// sized to what the forecast says will sell while it is the freshest batch, minus what the warmer still covers.
// If the warmer will run out before the scheduled batch is ready, drop now.
export function nextDrop({ state, now, cfg, rate, openAt, closeAt }) {
  const { cook, hold, overlap, handling, min, max } = cfg
  const cadence = Math.max(1, hold * (1 - overlap / 100)) * MIN
  const lead = (cook + handling) * MIN
  const last = state.batches.filter((b) => !b.counted).reduce((a, b) => Math.max(a, b.drop), 0)
  let at = last ? last + cadence : openAt - lead
  if (at + lead >= closeAt) return { done: true }
  let why = 'schedule'
  if (at < now) { at = now; why = last ? 'late' : 'open' }
  const sim = (a) => forward({ batches: state.batches, owed: state.owed, now, until: a + lead + cadence, rate, splitAt: a + lead })
  let f = sim(at)
  if (f.shortBefore >= 0.5 && at > now) {
    // runs out before the scheduled batch: how early must it go in?
    const latest = f.runOut ? f.runOut - lead : now
    at = Math.max(now, Math.min(at, latest)); why = 'short'; f = sim(at)
  }
  const need = f.shortBefore + f.shortAfter
  let qty = Math.ceil(need - 0.25)
  if (qty > 0) qty = Math.max(qty, min || 0)
  return { at, ready: at + lead, qty: Math.max(0, qty), why, runOut: f.runOut, expiring: Math.round(f.expiring), baskets: max && qty > max ? Math.ceil(qty / max) : 1, cadence }
}

// How today is selling against the forecast: actual / expected over the last hour, damped and capped.
export function liveFactor({ orders, now, rate0, openAt }) {
  const from = Math.max(now - 60 * MIN, openAt)
  if (now - from < 20 * MIN) return { factor: 1, actual: 0, expected: 0 }
  let actual = 0, expected = 0
  for (const o of orders) if (o.t > from && o.t <= now) actual += o.n
  for (let T = from; T < now; T += MIN) expected += rate0(T)
  if (expected < 6) return { factor: 1, actual, expected }
  const ratio = actual / expected
  return { factor: Math.min(1.6, Math.max(0.6, 1 + 0.6 * (ratio - 1))), actual, expected, ratio }
}
