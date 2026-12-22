const num = v => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);
const fmtShares = v => num(v) == null ? 'N/D' :
  (v < 0 ? '−' : '') + Math.abs(v).toLocaleString('it-IT', { maximumFractionDigits: 0 });
const fmtPct = v => num(v) == null ? 'N/D' :
  v.toLocaleString('it-IT', { maximumFractionDigits: 1 }) + '%';
export function prepareAltData(fv) {
  const a = fv?.alt_data;
  if (!a) return null;
  const ins = a.insider_6m || {};
  return {
    netInsider: fmtShares(ins.net_shares),
    netNegative: num(ins.net_shares) != null && ins.net_shares < 0,
    purchases: fmtShares(ins.purchases_shares),
    sales: fmtShares(ins.sales_shares),
    shortPct: fmtPct(a.short_pct_float),
    shortDays: num(a.short_ratio_days)?.toLocaleString('it-IT', { maximumFractionDigits: 1 }) ?? 'N/D',
    heldInsiders: fmtPct(a.held_insiders_pct),
    heldInstitutions: fmtPct(a.held_institutions_pct),
    recent: (a.insider_recent || []).map(r => ({
      date: r.date, insider: r.insider, position: r.position, text: r.text,
      shares: fmtShares(r.shares),
    })),
  };
}
