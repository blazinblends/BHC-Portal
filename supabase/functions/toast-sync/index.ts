// toast-sync: reads Toast (read-only) for the master account.
//   { action: "restaurants" }              → Toast locations this API access can read
//   { action: "sync", date: "YYYY-MM-DD" }  → sales, labor and ticket time per linked store, saved in toast_daily
//   { action: "hours" }                     → opening hours from each store's Toast schedule
//   { action: "live", store, date }         → today's orders as chicken pieces / fry portions (Fry Station)
//   { action: "staff" }                     → employees of every store (name, job, status only)
//   { action: "catchup" } + x-cron-key      → the automatic job: closed days and the history the forecasts need
// Secrets: TOAST_CLIENT_ID, TOAST_CLIENT_SECRET (optional TOAST_API_HOST, default ws-api.toasttab.com)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const HOST = "https://" + (Deno.env.get("TOAST_API_HOST") || "ws-api.toasttab.com");

async function toastToken(): Promise<string> {
  const r = await fetch(HOST + "/authentication/v1/authentication/login", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clientId: Deno.env.get("TOAST_CLIENT_ID"), clientSecret: Deno.env.get("TOAST_CLIENT_SECRET"), userAccessType: "TOAST_MACHINE_CLIENT" }),
  });
  const b = await r.json().catch(() => ({}));
  if (!r.ok || !b?.token?.accessToken) throw new Error(`Toast sign-in failed (${r.status}). Check TOAST_CLIENT_ID and TOAST_CLIENT_SECRET.`);
  return b.token.accessToken;
}
async function tget(token: string, path: string, guid?: string) {
  const r = await fetch(HOST + path, { headers: { Authorization: "Bearer " + token, Accept: "application/json", ...(guid ? { "Toast-Restaurant-External-ID": guid } : {}) } });
  if (r.status === 204) return { status: 204, body: null, headers: r.headers };
  const text = await r.text();
  let body: any = null; try { body = text ? JSON.parse(text) : null } catch { body = text }
  return { status: r.status, body, headers: r.headers };
}
const why = (s: number) => s === 401 ? "not signed in" : s === 403 ? "no permission (scope or location)" : s === 204 ? "not included in your Toast plan" : s === 429 ? "rate limit, try again in a minute" : "error " + s;

const dinCache = new Map<string, Map<string, string>>();
async function diningOptions(token: string, guid: string) {
  if (dinCache.has(guid)) return dinCache.get(guid)!;
  const m = new Map<string, string>();
  const r = await tget(token, "/config/v2/diningOptions", guid);
  if (r.status === 200 && Array.isArray(r.body)) for (const d of r.body) m.set(d.guid, d.name || d.behavior || "");
  dinCache.set(guid, m); return m;
}
// estimated ticket time per order: first item created (sent) → last item marked READY on the KDS
function ticketsFromOrders(list: any[], din: Map<string, string>, store: string, date: string) {
  const out: any[] = [];
  for (const o of list) {
    if (o.voided || o.deleted) continue;
    const sels = (o.checks || []).filter((c: any) => !c.voided && !c.deleted).flatMap((c: any) => c.selections || []).filter((x: any) => !x.voided && !x.deleted && x.fulfillmentStatus);
    if (!sels.length || sels.some((x: any) => x.fulfillmentStatus !== "READY")) continue;
    const start = Math.min(...sels.map((x: any) => Date.parse(x.createdDate)).filter((v: number) => !isNaN(v)));
    const ready = Math.max(...sels.map((x: any) => Date.parse(x.modifiedDate)).filter((v: number) => !isNaN(v)));
    if (!isFinite(start) || !isFinite(ready) || ready <= start) continue;
    const sec = Math.round((ready - start) / 1000);
    if (sec > 3600) continue;   // left open on the screen: not a real ticket time
    out.push({ store_code: store, business_date: date, order_guid: o.guid, opened_at: o.openedDate || null, started_at: new Date(start).toISOString(),
      ready_at: new Date(ready).toISOString(), seconds: sec, items: sels.length, dining_option: din.get(o.diningOption?.guid) || null, source: o.source || null });
  }
  return out;
}

// items sold per hour (store time), with modifiers, for the Fry Planner
const hourCT = (iso: string) => Number(new Date(iso).toLocaleString("en-US", { timeZone: "America/Chicago", hour: "numeric", hour12: false })) % 24;
function itemHours(list: any[], store: string, date: string) {
  const agg = new Map<string, any>();
  const add = (hour: number, name: string, mod: boolean, qty: number) => {
    if (!name || !qty || isNaN(hour)) return;
    const k = `${hour}|${mod ? 1 : 0}|${name}`;
    const cur = agg.get(k) || { store_code: store, business_date: date, hour, item_name: name, is_modifier: mod, qty: 0 };
    cur.qty += qty; agg.set(k, cur);
  };
  const walk = (mods: any[], hour: number, mult: number) => {
    for (const m of mods || []) {
      if (m.voided || m.deleted) continue;
      const q = Number(m.quantity || 1) * mult;
      add(hour, (m.displayName || m.item?.name || "").trim(), true, q);
      walk(m.modifiers, hour, q);
    }
  };
  for (const o of list) {
    if (o.voided || o.deleted) continue;
    for (const c of o.checks || []) {
      if (c.voided || c.deleted) continue;
      for (const x of c.selections || []) {
        if (x.voided || x.deleted) continue;
        const hour = hourCT(x.createdDate || o.openedDate);
        const q = Number(x.quantity || 1);
        add(hour, (x.displayName || x.item?.name || "").trim(), false, q);
        walk(x.modifiers, hour, q);
      }
    }
  }
  return [...agg.values()].map((r) => ({ ...r, qty: Math.round(r.qty * 100) / 100 }));
}

