// Local check of the privacy rules, drive-script and selections. Needs Java 21+:
//   firebase emulators:exec --project demo-wedding "node test.mjs"
import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { mock } from 'node:test';
import { groups, byName, daysLeft } from './groups.js';
import { collectTaps, pauseWhenAway } from './quota.js';
import { fakeDrive } from './drive-script/fake.mjs';

// Browsers keep files for 10 minutes. The number after ?v= changes with the files, so a new page never runs old code.
const text = f => readFileSync(new URL(f, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const files = ['index.html', 'app.js', 'film.js', 'style.css', 'config.js', 'groups.js', 'quota.js', 'face.js', 'face-worker.js'], stamps = /\?v=\w{8}\b/g;
const version = createHash('sha1').update(files.slice(1).map(f => text(f).replace(stamps, '')).join('')).digest('hex').slice(0, 8);
if (process.argv.includes('--stamp')) { for (const f of files) if (text(f).match(stamps)) writeFileSync(new URL(f, import.meta.url), text(f).replace(stamps, '?v=' + version)); process.exit(); }
assert.deepEqual(files.flatMap(f => text(f).match(stamps) || []), Array(8).fill('?v=' + version), 'run: node test.mjs --stamp');

assert.deepEqual(groups(['a', 'b', 'c', 'd'], [{ a: 1, b: 1 }, { a: 1, c: 1 }]), [{ count: 2, names: ['a'] }, { count: 1, names: ['b', 'c'] }]);
assert.deepEqual(groups(['a', 'b'], [{ b: 1 }]), [{ count: 1, names: ['b'] }]);

// Selections are saved by photo name, so they must stay with the same file when names change in Drive.
const listed = (...files) => files.map(([id, name]) => ({ id, name })), before = { '1.jpg': 'A', '2.jpg': 'B', '3.jpg': 'C' };
assert.deepEqual(byName(listed(['B', '1.jpg'], ['C', '2.jpg']), before), { photos: { '2.jpg': 'B', '3.jpg': 'C' }, renamed: { '2.jpg': '1.jpg', '3.jpg': '2.jpg' } }, 'renumbered');
assert.deepEqual(byName(listed(['D', '2.jpg'], ['B', 'x.jpg']), before), { photos: { '2.jpg': 'B', '2.jpg (2)': 'D' }, renamed: { '2.jpg': 'x.jpg' } }, 'a new photo cannot take a selected name');
assert.deepEqual(byName(listed(['N', '1.jpg']), before), { photos: { '1.jpg': 'N' }, renamed: {} }, 'a photo uploaded again keeps its selection');
assert.deepEqual(byName(listed(['A', 'Haldi / a.jpg'], ['B', 'Haldi / a.jpg'])), { photos: { 'Haldi / a.jpg': 'A', 'Haldi / a.jpg (2)': 'B' }, renamed: {} });
assert.deepEqual(byName(listed(['A', 'New / a.jpg'], ['B', 'New / a.jpg']), { 'Haldi / a.jpg': 'A', 'Haldi / a.jpg (2)': 'B' }).renamed, {}, 'moved is not renamed');

// An event counts as finished more than 90 days after its last date, and never without one.
const on = d => new Date(d + 'T15:00');
assert.deepEqual([daysLeft('2027-01-15', on('2027-01-15')), daysLeft('2027-01-15', on('2027-04-15')), daysLeft('2027-01-15', on('2027-04-16'))], [0, -90, -91]);
assert.ok(!(daysLeft('') < -90) && !(daysLeft(undefined) < -90));

// Taps are saved together. device is what stays when the page closes; saves is what reached the database.
let device = null, saves = [], answers = [];
const open = () => collectTaps({ read: () => JSON.parse(device), write: all => { device = JSON.stringify(all); },
  save: (event, photos) => { saves.push([event, photos]); return new Promise((ok, no) => answers.push({ ok, no })); } });
const settle = async () => { for (const a of answers.splice(0)) a.ok(); await new Promise(r => setImmediate(r)); };
const fresh = () => { device = null; saves = []; answers = []; return open(); };
mock.timers.enable({ apis: ['setTimeout', 'Date'] });
let t = fresh();
for (const p of ['a', 'b', 'c', 'd', 'e']) { t.add('E', p, true); mock.timers.tick(300); }
assert.deepEqual([saves.length, Object.keys(t.over('E')).length], [0, 5], 'shown before it is saved');
mock.timers.tick(1700);
assert.deepEqual(saves, [['E', { a: true, b: true, c: true, d: true, e: true }]], '5 quick taps make 1 write');
assert.ok(t.has('E') && device.includes('"e"'), 'kept until the server has it');
await settle();
assert.deepEqual([t.has('E'), device], [false, '{}']);
t = fresh();
t.add('E', 'a', true); t.add('E', 'a', false);
assert.deepEqual(t.over('E', { a: true, b: true }), { b: true });
mock.timers.tick(2000);
assert.deepEqual(saves, [['E', { a: false }]], 'select then unselect keeps only the final state');
t = fresh();
for (let i = 0; i < 12; i++) { t.add('E', 'p' + i, true); mock.timers.tick(1000); }
assert.deepEqual([saves.length, Object.keys(saves[0][1]).length], [1, 10], 'at most 10 seconds after the first tap');
mock.timers.tick(2000);
assert.equal(saves.length, 2);
t = fresh();
t.add('E', 'a', true); t.add('E2', 'b', false); // the page closes before the save
assert.equal(saves.length, 0);
t = open(); t.recover();
assert.deepEqual(saves, [['E', { a: true }], ['E2', { b: false }]], 'recovery after closing');
await settle();
open().recover();
assert.equal(saves.length, 2, 'sent only once');
t = fresh();
t.add('E', 'a', true); t.send(); t.add('E', 'a', false); // tapped again while the first save is on its way
await settle();
assert.deepEqual([t.over('E', { a: true }), JSON.parse(device).E.a[0]], [{}, false], 'the answer to an old save does not drop a newer tap');
t.send(); answers.splice(0)[0].no(new Error('refused')); await settle();
assert.deepEqual([t.has('E'), device], [false, '{}'], 'a refused save is not repeated for ever');
t = fresh();
const tab2 = open();
t.add('E', 'a', true); tab2.add('E', 'b', true); t.send(); await settle();
assert.deepEqual(Object.keys(JSON.parse(device).E), ['b'], 'tabs leave the taps of each other alone');

// Live updates pause after 5 minutes in the background, and not before the selections are saved.
const page = Object.assign(new EventTarget(), { hidden: false }), log = [], turnTo = hidden => { page.hidden = hidden; page.dispatchEvent(new Event('visibilitychange')); };
const pass = async minutes => { mock.timers.tick(minutes * 60000); await new Promise(r => setImmediate(r)); };
let savedAll = true;
pauseWhenAway({ page, ready: async () => { log.push('save'); return savedAll; }, pause: () => log.push('pause'), resume: () => log.push('resume') });
turnTo(true); await pass(4.9); turnTo(false); await pass(9);
assert.deepEqual(log, [], 'a short look away changes nothing');
turnTo(true); await pass(5); await pass(60); turnTo(false); turnTo(false);
assert.deepEqual(log.splice(0), ['save', 'pause', 'resume']);
savedAll = false; turnTo(true); await pass(5);
assert.deepEqual(log.splice(0), ['save'], 'nothing is paused while a save waits for a connection');
savedAll = true; await pass(5);
assert.deepEqual(log.splice(0), ['save', 'pause']);
turnTo(false); turnTo(true); mock.timers.tick(5 * 60000); turnTo(false); await pass(0);
assert.deepEqual(log.splice(0), ['resume', 'save'], 'coming back during the save cancels the pause');
mock.timers.reset();

// A field without an index cannot be searched, so nothing that app.js searches by may be listed.
const { indexes, fieldOverrides } = JSON.parse(text('firestore.indexes.json')), searched = [...text('app.js').matchAll(/F\.(?:where|orderBy)\('(\w+)'/g)].map(m => m[1]);
assert.deepEqual([...new Set(searched)].sort(), ['event', 'host', 'owner', 'people']);
assert.deepEqual([indexes, fieldOverrides.map(f => `${f.collectionGroup}.${f.fieldPath}`), fieldOverrides.flatMap(f => f.indexes)], [[], ['events.photos', 'events.renamed', 'groups.photos', 'picks.ids'], []]);

const DB = 'http://127.0.0.1:8080/v1/projects/demo-wedding/databases/(default)/documents';
const AUTH = 'http://127.0.0.1:9099/';
const post = async (url, body, token) => {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, body: JSON.stringify(body) });
  return Object.assign(await r.json(), { status: r.status });
};
const auth = (action, body) => post(AUTH + 'identitytoolkit.googleapis.com/v1/accounts:' + action + '?key=demo', body);
const signUp = email => auth('signUp', { email, password: 'test-only-123', returnSecureToken: true });
async function person(email) { // signs up, then does what the emailed password link does
  await signUp(email);
  await auth('sendOobCode', { requestType: 'PASSWORD_RESET', email });
  const { oobCodes } = await (await fetch(AUTH + 'emulator/v1/projects/demo-wedding/oobCodes')).json();
  await auth('resetPassword', { oobCode: oobCodes.findLast(c => c.email === email).oobCode, newPassword: 'test-only-123' });
  const { idToken, localId } = await auth('signInWithPassword', { email, password: 'test-only-123', returnSecureToken: true });
  return { token: idToken, uid: localId, email };
}
const call = async (who, method, path, fields, query = '') => (await fetch(`${DB}/${path}${query}`, {
  method, headers: { 'Content-Type': 'application/json', ...(who && { Authorization: 'Bearer ' + who.token }) },
  body: fields && JSON.stringify({ fields }) })).status;
const str = stringValue => ({ stringValue }), map = fields => ({ mapValue: { fields } });

const owner = await person('owner@wedding.example'), studio = await person('studio@test.example'), rival = await person('rival@test.example');
const ann = await person('ann@test.example'), bob = await person('bob@test.example');
const unconfirmed = await signUp('typed@test.example'), typed = { token: unconfirmed.idToken, uid: unconfirmed.localId, email: 'typed@test.example' }; // never confirmed
const event = (by, people, more) => ({ owner: str(by.uid), ownerEmail: str(by.email), title: str('Wedding'), folder: str('folder-studio'), private: { booleanValue: false },
  photos: map({}), labels: map({}), people: { arrayValue: { values: people.map(str) } }, ...more });
const E = `events/${studio.uid}event1`, guests = ['ann@test.example', 'bob@test.example', 'typed@test.example'];

// Anyone with a confirmed email can make an event, in their own name only.
assert.equal(await call(studio, 'PATCH', E, event(studio, guests)), 200);
assert.equal(await call(rival, 'PATCH', `events/${rival.uid}event1`, event(rival, ['ann@test.example'])), 200);
for (const [who, bad] of [[typed, event(typed, guests)], [null, event(studio, guests)], [rival, event(studio, guests)], [studio, event(studio, [])],
  [studio, event(studio, Array(11).fill('a@b.co'))], [studio, event(studio, guests, { private: { booleanValue: true } })], [studio, event(studio, guests, { extra: str('x') })]])
  assert.equal(await call(who, 'PATCH', `events/${who?.uid}bad`, bad), 403);

// Only its photographer and its confirmed guests can see it.
for (const who of [studio, ann, bob]) assert.equal(await call(who, 'GET', E), 200);
for (const who of [rival, owner, typed, null]) assert.equal(await call(who, 'GET', E), 403);
const query = (who, field, op, value) => post(DB + ':runQuery', { structuredQuery: { from: [{ collectionId: 'events' }], where: { fieldFilter: { field: { fieldPath: field }, op, value } } } }, who.token);
assert.equal((await query(studio, 'owner', 'EQUAL', str(studio.uid))).length, 1);
assert.equal((await query(ann, 'people', 'ARRAY_CONTAINS', str(ann.email))).length, 2);
assert.equal((await query(rival, 'owner', 'EQUAL', str(studio.uid))).status, 403);
assert.equal(await call(ann, 'GET', 'events'), 403);

// The photographer can edit it, but not hand it over, swap the folder or make it private.
const mask = f => '?updateMask.fieldPaths=' + f;
assert.equal(await call(studio, 'PATCH', E, { title: str('Asha & Ravi') }, mask('title')), 200);
assert.equal(await call(studio, 'PATCH', E, { due: str('2027-01-15') }, mask('due')), 200);
assert.equal(await call(studio, 'PATCH', E, { due: str('x'.repeat(99)) }, mask('due')), 403);
for (const [f, v] of [['owner', str(rival.uid)], ['folder', str('other-folder')], ['private', { booleanValue: true }]]) assert.equal(await call(studio, 'PATCH', E, { [f]: v }, mask(f)), 403);
for (const who of [ann, rival, null]) assert.equal(await call(who, 'PATCH', E, { title: str('x') }, mask('title')), 403);

// Someone invited can add people to the event, but not remove, rename or change anything else.
const list = (...emails) => ({ arrayValue: { values: emails.map(str) } }), both = '?updateMask.fieldPaths=people&updateMask.fieldPaths=labels';
assert.equal(await call(studio, 'PATCH', E, { labels: map({ 'bob@test.example': str('Bob') }) }, mask('labels')), 200);
const eve = await person('eve@test.example'), more = [...guests, eve.email];
for (const [who, people, labels] of [[ann, guests.slice(0, 2), { 'bob@test.example': str('Bob') }], [ann, more, { 'bob@test.example': str('Not Bob') }], [ann, more, {}],
  [ann, [...more, ...Array(7).fill('a@b.co')], { 'bob@test.example': str('Bob') }], [eve, more, { 'bob@test.example': str('Bob') }], [typed, more, { 'bob@test.example': str('Bob') }]])
  assert.equal(await call(who, 'PATCH', E, { people: list(...people), labels: map(labels) }, both), 403);
assert.equal(await call(eve, 'GET', E), 403);
assert.equal(await call(ann, 'PATCH', E, { people: list(...more), labels: map({ 'bob@test.example': str('Bob'), [eve.email]: str('Eve') }) }, both), 200);
assert.equal(await call(eve, 'GET', E), 200);

// A group shows its photos to the invited friends only, and does not open the event.
const friend = await person('friend@test.example'), G = 'groups/anngroup1234';
const group = (by, more) => ({ owner: str(by.uid), ownerEmail: str(by.email), event: str(studio.uid + 'event1'), host: str(studio.uid), title: str('Friends'), photos: map({ a: str('photo-a') }), labels: map({}), people: list(friend.email), ...more });
for (const [who, bad] of [[rival, group(rival)], [typed, group(typed)], [null, group(ann)], [bob, group(ann)], [ann, group(ann, { host: str(ann.uid) })], [ann, group(ann, { event: str('missing12345') })],
  [ann, group(ann, { people: list(...Array(51).fill('a@b.co')) })], [ann, group(ann, { extra: str('x') })]]) assert.equal(await call(who, 'PATCH', 'groups/badgroup1234', bad), 403);
assert.equal(await call(ann, 'PATCH', G, group(ann)), 200);
for (const who of [ann, friend, studio]) assert.equal(await call(who, 'GET', G), 200);
for (const who of [bob, rival, typed, null]) assert.equal(await call(who, 'GET', G), 403);
for (const path of [E, E + '/picks', 'groups']) assert.equal(await call(friend, 'GET', path), 403);
for (const who of [friend, studio, bob]) assert.equal(await call(who, 'PATCH', G, { people: list(rival.email) }, mask('people')), 403);
assert.equal(await call(ann, 'PATCH', G, { host: str(ann.uid) }, mask('host')), 403);
assert.equal(await call(studio, 'PATCH', E, { people: list(...more.slice(1)) }, mask('people')), 200);
assert.equal(await call(ann, 'PATCH', G, { people: list(friend.email, rival.email) }, mask('people')), 403, 'someone removed from the event cannot share its photos further');
assert.equal(await call(studio, 'PATCH', E, { people: list(...more) }, mask('people')), 200);
assert.equal(await call(ann, 'PATCH', G, { people: list() }, mask('people')), 200);
assert.equal(await call(friend, 'GET', G), 403);
for (const who of [friend, bob, rival]) assert.equal(await call(who, 'DELETE', G), 403);
assert.equal(await call(studio, 'DELETE', G), 200, 'the photographer can close groups of the event');

// Guests write only their own selection.
const ids = { ids: map({ a: { booleanValue: true } }) }, A = E + '/picks/ann@test.example';
assert.equal(await call(ann, 'PATCH', A, ids), 200);
for (const who of [bob, studio, rival, typed, null]) assert.equal(await call(who, 'PATCH', A, ids), 403);
for (const who of [studio, bob]) assert.equal(await call(who, 'GET', E + '/picks'), 200);
for (const who of [rival, typed, null]) assert.equal(await call(who, 'GET', E + '/picks'), 403);
assert.equal(await call(ann, 'PATCH', A, { ...ids, x: str('x') }), 403);

// Grouped taps reach the database as one write, and leave what another phone chose.
let writes = 0;
const grouped = collectTaps({ read: () => null, write() {}, quiet: 50, save: async (_, photos) => {
  writes++;
  const names = Object.keys(photos), on = names.filter(n => photos[n]);
  assert.equal(await call(ann, 'PATCH', A, { ids: map(Object.fromEntries(on.map(n => [n, { booleanValue: true }]))) }, '?' + names.map(n => 'updateMask.fieldPaths=ids.' + n).join('&')), 200);
} });
for (const p of ['b', 'c', 'd', 'e', 'f']) grouped.add('E', p, true);
grouped.add('E', 'f', false);
while (grouped.has('E')) await new Promise(r => setTimeout(r, 20));
const chosenNow = (await (await fetch(`${DB}/${A}`, { headers: { Authorization: 'Bearer ' + ann.token } })).json()).fields.ids.mapValue.fields;
assert.deepEqual([writes, Object.keys(chosenNow).sort()], [1, ['a', 'b', 'c', 'd', 'e']]);

// A selection can change at any time. The time of the change comes from the server. Selections sent as final before stay open too.
const stamp = (who, path) => post(DB + ':commit', { writes: [{ update: { name: DB.slice(DB.indexOf('projects/')) + '/' + path, ...{ fields: ids } }, updateMask: { fieldPaths: ['ids'] }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] }] }, who.token);
assert.equal((await stamp(ann, A)).status, 200);
assert.equal((await stamp(bob, A)).status, 403);
assert.equal(await call(ann, 'PATCH', A, { at: { timestampValue: '2020-01-01T00:00:00Z' } }, mask('at')), 403, 'no made-up dates');
assert.equal(await call(ann, 'PATCH', A, { done: { nullValue: null } }, mask('done')), 403);
assert.equal(await call({ token: 'owner' }, 'PATCH', A, { done: { timestampValue: '2026-01-01T00:00:00Z' } }, mask('done')), 200);
assert.equal(await call(ann, 'PATCH', A, { ids: map({}) }, mask('ids')), 200, 'an old final selection can be changed');
assert.equal((await stamp(ann, A)).status, 200);
assert.equal(await call(studio, 'PATCH', A, { ids: map({}) }, mask('ids')), 403, 'the photographer cannot change what was chosen');

