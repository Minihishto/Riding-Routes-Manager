// Google photos and stars for stops (Places API (New)).
// The Google key is a Cloudflare Secret (env.GOOGLE_MAPS_KEY); it is never sent to the browser.
// For each stop: find the place (by saved place ID, or by name near its position), then its first photo.
// Only Google's first photo is used. Photo links returned are temporary Google links without the key.

const API = 'https://places.googleapis.com/v1/';
const FIELDS = 'id,displayName,rating,userRatingCount,photos,primaryTypeDisplayName,location';
const MAX_STOPS = 10;   // per request

// Check one stop sent by the app; returns a clean copy or null.
export function cleanStop(s) {
  if (!s || typeof s !== 'object') return null;
  const id = String(s.id || '').slice(0, 64), name = String(s.name || '').trim().slice(0, 300);
  if (!id || !name) return null;
  const out = { id, name };
  if (typeof s.lat === 'number' && typeof s.lng === 'number' && Math.abs(s.lat) <= 90 && Math.abs(s.lng) <= 180) { out.lat = s.lat; out.lng = s.lng; }
  if (/^[A-Za-z0-9_-]{10,300}$/.test(s.pid || '')) out.pid = s.pid;
  return out;
}

async function google(env, url, init, fetchFn) {
  const res = await fetchFn(url, { ...init, headers: { 'X-Goog-Api-Key': env.GOOGLE_MAPS_KEY, ...(init.headers || {}) } });
  if (res.status === 429) throw Object.assign(new Error('Google daily limit reached. Photos will come back tomorrow.'), { limit: true });
  if (!res.ok) throw new Error('Google error ' + res.status);
  return res.json();
}

async function findPlace(env, s, fetchFn) {
  if (s.pid) return google(env, API + 'places/' + encodeURIComponent(s.pid), { headers: { 'X-Goog-FieldMask': FIELDS } }, fetchFn);
  const body = { textQuery: s.name, maxResultCount: 1, languageCode: 'en' };
  if ('lat' in s) body.locationBias = { circle: { center: { latitude: s.lat, longitude: s.lng }, radius: 500 } };
  const j = await google(env, API + 'places:searchText', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-FieldMask': FIELDS.split(',').map(f => 'places.' + f).join(',') }, body: JSON.stringify(body) }, fetchFn);
  return j.places?.[0] || null;
}

async function firstPhoto(env, p, fetchFn) {
  const ph = p.photos?.[0];
  if (!ph?.name || !/^places\/[^/]+\/photos\/[^/]+$/.test(ph.name)) return {};
  const j = await google(env, API + ph.name + '/media?maxWidthPx=400&maxHeightPx=400&skipHttpRedirect=true', {}, fetchFn);
  const a = ph.authorAttributions?.[0] || {};
  return /^https:\/\//.test(j.photoUri || '') ? { img: j.photoUri, by: a.displayName || '', byUrl: a.uri || '' } : {};
}

// body: { stops: [ {id, name, lat?, lng?, pid?}, ... ] }  ->  { info: { [id]: {...} }, error? }
export async function placeInfo(env, body, fetchFn = fetch) {
  if (!env.GOOGLE_MAPS_KEY) return { info: {}, error: 'Google key is not set up' };
  const stops = (Array.isArray(body?.stops) ? body.stops : []).slice(0, MAX_STOPS).map(cleanStop).filter(Boolean);
  const info = {};
  for (const s of stops) {
    try {
      const p = await findPlace(env, s, fetchFn);
      if (!p) { info[s.id] = { none: true }; continue; }
      info[s.id] = {
        pid: p.id, name: p.displayName?.text || '', biz: p.primaryTypeDisplayName?.text || '',
        ...(typeof p.rating === 'number' ? { rating: p.rating, reviews: p.userRatingCount || 0 } : {}),
        ...(p.location ? { pos: { lat: p.location.latitude, lng: p.location.longitude } } : {}),
        ...(await firstPhoto(env, p, fetchFn)),
      };
      if (!info[s.id].img) info[s.id].none = true;
    } catch (e) {
      if (e.limit) return { info, error: e.message };
      info[s.id] = { failed: true };
    }
  }
  return { info };
}
