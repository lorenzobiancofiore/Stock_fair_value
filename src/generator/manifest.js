import fs from 'fs/promises';
import path from 'path';

let vercelBlob = null;
try {
  vercelBlob = await import('@vercel/blob');
} catch (e) {
  // @vercel/blob non disponibile (ambiente locale)
}

const MANIFEST_BLOB = 'reports-manifest.json';
const MAX_VERSIONS_PER_TICKER = 10;

function useBlob() {
  return Boolean(vercelBlob?.put && vercelBlob?.list && process.env.BLOB_READ_WRITE_TOKEN);
}

function manifestLocalPath() {
  return path.resolve(process.env.OUTPUT_DIR || '.', 'generated-reports.json');
}

/**
 * Genera un ID versione basato sulla data (YYYYMMDD) con suffisso sequenziale se necessario
 * Es: v20260112, v20260112-2, v20260112-3
 */
export function generateVersionId(existingVersions) {
  const today = new Date();
  const dateStr = today.toISOString().split('T')[0].replace(/-/g, ''); // YYYYMMDD
  const baseId = `v${dateStr}`;
  
  // Controlla se esiste già una versione con questa data
  const existingToday = existingVersions.filter(v => v.versionId.startsWith(baseId));
  if (existingToday.length === 0) {
    return baseId;
  }
  
  // Trova il numero sequenziale più alto
  let maxSeq = 1;
  for (const v of existingToday) {
    const match = v.versionId.match(new RegExp(`^${baseId}-(\\d+)$`));
    if (match) {
      maxSeq = Math.max(maxSeq, parseInt(match[1], 10) + 1);
    } else if (v.versionId === baseId) {
      maxSeq = Math.max(maxSeq, 2);
    }
  }
  return `${baseId}-${maxSeq}`;
}

/**
 * Formatta la versione per display (es. "12 gen 2026")
 */
