// The front page: film reels of a wedding slide past while the bride, groom, a friend and the family choose frames.
// Like in the app, a sweep to the right selects a frame and a sweep to the left skips it.
// The pictures in film/ are made with AI, so they show no real people. Everyone on the internet can see them.
const PHOTOS = ['petals', 'evening', 'portrait', 'friends', 'haldi', 'mandap'];
const PEOPLE = [['Bride', '#f0274d', '#fff'], ['Groom', '#ffc21a', '#3b0f26'], ['Friend', '#fff', '#3b0f26'], ['Family', '#74dcc0', '#3b0f26']];
const ROWS = 4; // style.css hides the last ones where fewer fit
const film = document.getElementById('film');
const frame = name => `<div class="frame"><div class="print"><img src="film/${name}.webp" alt="" decoding="async"><svg viewBox="0 0 120 80" preserveAspectRatio="none"><path pathLength="1" d="M66 6C30 3 7 18 8 41c1 22 27 34 58 32 30-2 48-16 46-36C110 17 86 5 50 9"/></svg></div></div>`;
const reel = i => { const list = [...PHOTOS.slice(i * 2), ...PHOTOS.slice(0, i * 2)]; return `<div class="reel"><div class="strip">${[...list, ...list].map(frame).join('')}</div></div>`; };

const still = matchMedia('(prefers-reduced-motion: reduce)');
const wait = ms => new Promise(r => setTimeout(r, ms));
const showing = () => film.offsetWidth && !document.hidden;
// The pictures are fetched only for people who see this page, not for those who are signed in.
async function start() {
  while (!film.offsetWidth) await wait(200);
  film.innerHTML = Array.from({ length: ROWS }, (_, i) => reel(i)).join('')
    + PEOPLE.map(([name, color, ink]) => `<div class="cursor" style="--who:${color};--on:${ink}"><svg viewBox="0 0 24 30"><path d="M3 2l17 15-8 1-5 7z"/></svg><b>${name}</b></div>`).join('');
  const frames = [...film.querySelectorAll('.frame')];
  const people = [...film.querySelectorAll('.cursor')].map((el, i) => ({ el, who: PEOPLE[i][1], x: film.offsetWidth * (.2 + i * .2), y: film.offsetHeight + 40, shift: 0 }));
  if (still.matches) return people.forEach((p, i) => mark(frames[i * PHOTOS.length * 2 + i % 2], p, 'picked'));

  // Every pointer glides to its frame and then rides along with it, because the reel never stops.
  let last = performance.now();
  requestAnimationFrame(function move(now) {
    const pull = 1 - Math.exp((last - now) / 170), box = film.getBoundingClientRect();
    last = now;
    if (showing()) for (const p of people) {
      if (p.frame) {
        const r = p.frame.getBoundingClientRect();
        p.x += (r.left - box.left + r.width / 2 + p.shift * r.width - p.x) * pull;
        p.y += (r.top - box.top + r.height * .55 - p.y) * pull;
      }
      p.el.style.transform = `translate(${p.x}px, ${p.y}px)`;
    }
    requestAnimationFrame(move);
  });
  people.forEach(async (p, i) => {
    await wait(300 + i * 650); // one after another
    for (let turn = i; ; turn++) {
      if (showing()) await choose(p, turn > i && turn % 3 === 0 ? 'skipped' : 'picked', frames, people);
      await wait(900 + Math.random() * 1200);
    }
  });
}
function mark(f, p, how) { f.style.setProperty('--who', p.who); f.classList.add(how); }
async function choose(p, how, frames, people) {
  const box = film.getBoundingClientRect();
  const free = frames.filter(f => {
    if (!f.offsetWidth || f.matches('.busy')) return false;
    const r = f.getBoundingClientRect(), x = r.left + r.width / 2;
    return r.left > box.left + r.width * .15 && r.right < box.right - r.width * .15 // room for the sweep
      && people.every(o => { if (o === p || !o.frame) return true; const q = o.frame.getBoundingClientRect(); return Math.hypot(q.left + q.width / 2 - x, q.top - r.top) > r.width * .9; });
  });
  const f = free[Math.floor(Math.random() * free.length)];
  if (!f) return;
  f.classList.add('busy'); // so no one else goes for it
  p.frame = f;
  p.shift = 0;
  await wait(1000);
  p.el.classList.add('press');
  await wait(160);
  p.shift = how === 'picked' ? .16 : -.16;
  f.classList.add(how === 'picked' ? 'right' : 'left');
  await wait(480);
  mark(f, p, how);
  p.el.classList.remove('press');
  f.classList.remove('right', 'left');
  p.shift = 0;
  setTimeout(() => { f.classList.remove('picked', 'skipped'); setTimeout(() => f.classList.remove('busy'), 600); }, how === 'picked' ? 7000 : 2600);
  await wait(900);
}
start();
