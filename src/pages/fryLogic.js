// Fry Station logic: what is in the warmer now, and what to drop next.
// A batch: dropped → cooking → the cook taps Cooked → expires (hold + carrying time after that).
// Batches alternate between the two warmer spots, A and B.
const MIN = 60e3

export function replay({ events, orders, now, cook, hold, handling, grace, log, all, alloc }) {
  const GRACE = (grace ?? 2) * MIN
  const lead = (cook + handling) * MIN, life = hold * MIN
  const batches = []
  let sold = 0, expired = 0, wasted = 0, short = 0, dropped = 0, n = 0
  const confirm = new Map(events.filter((e) => e.type === 'ready' && e.t <= now).map((e) => [e.ref, e.t]))
  // (the accuracy test counts every order: `all`; the station counts from its first drop)
  const start = all ? -Infinity : events.filter((e) => e.type === 'drop' || e.type === 'count').reduce((a, e) => Math.min(a, e.t), Infinity)
  for (const o of orders) if (o.t <= now && o.t < start) sold += o.n
  const tl = [
    ...events.filter((e) => e.t <= now && e.type !== 'ready').map((e) => ({ ...e })),
    ...orders.filter((o) => o.t <= now && o.t >= start && o.n > 0).map((o, i) => ({ type: 'order', t: o.t, qty: o.n, o: i })),
  ].sort((a, b) => a.t - b.t || (a.type === 'drop' ? -1 : 1))
  let owedQ = []
  const owedNow = (T) => { owedQ = owedQ.filter((x) => x.n > 0 && T - x.t < 15 * MIN); return owedQ.reduce((a, x) => a + x.n, 0) }
  const expire = (T) => { for (const b of batches) if (b.left > 0 && b.exp <= T) { expired += b.left; b.expiredLeft = b.left; b.left = 0 } }
  // `alloc` (accuracy test only): which batch each order's pieces came from, and when they were ready for it
  const give = (o, t, b, k) => { if (alloc && k > 0) alloc.push({ o, t, id: b.id, n: k, at: Math.max(t, b.ready) }) }
  const take = (T, q, readyOnly, o) => {
    for (const b of batches) {
      if (q <= 0) break
      if (b.left <= 0 || (readyOnly && b.ready > T)) continue
      const k = Math.min(b.left, q); b.left -= k; q -= k
      if (o != null) give(o, T, b, k)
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
      owedNow(e.t); for (const x of owedQ) { const k = Math.min(x.n, b.left); x.n -= k; b.left -= k; give(x.o, x.t, b, k); if (b.left <= 0) break }
    } else if (e.type === 'order') {
      sold += e.qty
      let rest = take(e.t, e.qty, true, e.o)
      // each order: served from the warmer at once, or how long it waits for the batch in the fryer (max 15 min)
      if (log) { const nx = batches.filter((b) => b.left > 0 && b.ready > e.t).reduce((m, b) => Math.min(m, b.ready), Infinity); log.push(rest > 0 ? Math.min(isFinite(nx) ? nx - e.t : 15 * MIN, 15 * MIN) : 0) }
      rest = take(e.t, rest, false, e.o)
      if (rest > 0) { owedQ.push({ t: e.t, n: rest, o: e.o }); short += rest }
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
  const gap = (cfg.gap || Math.max(3, hold / 4)) * MIN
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
  let qty = Math.max(0, Math.ceil(need - 0.25))
  // smaller than the smallest drop: skip it (the need grows and a later drop covers it), unless orders are already waiting
  let skipped = false
  if (qty > 0 && qty < (min || 0)) { if (state.owed >= 0.5 || cfg.skipSmall === false) qty = min; else { qty = 0; skipped = true } }
  let capped = false
  const cap = baskets && max ? (free || baskets) * max : null
  if (cap && qty > cap) { qty = cap; capped = true }
  const split = max && qty > 0 ? Array.from({ length: Math.ceil(qty / max) }, (_, i) => Math.min(max, qty - i * max)) : []
  return { at, ready: at + lead, qty, skipped, why, runOut: f.runOut, expiring: Math.round(f.expiring), baskets: split.length || 1, split, capped, busyUntil, cadence, soldPct, oldest, need }
}

// How today is selling against the forecast: actual / expected over the last `window` minutes,
// moved `up`% / `down`% of the way and kept between `floor`% and `cap`% of the forecast.
export function liveFactor({ orders, now, rate0, openAt, live = {} }) {
  const { window = 60, warmup = 20, up = 60, down = 60, floor = 60, cap = 160, minExpected = 6 } = live
  const from = Math.max(now - window * MIN, openAt)
  if (now - openAt < warmup * MIN || now <= from) return { factor: 1, actual: 0, expected: 0 }
  let actual = 0, expected = 0
  for (const o of orders) if (o.t > from && o.t <= now) actual += o.n
  for (let T = from; T < now; T += MIN) expected += rate0(T)
  if (expected < minExpected) return { factor: 1, actual, expected }
  const ratio = actual / expected
  const f = 1 + ((ratio >= 1 ? up : down) / 100) * (ratio - 1)
  return { factor: Math.min(cap / 100, Math.max(floor / 100, f)), actual, expected, ratio }
}

// forecast pieces between two times
export function demand(rate, from, to) { let s = 0; for (let T = from; T < to; T += MIN) s += rate(T); return s }

// Accuracy test: replay a whole day as if the cook did exactly what the station asked, when it asked.
// Uses only what was known at each minute (the forecast and the orders in so far).
// Today: after `closeAt` (now) the rest of the day is planned with the forecast, adjusted as of now.
// Each batch counts for the time it was cooked for: its life in the warmer, from when it comes out of the fryer.
// `decide(T, state)` (optional) replaces the current engine's drop rule, e.g. with the new engine; it then plans with rate0 as is
export function simulateDay({ orders, cfg, rate0, openAt, closeAt, endAt = closeAt, step = 15, partial = false, decide = null, adjust = null }) {
  const lead = (cfg.cook + cfg.handling) * MIN, life = (cfg.hold + cfg.handling) * MIN
  const events = [], synth = []
  let id = 1, frozen = 1, emptyMin = 0
  const nb = Math.ceil((endAt - openAt) / (step * MIN))
  const bucketOf = (T) => Math.floor((T - openAt) / (step * MIN))
  const buckets = []
  for (let i = 0; i < nb; i++) { const t = openAt + i * step * MIN; buckets.push({ t, sold: 0, fc: 0, adj: 0, made: 0, madeF: 0, warmer: 0, waiting: 0, future: t >= closeAt, part: Math.max(0, Math.min(1, (closeAt - t) / (step * MIN))) }) }
  for (const o of orders) { const i = bucketOf(o.t); if (o.t <= closeAt && i >= 0 && i < nb) buckets[i].sold += o.n }
  const whys = {}, shortAt = [], surges = []
  let lastF = 1
  const real = orders.filter((o) => o.t <= closeAt)
  for (let T = openAt - lead; T < endAt; T += MIN) {
    const fut = T > closeAt
    if (fut) synth.push({ t: T, n: rate0(T) * frozen })
    const seen = fut ? real.concat(synth) : real.filter((o) => o.t <= T)
    // the new engine (decide) can bring its own adjustment: a factor on the next `ahead` minutes
    const ad = decide && adjust && !fut ? adjust(T, seen) : null
    const lf = decide ? { factor: ad ? ad.factor : 1 } : fut ? { factor: frozen } : liveFactor({ orders: seen, now: T, rate0, openAt, live: cfg.live })
    if (!fut) frozen = lf.factor
    if (ad && T >= openAt) { if (ad.factor > 1.001 && lastF <= 1.001) surges.push({ t: T, factor: ad.factor, ratio: ad.ratio }); lastF = ad.factor }
    const rate = ad ? ad.rate : (x) => rate0(x) * lf.factor
    const state = replay({ events, orders: seen, now: T, ...cfg })
    const nd = decide ? (decide(T, state, rate) || { qty: 0 }) : nextDrop({ state, now: T, cfg, rate, openAt, closeAt: endAt })
    if (decide && nd.qty > 0) nd.at = T
    if (!nd.done && nd.qty > 0 && nd.at <= T) {
      const d = id++
      events.push({ id: d, type: 'drop', t: T, qty: nd.qty }, { id: id++, type: 'ready', ref: d, t: T + cfg.cook * MIN })
      whys[d] = nd.why
    }
    const i = bucketOf(T)
    if (i >= 0 && i < nb) {
      buckets[i].fc += rate0(T); buckets[i].adj += rate(T)
      if (!fut) {
        shortAt.push([T, state.short])
        buckets[i].warmer = state.batches.filter((b) => b.left > 0 && b.ready <= T).reduce((a, b) => a + b.left, 0)
        buckets[i].waiting = Math.max(buckets[i].waiting, state.owed)
        if (T >= openAt && state.owed > 0.5) emptyMin++
      }
    }
  }
  // real results: a finished day throws away what is left at closing; today so far keeps what is still in the warmer
  const waits = [], alloc = []
  const end = replay({ events, orders: real, now: partial ? closeAt : endAt + 2 * life, ...cfg, log: waits, all: true, alloc })
  const full = replay({ events, orders: real.concat(synth), now: endAt + 2 * life, ...cfg })
  const batches = full.batches.filter((b) => !b.counted).sort((a, b) => a.drop - b.drop)
  // each batch spread over its life: the chicken available to sell in each period
  for (const b of batches) {
    const per = b.qty / (life / MIN)
    for (let T = b.ready; T < b.ready + life; T += MIN) {
      const i = bucketOf(T); if (i < 0 || i >= nb) continue
      if (T < closeAt) buckets[i].made += per; else buckets[i].madeF += per
    }
  }
  const shortBy = (T) => { let v = 0; for (const [t, x] of shortAt) { if (t > T) break; v = x } return v }
  const endB = new Map(end.batches.map((b) => [b.id, b]))
  const perBatch = batches.map((b) => {
    const from = b.ready, to = b.ready + life
    // of its own pieces: sold = cooked − thrown away (− still in the warmer, today); planned ones are expected to sell whole
    const e = endB.get(b.id), planned = b.drop > closeAt, live = partial && !planned && b.exp > closeAt
    const thrown = planned ? 0 : e?.expiredLeft || 0, left = live ? e?.left || 0 : 0
    return { slot: b.slot, drop: b.drop, from, to, qty: b.qty, sold: planned ? b.qty : b.qty - thrown - left, why: whys[b.id], planned, live,
      thrown, left, short: planned ? 0 : Math.max(0, shortBy(Math.min(to, closeAt)) - shortBy(from)) }
  })
  const drops = events.filter((e) => e.type === 'drop' && e.t <= closeAt).map((e) => ({ t: e.t, qty: e.qty }))
  // batch by batch: the orders each one served and what was left of it
  const until = partial ? closeAt : Infinity
  const timeline = {
    now: partial ? closeAt : null,
    orders: real.filter((o) => o.n > 0).map((o) => ({ t: o.t, n: o.n })),
    takes: alloc,
    batches: end.batches.filter((b) => !b.counted).map((b) => ({ id: b.id, from: b.ready, to: b.exp, qty: b.qty, thrown: b.expiredLeft || 0, left: b.exp > until ? b.left : 0 })),
  }
  return { buckets, end, emptyMin, factor: frozen, drops, perBatch, waits, timeline, surges }
}

