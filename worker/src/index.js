// Riding Routes Manager helper (Cloudflare Worker).
// Only the owner, signed in with Firebase, can use it.
// Part 1: open Google Maps short links (maps.app.goo.gl) and return the long address.
// Part 2: Google photos and stars (/place), with the Google key kept as a Cloudflare Secret.

import { googleKeys, verifyIdToken } from './auth.js';
import { placeInfo } from './places.js';

const SHORT_HOSTS = new Set(['maps.app.goo.gl', 'goo.gl']);
// Hosts we are willing to follow while opening a short link. Nothing else is ever fetched.
const FOLLOW_HOSTS = /^(maps\.app\.goo\.gl|goo\.gl|(www\.|maps\.)?google\.(com|co\.jp))$/;

function cors(req, env) {
  const origin = req.headers.get('Origin') || '';
  const allowed = env.ALLOWED_ORIGINS.split(',').map(s => s.trim());
  return allowed.includes(origin)
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600', Vary: 'Origin' }
    : null;
}
const reply = (data, status, headers) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers } });

async function openShortLink(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error('not a link'); }
  if (u.protocol !== 'https:' || !SHORT_HOSTS.has(u.hostname)) throw new Error('not a Google Maps short link');
  for (let hop = 0; hop < 6; hop++) {
    const res = await fetch(u.href, { redirect: 'manual', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; route-helper)' } });
    const next = res.headers.get('Location');
    if (res.status >= 300 && res.status < 400 && next) {
      u = new URL(next, u);
      if (u.protocol !== 'https:' || !FOLLOW_HOSTS.test(u.hostname)) throw new Error('unexpected redirect');
      if (/^(www\.|maps\.)?google\./.test(u.hostname) && u.pathname.startsWith('/maps')) return u.href;
      continue;
    }
    throw new Error('the short link did not lead to Google Maps');
  }
  throw new Error('too many redirects');
}

export default {
  async fetch(req, env) {
    const c = cors(req, env);
    if (!c) return new Response('Forbidden', { status: 403 });          // only our own websites
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: c });
    if (req.method !== 'POST') return reply({ error: 'method not allowed' }, 405, c);

    // 1. Who is asking? Only the owner gets in.
    try {
      const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
      await verifyIdToken(token, { project: env.FIREBASE_PROJECT, owner: env.OWNER_UID, keys: await googleKeys() });
    } catch {
      return reply({ error: 'not allowed' }, 401, c);
    }

    // 2. What do they want?
    const path = new URL(req.url).pathname;
    let body;
    try { body = await req.json(); } catch { return reply({ error: 'bad request' }, 400, c); }

    if (path === '/short') {
      try { return reply({ url: await openShortLink(String(body.url || '')) }, 200, c); }
      catch (e) { return reply({ error: e.message }, 422, c); }
    }
    if (path === '/place') return reply(await placeInfo(env, body), 200, c);
    return reply({ error: 'not found' }, 404, c);
  },
};
