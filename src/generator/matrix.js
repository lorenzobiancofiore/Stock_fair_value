// Valuation matrix (Fairvalue_api -> valuation_matrix): preparazione dati per il template.
// Nessuna chiamata extra: usa il JSON gia' scaricato dal workflow.
const GROUPS = [
  ['own_history', 'Storia propria'],
  ['peers', 'Peer'],
  ['cash_flow', 'Modelli cash flow'],
  ['formulas', 'Formule'],
  ['street', 'Analisti'],
  ['floor', 'Valori floor'],
];
const VERDICTS = {
  undervalued: ['Sottovalutata', 'bp'],
  fair: ['Fair', 'bm'],
  overvalued: ['Sopravvalutata', 'bn'],
};
const num = v => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);
function money(v, cur) {
  const n = num(v); if (n == null) return 'N/D';
  const sym = cur === 'USD' ? '$' : cur === 'EUR' ? '€' : (cur ? cur + ' ' : '');
  return sym + n.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function pct(v) { // deviation_pct arriva gia' in punti percentuali
  const n = num(v); if (n == null) return '';
  return (n >= 0 ? '+' : '') + n.toLocaleString('it-IT', { maximumFractionDigits: 1 }) + '%';
}
function percentile(sorted, p) {
  if (!sorted.length) return null;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)));
  return sorted[i];
}

export function prepareMatrix(fv, { compact = false } = {}) {
  const m = fv?.valuation_matrix;
  if (!m || !Array.isArray(m.methods) || !m.methods.length) return null;
  const cur = m.currency || fv.currency || '';
  const price = num(m.price) ?? num(fv.current_price);
  if (price == null || price <= 0) return null;

  const priceMethods = m.methods.filter(x => x.unit !== 'percent' && num(x.mid) != null);
  const lows = priceMethods.map(x => num(x.low) ?? num(x.mid)).filter(v => v > 0).sort((a, b) => a - b);
  const highs = priceMethods.map(x => num(x.high) ?? num(x.mid)).filter(v => v > 0).sort((a, b) => a - b);
  // Asse robusto: clip ai percentili, prezzo sempre dentro, margine 5%.
  let axisMin = Math.min(price * 0.75, percentile(lows, 0.25) ?? price);
  let axisMax = Math.max(price * 1.35, percentile(highs, 0.75) ?? price);
  if (axisMax <= axisMin) { axisMin = price * 0.5; axisMax = price * 1.5; }
  const pad = (axisMax - axisMin) * 0.05;
  axisMin = Math.max(0, axisMin - pad); axisMax += pad;
  const pos = v => Math.min(100, Math.max(0, (v - axisMin) / (axisMax - axisMin) * 100));
  const r1 = v => Math.round(v * 10) / 10;

  const decorate = x => {
    const low = num(x.low), mid = num(x.mid), high = num(x.high);
    const [verdictLabel, verdictClass] = VERDICTS[x.verdict] || [x.verdict || '', 'bm'];
    const isPercent = x.unit === 'percent';
    return {
      name: x.name, inputs: compact ? '' : (x.inputs || ''),
      verdictLabel, verdictClass, deviation: pct(x.deviation_pct),
      isPercent, percentValue: isPercent && mid != null
        ? mid.toLocaleString('it-IT', { maximumFractionDigits: 1 }) + '%' : '',
      lowF: money(low, cur), midF: money(mid, cur), highF: money(high, cur),
      point: !isPercent && low != null && high != null && Math.abs(high - low) < 0.005,
      barLeft: low != null ? r1(pos(low)) : 0,
      barWidth: low != null && high != null ? Math.max(0.6, r1(pos(high) - pos(low))) : 0,
      midPos: mid != null ? r1(pos(mid)) : 0,
      clipLeft: low != null && low < axisMin, clipRight: high != null && high > axisMax,
    };
  };

  const groups = GROUPS.map(([id, label]) => {
    const methods = m.methods.filter(x => x.group === id).map(decorate);
    return methods.length ? { id, label, count: methods.length, methods, isFloor: id === 'floor' } : null;
  }).filter(Boolean);
  if (!groups.length) return null;

  const s = m.summary || {};
  const counts = s.counts || {};
  const groupMedians = s.group_medians || {};
  const medianRows = GROUPS.filter(([id]) => id !== 'floor' && num(groupMedians[id]) != null)
    .map(([id, label]) => ({ label, midF: money(groupMedians[id], cur), midPos: r1(pos(num(groupMedians[id]))) }));

  return {
    compact, priceF: money(price, cur), pricePos: r1(pos(price)),
    axisMinF: money(axisMin, cur), axisMaxF: money(axisMax, cur),
    middleF: money(s.middle, cur), middleDeviation: pct(s.middle_deviation_pct),
    countsUnder: counts.undervalued ?? 0, countsFair: counts.fair ?? 0, countsOver: counts.overvalued ?? 0,
    lowest: s.lowest ? `${s.lowest.name} ${money(s.lowest.value, cur)}` : '',
    highest: s.highest ? `${s.highest.name} ${money(s.highest.value, cur)}` : '',
    note: s.note || '', groups, medianRows,
    notApplicable: compact ? [] : (m.not_applicable || []).map(x => ({ name: x.name, reason: x.reason })),
  };
}