// drive-script opens the owner's restricted folders only for private events, and only photos inside them.
const drive = fakeDrive({ 'folder-owner': { 'photo-owner': 'a.jpg', 'folder-haldi': { name: 'Haldi', photos: { 'photo-haldi': 'h.jpg' } } }, 'folder-secret': { 'photo-secret': 'b.jpg' } }, Buffer.from('image'));
const P = owner.uid + 'private1', photos = (who, id, ev = P) => drive({ action: 'photos', event: ev, ids: [id], token: who.token });
assert.equal(await call(owner, 'PATCH', 'events/' + P, event(owner, ['ann@test.example'], { folder: str('folder-owner'), private: { booleanValue: true } })), 200);
for (const who of [owner, ann]) assert.ok((await photos(who, 'photo-owner')).photos['photo-owner']);
assert.ok((await photos(ann, 'photo-haldi')).photos['photo-haldi'], 'subfolders count');
assert.deepEqual((await photos(ann, 'photo-secret')).photos, {});
for (const who of [bob, rival, studio, typed]) assert.ok((await photos(who, 'photo-owner')).error);
assert.equal(await call(rival, 'PATCH', `events/${rival.uid}steal`, event(rival, guests, { folder: str('folder-secret') })), 200);
assert.ok((await photos(rival, 'photo-secret', rival.uid + 'steal')).error, 'naming a folder must not open it');
assert.equal((await drive({ action: 'scan', folder: 'folder-owner', token: owner.token })).files.map(f => f.name).join(), 'a.jpg,Haldi / h.jpg');
for (const token of [ann.token, studio.token, typed.token, 'x'.repeat(30)]) assert.ok((await drive({ action: 'scan', folder: 'folder-owner', token })).error);

