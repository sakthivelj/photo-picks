// Finds faces and turns each into 128 numbers that stay alike for the same person. Runs beside the page, so the page never freezes.
const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/'; // MIT licence; the hashes refuse a changed file
const get = async (url, integrity) => { const r = await fetch(url, integrity ? { integrity } : {}); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.arrayBuffer(); };
let ort, finder, mapper;
const ready = (async () => {
  const [code, wasm, ...models] = await Promise.all([
    get(ORT + 'ort.wasm.bundle.min.mjs', 'sha384-6BIdAwCg9wGA2hDYLN3zCVAyr+OTK4s2qFUOqXyyOMHOmbTE+W9CyVIpApOKhHN8'),
    get(ORT + 'ort-wasm-simd-threaded.wasm', 'sha384-bQJgW/bZhNOlc9KU45Zu0dyd0EFfNpkOZjfHyH/90dkZQSBBGkFTsAJaabSyYA4Z'),
    get(new URL('models/yunet.onnx', import.meta.url)), get(new URL('models/sface.onnx', import.meta.url))]);
  ort = await import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
  Object.assign(ort.env.wasm, { numThreads: 1, wasmBinary: wasm });
  ort.env.logLevel = 'error';
  for (const m of models) { const s = await ort.InferenceSession.create(new Uint8Array(m), { executionProviders: ['wasm'], logSeverityLevel: 3 }); if (finder) mapper = s; else finder = s; }
})();
ready.catch(() => {}); // reported with the first request

// One canvas and one buffer for each size, used again and again: phones have little memory.
const boards = {};
function board(size) {
  const b = boards[size] ??= { x: new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true }), t: new Float32Array(3 * size * size) };
  b.x.resetTransform();
  b.x.imageSmoothingQuality = 'high';
  b.x.fillRect(0, 0, size, size);
  return b;
}
function numbers({ x, t }, size, red, blue) {
  const d = x.getImageData(0, 0, size, size).data, n = size * size;
  for (let i = 0; i < n; i++) { t[i + red * n] = d[i * 4]; t[i + n] = d[i * 4 + 1]; t[i + blue * n] = d[i * 4 + 2]; }
  return new ort.Tensor('float32', t, [1, 3, size, size]);
}
const SIZE = 640;
const shared = (a, b) => { // how much two boxes cover each other
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h / (a.w * a.h + b.w * b.h - w * h) : 0;
};
async function find(img, sure) {
  const k = SIZE / Math.max(img.width, img.height), b = board(SIZE);
  b.x.drawImage(img, 0, 0, img.width * k, img.height * k);
  const out = await finder.run({ [finder.inputNames[0]]: numbers(b, SIZE, 2, 0) }), all = [];
  for (const step of [8, 16, 32]) {
    const [cls, obj, box, kps] = ['cls_', 'obj_', 'bbox_', 'kps_'].map(n => out[n + step].data), n = SIZE / step, u = step / k;
    for (let i = 0; i < n * n; i++) {
      const score = Math.sqrt(Math.min(1, Math.max(0, cls[i])) * Math.min(1, Math.max(0, obj[i])));
      if (score < sure) continue;
      const col = i % n, row = Math.floor(i / n), w = Math.exp(box[i * 4 + 2]) * u, h = Math.exp(box[i * 4 + 3]) * u;
      all.push({ score, w, h, x: (col + box[i * 4]) * u - w / 2, y: (row + box[i * 4 + 1]) * u - h / 2,
        marks: [0, 2, 4, 6, 8].map(m => [(kps[i * 10 + m] + col) * u, (kps[i * 10 + m + 1] + row) * u]) }); // eyes, nose, mouth corners
    }
  }
  const faces = [];
  for (const f of all.sort((a, b) => b.score - a.score)) if (!faces.some(g => shared(f, g) > .3)) faces.push(f);
  return faces;
}
// Turns, sizes and moves the face so eyes, nose and mouth land where the model expects them.
const PLACE = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];
const middle = p => [0, 1].map(i => p.reduce((s, q) => s + q[i], 0) / 5);
async function map(img, marks) {
  const a = middle(marks), c = middle(PLACE), b = board(112);
  let re = 0, im = 0, q = 0;
  marks.forEach(([mx, my], i) => {
    const x = mx - a[0], y = my - a[1], u = PLACE[i][0] - c[0], v = PLACE[i][1] - c[1];
    re += x * u + y * v; im += x * v - y * u; q += x * x + y * y;
  });
  re /= q; im /= q;
  b.x.setTransform(re, im, -im, re, c[0] - re * a[0] + im * a[1], c[1] - im * a[0] - re * a[1]);
  b.x.drawImage(img, 0, 0);
  const v = (await mapper.run({ [mapper.inputNames[0]]: numbers(b, 112, 0, 2) }))[mapper.outputNames[0]].data, long = Math.hypot(...v);
  return Float32Array.from(v, n => n / long);
}
async function look({ img, sure }) {
  await ready;
  const faces = await find(img, sure);
  // Faces smaller than this hold too little detail to tell people apart.
  const clear = faces.filter(f => f.w > Math.max(img.width, img.height) * .015);
  for (const f of clear) f.map = await map(img, f.marks);
  img.close();
  return clear;
}
let last = Promise.resolve(); // one at a time: the buffers are shared
onmessage = ({ data }) => { last = last.then(() => look(data)).then(faces => postMessage({ n: data.n, faces }), e => postMessage({ n: data.n, error: String(e) })); };
