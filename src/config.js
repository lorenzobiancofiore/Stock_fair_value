import dotenv from 'dotenv';
dotenv.config();

export const config = {
  port: parseInt(process.env.PORT) || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',
  
  openRouter: {
    apiKey: process.env.OPENROUTER_API_KEY,
    model: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.1-70b-instruct',
    // Nuovi modelli per pipeline 2-fasi
    // Default veloci; override con env OPENROUTER_RESEARCH_MODEL / OPENROUTER_WRITER_MODEL.
    // (se il tuo account OpenRouter è ristretto a certi provider, imposta qui un modello permesso)
    researchModel: process.env.OPENROUTER_RESEARCH_MODEL || 'perplexity/sonar',
    writerModel: process.env.OPENROUTER_WRITER_MODEL || 'anthropic/claude-haiku-4.5',
    fallbackModels: (process.env.OPENROUTER_FALLBACK_MODELS
      ? process.env.OPENROUTER_FALLBACK_MODELS.split(',')
      : ['nvidia/nemotron-3-ultra-550b-a55b:free', 'google/gemini-2.5-flash-lite']
    ).map(s => s.trim()).filter(Boolean),
    baseUrl: process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1',
  },
  
  search: {
    // Brave Search API (provider principale per le ricerche web; fallback su LLM se assente)
    braveApiKey: process.env.BRAVE_API_KEY,
  },
  
  fairValue: {
    baseUrl: process.env.FAIR_VALUE_API_URL || 'https://fairvalue-api.vercel.app',
    apiKey: process.env.FAIR_VALUE_API_KEY || '',
    // Imposta FAIR_VALUE_TLS_REJECT_UNAUTHORIZED=false per disabilitare verifica certificato
    // Utile dietro proxy aziendali con SSL inspection o certificati self-signed
    rejectUnauthorized: process.env.FAIR_VALUE_TLS_REJECT_UNAUTHORIZED !== 'false',
  },
  
  outputDir: process.env.OUTPUT_DIR || '.',
};

// Validate required config
const required = [];
if (!config.openRouter.apiKey) required.push('OPENROUTER_API_KEY');
// BRAVE_API_KEY è opzionale: senza di essa la ricerca usa il fallback LLM

if (required.length > 0) {
  console.warn(`⚠️  Missing required env vars: ${required.join(', ')}`);
  console.warn('   Copy .env.example to .env and fill in your API keys');
}