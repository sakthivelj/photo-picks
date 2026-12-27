import { firebaseConfig, driveScript } from './config.js?v=1087d7b5';
import { groups, byName, baseOf, daysLeft } from './groups.js?v=1087d7b5';
import { collectTaps, pauseWhenAway } from './quota.js?v=1087d7b5';
import * as Face from './face.js?v=1087d7b5';
const sdk = 'https://www.gstatic.com/firebasejs/13.5.1/';
const [{ initializeApp, deleteApp }, A, F] = await Promise.all(['app', 'auth', 'firestore'].map(n => import(`${sdk}firebase-${n}.js`)));

const params = new URLSearchParams(location.search);
const emu = location.hostname === 'localhost' && params.has('emu'); // local testing only
const app = initializeApp(emu ? { projectId: 'demo-wedding', apiKey: 'demo', authDomain: 'demo-wedding.firebaseapp.com' } : firebaseConfig);
const auth = A.getAuth(app);
// Saved on the device first, so a selection survives a lost connection or a closed tab.
const db = F.initializeFirestore(app, { localCache: F.persistentLocalCache({
  cacheSizeBytes: F.CACHE_SIZE_UNLIMITED, tabManager: F.persistentMultipleTabManager() }) });
if (emu) {
  A.connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });
  F.connectFirestoreEmulator(db, 'localhost', 8080);
}

const $ = id => document.getElementById(id);
const el = (tag, cls, text, ...children) => { const e = Object.assign(document.createElement(tag), { className: cls || '', textContent: text || '' }); e.append(...children); return e; };
const button = (text, onclick, cls) => Object.assign(el('button', cls, text), { onclick, type: 'button' });
const site = location.origin + location.pathname;

// ---------- State ----------
let user, uid, leaving = false;
const lists = {};             // events I run, events I am invited to: Map of id -> event
const picks = new Map();      // event id -> { email: { ids, at, pending } }; at is the time of the last change
const stored = new Map();     // the same, without the taps that are not saved yet
const stopPicks = new Map(), onServer = new Set();
let stopLists = [];
let taps; // selections of this person that the server does not have yet
let eventId = params.get('e') || '', tab = '';
let part = null; // the section shown; null means all of them
let ids = {}, renamed = {}, names = [], shown = [], order = [], current;
const cards = new Map(), bigs = new Map();

// A group is a set of photos that a client shares with friends. It opens like an event, but nobody selects in it.
const LISTS = ['mine', 'invited', 'groups', 'inGroups'];
const ready = () => LISTS.every(key => lists[key]);
const event = () => LISTS.map(key => lists[key]?.get(eventId)).find(Boolean);
const isGroup = e => !!e?.host;
const runs = e => e?.owner === uid;
const isGuest = e => !!e?.people.includes(user);
const pickOf = (id, email) => picks.get(id)?.[email] || { ids: {} };
const mine = () => pickOf(eventId, user);
const canPick = () => isGuest(event()) && !isGroup(event());
// A photo from a subfolder is named "Haldi / IMG_001.jpg"; the part before the slash is its section.
const partOf = name => name.includes(' / ') ? name.slice(0, name.indexOf(' / ')) : '';
// A photo renamed in Drive keeps its first name in the database, because selections are saved by it. People see the new one.
const nowNamed = name => Object.hasOwn(renamed, name) ? name.slice(0, name.length - baseOf(name).length) + renamed[name] : name;
const shortName = name => baseOf(nowNamed(name));
const inPart = () => part === null ? names : names.filter(n => partOf(n) === part);
function dueText(e) {
  if (!e.due) return '';
  const left = daysLeft(e.due), date = new Date(e.due + 'T00:00').toLocaleDateString([], { dateStyle: 'medium' });
  return left < 0 ? `The last date was ${date}` : `Choose by ${date} (${left === 0 ? 'today' : left === 1 ? '1 day left' : left + ' days left'})`;
}
const isLate = e => dueText(e).startsWith('The last');
const isFinished = e => runs(e) && !isGroup(e) && daysLeft(e.due) < -90;
const nameOf = (e, email) => e.labels[email] || email;
const chosen = (e, email, id) => { const p = pickOf(id, email).ids; return Object.keys(p).filter(n => Object.hasOwn(e.photos, n)).length; };
// Every photo that at least one person selected.
const pickedByAny = (id, e) => groups(Object.keys(e.photos).sort(), e.people.map(p => pickOf(id, p).ids)).flatMap(g => g.names);
const day = t => t.toDate().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

const explain = e => e.code === 'permission-denied' ? 'This login does not have access.'
  : ['unavailable', 'auth/network-request-failed'].includes(e.code) ? 'No internet connection. Check it and try again.'
  : e.code === 'auth/too-many-requests' ? 'Too many tries. Wait a few minutes and try again.'
  : 'Something went wrong: ' + (e.code || e.message);
let notice = '', noticeTimer;
function say(text) { // stays for a while, even when new data redraws the page
  notice = $('status').textContent = text;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice = ''; draw(); }, 6000);
}
// The loading screen stays until there is something to show.
function booted() { $('boot')?.classList.add('done'); setTimeout(() => $('boot')?.remove(), 400); }
const fail = e => { booted(); console.error(e); $('error').textContent = explain(e); };

// ---------- Signing in ----------
const note = text => { $('loginNote').textContent = text; };
$('google').onclick = async () => {
  note('');
  const google = new A.GoogleAuthProvider();
  google.setCustomParameters({ prompt: 'select_account' });
  try { await A.signInWithPopup(auth, google); }
  catch (e) {
    if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) return;
    note(e.code === 'auth/popup-blocked' ? 'Your browser blocked the Google window. Allow pop-ups for this site and try again.' : explain(e));
  }
};
$('peek').onchange = () => { $('pass').type = $('peek').checked ? 'text' : 'password'; };
const typedEmail = () => $('user').value.trim().toLowerCase();
$('login').onsubmit = async ev => {
  ev.preventDefault();
  note('');
  try { await A.signInWithEmailAndPassword(auth, typedEmail(), $('pass').value); }
  catch (e) {
    note(['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found', 'auth/invalid-email'].includes(e.code)
      ? 'Wrong email or password. New here? Press Create account. Invited? Get a password link.' : explain(e));
  }
};
$('join').onclick = async () => {
  note('');
  if (!$('user').value || !$('user').reportValidity()) return note('Type your email first.');
  // The password is chosen from the emailed link, so nobody can prepare a login with someone else's email.
  try { await invite(typedEmail()); note(`We sent a link to ${typedEmail()}. Open it to choose your password. Check the spam folder too.`); }
  catch (e) { note(explain(e)); }
};
// Links in emails open here when the action URL in Firebase points to this site (see README).
async function openLink() {
  const code = params.get('oobCode');
  if (!code) return start();
  history.replaceState(null, '', site + (emu ? '?emu' : ''));
  const stop = text => { note(text); start(); };
  // Links that only confirm an email are refused: the account behind them can have a password someone else chose.
  if (params.get('mode') !== 'resetPassword') return stop('This link is not used here. Type your email and get a password link instead.');
  let email;
  try { email = await A.verifyPasswordResetCode(auth, code); }
  catch (e) { return stop(/action-code/.test(e.code) ? 'This link has expired or was used before. Get a new password link.' : explain(e)); }
  booted();
  $('welcome').hidden = false;
  $('login').classList.add('setting');
  $('login').querySelector('h2').textContent = 'Choose your password';
  $('login').querySelector('.main').textContent = 'Save password';
  Object.assign($('user'), { value: email, readOnly: true });
  $('pass').autocomplete = 'new-password';
  $('login').onsubmit = async ev => {
    ev.preventDefault();
    note('');
    if ($('pass').value.length < 8) return note('Use a password with at least 8 characters.');
    try { await A.confirmPasswordReset(auth, code, $('pass').value); }
    catch (e) { return note(e.code === 'auth/weak-password' ? 'Use a longer password.' : /action-code/.test(e.code) ? 'This link has expired. Reload the page and get a new password link.' : explain(e)); }
    try { await A.signInWithEmailAndPassword(auth, email, $('pass').value); start(); } catch { location.reload(); } // the password is saved, so they can sign in
  };
}
// drive-script sends designed emails from the site owner's Gmail. If it cannot, Firebase sends its plain one, which often lands in spam.
const mail = (request, plain) => script(request).catch(e => { console.error(e); return plain(); });
const sendPasswordLink = email => mail({ action: 'reset', email }, () => A.sendPasswordResetEmail(auth, email, { url: site }));
$('reset').onclick = async () => {
  note('');
  if (!$('user').value || !$('user').reportValidity()) return note('Type your email first.');
  try { await sendPasswordLink(typedEmail()); note('If this email has an account, a password link is on its way. Check your inbox and spam folder.'); }
  catch (e) { note(explain(e)); }
};

const start = () => A.onAuthStateChanged(auth, async u => {
  $('welcome').hidden = !!u;
  $('top').hidden = !u;
  if (!u) { booted(); if (user && !leaving) location.reload(); return; } // signed out in another tab
  if (user) return location.reload(); // someone else signed in from another tab
  user = u.email.toLowerCase();
  uid = u.uid;
  $('pass').value = '';
  $('who').textContent = myName() || user;
  if (!u.emailVerified) return askToConfirm();
  // The rules read the login token, which can be older than the confirmation.
  try { if (!(await u.getIdTokenResult()).claims.email_verified) await u.getIdToken(true); } catch (e) { console.error(e); } // offline: the saved copy still opens
  taps = collectTaps({ read: () => read('taps:' + uid), write: all => Object.keys(all).length ? write('taps:' + uid, all) : localStorage.removeItem('taps:' + uid), save: savePicks, changed: id => { mix(id); if (id === eventId || !eventId) refresh(); } });
  taps.recover();
  listen();
  pauseWhenAway({ page: document, ready: allSaved, pause, resume: listen });
  draw();
});

const listQuery = key => F.query(F.collection(db, /groups/i.test(key) ? 'groups' : 'events'),
  ['mine', 'groups'].includes(key) ? F.where('owner', '==', uid) : F.where('people', 'array-contains', user));

function askToConfirm() {
  booted();
  $('home').hidden = true;
  const send = button('Send me a password link', async () => {
    try { await sendPasswordLink(user); send.textContent = 'Sent'; send.disabled = true; } catch (e) { fail(e); }
  }, 'main');
  $('main').replaceChildren(el('div', 'empty', '', el('h2', '', 'Confirm your email'),
    el('p', '', `To show that ${user} is your email, choose a new password with the link we send you. Then sign in with it. Check the spam folder too.`),
    send, button('I have done it. Sign in', () => $('out').click())));
}
openLink();

