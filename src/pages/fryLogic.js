// Fry Station logic: what is in the warmer now, and what to drop next.
// A batch: dropped → cooking → the cook taps Cooked → expires (hold + carrying time after that).
// Batches alternate between the two warmer spots, A and B.
const MIN = 60e3
export const GRACE = 2 * MIN   // not confirmed this long after cooking: counted as in the warmer

export function replay({ events, orders, now, cook, hold, handling }) {
  const lead = (cook + handling) * MIN, life = hold * MIN
  const batches = []
  let sold = 0, expired = 0, wasted = 0, short = 0, dropped = 0, n = 0
  const confirm = new Map(events.filter((e) => e.type === 'ready' && e.t <= now).map((e) => [e.ref, e.t]))
  const start = events.filter((e) => e.type === 'drop' || e.type === 'count').reduce((a, e) => Math.min(a, e.t), Infinity)
  for (const o of orders) if (o.t <= now && o.t < start) sold += o.n
  const tl = [
    ...events.filter((e) => e.t <= now && e.type !== 'ready').map((e) => ({ ...e })),
    ...orders.filter((o) => o.t <= now && o.t >= start && o.n > 0).map((o) => ({ type: 'order', t: o.t, qty: o.n })),
  ].sort((a, b) => a.t - b.t || (a.type === 'drop' ? -1 : 1))
  let owedQ = []
  const owedNow = (T) => { owedQ = owedQ.filter((x) => x.n > 0 && T - x.t < 15 * MIN); return owedQ.reduce((a, x) => a + x.n, 0) }
  const expire = (T) => { for (const b of batches) if (b.left > 0 && b.exp <= T) { expired += b.left; b.expiredLeft = b.left; b.left = 0 } }
  const take = (T, q, readyOnly) => {
    for (const b of batches) {
      if (q <= 0) break
      if (b.left <= 0 || (readyOnly && b.ready > T)) continue
      const k = Math.min(b.left, q); b.left -= k; q -= k
    }
    return q
  }
  const readyLeft = (T) => batches.filter((b) => b.left > 0 && b.ready <= T).reduce((a, b) => a + b.left, 0)
  for (const e of tl) {
    expire(e.t)
    if (e.type === 'drop') {
      const cooked = e.t + cook * MIN, conf = confirm.get(e.id)
      // in the warmer: when the cook confirmed it; or, if nobody confirmed, at the end of the grace time
      const ready = conf ?? (now >= cooked + GRACE ? cooked + GRACE : cooked > now ? cooked : now + MIN)
      // the warmer clock starts when the cook taps Cooked; carrying it to the warmer is added to the shelf life
      const b = { id: e.id, slot: n++ % 2 ? 'B' : 'A', qty: e.qty, left: e.qty, drop: e.t, cooked, ready, exp: ready + life + handling * MIN,
        confirmed: conf != null, auto: conf == null && now >= cooked + GRACE, waiting: conf == null && now >= cooked && now < cooked + GRACE, by: e.by }
      // the warmer has two spots (A and B): once both are taken, a new drop replaces the oldest batch
      const live = batches.filter((x) => !x.replacedBy && !x.counted && x.exp > e.t && (x.left > 0 || x.ready > e.t))
      if (live.length >= 2) live[0].replacedBy = e.id
      batches.push(b); dropped += e.qty
      owedNow(e.t); for (const x of owedQ) { const k = Math.min(x.n, b.left); x.n -= k; b.left -= k; if (b.left <= 0) break }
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
      else if (e.qty > have) batches.push({ id: 'c' + e.id, slot: '+', qty: e.qty - have, left: e.qty - have, drop: e.t, cooked: e.t, ready: e.t, exp: e.t + life / 2, confirmed: true, counted: true })
      owedQ = []
    }
  }
  expire(now)
  return { batches, owed: owedNow(now), sold, expired, wasted, short, dropped, started: isFinite(start) }
}

