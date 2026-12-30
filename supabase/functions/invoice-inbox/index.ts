// invoice-inbox: reads the invoice mailboxes (Gmail, read only) and leaves each invoice in "Invoices to Review".
//   { action: "connect" } + master token        → Google sign-in link to connect a mailbox (Finances > Settings)
//   GET ?code=…&state=…                          → Google sends the person back here; the mailbox is saved, back to the portal
//   { action: "check", inbox_id? } + x-cron-key or master token → read new mail (every 15 minutes)
// Takes an e-mail only if it has a PDF or picture attached AND it talks about an invoice (invoice, bill, statement,
// receipt, factura, amount due…) or comes from a registered vendor. Senders marked "Not a vendor" are skipped.
// Each file is read by Claude: vendor, invoice #, dates, total, store (from the ship-to / service address), category, products.
// Secrets: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, ANTHROPIC_API_KEY (optional INVOICE_MODEL)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-key" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });
const PORTAL = "https://portal.blazinhotchicken.com";
const KEYWORDS = ["invoice", "bill", "statement", "receipt", "factura", "amount due", "payment due", "balance due", "estimate", "quote", "credit memo", "remittance"];
const CATS = ["food", "beverage", "packaging", "production", "rent", "utilities", "repairs", "marketing", "supplies", "fees", "equipment", "other"];
const KINDS = ["invoice", "estimate", "receipt", "statement", "credit", "other"];
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const self = `${url}/functions/v1/invoice-inbox`;
  try {
    // ── Google sends the person back after they allow read access ──
    if (req.method === "GET") {
      const q = new URL(req.url).searchParams;
      const back = (msg: string) => Response.redirect(`${PORTAL}/#fin/settings?inbox=${encodeURIComponent(msg)}`, 302);
      if (q.get("error")) return back("Google: " + q.get("error"));
      const code = q.get("code"), state = q.get("state");
      if (!code || !state) return back("Missing code");
      const { data: st } = await admin.from("fin_oauth_states").delete().eq("nonce", state).select("*").maybeSingle();
      if (!st || Date.now() - new Date(st.created_at).getTime() > 20 * 60000) return back("The link expired. Try again.");
      const tk = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ code, client_id: Deno.env.get("GOOGLE_CLIENT_ID")!, client_secret: Deno.env.get("GOOGLE_CLIENT_SECRET")!, redirect_uri: self, grant_type: "authorization_code" }) }).then((r) => r.json());
      if (!tk.access_token) return back("Google: " + (tk.error_description || tk.error || "no access"));
      const prof = await fetch(`${GMAIL}/profile`, { headers: { Authorization: `Bearer ${tk.access_token}` } }).then((r) => r.json());
      const email = String(prof.emailAddress || "").toLowerCase();
      if (!email) return back("Could not read the mailbox address");
      let { data: ib } = await admin.from("fin_inboxes").select("id").eq("email", email).maybeSingle();
      if (!ib) {
        const r = await admin.from("fin_inboxes").insert({ email, added_by: st.by_email, connected: true, active: true }).select("id").single();
        if (r.error) return back(r.error.message); ib = r.data;
      } else await admin.from("fin_inboxes").update({ connected: true, active: true, last_error: null }).eq("id", ib.id);
      if (tk.refresh_token) await admin.from("fin_inbox_tokens").upsert({ inbox_id: ib.id, refresh_token: tk.refresh_token, updated_at: new Date().toISOString() });
      else {
        const { data: old } = await admin.from("fin_inbox_tokens").select("inbox_id").eq("inbox_id", ib.id).maybeSingle();
        if (!old) return back("Google did not give lasting access. Remove the portal's access in the Google account and try again.");
      }
      return back("connected:" + email);
    }

    const body = await req.json().catch(() => ({}));
    const cronKey = req.headers.get("x-cron-key");
    let cron = false, by = "";
    if (cronKey) { const { data: k } = await admin.from("cron_keys").select("name").eq("key", cronKey).maybeSingle(); cron = k?.name === "invoices" }
    if (!cron) {
      const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") || "" } } });
      const { data: master } = await asUser.rpc("is_master");
      if (master !== true) {
        // scanning a receipt: the people the master allowed (Finances > Settings > Scan Invoices)
        const { data: can } = body.action === "scan" ? await asUser.rpc("fin_can_scan") : { data: false };
        if (can !== true) return json({ error: body.action === "scan" ? "You don't have access to scan invoices." : "Only the master account can set up the invoice mailboxes." }, 403);
      }
      const { data: u } = await asUser.auth.getUser(); by = (u?.user?.email || "").toLowerCase();
    }

    if (body.action === "connect" && !cron) {
      const cid = Deno.env.get("GOOGLE_CLIENT_ID");
      if (!cid || !Deno.env.get("GOOGLE_CLIENT_SECRET")) return json({ error: "Google access is not set up yet (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Supabase)." }, 400);
      const nonce = crypto.randomUUID();
      await admin.from("fin_oauth_states").delete().lt("created_at", new Date(Date.now() - 86400000).toISOString());
      await admin.from("fin_oauth_states").insert({ nonce, by_email: by });
      const p = new URLSearchParams({ client_id: cid, redirect_uri: self, response_type: "code", access_type: "offline", prompt: "consent select_account",
        scope: "https://www.googleapis.com/auth/gmail.readonly", state: nonce, ...(body.email ? { login_hint: String(body.email) } : {}) });
      return json({ url: "https://accounts.google.com/o/oauth2/v2/auth?" + p });
    }

    if (body.action === "scan" && !cron) {
      // photos (or a PDF) of one invoice taken in the portal: read now, into Invoices to Review
      if (!Deno.env.get("ANTHROPIC_API_KEY")) return json({ error: "The key to read invoices is not set yet." }, 400);
      const t0 = Date.now();
      const id = String(body.id || "").replace(/[^\w-]/g, "");
      const paths: string[] = (Array.isArray(body.paths) ? body.paths : []).map(String).filter((x: string) => x.startsWith(`scan/${id}/`)).slice(0, 10);
      if (!id || !paths.length) return json({ error: "No photo was received." }, 400);
      const files: { b64: string; mime: string }[] = [];
      for (const p of paths) {
        const { data, error } = await admin.storage.from("invoices").download(p);
        if (error || !data) return json({ error: "Could not open the photo: " + (error?.message || p) }, 400);
        const mime = /\.pdf$/i.test(p) ? "application/pdf" : data.type && data.type.startsWith("image/") ? data.type : "image/jpeg";
        files.push({ b64: toB64(new Uint8Array(await data.arrayBuffer())), mime });
      }
      const ctx = await context(admin);
      const { data: who } = await admin.from("app_users").select("name").eq("email", by).maybeSingle();
      const name = who?.name || by;
      let invs: any[] = [], err: string | null = null;
      try { invs = await readFile(ctx, files, { from: `${name}, scanned with the phone in the portal`, subject: body.note || "", scan: true }) }
      catch (e) { err = String((e as Error).message || e).slice(0, 300); if ((e as any).fatal) return json({ error: err }, 400) }
      if (!invs.length) invs = [{}];
      const out = [];
      for (let i = 0; i < invs.length; i++) {
        const x = invs[i] || {};
        const v = vendorBy(ctx, "", x.vendor);
        const f = await invoiceFields(admin, ctx, x, v);
        if (body.store_code === "__corp" || body.store_code === "__shared") f.store_code = null;
        else if (body.store_code) f.store_code = String(body.store_code);
        const row = { inbox_id: null, msg_id: "scan-" + id, att_name: i ? `scan#${i + 1}` : "scan", file_path: paths[0], files: paths, mime: files[0].mime,
          from_email: by, from_name: name, subject: body.note ? String(body.note).slice(0, 300) : "Scanned in the portal", received_at: new Date().toISOString(), scanned_by: by,
          read_error: err, ...f };
        const r = await admin.from("fin_invoices").insert(row).select("id,status,total,vendor_guess,invoice_no").single();
        if (r.error) return json({ error: r.error.message }, 400);
        out.push({ ...r.data, vendor: v?.name || x.vendor || null });
      }
      await notifyNew(admin, url, t0);
      return json({ invoices: out, read_error: err });
    }

    if (body.action === "check") {
      const t0 = Date.now();
      let q = admin.from("fin_inboxes").select("*").eq("active", true).eq("connected", true);
      if (body.inbox_id) q = q.eq("id", body.inbox_id);
      const { data: inboxes } = await q;
      if (!inboxes?.length) return json({ found: 0, note: "No connected mailbox." });
      if (!Deno.env.get("ANTHROPIC_API_KEY")) return json({ error: "The key to read invoices is not set yet (ANTHROPIC_API_KEY in Supabase)." }, 400);
      const ctx = await context(admin);
      const out: unknown[] = [];
      for (const ib of inboxes) {
        if (Date.now() - t0 > 100000) break;
        try { out.push({ inbox: ib.email, ...(await readInbox(admin, ib, ctx, t0)) }) }
        catch (e) {
          const msg = String((e as Error).message || e).slice(0, 300);
          await admin.from("fin_inboxes").update({ last_error: msg, last_checked: new Date().toISOString(), ...(/invalid_grant/.test(msg) ? { connected: false } : {}) }).eq("id", ib.id);
          out.push({ inbox: ib.email, error: msg });
        }
      }
      await notifyNew(admin, url, t0);
      return json({ results: out });
    }
    return json({ error: "Unknown action." }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});

