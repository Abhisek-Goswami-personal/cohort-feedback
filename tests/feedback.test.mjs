import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { validate, nextSlot, receiptId, toCsv } from "../src/validate.js";
import worker from "../src/worker.js";

const CONFIG = { products: [{ id: "app", label: "App", pages: [{ id: "report", label: "Report" }] }, { id: "website", label: "Website", pages: [] }] };
const good = { role: "user", product: "app", page: "report", rating: 4, testimonial: "no", consent: true };

test("a complete answer passes", () => {
  const r = validate(good, CONFIG);
  assert.equal(r.ok, true);
  assert.equal(r.value.rating, 4);
  assert.equal(r.value.testimonial, 0);
});

test("required fields are named when missing", () => {
  const r = validate({}, CONFIG);
  assert.equal(r.ok, false);
  for (const k of ["role", "product", "rating", "testimonial", "consent"]) assert.ok(r.errors[k], k);
});

test("ratings outside 1 to 5 and unknown products are refused", () => {
  assert.equal(validate({ ...good, rating: 6 }, CONFIG).ok, false);
  assert.equal(validate({ ...good, rating: 2.5 }, CONFIG).ok, false);
  assert.equal(validate({ ...good, product: "evil" }, CONFIG).ok, false);
  assert.equal(validate({ ...good, page: "nope" }, CONFIG).ok, false);
});

test("lawyers can report a legal error; only https sources are kept", () => {
  const ok = validate({ ...good, role: "lawyer", legal_error: "yes", legal_ref: "BNS 79", legal_source: "https://indiacode.nic.in/x" }, CONFIG);
  assert.equal(ok.ok, true);
  assert.equal(ok.value.legal_error, 1);
  const bad = validate({ ...good, role: "lawyer", legal_error: "yes", legal_ref: "BNS 79", legal_source: "javascript:alert(1)" }, CONFIG);
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.legal_source);
  const user = validate({ ...good, legal_error: "yes", legal_ref: "x" }, CONFIG);
  assert.equal(user.value.legal_error, null, "only lawyers are asked");
});

test("testimonial names are kept only with consent to quote", () => {
  assert.equal(validate({ ...good, display_name: "Asha" }, CONFIG).value.display_name, null);
  assert.equal(validate({ ...good, testimonial: "yes", display_name: "Asha" }, CONFIG).value.display_name, "Asha");
});

test("text is trimmed, capped and stripped of control and bidi characters", () => {
  const r = validate({ ...good, liked: "  hi\u0000‮there  " + "x".repeat(5000) }, CONFIG);
  assert.ok(r.value.liked.startsWith("hithere"));
  assert.equal(r.value.liked.length, 2000);
});

test("the honeypot flags bots", () => {
  assert.equal(validate({ ...good, website: "spam.example" }, CONFIG).spam, true);
});

test("cohorts of 20: response 21 starts cohort 2", () => {
  assert.deepEqual(nextSlot(0, 20), { cohort: 1, seq: 1 });
  assert.deepEqual(nextSlot(19, 20), { cohort: 1, seq: 20 });
  assert.deepEqual(nextSlot(20, 20), { cohort: 2, seq: 1 });
  assert.deepEqual(nextSlot(45, 20), { cohort: 3, seq: 6 });
});

test("receipt IDs look right and differ", () => {
  const a = receiptId(), b = receiptId();
  assert.match(a, /^cf_[a-z2-9]{8}$/);
  assert.notEqual(a, b);
});

test("CSV quotes everything and defuses spreadsheet formulas", () => {
  const csv = toCsv([{ a: '=HYPERLINK("x")', b: 'say "hi"' }], ["a", "b"]);
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(csv.includes(`"say ""hi"""`));
});

// --- The Worker against a real SQLite database shaped like D1 ---------------
function d1() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8"));
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => db.prepare(sql).run(...args),
  });
  return { prepare: (sql) => stmt(sql) };
}
const env = (extra = {}) => ({ DB: d1(), COHORT_SIZE: "20", RATE_MAX: "100", HASH_SALT: "t", FORM_CONFIG: JSON.stringify(CONFIG), ASSETS: { fetch: () => new Response("asset") }, ...extra });
const post = (e, body, headers = {}) => worker.fetch(new Request("https://fb.test/api/feedback", { method: "POST", headers: { "content-type": "application/json", origin: "https://fb.test", ...headers }, body: JSON.stringify(body) }), e);

