const nf = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

export const sqft = (n: number) => `${nf.format(n)} sq ft`;
/** Money is integer paise (CLAUDE.md); shown in rupees, Indian grouping. */
export const rupees = (paise: number) => `₹${nf.format(Math.round(paise / 100))}`;
export const percent = (x: number) => `${Math.round(x * 100)}%`;
export const dateTime = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
export const humanize = (s: string) => s.replace(/[_-]/g, ' ').replace(/^\w/, c => c.toUpperCase()).replace(/^Rcc\b/, 'RCC');
/** Indian style for large amounts: ₹36.4 lakh, ₹1.25 crore. */
export function lakh(paise: number): string {
  const rupees = paise / 100;
  if (Math.abs(rupees) >= 1e7) return `₹${(rupees / 1e7).toLocaleString('en-IN', { maximumFractionDigits: 2 })} crore`;
  if (Math.abs(rupees) >= 1e5) return `₹${(rupees / 1e5).toLocaleString('en-IN', { maximumFractionDigits: 1 })} lakh`;
  return rupees.toLocaleString('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
}
/** A cost range, likely value first (FR-EST-12). */
export const costRange = (r: { low: number; likely: number; high: number }) => `${lakh(r.likely)} (${lakh(r.low)} to ${lakh(r.high)})`;