// Emails: only to people on the list, only by someone with access, and typed names cannot carry links or HTML.
const sent = [], mailer = fakeDrive({}, null, sent), G2 = 'groups/mailgroup1234';
const invite = (who, to, more) => mailer({ action: 'invite', event: studio.uid + 'event1', to, token: who.token, ...more });
assert.equal(await call(studio, 'PATCH', E, { title: str('<b>Asha</b> & Ravi https://evil.example') }, mask('title')), 200);
assert.ok((await invite(studio, 'bob@test.example')).sent);
assert.equal(sent[0].to + sent[0].replyTo, 'bob@test.example' + studio.email);
assert.ok(sent[0].htmlBody.includes(`?e=${studio.uid}event1`) && sent[0].htmlBody.includes('Hello Bob,') && sent[0].htmlBody.includes('15 January 2027'));
assert.ok(!/<b>|evil\.example/.test(sent[0].htmlBody + sent[0].subject.replace('<b>', '')));
for (const [who, to] of [[studio, 'stranger@test.example'], [rival, 'bob@test.example'], [typed, 'bob@test.example'], [studio, 'a@b.co,c@d.co']]) assert.ok((await invite(who, to)).error);
assert.equal(await call(ann, 'PATCH', G2, group(ann)), 200);
assert.ok((await invite(ann, friend.email, { event: 'mailgroup1234', group: true })).sent);
assert.match(sent[1].subject, /^ann@test\.example shared photos/);
assert.ok((await mailer({ action: 'reset', email: ann.email })).sent && sent[2].htmlBody.includes('mode=resetPassword'));
assert.ok((await mailer({ action: 'reset', email: 'nobody@test.example' })).sent && sent.length === 3, 'must not tell who has an account');
assert.ok((await mailer({ action: 'verify', token: typed.token })).sent && sent[3].to === typed.email && sent[3].htmlBody.includes('mode=verifyEmail'));
for (let i = 0; i < 4; i++) await mailer({ action: 'reset', email: ann.email });
assert.ok((await mailer({ action: 'reset', email: ann.email })).error, 'one inbox cannot be flooded');
const few = [], late = fakeDrive({}, null, few, 51); // one more than is kept for invitations
assert.ok((await late({ action: 'reset', email: ann.email })).sent && few.length === 1);
assert.ok((await late({ action: 'reset', email: bob.email })).error && (await late({ action: 'verify', token: typed.token })).error, 'the last emails of the day are for invitations');
assert.ok((await late({ action: 'invite', event: studio.uid + 'event1', to: 'bob@test.example', token: studio.token })).sent && few.length === 2);
if (process.env.MAIL_OUT) sent.slice(0, 4).forEach((m, i) => writeFileSync(`${process.env.MAIL_OUT}/mail${i}.html`, m.htmlBody));

