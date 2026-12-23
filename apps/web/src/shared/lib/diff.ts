export interface Change { path: string; before: unknown; after: unknown }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Leaf values by dotted path; arrays of objects with an `id` are keyed by it, so a reordered list is not a change. */
function flatten(v: unknown, prefix = '', out: Record<string, unknown> = {}): Record<string, unknown> {
  if (Array.isArray(v) && v.every(x => isObject(x) && typeof x.id === 'string')) {
    for (const x of v as Record<string, unknown>[]) flatten(x, prefix ? `${prefix}.${String(x.id)}` : String(x.id), out);
  } else if (isObject(v)) {
    for (const [k, x] of Object.entries(v)) flatten(x, prefix ? `${prefix}.${k}` : k, out);
  } else {
    out[prefix] = Array.isArray(v) ? JSON.stringify(v) : v;
  }
  return out;
}

/** What differs between two versions of a document, leaf by leaf (FR-ADM-03 before/after, shown to people). */
export function diff(before: unknown, after: unknown, ignore: string[] = []): Change[] {
  const a = flatten(before ?? {}), b = flatten(after ?? {});
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter(p => !ignore.some(i => p === i || p.startsWith(`${i}.`)))
    .filter(p => a[p] !== b[p])
    .sort()
    .map(path => ({ path, before: a[path], after: b[path] }));
}
