// Finds a person in photos. Everything here runs in the browser: the camera picture and the face map are never sent anywhere.
const LIB = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/'; // MIT licence, about 13 MB, kept by the browser
const HASH = 'sha384-QjykkBQk/5VrjbHGPxRjq2IdRXqazxuCl+A1wXwE7XNZ2i08gTyIoLQtp/bUZD7Q'; // refuses a changed file
let api, loading;
export const load = () => loading ??= (async () => {
  const code = await (await fetch(LIB + 'dist/face-api.esm.js', { integrity: HASH })).blob();
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  api = await import(url);
  URL.revokeObjectURL(url);
  await Promise.all(['ssdMobilenetv1', 'faceLandmark68Net', 'faceRecognitionNet'].map(n => api.nets[n].loadFromUri(LIB + 'model')));
})().catch(e => { loading = null; throw e; });

const look = (picture, sure) => api.detectAllFaces(picture, new api.SsdMobilenetv1Options({ minConfidence: sure })).withFaceLandmarks().withFaceDescriptors();
// One map of 128 numbers for each face in a photo.
export async function facesIn(img) { await load(); return (await look(img, .35)).map(f => f.descriptor); }
const apart = (a, b) => { let s = 0; for (let i = 0; i < 128; i++) s += (a[i] - b[i]) ** 2; return Math.sqrt(s); };
// How far the most similar face is from mine: 0 is identical, different people are usually above 0.6.
// ponytail: these limits suit most faces. If strangers show up, lower them; if photos are missed, raise them.
export const SURE = .48, MAYBE = .56;
export const closest = (faces, maps) => Math.min(9, ...faces.flatMap(f => maps.map(m => apart(f, m))));

// ---------- Kept on this device ----------
let opened;
const store = async (mode, work) => {
  const db = await (opened ??= new Promise((ok, no) => {
    const r = indexedDB.open('maalai-faces', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('photos');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }));
  return new Promise((ok, no) => { const t = db.transaction('photos', mode), out = work(t.objectStore('photos')); t.oncomplete = () => ok(out); t.onerror = () => no(t.error); });
};
export const keep = (id, faces) => store('readwrite', s => { s.put(faces, id); });
export const kept = ids => store('readonly', s => { const found = new Map(); for (const id of ids) { const r = s.get(id); r.onsuccess = () => r.result && found.set(id, r.result); } return found; });
export const forgetPhotos = () => store('readwrite', s => { s.clear(); });

// ---------- Scanning my face ----------
const round = d => Array.from(d, n => Math.round(n * 1e4) / 1e4);
function portrait(source, { x, y, width, height }) {
  const c = document.createElement('canvas'), side = Math.max(width, height) * 1.4;
  c.width = c.height = 160;
  c.getContext('2d').drawImage(source, x + width / 2 - side / 2, y + height / 2 - side / 2, side, side, 0, 0, 160, 160);
  return c.toDataURL('image/jpeg', .85);
}
// Every face in a photo, each with a small picture, so a person can point at their own.
export async function choices(img) {
  await load();
  return (await look(img, .35)).map(f => ({ maps: [round(f.descriptor)], picture: portrait(img, f.detection.box) }));
}
export async function fromPhoto(file) {
  const img = await createImageBitmap(file), c = document.createElement('canvas'), k = Math.min(1, 1200 / Math.max(img.width, img.height));
  c.width = img.width * k; c.height = img.height * k;
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  await load();
  const found = await look(c, .5);
  if (found.length !== 1) throw { say: found.length ? 'There is more than one face in that photo. Use one where you are alone.' : 'No face found. Use a clear, bright photo of your face.' };
  return { maps: [round(found[0].descriptor)], picture: portrait(c, found[0].detection.box) };
}
// 0.5 is straight ahead. The camera sees a head turned to its own left as more than 0.5.
const turned = marks => { const p = marks.positions; return (p[30].x - p[0].x) / (p[16].x - p[0].x); };
const STEPS = [
  ['Look straight at the camera', t => t > .4 && t < .6, 3],
  ['Slowly turn your head to the left', t => t > .64 && t < .95, 2],
  ['Now slowly turn to the right', t => t < .36 && t > .05, 2],
];
// Follows the video until all three directions are seen. tell(text, part done from 0 to 1); stopped() ends it early.
export async function fromCamera(video, tell, stopped) {
  await load();
  const maps = [];
  let picture, seen = 0;
  const total = STEPS.reduce((n, s) => n + s[2], 0);
  for (const [text, right, times] of STEPS) {
    for (let got = 0; got < times;) {
      if (stopped()) return null;
      const found = await look(video, .5);
      if (stopped()) return null;
      const f = found[0];
      const problem = !f ? 'Move your face into the oval, in good light' : found.length > 1 ? 'Only one person, please' : f.detection.box.width < video.videoWidth * .14 ? 'Come a little closer' : '';
      if (!problem && right(turned(f.landmarks)) && (!maps.length || closest([f.descriptor], maps) < .6)) { // still the same person
        maps.push(round(f.descriptor));
        picture ??= portrait(video, f.detection.box);
        got++; seen++;
      }
      tell(problem || text, seen / total);
      await new Promise(r => setTimeout(r, 120));
    }
  }
  return { maps, picture };
}
