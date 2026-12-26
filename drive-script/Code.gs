// Reads restricted Drive folders for the site, and sends its emails from the owner's Gmail. Runs as the owner,
// so every request must first pass firestore.rules with the caller's own login token (except a password link).
// ponytail: a free Google account allows about 20,000 fetches a day (one per photo shown).
const DOCS = 'https://firestore.googleapis.com/v1/projects/photo-picks-026f29/databases/(default)/documents/';

function doPost(e) {
  let result;
  try { result = answer(JSON.parse(e.postData.contents)); }
  catch (err) { console.error(err); result = { error: 'Google Drive could not be read. Check the folder link.' }; }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

function ask(path, token) {
  return UrlFetchApp.fetch(DOCS + path, { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true, followRedirects: false });
}

function answer(q) {
  const isId = s => typeof s === 'string' && /^[\w-]{10,160}$/.test(s);
  if (q.action === 'reset') return sendReset(q.email);
  if (typeof q.token !== 'string' || !/^[\w.-]{20,5000}$/.test(q.token)) return { error: 'Please sign in again.' };

  if (q.action === 'verify') return sendVerify(q.token);
  if (q.action === 'invite') return sendInvite(q);

  if (q.action === 'scan') {
    // The role document is empty on purpose: 404 means the rules allowed it, 403 means they did not.
    if (![200, 404].includes(ask('role/owner', q.token).getResponseCode())) return { error: 'Only the owner can do this.' };
    if (!isId(q.folder)) return { error: 'That is not a Google Drive folder.' };
    const files = [];
    collect(DriveApp.getFolderById(q.folder), '', 0, files);
    return { files };
  }

  if (q.action !== 'photos' || typeof q.event !== 'string' || !/^\w{10,40}$/.test(q.event) || !Array.isArray(q.ids) || q.ids.length > 8 || !q.ids.every(isId)) return { error: 'Invalid request.' };
  const event = ask('events/' + q.event + '?mask.fieldPaths=folder&mask.fieldPaths=private', q.token);
  if (event.getResponseCode() !== 200) return { error: 'This login does not have access to these photos.' };
  const fields = JSON.parse(event.getContentText()).fields, folder = fields.folder.stringValue;
  // The rules let only the owner of this Drive make a private event. Without this, anyone could name one of these folders.
  if (!fields.private.booleanValue) return { error: 'This event does not use private photos.' };
  const inside = {}; // folders already looked at in this request
  const allowed = q.ids.filter(id => isPhotoIn(id, folder, inside));
  const images = UrlFetchApp.fetchAll(allowed.map(id => ({
    url: 'https://drive.google.com/thumbnail?id=' + id + '&sz=w' + (q.large ? 1600 : 480),
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true })));
  const photos = {};
  allowed.forEach((id, i) => {
    const blob = images[i].getBlob(), type = blob.getContentType() || '';
    if (images[i].getResponseCode() === 200 && type.startsWith('image/')) photos[id] = 'data:' + type + ';base64,' + Utilities.base64Encode(blob.getBytes());
  });
  return { photos };
}

// Photos in subfolders are named "Haldi / IMG_001.jpg", the same as in app.js.
const DEPTH = 3;
function collect(folder, prefix, depth, files) {
  const found = folder.searchFiles("mimeType contains 'image/' and trashed = false");
  while (found.hasNext()) { const f = found.next(); files.push({ id: f.getId(), name: prefix + f.getName() }); }
  if (depth === DEPTH) return;
  const inner = folder.getFolders();
  while (inner.hasNext()) { const f = inner.next(); if (!f.isTrashed()) collect(f, (prefix ? prefix.slice(0, -3) + ' › ' : '') + f.getName() + ' / ', depth + 1, files); }
}

function isPhotoIn(id, folder, inside) {
  try {
    const file = DriveApp.getFileById(id);
    return !file.isTrashed() && file.getMimeType().startsWith('image/') && isUnder(file, folder, inside, 0);
  } catch (err) { return false; } // missing or not readable
}
function isUnder(item, folder, inside, depth) {
  const parents = item.getParents();
  while (parents.hasNext()) {
    const parent = parents.next(), id = parent.getId();
    if (id === folder) return true;
    if (!(id in inside)) inside[id] = depth < DEPTH && isUnder(parent, folder, inside, depth + 1);
    if (inside[id]) return true;
  }
  return false;
}

// ---------- Emails ----------
// Firebase's own emails come from a shared address that Gmail puts in spam. These come from the owner's Gmail.
// When one of these answers with an error, app.js lets Firebase send its plain email instead.
// ponytail: a free Gmail account may email 100 people a day; use a mail service with an own domain for more.
const SITE = 'https://sakthivelj.github.io/photo-picks/';
const ACCOUNTS = 'https://identitytoolkit.googleapis.com/v1/projects/photo-picks-026f29/accounts:';
const isEmail = s => typeof s === 'string' && s.length < 255 && /^[^\s@<>,;:"()\\\/]+@[^\s@<>,;:"()\\\/]+\.[^\s@<>,;:"()\\\/]+$/.test(s);
const safe = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
// Names typed by people: one line, and no web addresses, so nobody can send their own links from this mailbox.
const typed = s => String(s || '').replace(/\s+/g, ' ').replace(/https?:\/\/|www\./gi, '').replace(/\.(?=[a-z]{2})/gi, '. ').trim().slice(0, 100);

// True when this was done too often in the last 6 hours. One at a time, so many requests at once are all counted.
function tooMany(key, max) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const cache = CacheService.getScriptCache(), n = +(cache.get(key) || 0) + 1;
    cache.put(key, String(n), 21600);
    return n > max;
  } finally { lock.releaseLock(); }
}
// Anyone can ask for a password or confirmation email, for any number of addresses. Those stop while this many
// emails are left for the day, so they can never use up the invitations of photographers.
const KEEP_FOR_INVITES = 50;
const onlyInvitesLeft = () => MailApp.getRemainingDailyQuota() <= KEEP_FOR_INVITES;

