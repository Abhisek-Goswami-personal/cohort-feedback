// Owner view. Locked by Cloudflare Access or by the ADMIN_TOKEN password; the Worker checks either way.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ROLE = { user: "User", developer: "Developer", lawyer: "Lawyer or legal aid", business: "Business", anonymous: "Anonymous" };
let data = null;
const TOKEN = "cf.admin";
const token = () => { try { return sessionStorage.getItem(TOKEN) || ""; } catch { return ""; } };
const api = (path, opts = {}) => {
  const t = token();
  return fetch(path, { credentials: "same-origin", ...opts, headers: { ...(opts.headers || {}), ...(t ? { authorization: `Bearer ${t}` } : {}) } });
};

const label = (list, id) => (list.find((x) => x.id === id) || { label: id || "" }).label;
const when = (iso) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
// Rating as five drawn stars (filled for the score), not text symbols.
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z"/></svg>';
const stars = (n) => Array.from({ length: 5 }, (_, i) => `<span class="st${i < n ? " on" : ""}">${STAR}</span>`).join("");

async function load() {
  $("error").hidden = true;
  try {
    const r = await api("/api/admin/responses");
    const d = await r.json();
    if (!d.ok) {
      if (d.mode === "token" && (r.status === 401 || r.status === 429)) {
        if (token()) { try { sessionStorage.removeItem(TOKEN); } catch {} }
        $("login").hidden = false; $("logout").hidden = true;
        if (r.status === 429 || $("pw").value) throw new Error(d.error);
        $("now").textContent = "Locked";
        return;
      }
      throw new Error(d.error || "Couldn't load.");
    }
    data = d;
  } catch (e) {
    $("error").textContent = e.message; $("error").hidden = false; $("now").textContent = "Locked";
    return;
  }
  // Sign out sits in the header, so it shows even before the first response.
  $("login").hidden = true; $("pw").value = ""; $("tools").hidden = false; $("logout").hidden = !(token() || data.mode === "access");
  const st = data.status;
  $("now").textContent = `Cohort ${st.cohort} · ${st.filled} of ${st.size} · ${st.total} in all`;
  $("f-cohort").innerHTML = `<option value="">All</option>${data.cohorts.map((c) => `<option value="${c.cohort}">Cohort ${c.cohort}</option>`).join("")}`;
  $("f-product").innerHTML = `<option value="">All</option>${data.config.products.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join("")}`;
  $("cohorts").innerHTML = data.cohorts.map((c) => {
    const full = c.n >= st.size;
    return `<button type="button" class="card" data-cohort="${c.cohort}"><span class="k">Cohort ${c.cohort}${full ? "" : " · open"}</span><b>${Number(c.avg).toFixed(1)}</b><span class="s">${c.n} of ${st.size} · ${c.quotes} quotable</span><span class="bar"><i data-w="${Math.min(100, Math.round((c.n / st.size) * 100))}"></i></span></button>`;
  }).join("") || `<div class="empty"><p class="lede">No responses yet.</p><p class="hint">Share <a href="/">the form</a> to start the first cohort. Responses appear here as they come in.</p></div>`;
  // With nothing to filter, the filters and a second empty message would only add noise.
  $("tools").hidden = !data.rows.length;
  $("cohorts").querySelectorAll("[data-w]").forEach((i) => { i.style.width = `${i.dataset.w}%`; });
  render();
}

// Answers to your own questions, labelled from FORM_CONFIG.fields.
function own(r) {
  let x = {}; try { x = JSON.parse(r.extra || "{}") || {}; } catch { return ""; }
  const fields = Array.isArray(data.config.fields) ? data.config.fields : [];
  return Object.entries(x).map(([k, v]) => `<p><b>${esc((fields.find((f) => f.id === k) || { label: k }).label)}:</b> ${esc(v)}</p>`).join("");
}

function render() {
  const f = { cohort: $("f-cohort").value, role: $("f-role").value, product: $("f-product").value, quote: $("f-quote").checked, legal: $("f-legal").checked };
  $("csv").dataset.cohort = f.cohort;
  const rows = data.rows.filter((r) => (!f.cohort || String(r.cohort) === f.cohort) && (!f.role || r.role === f.role) && (!f.product || r.product === f.product) && (!f.quote || r.testimonial) && (!f.legal || r.legal_error));
  const products = data.config.products;
  $("list").innerHTML = rows.length ? rows.map((r) => {
    const prod = products.find((p) => p.id === r.product) || { pages: [] };
    const page = r.page === "other" ? r.page_other : label(prod.pages || [], r.page);
    return `<article class="group resp">
      <header><span class="rate" aria-label="${r.rating} of 5">${stars(r.rating)}</span><span class="meta">${esc(ROLE[r.role] || r.role)} · ${esc(label(products, r.product))}${page ? ` · ${esc(page)}` : ""}${r.device ? ` · ${esc(r.device)}` : ""}</span><span class="when">C${r.cohort}·${r.seq} · ${esc(when(r.created_at))}</span></header>
      ${r.liked ? `<p><b>Worked well:</b> ${esc(r.liked)}</p>` : ""}
      ${r.change ? `<p><b>Should change:</b> ${esc(r.change)}</p>` : ""}
      ${own(r)}
      ${r.legal_error ? `<p class="legal"><b>Legal error:</b> ${esc(r.legal_ref || "")}${r.legal_source ? ` · <a href="${esc(r.legal_source)}" target="_blank" rel="noopener noreferrer nofollow">source</a>` : ""}</p>` : ""}
      <footer><code>${esc(r.id)}</code>${r.lang ? ` · ${esc(r.lang)}` : ""}
      ${r.testimonial ? `<span class="q">Quotable as ${esc(r.display_name || "Anonymous")}${r.display_title ? `, ${esc(r.display_title)}` : ""}</span><button type="button" class="ghost small" data-feature="${esc(r.id)}" aria-pressed="${r.featured ? "true" : "false"}">${r.featured ? "Featured" : "Feature"}</button>` : `<span class="q no">Not for quoting</span>`}</footer>
    </article>`;
  }).join("") : data.rows.length ? `<p class="lede">Nothing matches these filters.</p>` : "";
}

document.addEventListener("change", (e) => { if (e.target.closest(".toolbar")) render(); });
$("cohorts").addEventListener("click", (e) => { const c = e.target.closest("[data-cohort]"); if (c) { $("f-cohort").value = c.dataset.cohort; render(); } });
$("list").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-feature]"); if (!b) return;
  const on = b.getAttribute("aria-pressed") !== "true";
  const r = await api("/api/admin/feature", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: b.dataset.feature, featured: on }) });
  if ((await r.json()).ok) { const row = data.rows.find((x) => x.id === b.dataset.feature); row.featured = on ? 1 : 0; render(); }
});

$("login").addEventListener("submit", (e) => {
  e.preventDefault();
  try { sessionStorage.setItem(TOKEN, $("pw").value.trim()); } catch {}
  load();
});
// Password: forget it in this tab. Cloudflare Access: end the Access session too.
$("logout").addEventListener("click", () => {
  try { sessionStorage.removeItem(TOKEN); } catch {}
  if (data && data.mode === "access") location.assign("/cdn-cgi/access/logout");
  else location.reload();
});
$("csv").addEventListener("click", async () => {
  const c = $("csv").dataset.cohort || "";
  const r = await api(`/api/admin/responses?format=csv${c ? `&cohort=${c}` : ""}`);
  if (!r.ok) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(await r.blob());
  a.download = `feedback${c ? `-cohort-${c}` : ""}.csv`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

load();
