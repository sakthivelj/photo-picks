// The front page: a contact sheet of one wedding. Three people circle the photos they choose, as on a printed proof.
// One picture fills the page; nine make a contact sheet. They are made with AI, so they show no real people. Everyone on the internet can see them.
const PHOTOS = ['evening'];
const PEOPLE = [['Priya', '#e3173e'], ['Arjun', '#ffc21a'], ['Meena', '#ffffff']];
const film = document.getElementById('film');
film.classList.toggle('one', PHOTOS.length === 1);
film.innerHTML = PHOTOS.map(name => `<div class="frame"><img src="film/${name}.webp" alt="" loading="lazy"><svg viewBox="0 0 120 80" preserveAspectRatio="none"><path pathLength="1" d="M66 6C30 3 7 18 8 41c1 22 27 34 58 32 30-2 48-16 46-36C110 17 86 5 50 9"/></svg></div>`).join('')
  + PEOPLE.map(([name, color]) => `<div class="cursor" style="--who:${color}"><svg viewBox="0 0 24 30"><path d="M3 2l17 15-8 1-5 7z"/></svg><b>${name}</b></div>`).join('');

const still = matchMedia('(prefers-reduced-motion: reduce)');
const wait = ms => new Promise(r => setTimeout(r, ms));
const frames = [...film.querySelectorAll('.frame')], cursors = [...film.querySelectorAll('.cursor')];
const circle = (frame, cursor) => { frame.style.setProperty('--who', cursor.style.getPropertyValue('--who')); frame.classList.add('picked'); };
async function choose(cursor) {
  const free = frames.filter(f => f.offsetWidth && !f.matches('.picking')), frame = free[Math.floor(Math.random() * free.length)];
  if (!frame) return;
  frame.classList.add('picking'); // so no one else goes for it
  cursor.style.transform = `translate(${frame.offsetLeft + frame.offsetWidth * .5}px, ${frame.offsetTop + frame.offsetHeight * .45}px)`;
  await wait(1000);
  circle(frame, cursor);
  setTimeout(() => { frame.classList.remove('picked'); setTimeout(() => frame.classList.remove('picking'), 600); }, 9000);
}
if (still.matches) cursors.forEach((c, i) => frames[i * 2] && circle(frames[i * 2], c));
else cursors.forEach(async (cursor, i) => {
  await wait(600 + i * 900); // one after another
  for (;;) {
    if (film.offsetWidth && !document.hidden) await choose(cursor);
    await wait(3200 + Math.random() * 2500);
  }
});
