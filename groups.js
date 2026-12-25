// Splits the photo names by how many people selected them, most first: [{ count, names }].
export function groups(names, picks) {
  const by = picks.map((_, i) => ({ count: picks.length - i, names: [] }));
  for (const name of names) {
    const count = picks.filter(ids => ids[name]).length;
    if (count) by[picks.length - count].names.push(name);
  }
  return by;
}
