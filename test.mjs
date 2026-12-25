// Local check of the privacy rules and final list. Needs Java 21+:
//   firebase emulators:exec --project demo-wedding "node test.mjs"
import assert from 'node:assert';
import { groups } from './groups.js';
import { fakeDrive } from './drive-script/fake.mjs';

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

// Private albums: only the invited, confirmed email gets in, and only to its own folder.
const auth = async (action, body) => (await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:' + action + '?key=demo', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
async function confirmed(email) { // what a person does with the emailed password link
  await auth('sendOobCode', { requestType: 'PASSWORD_RESET', email });
  const { oobCodes } = await (await fetch('http://127.0.0.1:9099/emulator/v1/projects/demo-wedding/oobCodes')).json();
  await auth('resetPassword', { oobCode: oobCodes.findLast(c => c.email === email).oobCode, newPassword: 'test-only-456' });
  return (await auth('signInWithPassword', { email, password: 'test-only-456', returnSecureToken: true })).idToken;
}
const [annEarly] = await Promise.all(['ann@test.example', 'bob@test.example'].map(login));
const [ann, bob] = [await confirmed('ann@test.example'), await confirmed('bob@test.example')];
const album = folder => ({ folder: { stringValue: folder }, photos: { mapValue: { fields: {} } } });
const A = 'albums/ann@test.example', B = 'albums/bob@test.example';
assert.equal(await call(owner, 'PATCH', A, album('folder-ann-1')), 200);
assert.equal(await call(owner, 'PATCH', B, album('folder-bob-1')), 200);
assert.equal(await call(owner, 'GET', 'albums'), 200);
assert.equal(await call(ann, 'GET', A), 200);
for (const t of [annEarly, bob, sister, brother, stranger, null]) assert.equal(await call(t, 'GET', A), 403);
for (const t of [ann, sister, stranger, null]) assert.equal(await call(t, 'PATCH', A, album('folder-bob-1')), 403);
assert.equal(await call(ann, 'GET', 'albums'), 403);
assert.equal(await call(ann, 'GET', 'meta/list'), 403);
assert.equal(await call(ann, 'PATCH', A + '/picks/folder-ann-1', ids), 200);
assert.equal(await call(owner, 'GET', A + '/picks/folder-ann-1'), 200);
assert.equal(await call(ann, 'PATCH', A + '/picks/folder-bob-1', ids), 403);
for (const t of [annEarly, bob, owner, stranger, null]) assert.equal(await call(t, 'PATCH', A + '/picks/folder-ann-1', ids), 403);

// The Drive script gives out a photo only from the caller's own folder.
const drive = fakeDrive({ 'folder-ann-1': { 'photo-ann-1': 'a.jpg' }, 'folder-bob-1': { 'photo-bob-1': 'b.jpg' } }, Buffer.from('image'));
const photos = (token, who, id) => drive({ action: 'photos', album: who, ids: [id], token });
assert.ok((await photos(ann, 'ann@test.example', 'photo-ann-1')).photos['photo-ann-1']);
assert.ok((await photos(owner, 'ann@test.example', 'photo-ann-1')).photos['photo-ann-1']);
assert.deepEqual((await photos(ann, 'ann@test.example', 'photo-bob-1')).photos, {});
for (const [t, who] of [[ann, 'bob@test.example'], [annEarly, 'ann@test.example'], [stranger, 'ann@test.example']]) assert.ok((await photos(t, who, 'photo-ann-1')).error);
assert.equal((await drive({ action: 'scan', folder: 'folder-ann-1', token: owner })).files.length, 1);
for (const t of [ann, sister, stranger, 'x'.repeat(30)]) assert.ok((await drive({ action: 'scan', folder: 'folder-ann-1', token: t })).error);
assert.equal(await call(owner, 'DELETE', A), 200);
assert.equal(await call(ann, 'PATCH', A + '/picks/folder-ann-1', ids), 403);
assert.ok((await photos(ann, 'ann@test.example', 'photo-ann-1')).error, 'removed access must stop photos');
console.log('All privacy checks passed');
