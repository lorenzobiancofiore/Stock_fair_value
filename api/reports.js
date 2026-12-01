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
    // Su Vercel Blob: lista i blob con prefisso della cartella
    try {
      const { blobs } = await vercelBlob.list({ prefix: folder + '/' });
      return blobs.length > 0;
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
        isLatest: latest.isLatest,
        versions: data.versions.map(v => ({
          versionId: v.versionId,
          displayName: v.displayName,
          analysisDate: v.analysisDate,
          quarter: v.quarter,
          simplePath: v.simplePath,
          proPath: v.proPath,
          isLatest: v.isLatest
        }))
      });
    }
  }
  return flat;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');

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
      generatedManifest = await getGeneratedManifest();
    } catch (e) {
      console.warn('manifest non disponibile:', e.message);
    }
    
    // Converte manifest con versioni in entry piatti per compatibilità
    const generatedReports = flattenManifestWithVersions(generatedManifest);

    // 3. Merge (i generati hanno priorità sul medesimo ticker)
    const byTicker = new Map();
    for (const r of staticReports) byTicker.set((r.ticker || '').toUpperCase(), r);
    for (const r of generatedReports) {
      const key = (r.ticker || '').toUpperCase();
      byTicker.set(key, { ...byTicker.get(key), ...r });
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
