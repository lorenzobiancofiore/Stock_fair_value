// Parte qualitativa stile Stoq Terminal: "come fa soldi" + moat a 7 dimensioni.
// I contenuti arrivano dal JSON dell'LLM (campi top-level howItMakesMoney / moat,
// con fallback su narrative.pro.*). Qui si normalizza e si rende coerente:
// label derivate da soglie dichiarate, verdetto ricalcolato dagli score.
// Fallback deterministico: se l'LLM omette i campi, "come fa soldi" si riduce a
// settore/industria dai dati fair value (se presenti) e il moat viene OMESSO:
// nessun punteggio inventato.

export const MOAT_WALLS = [
  ['switching_costs', 'Costi di switching'],
  ['scale', 'Scala'],
  ['brand', 'Brand'],
  ['patents_licences', 'Brevetti e licenze'],
  ['network_effect', 'Effetto rete'],
  ['low_cost', 'Posizione di costo'],
  ['natural_monopoly', 'Monopolio naturale'],
];

// Soglie label dichiarate (score 0-100): >=65 Forte, 35-64 Parziale, <35 Debole.
export function wallLabel(score) {
  if (score >= 65) return { label: 'Strong', labelIt: 'Forte', cls: 'bp' };
  if (score >= 35) return { label: 'Some', labelIt: 'Parziale', cls: 'bm' };
  return { label: 'None', labelIt: 'Debole', cls: 'bn' };
}

// Verdetto coerente con gli score (ricalcolato, non fidato dall'LLM):
// >=2 dimensioni Forti e media >=50 -> dimostrato;
// >=1 Forte oppure media >=40 -> parziale; altrimenti non dimostrato.
export function moatVerdict(walls) {
  const scores = walls.map(w => w.score);
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  const strong = scores.filter(s => s >= 65).length;
  if (strong >= 2 && avg >= 50) return { verdict: 'Moat dimostrato', cls: 'bp', avg, strong };
  if (strong >= 1 || avg >= 40) return { verdict: 'Moat parziale', cls: 'bm', avg, strong };
  return { verdict: 'Moat non dimostrato', cls: 'bn', avg, strong };
}

const LIFE_CYCLE = {
  startup: 'Startup', growth: 'Crescita', mature: 'Matura', decline: 'Declino',
};