// vendors, ignored senders and stores, loaded once per run
async function context(admin: any) {
  const [{ data: vendors }, { data: ign }, { data: stores }] = await Promise.all([
    admin.from("fin_vendors").select("id,name,aliases,senders,category").eq("active", true),
    admin.from("fin_ignored_senders").select("sender"),
    admin.from("stores").select("code,name,address").eq("active", true).order("code"),
  ]);
  return { vendors: vendors || [], ignored: (ign || []).map((x: any) => String(x.sender).toLowerCase()), stores: stores || [] };
}
const domainOf = (e: string) => "@" + (e.split("@")[1] || "");
const senderHit = (list: string[], email: string) => list.some((s) => { s = s.toLowerCase(); return s === email || (s.startsWith("@") && s === domainOf(email)) });
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
function vendorBy(ctx: any, email: string, ...names: (string | null | undefined)[]) {
  const bySender = ctx.vendors.find((v: any) => senderHit(v.senders || [], email));
  if (bySender) return bySender;
  for (const n of names) {
    if (!n) continue; const t = norm(n); if (t.length < 3) continue;
    const v = ctx.vendors.find((v: any) => [v.name, ...(v.aliases || [])].some((a: string) => { const k = norm(a); return k.length >= 3 && (t.includes(k) || k.includes(t)) }));
    if (v) return v;
  }
  return null;
}

