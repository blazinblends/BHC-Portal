import { CardHelp } from '../Help.jsx'
import Icon from '../Icon.jsx'
import React, { useEffect, useState } from 'react'
import { sb, check, fmt } from '../lib.js'
import IngredientCost from './IngredientCost.jsx'
import { SUPPLY_CATEGORIES } from './SupplyOrders.jsx'

export default function Admin({ ref_, reloadRef, ro }) {
  const [tab, setTab] = useState('pars')
  return (
    <section>
      <div className="row">
        <h2 className="settingstitle"><Icon name="settings" size={24} /> Settings</h2>
        <div className="seg">
          {[['pars', 'Store PARs'], ['products', 'Products'], ['supply', 'Supply Items'], ['cost', 'Ingredient Cost']].map(([k, l]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
          ))}
        </div>
      </div>
      <fieldset disabled={ro} className={'plain' + (ro ? ' ro' : '')}>
      {tab === 'pars' && <Pars ref_={ref_} reloadRef={reloadRef} />}
      {tab === 'products' && <Products ref_={ref_} reloadRef={reloadRef} />}
      {tab === 'supply' && <SupplyItems />}
      </fieldset>
      {tab === 'cost' && <IngredientCost ref_={ref_} ro={ro} reloadRef={reloadRef} />}
    </section>
  )
}

const Msg = ({ m }) => (m ? <p className={m.err ? 'error' : 'ok'}>{m.err || m.ok}</p> : null)

function Pars({ ref_, reloadRef }) {
  const stores = ref_.stores.filter((s) => s.active)
  const products = ref_.products.filter((p) => p.active)
  const key = (s, p) => s + '|' + p
  const [v, setV] = useState(() => Object.fromEntries(ref_.pars.map((x) => [key(x.store_code, x.product_id), x.par])))
  const [m, setM] = useState(null)
  async function save() {
    try {
      const rows = stores.flatMap((s) => products.map((p) => ({ store_code: s.code, product_id: p.id, par: Number(v[key(s.code, p.id)]) || 0 })))
      check(await sb.from('store_pars').upsert(rows))
      await reloadRef(); setM({ ok: 'PARs saved' })
    } catch (e) { setM({ err: e.message }) }
  }
  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>Store PARs<CardHelp title="Store PARs" items={[["PAR", "How much of each product every store should keep. New orders suggest the PAR minus what the store has."]]} /></h3><span className="small">How much of each product every store should keep</span></div></div>
      <div className="scroll">
        <table className="grid pltable matrix">
          <thead><tr><th className="left">Product</th>{stores.map((s) => <th key={s.code} title={s.name}>{s.code}</th>)}</tr></thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id}><td className="left strong">{p.name}</td>
                {stores.map((s) => (
                  <td key={s.code}><input className="num sm" type="number" min="0" value={v[key(s.code, p.id)] ?? ''} onChange={(e) => setV({ ...v, [key(s.code, p.id)]: e.target.value })} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="plcardfoot"><Msg m={m} /><button className="primary" onClick={save}>Save PARs</button></div>
    </div>
  )
}

function Products({ ref_, reloadRef }) {
  const [rows, setRows] = useState(() => ref_.products.map((p) => ({ ...p })))
  const [m, setM] = useState(null)
  const upd = (i, k, val) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: val } : r)))
  async function save() {
    try {
      for (const r of rows) {
        const row = { name: r.name.trim(), unit: r.unit, category: r.category, sort: Number(r.sort) || 0, active: r.active, westlake_par: Number(r.westlake_par) || 0 }
        if (!row.name) continue
        if (r.id) check(await sb.from('products').update(row).eq('id', r.id))
        else check(await sb.from('products').insert(row))
      }
      await reloadRef(); setM({ ok: 'Products saved' })
    } catch (e) { setM({ err: e.message }) }
  }
  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>Products<CardHelp title="Products" items={[["Category · Unit", "How the product is grouped and how the stores order it (bag, bucket)."], ["Production PAR", "How much Production should keep ready on the shelf. The Production List makes what is missing."], ["Active", "Off: the stores can no longer order it. Its history stays."]]} /></h3><span className="small">Spices and sauces the stores order</span></div></div>
      <div className="scroll"><table className="grid pltable">
        <thead><tr><th>#</th><th className="left">Product</th><th>Category</th><th>Unit</th><th>Production PAR</th><th>Active</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id || 'n' + i}>
              <td><input className="num sm" type="number" value={r.sort} onChange={(e) => upd(i, 'sort', e.target.value)} /></td>
              <td className="left"><input value={r.name} onChange={(e) => upd(i, 'name', e.target.value)} /></td>
              <td><select value={r.category} onChange={(e) => upd(i, 'category', e.target.value)}><option>Seasoning</option><option>Sauce</option></select></td>
              <td><select value={r.unit} onChange={(e) => upd(i, 'unit', e.target.value)}><option>Bag</option><option>Bucket</option></select></td>
              <td><input className="num sm" type="number" min="0" value={r.westlake_par} onChange={(e) => upd(i, 'westlake_par', e.target.value)} /></td>
              <td><input type="checkbox" checked={r.active} onChange={(e) => upd(i, 'active', e.target.checked)} /></td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <div className="plcardfoot">
        <Msg m={m} />
        <button onClick={() => setRows([...rows, { name: '', unit: 'Bag', category: 'Seasoning', sort: rows.length + 1, active: true, westlake_par: 0 }])}>+ Add product</button>
        <button className="primary" onClick={save}>Save products</button>
      </div>
    </div>
  )
}


