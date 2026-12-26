// Checks the Firebase sign-in proof (an "ID token") sent by the app.
// The token is signed by Google. We check the signature with Google's public keys,
// then check it is for our project, not expired, and belongs to the owner.

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
let cache = { keys: null, until: 0 };

const b64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4)), c => c.charCodeAt(0));
const json = s => JSON.parse(new TextDecoder().decode(b64url(s)));

export async function googleKeys(fetchFn = fetch) {
  if (cache.keys && Date.now() < cache.until) return cache.keys;
  const res = await fetchFn(JWKS_URL);
  if (!res.ok) throw new Error('could not get Google keys');
  const age = /max-age=(\d+)/.exec(res.headers.get('cache-control') || '');
  cache = { keys: (await res.json()).keys, until: Date.now() + (age ? +age[1] * 1000 : 3600_000) };
  return cache.keys;
}

// Returns the user ID if everything is right; throws otherwise.
export async function verifyIdToken(token, { project, owner, keys, now = Math.floor(Date.now() / 1000) }) {
  if (typeof token !== 'string' || token.length > 4096) throw new Error('no token');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('bad token');
  let head, body;
  try { head = json(parts[0]); body = json(parts[1]); } catch { throw new Error('bad token'); }

  if (head.alg !== 'RS256' || !head.kid) throw new Error('bad token');
  const jwk = keys.find(k => k.kid === head.kid);
  if (!jwk) throw new Error('unknown key');
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) throw new Error('bad signature');

  if (body.aud !== project) throw new Error('wrong project');
  if (body.iss !== 'https://securetoken.google.com/' + project) throw new Error('wrong issuer');
  if (typeof body.exp !== 'number' || body.exp <= now) throw new Error('expired');
  if (typeof body.iat !== 'number' || body.iat > now + 60) throw new Error('issued in the future');
  if (typeof body.auth_time !== 'number' || body.auth_time > now + 60) throw new Error('bad sign-in time');
  if (typeof body.sub !== 'string' || !body.sub || body.sub !== owner) throw new Error('not the owner');
  return body.sub;
}