// ---------- Live data ----------
function listen() { stopLists = LISTS.map(key => watch(key, listQuery(key))); }
// Another open tab keeps its own live updates. What is on screen stays, and the copy on this device fills it in again first.
function pause() {
  for (const stop of [...stopLists, ...stopPicks.values()]) stop();
  stopPicks.clear();
  for (const [id, all] of stored) { if (all[user]) all[user].pending = false; mix(id); } // it was all saved just before
}
// ponytail: every event downloads its whole photo list; move photos to their own document if people keep many events.
function watch(key, query) {
  let began = false;
  return F.onSnapshot(query, { includeMetadataChanges: true }, s => {
    if (!began && nothingYet(s) && lists[key]?.size) return;
    began = true;
    // The rules can only answer for an event once the server has it.
    for (const d of s.docs) if (!d.metadata.hasPendingWrites) onServer.add(d.id);
    lists[key] = new Map(s.docs.map(d => [d.id, d.data()]));
    if (!ready()) return;
    const all = new Set([...lists.mine.keys(), ...lists.invited.keys()]);
    for (const [id, stop] of stopPicks) if (!all.has(id)) { stop(); stopPicks.delete(id); picks.delete(id); stored.delete(id); }
    for (const id of all) if (!stopPicks.has(id) && onServer.has(id)) watchPicks(id);
    readPhotos();
    draw();
  }, fail);
}
// Without a connection and without storage, a new start knows nothing at first. What is on screen is better.
const nothingYet = s => s.empty && s.metadata.fromCache;
function watchPicks(id) {
  let began = false;
  stopPicks.set(id, F.onSnapshot(F.collection(db, 'events', id, 'picks'), { includeMetadataChanges: true }, s => {
    if (!began && nothingYet(s) && Object.keys(stored.get(id) || {}).length) return;
    began = true;
    const before = picks.get(id);
    stored.set(id, Object.fromEntries(s.docs.map(d => {
      const { ids = {}, at } = d.data({ serverTimestamps: 'estimate' });
      return [d.id, { ids, at, pending: d.metadata.hasPendingWrites }];
    })));
    mix(id);
    if (id === eventId || !eventId) refresh();
    if (before && id === eventId && runs(event())) tellChanges(before);
  }, e => {
    stopPicks.delete(id);
    if (!lists.mine.has(id) && !lists.invited.has(id)) return;
    if (e.code !== 'permission-denied') return fail(e);
    // The event was deleted, or this person was removed. The list of events may not hear of it by itself.
    lists.mine.delete(id);
    lists.invited.delete(id);
    picks.delete(id);
    stored.delete(id);
    readPhotos();
    draw();
  }));
}
// Tells the photographer what someone just selected or unselected.
function tellChanges(before) {
  const e = event();
  for (const p of e.people) {
    if (p === user) continue;
    const old = before[p]?.ids || {}, now = pickOf(eventId, p).ids;
    const news = [['selected', Object.keys(now).filter(n => !old[n])], ['unselected', Object.keys(old).filter(n => !now[n])]].filter(([, list]) => list.length);
    if (news.length) say(`${nameOf(e, p)} ${news.map(([what, list]) => `${what} ${list.length === 1 ? shortName(list[0]) : list.length + ' photos'}`).join(', ')}`);
  }
}
function readPhotos() {
  const old = ids, before = renamed, e = event();
  ids = e?.photos || {};
  renamed = e?.renamed || {};
  names = Object.keys(ids).sort();
  for (const name of cards.keys()) if (old[name] !== ids[name] || before[name] !== renamed[name]) { cards.delete(name); bigs.delete(name); }
}
function openEvent(id) {
  taps?.send();
  eventId = id;
  hunt = null;
  who = '';
  pointing = false;
  tab = '';
  part = null;
  cards.clear();
  bigs.clear();
  $('error').textContent = '';
  readPhotos();
  draw();
  scrollTo(0, 0);
  if (!still.matches) $('main').animate([{ opacity: 0, translate: '0 14px' }, {}], { duration: 260, easing: 'ease-out' });
}
$('home').onclick = () => openEvent('');

// ---------- Drawing ----------
function refresh() {
  marks();
  if (current && canPick()) setPick($('bigPick'), current);
  if (tab === 'all' && $('main').querySelector('.grid')) drawPanels();
  else draw();
}

// Empty frames in the place of the photos that are on their way.
function loading() {
  if ($('main').querySelector('.blank')) return;
  $('main').replaceChildren(Object.assign(el('p', 'help', 'Loading your photos'), { role: 'status' }), el('div', 'grid', '', ...Array.from({ length: 12 }, () => el('div', 'blank'))));
}
function draw() {
  const e = event();
  $('home').hidden = !eventId;
  $('title').textContent = 'Pick My Frames';
  $('status').textContent = notice;
  if (!ready()) return loading();
  booted();
  if (!eventId) return drawHome();
  if (!e) return void $('main').replaceChildren(el('div', 'empty', '', el('p', '', `This event is not shared with ${user}. Ask the person who invited you which email they used.`)));
  if (isGroup(e)) return drawGroup(e);
  if (!picks.has(eventId)) return loading();
  seen(eventId);
  tab ||= runs(e) ? 'sel' : 'all';
  const bar = el('div', 'bar');
  if (canPick() && !pointing) bar.append(chooseButton());
  for (const [key, text] of [['all', 'All photos'], ['sel', 'Selected photos'], ['me', 'People']])
    bar.append(Object.assign(button(text, () => { tab = key; pointing = false; draw(); }, tab === key ? 'on' : ''), { id: 'tab-' + key }));
  $('main').replaceChildren(el('div', '', ''), bar, ...(tab === 'all' ? [...partButtons(), all()] : tab === 'me' ? [peopleButtons(), ...partButtons(), ...photosOfPerson()] : selected(e)));
  $('main').firstChild.id = 'panels';
  drawPanels();
  marks();
}
function partButtons() {
  const count = new Map();
  for (const n of names) count.set(partOf(n), (count.get(partOf(n)) || 0) + 1);
  if (part !== null && !count.has(part)) part = null;
  if (count.size < 2) return [];
  const one = (key, text, n) => Object.assign(button(`${text} (${n})`, () => { part = key; draw(); }, part === key ? 'on' : ''), { ariaPressed: part === key });
  return [el('div', 'parts', '', one(null, 'All', names.length), ...[...count].map(([key, n]) => one(key, key || 'Other photos', n)))];
}
function all() {
  shown = inPart();
  return el('div', 'grid', '', ...shown.map(card));
}
function selected(e) {
  const by = groups(names, e.people.map(p => pickOf(eventId, p).ids));
  shown = by.flatMap(g => g.names);
  if (!shown.length) return [el('p', 'help', 'No photos selected yet. They appear here as soon as someone selects one.')];
  return by.filter(g => g.names.length).map(({ count, names }, _, sections) => {
    const copy = button('Copy photo names', () => navigator.clipboard.writeText(names.map(nowNamed).join('\n')).then(() => { copy.textContent = 'Copied'; }, fail));
    const title = e.people.length === 1 ? 'Selected' : count === e.people.length ? 'Selected by everyone' : `Selected by ${count} of ${e.people.length}`;
    const save = sections.length > 1 ? saveButtons(() => names, () => pickedByAny(eventId, event())) : []; // with one section, the buttons at the top do the same
    return el('section', '', '', el('div', 'head', '', el('h2', '', `${title} (${names.length})`), ...save, copy), el('div', 'grid', '', ...names.map(card)));
  });
}

// The photographer can turn downloads off for everyone else. It hides the buttons; the folder itself stays shared by link.
const canSave = e => !e.private && (e.downloads !== false || (e.host || e.owner) === uid);
// Restricted folders cannot be read at full size, so their events have no buttons.
// keep: everything that may stay in the folder from before, when that is more than the list.
function saveButtons(list, keep = list) {
  if (!canSave(event())) return [];
  return [button('Copy to Google Drive', () => copyToDrive(list(), keep())), button('Download', () => download(list(), keep()))].map(b => Object.assign(b, { disabled: !list().length }));
}

// Up to three photos of an event, the selected ones first. Restricted folders have no cover.
function cover(id, e) {
  if (e.private) return [];
  const first = isGroup(e) ? [] : pickedByAny(id, e), photos = [...new Set([...first, ...Object.keys(e.photos).sort()])].slice(0, 3);
  return [el('div', 'cover', '', ...(photos.length === 2 ? photos.slice(0, 1) : photos).map(n => {
    const img = Object.assign(el('img'), { alt: '', onerror: () => { img.onerror = () => img.remove(); img.src = sources[1](encodeURIComponent(e.photos[n]), 480); } });
    img.src = sources[0](encodeURIComponent(e.photos[n]), 480);
    return img;
  }))];
}
// Who made an event, when their name is known: guests are not shown an email. Groups say who shared them instead.
function madeBy(e) {
  const name = e.labels[e.ownerEmail];
  if (isGroup(e) || !name) return [];
  return [el('span', 'by', '', Object.assign(el('span', 'avatar', [...name][0].toUpperCase()), { ariaHidden: 'true' }), el('span', '', `Created by ${name}`))];
}
// The top of an event or group: its name, how far it is, and what to do with it.
const topOf = (e, line, actions, quiet = []) => el('div', 'top', '', el('div', '', '', el('h1', '', e.title), ...madeBy(e), el('p', 'count2', line), ...(e.due ? [el('p', isLate(e) ? 'late' : 'help', dueText(e))] : [])),
  el('div', 'actions', '', ...actions), ...(quiet.length ? [el('div', 'quiet', '', ...quiet)] : []));

function drawHome() {
  if (document.activeElement?.id === 'myName') return; // do not wipe a name being typed; leaving the box redraws
  const tile = (id, e) => {
    const state = isGroup(e) ? runs(e) ? `Shared with ${e.people.length} ${e.people.length === 1 ? 'person' : 'people'}` : `Shared by ${nameOf(e, e.ownerEmail)}` : `${(runs(e) ? pickedByAny(id, e).length : chosen(e, user, id))} selected so far`;
    const b = button('', () => openEvent(id), 'event');
    b.append(...cover(id, e), ...(!runs(e) && !wasSeen(id) ? [el('span', 'new', 'New invitation')] : []), el('b', '', e.title), ...madeBy(e), el('span', '', `${Object.keys(e.photos).length} photos`), ...(e.due ? [el('span', isLate(e) ? 'late' : '', dueText(e))] : []), el('span', '', state));
    return isFinished(e) ? el('div', '', '', b, el('div', 'quiet', '', Object.assign(button('Finished? You can delete this event', () => removeEvent(id)), { ariaLabel: `Finished? You can delete this event: ${e.title}` }))) : b;
  };
  const tiles = map => el('div', 'events', '', ...[...map].sort((a, b) => a[1].title.localeCompare(b[1].title)).map(([id, e]) => tile(id, e)));
  const invited = new Map([...lists.invited].filter(([, e]) => !runs(e)));
  const make = button('New event', () => edit(), 'main');
  const section = (title, map) => map.size ? [el('div', 'head', '', el('h2', '', title)), tiles(map)] : [];
  $('main').replaceChildren(profile(), ...section('Shared with you', lists.inGroups), ...section('My groups', lists.groups), ...(invited.size ? [el('div', 'head', '', el('h2', '', 'You are invited to choose')), tiles(invited)] : []),
    ...(lists.mine.size ? [el('div', 'head', '', el('h2', '', 'My events'), make), tiles(lists.mine)]
      : [el('div', 'empty', '', el('h2', '', 'Create your first event'),
          el('p', '', 'Add a wedding, link its Google Drive folder, and invite the people who will choose the photos.'), make,
          ...(invited.size || lists.inGroups.size ? [] : [el('p', 'help', `Waiting for photos to choose? Ask your photographer to invite ${user}.`)]))]),
    el('div', 'quiet', '', button('Delete my account', askErase)));
}