async function accessToken(admin: any, inboxId: number) {
  const { data: t } = await admin.from("fin_inbox_tokens").select("refresh_token").eq("inbox_id", inboxId).maybeSingle();
  if (!t) throw new Error("Not connected: connect the mailbox again.");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ refresh_token: t.refresh_token, client_id: Deno.env.get("GOOGLE_CLIENT_ID")!, client_secret: Deno.env.get("GOOGLE_CLIENT_SECRET")!, grant_type: "refresh_token" }) }).then((r) => r.json());
  if (!r.access_token) throw new Error("Google: " + (r.error || "no access") + (r.error_description ? " · " + r.error_description : ""));
  return r.access_token as string;
}
const gget = async (tok: string, path: string) => {
  const r = await fetch(GMAIL + path, { headers: { Authorization: `Bearer ${tok}` } });
  if (!r.ok) throw new Error(`Gmail ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
};
const b64fix = (s: string) => s.replace(/-/g, "+").replace(/_/g, "/");
const ymd = (d: Date) => `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}`;

async function readInbox(admin: any, ib: any, ctx: any, t0: number) {
  const tok = await accessToken(admin, ib.id);
  const start = ib.caught_up && ib.last_checked ? new Date(new Date(ib.last_checked).getTime() - 3 * 86400000) : new Date(ib.since + "T00:00:00Z");
  const senders = ctx.vendors.flatMap((v: any) => v.senders || []).map((s: string) => s.replace(/^@/, ""));
  const words = KEYWORDS.map((k) => (k.includes(" ") ? `"${k}"` : k)).join(" OR ");
  const q = `has:attachment after:${ymd(start)} {${words}${senders.length ? " " + senders.map((s: string) => `from:${s}`).join(" ") : ""}}`
    + ctx.ignored.map((s: string) => ` -from:${s.replace(/^@/, "")}`).join("");
  // every matching message id (oldest first), then only the ones not seen yet
  let ids: string[] = [], page = "";
  do {
    const r = await gget(tok, `/messages?maxResults=100&q=${encodeURIComponent(q)}${page ? "&pageToken=" + page : ""}`);
    ids.push(...(r.messages || []).map((m: any) => m.id)); page = r.nextPageToken || "";
  } while (page && ids.length < 1000);
  ids = ids.reverse();
  const seen = new Set<string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await admin.from("fin_invoices").select("msg_id").in("msg_id", ids.slice(i, i + 200));
    for (const x of data || []) seen.add(x.msg_id);
  }
  const todo = ids.filter((id) => !seen.has(id));
  let found = 0, done = 0;
  for (const id of todo) {
    if (Date.now() - t0 > 95000) break;
    found += await readMessage(admin, tok, ib, ctx, id);
    done++;
  }
  const finished = done === todo.length;
  await admin.from("fin_inboxes").update({ last_checked: new Date().toISOString(), last_found: found, last_error: null, ...(finished ? { caught_up: true } : {}) }).eq("id", ib.id);
  return { messages: ids.length, new: todo.length, read: done, found, finished };
}

function parts(p: any, acc: any[] = []) {
  if (!p) return acc;
  if (p.filename && p.body?.attachmentId) acc.push(p);
  for (const c of p.parts || []) parts(c, acc);
  return acc;
}

async function readMessage(admin: any, tok: string, ib: any, ctx: any, id: string) {
  const m = await gget(tok, `/messages/${id}?format=full`);
  const h = (n: string) => (m.payload?.headers || []).find((x: any) => x.name.toLowerCase() === n)?.value || "";
  const fromRaw = h("from"), subject = h("subject");
  const em = (fromRaw.match(/<([^>]+)>/)?.[1] || fromRaw).trim().toLowerCase();
  const fromName = fromRaw.replace(/<[^>]+>/, "").replace(/"/g, "").trim() || em;
  const received = new Date(Number(m.internalDate)).toISOString();
  const base = { inbox_id: ib.id, msg_id: id, from_email: em, from_name: fromName, subject: subject.slice(0, 300), received_at: received };
  const skip = async (why: string) => { await admin.from("fin_invoices").upsert({ ...base, att_name: "-", status: "ignored", kind: "other", summary: why }, { onConflict: "msg_id,att_name" }); return 0 };
  if (senderHit(ctx.ignored, em)) return skip("Sender marked as not a vendor");
  const files = parts(m.payload).filter((p: any) => /pdf$/i.test(p.mimeType) || /\.pdf$/i.test(p.filename)
    || (/^image\/(png|jpe?g|webp|gif)$/i.test(p.mimeType) && (p.body?.size || 0) > 30000));
  if (!files.length) return skip("No invoice file attached");
  const vendor0 = vendorBy(ctx, em, fromName, subject);
  const text = `${subject} ${m.snippet || ""} ${files.map((f: any) => f.filename).join(" ")}`.toLowerCase();
  if (!vendor0 && !KEYWORDS.some((k) => text.includes(k))) return skip("Not about an invoice");
  let n = 0;
  for (const f of files.slice(0, 12)) {
    const att = await gget(tok, `/messages/${id}/attachments/${f.body.attachmentId}`);
    const b64 = b64fix(att.data);
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const mime = /pdf/i.test(f.mimeType) || /\.pdf$/i.test(f.filename) ? "application/pdf" : f.mimeType;
    const path = `${ib.id}/${id}/${f.filename.replace(/[^\w.\- ]/g, "_")}`;
    await admin.storage.from("invoices").upload(path, bytes, { contentType: mime, upsert: true });
    let invs: any[] = [], err: string | null = null;
    try { invs = await readFile(ctx, [{ b64, mime }], { from: fromRaw, subject, vendor: vendor0?.name }) }
    catch (e) {
      // the key or the account is the problem, not the file: stop, save nothing, so this mail is read again next time
      if ((e as any).fatal) throw e;
      err = String((e as Error).message || e).slice(0, 300);
    }
    if (!invs.length) invs = [{}];
    for (let i = 0; i < invs.length; i++) {
      const x = invs[i] || {};
      const v = vendorBy(ctx, em, x.vendor, fromName, subject) || vendor0;
      const row = { ...base, att_name: i ? `${f.filename}#${i + 1}` : f.filename, file_path: path, mime, read_error: err, ...(await invoiceFields(admin, ctx, x, v)) };
      const r = await admin.from("fin_invoices").upsert(row, { onConflict: "msg_id,att_name", ignoreDuplicates: true });
      if (r.error) throw new Error(r.error.message);
      n++;
    }
  }
  return n;
}