test("41 answers fill cohort 1 and 2 and start cohort 3", async () => {
  const e = env();
  let last;
  for (let i = 0; i < 41; i++) last = await (await post(e, good)).json();
  assert.equal(last.ok, true);
  assert.equal(last.cohort, 3);
  assert.equal(last.seq, 1);
  const st = await (await worker.fetch(new Request("https://fb.test/api/config"), e)).json();
  assert.deepEqual([st.status.cohort, st.status.filled, st.status.total], [3, 1, 41]);
});

test("the 20th answer says the cohort is complete", async () => {
  const e = env();
  let r;
  for (let i = 0; i < 20; i++) r = await (await post(e, good)).json();
  assert.equal(r.complete, true);
});

test("other sites can't post, and bad input gets 422", async () => {
  const e = env();
  assert.equal((await post(e, good, { origin: "https://evil.test" })).status, 403);
  assert.equal((await post(e, { ...good, rating: 9 })).status, 422);
});

test("rate limit kicks in", async () => {
  const e = env({ RATE_MAX: "2" });
  assert.equal((await post(e, good)).status, 200);
  assert.equal((await post(e, good)).status, 200);
  assert.equal((await post(e, good)).status, 429);
});

test("owner API is off without Access settings, and refuses missing tokens with them", async () => {
  const off = await worker.fetch(new Request("https://fb.test/api/admin/responses"), env());
  assert.equal(off.status, 503);
  const on = await worker.fetch(new Request("https://fb.test/api/admin/responses"), env({ ACCESS_TEAM_DOMAIN: "x.cloudflareaccess.com", ACCESS_AUD: "aud" }));
  assert.equal(on.status, 401);
  const forged = await worker.fetch(new Request("https://fb.test/api/admin/responses", { headers: { "cf-access-jwt-assertion": "a.b.c" } }), env({ ACCESS_TEAM_DOMAIN: "x.cloudflareaccess.com", ACCESS_AUD: "aud" }));
  assert.equal(forged.status, 403);
});

test("password option: right token opens, wrong ones are counted, and after 10 every try is refused", async () => {
  const T = "x".repeat(40);
  const e = env({ ADMIN_TOKEN: T });
  const get = (t) => worker.fetch(new Request("https://fb.test/api/admin/responses", { headers: t ? { authorization: `Bearer ${t}` } : {} }), e);
  const none = await get();
  assert.equal(none.status, 401);
  assert.equal((await none.json()).mode, "token");
  const ok = await get(T);
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).mode, "token", "the owner page needs the mode to show Sign out");
  for (let i = 0; i < 10; i++) assert.equal((await get("wrong")).status, 401);
  assert.equal((await get("wrong")).status, 429, "more guesses are refused after 10 wrong tries");
  assert.equal((await get(T)).status, 429, "the right password is refused too while locked, so a guesser learns nothing");
});

test("a short ADMIN_TOKEN doesn't switch the owner view on", async () => {
  const r = await worker.fetch(new Request("https://fb.test/api/admin/responses", { headers: { authorization: "Bearer short" } }), env({ ADMIN_TOKEN: "short" }));
  assert.equal(r.status, 503);
});

test("public testimonials show only featured, consented answers", async () => {
  const e = env();
  await post(e, { ...good, testimonial: "yes", display_name: "Asha", liked: "Clear" });
  await post(e, { ...good, testimonial: "no", liked: "Private" });
  let t = await (await worker.fetch(new Request("https://fb.test/api/testimonials"), e)).json();
  assert.equal(t.testimonials.length, 0, "nothing until featured");
  await e.DB.prepare("UPDATE responses SET featured = 1").run();
  t = await (await worker.fetch(new Request("https://fb.test/api/testimonials"), e)).json();
  assert.equal(t.testimonials.length, 1);
  assert.equal(t.testimonials[0].display_name, "Asha");
  assert.equal(t.testimonials[0].id, undefined, "no receipt IDs in public");
});

// ---------- Your own questions (FORM_CONFIG.fields) ----------
import { validateExtra, fieldsOf } from "../src/validate.js";
const OWN = { ...CONFIG, fields: [
  { id: "found_us", label: "How did you hear about us?", type: "choice", options: ["A friend", "LinkedIn", "Search"], required: true },
  { id: "would_pay", label: "Would you recommend it?", type: "yesno" },
  { id: "team_size", label: "Team size", type: "number", min: 1, max: 500 },
  { id: "app_only", label: "Only for the app", type: "text", products: ["app"] },
  { id: "Bad-ID", label: "Ignored", type: "text" },
  { id: "nochoice", label: "Ignored too", type: "choice" },
] };

