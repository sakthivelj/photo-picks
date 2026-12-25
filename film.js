// The front page: two film strips slide past while a pointer picks photos. All drawings, no real photos.
const petals = (n, r, w, l, fill) => Array.from({ length: n }, (_, i) => `<ellipse cx="0" cy="${-r}" rx="${w}" ry="${l}" fill="${fill}" transform="rotate(${i * 360 / n})"/>`).join('');
const dots = (points, r, fill) => points.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`).join('');
const hang = (x1, x2, y, drop, n) => Array.from({ length: n }, (_, i) => { const t = i / (n - 1); return [x1 + (x2 - x1) * t, y + drop * 4 * t * (1 - t)]; });
const scenes = [
  // rings
  ['#d4335c', `<circle cx="60" cy="40" r="60" fill="#ff7d95" opacity=".6"/><g fill="none" stroke="#f6c667" stroke-width="5"><circle cx="50" cy="46" r="18"/><circle cx="72" cy="46" r="18"/></g><path d="M50 14l8 7-8 9-8-9z" fill="#fff"/>`],
  // couple at dusk
  ['#e88a4d', `<circle cx="88" cy="30" r="15" fill="#ffe0a0"/><path d="M0 56q30-14 60-4t60-4v32H0z" fill="#a8483f"/><g fill="#2a1626"><circle cx="44" cy="24" r="5.500"/><path d="M36 80V38q0-7 8-7t8 7l7 8-3 3-6-5v36z"/><circle cx="67" cy="29" r="5"/><path d="M50 80q9-22 11-38 1-7 6-7t6 7q3 18 15 38z"/></g><circle cx="71" cy="25" r="2.500" fill="#f2a93b"/>`],
  // string lights
  ['#3c62b8', `<rect y="58" width="120" height="22" fill="#2a4690"/><g fill="none" stroke="#8b9ac2" stroke-width=".8"><path d="M0 12q30 26 60 0t60 0"/><path d="M0 30q60 34 120 0"/></g>${dots([...hang(0, 60, 12, 13, 6), ...hang(0, 120, 30, 17, 9)], 6, '#ffcf6b44')}${dots([...hang(0, 60, 12, 13, 6), ...hang(0, 120, 30, 17, 9)], 2.6, '#ffe2a0')}<path d="M34 80V62l26-12 26 12v18z" fill="#f4e3c8"/><path d="M54 80V66h12v14z" fill="#f2a93b"/>`],
  // marigold garlands
  ['#12876a', [0, 1, 2].map(k => dots(hang(-6, 126, 8 + k * 16, 20, 17), 5.2, k % 2 ? '#ffc93c' : '#f2802e')).join('')],
  // lamps
  ['#a3205a', [24, 60, 96].map((x, i) => `<circle cx="${x}" cy="${40 - i % 2 * 8}" r="17" fill="#f2a93b" opacity=".25"/><path d="M${x} ${26 - i % 2 * 8}q9 13 0 20q-9-7 0-20z" fill="#ffd98a"/><path d="M${x - 14} ${48 - i % 2 * 8}h28q-4 14-14 14t-14-14z" fill="#c4632f"/>`).join('')],
  // flower
  ['#f0d9c4', `<g transform="translate(60 40)">${petals(14, 24, 5, 13, '#b8405e')}${petals(10, 14, 5, 10, '#e0708a')}<circle r="8" fill="#f2a93b"/></g>`],
  // fireworks
  ['#6a2fa0', [[36, 32, '#f2a93b'], [84, 26, '#e0708a'], [66, 56, '#7fd6c2']].map(([x, y, c]) => `<g transform="translate(${x} ${y})" stroke="${c}" stroke-width="1.8" stroke-linecap="round">${Array.from({ length: 12 }, (_, i) => `<path d="M0-6V-17" transform="rotate(${i * 30})"/>`).join('')}</g>`).join('')],
  // cake
  ['#9ec7bd', `<rect y="66" width="120" height="14" fill="#6d9d92"/><g fill="#fffaf0"><rect x="34" y="46" width="52" height="20" rx="3"/><rect x="42" y="30" width="36" height="17" rx="3"/><rect x="50" y="17" width="20" height="14" rx="3"/></g>${dots([[38, 47], [50, 47], [62, 47], [74, 47], [82, 47], [46, 31], [58, 31], [70, 31], [60, 14]], 3, '#b8405e')}`],
];
const frame = ([sky, art]) => `<div class="frame"><svg viewBox="0 0 120 80" preserveAspectRatio="xMidYMid slice"><rect width="120" height="80" fill="${sky}"/>${art}</svg></div>`;
const strip = (list, way) => `<div class="strip ${way}"><div class="reel">${[...list, ...list, ...list, ...list].map(frame).join('')}</div></div>`;
const film = document.getElementById('film');
const ROWS = 8; // enough to cover a tall phone; the rest is cut off
film.innerHTML = Array.from({ length: ROWS }, (_, i) => strip([...scenes.slice(i * 3 % 8), ...scenes.slice(0, i * 3 % 8)], i % 2 ? 'right' : 'left')).join('')
  + '<div id="cursor"><svg viewBox="0 0 24 30"><path d="M3 2l17 15-8 1 5 9-4 2-5-9-5 5z" fill="#fff" stroke="#14201d" stroke-width="1.500"/></svg></div>';

const cursor = document.getElementById('cursor'), still = matchMedia('(prefers-reduced-motion: reduce)');
const wait = ms => new Promise(r => setTimeout(r, ms));
const pick = list => list[Math.floor(Math.random() * list.length)];
async function pickOne() {
  // The film keeps sliding while the pointer travels, so aim where the photo will be.
  const move = 900, busy = ['.say', '#login'].map(q => document.querySelector(q).getBoundingClientRect());
  const ahead = f => { const reel = f.parentElement; return (reel.parentElement.classList.contains('right') ? 1 : -1) * reel.offsetWidth / 2 / 90000 * move; };
  const target = pick([...film.querySelectorAll('.frame:not(.picked)')].filter(f => {
    const r = f.getBoundingClientRect(), x = ahead(f);
    const cx = (r.left + r.right) / 2 + x, cy = (r.top + r.bottom) / 2;
    return cx > 40 && cx < innerWidth - 40 && cy > 20 && cy < innerHeight - 30
      && !busy.some(b => r.right + x > b.left && r.left + x < b.right && r.bottom > b.top && r.top < b.bottom); // never behind the words
  }));
  if (!target) return;
  const reel = target.parentElement, slid = new DOMMatrix(getComputedStyle(reel).transform).m41;
  // Offsets inside #film, because it is tilted.
  cursor.style.transform = `translate(${target.offsetLeft + slid + ahead(target) + target.offsetWidth * .55}px, ${reel.parentElement.offsetTop + reel.offsetTop + target.offsetHeight * .55}px)`;
  await wait(move);
  cursor.classList.add('press');
  target.classList.add('picked');
  setTimeout(() => target.classList.remove('picked'), 7000);
  await wait(160);
  cursor.classList.remove('press');
}
(async () => {
  while (!still.matches) {
    if (!film.closest('[hidden]') && !document.hidden) await pickOne();
    await wait(1100);
  }
})();