async function salesFor(token: string, guid: string, bd: string, keep?: any[]) {
  let net = 0, orders = 0;
  for (let page = 1; page < 60; page++) {
    const r = await tget(token, `/orders/v2/ordersBulk?businessDate=${bd}&pageSize=100&page=${page}`, guid);
    if (r.status !== 200) throw new Error("orders: " + why(r.status));
    const list = Array.isArray(r.body) ? r.body : [];
    if (keep) keep.push(...list);
    for (const o of list) {
      if (o.voided || o.deleted) continue;
      let counted = false;
      for (const c of o.checks || []) { if (c.voided || c.deleted) continue; net += Number(c.amount || 0); counted = true }
      if (counted) orders++;
    }
    if (list.length < 100) break;
  }
  return { net_sales: Math.round(net * 100) / 100, orders };
}
// sales that came in through the delivery apps (DoorDash, Uber Eats, Grubhub): the apps charge a commission on these
const APP_RE = /doordash|uber ?eats|grubhub|postmates/i;
function thirdPartySales(orders: any[], din: Map<string, string>) {
  let t = 0;
  for (const o of orders) {
    if (o.voided || o.deleted) continue;
    if (!APP_RE.test(din.get(o.diningOption?.guid) || "")) continue;
    for (const c of o.checks || []) { if (c.voided || c.deleted) continue; t += Number(c.amount || 0) }
  }
  return Math.round(t * 100) / 100;
}
async function laborFor(token: string, guid: string, bd: string, keep?: any[]) {
  const r = await tget(token, `/labor/v1/timeEntries?businessDate=${bd}`, guid);
  if (r.status !== 200) throw new Error("labor: " + why(r.status));
  let hours = 0, cost = 0;
  if (keep && Array.isArray(r.body)) keep.push(...r.body);
  for (const t of Array.isArray(r.body) ? r.body : []) {
    if (t.deleted) continue;
    const reg = Number(t.regularHours || 0), ot = Number(t.overtimeHours || 0), w = Number(t.hourlyWage || 0);
    hours += reg + ot; cost += reg * w + ot * w * 1.5;
  }
  return { labor_hours: Math.round(hours * 100) / 100, labor_cost: Math.round(cost * 100) / 100 };
}
async function ticketsFor(token: string, guid: string, bd: string) {
  const items: any[] = [];
  let pageToken = "";
  for (let i = 0; i < 50; i++) {
    const r = await tget(token, `/kitchen/v1/export/itemFulfillments?businessDate=${bd}${pageToken ? "&pageToken=" + encodeURIComponent(pageToken) : ""}`, guid);
    if (r.status !== 200) throw new Error("kitchen: " + why(r.status));
    items.push(...(Array.isArray(r.body) ? r.body : r.body?.data || []));
    pageToken = r.headers.get("Toast-Next-Page-Token") || "";
    if (!pageToken) break;
  }
  // a ticket's time: first fired → last fulfilled; use the expediter level when the ticket has one
  const byTicket = new Map<string, any[]>();
  for (const x of items) { if (!x.ticketGuid) continue; (byTicket.get(x.ticketGuid) || byTicket.set(x.ticketGuid, []).get(x.ticketGuid)!).push(x) }
  let sum = 0, n = 0;
  for (const list of byTicket.values()) {
    const level = (x: any) => x.itemFulfillmentLevel ?? x.itemFulfllmentLevel ?? 0;
    const exp = list.filter((x) => level(x) === 1);
    const use = exp.length ? exp : list;
    const fired = Math.min(...use.map((x) => Date.parse(x.ticketFiredAt)).filter((v) => !isNaN(v)));
    const done = Math.max(...use.map((x) => Date.parse(x.itemFulfilledAt)).filter((v) => !isNaN(v)));
    if (isFinite(fired) && isFinite(done) && done > fired && done - fired < 3 * 3600e3) { sum += (done - fired) / 1000; n++ }
  }
  return { tickets: n, ticket_avg_sec: n ? Math.round(sum / n) : null };
}



