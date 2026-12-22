// Fondamentali strutturati snelli (Fairvalue_api -> fundamentals):
// solo numeri che aiutano a decidere, verdetti deterministici.
const num = v => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);
const fmtPct = (v, signed = true) => {
  const n = num(v); if (n == null) return 'N/D';
  return (signed && n >= 0 ? '+' : '') +
    n.toLocaleString('it-IT', { maximumFractionDigits: 1 }) + '%';
};
function fmtMoney(v, cur) {
  const n = num(v); if (n == null) return 'N/D';
  const sym = cur === 'USD' ? '$' : cur === 'EUR' ? '€' : (cur ? cur + ' ' : '');
  const abs = Math.abs(n);
  const [div, suf] = abs >= 1e12 ? [1e12, 'T'] : abs >= 1e9 ? [1e9, 'B']
    : abs >= 1e6 ? [1e6, 'M'] : [1, ''];
  return (n < 0 ? '−' : '') + sym +
    (abs / div).toLocaleString('it-IT', { maximumFractionDigits: 1 }) + suf;
}
const fmtX = v => {
  const n = num(v); if (n == null) return 'N/D';
  return n.toLocaleString('it-IT', { maximumFractionDigits: 2 }) + '×';
};

export function prepareFundamentals(fv, { compact = false } = {}) {
  const f = fv?.fundamentals;
  if (!f || !f.financials) return null;
  const cur = f.currency || fv.currency || '';
  const fin = f.financials, ast = f.assets || {}, ca = f.capital_allocation || {};
  const years = f.years_covered || (fin.revenue_series || []).length;

  const kpis = [
    { label: `CAGR ricavi (${fin.revenue_cagr_years || years} anni)`, value: fmtPct(fin.revenue_cagr_pct), sub: `EPS ${fmtPct(fin.eps_cagr_pct)} · FCF ${fmtPct(fin.fcf_cagr_pct)}` },
    { label: 'Margine operativo', value: fmtPct(fin.operating_margin_last_pct, false), sub: `media ${fmtPct(fin.operating_margin_avg_pct, false)} · netto ${fmtPct(fin.net_margin_last_pct, false)}` },
    { label: 'ROIC medio', value: fmtPct(fin.roic_avg_pct, false), sub: `conversione FCF/utile ${fmtPct(fin.fcf_conversion_avg_pct, false)}` },
    { label: num(ast.net_debt) != null && ast.net_debt < 0 ? 'Cassa netta' : 'Debito netto',
      value: fmtMoney(ast.net_debt != null ? Math.abs(ast.net_debt) : null, cur),
      sub: `debito netto/EBITDA ${fmtX(ast.net_debt_ebitda)}` },
    { label: 'Payout su FCF', value: fmtPct(ca.payout_fcf_avg_pct, false),
      sub: `azioni ${fmtPct(ca.shares_change_pct_per_year)}/anno` },
  ];

  // Grafico ricavi + FCF per anno (barre CSS, scala sul max)
  const rev = fin.revenue_series || [], fcf = fin.fcf_series || [];
  const maxV = Math.max(0, ...rev.map(p => num(p.value) || 0),
    ...fcf.map(p => Math.abs(num(p.value) || 0)));
  const bars = rev.map((p, i) => ({
    year: (p.date || '').slice(0, 4),
    revH: maxV ? Math.round((num(p.value) || 0) / maxV * 100) : 0,
    fcfH: maxV ? Math.round(Math.abs(num(fcf[i]?.value) || 0) / maxV * 100) : 0,
    fcfNeg: (num(fcf[i]?.value) || 0) < 0,
    revF: fmtMoney(p.value, cur), fcfF: fmtMoney(fcf[i]?.value, cur),
  }));

  // Uso OCF: barra impilata (solo voci positive; rimborso netto puo' essere
  // negativo = debito netto emesso, mostrato in tabella non in barra)
  const use = ca.ocf_use_avg_pct || {};
  const useRows = [
    ['capex', 'Capex', '#3b82f6'], ['dividends', 'Dividendi', '#22c55e'],
    ['buyback', 'Buyback', '#a855f7'], ['acquisitions', 'Acquisizioni', '#f59e0b'],
    ['net_debt_repayment', 'Rimborso debito netto', '#64748b'],
  ].map(([id, label, color]) => ({ id, label, color, value: num(use[id]),
    valueF: fmtPct(use[id], false) })).filter(r => r.value != null);
  const stackTotal = useRows.reduce((s, r) => s + Math.max(0, r.value), 0) || 1;
  const stack = useRows.filter(r => r.value > 0)
    .map(r => ({ ...r, width: Math.round(r.value / stackTotal * 1000) / 10 }));

  // Verdetti deterministici, brevi
  const verdicts = [];
  if (num(fin.roic_avg_pct) != null)
    verdicts.push(fin.roic_avg_pct >= 15 ? 'Rendimento sul capitale alto'
      : fin.roic_avg_pct >= 8 ? 'Rendimento sul capitale discreto'
      : 'Rendimento sul capitale basso');
  if (num(ast.net_debt_ebitda) != null)
    verdicts.push(ast.net_debt_ebitda < 0 ? 'Cassa netta: bilancio solido'
      : ast.net_debt_ebitda <= 2 ? 'Indebitamento contenuto'
      : ast.net_debt_ebitda <= 4 ? 'Indebitamento da monitorare'
      : 'Indebitamento elevato');
  if (num(ca.shares_change_pct_per_year) != null)
    verdicts.push(ca.shares_change_pct_per_year < -0.2 ? 'Buyback netto: azioni in calo'
      : ca.shares_change_pct_per_year > 0.5 ? 'Diluizione: azioni in aumento'
      : 'Numero di azioni stabile');
  if (num(fin.fcf_conversion_avg_pct) != null)
    verdicts.push(fin.fcf_conversion_avg_pct >= 90 ? 'Utili che diventano cassa'
      : fin.fcf_conversion_avg_pct >= 60 ? 'Conversione in cassa parziale'
      : 'Utili poco convertiti in cassa');

  return {
    compact, kpis, bars, useRows, stack, verdicts,
    source: f.source || 'Yahoo Finance', asOf: f.as_of || '',
    years, notes: f.notes || [],
    assetsRows: [
      { label: 'Debito lordo', value: fmtMoney(ast.gross_debt, cur) },
      { label: 'Cassa e investimenti a breve', value: fmtMoney(ast.cash, cur) },
      { label: 'Cassa / debito a breve', value: fmtX(ast.cash_vs_current_debt) },
      { label: 'Avviamento+intangibili / patrimonio', value: fmtPct(ast.goodwill_intangibles_pct_equity, false) },
    ],
  };
}