// products the company supplies to the stores (paper goods, merch, uniforms...)
function SupplyItems() {
  const [rows, setRows] = useState(null)
  const [m, setM] = useState(null)
  const load = async () => { try { setRows(check(await sb.from('supply_items').select('*').order('sort').order('id'))) } catch (e) { setM({ err: e.message }) } }
  useEffect(() => { load() }, [])
  if (!rows) return m ? <Msg m={m} /> : <p className="muted">Loading…</p>
  const upd = (i, k, val) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: val } : r)))
  async function save() {
    try {
      for (const r of rows) {
        const row = { name: (r.name || '').trim(), category: r.category, unit: r.unit, pack: (r.pack || '').trim() || null, sort: Number(r.sort) || 0, active: r.active }
        if (!row.name) continue
        if (r.id) check(await sb.from('supply_items').update(row).eq('id', r.id))
        else check(await sb.from('supply_items').insert(row))
      }
      await load(); setM({ ok: 'Supply items saved' })
    } catch (e) { setM({ err: e.message }) }
  }
  return (
    <div className="plcard">
      <div className="plcardhead"><div><h3>Supply Items<CardHelp title="Supply Items" items={[["Pack", "How many units come in one pack from the supplier."], ["Active", "Off: it is hidden when ordering. Its history stays."]]} /></h3><span className="small">Products Blazin’ Hot Chicken buys and distributes to the stores. Turn one off to hide it without losing its history.</span></div></div>
      <div className="scroll"><table className="grid pltable">
        <thead><tr><th>#</th><th className="left">Product</th><th>Category</th><th>Unit</th><th>Pack</th><th>Active</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id || 'n' + i}>
              <td><input className="num sm" type="number" value={r.sort} onChange={(e) => upd(i, 'sort', e.target.value)} /></td>
              <td className="left"><input value={r.name} onChange={(e) => upd(i, 'name', e.target.value)} placeholder="e.g. Container 9x9" /></td>
              <td><select value={r.category} onChange={(e) => upd(i, 'category', e.target.value)}>{[...new Set([...SUPPLY_CATEGORIES, r.category])].map((c) => <option key={c}>{c}</option>)}</select></td>
              <td><select value={r.unit} onChange={(e) => upd(i, 'unit', e.target.value)}>{[...new Set(['CS', 'PK', 'BX', 'EA', 'ROLL', r.unit])].map((u) => <option key={u}>{u}</option>)}</select></td>
              <td><input value={r.pack || ''} onChange={(e) => upd(i, 'pack', e.target.value)} placeholder="e.g. 500/case" /></td>
              <td><input type="checkbox" checked={r.active} onChange={(e) => upd(i, 'active', e.target.checked)} /></td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {!rows.length && <p className="muted" style={{ padding: '0 16px' }}>No supply products yet. Add the first one.</p>}
      <div className="plcardfoot">
        <Msg m={m} />
        <button onClick={() => setRows([...rows, { name: '', category: 'Paper goods', unit: 'CS', pack: '', sort: rows.length + 1, active: true }])}>+ Add product</button>
        <button className="primary" onClick={save}>Save supply items</button>
      </div>
    </div>
  )
}
