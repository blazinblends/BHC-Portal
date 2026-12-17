import { createClient } from '@supabase/supabase-js'

// Public values (safe to ship in the browser). Can be overridden with Vercel env vars.
const URL = import.meta.env.VITE_SUPABASE_URL || 'https://exomhvocdvamrstfjxtd.supabase.co'
const KEY = import.meta.env.VITE_SUPABASE_KEY || 'sb_publishable_UDgzbOjmssP3Dh96Cls3ow_7flN2hFA'
export const sb = createClient(URL, KEY)

export const TZ = 'America/Chicago'
export const fmt = (d) =>
  d ? new Date(d).toLocaleString('en-US', { timeZone: TZ, month: '2-digit', day: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''
export const fmtDate = (d) =>
  d ? new Date(d).toLocaleDateString('en-US', { timeZone: TZ, month: '2-digit', day: '2-digit', year: 'numeric' }) : ''

export const STATUSES = ['Submitted', 'Prepared', 'Shipped', 'Delivered', 'Received', 'Closed', 'Cancelled']
export const OPEN = ['Submitted', 'Prepared', 'Shipped', 'Delivered', 'Received']

// Throw a readable error from a Supabase response
export function check({ data, error }) {
  if (error) throw new Error(error.message.replace(/^.*?ERROR:\s*/, ''))
  return data
}

export async function loadRef() {
  const [stores, products, pars] = await Promise.all([
    sb.from('stores').select('*').order('sort'),
    sb.from('products').select('*').order('sort'),
    sb.from('store_pars').select('*'),
  ])
  return { stores: check(stores), products: check(products), pars: check(pars) }
}

export async function loadOrders({ store, statuses } = {}) {
  let q = sb.from('orders').select('*, order_lines(*)').order('placed_at', { ascending: true })
  if (store) q = q.eq('store_code', store)
  if (statuses) q = q.in('status', statuses)
  return check(await q)
}

export const total = (o) => (o.order_lines || []).reduce((s, l) => s + (l.final_qty || 0), 0)
