// Cohort Feedback: a tiny feedback tracker on Cloudflare Workers + D1.
// Public:  GET /api/config, POST /api/feedback, GET /api/testimonials
// Owner:   GET /api/admin/responses, POST /api/admin/feature (Cloudflare Access, or the ADMIN_TOKEN password)
// Everything else is served from ./public.
import { notify } from "./notify.js";
import { validate, nextSlot, receiptId, toCsv, fieldsOf } from "./validate.js";
import { verifyAccess, verifyToken, ownerMode } from "./access.js";

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY", "content-security-policy": "default-src 'none'; frame-ancestors 'none'", ...extra } });

const DEFAULT_CONFIG = {
  title: "Feedback",
  intro: "Tell us how it went. It takes about a minute.",
  privacy: "",
  products: [{ id: "app", label: "The app", pages: [] }, { id: "website", label: "The website", pages: [] }],
};
const config = (env) => {
  try { return { ...DEFAULT_CONFIG, ...JSON.parse(env.FORM_CONFIG || "{}") }; } catch { return DEFAULT_CONFIG; }
};
const size = (env) => Math.max(1, parseInt(env.COHORT_SIZE || "20", 10) || 20);

async function status(env) {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM responses").first();
  const n = row ? row.n : 0;
  const s = size(env);
  // The cohort being filled now, and how many it already has.
  return { cohort: Math.floor(n / s) + 1, filled: n % s, size: s, total: n };
}

