// Tests for the Worker's photo and stars part, with a fake Google (no real requests, no cost).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeInfo, cleanStop } from '../worker/src/places.js';

const env = { GOOGLE_MAPS_KEY: 'test-key' };
function fakeGoogle(log, { limit = false } = {}) {
  return async (url, init = {}) => {
    log.push({ url, init });
    const ok = d => ({ ok: true, status: 200, json: async () => d });
    if (limit) return { ok: false, status: 429, json: async () => ({}) };
    if (url.endsWith('places:searchText')) return ok({ places: [{ id: 'ChIJfound123', displayName: { text: 'Mikuni Pass' }, rating: 4.5, userRatingCount: 120, primaryTypeDisplayName: { text: 'Mountain pass' }, location: { latitude: 35.21, longitude: 138.97 }, photos: [{ name: 'places/ChIJfound123/photos/AbC', authorAttributions: [{ displayName: 'Ken', uri: '//maps.google.com/u' }] }] }] });
    if (url.includes('/photos/') && url.includes('/media')) return ok({ photoUri: 'https://lh3.googleusercontent.com/p/xyz' });
    if (url.includes('places/ChIJsaved')) return ok({ id: 'ChIJsaved1234', displayName: { text: 'Saved cafe' }, rating: 4.1, userRatingCount: 9, photos: [] });
    return { ok: false, status: 404, json: async () => ({}) };
  };
}

test('new stop: found by name near its position, first photo and stars returned', async () => {
  const log = [], r = await placeInfo(env, { stops: [{ id: 's1', name: 'Mikuni Pass', lat: 35.2, lng: 138.9 }] }, fakeGoogle(log));
  const i = r.info.s1;
  assert.equal(i.pid, 'ChIJfound123'); assert.equal(i.rating, 4.5); assert.equal(i.reviews, 120);
  assert.equal(i.img, 'https://lh3.googleusercontent.com/p/xyz'); assert.equal(i.by, 'Ken');
  const search = JSON.parse(log[0].init.body);
  assert.equal(search.locationBias.circle.center.latitude, 35.2, 'searches near the stop');
  assert.equal(log[0].init.headers['X-Goog-Api-Key'], 'test-key', 'key only sent to Google');
  assert.ok(!JSON.stringify(r).includes('test-key'), 'key never returned to the app');
});

test('saved place ID: asks Google by ID (no search), no photo means none', async () => {
  const log = [], r = await placeInfo(env, { stops: [{ id: 's2', name: 'x', pid: 'ChIJsaved1234' }] }, fakeGoogle(log));
  assert.ok(log[0].url.includes('places/ChIJsaved1234')); assert.equal(log.length, 1);
  assert.equal(r.info.s2.rating, 4.1); assert.equal(r.info.s2.none, true);
});

test('Google daily limit: stops and says so', async () => {
  const r = await placeInfo(env, { stops: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] }, fakeGoogle([], { limit: true }));
  assert.match(r.error, /daily limit/);
});

test('bad input is cleaned or refused; at most 10 stops per request', async () => {
  assert.equal(cleanStop({ id: '', name: 'x' }), null);
  assert.equal(cleanStop({ id: 'a', name: 'x', pid: '../../evil' }).pid, undefined);
  assert.equal(cleanStop({ id: 'a', name: 'x', lat: 999, lng: 1 }).lat, undefined);
  const log = [], many = Array.from({ length: 15 }, (_, k) => ({ id: 'k' + k, name: 'P' + k }));
  const r = await placeInfo(env, { stops: many }, fakeGoogle(log));
  assert.equal(Object.keys(r.info).length, 10);
});