// ---------- My profile ----------
// The name belongs to the login, so it is the same in every event. The face stays on this device only.
const myName = () => auth.currentUser?.displayName || '';
const read = key => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage is off */ } };
// The person being searched for: '' is me, otherwise the id of someone I named. Their faces stay on this device too.
let who = '';
const others = () => read('people:' + uid) || [];
const whoName = () => others().find(p => p.id === who)?.name || '';
const faceKey = (id = who) => 'face2:' + uid + (id && ':' + id), notKey = (id = who) => 'not:' + uid + (id && ':' + id);
const myFace = () => read(faceKey());
const wasSeen = id => !!read('seen:' + uid)?.includes(id);
function seen(id) { if (!wasSeen(id)) write('seen:' + uid, [...read('seen:' + uid) || [], id]); }
function avatar() {
  const face = myFace();
  return face ? Object.assign(el('img', 'avatar'), { src: face.picture, alt: whoName() || 'My face' }) : el('span', 'avatar', (myName() || user)[0].toUpperCase());
}
function profile() {
  const name = Object.assign(el('input'), { value: myName(), placeholder: 'Your name', maxLength: 60, ariaLabel: 'Your name', id: 'myName' });
  name.onblur = () => setTimeout(() => { if (!eventId) draw(); });
  name.onchange = async () => {
    try { await A.updateProfile(auth.currentUser, { displayName: name.value.trim() }); $('who').textContent = myName() || user; say('Name saved'); name.blur(); if (!eventId) draw(); } catch (e) { fail(e); }
  };
  return el('section', 'panel profile', '', avatar(), el('div', '', '', name, el('small', '', user)), ...faceButtons());
}
function faceButtons() {
  if (who) return [button('Rename', renamePerson), button('Delete person', deletePerson)];
  return myFace() ? [button('Scan again', scan), button('Delete my face', () => { localStorage.removeItem(faceKey()); hunt = null; draw(); })] : [button('Scan my face', scan)];
}

// ---------- People ----------
let pointing = false; // choosing a face from the event's photos: 'me' for mine, 'add' for someone else's
let hunt; // { far: photo id -> how different its closest face is from the person's, running, failed }
function peopleButtons() {
  const one = (id, name) => {
    const face = read(faceKey(id)), b = button('', () => { who = id; hunt = null; draw(); }, who === id ? 'on' : '');
    b.append(...(face ? [Object.assign(el('img'), { src: face.picture, alt: '' })] : []), name);
    return Object.assign(b, { ariaPressed: who === id });
  };
  return el('div', 'parts people', '', one('', 'Me'), ...others().map(p => one(p.id, p.name)), button('+ Add person', () => point('add')));
}
function renamePerson() {
  pickFace('Change the name');
  askName(myFace(), name => { write('people:' + uid, others().map(p => p.id === who ? { ...p, name } : p)); $('scanner').close(); draw(); }, whoName());
}
function deletePerson() {
  if (!confirm(`Delete ${whoName()} from your people? Photos and selections are not touched.`)) return;
  localStorage.removeItem(faceKey());
  localStorage.removeItem(notKey());
  write('people:' + uid, others().filter(p => p.id !== who));
  who = '';
  hunt = null;
  draw();
}
// Photos looked at before are remembered on this device.
function startHunt(face) {
  if (hunt) return hunt.loaded;
  const h = hunt = { far: new Map(), running: false, failed: 0 };
  return h.loaded = Face.kept(Object.values(ids)).then(known => { for (const [id, faces] of known) h.far.set(id, Face.closest(faces, face.maps)); }, console.error)
    .then(() => { h.ready = true; if (h === hunt && tab === 'me') draw(); });
}
const distance = (name, no) => no.has(ids[name]) ? 9 : hunt.far.get(ids[name]) ?? 9;
function photosOfPerson() {
  shown = [];
  const face = myFace(), name = whoName();
  if (!face) return [el('div', 'empty', '', el('h2', '', 'Find photos of you'),
    el('p', '', 'Scan your face once, and this page finds the photos you are in.'),
    el('p', 'help', 'Your camera picture and face map stay on this device. They are not uploaded.'), el('div', 'row', '', button('Scan my face', scan, 'main'), button('Choose from these photos', () => point('me'))))];
  startHunt(face);
  if (!hunt.ready) return [el('p', 'help', 'Loading'), el('div', 'grid', '', ...Array.from({ length: 4 }, () => el('div', 'blank')))];
  const all = inPart(), left = all.filter(n => !hunt.far.has(ids[n])).length, no = new Set(read(notKey())), how = n => distance(n, no);
  // In the order they were found while searching, so photos do not jump about. Best match first at the end.
  const place = new Map([...hunt.far.keys()].map((id, i) => [id, i]));
  const found = all.filter(n => how(n) < Face.MAYBE).sort((a, b) => hunt.running ? place.get(ids[a]) - place.get(ids[b]) : how(a) - how(b));
  const sure = found.filter(n => how(n) < Face.SURE), maybe = found.filter(n => how(n) >= Face.SURE);
  shown = [...sure, ...maybe];
  const line = Object.assign(el('p', 'help'), { id: 'hunt' });
  const go = hunt.running ? button('Stop', () => { hunt.running = false; draw(); }) : left ? button(left === all.length ? `Search ${left} photos` : `Search the other ${left} photos`, search, 'main') : null;
  setTimeout(huntLine);
  return [el('div', 'panel profile', '', avatar(), el('div', '', '', el('h2', '', name || myName() || 'My face'), line), ...(go ? [go] : []), ...(hunt.running ? [] : faceButtons())),
    ...[[sure, `Photos of ${name || 'you'}`], [maybe, `Maybe ${name || 'you'}`]].filter(([list]) => list.length).map(([list, title]) => el('section', '', '', el('div', 'head', '', el('h2', '', `${title} (${list.length})`)), el('div', 'grid', '', ...list.map(n => el('div', '', '', card(n), el('div', 'verdict', '', ...(list === maybe ? [button(name ? 'Yes' : 'Yes, me', () => confirmFace(n))] : []), button(name ? 'No' : 'Not me', () => { write(notKey(), [...no, ids[n]]); draw(); })))))))];
}
// Someone who confirms a photo teaches the search what they look like in it.
async function confirmFace(name) {
  const face = myFace(), h = hunt, faces = (await Face.kept([ids[name]])).get(ids[name]);
  if (!faces?.length || h !== hunt) return; // another person was opened meanwhile
  face.maps = [...face.maps, Face.plain(Face.mostLike(faces, face.maps))].slice(-24);
  write(faceKey(), face);
  const known = await Face.kept([...h.far.keys()]);
  for (const [id, f] of known) h.far.set(id, Face.closest(f, face.maps));
  draw();
}
function huntLine() {
  if (!$('hunt') || !hunt) return;
  const all = inPart(), done = all.filter(n => hunt.far.has(ids[n])).length;
  $('hunt').textContent = (hunt.running ? hunt.started ? `Looked at ${done} of ${all.length} photos. Keep this page open.` : 'Getting ready. The first time takes up to a minute.'
    : done === all.length ? shown.length ? 'All photos searched, best match first.' : who ? `All photos searched, but ${whoName()} was not found. Delete this person and add a clearer face.` : 'All photos searched, but you were not found. Scan again in good light, without glasses.'
    : `${done ? done + ' photos searched so far. ' : ''}Searching the rest downloads about ${Math.ceil((all.length - done) * .095) + (done ? 0 : 25)} MB, so use Wi-Fi. It is only needed once.`)
    + (hunt.failed && !hunt.running ? ` ${hunt.failed} photos could not be read. Search again to retry them.` : '');
}
// A copy of the photo that the page may read; the ones on screen may only be shown.
// This lighter format finds as many faces as the full one, with a third of the download.
const light = [id => `https://lh3.googleusercontent.com/d/${id}=w1200-rw-l50`, id => sources[0](id, 1200)];
async function readable(id) {
  const from = eventId, secret = event().private;
  for (let tries = 0; tries < 4 && from === eventId; tries++) {
    try {
      const res = await fetch(secret ? (await script({ action: 'photos', event: from, ids: [id], large: true })).photos[id] : light[tries % 2](encodeURIComponent(id)));
      if (!res.ok) throw new Error(res.status);
      return await createImageBitmap(await res.blob());
    } catch { await new Promise(r => setTimeout(r, 500 * 2 ** tries)); }
  }
  return null;
}
async function search() {
  const h = hunt, todo = inPart().map(n => ids[n]).filter(id => !h.far.has(id));
  const run = {}; // tells this search from one started again after Stop
  Object.assign(h, { run, running: true, started: false, failed: 0 });
  draw();
  const go = () => h === hunt && h.run === run && h.running;
  try {
    await Promise.all(Array.from({ length: Face.HELPERS + 2 }, async () => { // downloads overlap, so the search does not wait for each one
      for (let id; go() && (id = todo.shift());) {
        const img = await readable(id);
        if (!go()) return;
        if (!img) { h.failed++; continue; }
        const faces = await Face.facesIn(img);
        Face.keep(id, faces).catch(console.error);
        h.started = true;
        h.far.set(id, Face.closest(faces, myFace()?.maps || []));
        if (h !== hunt || tab !== 'me') continue;
        if (h.far.get(id) < Face.MAYBE) draw(); else huntLine();
      }
    }));
  } catch (e) { console.error(e); if (h === hunt) $('error').textContent = 'The face search could not start or was interrupted. Check your connection and try again.'; }
  if (h.run !== run) return;
  h.running = false;
  if (h === hunt && tab === 'me') draw();
}

