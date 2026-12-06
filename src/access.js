// Checks the Cloudflare Access token on owner-only requests. Cloudflare Access
// already blocks /admin and /api/admin for anyone not on your policy; this is a
// second lock in the Worker itself. It fails closed: with ACCESS_TEAM_DOMAIN or
// ACCESS_AUD unset, the owner API is simply off.

let jwks = null, jwksAt = 0;

const b64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const parse = (part) => JSON.parse(new TextDecoder().decode(b64url(part)));

async function keys(team) {
  if (jwks && Date.now() - jwksAt < 36e5) return jwks;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error("certs");
  jwks = (await res.json()).keys || [];
  jwksAt = Date.now();
  return jwks;
}

export async function verifyAccess(req, env) {
  const team = env.ACCESS_TEAM_DOMAIN, aud = env.ACCESS_AUD;
  if (!team || !aud) return { ok: false, status: 503, error: "The owner view is off. Set ACCESS_TEAM_DOMAIN and ACCESS_AUD (see the README)." };
  const token = req.headers.get("cf-access-jwt-assertion");
  if (!token) return { ok: false, status: 401, error: "Sign in through Cloudflare Access." };
  try {
    const [h, p, s] = token.split(".");
    const header = parse(h), payload = parse(p);
    if (header.alg !== "RS256") throw new Error("alg");
    const jwk = (await keys(team)).find((k) => k.kid === header.kid);
    if (!jwk) throw new Error("kid");
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const good = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(s), new TextEncoder().encode(`${h}.${p}`));
    const now = Math.floor(Date.now() / 1000);
    const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!good || !auds.includes(aud) || payload.iss !== `https://${team}` || !(payload.exp > now) || (payload.nbf && payload.nbf > now + 60)) throw new Error("claims");
    return { ok: true, email: payload.email || "" };
  } catch {
    return { ok: false, status: 403, error: "Access token not valid." };
  }
}

// Password option, for when Cloudflare Access isn't available. Set a secret
// ADMIN_TOKEN (at least 32 characters) and the owner view asks for it. The
// browser sends it as "Authorization: Bearer ...". Compared in constant time.
async function digest(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

export async function verifyToken(req, env) {
  const want = env.ADMIN_TOKEN || "";
  const got = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!got) return { ok: false, status: 401, error: "Enter the admin password." };
  const [a, b] = await Promise.all([digest(got), digest(want)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0 ? { ok: true } : { ok: false, status: 401, error: "That password isn't right." };
}

// Access wins when it's set up; otherwise the password; otherwise the owner view is off.
export function ownerMode(env) {
  if (env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD) return "access";
  if ((env.ADMIN_TOKEN || "").length >= 32) return "token";
  return "off";
}