// each order's items (and add-ons) with the minute it came in; orders placed ahead count ~10 min before they are due
function orderLines(orders: any[], store: string, date: string, din?: Map<string, string>) {
  const out = new Map<string, any>();
  for (const o of orders) {
    if (o.voided || o.deleted) continue;
    let t = Infinity;
    const lines: [string, boolean, number][] = [];
    const walk = (mods: any[], mult: number) => { for (const m of mods || []) { if (m.voided || m.deleted) continue; const q = Number(m.quantity || 1) * mult; const n = (m.displayName || m.item?.name || "").trim(); if (n) lines.push([n, true, q]); walk(m.modifiers, q) } };
    for (const c of o.checks || []) {
      if (c.voided || c.deleted) continue;
      for (const x of c.selections || []) {
        if (x.voided || x.deleted) continue;
        const q = Number(x.quantity || 1), n = (x.displayName || x.item?.name || "").trim();
        if (n) lines.push([n, false, q]); walk(x.modifiers, q);
        const ct = Date.parse(x.createdDate || o.openedDate); if (!isNaN(ct)) t = Math.min(t, ct);
      }
    }
    if (!isFinite(t) || !lines.length) continue;
    const sent = t;   // first item sent to the kitchen
    const due = Date.parse(o.promisedDate || o.estimatedFulfillmentDate || "");
    if (!isNaN(due) && due - 10 * 60e3 > t + 15 * 60e3) t = due - 10 * 60e3;
    // how the order came in (counter, drive-thru, phone, online, delivery app…) and when it was promised
    const meta = { dining_option: din?.get(o.diningOption?.guid) || null, source: o.source || null,
      sent_at: new Date(sent).toISOString(), promised_at: isNaN(due) ? null : new Date(due).toISOString() };
    for (const [n, mod, q] of lines) {
      const k = o.guid + "|" + n + "|" + mod;
      const r = out.get(k); if (r) r.qty += q; else out.set(k, { store_code: store, business_date: date, order_guid: o.guid, t: new Date(t).toISOString(), item_name: n, is_modifier: mod, qty: q, ...meta });
    }
  }
  return [...out.values()];
}
async function saveOrderLines(admin: any, store: string, date: string, orders: any[], din?: Map<string, string>) {
  const rows = orderLines(orders, store, date, din);
  await admin.from("toast_order_days").upsert({ store_code: store, business_date: date, orders: orders.length, synced_at: new Date().toISOString() });
  await admin.from("toast_order_lines").delete().eq("store_code", store).eq("business_date", date);
  for (let i = 0; i < rows.length; i += 500) { const { error } = await admin.from("toast_order_lines").insert(rows.slice(i, i + 500)); if (error) throw error }
}


