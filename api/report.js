export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');

  const { ticker, mode, version } = req.query;
  if (!ticker || !mode || !['semplice', 'pro'].includes(mode)) {
    return res.status(400).send('Parametri mancanti: ?ticker=XXX&mode=semplice|pro');
  }

  const tickerLower = String(ticker).toLowerCase().replace(/\./g, '-');
  // Se c'è una versione, usa il path versionato, altrimenti usa il path legacy
  const blobPath = version 
    ? `${tickerLower}/${version}/${tickerLower}-${mode}.html`
    : `${tickerLower}/${tickerLower}-${mode}.html`;

  try {
    // Cache in memoria path->URL: la list() e' una Advanced Operation,
    // riaprire lo stesso report non deve ripeterla.
    globalThis.__reportUrlCache ||= new Map();
    let url = globalThis.__reportUrlCache.get(blobPath);
    if (!url) {
      const { list } = await import('@vercel/blob');
      const { blobs } = await list({ prefix: blobPath });
      const found = blobs.find(b => b.pathname === blobPath);
      if (!found) return res.status(404).send('Report non trovato');
      url = found.url;
      globalThis.__reportUrlCache.set(blobPath, url);
    }

    const r = await fetch(url);
    if (!r.ok) return res.status(502).send('Errore nel recupero del report');
    const html = await r.text();

    // Serve INLINE (apre nel browser invece di scaricare)
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.send(html);
  } catch (error) {
    res.status(500).send('Errore: ' + error.message);
  }
}