// A one-time link from Firebase. Only a project owner may read it; nothing of it goes back to the browser.
function oneTimeLink(requestType, email) {
  const r = UrlFetchApp.fetch(ACCOUNTS + 'sendOobCode', { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': 'photo-picks-026f29' },
    payload: JSON.stringify({ requestType, email, returnOobLink: true, continueUrl: SITE }) });
  const data = JSON.parse(r.getContentText());
  if (r.getResponseCode() === 200) return data.oobLink || ''; // empty when nobody has this address
  if (/^EMAIL_NOT_FOUND/.test(data.error.message)) return '';
  throw new Error(data.error.message);
}

function sendReset(email) {
  if (!isEmail(email)) return { error: 'Invalid request.' };
  if (onlyInvitesLeft() || tooMany('to:' + email, 5)) return { error: 'Too many emails.' };
  const link = oneTimeLink('PASSWORD_RESET', email);
  if (link) send(email, {
    subject: 'Set your Pick My Frames password', title: 'Set your password',
    text: ['Choose a password for ' + email + '. After that you can sign in and see your photos.'],
    button: 'Set password', link, note: 'The link works once, for one hour. If you did not ask for it, ignore this email and nothing changes.' });
  return { sent: true }; // the same answer when there is no such account
}

function sendVerify(token) {
  // The rules refuse an unconfirmed person with 403. Only a made-up or expired token gets 401.
  if (![200, 403, 404].includes(ask('role/owner', token).getResponseCode())) return { error: 'Please sign in again.' };
  const email = claims(token).email;
  if (!isEmail(email) || onlyInvitesLeft() || tooMany('to:' + email, 5)) return { error: 'Too many emails.' };
  const link = oneTimeLink('VERIFY_EMAIL', email);
  if (!link) return { error: 'No such account.' };
  send(email, {
    subject: 'Confirm your email for Pick My Frames', title: 'Confirm your email',
    text: ['You made an account with ' + email + '. Confirm that it is yours, then go back to the page you had open.'],
    button: 'Confirm email', link, note: 'If you did not make this account, ignore this email.' });
  return { sent: true };
}