// The scan window: camera first, or one photo when there is no camera.
let scanning = 0;
function point(whose) {
  $('scanner').close();
  pointing = whose;
  tab = 'all';
  draw();
  scrollTo(0, 0);
}
function pickFace(title) {
  scan();
  $('scanner').classList.add('picking');
  $('scanTitle').textContent = title;
  $('scanStart').hidden = $('scanFile').hidden = $('scanPoint').hidden = true;
}
// Shows one face with a box for its name.
function askName(face, done, old = '') {
  $('scanFaces').replaceChildren(Object.assign(el('img', 'avatar'), { src: face.picture, alt: 'The face you chose' }));
  $('personName').value = old;
  $('nameForm').hidden = false;
  $('nameForm').onsubmit = ev => { ev.preventDefault(); const name = $('personName').value.trim(); if (name) done(name); };
  $('personName').focus();
}
async function pointAt(name) {
  const mine = ++scanning;
  pickFace(pointing === 'add' ? 'Tap the face to add' : 'Which one is you?');
  $('scanNote').textContent = 'Looking for faces. The first time takes up to a minute.';
  try {
    const img = await readable(ids[name]), faces = img ? await Face.choices(img) : [];
    if (mine !== scanning) return;
    $('scanNote').textContent = !img ? 'This photo could not be read. Try another one.' : faces.length ? '' : 'No clear face found in this photo. Try another one.';
    showFaces(faces);
  } catch (e) { console.error(e); if (mine === scanning) $('scanNote').textContent = 'The face search could not start. Check your connection and try again.'; }
}
function showFaces(faces) {
  $('scanFaces').replaceChildren(...faces.map((f, i) => {
    const b = button('', () => pointing === 'add' ? askName(f, name => addPerson(f, name)) : saveFace(f), 'face');
    b.append(Object.assign(el('img', 'avatar'), { src: f.picture, alt: `Face ${i + 1}` }));
    return b;
  }));
}
function scan() {
  $('scanNote').textContent = $('scanText').textContent = '';
  $('scanTitle').textContent = 'Scan my face';
  $('scanner').classList.remove('picking');
  $('nameForm').hidden = true;
  $('scanFaces').replaceChildren();
  $('scanFile').hidden = false;
  $('scanPoint').hidden = !event(); // the home page has no photos to choose from
  $('scanStart').hidden = $('scanIntro').hidden = false;
  $('scanView').hidden = true;
  stepTo(-1);
  if (!$('scanner').open) $('scanner').showModal();
}
// Shows which way to look: -1 is the introduction, 3 is finished.
function stepTo(n) {
  $('scanner').dataset.step = n < 0 ? 'intro' : Face.STEPS[n]?.key || 'done';
  Face.STEPS.forEach(({ key }, i) => {
    for (const e of [$('scanner').querySelector(`[data-ring=${key}]`), $('scanSteps').children[i]]) { e.classList.toggle('now', i === n); e.classList.toggle('done', i < n); }
  });
}
function addPerson(face, name) {
  who = crypto.randomUUID().slice(0, 8);
  write('people:' + uid, [...others(), { id: who, name }]);
  saveFace(face);
}
function saveFace(face) {
  if (pointing === 'me') who = '';
  write(faceKey(), face);
  localStorage.removeItem(notKey());
  hunt = null;
  if (pointing) { pointing = false; tab = 'me'; }
  $('scanner').close();
  say(`${who ? whoName() : 'Your face'} is saved on this device`);
  draw();
}
$('scanStart').onclick = async () => {
  const mine = ++scanning, video = $('scanVideo');
  $('scanNote').textContent = '';
  $('scanFaces').replaceChildren();
  $('scanStart').hidden = $('scanFile').hidden = $('scanPoint').hidden = true;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 } } });
    if (mine === scanning) {
      video.srcObject = stream;
      $('scanIntro').hidden = true;
      $('scanView').hidden = false;
      stepTo(0);
      $('scanText').textContent = 'Getting ready. The first time takes up to a minute.';
      await video.play();
      let at = 0;
      const face = await Face.fromCamera(video, ({ step, part, problem, good, turn }) => {
        const next = step + (part === 1);
        if (next !== at) { navigator.vibrate?.(60); stepTo(at = next); }
        $('scanText').textContent = problem || (good ? 'Good, hold still' : Face.STEPS[Math.min(at, 2)].text);
        $('scanView').classList.toggle('good', good);
        // Mirrored like the video: turning left moves it left.
        if (turn !== undefined) $('scanView').querySelector('.needle').style.left = Math.min(100, Math.max(0, (1.2 - turn) / 1.4 * 100)) + '%';
      }, () => mine !== scanning);
      if (face) {
        $('scanText').textContent = 'Done. Your face is saved.';
        await new Promise(r => setTimeout(r, 900));
        if (mine === scanning) saveFace(face);
      }
    }
  } catch (e) {
    console.error(e);
    if (mine === scanning) {
      scan();
      $('scanNote').textContent = e.name === 'NotAllowedError' ? 'The camera is blocked. Allow it in your browser, or use a photo of you.'
        : e.name === 'NotFoundError' || !navigator.mediaDevices ? 'No camera found. Use a photo of you instead.' : 'The scan could not start. Try again, or use a photo of you.';
    }
  }
  stream?.getTracks().forEach(t => t.stop()); // the camera light goes off
};
$('scanPhoto').onchange = async ev => {
  const file = ev.target.files[0], mine = ++scanning;
  ev.target.value = '';
  if (!file) return;
  $('scanFaces').replaceChildren();
  $('scanNote').textContent = 'Looking for your face. The first time takes up to a minute.';
  try {
    const faces = await Face.fromPhoto(file);
    if (mine !== scanning) return;
    if (faces.length === 1) return saveFace(faces[0]);
    $('scanner').classList.add('picking');
    $('scanTitle').textContent = 'Which one is you?';
    $('scanNote').textContent = '';
    showFaces(faces);
  } catch (e) { console.error(e); if (mine === scanning) $('scanNote').textContent = e.say || 'That photo could not be read. Try another one.'; }
};
$('scanPoint').onclick = () => point('me');
$('scanCancel').onclick = () => $('scanner').close();
$('scanner').onclose = () => { scanning++; };

// ---------- Groups ----------
const mySelection = () => names.filter(n => mine().ids[n]);
function drawGroup(e) {
  seen(eventId);
  shown = names;
  const photosText = `${names.length} ${names.length === 1 ? 'photo' : 'photos'}`;
  const panel = runs(e) ? el('div', 'panel', '',
    topOf(e, `${photosText} shared with ${e.people.length} ${e.people.length === 1 ? 'person' : 'people'}`, [...(e.people.length < GROUP_MAX ? [button('Share with someone', askInvite, 'main')] : []),
      ...(lists.invited.has(e.event) ? [button('Add photos', addPhotos)] : []), ...saveButtons(() => names)], [button('Delete group', removeGroup)]),
    ...(e.people.length ? [] : [el('p', 'help', 'Only you can see this group. Share it by typing the email of a friend.')]),
    el('div', 'people2', '', ...e.people.map(p => el('div', 'person', '', el('div', '', '', el('b', '', nameOf(e, p)), el('small', '', nameOf(e, p) === p ? '' : p)), button('Send link', () => remind(e, p)), button('Remove', () => removePerson(p))))))
    : el('div', 'panel', '', topOf(e, `${photosText} from ${nameOf(e, e.ownerEmail)}`, saveButtons(() => names)));
  $('main').replaceChildren(el('div', '', '', ...(copying ? [copying.panel] : [])), panel,
    el('div', 'grid', '', ...names.map(n => runs(e) ? el('div', '', '', card(n), el('div', 'verdict', '', button('Remove from group', () => dropPhoto(n)))) : card(n))));
  $('main').firstChild.id = 'panels';
  marks();
}
const docOf = (id, e) => F.doc(db, isGroup(e) ? 'groups' : 'events', id);
const dropPhoto = name => F.updateDoc(docOf(eventId, event()), new F.FieldPath('photos', name), F.deleteField()).catch(fail);
function removePerson(p) {
  if (confirm(`Remove ${nameOf(event(), p)} from this group?`)) F.updateDoc(docOf(eventId, event()), 'people', F.arrayRemove(p), new F.FieldPath('labels', p), F.deleteField()).catch(fail);
}
function removeGroup() {
  const id = eventId, e = event();
  if (!confirm(`Delete "${e.title}"? Nobody can open it any more. The event and its photos are not touched.`)) return;
  openEvent('');
  F.deleteDoc(docOf(id, e)).catch(fail);
}
function addPhotos() {
  const id = eventId;
  openEvent(event().event);
  shareInGroup(id);
}

// Puts my selected photos, or the photos of me or the person opened last, in a new group or in one I made before.
async function shareInGroup(into = '') {
  const face = myFace(), from = eventId;
  if (face) await startHunt(face);
  if (from !== eventId) return;
  const no = new Set(read(notKey())), of = { shareMine: mySelection(), shareMe: face ? names.filter(n => distance(n, no) < Face.SURE) : [] };
  $('share').reset();
  $('shareError').textContent = '';
  for (const [id, list] of Object.entries(of)) { $(id).disabled = !list.length; $(id + 'Count').textContent = `(${list.length})`; }
  $('shareWho').textContent = whoName() || 'me';
  $('shareMine').checked = of.shareMine.length > 0;
  $('shareMe').checked = !of.shareMine.length && of.shareMe.length > 0;
  $('shareHelp').hidden = of.shareMe.length > 0;
  $('shareTo').replaceChildren(new Option('New group', ''), ...[...lists.groups].filter(([, g]) => g.event === from).map(([id, g]) => new Option(g.title, id)));
  $('shareTo').value = into;
  $('shareTo').onchange();
  $('share').onsubmit = async ev => {
    ev.preventDefault();
    const list = names.filter(n => Object.keys(of).some(id => $(id).checked && of[id].includes(n))), to = $('shareTo').value, title = $('shareName').value.trim();
    if (!list.length) return void ($('shareError').textContent = 'Select some photos first, or search in People.');
    if (!to && !title) return void ($('shareError').textContent = 'Type a name for the group.');
    const photos = Object.fromEntries(list.map(n => [n, ids[n]]));
    $('shareSave').disabled = true;
    try {
      let id = to;
      if (to) await F.setDoc(F.doc(db, 'groups', to), { photos }, { merge: true });
      else id = (await F.addDoc(F.collection(db, 'groups'), { owner: uid, ownerEmail: user, event: from, host: event().owner, ...(event().downloads === false && { downloads: false }), title, photos, people: [], labels: { [user]: myName() || nameOf(event(), user) } })).id;
      $('sharer').close();
      openEvent(id);
      if (!to) askInvite();
    } catch (e) { $('shareError').textContent = explain(e); }
    $('shareSave').disabled = false;
  };
  $('sharer').showModal();
}
$('shareTo').onchange = () => { $('shareNew').hidden = !!$('shareTo').value; };
$('shareCancel').onclick = () => $('sharer').close();

