import { CardHelp } from '../Help.jsx'
import { ask } from '../dialog.jsx'
import Icon from '../Icon.jsx'
import React, { useEffect, useState } from 'react'
import { sb, check, fmt } from '../lib.js'
import { UNITS, UNIT_GROUPS, unitLabel, money, packCost, unitCost, loadCosts } from '../cost.js'

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
const UnitSelect = ({ value, onChange }) => (
  <select value={value} onChange={(e) => onChange(e.target.value)}>
    {UNIT_GROUPS.map(([g, us]) => <optgroup key={g} label={g}>{us.map((u) => <option key={u} value={u}>{unitLabel(u)}</option>)}</optgroup>)}
  </select>
)
export const SearchBox = ({ value, onChange, placeholder }) => (
  <label className="searchbox"><Icon name="search" size={18} /><input type="text" enterKeyHint="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
    {value && <button className="link small" onClick={() => onChange('')} aria-label="Clear search"><Icon name="x" size={14} /></button>}</label>
)
const norm = (t) => (t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const Msg = ({ m }) => (m ? <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p> : null)

export default function IngredientCost({ ref_, ro, reloadRef }) {
  const [d, setD] = useState(null)
  const [tab, setTab] = useState('ingredients')
  const [err, setErr] = useState('')
  const load = async () => { try { setD(await loadCosts()) } catch (e) { setErr(e.message) } }
  useEffect(() => { load() }, [])
  if (err) return <p className="error">{err}</p>
  if (!d) return <p className="muted">Loading…</p>
  return (
    <>
      <div className="row">
        <p className="muted" style={{ margin: 0 }}><CardHelp title="Ingredient costs" items={[["How it comes", "The pack as the invoice says it, for example case 4 × 5 lb."], ["Total in one pack", "The total amount in one pack, used to get the cost per pound or per gallon."], ["Weight of 1 cup", "Only when a recipe measures in cups and the ingredient is bought by weight (or the reverse)."], ["Pack price · Tax %", "The invoice price of one pack, and the sales tax added to it."], ["Date", "The invoice date. The new price counts from this day on; orders before it keep the old cost."], ["Portions in this batch", "How many units (bags, buckets) one batch of a recipe makes. The cost per unit is the batch cost divided by this."]]} /> Cost of the ingredients only (no labor, rent or packaging). Prices come from the newest purchase of each ingredient.</p>
        <div className="seg">
          {[['ingredients', 'Ingredients'], ['recipes', 'Recipes']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
        </div>
      </div>
      {tab === 'ingredients' ? <Ingredients d={d} reload={load} ro={ro} /> : <Recipes d={d} ref_={ref_} reload={load} reloadRef={reloadRef} ro={ro} />}
    </>
  )
}

/* ── Ingredients: one card each ─────────────────────────────── */
function Ingredients({ d, reload, ro }) {
  const [adding, setAdding] = useState(false)
  const [q, setQ] = useState('')
  const shown = d.ings.filter((i) => !q || norm([i.name, i.supplier, i.pack_desc].join(' ')).includes(norm(q)))
  const usedAs = (id) => new Set(d.lines.filter((l) => l.ingredient_id === id).map((l) => UNITS[l.unit][0]))
  return (
    <>
      <div className="row listtools">
        <SearchBox value={q} onChange={setQ} placeholder="Search ingredients or suppliers" />
        {!ro && !adding && <button className="primary" onClick={() => setAdding(true)}>+ Add ingredient</button>}
      </div>
      <div className="cards ingcards">
        {adding && <IngredientCard ing={{ name: '', supplier: '', pack_desc: '', pack_qty: '', pack_unit: 'lb' }} prices={[]} editing onDone={() => { setAdding(false); reload() }} ro={ro} usedKinds={new Set()} />}
        {q && !shown.length && <p className="muted">No ingredient matches “{q}”.</p>}
        {shown.map((i) => <IngredientCard key={i.id} ing={i} prices={d.prices.filter((p) => p.ingredient_id === i.id)} latest={d.priceById[i.id]} onDone={reload} ro={ro} usedKinds={usedAs(i.id)} />)}
      </div>
    </>
  )
}

function IngredientCard({ ing, prices, latest, editing: startEditing, onDone, ro, usedKinds }) {
  const [edit, setEdit] = useState(startEditing ? { ...ing } : null)
  const [buy, setBuy] = useState(null)
  const [hist, setHist] = useState(false)
  const [m, setM] = useState(null)
  const per = unitCost(ing, latest)
  const kind = UNITS[ing.pack_unit]?.[0]
  const needsCup = [...usedKinds].some((k) => k !== kind && k !== 'e')

  async function saveIng() {
    try {
      const row = { name: edit.name.trim(), supplier: edit.supplier?.trim() || null, pack_desc: edit.pack_desc?.trim() || null, pack_qty: Number(edit.pack_qty), pack_unit: edit.pack_unit,
        cup_weight_oz: edit.cup_weight_oz ? Number(edit.cup_weight_oz) : null, cup_note: edit.cup_weight_oz ? (edit.cup_note || null) : null }
      if (!row.name) throw new Error('Type the ingredient name.')
      if (!(row.pack_qty > 0)) throw new Error('Type how much comes in one pack.')
      if (ing.id) check(await sb.from('ingredients').update(row).eq('id', ing.id))
      else check(await sb.from('ingredients').insert(row))
      setEdit(null); onDone()
    } catch (e) { setM({ err: e.message }) }
  }
  async function savePrice() {
    try {
      const row = { ingredient_id: ing.id, price: Number(buy.price), tax_pct: Number(buy.tax_pct || 0), bought_on: buy.bought_on || null, invoice: buy.invoice?.trim() || null, note: buy.note?.trim() || null, pack_qty: Number(ing.pack_qty), pack_unit: ing.pack_unit, pack_desc: ing.pack_desc || null }
      if (!(row.price >= 0) || buy.price === '') throw new Error('Type the price on the invoice.')
      check(await sb.from('ingredient_prices').insert(row)); setBuy(null); onDone()
    } catch (e) { setM({ err: e.message }) }
  }
  async function delPrice(p) {
    if (!await ask.confirm(`Delete the price ${money(p.price)} from ${p.bought_on || 'no date'}?`)) return
    try { check(await sb.from('ingredient_prices').delete().eq('id', p.id)); onDone() } catch (e) { setM({ err: e.message }) }
  }

  if (edit) {
    const ek = UNITS[edit.pack_unit][0]
    return (
      <div className="ingcard editing">
        <label>Ingredient<input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. Smoked paprika" /></label>
        <label>Supplier<input value={edit.supplier || ''} onChange={(e) => setEdit({ ...edit, supplier: e.target.value })} placeholder="e.g. PFG" /></label>
        <label>How it comes (in words)<input value={edit.pack_desc || ''} onChange={(e) => setEdit({ ...edit, pack_desc: e.target.value })} placeholder="e.g. case 4 × 5 lb" /></label>
        <label>Total in one pack</label>
        <div className="inline"><input className="num" type="number" min="0" step="any" value={edit.pack_qty} onChange={(e) => setEdit({ ...edit, pack_qty: e.target.value })} /><UnitSelect value={edit.pack_unit} onChange={(u) => setEdit({ ...edit, pack_unit: u })} /></div>
        <p className="muted small">A case of 4 × 5 lb is 20 lb. A case of 6 × 1 gal is 6 gal.</p>
        {(needsCup || edit.cup_weight_oz || ek === 'v') && <>
          <label>Weight of 1 cup (oz)</label>
          <div className="inline"><input className="num" type="number" min="0" step="any" value={edit.cup_weight_oz ?? ''} onChange={(e) => setEdit({ ...edit, cup_weight_oz: e.target.value })} /><span className="muted small">needed when you buy by {ek === 'v' ? 'volume' : 'weight'} but a recipe measures by {ek === 'v' ? 'weight' : 'cups'}</span></div>
        </>}
        <div className="actions"><button onClick={() => (ing.id ? setEdit(null) : onDone())}>Cancel</button><button className="primary" onClick={saveIng}>Save</button></div>
        <Msg m={m} />
      </div>
    )
  }

  return (
    <div className="ingcard">
      <div className="ingtop">
        <div><div className="ingname">{ing.name}</div><div className="muted small">{ing.supplier || 'No supplier'}{ing.pack_desc ? ' · ' + ing.pack_desc : ''}</div></div>
        {!ro && <button className="small" onClick={() => setEdit({ ...ing })} aria-label={'Edit ' + ing.name}><Icon name="edit" /></button>}
      </div>
      <div className="ingcost">{per == null ? <span className="muted">No price yet</span> : <>{money(per, per < 1 ? 3 : 2)}<span className="muted"> / {unitLabel(ing.pack_unit)}</span></>}</div>
      {latest && <div className="small">
        {money(latest.price)} per pack{Number(latest.tax_pct) ? ` + ${Number(latest.tax_pct).toFixed(2)}% tax = ${money(packCost(latest))}` : ''}
        <span className="muted"> · {Number(ing.pack_qty)} {unitLabel(ing.pack_unit)} · {latest.bought_on ? new Date(latest.bought_on + 'T12:00:00').toLocaleDateString('en-US') : 'no date'}{latest.invoice ? ' · inv ' + latest.invoice : ''}</span>
      </div>}
      {ing.cup_weight_oz && <div className="small muted">1 cup = {Number(ing.cup_weight_oz)} oz{ing.cup_note ? ` (${ing.cup_note})` : ''}</div>}
      {needsCup && !ing.cup_weight_oz && <div className="small error">A recipe measures this in cups: add the weight of 1 cup.</div>}
      {buy ? (
        <div className="buyform">
          <div className="inline">
            <label>Pack price $<input className="num" type="number" min="0" step="0.01" value={buy.price} onChange={(e) => setBuy({ ...buy, price: e.target.value })} autoFocus /></label>
            <label>Tax %<input className="num sm" type="number" min="0" step="any" value={buy.tax_pct} onChange={(e) => setBuy({ ...buy, tax_pct: e.target.value })} /></label>
          </div>
          <div className="inline">
            <label>Date<input type="date" value={buy.bought_on} onChange={(e) => setBuy({ ...buy, bought_on: e.target.value })} /></label>
            <label>Invoice #<input value={buy.invoice} onChange={(e) => setBuy({ ...buy, invoice: e.target.value })} /></label>
          </div>
          {buy.price !== '' && Number(ing.pack_qty) > 0 && <p className="small">= {money((Number(buy.price) * (1 + Number(buy.tax_pct || 0) / 100)) / Number(ing.pack_qty), 3)} / {unitLabel(ing.pack_unit)}</p>}
          <div className="actions"><button onClick={() => setBuy(null)}>Cancel</button><button className="primary" onClick={savePrice}>Save price</button></div>
        </div>
      ) : (
        <div className="actions">
          {!ro && <button className="small primary" onClick={() => setBuy({ price: '', tax_pct: latest?.tax_pct ?? 0, bought_on: today(), invoice: '' })}>+ New price</button>}
          {prices.length > 0 && <button className="small" onClick={() => setHist(!hist)}>{hist ? 'Hide' : 'History'} ({prices.length})</button>}
        </div>
      )}
      {hist && <ul className="hist">{prices.map((p) => (
        <li key={p.id}><span>{p.bought_on || 'no date'}</span><span>{money(p.price)}{Number(p.tax_pct) ? ` +${Number(p.tax_pct).toFixed(1)}%` : ''}</span><span className="muted">{p.invoice ? 'inv ' + p.invoice : p.note || ''}</span>
          {!ro && <button className="link small" onClick={() => delPrice(p)} aria-label="Delete price"><Icon name="x" size={14} /></button>}</li>))}</ul>}
      <Msg m={m} />
    </div>
  )
}

/* ── Recipes: batch cost per product ───────────────────────── */
function Recipes({ d, ref_, reload, reloadRef, ro }) {
  const [adding, setAdding] = useState(null)
  const [q, setQ] = useState('')
  const matches = (p) => !q || norm(p.name).includes(norm(q)) || d.lines.some((l) => l.product_id === p.id && norm(d.ingById[l.ingredient_id]?.name).includes(norm(q)))
  const shown = ref_.products.filter((p) => p.active && matches(p))
  const [m, setM] = useState(null)
  async function addItem() {
    try {
      const name = adding.name.trim()
      if (!name) throw new Error('Type the name of the new item.')
      const sort = Math.max(0, ...ref_.products.map((p) => p.sort || 0)) + 1
      const p = check(await sb.from('products').insert({ name, unit: adding.unit, category: adding.category, sort, active: true, westlake_par: 0 }).select().single())
      check(await sb.from('recipes').insert({ product_id: p.id, batch_name: 'Base batch', batch_yield: null }))
      setAdding(null); setM({ ok: `${name} added. Now open its recipe below and add the ingredients. Remember to set its PARs in Store PARs and Products.` })
      await reloadRef(); reload()
    } catch (e) { setM({ err: e.message }) }
  }
  return (
    <>
      {!ro && (adding ? (
        <div className="ingcard editing stack">
          <div className="ingname">New item</div>
          <label>Name<input value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} placeholder="e.g. Garlic Parmesan Seasoning" autoFocus /></label>
          <div className="inline">
            <label>Comes in<select value={adding.unit} onChange={(e) => setAdding({ ...adding, unit: e.target.value, category: e.target.value === 'Bucket' ? 'Sauce' : 'Seasoning' })}><option value="Bag">Bags</option><option value="Bucket">Buckets</option></select></label>
            <label>Type<select value={adding.category} onChange={(e) => setAdding({ ...adding, category: e.target.value })}><option>Seasoning</option><option>Sauce</option></select></label>
          </div>
          <p className="muted small">This adds the item everywhere in the portal (orders, Production List, stock) with PAR 0, and creates its empty recipe.</p>
          <div className="actions"><button onClick={() => setAdding(null)}>Cancel</button><button className="primary" onClick={addItem}>Add item</button></div>
        </div>
      ) : null)}
      <div className="row listtools">
        <SearchBox value={q} onChange={setQ} placeholder="Search items or ingredients" />
        {!ro && !adding && <button className="primary" onClick={() => setAdding({ name: '', unit: 'Bag', category: 'Seasoning' })}>+ New item with recipe</button>}
      </div>
      <Msg m={m} />
      <div className="cards reccards">
        {q && !shown.length && <p className="muted">No recipe matches “{q}”.</p>}
        {shown.map((p) => <RecipeCard key={p.id} p={p} d={d} reload={reload} ro={ro} />)}
      </div>
    </>
  )
}

function RecipeCard({ p, d, reload, ro }) {
  const recipe = d.recipes.find((r) => r.product_id === p.id)
  const lines = d.lines.filter((l) => l.product_id === p.id)
  const c = d.costOf(p.id)
  const [edit, setEdit] = useState(null)
  const [m, setM] = useState(null)
  const [make, setMake] = useState('')
  const unit = p.unit.toLowerCase()
  const base = Number(recipe?.batch_yield) || null
  // the batch's title always says how many portions the recipe makes
  const batchTitle = (y) => (Number(y) > 0 ? `Base batch · ${Number(y)} ${Number(y) === 1 ? unit : unit + 's'}` : 'Base batch')
  const n = Number(make) > 0 ? Number(make) : base
  const k = base && n ? n / base : 1           // scale factor vs the base batch
  const fmtQty = (q) => Number((q * k).toFixed(2)).toString()

  function start() { setEdit({ batch_name: recipe?.batch_name || 'Batch', batch_yield: recipe?.batch_yield ?? '', lines: lines.map((l) => ({ ...l })) }) }
  async function save() {
    try {
      const ls = edit.lines.filter((l) => l.ingredient_id && Number(l.qty) > 0)
      check(await sb.from('recipes').upsert({ product_id: p.id, batch_name: batchTitle(edit.batch_yield), batch_yield: edit.batch_yield === '' ? null : Number(edit.batch_yield), note: recipe?.note ?? null }))
      check(await sb.from('recipe_lines').delete().eq('product_id', p.id))
      if (ls.length) check(await sb.from('recipe_lines').insert(ls.map((l, i) => ({ product_id: p.id, ingredient_id: Number(l.ingredient_id), qty: Number(l.qty), unit: l.unit, sort: i + 1 }))))
      setEdit(null); reload()
    } catch (e) { setM({ err: e.message }) }
  }
  const setLine = (i, k, v) => setEdit({ ...edit, lines: edit.lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)) })

  return (
    <div className="ingcard">
      <div className="ingtop">
        <div><div className="ingname">{p.name}</div><div className="muted small">{recipe ? batchTitle(recipe.batch_yield) : 'No recipe yet'}</div></div>
        {!ro && !edit && <button className="small" onClick={start} aria-label={'Edit recipe ' + p.name}><Icon name="edit" /></button>}
      </div>
      {edit ? <>
        <div className="inline">
          <label>Portions in this batch<input className="num sm" type="number" min="0" step="any" value={edit.batch_yield} onChange={(e) => setEdit({ ...edit, batch_yield: e.target.value })} /></label><span>{unit}s</span>
        </div>
        <p className="muted small">Type the ingredient amounts for this number of {unit}s. The weight per {unit} is the total weight ÷ portions.</p>
        <table className="lines"><tbody>
          {edit.lines.map((l, i) => (
            <tr key={i}>
              <td><select value={l.ingredient_id || ''} onChange={(e) => setLine(i, 'ingredient_id', e.target.value)}><option value="">Ingredient…</option>{d.ings.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></td>
              <td><input className="num sm" type="number" min="0" step="any" value={l.qty} onChange={(e) => setLine(i, 'qty', e.target.value)} /></td>
              <td><UnitSelect value={l.unit} onChange={(u) => setLine(i, 'unit', u)} /></td>
              <td><button className="link small" onClick={() => setEdit({ ...edit, lines: edit.lines.filter((_, j) => j !== i) })} aria-label="Remove ingredient"><Icon name="x" size={14} /></button></td>
            </tr>))}
        </tbody></table>
        <div className="actions"><button className="small" onClick={() => setEdit({ ...edit, lines: [...edit.lines, { ingredient_id: '', qty: '', unit: 'lb' }] })}>+ Ingredient</button></div>
        <div className="actions"><button onClick={() => setEdit(null)}>Cancel</button><button className="primary" onClick={save}>Save recipe</button></div>
      </> : <>
        {base && <div className="inline scaler"><label>Show amounts for<input className="num sm" type="number" min="1" step="1" value={make} placeholder={String(base)} onChange={(e) => setMake(e.target.value)} /></label><span>{unit}s</span>
          {[2, 4, 6, 8, 10, 12, 14].filter(() => p.unit === 'Bag').map((x) => <button key={x} className={'small' + (n === x ? ' on' : '')} onClick={() => setMake(String(x))}>{x}</button>)}</div>}
        <table className="lines"><tbody>
          {c.lines.map((l) => (
            <tr key={l.id}><td>{l.ing?.name}</td><td className="num">{fmtQty(Number(l.qty))} {unitLabel(l.unit)}</td><td className="num">{l.missing ? <span className="error small">{l.missing}</span> : money(l.cost * k)}</td></tr>))}
        </tbody></table>
        <div className="costsum">
          <div><span className="muted small">Total weight{c.weightApprox ? ' (≈)' : ''}</span><b>{c.weightLb ? (c.weightLb * k).toFixed(1) + ' lb' : '—'}</b></div>
          <div><span className="muted small">Weight per {unit}</span><b>{c.weightPerUnit ? c.weightPerUnit.toFixed(1) + ' lb' : '—'}</b></div>
          <div><span className="muted small">Cost{n && n !== base ? ` (${n} ${unit}s)` : ' of batch'}</span><b>{c.missing.length ? '—' : money(c.batch * k)}</b></div>
          {c.weightLb > 0 && !c.missing.length && <div><span className="muted small">Per lb</span><b>{money(c.batch / c.weightLb)}</b></div>}
          <div><span className="muted small">Per {unit}</span><b>{c.perUnit != null ? money(c.perUnit) : '—'}</b></div>
        </div>
        {!base && lines.length > 0 && <p className="small notice">Set the number of portions ({unit}s) in this batch to see the weight and cost per {unit}.</p>}
      </>}
      <Msg m={m} />
    </div>
  )
}
