// Local check of the privacy rules and final list. Needs Java 21+:
//   firebase emulators:exec --project demo-wedding "node test.mjs"
import assert from 'node:assert';
import { groups } from './groups.js';

assert.deepEqual(groups(['a', 'b', 'c', 'd'], { a: 1, b: 1 }, { a: 1, c: 1 }), { both: ['a'], sister: ['b'], brother: ['c'] });

const DB = 'http://127.0.0.1:8080/v1/projects/demo-wedding/databases/(default)/documents/';
async function login(who) {
  const r = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: who.includes('@') ? who : who + '@wedding.example', password: 'test-only-123', returnSecureToken: true }) });
  return (await r.json()).idToken;
}
const call = async (token, method, path, fields) => (await fetch(DB + path, {
  method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
  body: fields && JSON.stringify({ fields }) })).status;
const ids = { ids: { mapValue: { fields: {} } } };
const [owner, sister, brother, stranger] = await Promise.all([...(process.argv.length > 2 ? process.argv.slice(2) : ['owner', 'sister', 'brother']), 'stranger'].map(login));

// Each login can see only its own role. 404 means allowed (the document is empty on purpose).
for (const [t, mine] of [[owner, 'owner'], [sister, 'sister'], [brother, 'brother'], [stranger, ''], [null, '']])
  for (const role of ['owner', 'sister', 'brother']) assert.equal(await call(t, 'GET', 'role/' + role), role === mine ? 404 : 403);
assert.equal(await call(owner, 'PATCH', 'meta/list', {}), 200);
for (const t of [owner, sister, brother]) assert.equal(await call(t, 'GET', 'meta/list'), 200);
for (const t of [null, stranger]) {
  assert.equal(await call(t, 'GET', 'meta/list'), 403, 'photo list must be private');
  assert.equal(await call(t, 'GET', 'meta'), 403);
}
for (const t of [null, stranger, sister, brother]) assert.equal(await call(t, 'PATCH', 'meta/list', {}), 403);
assert.equal(await call(sister, 'PATCH', 'picks/sister', ids), 200);
assert.equal(await call(brother, 'PATCH', 'picks/brother', ids), 200);
assert.equal(await call(brother, 'GET', 'picks/sister'), 200);
assert.equal(await call(owner, 'GET', 'picks/sister'), 200);
for (const t of [null, stranger, brother, owner]) assert.equal(await call(t, 'PATCH', 'picks/sister', ids), 403);
for (const t of [null, stranger]) assert.equal(await call(t, 'GET', 'picks/sister'), 403);
assert.equal(await call(sister, 'DELETE', 'picks/sister'), 403);
assert.equal(await call(sister, 'PATCH', 'picks/sister', { x: { stringValue: 'x' } }), 403);
console.log('All privacy checks passed');