test("own questions: badly formed ones are ignored", () => {
  assert.deepEqual(fieldsOf(OWN).map((f) => f.id), ["found_us", "would_pay", "team_size", "app_only"]);
});

test("own questions: required, options, numbers and product scope are checked", () => {
  assert.ok(validateExtra({}, OWN, "app").errors.x_found_us);
  assert.ok(validateExtra({ found_us: "A billboard" }, OWN, "app").errors.x_found_us);
  assert.ok(validateExtra({ found_us: "A friend", team_size: 9999 }, OWN, "app").errors.x_team_size);
  const ok = validateExtra({ found_us: "LinkedIn", would_pay: "yes", team_size: "12", app_only: " hi ", junk: "x" }, OWN, "app");
  assert.deepEqual(ok.errors, {});
  assert.deepEqual(JSON.parse(ok.value), { found_us: "LinkedIn", would_pay: "yes", team_size: 12, app_only: "hi" });
  assert.equal(JSON.parse(validateExtra({ found_us: "Search", app_only: "x" }, OWN, "website").value).app_only, undefined, "app-only question is skipped for the website");
});

test("own questions are saved, shown to the owner and exported as x_ columns", async () => {
  const e = env({ FORM_CONFIG: JSON.stringify(OWN), ADMIN_TOKEN: "t".repeat(32) });
  const bad = await post(e, good);
  assert.equal(bad.status, 422);
  const r = await (await post(e, { ...good, extra: { found_us: "A friend", team_size: 3 } })).json();
  assert.equal(r.ok, true);
  const auth = { authorization: "Bearer " + "t".repeat(32) };
  const list = await (await worker.fetch(new Request("https://fb.test/api/admin/responses", { headers: auth }), e)).json();
  assert.deepEqual(JSON.parse(list.rows[0].extra), { found_us: "A friend", team_size: 3 });
  const csv = await (await worker.fetch(new Request("https://fb.test/api/admin/responses?format=csv", { headers: auth }), e)).text();
  assert.ok(csv.split("\r\n")[0].endsWith('"x_found_us","x_would_pay","x_team_size","x_app_only"'));
  assert.ok(csv.includes('"A friend"'));
});

test("a database made before own questions gets the extra column by itself", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8").replace("DEFAULT 0,", "DEFAULT 0").replace(/^\s*extra\s+TEXT.*$/m, ""));
  assert.ok(!db.prepare("PRAGMA table_info(responses)").all().some((c) => c.name === "extra"));
  const stmt = (sql, args = []) => ({ bind: (...a) => stmt(sql, a), first: async () => db.prepare(sql).get(...args) ?? null, all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => db.prepare(sql).run(...args) });
  const e = env({ DB: { prepare: (s) => stmt(s) }, FORM_CONFIG: JSON.stringify(OWN) });
  const r = await (await post(e, { ...good, extra: { found_us: "Search" } })).json();
  assert.equal(r.ok, true);
  assert.ok(db.prepare("PRAGMA table_info(responses)").all().some((c) => c.name === "extra"));
});

test("own questions named like built-in object properties stay empty unless answered", () => {
  const c = { ...CONFIG, fields: [{ id: "constructor", label: "C", type: "text" }, { id: "tostring", label: "T", type: "long" }] };
  assert.equal(validateExtra({}, c, "app").value, null);
  assert.deepEqual(JSON.parse(validateExtra({ constructor: "yes" }, c, "app").value), { constructor: "yes" });
});

test("Sign out sits in the header, not in the toolbar that hides while there are no responses", () => {
  const html = readFileSync(new URL("../public/admin.html", import.meta.url), "utf8");
  const tools = html.slice(html.indexOf('id="tools"'), html.indexOf("</section>", html.indexOf('id="tools"')));
  const header = html.slice(html.indexOf('<header class="top">'), html.indexOf("</header>"));
  assert.ok(header.includes('id="logout"'), "Sign out is in the header");
  assert.ok(!tools.includes('id="logout"'), "Sign out is not inside the toolbar");
});

