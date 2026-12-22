// Earnings e consenso (Fairvalue_api -> earnings): solo numeri Yahoo.
const num = v => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);
const RECO = { strong_buy: 'Strong buy', buy: 'Buy', hold: 'Hold',
  underperform: 'Underperform', sell: 'Sell' };
export function prepareEarnings(fv, { compact = false } = {}) {
  const e = fv?.earnings;
  if (!e) return null;
  const cur = e.currency || fv.currency || '';
  const sym = cur === 'USD' ? '$' : cur === 'EUR' ? '€' : '';
  const money = v => num(v) == null ? 'N/D' :
    sym + num(v).toLocaleString('it-IT', { maximumFractionDigits: 2 });
  const price = num(fv.current_price);
  const targetDev = price && num(e.target_mean)
    ? (e.target_mean / price - 1) * 100 : null;
  const quarters = (e.quarters || []).map(q => ({
    quarter: q.quarter,
    estimate: num(q.eps_estimate)?.toLocaleString('it-IT', { maximumFractionDigits: 2 }) ?? 'N/D',
    actual: num(q.eps_actual)?.toLocaleString('it-IT', { maximumFractionDigits: 2 }) ?? 'N/D',
    surprise: num(q.surprise_pct) == null ? '' :
      (q.surprise_pct >= 0 ? '+' : '') +
      q.surprise_pct.toLocaleString('it-IT', { maximumFractionDigits: 1 }) + '%',
    beat: num(q.surprise_pct) != null && q.surprise_pct >= 0,
  }));
  const beats = quarters.filter(q => q.beat).length;
  return {
    compact, quarters, beats, quartersCount: quarters.length,
    nextDate: e.next_date || '',
    nextEps: num(e.next_eps_estimate)?.toLocaleString('it-IT', { maximumFractionDigits: 2 }) ?? '',
    recommendation: RECO[e.recommendation] || e.recommendation || '',
    analysts: e.analysts || '',
    targetMean: money(e.target_mean), targetLow: money(e.target_low),
    targetHigh: money(e.target_high),
    targetDev: targetDev == null ? '' :
      (targetDev >= 0 ? '+' : '') +
      targetDev.toLocaleString('it-IT', { maximumFractionDigits: 1 }) + '% vs prezzo',
    revisions: e.revisions
      ? `${e.revisions.up_30d} al rialzo / ${e.revisions.down_30d} al ribasso (30 giorni, anno corrente)`
      : '',
  };
}