// Adds one person by email: to a group, or to the whole event for an invited person.
const GROUP_MAX = 50; // the same limit is in firestore.rules
function askInvite() {
  const e = event(), id = eventId, note = text => { $('inviteNote').textContent = text; };
  $('inviteForm').reset();
  note('');
  $('inviteSend').hidden = true;
  $('inviteTitle').textContent = isGroup(e) ? `Share "${e.title}"` : 'Invite someone to choose';
  $('inviteHelp').textContent = isGroup(e) ? 'They see only the photos in this group.' : 'They see all photos of this event and can select too. Only the photographer can remove them. To show only some photos, share a group instead.';
  $('inviteForm').onsubmit = async ev => {
    ev.preventDefault();
    const now = event(), email = $('inviteEmail').value.trim().toLowerCase(), name = $('inviteName').value.trim();
    if (email === user) return note('That is your own email.');
    if (now.people.includes(email)) return note('This person is already invited.');
    if (email.includes('/')) return note('An email has a character that is not allowed.');
    if (now.people.length >= (isGroup(now) ? GROUP_MAX : MAX)) return note('No more people can be added.');
    $('inviteSave').disabled = true;
    note('Working…');
    try {
      await F.updateDoc(docOf(id, now), 'people', F.arrayUnion(email), ...(name ? [new F.FieldPath('labels', email), name] : []));
      const sent = await invite(email, id, isGroup(now)).then(() => true, e => console.error(e));
      note(sent ? `${name || email} is invited. We sent them an email with the link.` : `${name || email} is invited, but the email was not sent. Send them the link yourself.`);
      $('inviteForm').reset();
      $('inviteSend').hidden = false;
      $('inviteSend').onclick = async () => { await remind(event(), email); note(notice); };
    } catch (e) { note(explain(e)); }
    $('inviteSave').disabled = false;
  };
  $('inviter').showModal();
}
$('inviteClose').onclick = () => $('inviter').close();

// Groups of an event, asked from the server: the copy on this device does not know the groups of other people.
const hostedGroups = id => F.getDocsFromServer(F.query(F.collection(db, 'groups'), F.where('host', '==', uid), F.where('event', '==', id)));

// The part above the photos: progress for the photographer, sending for a guest.
function drawPanels() {
  const e = event(), box = $('panels');
  if (!e || !box) return;
  if (isGroup(e)) return drawGroup(e);
  if (pointing) return box.replaceChildren(el('div', 'panel profile', '', el('div', '', '', el('h2', '', pointing === 'add' ? 'Who do you want to add?' : 'Which photo are you in?'),
    el('p', 'help', pointing === 'add' ? 'Tap a photo where their face is clear and looks at the camera. Then tap the face and type a name.' : 'Tap a photo where your face is clear and looks at the camera. Then tap your face.')),
    button('Cancel', () => { pointing = false; tab = 'me'; draw(); })));
  $('tab-sel').textContent = `Selected photos (${pickedByAny(eventId, e).length})`;
  const parts = [];
  if (copying) parts.push(copying.panel);
  if (runs(e)) {
    const save = saveButtons(() => pickedByAny(eventId, e));
    save[0]?.classList.add('main');
    const head = topOf(e, `${pickedByAny(eventId, e).length} of ${names.length} photos selected`, save, [button('Edit event', () => edit(eventId)), button('Update photos', updatePhotos), button('Delete event', () => removeEvent(eventId))]);
    parts.push(el('div', 'panel', '', head, el('div', 'people2', '', ...e.people.map(p => {
      const { at } = pickOf(eventId, p), n = chosen(e, p, eventId);
      return el('div', 'person', '', el('div', '', '', el('b', '', nameOf(e, p)), el('small', '', nameOf(e, p) === p ? '' : p)),
        el('span', '', n || at ? `${n} selected${at ? ', last change ' + day(at) : ''}` : 'Not started'), button('Send reminder', () => remind(e, p)));
    }))));
  }
  if (isGuest(e)) {
    const n = chosen(e, user, eventId);
    $('status').textContent = notice || `${n} of ${names.length} selected · ${mine().pending ? 'Saving…' : 'Saved'}`;
    if (!runs(e)) parts.push(el('div', 'panel', '', topOf(e, `${n} of ${names.length} photos selected by you`, [...saveButtons(mySelection), ...(e.private ? [] : [button('Share in a group', () => shareInGroup())]),
      ...(e.people.length < MAX ? [button('Invite someone', askInvite)] : [])]), el('p', 'help', 'Your photographer sees your selection live. You can select and unselect photos at any time.' + (e.downloads === false ? ' Your photographer has turned off downloads.' : ''))));
  }
  box.replaceChildren(...parts);
}

function card(name) {
  if (cards.has(name)) return cards.get(name);
  const img = el('img'), open = button('', () => pointing ? pointAt(name) : show(name), 'open');
  img.alt = nowNamed(name);
  img.loading = 'lazy';
  img.addEventListener('load', () => img.classList.add('in')); // fades in
  open.append(img);
  const c = el('article', 'card', '', open, el('div', 'info', '', el('div', 'name', shortName(name)), el('div', 'marks'), button('', () => pick(name, !mine().ids[name]), 'pick')));
  cards.set(name, c);
  load(img, name, 480);
  return c;
}
function setPick(b, name) {
  const on = !!mine().ids[name];
  b.textContent = on ? 'Unselect' : 'Select';
  if (b.id === 'bigPick') $('stage').classList.toggle('mine', on);
  b.classList.toggle('on', on);
  b.setAttribute('aria-pressed', on);
}
function marks() {
  const e = event();
  if (!e) return;
  for (const [name, c] of cards) {
    c.querySelector('.marks').textContent = e.people.filter(p => p !== user && pickOf(eventId, p).ids[name]).map(p => nameOf(e, p)).join(', ');
    c.classList.toggle('mine', !!mine().ids[name]);
    const b = c.querySelector('.pick');
    b.hidden = !canPick() || pointing;
    setPick(b, name);
  }
}

// ---------- Choosing ----------
function mix(id) {
  const all = stored.get(id);
  if (all) picks.set(id, taps.has(id) ? { ...all, [user]: { ...all[user], ids: taps.over(id, all[user]?.ids), pending: true } } : all);
}
// Merges photo by photo, so two phones or tabs never overwrite each other.
const savePicks = (id, photos) => F.setDoc(F.doc(db, 'events', id, 'picks', user),
  { ids: Object.fromEntries(Object.entries(photos).map(([name, on]) => [name, on ? true : F.deleteField()])), at: F.serverTimestamp() }, { merge: true })
  .catch(e => id === eventId ? fail(e) : console.error(e)); // an event left earlier can be gone by now
// Sends the waiting selections. True once the server has everything, false when that takes too long.
async function allSaved() {
  const late = new Promise(r => setTimeout(r, 5000, false));
  do { // again for photos tapped while waiting
    taps?.send();
    if (!await Promise.race([F.waitForPendingWrites(db).then(() => true, () => false), late])) return false;
  } while (taps?.any());
  return true;
}
document.addEventListener('visibilitychange', () => { if (document.hidden) taps?.send(); });
addEventListener('pagehide', () => taps?.send(), true); // before Firestore closes itself
addEventListener('online', () => taps?.recover()); // of a tab that was closed offline, before they are too old
function pick(name, on) {
  if (!canPick()) return;
  remember(name);
  $('error').textContent = '';
  if (!!mine().ids[name] === on) return;
  const c = cards.get(name); // the stamp comes down once
  c?.classList.add('fresh');
  setTimeout(() => c?.classList.remove('fresh'), 400);
  taps.add(eventId, name, on);
  mix(eventId);
  refresh(); // shown at once, saved a little later
}

// Remembers the last photo on this device, so choosing can continue after a break.
const place = () => `last:${user}:${eventId}`;
function remember(name) {
  if (!canPick()) return;
  try { localStorage.setItem(place(), name); } catch { /* storage is off */ }
  const b = document.querySelector('.choose');
  if (b) b.textContent = 'Continue from ' + shortName(name);
}
function lastPhoto() {
  let last;
  try { last = localStorage.getItem(place()); } catch { /* storage is off */ }
  return Object.hasOwn(ids, last ?? '') && (part === null || partOf(last) === part) ? last : '';
}
function chooseButton() {
  const last = lastPhoto();
  return button(last ? 'Continue from ' + shortName(last) : 'Start choosing', () => { shown = inPart(); show(lastPhoto() || shown[0]); }, 'main choose');
}