// Only the photographer decides about downloads. Groups of the event follow.
const yes = { booleanValue: true }, no = { booleanValue: false }, G3 = 'groups/lockgroup1234';
for (const who of [ann, rival, null]) assert.equal(await call(who, 'PATCH', E, { downloads: no }, mask('downloads')), 403);
assert.equal(await call(studio, 'PATCH', E, { downloads: str('no') }, mask('downloads')), 403);
assert.equal(await call(studio, 'PATCH', E, { downloads: no }, mask('downloads')), 200);
for (const more of [{}, { downloads: yes }]) assert.equal(await call(ann, 'PATCH', G3, group(ann, more)), 403, 'a group cannot open downloads again');
assert.equal(await call(ann, 'PATCH', G3, group(ann, { downloads: no })), 200);
for (const who of [ann, friend, rival, bob]) assert.equal(await call(who, 'PATCH', G3, { downloads: yes }, mask('downloads')), 403);
assert.equal(await call(studio, 'PATCH', G3, { downloads: yes, title: str('x') }, mask('downloads') + '&updateMask.fieldPaths=title'), 403);
assert.equal(await call(studio, 'PATCH', G3, { downloads: yes }, mask('downloads')), 200);
assert.equal(await call(studio, 'PATCH', E, { downloads: yes }, mask('downloads')), 200);

