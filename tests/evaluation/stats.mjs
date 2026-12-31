// Small statistics shared by the evaluation scripts (ADR-038).

/** Nearest-rank percentile, p in 0..1. */
export function percentile(xs, p) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil(p * s.length) - 1)];
}
export const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
export function sd(xs) {
  if (xs.length < 2) return null;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}
/** 95% confidence interval of a mean (t for small samples, from a table up to 30, then 1.96). */
export function ci95(xs) {
  const n = xs.length;
  if (n < 2) return null;
  const T = [12.71, 4.30, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23, 2.20, 2.18, 2.16, 2.14, 2.13, 2.12, 2.11, 2.10, 2.09, 2.09, 2.08, 2.07, 2.07, 2.06, 2.06, 2.06, 2.05, 2.05, 2.05];
  const t = n - 1 <= T.length ? T[n - 2] : 1.96;
  const h = t * sd(xs) / Math.sqrt(n);
  return [mean(xs) - h, mean(xs) + h];
}

/** Standard normal CDF (Abramowitz and Stegun 26.2.17, error < 7.5e-8). */
export function phi(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

/**
 * Wilcoxon signed-rank test on paired differences, normal approximation (fine for n > 20), two-sided.
 * Zero differences are dropped; tied magnitudes share their mean rank.
 */
export function wilcoxon(diffs) {
  const nz = diffs.filter(x => x !== 0).map(x => ({ x, a: Math.abs(x), r: 0 })).sort((p, q) => p.a - q.a);
  for (let i = 0; i < nz.length;) {
    let k = i;
    while (k + 1 < nz.length && nz[k + 1].a === nz[i].a) k++;
    for (let t = i; t <= k; t++) nz[t].r = (i + k) / 2 + 1;
    i = k + 1;
  }
  const n = nz.length;
  if (!n) return { n: 0, w: 0, z: 0, p: 1 };
  const w = nz.filter(p => p.x > 0).reduce((s, p) => s + p.r, 0);
  const z = (w - n * (n + 1) / 4) / Math.sqrt(n * (n + 1) * (2 * n + 1) / 24);
  return { n, w, z, p: Math.min(1, 2 * (1 - phi(Math.abs(z)))) };
}
