/* Checks "Sign in with Google" ID tokens with Node's own crypto (no google-auth-library).
   A token is a JWT signed by Google (RS256). We check the signature against Google's published keys,
   then that it was issued by Google, for OUR client id, and hasn't expired. */
import { createPublicKey, verify } from "node:crypto";
import type { GoogleProfile } from "./auth";

export const GOOGLE_CERTS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);
const SKEW_SEC = 60; // allowance for small clock differences

const b64json = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

export function createGoogleVerifier(fetchFn: typeof fetch, now: () => number = Date.now) {
  let keys = new Map<string, JsonWebKey>(), expiresAt = 0;
  async function loadKeys() {
    const r = await fetchFn(GOOGLE_CERTS_URL);
    if (!r.ok) throw new Error("Couldn't load Google's keys (" + r.status + ")");
    const j = await r.json() as { keys?: (JsonWebKey & { kid?: string })[] };
    keys = new Map((j.keys || []).filter(k => k.kid && k.kty === "RSA").map(k => [k.kid!, k]));
    const maxAge = Number(/max-age=(\d+)/.exec(r.headers.get("cache-control") || "")?.[1] || 3600);
    expiresAt = now() + maxAge * 1000;
  }
  async function keyFor(kid: string) {
    if (!keys.has(kid) || now() >= expiresAt) await loadKeys(); // Google rotates keys: refetch when unknown or stale
    const k = keys.get(kid); if (!k) throw new Error("Unknown signing key");
    return createPublicKey({ key: k, format: "jwk" });
  }

  return async function verifyGoogleIdToken(idToken: string, clientId: string | undefined): Promise<GoogleProfile> {
    if (!clientId) throw new Error("Google sign-in isn't configured");
    const parts = idToken.split(".");
    if (parts.length !== 3) throw new Error("Malformed token");
    const header = b64json(parts[0]), p = b64json(parts[1]);
    if (header.alg !== "RS256" || typeof header.kid !== "string") throw new Error("Unexpected token algorithm");
    const ok = verify("RSA-SHA256", Buffer.from(parts[0] + "." + parts[1]), await keyFor(header.kid), Buffer.from(parts[2], "base64url"));
    if (!ok) throw new Error("Bad signature");
    const t = Math.floor(now() / 1000);
    if (!ISSUERS.has(p.iss)) throw new Error("Wrong issuer");
    if (p.aud !== clientId) throw new Error("Token is for a different app");
    if (typeof p.exp !== "number" || p.exp < t - SKEW_SEC) throw new Error("Token expired");
    if (typeof p.iat === "number" && p.iat > t + SKEW_SEC) throw new Error("Token issued in the future");
    if (typeof p.sub !== "string" || typeof p.email !== "string") throw new Error("Token has no account details");
    return { sub: p.sub, email: p.email, emailVerified: p.email_verified === true || p.email_verified === "true", name: typeof p.name === "string" ? p.name : "" };
  };
}