// Someone who deletes their account takes only themselves off the lists, with their own selection.
const zoe = await person('zoe@test.example'), E3 = `events/${studio.uid}event3`, Z = E3 + '/picks/' + zoe.email;
const named = { labels: map({ [zoe.email]: str('Zoe'), [bob.email]: str('Bob') }) }, bobOnly = map({ [bob.email]: str('Bob') });
assert.equal(await call(studio, 'PATCH', E3, event(studio, [zoe.email, bob.email], named)), 200);
assert.equal(await call(zoe, 'PATCH', Z, ids), 200);
for (const [who, people, labels] of [[zoe, [], map({})], [zoe, [zoe.email], map({ [zoe.email]: str('Zoe') })], [zoe, [bob.email], map({})], [zoe, [bob.email], named.labels], [zoe, [bob.email, 'new@test.example'], bobOnly], [bob, [bob.email], bobOnly], [rival, [bob.email], bobOnly]])
  assert.equal(await call(who, 'PATCH', E3, { people: list(...people), labels }, both), 403);
assert.equal(await call(zoe, 'PATCH', E3, { people: list(bob.email), labels: bobOnly, title: str('x') }, both + '&updateMask.fieldPaths=title'), 403);
for (const who of [bob, rival, null]) assert.equal(await call(who, 'DELETE', Z), 403);
assert.equal(await call(zoe, 'DELETE', Z), 200);
assert.equal(await call(zoe, 'PATCH', E3, { people: list(bob.email), labels: bobOnly }, both), 200);
assert.equal(await call(zoe, 'GET', E3), 403);
assert.equal(await call(bob, 'PATCH', E3, { people: list(), labels: map({}) }, both), 200, 'the last person can leave too');
assert.equal(await call(studio, 'PATCH', E3, { title: str('Still works') }, mask('title')), 200);
assert.equal(await call(ann, 'PATCH', G2, group(ann, { people: list(friend.email, zoe.email) })), 200);
assert.equal(await call(zoe, 'PATCH', G2, { people: list(), labels: map({}) }, both), 403);
assert.equal(await call(zoe, 'PATCH', G2, { people: list(friend.email), labels: map({}) }, both), 200);
assert.equal(await call(zoe, 'GET', G2), 403);

