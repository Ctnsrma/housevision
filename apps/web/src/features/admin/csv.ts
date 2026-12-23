import type { CatalogItem } from '@housevision/estimation';

export interface CsvResult { items?: CatalogItem[]; changed?: number; errors: string[] }

const COLUMNS = ['id', 'low', 'likely', 'high'] as const;
const OPTIONAL = ['gstPct', 'wastagePct'] as const;

/** Split one CSV line, honouring double quotes ("a,b" and "" inside quotes). */
function cells(line: string): string[] {
  const out: string[] = []; let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { out.push(cur.trim()); cur = ''; } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

/**
 * FR-ADM-06: prices from a spreadsheet saved as CSV. Columns id, low, likely, high in rupees, and optionally gstPct and
 * wastagePct. Every row is checked; if any is wrong the whole file is refused with every problem listed, and nothing
 * changes. Items not in the file keep their current prices. New items are not added here: an item needs a name and unit.
 */
export function applyPriceCsv(text: string, current: CatalogItem[]): CsvResult {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l, i) => ({ n: i + 1, l })).filter(x => x.l.trim() !== '');
  if (!lines.length) return { errors: ['The file is empty.'] };
  const header = cells(lines[0].l).map(h => h.replace(/\s+/g, ''));
  const missing = COLUMNS.filter(c => !header.includes(c));
  const unknown = header.filter(h => !(COLUMNS as readonly string[]).includes(h) && !(OPTIONAL as readonly string[]).includes(h));
  if (missing.length || unknown.length)
    return { errors: [`The first row must name the columns id, low, likely, high (and optionally gstPct, wastagePct).${missing.length ? ` Missing: ${missing.join(', ')}.` : ''}${unknown.length ? ` Not known: ${unknown.join(', ')}.` : ''}`] };
  const col = (row: string[], name: string) => row[header.indexOf(name)] ?? '';

  const byId = new Map(current.map(i => [i.id, i]));
  const seen = new Set<string>();
  const errors: string[] = [];
  const updates = new Map<string, CatalogItem>();
  for (const { n, l } of lines.slice(1)) {
    const row = cells(l);
    const id = col(row, 'id');
    const at = `Row ${n}${id ? ` (${id})` : ''}`;
    const item = byId.get(id);
    if (!item) { errors.push(`${at}: no item with this id in the catalog.`); continue; }
    if (seen.has(id)) { errors.push(`${at}: this item appears more than once.`); continue; }
    seen.add(id);
    const rupees = (name: string) => {
      const raw = col(row, name).replace(/[₹,\s]/g, '');
      const v = Number(raw);
      if (raw === '' || !Number.isFinite(v) || v <= 0) { errors.push(`${at}: ${name} must be a price above zero, got "${col(row, name)}".`); return NaN; }
      return Math.round(v * 100);
    };
    const pct = (name: string, fallback: number) => {
      if (!header.includes(name) || col(row, name) === '') return fallback;
      const v = Number(col(row, name));
      if (!Number.isFinite(v) || v < 0 || v > 50) { errors.push(`${at}: ${name} must be between 0 and 50, got "${col(row, name)}".`); return NaN; }
      return v;
    };
    const price = { low: rupees('low'), likely: rupees('likely'), high: rupees('high') };
    const gstPct = pct('gstPct', item.gstPct), wastagePct = pct('wastagePct', item.wastagePct);
    if ([price.low, price.likely, price.high, gstPct, wastagePct].some(Number.isNaN)) continue;
    if (!(price.low <= price.likely && price.likely <= price.high)) { errors.push(`${at}: prices must go low ≤ likely ≤ high.`); continue; }
    updates.set(id, { ...item, price, gstPct, wastagePct });
  }
  if (!seen.size && !errors.length) errors.push('The file has no rows after the column names.');
  if (errors.length) return { errors };
  return { items: current.map(i => updates.get(i.id) ?? i), changed: updates.size, errors: [] };
}