// what was read → the row's fields: vendor, dates, total, store, category, products, and whether it is already in the expenses
async function invoiceFields(admin: any, ctx: any, x: any, v: any) {
  const invNo = x.invoice_no ? String(x.invoice_no).trim().slice(0, 60) : null;
  let dup: number | null = null, dupExp: number | null = null, same = false;
  if (invNo && v) {
    const { data: d1 } = await admin.from("fin_invoices").select("id").eq("vendor_id", v.id).eq("invoice_no", invNo).neq("status", "discarded").limit(1);
    dup = d1?.[0]?.id ?? null;
    const { data: d2 } = await admin.from("fin_expenses").select("id,amount").eq("vendor", v.name).eq("invoice_no", invNo).order("id");
    dupExp = d2?.[0]?.id ?? null;
    // already in the expenses with the same total (an invoice split by category counts as its sum): nothing to review
    const sum = (d2 || []).reduce((a: number, e: any) => a + Number(e.amount), 0);
    same = dupExp != null && typeof x.total === "number" && Math.abs(sum - x.total) <= 0.02;
  }
  const okDate = (s: any) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
  return { status: same ? "approved" : "review",
    ...(same ? { expense_id: dupExp, decided_by: "auto: already recorded", decided_at: new Date().toISOString() } : {}),
    kind: KINDS.includes(x.kind) ? x.kind : "invoice", vendor_id: v?.id ?? null, vendor_guess: x.vendor ? String(x.vendor).slice(0, 120) : null,
    invoice_no: invNo, invoice_date: okDate(x.invoice_date), due_date: okDate(x.due_date),
    total: typeof x.total === "number" ? Math.round(x.total * 100) / 100 : null,
    store_code: ctx.stores.some((s: any) => s.code === x.store_code) ? x.store_code : null,
    category: CATS.includes(x.category) ? x.category : (v?.category || null),
    lines: Array.isArray(x.lines) ? x.lines.slice(0, 300) : null, summary: x.summary ? String(x.summary).slice(0, 300) : null,
    duplicate_of: dup, dup_expense_id: dupExp } as any;
}
function toB64(u: Uint8Array) { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s) }