async function sha256(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// At most RATE_MAX submissions per RATE_WINDOW minutes from one client. The key
// is a hash of the IP with a secret salt and today's date, so it can't be reversed
// and changes every day. Old rows are dropped as we go.
// If HASH_SALT is missing or too short, use a random salt made when this Worker
// starts, never a fixed word that anyone could guess. The form keeps working;
// the limit is just looser, because each Worker instance has its own salt.
// Made on first use, not at start-up: Cloudflare refuses random values in the global scope when it deploys.
let fallbackSalt = null;
let warned = false;
function saltFor(env) {
  if (typeof env.HASH_SALT === "string" && env.HASH_SALT.length >= 16) return env.HASH_SALT;
  if (!warned) { warned = true; console.warn("HASH_SALT is not set (or shorter than 16 characters). Run: wrangler secret put HASH_SALT"); }
  return (fallbackSalt ??= crypto.randomUUID() + crypto.randomUUID());
}
async function clientKey(req, env, scope = "") {
  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  const day = new Date().toISOString().slice(0, 10);
  return scope + await sha256(`${ip}|${saltFor(env)}|${day}`);
}

async function limited(req, env) {
  const key = await clientKey(req, env);
  const now = Date.now(), win = (parseInt(env.RATE_WINDOW || "10", 10) || 10) * 60e3, max = parseInt(env.RATE_MAX || "5", 10) || 5;
  await env.DB.prepare("DELETE FROM hits WHERE at < ?").bind(now - 864e5).run();
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM hits WHERE key = ? AND at > ?").bind(key, now - win).first();
  if (row && row.n >= max) return true;
  await env.DB.prepare("INSERT INTO hits (key, at) VALUES (?, ?)").bind(key, now).run();
  return false;
}

function sameOrigin(req) {
  const origin = req.headers.get("origin");
  return !origin || origin === new URL(req.url).origin;
}

// Reads a request body, but stops (returns null) once it passes max bytes.
async function readCapped(req, max) {
  if (!req.body) return "";
  const reader = req.body.getReader(), chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { try { await reader.cancel(); } catch { /* already closed */ } return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(size); let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

async function submit(req, env, ctx) {
  if (!sameOrigin(req)) return json({ ok: false, errors: { form: "Send the form from this site." } }, 403);
  if (!(req.headers.get("content-type") || "").includes("application/json")) return json({ ok: false, errors: { form: "Send the form as JSON." } }, 415);
  // Refuse oversized bodies before reading them, so a huge request can't use up the Worker's memory.
  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > 12000) return json({ ok: false, errors: { form: "That is too long." } }, 413);
  const raw = await readCapped(req, 12000);
  if (raw === null || raw.length > 12000) return json({ ok: false, errors: { form: "That is too long." } }, 413);
  let input;
  try { input = JSON.parse(raw); } catch { return json({ ok: false, errors: { form: "Send the form as JSON." } }, 400); }
  const res = validate(input, config(env));
  if (res.spam) return json({ ok: true, id: "cf_received" }); // quietly drop bots
  if (!res.ok) return json(res, 422);
  if (await limited(req, env)) return json({ ok: false, errors: { form: "Thanks! You've sent a few already. Try again in a few minutes." } }, 429);

  const v = res.value, id = receiptId(), s = size(env), at = new Date().toISOString();
  await ensureExtra(env);
  // Cohort and position are worked out inside the INSERT, so two people
  // sending at the same moment can't get the same slot.
  await env.DB.prepare(`INSERT INTO responses (id, created_at, cohort, seq, role, product, page, page_other, rating, liked, change,
      legal_error, legal_ref, legal_source, device, lang, testimonial, display_name, display_title, extra)
    SELECT ?, ?, (COUNT(*) / ${s}) + 1, (COUNT(*) % ${s}) + 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM responses`)
    .bind(id, at, v.role, v.product, v.page, v.page_other, v.rating, v.liked, v.change,
      v.legal_error, v.legal_ref, v.legal_source, v.device, v.lang, v.testimonial, v.display_name, v.display_title, v.extra).run();
  const row = await env.DB.prepare("SELECT cohort, seq FROM responses WHERE id = ?").bind(id).first();
  const slot = row || nextSlot(0, s);
  // Tell the owner, after the answer is saved and without making the sender wait.
  const mail = notify(env, { id, cohort: slot.cohort, seq: slot.seq, size: s, rating: v.rating, role: v.role, product: v.product,
    page: v.page || v.page_other, legal_error: v.legal_error === 1, admin: `${new URL(req.url).origin}/admin` });
  if (ctx && ctx.waitUntil) ctx.waitUntil(mail);
  return json({ ok: true, id, cohort: slot.cohort, seq: slot.seq, size: s, complete: slot.seq === s });
}

const COLUMNS = ["id", "created_at", "cohort", "seq", "role", "product", "page", "page_other", "rating", "liked", "change",
  "legal_error", "legal_ref", "legal_source", "device", "lang", "testimonial", "display_name", "display_title", "featured", "extra"];

// Databases made before your own questions existed get the "extra" column the
// first time it is needed. Checked once per running copy of the Worker.
const extraReady = new WeakSet();
async function ensureExtra(env) {
  if (extraReady.has(env.DB)) return;
  const cols = (await env.DB.prepare("PRAGMA table_info(responses)").all()).results || [];
  if (!cols.some((c) => c.name === "extra")) {
    try { await env.DB.prepare("ALTER TABLE responses ADD COLUMN extra TEXT").run(); } catch (e) { if (!/duplicate column/i.test(String(e && e.message))) throw e; }
  }
  extraReady.add(env.DB);
}

// Owner check. With the password option, wrong guesses are counted per client:
// after 10 in 15 minutes every try is refused, the right password too, until the window
// passes. (Letting the right one through would tell a guesser when they had it.)
async function owner(req, env) {
  const mode = ownerMode(env);
  if (mode === "off") return { ok: false, status: 503, error: "The owner view is off. Set ADMIN_TOKEN, or ACCESS_TEAM_DOMAIN and ACCESS_AUD (see the README)." };
  if (mode === "access") return verifyAccess(req, env);
  const key = await clientKey(req, env, "admin:"), now = Date.now(), win = 15 * 60e3;
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM hits WHERE key = ? AND at > ?").bind(key, now - win).first();
  if (row && row.n >= 10) return { ok: false, status: 429, error: "Too many wrong tries. Wait 15 minutes." };
  const who = await verifyToken(req, env);
  if (!who.ok && req.headers.get("authorization")) await env.DB.prepare("INSERT INTO hits (key, at) VALUES (?, ?)").bind(key, now).run();
  return who;
}

async function adminList(req, env, url) {
  await ensureExtra(env);
  const where = [], args = [];
  const cohort = parseInt(url.searchParams.get("cohort") || "", 10);
  if (cohort > 0) { where.push("cohort = ?"); args.push(cohort); }
  const rows = (await env.DB.prepare(`SELECT ${COLUMNS.join(", ")} FROM responses ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC LIMIT 5000`).bind(...args).all()).results || [];
  if (url.searchParams.get("format") === "csv") {
    // One CSV column per question of your own, named x_<id>.
    const own = fieldsOf(config(env)).map((f) => f.id);
    const flat = rows.map((r) => { let x = {}; try { x = JSON.parse(r.extra || "{}") || {}; } catch { /* keep empty */ } const o = { ...r }; delete o.extra; for (const k of own) o[`x_${k}`] = x[k]; return o; });
    const cols = [...COLUMNS.filter((c) => c !== "extra"), ...own.map((k) => `x_${k}`)];
    return new Response(toCsv(flat, cols), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="feedback${cohort > 0 ? "-cohort-" + cohort : ""}.csv"`, "cache-control": "no-store" } });
  }
  const cohorts = (await env.DB.prepare("SELECT cohort, COUNT(*) AS n, ROUND(AVG(rating), 2) AS avg, SUM(testimonial) AS quotes, MIN(created_at) AS started, MAX(created_at) AS last FROM responses GROUP BY cohort ORDER BY cohort DESC").all()).results || [];
  return json({ ok: true, mode: ownerMode(env), status: await status(env), cohorts, rows, config: config(env) });
}

async function feature(req, env) {
  if (!sameOrigin(req)) return json({ ok: false }, 403);
  let b; try { b = await req.json(); } catch { return json({ ok: false }, 400); }
  if (!b || !/^cf_[a-z2-9]{8}$/.test(String(b.id))) return json({ ok: false }, 400);
  await env.DB.prepare("UPDATE responses SET featured = ? WHERE id = ? AND testimonial = 1").bind(b.featured ? 1 : 0, b.id).run();
  return json({ ok: true });
}

// Testimonials the owner has featured, from people who said yes. No IDs, no dates beyond the month.
async function testimonials(env, url) {
  const product = url.searchParams.get("product");
  const rows = (await env.DB.prepare(`SELECT display_name, display_title, role, product, rating, liked, substr(created_at, 1, 7) AS month
      FROM responses WHERE testimonial = 1 AND featured = 1 ${product ? "AND product = ?" : ""} ORDER BY created_at DESC LIMIT 50`)
    .bind(...(product ? [product] : [])).all()).results || [];
  return json({ ok: true, testimonials: rows.map((r) => ({ ...r, display_name: r.display_name || "Anonymous" })) }, 200, { "access-control-allow-origin": "*", "cache-control": "public, max-age=300" });
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    try {
      if (url.pathname === "/api/config" && req.method === "GET") return json({ ok: true, config: config(env), status: await status(env) });
      if (url.pathname === "/api/feedback" && req.method === "POST") return await submit(req, env, ctx);
      if (url.pathname === "/api/testimonials" && req.method === "GET") return await testimonials(env, url);
      if (url.pathname.startsWith("/api/admin/")) {
        const who = await owner(req, env);
        if (!who.ok) return json({ ok: false, error: who.error, mode: ownerMode(env) }, who.status);
        if (url.pathname === "/api/admin/responses" && req.method === "GET") return await adminList(req, env, url);
        if (url.pathname === "/api/admin/feature" && req.method === "POST") return await feature(req, env);
      }
      if (url.pathname.startsWith("/api/")) return json({ ok: false, error: "Not found" }, 404);
      return env.ASSETS.fetch(req);
    } catch (e) {
      return json({ ok: false, errors: { form: "Something went wrong on our side. Please try again." } }, 500);
    }
  },
};
