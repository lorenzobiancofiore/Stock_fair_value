import { config } from '../config.js';
import { searchWeb } from './llmSearch.js';
import { searchSymbol, exchangeHint } from '../utils/ticker.js';

// Timeout per la chiamata Brave (se si blocca → scatta il fallback LLM)
const BRAVE_TIMEOUT_MS = parseInt(process.env.BRAVE_TIMEOUT_MS || '20000', 10);
// Quante ricerche eseguire in parallelo (riduce il tempo totale preservando le query)
const SEARCH_CONCURRENCY = parseInt(process.env.SEARCH_CONCURRENCY || '3', 10);

/**
 * Rimuove tag HTML e normalizza gli spazi (i motori di ricerca restituiscono
 * description/title con markup tipo <strong>...</strong>).
 */
function stripHtml(s) {
  return String(s || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Estrae un nome azienda "pulito" da un testo di risultato di ricerca.
 * Scarta descrizioni/frasi promozionali (es. "Find the latest … stock quote").
 */
function cleanCompanyName(s) {
  let name = stripHtml(s);
  if (!name) return '';
  name = name.split('(')[0];              // taglia "(MU)"
  name = name.split(/\s+[-–|:]\s+/)[0];   // taglia dopo separatori tipo " - ", " | ", ": "
  name = name.replace(/[.,;:\s]+$/, '').trim();
  if (name.length < 2 || name.length > 60) return '';
  if (/stock|quote|price|news|finance|investing|marketwatch|yahoo|reuters|chart|seekingalpha|find the latest/i.test(name)) return '';
  return name;
}

/**
 * Esegue fn su ogni item con concorrenza limitata (mantiene l'ordine dei risultati)
 */
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let idx = 0;
  const worker = async () => {
    while (idx < items.length) {
      const i = idx++;
      try {
        out[i] = await fn(items[i], i);
      } catch (e) {
        out[i] = { query: items[i], error: e.message };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * Ricerca web via Brave Search API.
 * Ritorna un oggetto compatibile con la pipeline: { query, answer, results:[{title,url,content}] }
 */
async function searchBrave(query, maxResults = 10) {
  const url = new URL('https://api.search.brave.com/res/v1/web/search');
  url.searchParams.set('q', query);
  url.searchParams.set('count', String(Math.min(Math.max(maxResults, 1), 20)));

  const res = await fetch(url.toString(), {
    headers: {
      'Accept': 'application/json',
      'X-Subscription-Token': config.search.braveApiKey,
    },
    signal: AbortSignal.timeout(BRAVE_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const data = await res.json();
  const items = (data.web?.results || []).map(r => ({
    title: stripHtml(r.title),
    url: r.url,
    content: stripHtml(r.description),
    publishedDate: r.age || r.page_age || null,
  }));

  return {
    query,
    answer: items[0]?.content || '',
    results: items,
  };
}

/**
 * Esegue una ricerca web: Brave (primario) con fallback LLM.
 */
async function search(query, options = {}) {
  const { maxResults = 10 } = options;

  // 1) Brave (primario) se configurato
  if (config.search.braveApiKey) {
    try {
      const res = await searchBrave(query, maxResults);
      if (res?.results?.length > 0) return res;
      // Nessun risultato: normale per alcune query → log informativo (non un warning)
      console.log(`ℹ️  Brave: 0 risultati per "${stripHtml(query).substring(0, 60)}"`);
    } catch (braveError) {
      console.warn(`⚠️  Brave fallito per "${stripHtml(query).substring(0, 60)}": ${braveError.message}`);
    }
  } else {
    console.warn('⚠️  BRAVE_API_KEY non configurata: uso il fallback LLM');
  }

  // 2) Fallback: LLM web search
  try {
    const llmResult = await searchWeb(query, options);
    if (llmResult.results?.length > 0) return llmResult;
  } catch (llmError) {
    console.warn(`⚠️  Fallback LLM fallito: ${llmError.message}`);
  }

  // Se tutto fallisce, ritorna vuoto
  return { query, results: [], answer: '' };
}

/**
 * Fase 1: Documenti finanziari di base
 */
export async function searchFinancialDocs(ticker, companyName) {
  const sym = searchSymbol(ticker);
  const ex = exchangeHint(ticker);
  const queries = [
    `"${companyName}" latest earnings results 2024 2025`,
    `"${companyName}" investor presentation Q3 Q4 2024`,
    `"${companyName}" earnings call transcript 2024`,
    `"${companyName}" guidance outlook 2024 2025`,
    `"${companyName}" revenue by segment breakdown share of total revenue latest annual report`,
  ];

  const results = await mapLimit(queries, SEARCH_CONCURRENCY, async (query) => {
    const res = await search(query, { maxResults: 5 });
    return { query, ...res };
  });
  return results;
}

/**
 * Fase 1B: Validazione freschezza dati (5 ricerche obbligatorie)
 */
export async function validateFreshness(ticker, companyName) {
  const currentYear = new Date().getFullYear();
  const currentMonth = new Date().toLocaleString('default', { month: 'long' });
  const sym = searchSymbol(ticker);
  const ex = exchangeHint(ticker);

  const queries = [
    `"${sym}"${ex} stock price today`,
    `"${companyName}" latest earnings results ${currentYear}`,
    `"${sym}"${ex} analyst price target consensus ${currentYear}`,
    `"${companyName}" debt cash balance sheet ${currentYear}`,
    `"${companyName}" news ${currentMonth} ${currentYear}`,
  ];

  const results = await mapLimit(queries, SEARCH_CONCURRENCY, async (query) => {
    const res = await search(query, { maxResults: 5 });
    return { query, ...res };
  });
  return results;
}

/**
 * Fase 2: Notizie che cambiano la narrativa (ultimi 90-180 giorni)
 */
export async function searchNews(ticker, companyName) {
  const now = new Date();
  const year = now.getFullYear();
  const currentMonth = now.toLocaleString('default', { month: 'long' }).toLowerCase();
  const months = ['january','february','march','april','may','june','july','august','september','october','november','december'];
  const monthNum = months.indexOf(currentMonth) + 1;
  const prevMonth = monthNum > 1 ? months[monthNum - 2] : months[11];
  const sym = searchSymbol(ticker);
  const ex = exchangeHint(ticker);

  const queries = [
    `"${companyName}" "${sym}" earnings results ${year} guidance`,
    `"${companyName}" latest quarterly results ${prevMonth} ${year}`,
    `"${companyName}" CEO executive change ${year}`,
    `"${companyName}" product launch event ${year}`,
    `"${companyName}" regulatory lawsuit settlement ${year}`,
    `"${companyName}" partnership contract ${prevMonth} ${year}`,
    `"${companyName}" analyst rating outlook ${year} analyst`,
    `"${sym}"${ex} stock investor news ${currentMonth} ${year}`,
  ];

  const results = await mapLimit(queries, SEARCH_CONCURRENCY, async (query) => {
    const res = await search(query, { maxResults: 5 });
    return { query, ...res };
  });
  return results;
}

/**
 * Filtra risultati web con recency (elimina fonti vecchie non datate)
 */
export function filterRecentResults(results, maxDays = 180) {
  if (!results) return results;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - maxDays);
  const cutoffStr = cutoff.toISOString().substring(0, 10);

  return results.map(group => {
    if (!group.results || group.results.length === 0) return group;
    const recent = group.results.filter(r => {
      if (r.publishedDate) return r.publishedDate >= cutoffStr;
      return true; // se non ha data, tiene
    });
    return { ...group, results: recent.slice(0, 5) };
  });
}

/**
 * Target price analisti
 */
export async function searchAnalystTargets(ticker) {
  const query = `"${searchSymbol(ticker)}"${exchangeHint(ticker)} analyst price target consensus 2024`;
  try {
    return await search(query, { maxResults: 10 });
  } catch (e) {
    return { query, error: e.message };
  }
}

/**
 * Ricerca generica per risolvere nome azienda da ticker
 */
export async function resolveCompanyName(ticker) {
  const query = `"${searchSymbol(ticker)}"${exchangeHint(ticker)} company name stock`;
  try {
    const res = await search(query, { maxResults: 5 });
    // Prova answer, titolo e content del primo risultato (tutti sanificati)
    const candidates = [res.answer, res.results?.[0]?.title, res.results?.[0]?.content];
    for (const c of candidates) {
      const name = cleanCompanyName(c);
      if (name) return name;
    }
    return ticker;
  } catch {
    return ticker;
  }
}

