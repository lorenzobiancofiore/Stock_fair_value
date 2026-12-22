import fs from 'fs/promises';
import path from 'path';

let vercelBlob = null;
try {
  vercelBlob = await import('@vercel/blob');
} catch (e) {
  // @vercel/blob non disponibile (ambiente locale)
}

function useBlob() {
  return Boolean(vercelBlob?.put && vercelBlob?.list && process.env.BLOB_READ_WRITE_TOKEN);
}

/**
 * Normalizza gli URL dei report: qualsiasi URL Blob diretto viene convertito
 * nell'endpoint proxy /api/report (che serve inline invece di scaricare).
 */
function normalizeUrls(report, versionId = null) {
  const ticker = (report.ticker || '').toUpperCase();
  const convert = (p, mode) => {
    if (!p) return p;
    const s = String(p);
    // URL Blob diretto → proxy inline
    if (s.includes('blob.vercel-storage.com')) {
      const versionParam = versionId ? `&version=${versionId}` : '';
      return `/api/report?ticker=${ticker}&mode=${mode}${versionParam}`;
    }
    return p;
  };
  return {
    ...report,
    simplePath: convert(report.simplePath, 'semplice'),
    proPath: convert(report.proPath, 'pro'),
  };
}

/**
 * Verifica se un report esiste realmente (su Blob o filesystem locale)
 */
