import React, { useEffect, useState } from 'react'
import { sb, check, fmt } from '../lib.js'

export default function Stock({ ref_, ro }) {
  const [stock, setStock] = useState(null)
  const [vals, setVals] = useState({})
  const [msg, setMsg] = useState(null)
  const load = async () => {
    const s = check(await sb.from('westlake_stock').select('*'))
    setStock(s)
    setVals(Object.fromEntries(s.map((x) => [x.product_id, x.on_hand])))
  }
  useEffect(() => { load() }, [])
  if (!stock) return <p className="muted">Loading…</p>
  const products = ref_.products.filter((p) => p.active)

  async function save() {
    setMsg(null)
    try {
      check(await sb.rpc('save_westlake_count', { p_counts: products.map((p) => ({ product_id: p.id, on_hand: Number(vals[p.id]) || 0 })) }))
      setMsg({ ok: 'Count saved ✔' }); load()
    } catch (e) { setMsg({ err: e.message }) }
  }
  return (
    <section>
      <h2>Westlake Stock Count</h2>
      <p className="muted">Count the finished backup stock at Westlake (BHC001) and save. The Production List uses this count.</p>
      <table className="grid">
        <thead><tr><th className="left">Product</th><th>PAR</th><th>On hand</th><th className="left">Last count</th></tr></thead>
        <tbody>
          {products.map((p) => {
            const s = stock.find((x) => x.product_id === p.id)
            return (
              <tr key={p.id}>
                <td className="left strong">{p.name}</td>
                <td>{p.westlake_par}</td>
                <td><input className="num" type="number" min="0" disabled={ro} value={vals[p.id] ?? ''} onChange={(e) => setVals({ ...vals, [p.id]: e.target.value })} /></td>
                <td className="left muted small">{s?.counted_at ? fmt(s.counted_at) : '—'}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {!ro && <div className="actions"><button className="primary" onClick={save}>Save count</button></div>}
      {msg?.ok && <p className="ok">{msg.ok}</p>}
      {msg?.err && <p className="error">{msg.err}</p>}
    </section>
  )
}