// Claude reads the file(s) and returns the invoice(s) in them
async function readFile(ctx: any, files: { b64: string; mime: string }[], hint: { from: string; subject: string; vendor?: string; scan?: boolean }) {
  const blocks = files.map(({ b64, mime }) => mime === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64 } }
    : { type: "image", source: { type: "base64", media_type: mime, data: b64 } });
  const prompt = `${hint.scan ? `These are phone photos of one bill or receipt for Blazin' Hot Chicken (several photos are pages of the same document).
Taken by` : `This file came by e-mail to Blazin' Hot Chicken's accounts payable mailbox.
From:`} ${hint.from}

${hint.scan ? "Note from the person" : "Subject"}: ${hint.subject}
${hint.vendor ? `Registered vendor for this sender: ${hint.vendor}\n` : ""}
Our stores (code · name · address):
${ctx.stores.map((s: any) => `${s.code} · ${s.name} · ${s.address || ""}`).join("\n")}

Known vendors: ${ctx.vendors.map((v: any) => v.name).join(", ")}

Read every invoice, bill, receipt, estimate, statement or credit memo in the file. Answer ONLY with JSON:
{"invoices":[{"kind":"invoice|estimate|receipt|statement|credit|other","vendor":"who issued it (use the known vendor name when it is one of them)","invoice_no":"…","invoice_date":"YYYY-MM-DD","due_date":"YYYY-MM-DD or null","total":123.45,"store_code":"the store it is for, from the ship-to / service / delivery address, or null if none matches","category":"${CATS.join("|")}","summary":"one short line: what it is","lines":[{"item":"…","pack":"…","qty":1,"unit_price":1.23,"amount":1.23}]}]}
Rules: total is the amount to pay (negative for a credit). An estimate or quote is kind "estimate". A file with several separate invoices gives one entry each. Leave lines empty for utility and service bills. If the file is not a bill of any kind, return one entry with kind "other" and a summary.`;
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: Deno.env.get("INVOICE_MODEL") || "claude-haiku-5-5", max_tokens: 8000, messages: [{ role: "user", content: [...blocks, { type: "text", text: prompt }] }] }),
  });
  const d = await r.json();
  if (!r.ok) {
    const e: any = new Error("Claude: " + (d?.error?.message || r.status));
    if ([401, 402, 403, 429, 529].includes(r.status) || /credit balance/i.test(d?.error?.message || "")) e.fatal = true;
    throw e;
  }
  const t = (d.content || []).map((c: any) => c.text || "").join("");
  const j = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
  return Array.isArray(j.invoices) ? j.invoices : [];
}