async function checkReportExists(report) {
  const folder = report.folder;
  if (!folder) return false;

  // Controlla almeno un file (simple O pro)
  const simplePath = report.simplePath;
  const proPath = report.proPath;
  if (!simplePath && !proPath) return false;

  if (useBlob()) {
    // UNA sola list() per tutti i report statici, in cache 10 min:
    // prima era una list() per report (15 Advanced Operations a ogni
    // apertura della home: era la voce principale del consumo Blob).
    try {
      globalThis.__blobFoldersCache ||= { at: 0, folders: null };
      const c = globalThis.__blobFoldersCache;
      if (!c.folders || Date.now() - c.at > 10 * 60000) {
        const { blobs } = await vercelBlob.list({ limit: 1000 });
        c.folders = new Set(blobs.map(b => b.pathname.split('/')[0]));
        c.at = Date.now();
      }
      return c.folders.has(folder);
    } catch (e) {
      console.warn(`checkReportExists blob error for ${folder}:`, e.message);
      return false;
    }
  } else {
    // Locale: controlla filesystem
    try {
      const baseDir = path.resolve(process.env.OUTPUT_DIR || '.');
      if (simplePath) {
        const simpleFull = path.join(baseDir, simplePath.replace(/^\.\//, ''));
        await fs.access(simpleFull);
        return true;
      }
      if (proPath) {
        const proFull = path.join(baseDir, proPath.replace(/^\.\//, ''));
        await fs.access(proFull);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }
}

/**
 * Parsa una data in formato italiano (es. "1 ottobre 2026", "25 settembre 2026", "31 Dic 2025")
 * e restituisce una stringa ISO (YYYY-MM-DD) o null se non parsabile.
 */
function parseItalianDate(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const s = dateStr.trim().toLowerCase();
  if (s === 'n/d' || s === 'nd' || s === 'n.a.' || s === 'na' || s === '') return null;

  const mesi = {
    gennaio: 0, gen: 0,
    febbraio: 1, feb: 1,
    marzo: 2, mar: 2,
    aprile: 3, apr: 3,
    maggio: 4, mag: 4,
    giugno: 5, giu: 5,
    luglio: 6, lug: 6,
    agosto: 7, ago: 7,
    settembre: 8, sett: 8, set: 8,
    ottobre: 9, ott: 9,
    novembre: 10, nov: 10,
    dicembre: 11, dic: 11,
  };

  // Pattern: "1 ottobre 2026" o "25 settembre 2026" o "31 Dic 2025"
  const match = s.match(/^(\d{1,2})\s+([a-zà]+)\s+(\d{4})$/);
  if (!match) return null;

  const day = parseInt(match[1], 10);
  const meseKey = match[2];
  const year = parseInt(match[3], 10);

  const month = mesi[meseKey];
  if (month === undefined) return null;
  if (day < 1 || day > 31) return null;

  // Use UTC to avoid timezone issues
  const d = new Date(Date.UTC(year, month, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month || d.getUTCDate() !== day) return null;

  return d.toISOString().split('T')[0]; // YYYY-MM-DD
}

/**
 * Converte il nuovo formato manifest (con versioni) in entry compatibili per il merge
 * Restituisce un array di report con la versione latest come default
 */
function flattenManifestWithVersions(manifest) {
  const flat = [];
  const mapVersion = v => ({
    versionId: v.versionId,
    // Label visibile all'utente = data reale di analisi (fallback: data versione)
    label: v.analysisDate || v.displayName || v.versionId,
    displayName: v.analysisDate || v.displayName || v.versionId,
    analysisDate: v.analysisDate,
    quarter: v.quarter,
    folder: v.folder,
    simplePath: v.simplePath,
    proPath: v.proPath,
    isLatest: v.isLatest
  });
  for (const [ticker, data] of Object.entries(manifest)) {
    if (data.versions && data.versions.length > 0) {
      const latest = data.versions[0];
      flat.push({
        ticker,
        name: latest.name,
        folder: latest.folder,
        simplePath: latest.simplePath,
        proPath: latest.proPath,
        simpleBlobUrl: latest.simpleBlobUrl,
        proBlobUrl: latest.proBlobUrl,
        analysisDate: latest.analysisDate,
        quarter: latest.quarter,
        versionId: latest.versionId,
        displayName: latest.displayName,
        latestLabel: mapVersion(latest).label,
        isLatest: latest.isLatest,
        versions: data.versions.map(mapVersion)
      });
    }
  }
  return flat;
}

/**
 * Chiave di raggruppamento: ticker "base" senza suffisso exchange
 * (così "MC" e "MC.PA" finiscono nella stessa scheda)
 */
function baseTickerKey(t) {
  return String(t || '').toUpperCase().split('.')[0];
}

/**
 * Costruisce una entry-versione sintetica a partire da un report statico
 */
function buildStaticVersion(staticReport) {
  const date = staticReport.analysisDate && staticReport.analysisDate !== 'N/D'
    ? staticReport.analysisDate
    : null;
  return {
    versionId: 'legacy-' + baseTickerKey(staticReport.ticker),
    label: date || 'Precedente',
    displayName: date || 'Precedente',
    analysisDate: date,
    quarter: staticReport.quarter,
    simplePath: staticReport.simplePath,
    proPath: staticReport.proPath,
    isLatest: false,
    isStatic: true
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  // Cache browser 60s (private: c'e' il login); ?fresh=1 la salta.
  res.setHeader('Cache-Control', req.query?.fresh ? 'no-store' : 'private, max-age=60');

  try {
    // 1. Report statici (stocks.json nella cartella public/)
    let staticReports = [];
    try {
      const stocksPath = path.join(process.cwd(), 'public', 'stocks.json');
      const raw = await fs.readFile(stocksPath, 'utf-8');
      staticReports = JSON.parse(raw);
    } catch (e) {
      console.warn('stocks.json non trovato:', e.message);
    }

    // Valida esistenza file per report statici (rimuove entry rotte come AVGO cancellato)
    if (staticReports.length > 0) {
      const validStatic = [];
      for (const r of staticReports) {
        if (await checkReportExists(r)) {
          validStatic.push(r);
        } else {
          console.log(`[reports] Static report rimosso (file mancanti): ${r.ticker} (${r.folder})`);
        }
      }
      staticReports = validStatic;
    }

    // 2. Report generati dinamicamente (manifest su Vercel Blob con versioni)
    let generatedManifest = {};
    try {
      const { getGeneratedManifest } = await import('../src/generator/manifest.js');
      generatedManifest = await getGeneratedManifest(Boolean(req.query?.fresh));
    } catch (e) {
      console.warn('manifest non disponibile:', e.message);
    }
    
    // Converte manifest con versioni in entry piatti per compatibilità
    const generatedReports = flattenManifestWithVersions(generatedManifest);

    // 3. Merge raggruppando per ticker BASE (es. "MC" e "MC.PA" -> stessa scheda)
    const staticByBase = new Map();
    for (const r of staticReports) staticByBase.set(baseTickerKey(r.ticker), r);

    const byTicker = new Map(); // key = base ticker
    // Seed: report statici
    for (const [key, r] of staticByBase) byTicker.set(key, { ...r });
    // Report generati (hanno priorità) + sintesi dello statico come versione più vecchia
    for (const g of generatedReports) {
      const key = baseTickerKey(g.ticker);
      const existing = byTicker.get(key) || {};
      const staticR = staticByBase.get(key);
      const versions = (g.versions || []).slice();
      // Aggiunge lo statico come versione se esiste e non è già coperto (stessa cartella)
      if (staticR && (staticR.simplePath || staticR.proPath)) {
        const staticFolder = String(staticR.folder || '').toLowerCase();
        const covered = versions.some(v => String(v.folder || '').toLowerCase() === staticFolder);
        if (!covered) versions.push(buildStaticVersion(staticR));
      }
      byTicker.set(key, { ...existing, ...g, versions });
    }

    // 4. Normalizza URL (Blob → proxy inline) e aggiungi analysisDateISO + versions
    const merged = Array.from(byTicker.values())
      .map(r => {
        const normalized = normalizeUrls(r, r.versionId);
        const iso = parseItalianDate(r.analysisDate);
        return { 
          ...normalized, 
          analysisDateISO: iso,
          versions: r.versions || [],
          versionId: r.versionId,
          displayName: r.displayName
        };
      })
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'it'));

    res.json(merged);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
}
