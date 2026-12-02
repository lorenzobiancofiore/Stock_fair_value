/**
 * Endpoint di diagnostica (read-only): mostra lo stato del blob e del manifest.
 * Rimuovibile in produzione. Accessibile su /api/debug
 */
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');

  const out = {
    build: 'versioning-fix-' + new Date().toISOString(),
    node: process.version,
    hasBlobToken: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
    openRouterKey: Boolean(process.env.OPENROUTER_API_KEY),
    tavilyKey: Boolean(process.env.TAVILY_API_KEY),
    outputDir: process.env.OUTPUT_DIR || '(default)',
  };

  let vercelBlob = null;
  try {
    vercelBlob = await import('@vercel/blob');
    out.blobModule = true;
  } catch (e) {
    out.blobModule = false;
    out.blobModuleError = e.message;
  }

  const useBlob = Boolean(vercelBlob?.put && vercelBlob?.list && process.env.BLOB_READ_WRITE_TOKEN);
  out.useBlob = useBlob;

  if (useBlob) {
    try {
      const { blobs } = await vercelBlob.list({});
      out.blobCount = blobs.length;
      out.blobPathnames = blobs.map(b => b.pathname).sort();

      const manifestBlob = blobs.find(b => b.pathname === 'reports-manifest.json');
      if (manifestBlob) {
        out.manifestFound = true;
        const r = await fetch(manifestBlob.url, { cache: 'no-store' });
        out.manifestFetchOk = r.ok;
        if (r.ok) out.manifestRaw = (await r.text()).slice(0, 5000);
      } else {
        out.manifestFound = false;
      }
    } catch (e) {
      out.blobError = e.message;
    }
  }

  try {
    const { getGeneratedManifest } = await import('../src/generator/manifest.js');
    const m = await getGeneratedManifest();
    out.parsedTickers = Object.fromEntries(
      Object.entries(m).map(([k, v]) => [k, (v.versions || []).map(x => `${x.versionId}|${x.analysisDate || ''}`)])
    );
  } catch (e) {
    out.parsedError = e.message;
  }

  res.json(out);
}
