// Reads restricted Drive folders for the site. Runs as the owner, so every request must first
// pass firestore.rules with the caller's own login token.
// ponytail: a free Google account allows about 20,000 fetches a day (one per photo shown).
const DOCS = 'https://firestore.googleapis.com/v1/projects/photo-picks-026f29/databases/(default)/documents/';

function doPost(e) {
  let result;
  try { result = answer(JSON.parse(e.postData.contents)); }
  catch (err) { result = { error: 'Google Drive could not be read. Check the folder link.' }; }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
}

function ask(path, token) {
  return UrlFetchApp.fetch(DOCS + path, { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true, followRedirects: false });
}

function answer(q) {
  const isId = s => typeof s === 'string' && /^[\w-]{10,160}$/.test(s);
  if (typeof q.token !== 'string' || !/^[\w.-]{20,5000}$/.test(q.token)) return { error: 'Please sign in again.' };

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
