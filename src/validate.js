// Pure functions: validating a submission and working out cohorts.
// No network, no database, so they are easy to test.

export const ROLES = ["user", "developer", "lawyer", "business", "anonymous"];
export const DEVICES = ["phone", "tablet", "computer", "both"];
export const LIMITS = { short: 120, long: 2000, url: 500 };
export const FIELD_TYPES = ["text", "long", "choice", "yesno", "scale", "number"];
const FIELD_ID = /^[a-z][a-z0-9_]{1,30}$/;

// Your own questions from FORM_CONFIG.fields, kept only if they are well formed.
export function fieldsOf(config) {
  return (Array.isArray(config.fields) ? config.fields : []).filter((f) => f && FIELD_ID.test(f.id) && FIELD_TYPES.includes(f.type) && f.label
    && (f.type !== "choice" || (Array.isArray(f.options) && f.options.length))).slice(0, 20);
}

// Answers to your own questions: { ok, value (JSON text or null), errors }.
export function validateExtra(input, config, product) {
  const errors = {}, out = {};
  const given = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  for (const f of fieldsOf(config)) {
    if (Array.isArray(f.products) && f.products.length && !f.products.includes(product)) continue;
    const raw = Object.prototype.hasOwnProperty.call(given, f.id) ? given[f.id] : undefined; // never read inherited names like "constructor"
    let v = null;
    if (f.type === "text") v = clean(raw, LIMITS.short);
    else if (f.type === "long") v = clean(raw, LIMITS.long);
    else if (f.type === "choice") v = f.options.map(String).includes(String(raw)) ? String(raw) : null;
    else if (f.type === "yesno") v = raw === "yes" || raw === "no" ? raw : null;
    else if (f.type === "scale") { const n = Number(raw); v = Number.isInteger(n) && n >= 1 && n <= 5 ? n : null; }
    else if (f.type === "number") {
      const n = raw === "" || raw === null || raw === undefined ? NaN : Number(raw);
      const lo = Number.isFinite(f.min) ? f.min : -1e9, hi = Number.isFinite(f.max) ? f.max : 1e9;
      v = Number.isFinite(n) && n >= lo && n <= hi ? n : null;
      if (v === null && !Number.isNaN(n)) errors[`x_${f.id}`] = `Enter a number from ${lo} to ${hi}.`;
    }
    if (v === null && f.required && !errors[`x_${f.id}`]) errors[`x_${f.id}`] = f.type === "choice" || f.type === "yesno" || f.type === "scale" ? "Choose an answer." : "Please answer this question.";
    if (v !== null) out[f.id] = v;
  }
  return { errors, value: Object.keys(out).length ? JSON.stringify(out) : null };
}

const clean = (v, max) => {
  if (v === undefined || v === null) return null;
  const s = String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/[‪-‮⁦-⁩]/g, "").trim();
  return s ? s.slice(0, max) : null;
};
const bool = (v) => v === true || v === "yes" || v === "true" || v === 1 || v === "1";

// Returns { ok: true, value } or { ok: false, errors: { field: message } }.
export function validate(input, config) {
  const errors = {};
  const v = {};
  if (!input || typeof input !== "object") return { ok: false, errors: { form: "Send the form as JSON." } };
  if (clean(input.website, 50)) return { ok: false, errors: { form: "Spam check failed." }, spam: true }; // honeypot

  v.role = ROLES.includes(input.role) ? input.role : null;
  if (!v.role) errors.role = "Choose who you are.";

  const product = (config.products || []).find((p) => p.id === input.product);
  v.product = product ? product.id : null;
  if (!v.product) errors.product = "Choose what you reviewed.";

  v.page = null; v.page_other = null;
  if (product && input.page) {
    if (input.page === "other") { v.page = "other"; v.page_other = clean(input.page_other, LIMITS.short); }
    else if ((product.pages || []).some((p) => p.id === input.page)) v.page = input.page;
    else errors.page = "Choose a page from the list.";
  }

  const r = Number(input.rating);
  v.rating = Number.isInteger(r) && r >= 1 && r <= 5 ? r : null;
  if (!v.rating) errors.rating = "Choose a rating from 1 to 5.";

  v.liked = clean(input.liked, LIMITS.long);
  v.change = clean(input.change, LIMITS.long);

  v.legal_error = null; v.legal_ref = null; v.legal_source = null;
  if (v.role === "lawyer" && input.legal_error !== undefined && input.legal_error !== null && input.legal_error !== "") {
    v.legal_error = bool(input.legal_error) ? 1 : 0;
    if (v.legal_error) {
      v.legal_ref = clean(input.legal_ref, LIMITS.short);
      const src = clean(input.legal_source, LIMITS.url);
      if (src) {
        let ok = false;
        try { ok = new URL(src).protocol === "https:"; } catch { ok = false; }
        if (ok) v.legal_source = src; else errors.legal_source = "Use a full https:// link to the official source.";
      }
      if (!v.legal_ref) errors.legal_ref = "Name the law or section.";
    }
  }

  v.device = DEVICES.includes(input.device) ? input.device : null;
  v.lang = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$/.test(String(input.lang || "")) ? String(input.lang) : null;

  if (input.testimonial === undefined || input.testimonial === null || input.testimonial === "") errors.testimonial = "Say whether we may quote you.";
  v.testimonial = bool(input.testimonial) ? 1 : 0;
  v.display_name = v.testimonial ? clean(input.display_name, 80) : null;
  v.display_title = v.testimonial ? clean(input.display_title, 80) : null;

  const extra = validateExtra(input.extra, config, v.product);
  Object.assign(errors, extra.errors);
  v.extra = extra.value;

  if (!bool(input.consent)) errors.consent = "Please agree to us storing your answers, or close the form.";

  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: v };
}

// Cohort and position for the next response, given how many exist already.
export function nextSlot(count, size) {
  const n = Math.max(0, Math.floor(count)), s = Math.max(1, Math.floor(size));
  return { cohort: Math.floor(n / s) + 1, seq: (n % s) + 1 };
}

// Short, unguessable receipt ID. The alphabet has exactly 32 letters, so the
// low 5 bits of each random byte pick one with no bias.
export function receiptId(bytes = crypto.getRandomValues(new Uint8Array(8))) {
  const abc = "abcdefghijkmnpqrstuvwxyz23456789";
  return "cf_" + [...bytes].map((b) => abc[b & 31]).join("");
}

// CSV with every value quoted; cells that could run as formulas in a
// spreadsheet are prefixed with a quote mark.
export function toCsv(rows, columns) {
  const cell = (x) => {
    let s = x === null || x === undefined ? "" : String(x);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return `"${s.replace(/"/g, '""')}"`;
  };
  return [columns.map(cell).join(","), ...rows.map((r) => columns.map((c) => cell(r[c])).join(","))].join("\r\n") + "\r\n";
}
