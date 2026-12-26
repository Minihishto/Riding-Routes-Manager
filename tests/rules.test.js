// Tests for firestore.rules. Run with: npm run test:rules
// Uses Firebase's local emulator only. Nothing touches the real database.
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, deleteDoc, getDocs, collection, runTransaction } from 'firebase/firestore';

// Tests use the real rules file exactly as it is, with the owner's real user ID.
const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
const OWNER = /function ownerUid\(\)\s*\{\s*return '([^']+)'/.exec(rules)?.[1];
if (!OWNER) throw new Error('ownerUid() not found in firestore.rules');

let env;
const trip = (id, extra = {}) => ({ id, name: 'Test ride', updatedAt: 1000, stops: [{ id: 's1', name: 'Somewhere' }], riders: 'A, B', ...extra });
const as = uid => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-rules-test', firestore: { rules, host: '127.0.0.1', port: 8081 } });
});
after(async () => { await env?.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async c => { await setDoc(doc(c.firestore(), `users/${OWNER}/trips/t1`), trip('t1')); });
});

test('owner can read, list, create, update and delete own trips', async () => {
  const db = as(OWNER);
  await assertSucceeds(getDoc(doc(db, `users/${OWNER}/trips/t1`)));
  await assertSucceeds(getDocs(collection(db, `users/${OWNER}/trips`)));
  await assertSucceeds(setDoc(doc(db, `users/${OWNER}/trips/t2`), trip('t2')));
  await assertSucceeds(updateDoc(doc(db, `users/${OWNER}/trips/t1`), { name: 'New name', updatedAt: 2000 }));
  await assertSucceeds(deleteDoc(doc(db, `users/${OWNER}/trips/t1`)));
});

test('not signed in: everything refused', async () => {
  const db = as(null);
  await assertFails(getDoc(doc(db, `users/${OWNER}/trips/t1`)));
  await assertFails(getDocs(collection(db, `users/${OWNER}/trips`)));
  await assertFails(setDoc(doc(db, `users/${OWNER}/trips/t2`), trip('t2')));
  await assertFails(deleteDoc(doc(db, `users/${OWNER}/trips/t1`)));
});

test('another Google account cannot touch the owner trips', async () => {
  const db = as('stranger-uid');
  await assertFails(getDoc(doc(db, `users/${OWNER}/trips/t1`)));
  await assertFails(getDocs(collection(db, `users/${OWNER}/trips`)));
  await assertFails(setDoc(doc(db, `users/${OWNER}/trips/t1`), trip('t1', { name: 'Hacked' })));
  await assertFails(deleteDoc(doc(db, `users/${OWNER}/trips/t1`)));
});

test('another Google account cannot store its own data either (protects free quota)', async () => {
  const db = as('stranger-uid');
  await assertFails(setDoc(doc(db, 'users/stranger-uid/trips/x'), trip('x')));
  await assertFails(getDocs(collection(db, 'users/stranger-uid/trips')));
});

test('nothing outside users/{uid}/trips is open, even for the owner', async () => {
  const db = as(OWNER);
  await assertFails(setDoc(doc(db, 'other/x'), { a: 1 }));
  await assertFails(getDoc(doc(db, `users/${OWNER}`)));
  await assertFails(setDoc(doc(db, `users/${OWNER}/secrets/x`), { a: 1 }));
});

test('bad trip data is refused', async () => {
  const db = as(OWNER);
  const p = id => doc(db, `users/${OWNER}/trips/${id}`);
  await assertFails(setDoc(p('t3'), trip('different-id')));                 // id must match
  await assertFails(setDoc(p('t3'), trip('t3', { updatedAt: 'soon' })));   // updatedAt must be a number
  await assertFails(setDoc(p('t3'), trip('t3', { stops: 'abc' })));        // stops must be a list
  await assertFails(setDoc(p('t3'), trip('t3', { name: 'x'.repeat(201) })));
  await assertFails(setDoc(p('t3'), trip('t3', { riders: 'x'.repeat(301) })));
  const { name, ...noName } = trip('t3');
  await assertFails(setDoc(p('t3'), noName));
});

test('two-device protection: a transaction sees the other device\'s save', async () => {
  // Device A and B both last saw updatedAt 1000. B saves first; A must notice.
  const db = as(OWNER), ref = doc(db, `users/${OWNER}/trips/t1`);
  await setDoc(ref, trip('t1', { name: 'From B', updatedAt: 1500 }));
  const result = await runTransaction(db, async tx => {
    const snap = await tx.get(ref);
    if (snap.data().updatedAt !== 1000) return { conflict: snap.data() };
    tx.set(ref, trip('t1', { name: 'From A', updatedAt: 1600 }));
    return { ok: true };
  });
  if (!result.conflict || result.conflict.name !== 'From B') throw new Error('conflict not detected');
});
