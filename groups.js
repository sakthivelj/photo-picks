// Splits the photo names by how many people selected them, most first: [{ count, names }].
export function groups(names, picks) {
  const by = picks.map((_, i) => ({ count: picks.length - i, names: [] }));
  for (const name of names) {
    const count = picks.filter(ids => ids[name]).length;
    if (count) by[picks.length - count].names.push(name);
  }
  return by;
}
// Whole days from today until a date such as "2027-01-15". Negative when it has passed, NaN without a date.
export const daysLeft = (due, today = new Date()) => Math.round((new Date(due + 'T00:00') - new Date(today).setHours(0, 0, 0, 0)) / 864e5);
// "Haldi / IMG_001.jpg" without its section.
export const baseOf = name => name.includes(' / ') ? name.slice(name.indexOf(' / ') + 3) : name;
// Lists the files of a folder as { photos: name -> file id, renamed: name -> what Drive calls it now }.
// Selections are saved by name, so a photo listed before always keeps the name it had.
export function byName(files, old = {}) {
  const photos = {}, renamed = {}, known = new Map(Object.entries(old).map(([label, id]) => [id, label]));
  for (const { id, name } of files) {
    const label = known.get(id);
    if (label === undefined) continue;
    photos[label] = id;
    if (baseOf(label).replace(/ \(\d+\)$/, '') !== baseOf(name).replace(/ \(\d+\)$/, '')) renamed[label] = baseOf(name);
  }
  for (const { id, name } of files) {
    if (known.has(id)) continue;
    let label = name;
    for (let n = 2; Object.hasOwn(photos, label); n++) label = `${name} (${n})`; // Drive allows repeated names
    photos[label] = id;
  }
  return { photos, renamed };
}
