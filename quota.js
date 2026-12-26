// Keeps the site inside the free Firestore limits: fewer writes while choosing, no reads while nobody looks.

// Collects taps on photos and saves them together, some seconds after the last one.
// save(event, { photo: true or false }) resolves when the server has answered.
// changed(event) runs after that. read() and write(all) keep the taps on this device until then, so closing the page loses nothing.
export function collectTaps({ read, write, save, changed = () => {}, quiet = 2000, most = 10000 }) {
  const taps = new Map(); // event -> Map of photo -> { on, id, sent }: only the last tap on a photo counts
  let timer, first = 0;
  const of = event => taps.get(event) || taps.set(event, new Map()).get(event);
  // Other tabs keep their taps in the same place, so it is read again before every change.
  const store = change => { const all = read() || {}; change(all); write(all); };
  function add(event, photo, on) {
    const id = crypto.randomUUID();
    of(event).set(photo, { on, id });
    store(all => { (all[event] ||= {})[photo] = [on, id]; });
    first ||= Date.now();
    clearTimeout(timer);
    timer = setTimeout(send, Math.max(0, Math.min(quiet, first + most - Date.now())));
  }
  function send() {
    clearTimeout(timer);
    first = 0;
    for (const [event, all] of taps) {
      const batch = [...all].filter(([, tap]) => !tap.sent);
      if (!batch.length) continue;
      for (const [, tap] of batch) tap.sent = true;
      // A photo tapped again meanwhile has a new id, and stays for its own save.
      const over = () => {
        for (const [photo, tap] of batch) if (all.get(photo) === tap) all.delete(photo);
        store(kept => {
          for (const [photo, { id }] of batch) if (kept[event]?.[photo]?.[1] === id) delete kept[event][photo];
          if (kept[event] && !Object.keys(kept[event]).length) delete kept[event];
        });
        changed(event);
      };
      save(event, Object.fromEntries(batch.map(([photo, { on }]) => [photo, on]))).then(over, over);
    }
  }
  // Sends what an earlier visit or another tab left on this device.
  function recover() {
    for (const [event, all] of Object.entries(read() || {}))
      for (const [photo, [on, id]] of Object.entries(all)) if (of(event).get(photo)?.id !== id) of(event).set(photo, { on, id });
    send();
  }
  // The selection as this person made it, with the taps that are not saved yet.
  function over(event, ids = {}) {
    const now = { ...ids };
    for (const [photo, { on }] of taps.get(event) || []) if (on) now[photo] = true; else delete now[photo];
    return now;
  }
  return { add, send, recover, over, has: event => !!taps.get(event)?.size, any: () => [...taps.values()].some(all => all.size) };
}

// Pauses after the page was hidden for a while, and resumes when it is seen again.
// Not sooner: every new start can cost reads. ready() saves what is waiting; when it answers false, pausing is tried again later.
export function pauseWhenAway({ page, ready, pause, resume, wait = 5 * 60000 }) {
  let timer, paused = false;
  async function away() {
    const mine = timer;
    if (!page.hidden) return;
    const ok = await ready();
    if (mine !== timer || !page.hidden) return; // someone came back meanwhile
    if (!ok) return void (timer = setTimeout(away, wait));
    paused = true;
    pause();
  }
  function look() {
    clearTimeout(timer);
    timer = null;
    if (page.hidden) { if (!paused) timer = setTimeout(away, wait); }
    else if (paused) { paused = false; resume(); }
  }
  page.addEventListener('visibilitychange', look);
  look();
}
