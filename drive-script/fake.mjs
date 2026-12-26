// Test only: runs the real Code.gs against the local emulator with a pretend Google Drive.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';

export function fakeDrive(folders, image, sent = [], quota = 100) { // emails end up in sent
  const cache = new Map();
  // folders: { folderId: { photoId: name, subfolderId: { name, photos: { photoId: name } } } }
  const each = items => ({ hasNext: () => items.length > 0, next: () => items.shift() });
  const top = id => ({ getId: () => id, getParents: () => each([]) });
  const file = (id, name, parent) => ({ getId: () => id, getName: () => name, isTrashed: () => false, getMimeType: () => 'image/png', getParents: () => each([parent]) });
  const folder = (id, name, inside, parent) => ({ getId: () => id, getName: () => name, isTrashed: () => false, getParents: () => each(parent ? [parent] : []),
    searchFiles: () => each(photosOf(inside, top(id))), getFolders: () => each(subOf(id, inside)) });
  const photosOf = (inside, parent) => Object.entries(inside).filter(([, v]) => typeof v === 'string').map(([id, name]) => file(id, name, parent));
  const subOf = (id, inside) => Object.entries(inside).filter(([, v]) => typeof v === 'object').map(([sub, v]) => folder(sub, v.name, v.photos, top(id)));
  const all = () => Object.entries(folders).flatMap(([id, inside]) => [...photosOf(inside, top(id)),
    ...subOf(id, inside).flatMap(sub => photosOf(inside[sub.getId()].photos, sub))]);
  const known = x => { if (!x) throw new Error('not found'); return x; };
  const box = vm.createContext({
    UrlFetchApp: {
      fetch(url, { headers, payload }) { // Apps Script fetches are synchronous
        const local = url.replace('https://firestore.googleapis.com', 'http://127.0.0.1:8080').replace('https://identitytoolkit', 'http://127.0.0.1:9099/identitytoolkit').replace('photo-picks-026f29', 'demo-wedding');
        const out = execFileSync('curl', ['-s', '-g', '-w', '\n%{http_code}', '-H', 'Authorization: ' + headers.Authorization, ...(payload ? ['-H', 'Content-Type: application/json', '-d', payload] : []), local], { encoding: 'utf8' });
        const cut = out.lastIndexOf('\n');
        return { getResponseCode: () => +out.slice(cut + 1), getContentText: () => out.slice(0, cut) };
      },
      fetchAll: list => list.map(() => ({ getResponseCode: () => 200, getBlob: () => ({ getContentType: () => 'image/png', getBytes: () => image }) })),
    },
    DriveApp: {
      getFolderById: id => folder(id, id, known(folders[id])),
      getFileById: id => known(all().find(f => f.getId() === id)),
    },
    ScriptApp: { getOAuthToken: () => 'owner' },
    Utilities: { base64Encode: b => Buffer.from(b).toString('base64'), base64DecodeWebSafe: s => Buffer.from(s, 'base64url'), newBlob: b => ({ getDataAsString: () => b.toString() }) },
    MailApp: { sendEmail: m => sent.push(m), getRemainingDailyQuota: () => quota - sent.length }, console,
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: k => cache.get(k) ?? null, put: (k, v) => cache.set(k, v) }) },
    ContentService: { MimeType: {}, createTextOutput: text => ({ setMimeType: () => text }) },
  });
  vm.runInContext(readFileSync(new URL('./Code.gs', import.meta.url), 'utf8'), box);
  // JSON both ways, as over the network.
  return async request => JSON.parse(box.doPost({ postData: { contents: JSON.stringify(request) } }));
}
