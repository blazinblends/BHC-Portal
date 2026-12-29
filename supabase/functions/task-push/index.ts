// task-push: sends task reminders to phones (web push).
//   { action: "send" } + x-cron-key  → every 5 minutes: whatever push_due() says
//   { action: "test" } + user token  → one test notification to the signed-in person's phones
//   { action: "notify", msgs } + x-cron-key → send these messages (used by invoice-inbox)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";
import webpush from "npm:web-push@3.6.7";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-key" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const body = await req.json().catch(() => ({}));
    const cronKey = req.headers.get("x-cron-key");
    let cron = false, email = "";
    if (cronKey) { const { data: k } = await admin.from("cron_keys").select("name").eq("key", cronKey).maybeSingle(); cron = k?.name === "push" }
    if (!cron) {
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await admin.auth.getUser(token);
      email = (u?.user?.email || "").toLowerCase();
      if (!email) return json({ error: "Sign in first." }, 401);
    }
    const { data: cfg } = await admin.from("push_config").select("*").eq("id", 1).single();
    webpush.setVapidDetails(cfg.subject, cfg.public_key, cfg.private_key);

    let msgs: { email: string; title: string; body: string; url: string }[] = [];
    if (cron && body.action === "send") {
      const { data, error } = await admin.rpc("push_due"); if (error) throw error;
      msgs = data || [];
    } else if (cron && body.action === "notify" && Array.isArray(body.msgs)) {
      // other jobs (new invoices) hand over ready messages
      msgs = body.msgs.filter((m: any) => m?.email && m?.title).slice(0, 50);
    } else if (!cron && body.action === "test") {
      msgs = [{ email, title: "Reminders are on", body: "This phone will get your BHC task reminders.", url: "/" }];
    } else return json({ error: "Unknown action." }, 400);
    if (!msgs.length) return json({ sent: 0 });

    const emails = [...new Set(msgs.map((m) => m.email))];
    const { data: subs } = await admin.from("push_subs").select("*").in("email", emails);
    let sent = 0, gone = 0;
    for (const m of msgs) {
      for (const s of (subs || []).filter((x: any) => x.email === m.email)) {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            JSON.stringify({ title: m.title, body: m.body, url: m.url }), { TTL: 12 * 3600 });
          sent++;
        } catch (e: any) {
          if (e?.statusCode === 404 || e?.statusCode === 410) { await admin.from("push_subs").delete().eq("endpoint", s.endpoint); gone++ }
        }
      }
    }
    return json({ messages: msgs.length, sent, gone });
  } catch (e) { return json({ error: (e as Error).message }, 500) }
});