const str = v => (typeof v === 'string' && v.trim() ? v.trim() : '');
const num = v => (v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

function prepareHowMoney(raw, fv) {
  const bullets = (Array.isArray(raw?.bullets) ? raw.bullets : [])
    .map(str).filter(Boolean).slice(0, 3);
  const revenueLines = (Array.isArray(raw?.revenueLines) ? raw.revenueLines : [])
    .filter(l => l && str(l.name))
    .map(l => {
      const share = num(l.sharePct);
      const sharePct = share != null && share >= 0 && share <= 100 ? share : null;
      return {
        name: str(l.name),
        sharePct,
        shareLabel: sharePct != null
          ? sharePct.toLocaleString('it-IT', { maximumFractionDigits: 1 }) + '%'
          : '',
        barWidth: sharePct != null ? Math.round(sharePct * 10) / 10 : 0,
        hasShare: sharePct != null,
        note: str(l.note),
      };
    })
    .sort((a, b) => (b.sharePct ?? -1) - (a.sharePct ?? -1))
    .slice(0, 8);
  if (bullets.length || revenueLines.length) {
    // Niente "quota non dichiarata" ripetuta: se nessuna quota è nota,
    // le linee restano descrittive e la nota fonte sparisce.
    const anyShare = revenueLines.some(l => l.hasShare);
    let sourceNote = str(raw?.sourceNote);
    if (!anyShare && /non dichiarat/i.test(sourceNote)) sourceNote = '';
    return { bullets, revenueLines, sourceNote, reduced: false };
  }
  // Fallback deterministico dai soli dati fair value: nessuna quota inventata.
  const sector = str(fv?.sector), industry = str(fv?.industry);
  if (!sector && !industry) return null;
  const where = [industry, sector].filter(Boolean).join(' · ');
  return {
    bullets: [`Opera in ${where}. Dettaglio su clienti, segmenti e margini non disponibile in questa analisi.`],
    revenueLines: [],
    sourceNote: 'Sezione ridotta: dati qualitativi non disponibili, solo settore/industria dai dati di mercato.',
    reduced: true,
  };
}

function prepareMoat(raw, { compact = false } = {}) {
  const rawWalls = Array.isArray(raw?.walls) ? raw.walls : [];
  const byId = new Map(rawWalls.filter(w => w && w.id).map(w => [w.id, w]));
  const walls = [];
  for (const [id, nameIt] of MOAT_WALLS) {
    const w = byId.get(id);
    const score = num(w?.score);
    if (!w || score == null) continue; // dimensione senza score: omessa, non inventata
    const clamped = Math.min(100, Math.max(0, Math.round(score)));
    walls.push({
      id, name: str(w.name) || nameIt, score: clamped,
      ...wallLabel(clamped),
      evidence: str(w.evidence),
    });
  }
  // Servono almeno 5 dimensioni valutate per un verdetto onesto; sotto, sezione omessa.
  if (walls.length < 5) return null;
  const { verdict, cls, avg, strong } = moatVerdict(walls);
  const lc = raw?.lifeCycle;
  const lcStage = typeof lc === 'string' ? lc : str(lc?.stage);
  const lifeCycle = LIFE_CYCLE[lcStage]
    ? { stage: lcStage, label: LIFE_CYCLE[lcStage], evidence: typeof lc === 'object' ? str(lc.evidence) : '' }
    : null;
  const sorted = [...walls].sort((a, b) => b.score - a.score);
  return {
    verdict, verdictCls: cls,
    avgScore: Math.round(avg), strongCount: strong,
    lifeCycle, walls,
    // Versione compatta (Semplice): 2 dimensioni piu' forti + la piu' debole.
    compactWalls: compact ? [...sorted.slice(0, 2), sorted[sorted.length - 1]] : walls,
  };
}

// Supply chain stile Stoq: fornitori -> azienda -> clienti, ogni relazione
// con fonte dichiarata. Solo relazioni presenti nelle fonti: se l'LLM non
// fornisce nulla di utilizzabile, sezione omessa (niente nomi inventati).
const SOURCE_TAGS = {
  filing: 'Filing', press: 'Stampa', company: 'Azienda', estimate: 'Stima',
};
export function prepareSupplyChain(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const clean = (arr) => (Array.isArray(arr) ? arr : [])
    .map(x => ({
      name: str(x?.name), role: str(x?.role),
      source: SOURCE_TAGS[str(x?.source)] || '',
      note: str(x?.note),
    }))
    .filter(x => x.name)
    .slice(0, 6);
  const suppliers = clean(raw.suppliers);
  const customers = clean(raw.customers);
  if (!suppliers.length && !customers.length) return null;
  return {
    suppliers, customers,
    concentration: str(raw.concentration),
    risks: (Array.isArray(raw.risks) ? raw.risks : []).map(str).filter(Boolean).slice(0, 4),
    sourceNote: str(raw.sourceNote),
  };
}

// KPI operativi di settore: 4-6 numeri specifici del business, solo se
// documentati nelle fonti (valore, periodo, confronto, fonte dichiarati).
export function prepareSectorKpis(raw, { compact = false } = {}) {
  const arr = Array.isArray(raw) ? raw : raw?.kpis;
  if (!Array.isArray(arr)) return null;
  const kpis = arr.map(x => ({
    name: str(x?.name), value: str(x?.value), period: str(x?.period),
    change: str(x?.change), why: str(x?.why),
    source: SOURCE_TAGS[str(x?.source)] || '',
  })).filter(x => x.name && x.value).slice(0, compact ? 3 : 6);
  return kpis.length ? kpis : null;
}

export function prepareQualitative(narrative, fv, { compact = false } = {}) {
  const howRaw = narrative?.howItMakesMoney || narrative?.pro?.howItMakesMoney || null;
  const moatRaw = narrative?.moat || narrative?.pro?.moat || null;
  const scRaw = narrative?.supplyChain || narrative?.pro?.supplyChain || null;
  const howMoney = prepareHowMoney(howRaw, fv);
  const moat = prepareMoat(moatRaw, { compact });
  const supplyChain = compact ? null : prepareSupplyChain(scRaw);
  const sectorKpis = prepareSectorKpis(
    narrative?.sectorKpis || narrative?.pro?.sectorKpis, { compact });
  if (!howMoney && !moat && !supplyChain && !sectorKpis) return null;
  return { howMoney, moat, supplyChain, sectorKpis, compact };
}
