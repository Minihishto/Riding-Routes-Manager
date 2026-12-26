// Tests for the Cloudflare Worker's security checks. Run with: npm run test:worker
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyIdToken } from '../worker/src/auth.js';
import worker from '../worker/src/index.js';

const project = 'riding-routes-manager', owner = 'owner-uid-123', now = 1_800_000_000;
const enc = o => Buffer.from(JSON.stringify(o)).toString('base64url');

// A fake "Google" signing key, made just for the test
const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const other = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
const keys = [{ ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' }];

async function token(over = {}, head = {}, signer = pair.privateKey) {
  const h = enc({ alg: 'RS256', kid: 'k1', typ: 'JWT', ...head });
  const b = enc({ iss: 'https://securetoken.google.com/' + project, aud: project, sub: owner, iat: now - 10, auth_time: now - 100, exp: now + 3000, ...over });
  const sig = Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', signer, new TextEncoder().encode(h + '.' + b))).toString('base64url');
  return h + '.' + b + '.' + sig;
}
const check = async t => verifyIdToken(t, { project, owner, keys, now });

test('the owner with a correct token gets in', async () => {
  assert.equal(await check(await token()), owner);
});

test('everything else is refused', async () => {
  const bad = {
    'another person': await token({ sub: 'stranger' }),
    'another Firebase project': await token({ aud: 'someone-else' }),
    'wrong issuer': await token({ iss: 'https://evil.example/' + project }),
    'expired': await token({ exp: now - 1 }),
    'issued in the future': await token({ iat: now + 600 }),
    'signed with a different key (forged)': await token({}, {}, other.privateKey),
    'unknown key id': await token({}, { kid: 'nope' }),
    '"none" algorithm trick': (await token({}, { alg: 'none' })),
    'changed body after signing': (await token()).replace(/^([^.]+)\.[^.]+/, (m, h) => h + '.' + enc({ sub: owner, aud: project, iss: 'https://securetoken.google.com/' + project, exp: now + 99999, iat: now, auth_time: now })),
    'empty': '',
    'garbage': 'abc.def.ghi',
  };
  for (const [name, t] of Object.entries(bad)) await assert.rejects(check(t), undefined, 'should refuse: ' + name);
});

const env = { FIREBASE_PROJECT: project, OWNER_UID: owner, ALLOWED_ORIGINS: 'https://minihishto.github.io,http://localhost:8080' };
const call = (origin, init = {}) => worker.fetch(new Request('https://rtm-api.example.workers.dev/short', { method: 'POST', headers: { ...(origin ? { Origin: origin } : {}), 'Content-Type': 'application/json', ...(init.headers || {}) }, body: JSON.stringify({ url: 'https://maps.app.goo.gl/x' }) }), env);

test('requests from other websites are refused', async () => {
  assert.equal((await call('https://evil.example')).status, 403);
  assert.equal((await call(null)).status, 403);
});

test('our website without a valid sign-in is refused', async () => {
  assert.equal((await call('https://minihishto.github.io')).status, 401);
  assert.equal((await call('https://minihishto.github.io', { headers: { Authorization: 'Bearer ' + await token() } })).status, 401); // signed by a fake key, not Google
});
