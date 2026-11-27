import { config } from '../config.js';
import axios from 'axios';
import https from 'https';

const BASE_URL = config.fairValue.baseUrl;
const API_KEY = config.fairValue.apiKey;
const REJECT_UNAUTHORIZED = config.fairValue.rejectUnauthorized;

// Crea un'istanza axios con agente HTTPS personalizzato se necessario
function createAxiosInstance() {
  if (REJECT_UNAUTHORIZED) {
    return axios.create(); // default behavior
  }
  // Disabilita verifica certificato solo per questa istanza
  const agent = new https.Agent({ rejectUnauthorized: false });
  return axios.create({ httpsAgent: agent });
}

const axiosInstance = createAxiosInstance();

function buildUrl(endpoint, params) {
  const url = new URL(`${BASE_URL}${endpoint}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null) {
      url.searchParams.set(key, String(value));
    }
  });
  if (API_KEY) {
    url.searchParams.set('key', API_KEY);
  }
  return url.toString();
}

async function fetchJson(url) {
  const response = await axiosInstance.get(url, {
    headers: { 'Accept': 'application/json' },
    timeout: 30000,
  });
  return response.data;
}

async function fetchText(url) {
  const response = await axiosInstance.get(url, {
    headers: { 'Accept': 'text/html' },
    timeout: 30000,
  });
  return response.data;
}

/**
 * Chiama l'API Fair Value per ottenere i dati JSON completi
 */
export async function getFairValue(ticker, options = {}) {
  const url = buildUrl('/fairvalue', {
    ticker,
    format: 'json',
    growth: options.growth,
    save: options.save,
    target_margin: options.targetMargin,
  });
  
  return fetchJson(url);
}

/**
 * Ottiene lo snippet HTML per modalità Semplice
 */
export async function getFairValueHtmlSimple(ticker, accent = '#7c3aed') {
  const url = buildUrl('/fairvalue', {
    ticker,
    format: 'html-simple',
    accent: String(accent),  // non encode — l'API accetta #7c3aed
  });
  
  return fetchText(url);
}

/**
 * Ottiene lo snippet HTML per modalità Pro
 */
export async function getFairValueHtmlPro(ticker, accent = '#7c3aed') {
  const url = buildUrl('/fairvalue', {
    ticker,
    format: 'html-pro',
    accent: String(accent),  // non encode — l'API accetta #7c3aed
  });
  
  return fetchText(url);
}

/**
 * Estrae il colore accent dal ticker (fallback)
 */
export function getAccentColor(ticker) {
  const colors = {
    'AMAT': '#e8112d',
    'AVGO': '#ff6b00',
    'NFLX': '#e50914',
    'NVDA': '#76b900',
    'CRWD': '#e01e5a',
    'PLTR': '#00b4d8',
    'ORCL': '#f80000',
    'PANW': '#00b8a9',
    'BZU': '#003366',
    'MC': '#e8112d',
    'VST': '#0066cc',
    'WBD': '#007bff',
    // Euronext / borse europee
    'ENGI.PA': '#009fe3',
    'MC.PA': '#e8112d',
    'OR.PA': '#1a3c8b',
    'AIR.PA': '#00205b',
    'SAN.PA': '#6a2c8f',
    'SAP.DE': '#0faaff',
    'SIE.DE': '#009999',
    'ASML.AS': '#0a2a66',
    'ENEL.MI': '#00953b',
    'ENI.MI': '#f5a623',
  };
  
  return colors[ticker.toUpperCase()] || '#7c3aed';
}