function sendInvite(q) {
  if (typeof q.event !== 'string' || !/^\w{10,40}$/.test(q.event) || !isEmail(q.to)) return { error: 'Invalid request.' };
  const found = ask((q.group ? 'groups/' : 'events/') + q.event, q.token);
  if (found.getResponseCode() !== 200) return { error: 'This login does not have access.' };
  const f = JSON.parse(found.getContentText()).fields, me = claims(q.token), from = me.email.toLowerCase();
  const labels = f.labels.mapValue.fields || {}, label = email => typed(labels[email] && labels[email].stringValue);
  if (!(f.people.arrayValue.values || []).some(p => p.stringValue === q.to)) return { error: 'This person is not invited.' };
  if (tooMany('from:' + from, 40) || tooMany('to:' + q.to, 5)) return { error: 'Too many emails.' };
  const who = label(from) || typed(me.name) || from, title = typed(f.title.stringValue), hello = label(q.to) ? 'Hello ' + label(q.to) + ',' : 'Hello,';
  const count = Object.keys(f.photos.mapValue.fields || {}).length, photos = count === 1 ? '1 photo' : count + ' photos';
  const due = f.due && new Date(f.due.stringValue + 'T23:59:59Z'), open = due && due > new Date();
  const signIn = 'Sign in with ' + q.to + '. Continue with Google, or press "Get a password link" to use a password.';
  send(q.to, Object.assign({ frames: true, link: SITE + '?e=' + q.event, note: signIn, replyTo: from,
    foot: who + ' added your email address on Pick My Frames. Reply to this email to write to them.' }, q.group
    ? { subject: who + ' shared photos with you: ' + title, title, button: 'See the photos', text: [hello, who + ' shared ' + photos + ' with you.'] }
    : { subject: 'Choose your photos: ' + title, title, button: 'Choose photos', text: [hello, who + ' invited you to choose your favourites from ' + photos + '. Swipe through them and keep the ones you love. You can change your mind at any time.'],
      due: open ? 'Choose by ' + due.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '' }));
  return { sent: true };
}

// Read only after Firestore accepted the token.
const claims = token => JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(token.split('.')[1])).getDataAsString());

function send(to, m) {
  const mail = { to, subject: m.subject, name: 'Pick My Frames', htmlBody: html(m),
    body: ['Pick My Frames', m.title, ...m.text, m.due, m.button + ': ' + m.link, m.note, m.foot].filter(Boolean).join('\n\n') };
  if (m.replyTo) mail.replyTo = m.replyTo;
  MailApp.sendEmail(mail);
}

// Tables and inline styles, because Gmail and Outlook ignore most other layout. No pictures: many inboxes hide them.
function html(m) {
  const font = "font-family:'Anek Latin','Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
  const p = (text, style) => '<p style="margin:0 0 14px;' + font + 'font-size:16px;line-height:1.5;color:#3b0f26;' + (style || '') + '">' + safe(text) + '</p>';
  const table = (style, inside) => '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="' + style + '">' + inside + '</table>';
  // A strip of prints, with one chosen.
  const frame = (colour, chosen) => '<td style="padding:0 8px 0 0"><div style="width:52px;height:64px;line-height:64px;text-align:center;background:' + colour + ';border:3px solid ' + (chosen ? '#d11242' : '#ffffff')
    + ';border-radius:6px;' + font + 'font-size:26px;font-weight:700;color:#d11242">' + (chosen ? '&#10003;' : '&nbsp;') + '</div></td>';
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>' + safe(m.subject) + '</title></head><body style="margin:0;padding:0;background:#eceeee">'
    + '<div style="display:none;max-height:0;overflow:hidden">' + safe(m.due || m.text[m.text.length - 1]) + '</div>'
    + table('width:100%;background:#eceeee', '<tr><td align="center" style="padding:24px 12px">'
      + table('width:100%;max-width:520px;background:#ffffff;border-radius:10px;border-collapse:separate;overflow:hidden',
        '<tr><td style="background:#ffc21a;padding:24px 28px;text-align:left"><div style="' + font + 'font-size:16px;font-weight:700;color:#3b0f26">Pick My Frames</div>'
        + (m.frames ? table('margin-top:20px', '<tr>' + frame('#f7dfa0') + frame('#fff8e1', true) + frame('#ff8a1f') + frame('#a10f3a') + '</tr>') : '') + '</td></tr>'
        + '<tr><td style="padding:28px;text-align:left"><h1 style="margin:0 0 16px;' + font + 'font-size:28px;line-height:1.15;font-weight:800;color:#3b0f26;word-break:break-word">' + safe(m.title) + '</h1>'
        + m.text.map(t => p(t)).join('') + (m.due ? p(m.due, 'font-weight:700;') : '')
        + table('margin:22px 0', '<tr><td style="background:#3b0f26;border-radius:6px"><a href="' + safe(m.link) + '" style="display:inline-block;padding:14px 26px;' + font + 'font-size:17px;font-weight:700;color:#ffffff;text-decoration:none">' + safe(m.button) + '</a></td></tr>')
        + p(m.note, 'font-size:14px;color:#6e5a65;margin:0;') + '</td></tr>')
      + (m.foot ? table('width:100%;max-width:520px', '<tr><td style="padding:16px 28px;text-align:left">' + p(m.foot, 'font-size:13px;color:#6e5a65;margin:0;') + '</td></tr>') : '')
      + '</td></tr>') + '</body></html>';
}