// one store's details from Toast, saved on the store
const t5 = (v: any) => typeof v === "string" ? v.slice(0, 5) : null;
async function storeInfo(token: string, admin: any, s: any) {
  const r = await tget(token, `/restaurants/v1/restaurants/${s.toast_guid}`, s.toast_guid);
  if (r.status !== 200) {
    await admin.from("stores").update({ toast_sync_error: why(r.status) }).eq("code", s.code);
    return { store_code: s.code, error: why(r.status) };
  }
  const g = r.body?.general || {}, loc = r.body?.location || {}, urls = r.body?.urls || {};
  const sch = r.body?.schedules || {}, days = sch.daySchedules || {}, week = sch.weekSchedule || {};
  const hours: any = {};
  for (const [k, full] of [["mon", "monday"], ["tue", "tuesday"], ["wed", "wednesday"], ["thu", "thursday"], ["fri", "friday"], ["sat", "saturday"], ["sun", "sunday"]]) {
    const d = days[week[full]];
    if (!d) continue;
    const svc = (d.services || []).map((x: any) => x.hours || {}).filter((h: any) => h.startTime && h.endTime);
    const open = t5(d.openTime) || (svc.length ? t5(svc.map((h: any) => h.startTime).sort()[0]) : null);
    const close = t5(d.closeTime) || (svc.length ? t5(svc.map((h: any) => h.endTime).sort().slice(-1)[0]) : null);
    if (open && close) hours[k] = { open, close };
  }
  const street = [loc.address1, loc.address2].filter(Boolean).join(" ");
  const cityLine = [loc.city, [loc.stateCode || loc.administrativeArea, loc.zipCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const address = [street, cityLine].filter(Boolean).join(", ") || null;
  const row: any = { toast_name: g.locationName || g.name || null, phone: loc.phone || null, timezone: g.timeZone || null,
    latitude: loc.latitude ?? null, longitude: loc.longitude ?? null, website: urls.website || null,
    closeout_hour: Number.isFinite(g.closeoutHour) ? g.closeoutHour : null, toast_synced_at: new Date().toISOString(), toast_sync_error: null };
  if (address) row.address = address;
  if (Object.keys(hours).length) row.hours = hours;
  const { error } = await admin.from("stores").update(row).eq("code", s.code);
  if (error) return { store_code: s.code, error: error.message };
  return { store_code: s.code, ...row };
}

// ── staff: employees (name, job, status only) and punctuality (Toast schedule vs clock-in) ──
async function staffFor(token: string, admin: any, s: any) {
  const [e, j] = await Promise.all([tget(token, "/labor/v1/employees", s.toast_guid), tget(token, "/labor/v1/jobs", s.toast_guid)]);
  if (e.status !== 200) throw new Error("employees: " + why(e.status));
  const jobs = new Map<string, string>();
  for (const x of (j.status === 200 && Array.isArray(j.body) ? j.body : [])) if (x?.guid) jobs.set(x.guid, x.title || "");
  const rows = (Array.isArray(e.body) ? e.body : []).filter((x: any) => x?.guid).map((x: any) => ({
    store_code: s.code, guid: x.guid, first_name: x.firstName || null, last_name: x.lastName || null, chosen_name: x.chosenName || null, email: (x.email || "").trim().toLowerCase() || null,
    jobs: (x.jobReferences || []).map((r: any) => jobs.get(r.guid)).filter(Boolean),
    active: !x.deleted && !x.disabled, synced_at: new Date().toISOString() }));
  for (let i = 0; i < rows.length; i += 500) { const { error } = await admin.from("employees").upsert(rows.slice(i, i + 500)); if (error) throw error }
  await admin.from("stores").update({ staff_synced_at: new Date().toISOString() }).eq("code", s.code);
  return rows.length;
}
// one business day: each scheduled shift against its clock-in (late after 5 min counts in the portal); no clock-in = no show
async function attendanceFor(token: string, admin: any, s: any, date: string, entries: any[]) {
  const from = date + "T10:00:00.000+0000", to = addDays(date, 1) + "T10:00:00.000+0000";   // ~4-5 AM to 4-5 AM Chicago
  const r = await tget(token, `/labor/v1/shifts?startDate=${encodeURIComponent(from)}&endDate=${encodeURIComponent(to)}`, s.toast_guid);
  if (r.status !== 200) throw new Error("shifts: " + why(r.status));
  const shifts = (Array.isArray(r.body) ? r.body : []).filter((x: any) => !x.deleted && x.employeeReference?.guid && x.inDate);
  const live = entries.filter((t: any) => !t.deleted && t.employeeReference?.guid && t.inDate);
  const used = new Set<string>(), rows: any[] = [];
  for (const sh of shifts) {
    const emp = sh.employeeReference.guid, start = Date.parse(sh.inDate);
    let te = live.find((t: any) => t.shiftReference?.guid === sh.guid && !used.has(t.guid));
    // no link: the same person's clock-in closest to the shift start (within 3 hours)
    if (!te) te = live.filter((t: any) => t.employeeReference.guid === emp && !used.has(t.guid) && Math.abs(Date.parse(t.inDate) - start) < 3 * 3600e3)
      .sort((a: any, b: any) => Math.abs(Date.parse(a.inDate) - start) - Math.abs(Date.parse(b.inDate) - start))[0];
    if (te) used.add(te.guid);
    const late = te ? Math.round((Date.parse(te.inDate) - start) / 60e3) : null;
    rows.push({ store_code: s.code, ref: sh.guid, employee_guid: emp, business_date: date, scheduled_in: sh.inDate, scheduled_out: sh.outDate || null,
      clock_in: te?.inDate || null, clock_out: te?.outDate || null, late_min: late, status: !te ? "no_show" : late! > 5 ? "late" : "on_time" });
  }
  for (const t of live) if (!used.has(t.guid)) rows.push({ store_code: s.code, ref: t.guid, employee_guid: t.employeeReference.guid, business_date: date,
    scheduled_in: null, scheduled_out: null, clock_in: t.inDate, clock_out: t.outDate || null, late_min: null, status: "unscheduled" });
  await admin.from("employee_attendance").delete().eq("store_code", s.code).eq("business_date", date);
  if (rows.length) { const { error } = await admin.from("employee_attendance").upsert(rows); if (error) throw error }
  return rows.length;
}

// one business day for every linked store: sales, labor, ticket times and item sales per hour
const addDays = (d: string, n: number) => { const x = new Date(d + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10) };
async function syncDate(token: string, admin: any, date: string) {
    const bd = date.replaceAll("-", "");
    const { data: stores } = await admin.from("stores").select("code,name,toast_guid").not("toast_guid", "is", null);
    const rows = [];
    for (const s of stores || []) {
      const row: any = { store_code: s.code, business_date: date, synced_at: new Date().toISOString(), items_synced: false, orders_synced: false, staff_synced: false };   // every row carries the same columns (bulk save)
      const notes: string[] = [];
      const orders: any[] = [];
      try { Object.assign(row, await salesFor(token, s.toast_guid, bd, orders)) } catch (e) { const msg = (e as Error).message; notes.push(msg); if (/no permission|not included/.test(msg)) row.items_synced = true }
      const entries: any[] = [];
      try { Object.assign(row, await laborFor(token, s.toast_guid, bd, entries)) } catch (e) { notes.push((e as Error).message) }
      try { await attendanceFor(token, admin, s, date, entries); row.staff_synced = true } catch (e) { notes.push((e as Error).message); row.staff_synced = /no permission|not included/.test((e as Error).message) }
      // ticket times: Toast's kitchen export when the plan has it, otherwise estimated from the orders
      try { Object.assign(row, await ticketsFor(token, s.toast_guid, bd)); row.ticket_source = "kitchen" } catch { /* not in plan */ }
      if (orders.length) {
        const din = await diningOptions(token, s.toast_guid).catch(() => new Map());
        if (din.size) row.third_party_sales = thirdPartySales(orders, din);
        const t = ticketsFromOrders(orders, din, s.code, date);
        await admin.from("toast_tickets").delete().eq("store_code", s.code).eq("business_date", date);
        if (t.length) { const { error } = await admin.from("toast_tickets").upsert(t); if (error) notes.push("tickets: " + error.message) }
        const ih = itemHours(orders, s.code, date);
        await admin.from("toast_item_hours").delete().eq("store_code", s.code).eq("business_date", date);
        for (let i = 0; i < ih.length; i += 500) { const { error } = await admin.from("toast_item_hours").insert(ih.slice(i, i + 500)); if (error) { notes.push("items: " + error.message); break } }
        row.items_synced = true;
        try { await saveOrderLines(admin, s.code, date, orders, din); row.orders_synced = true } catch (e) { notes.push("orders: " + (e as Error).message) }
        if (row.ticket_source !== "kitchen") {
          row.tickets = t.length; row.ticket_avg_sec = t.length ? Math.round(t.reduce((a, x) => a + x.seconds, 0) / t.length) : null
          row.ticket_source = t.length ? "orders" : null
          if (!t.length) notes.push("no ticket times (items never marked ready on the KDS)")
        }
      }
      if (!orders.length && !notes.length) { row.items_synced = true; row.third_party_sales = 0 }
      if (!("third_party_sales" in row)) row.third_party_sales = null;
      row.notes = notes.join(" · ") || null;
      rows.push(row);
    }
    if (rows.length) { const { error } = await admin.from("toast_daily").upsert(rows); if (error) throw error }
    return { rows, linked: (stores || []).length };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const cronKey = req.headers.get("x-cron-key");
    let cron = false;
    if (cronKey) {
      const admin0 = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const { data: k } = await admin0.from("cron_keys").select("name").eq("key", cronKey).maybeSingle();
      cron = !!k;
    }
    const body = await req.json().catch(() => ({}));
    const { action, date, store } = body;
    if (!cron) {
      const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
      const { data: master } = await asUser.rpc("is_master");
      if (master !== true) {
        // a store whose Fry Station is on: its own store account may read its own orders of today (action "live")
        const { data: ok } = action === "live" && store ? await asUser.rpc("fry_can_station", { p_store: store }) : { data: false };
        if (ok !== true) return json({ error: "Only the master account can use the Toast connection." }, 403);
      }
    }
    if (!Deno.env.get("TOAST_CLIENT_ID") || !Deno.env.get("TOAST_CLIENT_SECRET")) return json({ error: "The Toast secrets are not set in Supabase (TOAST_CLIENT_ID, TOAST_CLIENT_SECRET)." }, 400);
    if (cron && !["catchup", "orders_backfill", "orders_history", "today", "price_check"].includes(action)) return json({ error: "Not allowed." }, 403);
    if (action === "orders_history") {
      // one store's orders, order by order, for a range of past days (newest first); a few days per call
      const toD = body.to, per = Number(body.days) || 8;
      const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const { data: s } = await admin.from("stores").select("code,toast_guid").eq("code", store).maybeSingle();
      if (!s?.toast_guid) return json({ error: "Store not linked." }, 400);
      const { data: done } = await admin.from("toast_order_days").select("business_date").eq("store_code", store).gte("business_date", date).lte("business_date", toD);
      const have = new Set(body.refresh ? [] : (done || []).map((x: any) => x.business_date));   // refresh: bring the days again (e.g. for the order channel)
      const todo: string[] = [];
      for (let d = toD; d >= date && todo.length < per; d = addDays(d, -1)) if (!have.has(d)) todo.push(d);
      if (!todo.length) return json({ ok: true, done: [], left: 0 });
      const token = await toastToken(); const out: string[] = [];
      const din = await diningOptions(token, s.toast_guid).catch(() => new Map());
      for (const d of todo) {
        const orders: any[] = [];
        await salesFor(token, s.toast_guid, d.replaceAll("-", ""), orders);
        await saveOrderLines(admin, store, d, orders, din);
        await admin.from("toast_order_days").upsert({ store_code: store, business_date: d, orders: orders.length, synced_at: new Date().toISOString() });
        out.push(d + ":" + orders.length);
      }
      return json({ ok: true, done: out });
    }
    if (action === "orders_backfill") {
      // one store's past days, order by order (for testing settings); a few days per call
      const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const { data: s } = await admin.from("stores").select("code,toast_guid").eq("code", store).maybeSingle();
      if (!s?.toast_guid) return json({ error: "Store not linked." }, 400);
      const { data: days } = await admin.from("toast_daily").select("business_date").eq("store_code", store).eq("orders_synced", false).eq("items_synced", true)
        .gte("business_date", date || "2000-01-01").order("business_date", { ascending: false }).limit(5);
      const token = await toastToken(); const done: string[] = [];
      for (const d of days || []) {
        const orders: any[] = [];
        await salesFor(token, s.toast_guid, d.business_date.replaceAll("-", ""), orders);
        await saveOrderLines(admin, store, d.business_date, orders);
        await admin.from("toast_daily").update({ orders_synced: true }).eq("store_code", store).eq("business_date", d.business_date);
        done.push(d.business_date);
      }
      return json({ ok: true, done });
    }
    if (action === "price_check") {
      // read only: the unit price of each item in the delivery apps' orders vs the store's own orders, one store and day
      const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const token = await toastToken();
      const { data: s } = await admin.from("stores").select("code,toast_guid").eq("code", store).maybeSingle();
      if (!s?.toast_guid) return json({ error: "store not linked" }, 400);
      const orders: any[] = [];
      await salesFor(token, s.toast_guid, String(date).replaceAll("-", ""), orders);
      const din = await diningOptions(token, s.toast_guid).catch(() => new Map());
      const agg = new Map<string, any>();
      for (const o of orders) {
        if (o.voided || o.deleted) continue;
        const ch = APP_RE.test(din.get(o.diningOption?.guid) || "") ? (din.get(o.diningOption?.guid) || "app") : "store";
        for (const c of o.checks || []) {
          if (c.voided || c.deleted) continue;
          for (const x of c.selections || []) {
            if (x.voided || x.deleted) continue;
            const q = Number(x.quantity || 1); if (!q) continue;
            const k = (x.displayName || x.item?.name || "?") + "|" + ch;
            const a = agg.get(k) || { item: x.displayName || x.item?.name, channel: ch, qty: 0, pre: 0, price: 0, receipt: 0 };
            a.qty += q; a.pre += Number(x.preDiscountPrice ?? x.price ?? 0); a.price += Number(x.price || 0); a.receipt += Number(x.receiptLinePrice || 0) * q;
            agg.set(k, a);
          }
        }
      }
      const rows = [...agg.values()].map((a) => ({ item: a.item, channel: a.channel, qty: a.qty, unit_pre_discount: Math.round(a.pre / a.qty * 100) / 100, unit_paid: Math.round(a.price / a.qty * 100) / 100, unit_menu: Math.round(a.receipt / a.qty * 100) / 100 }))
        .sort((x, y) => x.item.localeCompare(y.item) || x.channel.localeCompare(y.channel));
      return json({ store, date, orders: orders.length, channels: [...new Set([...din.values()])], rows });
    }
    if (action === "today") {
      // the day in progress, every 5 minutes: sales, delivery-app sales and the labor so far (people still clocked in
      // count up to now), for the store managers' live Labor %. Kept apart from toast_daily: the closed day comes at 6 AM.
      const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const token = await toastToken();
      const now = new Date();
      const hourCT = Number(now.toLocaleString("en-US", { timeZone: "America/Chicago", hour: "2-digit", hour12: false }));
      let day = now.toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
      if (hourCT < 4) day = addDays(day, -1);   // after midnight the business day is still the one before
      const bd = day.replaceAll("-", "");
      const { data: stores } = await admin.from("stores").select("code,toast_guid").not("toast_guid", "is", null);
      const out: any[] = [];
      // Speed of Service goal times (scorecard): orders ready within them count toward the % on the store home
      const { data: sp } = await admin.from("eval_aspects").select("target,target2").eq("kind", "speed").eq("active", true).limit(1).maybeSingle();
      const g1 = Number(sp?.target ?? 480), g2 = Number(sp?.target2 ?? sp?.target ?? 420);
      for (const s of stores || []) {
        const row: any = { store_code: s.code, business_date: day, updated_at: now.toISOString(), note: null };
        try {
          const orders: any[] = [];
          Object.assign(row, await salesFor(token, s.toast_guid, bd, orders));
          delete row.orders;
          const din = orders.length ? await diningOptions(token, s.toast_guid).catch(() => new Map()) : new Map();
          row.third_party_sales = din.size ? thirdPartySales(orders, din) : 0;
          // live ticket times so far today: all orders and drive-thru
          const tk = ticketsFromOrders(orders, din, s.code, day), dt = tk.filter((x) => /drive/i.test(x.dining_option || ""));
          const avg = (l: any[]) => l.length ? Math.round(l.reduce((a, x) => a + x.seconds, 0) / l.length) : null;
          row.tt_n = tk.length; row.tt_avg = avg(tk); row.tt_dt_n = dt.length; row.tt_dt_avg = avg(dt);
          row.tt_in = tk.filter((x) => x.seconds <= g1).length; row.tt_dt_in = dt.filter((x) => x.seconds <= g2).length;
          row.tt_last5 = avg([...tk].sort((x, y) => Date.parse(y.ready_at) - Date.parse(x.ready_at)).slice(0, 5));
          const r = await tget(token, `/labor/v1/timeEntries?businessDate=${bd}`, s.toast_guid);
          if (r.status !== 200) throw new Error("labor: " + why(r.status));
          let hours = 0, cost = 0, inNow = 0;
          for (const t of Array.isArray(r.body) ? r.body : []) {
            if (t.deleted) continue;
            const w = Number(t.hourlyWage || 0);
            if (!t.outDate && t.inDate) {   // still on the clock: count up to now
              const h = Math.max(0, (now.getTime() - Date.parse(t.inDate)) / 3600e3);
              hours += h; cost += h * w; inNow++;
            } else {
              const reg = Number(t.regularHours || 0), ot = Number(t.overtimeHours || 0);
              hours += reg + ot; cost += reg * w + ot * w * 1.5;
            }
          }
          row.labor_hours = Math.round(hours * 100) / 100; row.labor_cost = Math.round(cost * 100) / 100; row.clocked_in = inNow;
        } catch (e) { row.note = (e as Error).message }
        out.push(row);
      }
      // a store that failed keeps its last good numbers
      const good = out.filter((r) => !r.note);
      if (good.length) { const { error } = await admin.from("toast_today").upsert(good); if (error) throw error }
      return json({ day, stores: out.length, failed: out.filter((r) => r.note).map((r) => `${r.store_code}: ${r.note}`) });
    }
    if (action === "catchup") {
      // the automatic job (every few minutes): brings each closed day once, after 6 AM the next morning,
      // and the past days the forecasts of the coming week use; a few days per run
      const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const todayCT = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
      const need: string[] = [];
      const push = (d: string) => { if (d < todayCT && !need.includes(d)) need.push(d) };
      push(addDays(todayCT, -1));
      for (let w = 1; w <= 4; w++) push(addDays(todayCT, -7 * w));   // today's forecast first
      for (let i = 0; i <= 7; i++) { const d = addDays(todayCT, i); for (let w = 1; w <= 4; w++) push(addDays(d, -7 * w)) }
      for (let i = 0; i <= 7; i++) { const ly = addDays(todayCT, i - 364); push(ly); for (let w = 1; w <= 4; w++) push(addDays(ly, -7 * w)) }
      // then every day of this month and the two before, for the store scorecards (Labor %, ticket times)
      const m0 = todayCT.slice(0, 8) + "01";
      const scStart = new Date(Date.parse(m0 + "T12:00:00Z")); scStart.setUTCMonth(scStart.getUTCMonth() - 2);
      for (let d = addDays(todayCT, -1); d >= scStart.toISOString().slice(0, 10); d = addDays(d, -1)) push(d);
      // and, last, every day back to FIN_FROM for the Finances P&L (sales, labor, delivery-app sales)
      const FIN_FROM = "2026-06-26";   // the last 6 months first; move back later for the rest of the year
      for (let d = addDays(scStart.toISOString().slice(0, 10), -1); d >= FIN_FROM; d = addDays(d, -1)) push(d);
      const { data: stores } = await admin.from("stores").select("code,toast_guid,toast_synced_at").not("toast_guid", "is", null);
      // store details (address, hours, phone…) once a day
      const stale = (stores || []).filter((s: any) => !s.toast_synced_at || Date.now() - Date.parse(s.toast_synced_at) > 20 * 3600e3).slice(0, 3);
      if (stale.length) { const tk = await toastToken(); for (const s of stale) await storeInfo(tk, admin, s) }
      const { data: st2 } = await admin.from("stores").select("code,toast_guid,staff_synced_at").not("toast_guid", "is", null);
      const staleStaff = (st2 || []).filter((s: any) => !s.staff_synced_at || Date.now() - Date.parse(s.staff_synced_at) > 20 * 3600e3).slice(0, 3);
      if (staleStaff.length) { const tk = await toastToken(); for (const s of staleStaff) { try { await staffFor(tk, admin, s) } catch (e) { await admin.from("stores").update({ staff_synced_at: new Date().toISOString() }).eq("code", s.code); console.log("staff", s.code, (e as Error).message) } } }
      const have: any[] = [];   // paged: the list of days is longer than one page of rows
      for (let i = 0; i < 20; i++) {
        const { data: pg } = await admin.from("toast_daily").select("store_code,business_date,items_synced,synced_at")
          .gte("business_date", [...need].sort()[0]).order("business_date").order("store_code").range(i * 1000, i * 1000 + 999);
        have.push(...(pg || [])); if (!pg || pg.length < 1000) break;
      }
      const done = (d: string) => {
        const rows = (have || []).filter((r: any) => r.business_date === d);
        const closed = Date.parse(addDays(d, 1) + "T12:00:00Z");   // 6 AM Chicago the next morning (CST): the last stores close at 4 AM
        return (stores || []).every((s: any) => rows.some((r: any) => r.store_code === s.code && r.items_synced && Date.parse(r.synced_at) >= closed));
      };
      // days that just failed go last, so one bad day never blocks the rest
      const recent = (d: string) => (have || []).some((r: any) => r.business_date === d && Date.now() - Date.parse(r.synced_at) < 30 * 60e3);
      const pending = need.filter((d) => !done(d));
      const todo = [...pending.filter((d) => !recent(d)), ...pending.filter(recent)].slice(0, 3);
      if (!todo.length) {
        // nothing new: bring the delivery-app sales for days synced before they were kept, a few per run
        const { data: no3p } = await admin.from("toast_daily").select("store_code,business_date").is("third_party_sales", null).eq("items_synced", true)
          .order("business_date", { ascending: false }).limit(8);
        if (no3p?.length) {
          const tk = await toastToken(), done: string[] = [], dins: Record<string, Map<string, string>> = {};
          for (const m of no3p) {
            const s = (stores || []).find((x: any) => x.code === m.store_code); if (!s) continue;
            try {
              dins[s.code] ||= await diningOptions(tk, s.toast_guid).catch(() => new Map());
              const orders: any[] = [];
              await salesFor(tk, s.toast_guid, m.business_date.replaceAll("-", ""), orders);
              const v = dins[s.code].size || !orders.length ? thirdPartySales(orders, dins[s.code]) : 0;
              await admin.from("toast_daily").update({ third_party_sales: v }).eq("store_code", m.store_code).eq("business_date", m.business_date);
              done.push(m.store_code + " " + m.business_date + " " + v);
            } catch (e) {
              const msg = (e as Error).message;
              if (/no permission|not included/.test(msg)) await admin.from("toast_daily").update({ third_party_sales: 0 }).eq("store_code", m.store_code).eq("business_date", m.business_date);
              done.push(m.store_code + " " + m.business_date + ": " + msg);
            }
          }
          return json({ ok: true, third_party: done });
        }
        // then punctuality for days synced before it existed (this month and the two before), a few per run
        const { data: miss } = await admin.from("toast_daily").select("store_code,business_date").eq("staff_synced", false)
          .gte("business_date", scStart.toISOString().slice(0, 10)).order("business_date", { ascending: false }).limit(6);
        if (!miss?.length) return json({ ok: true, todo: 0 });
        const tk = await toastToken(), done: string[] = [];
        for (const m of miss) {
          const s = (stores || []).find((x: any) => x.code === m.store_code); if (!s) continue;
          let ok = true;
          try { const entries: any[] = []; await laborFor(tk, s.toast_guid, m.business_date.replaceAll("-", ""), entries); await attendanceFor(tk, admin, s, m.business_date, entries) }
          catch (e) { ok = /no permission|not included/.test((e as Error).message); done.push(m.store_code + " " + m.business_date + ": " + (e as Error).message) }
          if (ok) await admin.from("toast_daily").update({ staff_synced: true }).eq("store_code", m.store_code).eq("business_date", m.business_date);
          if (ok) done.push(m.store_code + " " + m.business_date);
        }
        return json({ ok: true, attendance: done });
      }
      const token = await toastToken();
      const out: any[] = [];
      for (const d of todo) { try { await syncDate(token, admin, d); out.push(d) } catch (e) { out.push(d + ": " + (e as Error).message); break } }
      return json({ ok: true, synced: out, left: need.filter((d) => !done(d)).length - out.length });
    }
    const token = await toastToken();

    if (action === "restaurants") {
      const r = await tget(token, "/partners/v1/restaurants");
      if (r.status !== 200) return json({ restaurants: [], note: "Toast did not list the locations (" + why(r.status) + "). Paste each location GUID from Toast Web instead." });
      const list = (Array.isArray(r.body) ? r.body : []).map((x: any) => ({ guid: x.restaurantGuid || x.guid, name: [x.restaurantName, x.locationName].filter(Boolean).join(" · ") }));
      return json({ restaurants: list });
    }

    if (action === "hours" || action === "store_info") {
      // each linked store's details from Toast: name, address, phone, hours, time zone…
      const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      let q = admin.from("stores").select("code,toast_guid").not("toast_guid", "is", null);
      if (store) q = q.eq("code", store);
      const { data: stores } = await q;
      const out: any[] = [];
      for (const s of stores || []) out.push(await storeInfo(token, admin, s));
      return json({ stores: out });
    }

    if (action === "live") {
      // today's orders for one store, as chicken pieces and fry portions per order, for the Fry Station
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return json({ error: "Choose a date." }, 400);
      const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const { data: s } = await admin.from("stores").select("code,toast_guid").eq("code", store).maybeSingle();
      if (!s?.toast_guid) return json({ error: "This store is not linked to Toast." }, 400);
      const { data: items } = await admin.from("fry_items").select("item_name,pieces,fries");
      const map = new Map((items || []).map((x: any) => [x.item_name, x]));
      const list: any[] = [];
      await salesFor(token, s.toast_guid, date.replaceAll("-", ""), list);
      const out: any[] = [], unmapped = new Map<string, number>();
      for (const o of list) {
        if (o.voided || o.deleted) continue;
        let pc = 0, fr = 0, t = Infinity;
        const add = (name: string, q: number, mod = false) => {
          const it: any = map.get((name || "").trim());
          if (!it) { if (name && !mod) unmapped.set(name.trim(), (unmapped.get(name.trim()) || 0) + q); return }
          pc += q * Number(it.pieces || 0); fr += q * Number(it.fries || 0);
        };
        const walk = (mods: any[], mult: number) => { for (const m of mods || []) { if (m.voided || m.deleted) continue; const q = Number(m.quantity || 1) * mult; add(m.displayName || m.item?.name, q, true); walk(m.modifiers, q) } };
        for (const c of o.checks || []) {
          if (c.voided || c.deleted) continue;
          for (const x of c.selections || []) {
            if (x.voided || x.deleted) continue;
            const q = Number(x.quantity || 1);
            add(x.displayName || x.item?.name, q); walk(x.modifiers, q);
            const ct = Date.parse(x.createdDate || o.openedDate); if (!isNaN(ct)) t = Math.min(t, ct);
          }
        }
        if (!isFinite(t)) continue;
        // orders placed ahead for later: the chicken leaves the warmer about 10 min before they are due
        const due = Date.parse(o.promisedDate || o.estimatedFulfillmentDate || "");
        if (!isNaN(due) && due - 10 * 60e3 > t + 15 * 60e3) t = due - 10 * 60e3;
        if (pc > 0 || fr > 0) out.push({ t, pc: Math.round(pc * 100) / 100, fr: Math.round(fr * 100) / 100 });
      }
      const top = [...unmapped.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n]) => n);
      return json({ orders: out.sort((a, b) => a.t - b.t), total: list.length, unmapped: top, at: Date.now() });
    }

    if (action === "staff") {
      const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      const { data: stores } = await admin.from("stores").select("code,toast_guid").not("toast_guid", "is", null);
      const out: any[] = [];
      for (const s of stores || []) { try { out.push({ store_code: s.code, employees: await staffFor(token, admin, s) }) } catch (e) { out.push({ store_code: s.code, error: (e as Error).message }) } }
      return json({ stores: out });
    }
    if (action === "sync") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return json({ error: "Choose a date." }, 400);
      const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
      return json(await syncDate(token, admin, date));
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    return json({ error: (e as Error).message || String(e) }, 500);
  }
});
