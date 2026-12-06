// Cohort Feedback form. Plain JavaScript, no libraries, nothing sent until "Send".
const $ = (id) => document.getElementById(id);
const form = $("form");
let cfg = null;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const val = (name) => (form.querySelector(`[name="${name}"]:checked`) || form.elements[name] || {}).value || "";

function showCohort(st) {
  if (!st) return;
  $("cohort").hidden = false;
  $("cohort-text").textContent = `Cohort ${st.cohort} · ${st.filled} of ${st.size} responses`;
  $("meter").hidden = false;
  requestAnimationFrame(() => { $("meter-fill").style.width = `${Math.round((st.filled / st.size) * 100)}%`; });
}

function pages() {
  const p = (cfg.products || []).find((x) => x.id === val("product"));
  const list = p ? p.pages || [] : [];
  $("page-wrap").hidden = !p || !list.length;
  $("page").innerHTML = `<option value="">Choose a part (optional)</option>${list.map((x) => `<option value="${esc(x.id)}">${esc(x.label)}</option>`).join("")}<option value="other">Something else</option>`;
  $("page_other").hidden = true;
}

function sync() {
  $("legal").hidden = val("role") !== "lawyer";
  $("legal-more").hidden = $("legal").hidden || val("legal_error") !== "yes";
  $("quote-more").hidden = val("testimonial") !== "yes";
  $("page_other").hidden = $("page").value !== "other";
}

function clearErrors() {
  form.querySelectorAll("[data-err]").forEach((e) => { e.hidden = true; e.textContent = ""; });
  form.querySelectorAll(".group.bad").forEach((g) => g.classList.remove("bad"));
}

function showErrors(errors) {
  let first = null;
  for (const [k, msg] of Object.entries(errors || {})) {
    const el = form.querySelector(`[data-err="${k}"]`) || form.querySelector('[data-err="form"]');
    el.textContent = msg; el.hidden = false;
    const g = el.closest(".group");
    if (g) { g.classList.add("bad"); first = first || g; }
  }
  (first || form.querySelector('[data-err="form"]')).scrollIntoView({ behavior: "smooth", block: "center" });
  const focus = first && first.querySelector("input,select,textarea");
  if (focus) focus.focus({ preventScroll: true });
}

async function init() {
  try {
    const r = await fetch("/api/config");
    const data = await r.json();
    cfg = data.config;
    showCohort(data.status);
  } catch {
    cfg = { products: [{ id: "app", label: "The app", pages: [] }, { id: "website", label: "The website", pages: [] }] };
  }
  if (cfg.title) { $("title").textContent = cfg.title; document.title = cfg.title; }
  if (cfg.intro) $("intro").textContent = cfg.intro;
  if (cfg.privacy) $("privacy-text").textContent = cfg.privacy;
  // Optional link to a full privacy notice (FORM_CONFIG.privacy_url, https only).
  if (/^https:\/\//.test(cfg.privacy_url || "")) {
    const a = Object.assign(document.createElement("a"), { href: cfg.privacy_url, target: "_blank", rel: "noopener noreferrer", textContent: cfg.privacy_link || "Privacy notice" });
    $("privacy-text").append(" ", a);
  }
  $("products").innerHTML = cfg.products.map((p) => `<label><input type="radio" name="product" value="${esc(p.id)}"><span>${esc(p.label)}</span></label>`).join("");

  // Links can pre-fill what was reviewed: ?product=app&page=report
  const q = new URLSearchParams(location.search);
  const prod = q.get("product"), page = q.get("page");
  const pin = prod && form.querySelector(`[name="product"][value="${CSS.escape(prod)}"]`);
  if (pin) { pin.checked = true; pages(); if (page && [...$("page").options].some((o) => o.value === page)) $("page").value = page; }
  sync();
}

form.addEventListener("change", (e) => {
  if (e.target.name === "product") pages();
  sync();
  const g = e.target.closest(".group.bad");
  if (g) { g.classList.remove("bad"); g.querySelectorAll("[data-err]").forEach((x) => (x.hidden = true)); }
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  clearErrors();
  const body = {
    role: val("role"), product: val("product"), page: $("page").value || null, page_other: $("page_other").value,
    rating: Number(val("rating")) || null, liked: $("liked").value, change: $("change").value,
    legal_error: val("role") === "lawyer" ? val("legal_error") || null : null, legal_ref: $("legal_ref").value, legal_source: $("legal_source").value,
    device: val("device") || null, lang: navigator.language || null,
    testimonial: val("testimonial") || null, display_name: $("display_name").value, display_title: $("display_title").value,
    consent: $("consent").checked, website: $("website").value,
  };
  $("send").disabled = true; $("send").textContent = "Sending…";
  try {
    const r = await fetch("/api/feedback", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await r.json();
    if (!data.ok) { showErrors(data.errors); return; }
    form.hidden = true;
    $("receipt").textContent = data.id;
    $("done-text").textContent = data.cohort
      ? (data.complete ? `You completed cohort ${data.cohort}. The next one starts now.` : `You are response ${data.seq} of ${data.size} in cohort ${data.cohort}.`)
      : "Your feedback is in.";
    $("done").hidden = false; $("done").focus();
    if (data.cohort) showCohort({ cohort: data.complete ? data.cohort + 1 : data.cohort, filled: data.complete ? 0 : data.seq, size: data.size });
  } catch {
    showErrors({ form: "Couldn't send. Check your connection and try again." });
  } finally {
    $("send").disabled = false; $("send").textContent = "Send feedback";
  }
});

$("again").addEventListener("click", () => {
  form.reset(); clearErrors(); sync(); $("page-wrap").hidden = true;
  $("done").hidden = true; form.hidden = false; window.scrollTo({ top: 0, behavior: "smooth" });
});

init();
