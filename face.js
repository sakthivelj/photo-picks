// Finds a person in photos. Everything runs in the browser: the camera picture and the face maps are never sent anywhere.
const phone = matchMedia('(pointer: coarse)').matches;
export const HELPERS = Math.max(1, Math.min(phone ? 2 : 4, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
const helpers = [], waiting = new Map();
let count = 0;
function start() {
  const h = { busy: 0, worker: new Worker(new URL('face-worker.js?v=b5a09151', import.meta.url), { type: 'module' }) };
  const end = (n, how, value) => { const w = waiting.get(n); if (!w) return; waiting.delete(n); h.busy--; w[how](value); };
  h.worker.onmessage = ({ data }) => {
    if (data.error) drop(h); // so the next try starts fresh
    end(data.n, data.error ? 'no' : 'ok', data.error ? new Error(data.error) : data.faces);
  };
  h.worker.onerror = e => { drop(h); for (const [n, w] of waiting) if (w.h === h) end(n, 'no', new Error(e.message || 'The face search stopped')); };
  helpers.push(h);
  return h;
}
function drop(h) { const i = helpers.indexOf(h); if (i >= 0) helpers.splice(i, 1); }
// Every face in a picture: where it is, its eyes, nose and mouth, and its map. The picture is used up.
function look(img, sure = .6) {
  let h = helpers.find(h => !h.busy);
  if (!h) h = helpers.length < HELPERS ? start() : helpers.reduce((a, b) => b.busy < a.busy ? b : a);
  h.busy++;
  return new Promise((ok, no) => { const n = ++count; waiting.set(n, { ok, no, h }); h.worker.postMessage({ n, img, sure }, [img]); });
}
export const facesIn = async img => (await look(img)).map(f => f.map);

const apart = (a, b) => { let s = 0; for (let i = 0; i < 128; i++) s += (a[i] - b[i]) ** 2; return Math.sqrt(s); };
// How far the most similar face is from mine: 0 is identical, strangers are usually above 1.2.
// Measured on 600 labelled pairs: at 1.12 it found 99% of same-person pairs and no strangers. A wedding has far more strangers, so "sure" is stricter.
export const SURE = 1.05, MAYBE = 1.15;
export const closest = (faces, maps) => Math.min(9, ...faces.flatMap(f => maps.map(m => apart(f, m))));
export const mostLike = (faces, maps) => faces.reduce((a, b) => closest([b], maps) < closest([a], maps) ? b : a);

// ---------- Kept on this device ----------
let opened;
const store = async (mode, work) => {
  const db = await (opened ??= new Promise((ok, no) => {
    const r = indexedDB.open('maalai-faces', 2);
    r.onupgradeneeded = () => { // version 1 held maps from a weaker model
      if (r.result.objectStoreNames.contains('photos')) r.result.deleteObjectStore('photos');
      r.result.createObjectStore('photos');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));
  return new Promise((ok, no) => { const t = db.transaction('photos', mode), out = work(t.objectStore('photos')); t.oncomplete = () => ok(out); t.onerror = () => no(t.error); });
};
export const keep = (id, faces) => store('readwrite', s => { s.put(faces, id); });
export const kept = ids => store('readonly', s => { const found = new Map(); for (const id of ids) { const r = s.get(id); r.onsuccess = () => r.result && found.set(id, r.result); } return found; });
export const forgetPhotos = () => store('readwrite', s => { s.clear(); });

// ---------- Setting my face ----------
export const plain = map => Array.from(map, n => Math.round(n * 1e4) / 1e4);
function portrait(source, { x, y, w, h }) {
  const c = document.createElement('canvas'), side = Math.max(w, h) * 1.4;
  c.width = c.height = 160;
  c.getContext('2d').drawImage(source, x + w / 2 - side / 2, y + h / 2 - side / 2, side, side, 0, 0, 160, 160);
  return c.toDataURL('image/jpeg', .85);
}
// Every face in a photo, each with a small picture, so a person can point at their own.
export async function choices(img) {
  const faces = await look(await createImageBitmap(img));
  return faces.map(f => ({ maps: [plain(f.map)], picture: portrait(img, f) }));
}
export async function fromPhoto(file) {
  const full = await createImageBitmap(file), k = Math.min(1, 1200 / Math.max(full.width, full.height));
  const found = await choices(await createImageBitmap(full, { resizeWidth: Math.round(full.width * k), resizeHeight: Math.round(full.height * k), resizeQuality: 'high' }));
  if (!found.length) throw { say: 'No face found. Use a clear, bright photo of your face.' };
  return found;
}

// Where the nose is between the eyes: 0.5 is straight ahead. A head turned to its own left gives more, to its right less.
export const turned = ([right, left, nose]) => {
  const x = left[0] - right[0], y = left[1] - right[1];
  return ((nose[0] - right[0]) * x + (nose[1] - right[1]) * y) / (x * x + y * y);
};
export const STEPS = [
  { key: 'straight', text: 'Look straight at the camera', fits: t => t > .3 && t < .7, times: 3 },
  { key: 'left', text: 'Slowly turn your head left', fits: t => t > .66 && t < 1.5, times: 2 },
  { key: 'right', text: 'Now slowly turn right', fits: t => t < .34 && t > -.5, times: 2 },
];
// Follows the video until all three directions are seen. show() gets what to draw after every look; stopped() ends it early.
export async function fromCamera(video, show, stopped) {
  const maps = [];
  let picture, straight = 0, sum = 0; // turns are measured from this person's own straight look
  for (const [step, { fits, times }] of STEPS.entries()) {
    for (let got = 0; got < times;) {
      const faces = await look(await createImageBitmap(video), .7);
      if (stopped()) return null;
      const f = faces.sort((a, b) => b.w - a.w)[0], W = video.videoWidth, H = video.videoHeight, turn = f && turned(f.marks) - straight;
      const off = f && Math.max(Math.abs((f.x + f.w / 2) / W - .5), Math.abs((f.y + f.h / 2) / H - .5));
      const problem = !f ? 'Put your face inside the oval' : faces[1]?.w > f.w * .6 ? 'Only one person, please' : f.h < H * .28 ? 'Come closer' : f.h > H * .85 ? 'Move back a little'
        : off > .22 ? 'Move your face to the middle' : maps.length && closest([f.map], maps) > 1.25 ? 'Keep the same person in front of the camera' : '';
      const good = !problem && fits(turn);
      if (good) { maps.push(plain(f.map)); picture ??= portrait(video, f); got++; sum += turn; }
      show({ step, part: got / times, problem, good, turn });
      await new Promise(r => setTimeout(r, good ? 180 : 40)); // a moment between pictures, so they differ
    }
    if (!step) straight = sum / times - .5;
  }
  return { maps, picture };
}