// Walk forward minute by minute with no new drops: when does the warmer run out, and what goes to waste.
export function forward({ batches, owed, now, until, rate, splitAt, watch }) {
  const bs = batches.filter((b) => b.left > 0).map((b) => ({ ...b }))
  const w = watch ? bs.find((b) => b.id === watch.id) : null
  let shortBefore = owed, shortAfter = 0, runOut = owed > 0.5 ? now : null, expiring = 0, hit = null
  for (let T = now + MIN; T <= until; T += MIN) {
    for (const b of bs) if (b.left > 0 && b.exp <= T) { if (T <= splitAt) expiring += b.left; b.left = 0 }
    let q = rate(T - MIN / 2)
    for (const b of bs) { if (q <= 0) break; if (b.left <= 0 || b.ready > T) continue; const k = Math.min(b.left, q); b.left -= k; q -= k }
    if (w && hit == null && w.left <= watch.at) hit = T
    if (q > 1e-6) {
      if (T <= splitAt) { shortBefore += q; if (runOut == null && shortBefore >= 0.5) runOut = T }
      else shortAfter += q
    }
  }
  return { shortBefore, shortAfter, runOut, expiring, hit }
}

// The next drop, whichever comes first:
//  · sold: the oldest batch (not yet replaced) has sold `trigger`% of its pieces
//  · time: the newest batch still has `overlap`% of its life when the new one reaches the warmer
//  · short: the warmer runs out before then
// Size: what the forecast (adjusted to today) says will sell while it is the freshest batch, minus what the warmer still covers.
export function nextDrop({ state, now, cfg, rate, openAt, closeAt }) {
  const { cook, hold, overlap, handling, min, max, trigger, baskets = null } = cfg   // + cfg.before
  const cadence = Math.max(1, hold * (1 - overlap / 100)) * MIN
  const lead = (cook + handling) * MIN
  const real = state.batches.filter((b) => !b.counted)
  const last = real.reduce((a, b) => Math.max(a, b.drop), 0)
  if (now + lead >= closeAt) return { done: true }
  const cands = []
  // time: when the oldest batch has `before` minutes of life left (default: cook + carry time),
  // so its replacement reaches the warmer as it expires; while only one spot is taken, the second follows on the overlap
  const before = (cfg.before || cook + handling) * MIN
  const live = real.filter((b) => !b.replacedBy && b.exp > now && (b.left > 0 || b.ready > now))
  if (!last) cands.push({ at: openAt - lead, why: 'open' })
  else if (live.length >= 2) cands.push({ at: live[0].exp - before, why: 'time' })
  else cands.push({ at: last + cadence, why: 'time' })
  const oldest = live.find((b) => b.ready <= now)
  let soldPct = null
  if (oldest && trigger) {
    soldPct = Math.round(100 * (1 - oldest.left / oldest.qty))
    if (soldPct >= trigger) cands.push({ at: now, why: 'sold' })
    else {
      const f = forward({ batches: state.batches, owed: 0, now, until: now + 60 * MIN, rate, splitAt: now, watch: { id: oldest.id, at: oldest.qty * (1 - trigger / 100) } })
      if (f.hit) cands.push({ at: f.hit, why: 'sold' })
    }
  }
  let { at, why } = cands.reduce((a, c) => (c.at < a.at ? c : a))
  // not two drops back to back: at least a quarter of the hold time apart, unless orders are already waiting
  const gap = Math.max(3, hold / 4) * MIN
  if (last && at < last + gap && state.owed < 0.5) at = last + gap
  if (at + lead >= closeAt) return { done: true, soldPct, oldest }
  if (at < now) { at = now; if (why === 'time') why = 'late' }
  const sim = (a) => forward({ batches: state.batches, owed: state.owed, now, until: a + lead + cadence, rate, splitAt: a + lead })
  let f = sim(at)
  if (f.shortBefore >= 0.5 && at > now) {
    const latest = Math.max(f.runOut ? f.runOut - lead : now, last ? last + gap : now)
    if (latest < at) { at = Math.max(now, latest); why = 'short'; f = sim(at) }
  }
  // the fryer: baskets still cooking are busy until done
  let free = baskets, busyUntil = null
  if (baskets && max) {
    const cooking = state.batches.filter((b) => !b.counted && !b.confirmed && b.cooked > now)
    const used = cooking.reduce((a, b) => a + Math.ceil(b.qty / max), 0)
    free = Math.max(0, baskets - used)
    if (!free) { busyUntil = Math.min(...cooking.map((b) => b.cooked)); if (at < busyUntil) at = busyUntil }
  }
  const need = f.shortBefore + f.shortAfter
  let qty = Math.ceil(need - 0.25)
  if (qty > 0) qty = Math.max(qty, min || 0)
  qty = Math.max(0, qty)
  let capped = false
  const cap = baskets && max ? (free || baskets) * max : null
  if (cap && qty > cap) { qty = cap; capped = true }
  const split = max && qty > 0 ? Array.from({ length: Math.ceil(qty / max) }, (_, i) => Math.min(max, qty - i * max)) : []
  return { at, ready: at + lead, qty, why, runOut: f.runOut, expiring: Math.round(f.expiring), baskets: split.length || 1, split, capped, busyUntil, cadence, soldPct, oldest, need }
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

// forecast pieces between two times
export function demand(rate, from, to) { let s = 0; for (let T = from; T < to; T += MIN) s += rate(T); return s }

// Accuracy test: replay a whole day as if the cook did exactly what the station asked, when it asked.
// Uses only what was known at each minute (the forecast and the orders in so far).
export function simulateDay({ orders, cfg, rate0, openAt, closeAt, step = 15, partial = false }) {
  const lead = (cfg.cook + cfg.handling) * MIN
  const events = []
  let id = 1
  const buckets = []
  const bucketOf = (T) => Math.floor((T - openAt) / (step * MIN))
  const nb = Math.ceil((closeAt - openAt) / (step * MIN))
  for (let i = 0; i < nb; i++) buckets.push({ t: openAt + i * step * MIN, sold: 0, fc: 0, adj: 0, made: 0, warmer: 0, waiting: 0 })
  for (const o of orders) { const i = bucketOf(o.t); if (i >= 0 && i < nb) buckets[i].sold += o.n }
  let emptyMin = 0, factorLog = []
  const whys = {}, factors = {}, shortAt = []
  for (let T = openAt - lead; T < closeAt; T += MIN) {
    const seen = orders.filter((o) => o.t <= T)
    const lf = liveFactor({ orders: seen, now: T, rate0, openAt })
    const rate = (x) => rate0(x) * lf.factor
    const state = replay({ events, orders: seen, now: T, ...cfg })
    const nd = nextDrop({ state, now: T, cfg, rate, openAt, closeAt })
    if (!nd.done && nd.qty > 0 && nd.at <= T) {
      const d = id++
      events.push({ id: d, type: 'drop', t: T, qty: nd.qty }, { id: id++, type: 'ready', ref: d, t: T + cfg.cook * MIN })
      whys[d] = nd.why; factors[d] = lf.factor
      const i = bucketOf(T); if (i >= 0 && i < nb) buckets[i].made += nd.qty; else if (i < 0) buckets[0].made += nd.qty
    }
    shortAt.push([T, state.short])
    const i = bucketOf(T)
    if (i >= 0 && i < nb) {
      buckets[i].fc += rate0(T); buckets[i].adj += rate(T)
      const inW = state.batches.filter((b) => b.left > 0 && b.ready <= T).reduce((a, b) => a + b.left, 0)
      buckets[i].warmer = inW; buckets[i].waiting = Math.max(buckets[i].waiting, state.owed)
      if (T >= openAt && (state.owed > 0.5)) emptyMin++
      if ((T - openAt) % (step * MIN) === 0) factorLog.push(lf.factor)
    }
  }
  // a finished day: what is left at closing is thrown away; today so far: what is still in the warmer is not
  const end = replay({ events, orders, now: partial ? closeAt : closeAt + cfg.hold * MIN * 2, ...cfg })
  // each batch's turn: from when it reaches the warmer until the next one does
  const shortBy = (T) => { let v = 0; for (const [t, x] of shortAt) { if (t > T) break; v = x } return v }
  const real = end.batches.filter((b) => !b.counted).sort((a, b) => a.drop - b.drop)
  const perBatch = real.map((b, i) => {
    const from = b.ready, to = Math.min(real[i + 1]?.ready ?? closeAt, closeAt)
    let sold = 0; for (const o of orders) if (o.t >= from && o.t < to) sold += o.n
    let fc = 0; for (let T = from; T < to; T += MIN) fc += rate0(T)
    return { slot: b.slot, drop: b.drop, from, to, qty: b.qty, sold, fc, adj: fc * (factors[b.id] ?? 1), thrown: b.expiredLeft || 0,
      short: Math.max(0, shortBy(to) - shortBy(from)), why: whys[b.id], open: to >= closeAt && !real[i + 1], live: partial && b.exp > closeAt, left: b.left }
  })
  return { perBatch, buckets, end, emptyMin, factor: factorLog.length ? factorLog[factorLog.length - 1] : 1, drops: events.filter((e) => e.type === 'drop').map((e) => ({ t: e.t, qty: e.qty })) }
}