// Owner emails
import { notify, notifyText, notifyMime } from "../src/notify.js";
function fakeDb() {
  const hits = [];
  return {
    hits,
    prepare(sql) {
      return { bind(...a) { return {
        first: async () => ({ n: hits.filter((h) => h > a[0]).length }),
        run: async () => { if (/INSERT/.test(sql)) hits.push(a[0]); },
      }; } };
    },
  };
}
class FakeEmail { constructor(from, to, raw) { Object.assign(this, { from, to, raw }); } }
const info = { id: "cf_1", cohort: 1, seq: 3, size: 20, rating: 4, role: "user", product: "app", page: "report", legal_error: false, admin: "https://feedback.example/admin" };

test("owner email: numbers only, never written answers", () => {
  const { subject, text } = notifyText({ ...info, liked: "secret words", display_name: "Asha" });
  assert.equal(subject, "New feedback: 4/5, cohort 1 (3 of 20)");
  // The owner-view link must appear as its own whole word, not just somewhere inside the text.
  assert.ok(text.split(/\s+/).some((word) => word === info.admin), text);
  assert.ok(!text.includes("secret words") && !text.includes("Asha"));
  assert.match(notifyText({ ...info, seq: 20 }).subject, /Cohort 1 is complete/);
  assert.match(notifyText({ ...info, legal_error: true }).text, /possible legal error/);
});

test("owner email: no header injection", () => {
  const { subject, text } = notifyText({ ...info, role: "user\r\nBcc: evil@example.com" });
  const mime = notifyMime({ from: "feedback@example.com", to: "me@example.com", subject, text, id: "x\r\nBcc: y" });
  assert.ok(!/\r\nBcc:/i.test(mime), mime);
});

test("owner email: off until set up, then sent, and capped per hour", async () => {
  const sent = [], NOTIFY = { send: async (m) => sent.push(m) };
  assert.equal(await notify({ DB: fakeDb() }, info, FakeEmail), "off");
  assert.equal(await notify({ DB: fakeDb(), NOTIFY, NOTIFY_FROM: "feedback@example.com", NOTIFY_TO: "not an address" }, info, FakeEmail), "off");
  const env = { DB: fakeDb(), NOTIFY, NOTIFY_FROM: "feedback@example.com", NOTIFY_TO: "me@example.com", NOTIFY_MAX: "2" };
  assert.equal(await notify(env, info, FakeEmail), "sent");
  assert.equal(await notify(env, info, FakeEmail), "sent");
  assert.equal(await notify(env, info, FakeEmail), "capped");
  assert.equal(await notify(env, { ...info, seq: 20 }, FakeEmail), "sent", "a full cohort is always told");
  assert.equal(sent.length, 3);
  assert.equal(sent[0].to, "me@example.com");
  assert.equal(await notify({ ...env, NOTIFY: { send: async () => { throw new Error("down"); } } }, { ...info, seq: 20 }, FakeEmail), "failed");
});

test("form: oversized bodies are refused before they are read", async () => {
  const big = JSON.stringify({ role: "user", liked: "x".repeat(20000) });
  const byHeader = await worker.fetch(new Request("https://fb.test/api/feedback", { method: "POST", headers: { "content-type": "application/json", origin: "https://fb.test", "content-length": String(big.length) }, body: big }), env());
  assert.equal(byHeader.status, 413);
  const streamed = new Request("https://fb.test/api/feedback", { method: "POST", headers: { "content-type": "application/json", origin: "https://fb.test" }, body: new Blob([big]).stream(), duplex: "half" });
  assert.equal((await worker.fetch(streamed, env())).status, 413);
  const ok = await post(env(), { role: "user", product: "app", rating: 4, consent: true });
  assert.ok([200, 422].includes(ok.status), `normal sized body still read (status ${ok.status})`);
});

test("rate limit still works with no HASH_SALT (a random salt is used, never a fixed word)", async () => {
  const e = env({ HASH_SALT: undefined, RATE_MAX: "1" });
  const ok = good;
  assert.notEqual((await post(e, ok)).status, 429);
  assert.equal((await post(e, ok)).status, 429);
  const short = env({ HASH_SALT: "short", RATE_MAX: "1" });
  assert.notEqual((await post(short, ok)).status, 429);
  assert.equal((await post(short, ok)).status, 429);
});

test("loading the Worker makes no random values (Cloudflare refuses that in the global scope when it deploys)", async () => {
  const real = crypto.randomUUID;
  crypto.randomUUID = () => { throw new Error("random value made at start-up"); };
  try { await import("../src/worker.js?cold-start"); } finally { crypto.randomUUID = real; }
});