function formatVersionDisplay(versionId) {
  // Estrae la data da v20260112 o v20260112-2
  const match = versionId.match(/^v(\d{4})(\d{2})(\d{2})/);
  if (!match) return versionId;
  
  const [, year, month, day] = match;
  const date = new Date(Date.UTC(parseInt(year), parseInt(month) - 1, parseInt(day)));
  return date.toLocaleDateString('it-IT', { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Legge il manifest dei report generati (da Blob o da disco locale)
 * Restituisce un oggetto con i ticker come chiavi e array di versioni come valori
 */
// Cache in memoria (10 min): ogni lettura fa una list() sul Blob
// (Advanced Operation); aperture ravvicinate della home non devono
// ripeterla. force=true dopo una nuova analisi.
let manifestCache = { at: 0, value: null };
export async function getGeneratedManifest(force = false) {
  if (!force && manifestCache.value &&
      Date.now() - manifestCache.at < 10 * 60000) {
    return manifestCache.value;
  }
  const value = await readGeneratedManifest();
  manifestCache = { at: Date.now(), value };
  return value;
}

async function readGeneratedManifest() {
  // Legge il manifest raw (array = vecchio formato, oggetto = nuovo formato)
  let rawManifest = null;
  
  if (useBlob()) {
    try {
      const { blobs: manifestBlobs } = await vercelBlob.list({ prefix: MANIFEST_BLOB });
      const found = manifestBlobs.find(b => b.pathname === MANIFEST_BLOB);
      if (found) {
        // cache-buster + no-store: evita di leggere una versione stale dal CDN
        const sep = found.url.includes('?') ? '&' : '?';
        const res = await fetch(`${found.url}${sep}ts=${Date.now()}`, { cache: 'no-store' });
        if (res.ok) {
          rawManifest = await res.json();
        } else {
          console.warn('manifest fetch non ok:', res.status);
        }
      }
    } catch (e) {
      console.warn('manifest read error:', e.message);
    }
  } else {
    try {
      const raw = await fs.readFile(manifestLocalPath(), 'utf-8');
      rawManifest = JSON.parse(raw);
    } catch {
      rawManifest = null;
    }
  }
  
  // Converte tutto in un oggetto { TICKER: { versions: [], latestVersion } }
  const byTicker = {};
  
  // Controlla se rawManifest è già nel nuovo formato (oggetto con versioni)
  const isNewFormat = rawManifest
    && !Array.isArray(rawManifest)
    && typeof rawManifest === 'object';
  
  try {
    if (isNewFormat) {
      // Nuovo formato: { TICKER: { versions, latestVersion } }
      for (const [key, data] of Object.entries(rawManifest)) {
        const ticker = key.toUpperCase();
        if (!data || typeof data !== 'object') continue;
        if (Array.isArray(data.versions)) {
          byTicker[ticker] = {
            versions: data.versions.slice(),
            latestVersion: data.latestVersion || data.versions[0]?.versionId || null
          };
        } else if (data.simplePath || data.proPath) {
          // Singolo entry senza 'versions' (fallback)
          const versionId = data.versionId || ('legacy-' + ticker);
          byTicker[ticker] = { versions: [ toVersionEntry(data, versionId) ], latestVersion: versionId };
        }
      }
    } else if (Array.isArray(rawManifest)) {
      // Vecchio formato: array piatto di entry con .ticker
      for (const entry of rawManifest) {
        const ticker = (entry.ticker || '').toUpperCase();
        if (!ticker) continue;
        if (!byTicker[ticker]) {
          byTicker[ticker] = { versions: [], latestVersion: null };
        }
        if (entry.versions && Array.isArray(entry.versions)) {
          // Formato misto: entry con versioni dentro un array
          for (const v of entry.versions) byTicker[ticker].versions.push(v);
        } else {
          // Vecchio formato senza versionId: usa un id distinto per non collidere con quelli nuovi
          const versionId = entry.versionId || ('legacy-' + ticker);
          byTicker[ticker].versions.push(toVersionEntry(entry, versionId));
        }
      }
    }
  } catch (e) {
    console.warn('manifest parse error:', e.message);
  }
  
  // Ordina versioni per data (più recenti prima), limita e marca la latest
  for (const ticker of Object.keys(byTicker)) {
    const versions = byTicker[ticker].versions.filter(v => v && typeof v === 'object');
    versions.sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
    
    // Limita a MAX_VERSIONS_PER_TICKER
    byTicker[ticker].versions = versions.slice(0, MAX_VERSIONS_PER_TICKER);
    
    // Marca la più recente come latest
    if (byTicker[ticker].versions.length > 0) {
      byTicker[ticker].versions[0].isLatest = true;
      byTicker[ticker].latestVersion = byTicker[ticker].versions[0].versionId;
    }
  }
  
  return byTicker;
}

/**
 * Normalizza una singola entry in un oggetto versione
 */
function toVersionEntry(entry, versionId) {
  return {
    versionId,
    timestamp: entry.timestamp || new Date().toISOString(),
    simplePath: entry.simplePath,
    proPath: entry.proPath,
    simpleBlobUrl: entry.simpleBlobUrl,
    proBlobUrl: entry.proBlobUrl,
    folder: entry.folder,
    analysisDate: entry.analysisDate,
    quarter: entry.quarter,
    name: entry.name,
    displayName: entry.displayName || formatVersionDisplay(versionId),
    isLatest: true
  };
}

/**
 * Aggiunge una nuova versione al manifest per un ticker
 */
export async function addVersionToManifest(ticker, versionData) {
  const manifest = await getGeneratedManifest();
  const tickerUpper = ticker.toUpperCase();
  
  if (!manifest[tickerUpper]) {
    manifest[tickerUpper] = { versions: [], latestVersion: null };
  }
  
  // Usa il versionId esplicito (passato dal chiamante) per garantire coerenza col path salvato,
  // altrimenti ne genera uno nuovo
  const versionId = versionData.versionId || generateVersionId(manifest[tickerUpper].versions);
  const timestamp = new Date().toISOString();
  
  const newVersion = {
    versionId,
    timestamp,
    simplePath: versionData.simplePath,
    proPath: versionData.proPath,
    simpleBlobUrl: versionData.simpleBlobUrl,
    proBlobUrl: versionData.proBlobUrl,
    folder: versionData.folder,
    analysisDate: versionData.analysisDate || new Date().toLocaleDateString('it-IT', { year: 'numeric', month: 'long', day: 'numeric' }),
    quarter: versionData.quarter,
    name: versionData.name,
    displayName: formatVersionDisplay(versionId),
    isLatest: true
  };
  
  // Rimuovi flag isLatest dalle vecchie versioni
  for (const v of manifest[tickerUpper].versions) {
    v.isLatest = false;
  }
  
  // Aggiungi la nuova versione in testa
  manifest[tickerUpper].versions.unshift(newVersion);
  
  // Limita al numero massimo
  if (manifest[tickerUpper].versions.length > MAX_VERSIONS_PER_TICKER) {
    manifest[tickerUpper].versions = manifest[tickerUpper].versions.slice(0, MAX_VERSIONS_PER_TICKER);
  }
  
  // Aggiorna latestVersion
  manifest[tickerUpper].latestVersion = manifest[tickerUpper].versions[0].versionId;
  
  // Salva
  const json = JSON.stringify(manifest, null, 2);
  
  if (useBlob()) {
    await vercelBlob.put(MANIFEST_BLOB, json, {
      access: 'public',
      contentType: 'application/json',
      allowOverwrite: true,
    });
  } else {
    await fs.writeFile(manifestLocalPath(), json, 'utf-8');
  }
  
  return manifest[tickerUpper];
}

/**
 * Per compatibilità con codice esistente - restituisce array piatto delle sole versioni latest
 */
export async function getGeneratedManifestFlat() {
  const manifest = await getGeneratedManifest();
  const flat = [];
  for (const [ticker, data] of Object.entries(manifest)) {
    if (data.versions.length > 0) {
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
        displayName: latest.displayName
      });
    }
  }
  return flat;
}