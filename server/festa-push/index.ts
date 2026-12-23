// Manda le notifiche di Ultimo Giro. La chiama solo il database, con un segreto condiviso.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const TESTI: Record<string, [string, string, number]> = {
  sfida: ["Nuova sfida per tutti", "Avete 3 minuti per rispondere.", 170],
  indovina: ["Chi l'ha scritto?", "Vota prima che scada il tempo.", 110],
  fregato: ["Ti hanno fregato", "Una missione contro di te è riuscita. Apri per vedere quale.", 1800],
  accusa: ["Ti hanno accusato", "Qualcuno dice che stai facendo una missione. Rispondi.", 1800],
  giuria: ["Serve il tuo voto", "Decidi se la missione è valida.", 170],
};

async function uguali(a: string, b: string) {
  const h = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([h(a), h(b)]);
  return x.reduce((d, v, i) => d | (v ^ y[i]), 0) === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const { data: k, error } = await db.from("festa_push_keys").select("secret,pub,priv").eq("id", 1).single();
  if (error || !k) return new Response(null, { status: 500 });
  if (!(await uguali(req.headers.get("x-festa-secret") ?? "", k.secret))) return new Response(null, { status: 401 });
  if (!k.pub) {
    const n = webpush.generateVAPIDKeys();
    await db.from("festa_push_keys").update({ pub: n.publicKey, priv: n.privateKey }).eq("id", 1).is("pub", null);
    return Response.json({ chiavi: "create" });
  }
  const j = await req.json().catch(() => null);
  const t = TESTI[j?.kind];
  if (!t || typeof j.code !== "string" || !Array.isArray(j.pids)) return new Response(null, { status: 400 });
  webpush.setVapidDetails("https://ercolanitommaso-cell.github.io/ultimo-giro/", k.pub, k.priv);
  const { data: righe } = await db.from("festa_push").select("pid,endpoint,p256dh,auth").eq("code", j.code).in("pid", j.pids.slice(0, 20));
  const esiti = await Promise.all((righe ?? []).map(async (r) => {
    try {
      await webpush.sendNotification({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } },
        JSON.stringify({ t: t[0], b: t[1], tag: j.kind }), { TTL: t[2], urgency: "high", timeout: 8000 });
      return 201;
    } catch (e) {
      const s = (e as { statusCode?: number }).statusCode ?? 0;
      if (s === 404 || s === 410) await db.from("festa_push").delete().eq("code", j.code).eq("pid", r.pid).eq("endpoint", r.endpoint);
      return s;
    }
  }));
  return Response.json({ esiti });
});