// ---------- Downloading ----------
// Full-size originals go straight from Google Drive to this device.
const originals = [id => `https://lh3.googleusercontent.com/d/${id}=d`, id => `https://www.googleapis.com/drive/v3/files/${id}?alt=media&key=${firebaseConfig.apiKey}`];
let copying; // { panel, stop, over }
const safe = text => text.replace(/[\\/:*?"<>|]/g, '-').replace(/[. ]+$/, '') || 'Photos';
// A file name for every photo of the event. Windows sees A.jpg and a.JPG as one file, so those get a number.
function fileNames(all) {
  const used = new Set(), files = new Map();
  for (const name of all) {
    const [, base, type] = safe(nowNamed(name).replace(/ \/ /g, ' - ').replace(/^(.*)(\.\w+) \((\d+)\)$/, '$1 ($3)$2')).match(/^(.*?)(\.\w+)?$/);
    let file = base + (type || '');
    for (let n = 2; used.has(file.toLowerCase()); n++) file = `${base} (${n})${type || ''}`;
    used.add(file.toLowerCase());
    files.set(name, file);
  }
  return files;
}
async function original(id) {
  for (let tries = 0; ; tries++) {
    try {
      const res = await fetch(originals[tries % 2](encodeURIComponent(id)));
      if (!res.ok || res.headers.get('content-type')?.startsWith('text/')) throw new Error('Drive answered ' + res.status);
      return res;
    } catch (e) { if (tries === 3) throw e; await new Promise(r => setTimeout(r, 1000 * 2 ** tries)); }
  }
}
// Saves photos one after another or a few at once, and shows the progress above the photos.
async function work(list, doing, each, lanes, result) {
  const todo = [...list], text = el('p'), stop = button('Stop', () => { job.stop = true; stop.disabled = true; });
  const job = copying = { panel: el('div', 'panel working', '', text, stop) };
  let done = 0, missed = 0, problem = '';
  const tell = () => { text.textContent = `${doing}: ${done} of ${list.length} photos. Keep this page open.`; };
  tell();
  drawPanels();
  await Promise.all(Array.from({ length: lanes }, async () => {
    for (let name; !job.stop && (name = todo.shift());) {
      try { await each(name); done++; }
      catch (e) { console.error(e); missed++; if (e.say) { problem = e.say; job.stop = true; } } // the rest would fail too
      if (!job.stop) tell();
    }
  }));
  job.over = true;
  text.textContent = `${done} of ${list.length} photos ${result} ${problem || (missed ? `${missed} did not work. Press the button again to retry.` : '')}`;
  if (job.link) text.append(Object.assign(el('a', '', 'Open the folder'), { href: job.link, target: '_blank', rel: 'noopener' }));
  stop.replaceWith(button('Close', () => { copying = null; drawPanels(); }));
}
// Each folder has a small list of what was saved in it, so another event or a replaced photo is never taken for this one.
const LIST = 'pick-my-frames.json';
async function folderFor(parent, title, event) {
  for (let n = 1; ; n++) {
    const folder = await parent.getDirectoryHandle(n > 1 ? `${title} (${n})` : title, { create: true });
    const saved = await folder.getFileHandle(LIST).then(async h => JSON.parse(await (await h.getFile()).text())).catch(() => null);
    if (saved?.event === event && saved.photos) return { folder, saved };
    if ((await folder.keys().next()).done) return { folder, saved: { event, photos: {} } };
  }
}
const askToClear = (n, where) => confirm(`${n} ${n === 1 ? 'photo' : 'photos'} saved here before ${n === 1 ? 'is' : 'are'} no longer selected. ${where}`);
async function download(list, keep) {
  if (copying && !copying.over) return say('Wait until the photos before are finished.');
  $('error').textContent = '';
  const photos = { ...ids }, files = fileNames(names), from = eventId;
  let title = safe(event().title), folder, saved, writing = Promise.resolve();
  const note = () => writing = writing.catch(() => {}).then(async () => {
    const out = await (await folder.getFileHandle(LIST, { create: true })).createWritable();
    await out.write(JSON.stringify(saved));
    await out.close();
  });
  // Chrome and Edge on a computer can save into a folder. Other browsers put each photo in Downloads.
  if (window.showDirectoryPicker) {
    try {
      ({ folder, saved } = await folderFor(await showDirectoryPicker({ mode: 'readwrite', id: 'photos' }), title, from));
      title = folder.name;
      await note();
      const wanted = new Set(keep.map(n => files.get(n))), old = Object.keys(saved.photos).filter(f => !wanted.has(f));
      if (old.length && askToClear(old.length, `Delete from the folder "${title}"?`)) {
        for (const f of old) { await folder.removeEntry(f).catch(e => { if (e.name !== 'NotFoundError') throw e; }); delete saved.photos[f]; }
        await note();
      }
    }
    catch (e) { return e.name === 'AbortError' ? undefined : void ($('error').textContent = 'That folder cannot be used. Choose another one.'); }
  }
  await work(list, 'Downloading', async name => {
    const file = files.get(name);
    if (folder) {
      // A photo saved earlier is kept, so a stopped download can continue.
      if (saved.photos[file] === photos[name] && (await folder.getFileHandle(file).then(h => h.getFile(), () => null))?.size) return;
      const { body } = await original(photos[name]);
      await body.pipeTo(await (await folder.getFileHandle(file, { create: true })).createWritable());
      saved.photos[file] = photos[name];
      return note();
    }
    const url = URL.createObjectURL(await (await original(photos[name])).blob());
    Object.assign(el('a'), { href: url, download: file }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }, folder ? 3 : 1, folder ? `downloaded to the folder "${title}".` : 'downloaded. Look in your Downloads.');
}

// Copies into a folder in the person's own Google Drive. The drive.file permission lets this site see
// only the files it made itself. A second app does the asking, so they stay signed in here.
let driveAuth;
async function askDrive() {
  if (!driveAuth) {
    driveAuth = A.initializeAuth(initializeApp(app.options, 'drive'), { persistence: A.inMemoryPersistence, popupRedirectResolver: A.browserPopupRedirectResolver });
    if (emu) A.connectAuthEmulator(driveAuth, 'http://localhost:9099', { disableWarnings: true });
  }
  const google = new A.GoogleAuthProvider();
  google.addScope('https://www.googleapis.com/auth/drive.file');
  google.setCustomParameters({ prompt: 'select_account', login_hint: user });
  return A.GoogleAuthProvider.credentialFromResult(await A.signInWithPopup(driveAuth, google)).accessToken;
}
const DRIVE = 'https://www.googleapis.com/drive/v3/files';
async function drive(token, url, options = {}) {
  for (let tries = 0; ; tries++) {
    const res = await fetch(url, { ...options, headers: { Authorization: 'Bearer ' + token, ...(typeof options.body === 'string' && { 'Content-Type': 'application/json' }), ...options.headers } });
    if (res.ok) return res;
    const { error } = await res.json().catch(() => ({})), why = error?.errors?.[0]?.reason || '';
    if (tries < 3 && (res.status === 429 || res.status >= 500 || /rateLimit/i.test(why))) { await new Promise(r => setTimeout(r, 1000 * 2 ** tries)); continue; }
    throw Object.assign(new Error(`Drive answered ${res.status} ${why}`), {
      say: res.status === 401 ? 'Google needs you to sign in again. Press Copy to Google Drive to continue.'
        : why === 'storageQuotaExceeded' ? 'Your Google Drive is full.'
        : why === 'insufficientPermissions' ? 'Google Drive was not allowed. Press Copy to Google Drive again and tick the Google Drive box.' : '' });
  }
}
async function copyToDrive(list, keep) {
  if (copying && !copying.over) return say('Wait until the photos before are finished.');
  $('error').textContent = '';
  const photos = { ...ids }, files = fileNames(names), from = eventId, { title } = event();
  try {
    const token = await askDrive(), json = async (url, options) => (await drive(token, url, options)).json();
    const find = async (q, fields) => {
      const found = [];
      for (let page = ''; page !== undefined;) {
        const part = await json(`${DRIVE}?` + new URLSearchParams({ q: q + ' and trashed = false', fields: `nextPageToken,files(${fields})`, pageSize: 1000, pageToken: page }));
        found.push(...part.files);
        page = part.nextPageToken;
      }
      return found;
    };
    const [old] = await find(`appProperties has { key='event' and value='${from}' } and mimeType = 'application/vnd.google-apps.folder'`, 'id');
    const folder = old?.id || (await json(DRIVE + '?fields=id', { method: 'POST', body: JSON.stringify({ name: title + ' (selected)', mimeType: 'application/vnd.google-apps.folder', appProperties: { event: from } }) })).id;
    // Photos copied earlier are kept, so a stopped copy can continue.
    const inside = (await find(`'${folder}' in parents`, 'id,appProperties')).filter(f => f.appProperties?.photo), had = new Set(inside.map(f => f.appProperties.photo));
    const wanted = new Set(keep.map(n => photos[n])), extra = inside.filter(f => !wanted.has(f.appProperties.photo));
    if (extra.length && askToClear(extra.length, 'Move to the trash of your Google Drive?'))
      for (const f of extra) { await drive(token, `${DRIVE}/${f.id}`, { method: 'PATCH', body: '{"trashed":true}' }); had.delete(f.appProperties.photo); }
    let direct = true; // Google may refuse to copy a photo this site did not make; then the photo passes through this page
    const running = work(list, 'Copying to Google Drive', async name => {
      const id = photos[name], file = files.get(name), about = JSON.stringify({ name: file, parents: [folder], appProperties: { photo: id } });
      if (had.has(id)) return;
      if (direct) try { return await drive(token, `${DRIVE}/${encodeURIComponent(id)}/copy?fields=id`, { method: 'POST', body: about }); } catch (e) { if (e.say && !e.message.includes('insufficient')) throw e; direct = false; }
      const blob = await (await original(id)).blob(), type = 'image/' + file.split('.').pop().toLowerCase().replace('jpg', 'jpeg');
      const place = await drive(token, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id', { method: 'POST', body: about, headers: { 'X-Upload-Content-Type': type } });
      await drive(token, place.headers.get('Location'), { method: 'PUT', body: blob, headers: { 'Content-Type': type } });
    }, 3, `copied to "${title} (selected)" in your Google Drive.`);
    copying.link = 'https://drive.google.com/drive/folders/' + folder;
    await running;
  } catch (e) {
    if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code)) return;
    console.error(e);
    $('error').textContent = e.say || (e.code === 'auth/popup-blocked' ? 'Your browser blocked the Google window. Allow pop-ups for this site and try again.' : e.code ? explain(e) : 'Google Drive did not answer. Try again.');
  }
}

// ---------- Photos ----------
// Shared folders are shown straight from Google Drive.
// The second address is Google's image server: it often answers when the first one refuses.
const sources = [(id, w) => `https://drive.google.com/thumbnail?id=${id}&sz=w${w}`, (id, w) => `https://lh3.googleusercontent.com/d/${id}=w${w}`];
const photoError = () => { $('error').textContent = 'Some photos did not load from Google Drive. Reload the page to try again.'; };
function load(img, name, width) {
  const id = img.dataset.id = ids[name];
  if (event().private) return void (width > 480 ? loadPrivate([img], true) : near.observe(img));
  let tries = 0;
  img.onerror = () => { // Drive sometimes refuses when many photos load at once
    if (++tries > 5) { img.classList.add('in'); return photoError(); }
    setTimeout(() => { if (img.dataset.id === id) img.src = sources[tries % 2](encodeURIComponent(id), width); }, tries === 1 ? 0 : 750 * 2 ** tries);
  };
  img.src = sources[0](encodeURIComponent(id), width);
}

// Restricted folders come through drive-script, which asks the rules before it reads the folder.
async function script(request) {
  const url = emu ? 'http://localhost:9098' : driveScript;
  // Sent as plain text on purpose: Apps Script cannot answer the check browsers make before sending JSON.
  const res = await fetch(url, { method: 'POST', body: JSON.stringify({ ...request, token: await auth.currentUser?.getIdToken() }) });
  const data = await res.json();
  if (data.error) throw new Error(data.error);
  return data;
}
const waiting = [];
let running = 0;
const near = new IntersectionObserver(entries => {
  for (const e of entries) if (e.isIntersecting) { near.unobserve(e.target); waiting.push(e.target); }
  pump();
}, { rootMargin: '300px' });
function pump() {
  while (running < 3 && waiting.length) {
    running++;
    loadPrivate(waiting.splice(0, 8)).finally(() => { running--; pump(); });
  }
}
async function loadPrivate(imgs, large = false) {
  const from = eventId, wanted = imgs.map(img => img.dataset.id);
  for (let tries = 0; ; tries++) {
    let photos = {}, problem;
    try { ({ photos } = await script({ action: 'photos', event: from, ids: wanted, large })); } catch (e) { problem = e; }
    if (eventId !== from) return;
    imgs.forEach((img, i) => { if (photos[wanted[i]] && img.dataset.id === wanted[i]) img.src = photos[wanted[i]]; });
    if (wanted.every(id => photos[id])) return;
    if (tries === 2) return problem ? fail(problem) : photoError();
    await new Promise(r => setTimeout(r, 1500 * 2 ** tries));
  }
}

// ---------- Large photo ----------
let turn = 0;
function rotate(quarter) {
  turn = quarter;
  $('big').style.rotate = turn * 90 + 'deg';
  $('big').classList.toggle('side', turn % 2 === 1);
}
// Large photos load apart from the page. The next one is fetched early, so moving on feels instant.
function big(name) {
  if (!bigs.has(name)) { const img = new Image(); bigs.set(name, img); load(img, name, 1600); }
  return bigs.get(name);
}
function show(name) {
  rotate(0);
  if (!$('viewer').open) { order = [...shown]; $('viewer').showModal(); }
  current = name;
  const i = order.indexOf(name);
  $('bigName').textContent = `${nowNamed(name)} (${i + 1} of ${order.length})`;
  $('prev').disabled = i <= 0;
  $('next').disabled = i >= order.length - 1;
  $('bigPick').hidden = $('hint').hidden = !canPick();
  setPick($('bigPick'), name);
  $('big').alt = nowNamed(name);
  remember(name);
  const next = order[i + 1], small = cards.get(name)?.querySelector('img'), full = big(name);
  for (const n of bigs.keys()) if (![name, next, order[i - 1]].includes(n)) bigs.delete(n);
  const ready = () => {
    if (current !== name) return;
    $('big').src = full.src;
    $('big').classList.remove('soft');
    $('stage').classList.remove('waiting');
    if (next) big(next);
  };
  if (full.naturalWidth) return ready();
  $('big').classList.toggle('soft', !!small?.naturalWidth);
  $('stage').classList.toggle('waiting', !small?.naturalWidth);
  if (small?.naturalWidth) $('big').src = small.src; // the small photo, until the large one is here
  else $('big').removeAttribute('src');
  full.addEventListener('load', ready, { once: true });
}
const still = matchMedia('(prefers-reduced-motion: reduce)');
const at = x => ({ translate: `calc(-50% + ${x}px) -50%`, transform: `rotate(${x * .025}deg)` });
// The photo flies off to one side, from where the finger left it, while the next one comes up from behind.
function leave(way, x) {
  if (still.matches || !$('big').getAttribute('src')) return;
  const out = $('big').cloneNode();
  out.removeAttribute('id');
  out.alt = '';
  $('stage').append(out);
  out.animate([at(x), at(way * innerWidth * 1.15)], { duration: 340, easing: 'cubic-bezier(.3,.5,.4,1)' }).onfinish = () => out.remove();
  $('big').animate([{ scale: .92, opacity: 0 }, { scale: 1, opacity: 1 }], { duration: 300, easing: 'ease-out' });
}
function step(d, way = -d, x = 0) {
  const n = order[order.indexOf(current) + d];
  if (n) { leave(way, x); show(n); }
  else if (x && !still.matches) $('big').animate([at(x), at(0)], { duration: 240, easing: 'ease-out' }); // nothing further: it swings back
}
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
$('turn').onclick = () => rotate((turn + 3) % 4);
$('bigPick').onclick = () => pick(current, !mine().ids[current]);
$('close').onclick = () => $('viewer').close();
$('viewer').onclose = () => {
  const c = cards.get(current);
  current = null;
  endDrag();
  if (c?.isConnected) c.scrollIntoView({ block: 'center' }); // back in the list at the same photo
};
$('viewer').onkeydown = e => { if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); };

// Swiping. For people who select: right selects, left leaves it as it is, and both move on. Otherwise it only moves.
const SWIPE = 70; // pixels
let touch, badgeTimer;
function badge(text, good, strength = 1) {
  clearTimeout(badgeTimer);
  $('badge').textContent = text;
  $('badge').className = good ? 'good' : '';
  $('badge').style.opacity = strength;
}
function drag(x) { Object.assign($('big').style, x ? at(x) : { translate: '', transform: '' }); }
function endDrag() { touch = null; drag(0); $('badge').style.opacity = 0; }
$('stage').addEventListener('touchstart', e => {
  endDrag();
  if (e.touches.length === 1 && !(visualViewport?.scale > 1.01)) touch = e.touches[0]; // two fingers zoom
}, { passive: true });
$('stage').addEventListener('touchmove', e => {
  if (!touch) return;
  const x = e.touches[0].clientX - touch.clientX, y = e.touches[0].clientY - touch.clientY;
  if (Math.abs(x) < 2 * Math.abs(y)) return;
  drag(x);
  if (canPick()) badge(x > 0 ? 'Select' : mine().ids[current] ? 'Keep' : 'Skip', x > 0, Math.min(1, Math.abs(x) / SWIPE));
}, { passive: true });
$('stage').addEventListener('touchcancel', endDrag);
$('stage').addEventListener('touchend', e => {
  if (!touch) return;
  const x = e.changedTouches[0].clientX - touch.clientX, y = e.changedTouches[0].clientY - touch.clientY;
  endDrag();
  if (Math.abs(x) < 2 * Math.abs(y)) return;
  if (Math.abs(x) < SWIPE) return void (still.matches || $('big').animate([at(x), at(0)], { duration: 240, easing: 'ease-out' }));
  if (!canPick()) return step(x < 0 ? 1 : -1, Math.sign(x), x);
  const had = !!mine().ids[current], last = current === order.at(-1);
  if (x > 0) pick(current, true); // only the button unselects
  badge((x > 0 ? 'Selected' : had ? 'Still selected' : 'Skipped') + (last ? '. That was the last photo' : ''), x > 0);
  badgeTimer = setTimeout(() => { $('badge').style.opacity = 0; }, last ? 2500 : 700);
  step(1, Math.sign(x), x);
}, { passive: true });

// ---------- Running an event ----------
const folderId = link => link.match(/^https:\/\/drive\.google\.com\/.*folders\/([\w-]{10,})/)?.[1];
// Lists a folder that is shared by link. The key cannot read private Drive files.
async function sharedFiles(folder, prefix = '', depth = 0) {
  const files = [], inner = [];
  let page = '';
  do {
    const query = new URLSearchParams({ key: firebaseConfig.apiKey, pageSize: 1000, orderBy: 'name', pageToken: page,
      q: `'${folder}' in parents and (mimeType contains 'image/' or mimeType = 'application/vnd.google-apps.folder') and trashed = false`,
      fields: 'nextPageToken,files(id,name,mimeType)', supportsAllDrives: true, includeItemsFromAllDrives: true });
    const res = await fetch('https://www.googleapis.com/drive/v3/files?' + query);
    const data = await res.json();
    if (res.status === 404) break;
    if (!res.ok) throw new Error(data.error?.message || 'Google Drive did not answer');
    for (const f of data.files) (f.mimeType.startsWith('image/') ? files : inner).push(f);
    page = data.nextPageToken || '';
  } while (page);
  const list = files.map(f => ({ id: f.id, name: prefix + f.name }));
  if (depth < 3) for (const f of inner) list.push(...await sharedFiles(f.id, (prefix ? prefix.slice(0, -3) + ' › ' : '') + f.name + ' / ', depth + 1));
  return list;
}
// A restricted folder works only for the owner of the Drive behind drive-script; for anyone else the script refuses.
async function readFolder(folder) {
  const files = await sharedFiles(folder);
  if (files.length) return { files, private: false };
  try { return { files: (await script({ action: 'scan', folder })).files, private: true }; } catch { return { files: [] }; }
}

async function updatePhotos(ev) {
  const e = event(), id = eventId, b = ev.target;
  $('error').textContent = '';
  b.disabled = true;
  b.textContent = 'Updating…';
  try {
    const files = e.private ? (await script({ action: 'scan', folder: e.folder })).files : await sharedFiles(e.folder);
    if (!files.length) throw new Error('no photos found in the folder, so nothing was changed');
    const { photos, renamed } = byName(files, e.photos);
    await F.updateDoc(F.doc(db, 'events', id), { photos, ...(e.renamed || Object.keys(renamed).length ? { renamed } : {}) });
    say(`${files.length} photos loaded`);
  } catch (e) { fail(e); }
  b.disabled = false;
  b.textContent = 'Update photos';
}
async function removeEvent(id) {
  const e = lists.mine.get(id), first = e.private ? 'Copy photo names' : 'Download or Copy to Google Drive';
  if (!confirm(`Delete "${e.title}"? Everyone loses access, and the selections and shared groups are gone. Photos in Google Drive are not touched.\n\nTo keep the selection, press Cancel, open the event and use ${first} first.`)) return;
  try {
    // A selection of my own that arrives after the event is gone would be left behind.
    if (!await allSaved()) { $('error').textContent = 'Still saving. Check your connection and try again.'; return scrollTo(0, 0); }
    const batch = await wholeEvent(id);
    openEvent('');
    await batch.commit();
  } catch (e) { fail(e); scrollTo(0, 0); } // the message is at the top
}
// Deletes an event with its selections and groups: all of it goes, or nothing.
async function wholeEvent(id) {
  const ref = F.doc(db, 'events', id), batch = F.writeBatch(db);
  for (const { docs } of await Promise.all([hostedGroups(id), F.getDocsFromServer(F.collection(ref, 'picks'))])) for (const d of docs) batch.delete(d.ref);
  return batch.delete(ref);
}

// Makes the login with a password nobody knows; a password link lets only the inbox owner set a real one.
async function invite(email, id, group = false) {
  const temp = initializeApp(app.options, 'invite'); // a second app, so the photographer stays signed in
  try {
    const tempAuth = A.initializeAuth(temp, { persistence: A.inMemoryPersistence });
    if (emu) A.connectAuthEmulator(tempAuth, 'http://localhost:9099', { disableWarnings: true });
    await A.createUserWithEmailAndPassword(tempAuth, email, crypto.randomUUID() + 'Aa1!');
  } catch (e) {
    if (e.code !== 'auth/email-already-in-use') throw e;
  } finally { await deleteApp(temp); }
  if (!id) return sendPasswordLink(email); // making an account, not joining an event
  await mail({ action: 'invite', event: id, group, to: email }, () => A.sendPasswordResetEmail(auth, email, { url: `${site}?e=${id}` }));
}
// The photographer's own chat or mail app says it better than an automatic email.
async function remind(e, email) {
  const text = (isGroup(e) ? `Hello ${e.labels[email] || ''}, I shared photos with you in "${e.title}": ${site}?e=${eventId}` : `Hello ${e.labels[email] || ''}, please choose your photos for ${e.title}${e.due && !isLate(e) ? ' by ' + new Date(e.due + 'T00:00').toLocaleDateString([], { dateStyle: 'medium' }) : ''}: ${site}?e=${eventId}`) + `\nSign in with ${email}. First time? Continue with Google, or press "Get a password link".`;
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ text });
    else { await navigator.clipboard.writeText(text); say('Message copied. Paste it in WhatsApp or email.'); }
  } catch (err) { if (err.name !== 'AbortError') fail(err); }
}

