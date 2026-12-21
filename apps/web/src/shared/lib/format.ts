const nf = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

export const sqft = (n: number) => `${nf.format(n)} sq ft`;
/** Money is integer paise (CLAUDE.md); shown in rupees, Indian grouping. */
export const rupees = (paise: number) => `₹${nf.format(Math.round(paise / 100))}`;
export const percent = (x: number) => `${Math.round(x * 100)}%`;
export const dateTime = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
export const humanize = (s: string) => s.replace(/[_-]/g, ' ').replace(/^\w/, c => c.toUpperCase()).replace(/^Rcc\b/, 'RCC');
