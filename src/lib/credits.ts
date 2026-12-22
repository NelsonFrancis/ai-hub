/* Short credit amounts for buttons and notes (10 credits ≈ ₹1). A 45 s HappyWan clip is about 3,900 credits; big
   totals like 80,000 show as "80K" on buttons, with the full number in tooltips. */
export function fmtCredits(n: number): string {
  const a = Math.abs(n);
  if (a < 10_000) return Math.round(n).toLocaleString("en-IN");
  if (a < 1_000_000) return `${+(n / 1000).toFixed(a < 100_000 ? 1 : 0)}K`;
  return `${+(n / 1_000_000).toFixed(a < 10_000_000 ? 2 : 1)}M`;
}
/** "12%" of a month's credits ("<1%" for small amounts). */
export function pct(part: number, whole: number): string {
  if (!whole) return "";
  const p = (part / whole) * 100;
  return p < 1 ? "<1%" : `${Math.round(p)}%`;
}
