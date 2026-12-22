// Login con password (HTTP Basic Auth) su tutto il sito: landing, API e
// report. Senza, chiunque abbia il link puo' aprire la home (operazioni
// Blob a ogni apertura) e innescare analisi LLM/search a pagamento.
// Password nella variabile d'ambiente APP_PASSWORD su Vercel; utente
// qualsiasi (es. "lorenzo"). Se APP_PASSWORD non e' impostata il sito
// resta aperto: impostarla e' il passo che attiva il login.
export const config = {
  matcher: "/((?!_next/static|favicon.ico).*)",
};

export default function middleware(req) {
  const password = process.env.APP_PASSWORD;
  if (!password) return;

  const auth = req.headers.get("authorization") || "";
  const [scheme, encoded] = auth.split(" ");
  if (scheme === "Basic" && encoded) {
    try {
      const decoded = atob(encoded);
      const sep = decoded.indexOf(":");
      const given = sep >= 0 ? decoded.slice(sep + 1) : "";
      if (given === password) return;
    } catch {
      // header malformato: cade nel 401 sotto
    }
  }

  return new Response("Accesso riservato", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Stock Fair Value", charset="UTF-8"',
    },
  });
}
