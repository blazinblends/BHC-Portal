// Ingredient Cost math: units, cost per unit, recipe (batch) cost.
import { sb, check } from './lib.js'

// kind: w = weight (base oz), v = volume (base fl oz), e = count
export const UNITS = {
  lb: ['w', 16, 'lb'], oz: ['w', 1, 'oz'], kg: ['w', 35.274, 'kg'], g: ['w', 0.035274, 'g'],
  gal: ['v', 128, 'gal'], qt: ['v', 32, 'qt'], cup: ['v', 8, 'cup'], fl_oz: ['v', 1, 'fl oz'], l: ['v', 33.814, 'L'], ml: ['v', 0.033814, 'mL'],
  each: ['e', 1, 'each'],
}
export const UNIT_GROUPS = [['Weight', ['lb', 'oz', 'kg', 'g']], ['Volume', ['gal', 'qt', 'cup', 'fl_oz', 'l', 'ml']], ['Count', ['each']]]
export const unitLabel = (u) => UNITS[u]?.[2] || u
export const money = (n, d = 2) => (n == null || !isFinite(n) ? '—' : '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }))

// newest price per ingredient: bought_on desc (blank last), then entered desc
export function latestPrices(prices) {
  const by = {}
  for (const p of prices) {
    const cur = by[p.ingredient_id]
    const key = (x) => [x.bought_on || '0000-00-00', x.created_at]
    if (!cur || key(p) > key(cur)) by[p.ingredient_id] = p
  }
  return by
}

// the price in effect on a day: the newest bought on or before it (a price with no date counts from the start);
// before the first dated price, the oldest one. Old orders keep the prices of their time.
export function priceAt(prices, ingredientId, day) {
  const mine = prices.filter((p) => p.ingredient_id === ingredientId)
  if (!mine.length) return null
  const key = (x) => [x.bought_on || '0000-00-00', x.created_at]
  const sorted = [...mine].sort((a, b) => (key(a) < key(b) ? 1 : -1))
  return sorted.find((p) => (p.bought_on || '0000-00-00') <= day) || sorted[sorted.length - 1]
}
// a price row carries the pack it was bought in; older rows fall back to the ingredient's pack
const packOf = (ing, price) => ({ qty: Number(price?.pack_qty ?? ing.pack_qty), unit: price?.pack_unit || ing.pack_unit })

// cost of 1 pack with tax
export const packCost = (price) => (price ? Number(price.price) * (1 + Number(price.tax_pct || 0) / 100) : null)

// cost of `qty unit` of an ingredient → { cost } or { missing: reason }
export function amountCost(ing, price, qty, unit) {
  if (!price) return { missing: 'no price' }
  const pack = packOf(ing, price)
  const [pk, pf] = UNITS[pack.unit], [uk, uf] = UNITS[unit]
  const packBase = pack.qty * pf                      // pack size in its base (oz / fl oz / each)
  let base = Number(qty) * uf                         // amount in its own base
  if (uk !== pk) {                                    // volume ↔ weight through the weight of 1 cup
    if (!ing.cup_weight_oz || uk === 'e' || pk === 'e') return { missing: 'needs weight of 1 cup' }
    base = uk === 'v' ? (base / 8) * Number(ing.cup_weight_oz) : (base / Number(ing.cup_weight_oz)) * 8
  }
  return { cost: (packCost(price) / packBase) * base }
}

// cost per 1 of the ingredient's own unit (e.g. per lb)
export const unitCost = (ing, price) => (price ? packCost(price) / packOf(ing, price).qty : null)

// weight of one recipe line in lb (volume goes through the weight of 1 cup)
function lineWeightLb(l, ing, out) {
  const [k, f] = UNITS[l.unit]
  if (k === 'w') return (Number(l.qty) * f) / 16
  if (k === 'v' && ing?.cup_weight_oz) { out.weightApprox = true; return ((Number(l.qty) * f) / 8) * Number(ing.cup_weight_oz) / 16 }
  if (k !== 'e') out.weightApprox = true
  return 0
}

// batch cost of a product's recipe
export function recipeCost(recipe, lines, ingById, priceById) {
  const out = { lines: [], batch: 0, missing: [], perUnit: null, weightLb: 0, weightApprox: false, weightPerUnit: null }
  for (const l of lines) {
    const ing = ingById[l.ingredient_id]
    const r = ing ? amountCost(ing, priceById[l.ingredient_id], l.qty, l.unit) : { missing: 'unknown ingredient' }
    if (r.missing) out.missing.push(`${ing?.name || '?'}: ${r.missing}`); else out.batch += r.cost
    out.weightLb += lineWeightLb(l, ing, out)
    out.lines.push({ ...l, ing, ...r })
  }
  if (recipe?.batch_yield && !out.missing.length) out.perUnit = out.batch / Number(recipe.batch_yield)
  if (recipe?.batch_yield && out.weightLb) out.weightPerUnit = out.weightLb / Number(recipe.batch_yield)
  return out
}

// load everything (empty arrays when the user can't see costs)
export async function loadCosts() {
  const [ings, prices, recipes, lines] = await Promise.all([
    sb.from('ingredients').select('*').order('sort').order('name'),
    sb.from('ingredient_prices').select('*').order('bought_on', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }),
    sb.from('recipes').select('*'),
    sb.from('recipe_lines').select('*').order('sort'),
  ])
  const d = { ings: check(ings), prices: check(prices), recipes: check(recipes), lines: check(lines) }
  d.ingById = Object.fromEntries(d.ings.map((i) => [i.id, i]))
  d.priceById = latestPrices(d.prices)
  d.costOf = (productId) => recipeCost(d.recipes.find((r) => r.product_id === productId), d.lines.filter((l) => l.product_id === productId), d.ingById, d.priceById)
  // recipe cost with the prices in effect on a day (YYYY-MM-DD), for orders and batches already made
  const atCache = {}
  d.costOfAt = (productId, day) => {
    if (!day) return d.costOf(productId)
    const k = productId + '|' + day
    if (atCache[k]) return atCache[k]
    const ls = d.lines.filter((l) => l.product_id === productId)
    const pr = Object.fromEntries(ls.map((l) => [l.ingredient_id, priceAt(d.prices, l.ingredient_id, day)]))
    return (atCache[k] = recipeCost(d.recipes.find((r) => r.product_id === productId), ls, d.ingById, pr))
  }
  return d
}