// Removing a guest, or the event, ends access.
assert.equal(await call(studio, 'PATCH', E, { people: { arrayValue: { values: [str('bob@test.example')] } } }, mask('people')), 200);
assert.equal(await call(ann, 'GET', E), 403);
assert.equal(await call(ann, 'PATCH', A, ids, mask('ids')), 403);
assert.equal(await call(ann, 'DELETE', 'events/' + P), 403);
assert.equal(await call(owner, 'DELETE', 'events/' + P), 200);
assert.ok((await photos(ann, 'photo-owner')).error);

// A deleted event takes the selections with it, and nobody can make an event in its place.
assert.equal(await call(studio, 'PATCH', E, { renamed: map({ a: str('b.jpg') }) }, mask('renamed')), 200);
for (const who of [bob, rival, null]) assert.equal(await call(who, 'DELETE', A), 403);
assert.equal(await call(studio, 'DELETE', E), 200); // as before this rule: the selection of ann is left behind
assert.equal(await call(ann, 'PATCH', E, event(ann, [ann.email])), 403);
assert.equal(await call(ann, 'GET', E + '/picks'), 403);
assert.equal(await call(studio, 'PATCH', E, event(studio, guests)), 200);
assert.equal(await call(studio, 'DELETE', A), 200);
assert.equal(await call(studio, 'GET', A), 404);
console.log('All privacy checks passed');