let editing = '', listed = []; // the event being edited, and its people when the form was opened
const MAX = 10; // the same limit is in firestore.rules
function rows(n) {
  const box = $('people');
  while (box.children.length > n) box.lastChild.remove();
  while (box.children.length < n) {
    const i = box.children.length + 1;
    const name = Object.assign(el('input'), { placeholder: 'Name, such as Bride', maxLength: 60, ariaLabel: `Name of person ${i}` });
    const email = Object.assign(el('input'), { type: 'email', required: true, autocomplete: 'off', placeholder: 'Email', ariaLabel: `Email of person ${i}` });
    email.setAttribute('list', 'known');
    email.onchange = () => { name.value ||= known.get(email.value.trim().toLowerCase()) || ''; };
    box.append(el('fieldset', '', '', el('legend', '', `Person ${i}`), name, email));
  }
  $('count').value = n;
  $('fewer').disabled = n <= 1;
  $('more').disabled = n >= MAX;
}
$('fewer').onclick = () => rows($('people').children.length - 1);
$('more').onclick = () => rows($('people').children.length + 1);
$('cancel').onclick = () => $('editor').close();
const known = new Map(); // people from earlier events, offered again
function edit(id = '') {
  editing = id;
  known.clear();
  for (const e of lists.mine.values()) for (const p of e.people) known.set(p, e.labels[p] || known.get(p) || '');
  $('known').replaceChildren(...[...known].map(([value, label]) => Object.assign(el('option'), { value, label })));
  const e = id && event();
  $('event').reset();
  $('eventError').textContent = '';
  $('people').replaceChildren();
  $('editorTitle').textContent = e ? 'Edit event' : 'New event';
  $('save').textContent = e ? 'Save and invite new people' : 'Create and invite';
  $('folderPart').hidden = !!e;
  $('folder').required = !e;
  $('eventName').value = e ? e.title : '';
  $('due').value = e?.due || '';
  $('downloadsPart').hidden = !!e?.private;
  $('downloads').checked = e?.downloads !== false;
  listed = e ? e.people : [];
  rows(e ? e.people.length : 2); // nobody is left when everyone deleted their account
  if (e) e.people.forEach((p, i) => { const [name, email] = $('people').children[i].querySelectorAll('input'); name.value = e.labels[p] || ''; email.value = p; });
  $('editor').showModal();
}
$('event').onsubmit = async ev => {
  ev.preventDefault();
  const wrong = text => { $('eventError').textContent = text; }, e = editing ? lists.mine.get(editing) : null;
  wrong('');
  const typed = [...$('people').children].map(row => [...row.querySelectorAll('input')].map(i => i.value.trim()));
  const people = typed.map(([, email]) => email.toLowerCase()), title = $('eventName').value.trim(), due = $('due').value, downloads = $('downloads').checked;
  // With the photographer's own name, for "Created by". A name typed for them in the list comes first.
  const labels = { ...(myName() && { [user]: myName() }), ...Object.fromEntries(typed.flatMap(([name], i) => name ? [[people[i], name]] : [])) };
  if (new Set(people).size < people.length) return wrong('Two people have the same email.');
  if (people.some(p => p.includes('/'))) return wrong('An email has a character that is not allowed.');
  // Someone who deleted their account meanwhile must not be invited again by saving.
  if (e && listed.some(p => people.includes(p) && !e.people.includes(p))) return wrong('Someone left this event while you were editing. Press Cancel and open Edit event again.');
  if (e && e.people.some(p => !people.includes(p)) && !confirm('People you removed lose access. Their selections and the groups they shared are deleted. Continue?')) return;
  const folder = e ? e.folder : folderId($('folder').value);
  if (!folder) return wrong('That is not a Google Drive folder link.');
  const label = $('save').textContent;
  $('save').disabled = true;
  $('save').textContent = 'Working…';
  try {
    let id = editing;
    if (e) {
      // Together, so nobody loses the event but keeps a group. This also closes groups left open before.
      const batch = F.writeBatch(db).update(F.doc(db, 'events', id), { title, people, labels, due, downloads });
      for (const p of e.people) if (!people.includes(p)) batch.delete(F.doc(db, 'events', id, 'picks', p));
      for (const d of (await hostedGroups(id)).docs) {
        if (!people.includes(d.data().ownerEmail)) batch.delete(d.ref);
        else if ((d.data().downloads !== false) !== downloads) batch.update(d.ref, { downloads });
      }
      await batch.commit();
    }
    else {
      const found = await readFolder(folder);
      if (!found.files.length) throw { say: 'No photos found. Share the folder as "Anyone with the link" and check that it has photos in it.' };
      id = uid + F.doc(F.collection(db, 'events')).id.slice(0, 10); // the rules want the maker's id first, so nobody can take the place of a deleted event
      await F.setDoc(F.doc(db, 'events', id), { owner: uid, ownerEmail: user, title, folder, private: found.private, photos: byName(found.files).photos, people, labels, due, downloads });
    }
    const failed = [];
    for (const p of people) if (p !== user && !e?.people.includes(p)) try { await invite(p, id); } catch (err) { console.error(err); failed.push(p); }
    $('editor').close();
    openEvent(id);
    if (failed.length) $('error').textContent = `The event is saved, but the email to ${failed.join(', ')} was not sent. Use Send reminder to message them yourself.`;
    else if (!e) say('Event created. Invitations sent.');
  } catch (err) { wrong(err.say || explain(err)); }
  $('save').disabled = false;
  $('save').textContent = label;
};

