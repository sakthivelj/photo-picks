// Test only: runs the real Code.gs against the local emulator with a pretend Google Drive.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';

export function fakeDrive(folders, image) {
  const file = (id, name, folder) => ({ getId: () => id, getName: () => name, isTrashed: () => false, getMimeType: () => 'image/png', getParents: () => each([{ getId: () => folder }]) });
  const each = items => ({ hasNext: () => items.length > 0, next: () => items.shift() });
  const all = () => Object.entries(folders).flatMap(([f, photos]) => Object.entries(photos).map(([id, name]) => file(id, name, f)));
  const known = x => { if (!x) throw new Error('not found'); return x; };
  const box = vm.createContext({
    UrlFetchApp: {
      fetch(url, { headers }) { // Apps Script fetches are synchronous
        const local = url.replace('https://firestore.googleapis.com', 'http://127.0.0.1:8080').replace('photo-picks-026f29', 'demo-wedding');
        const out = execFileSync('curl', ['-s', '-g', '-w', '\n%{http_code}', '-H', 'Authorization: ' + headers.Authorization, local], { encoding: 'utf8' });
        const cut = out.lastIndexOf('\n');
        return { getResponseCode: () => +out.slice(cut + 1), getContentText: () => out.slice(0, cut) };
      },
      fetchAll: list => list.map(() => ({ getResponseCode: () => 200, getBlob: () => ({ getContentType: () => 'image/png', getBytes: () => image }) })),
    },
    DriveApp: {
      getFolderById: id => ({ searchFiles: () => each(Object.entries(known(folders[id])).map(([i, n]) => file(i, n, id))) }),
      getFileById: id => known(all().find(f => f.getId() === id)),
    },
    ScriptApp: { getOAuthToken: () => 'owner' },
    Utilities: { base64Encode: b => Buffer.from(b).toString('base64') },
    ContentService: { MimeType: {}, createTextOutput: text => ({ setMimeType: () => text }) },
  });
  vm.runInContext(readFileSync(new URL('./Code.gs', import.meta.url), 'utf8'), box);
  // JSON both ways, as over the network.
  return async request => JSON.parse(box.doPost({ postData: { contents: JSON.stringify(request) } }));
}