// a push notification to the people who handle Finances when new invoices came in during this run
async function notifyNew(admin: any, url: string, t0: number) {
  try {
    const { data: fresh } = await admin.from("fin_invoices").select("vendor_id,vendor_guess,from_name").eq("status", "review").gte("created_at", new Date(t0).toISOString());
    if (!fresh?.length) return;
    const [{ data: vs }, { data: to }, { data: key }] = await Promise.all([
      admin.from("fin_vendors").select("id,name"), admin.rpc("fin_invoice_recipients"), admin.from("cron_keys").select("key").eq("name", "push").maybeSingle()]);
    if (!to?.length || !key) return;
    const names = [...new Set(fresh.map((r: any) => vs?.find((v: any) => v.id === r.vendor_id)?.name || r.vendor_guess || r.from_name))].slice(0, 4);
    const n = fresh.length;
    const msg = { title: n === 1 ? "New invoice to review" : `${n} new invoices to review`, body: names.join(", "), url: "/#fin/invoices" };
    await fetch(`${url}/functions/v1/task-push`, { method: "POST", headers: { "Content-Type": "application/json", "x-cron-key": key.key },
      body: JSON.stringify({ action: "notify", msgs: to.map((e: any) => ({ email: typeof e === "string" ? e : e.fin_invoice_recipients || e.email, ...msg })) }) });
  } catch (_) { /* a missed notification never stops the invoices */ }
}
