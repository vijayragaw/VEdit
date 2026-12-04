const split = (p: string) => p.split(/[\\/]+/).filter((x, i) => x.length > 0 || i === 0);
export const dirname = (p: string) => {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'));
  return i < 0 ? '' : p.slice(0, i);
};
export const basename = (p: string) => p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
export const sepOf = (p: string) => (p.includes('\\') ? '\\' : '/');
export const join = (dir: string, name: string) => (dir ? dir.replace(/[\\/]+$/, '') + sepOf(dir) + name : name);

/** Path of `file` relative to the folder `fromDir` (both absolute). Empty string if on another drive. */
export function relative(fromDir: string, file: string): string {
  const a = split(fromDir), b = split(file);
  const eq = (x: string, y: string) => x.toLowerCase() === y.toLowerCase();
  if (!a.length || !b.length || !eq(a[0], b[0])) return '';
  let i = 0;
  while (i < a.length && i < b.length - 1 && eq(a[i], b[i])) i++;
  return [...Array(a.length - i).fill('..'), ...b.slice(i)].join('/');
}

export function resolve(fromDir: string, rel: string): string {
  const parts = split(fromDir);
  for (const seg of rel.split(/[\\/]+/)) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  const sep = sepOf(fromDir);
  const out = parts.join(sep);
  return fromDir.startsWith('/') ? '/' + out.replace(/^\/+/, '') : out;
}

/** Picture formats that can have see-through parts (kept see-through in the export). */
export const isSeeThrough = (p: string): boolean => /\.(png|webp|gif|apng)$/i.test(p);