// ---------- Leaving ----------
const saving = () => [...picks.values()].some(p => p[user]?.pending);
addEventListener('beforeunload', e => { if (leaving) return; taps?.send(); if (saving()) e.preventDefault(); });
$('out').onclick = async () => {
  $('out').disabled = true;
  taps?.recover(); // with those of other tabs
  if (await allSaved()) return signOut();
  $('out').disabled = false;
  $('error').textContent = 'Still saving. Wait until it finishes, then sign out.';
};
async function signOut() { // and leaves nothing on this device
  try {
    leaving = true;
    for (const key of Object.keys(localStorage)) if (/^(last|face|face2|seen|not|people|taps):/.test(key)) localStorage.removeItem(key);
    $('main').replaceChildren();
    await Promise.race([Face.forgetPhotos().catch(console.error), new Promise(r => setTimeout(r, 2000))]);
    await A.signOut(auth);
    await F.terminate(db);
    // Remove the photo list and selections from this device. Another open tab can block this, so do not wait forever.
    await Promise.race([F.clearIndexedDbPersistence(db), new Promise(r => setTimeout(r, 3000))]);
  } catch (e) { console.error(e); }
  location.reload();
}

// ---------- Deleting my account ----------
const viaGoogle = () => auth.currentUser.providerData.some(p => p.providerId === 'google.com');
function askErase() {
  taps.recover(); // saved by the time the password is typed
  const many = (n, one, more) => n ? [`${n} ${n === 1 ? one : more}`] : [];
  const invited = [...lists.invited.values()].filter(e => !runs(e)).length;
  $('erase').reset();
  $('eraseNote').textContent = '';
  $('eraseList').replaceChildren(...[`Your login ${user}`,
    ...many(lists.mine.size, 'event you made, with everyone\'s selections', 'events you made, with everyone\'s selections'),
    ...many(invited, 'selection you made for a photographer. They can no longer see it', 'selections you made for photographers. They can no longer see them'),
    ...many(lists.groups.size, 'group you shared', 'groups you shared'),
    'Faces and names saved on this device'].map(text => el('li', '', text)));
  $('erasePassPart').hidden = viaGoogle();
  $('erasePass').required = !viaGoogle();
  $('eraseGoogle').hidden = !viaGoogle();
  $('eraser').showModal();
}
$('eraseCancel').onclick = () => $('eraser').close();
// Escape does not stop a deletion. Chrome closes the window anyway the second time, so it opens again.
$('eraser').oncancel = ev => { if ($('eraseGo').disabled) ev.preventDefault(); };
$('eraser').onclose = () => { if ($('eraseGo').disabled) $('eraser').showModal(); };
$('erase').onsubmit = async ev => {
  ev.preventDefault();
  const note = text => { $('eraseNote').textContent = text; }, me = auth.currentUser;
  if (saving()) return note('Still saving. Wait until it finishes, then try again.');
  $('eraseGo').disabled = $('eraseCancel').disabled = true;
  note('');
  try {
    // First, because Firebase deletes a login only shortly after signing in. A wrong password then deletes nothing.
    if (viaGoogle()) {
      const google = new A.GoogleAuthProvider();
      google.setCustomParameters({ login_hint: user });
      await A.reauthenticateWithPopup(me, google);
    } else await A.reauthenticateWithCredential(me, A.EmailAuthProvider.credential(user, $('erasePass').value));
    note('Deleting. Keep this page open.');
    await eraseData();
    leaving = true;
    await A.deleteUser(me); // last, so after a problem the person can still sign in and try again
  } catch (e) {
    leaving = false;
    console.error(e);
    $('eraseGo').disabled = $('eraseCancel').disabled = false;
    return note(['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(e.code) ? ''
      : ['auth/invalid-credential', 'auth/wrong-password'].includes(e.code) ? 'Wrong password. Nothing was deleted.'
      : e.code === 'auth/user-mismatch' ? `Choose the Google account ${user}. Nothing was deleted.`
      : e.code === 'auth/popup-blocked' ? 'Your browser blocked the Google window. Allow pop-ups for this site and try again.'
      : explain(e) + ' Your account is not deleted yet. Try again.');
  }
  await signOut();
};
// Asked from the server, because the copy on this device can be old.
async function eraseData() {
  const ask = async key => (await F.getDocsFromServer(listQuery(key))).docs;
  const leave = (batch, ref) => batch.update(ref, 'people', F.arrayRemove(user), new F.FieldPath('labels', user), F.deleteField());
  for (const d of await ask('mine')) await (await wholeEvent(d.id)).commit();
  // Asked only now, because groups of those events are gone with them.
  const [invited, groups, inGroups] = await Promise.all(['invited', 'groups', 'inGroups'].map(ask));
  for (const d of groups) await F.deleteDoc(d.ref);
  for (const d of invited) await leave(F.writeBatch(db).delete(F.doc(d.ref, 'picks', user)), d.ref).commit();
  for (const d of inGroups) if (!runs(d.data())) await leave(F.writeBatch(db), d.ref).commit();
}
