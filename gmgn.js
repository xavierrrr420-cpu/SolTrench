'use strict';
/**
 * GMGN API client — data layer only (no swap via GMGN).
 * Swap is handled by Jupiter (jupiter.js).
 *
 * Endpoints used:
 *   Trending  : GET /defi/quotation/v1/rank/sol/swaps/1h
 *   Token info: GET /defi/quotation/v1/tokens/sol/{mint}
 *   Candles   : GET /api/v1/token_candles/sol/{mint}
 */

const fetch  = require('node-fetch');
const cfg    = require('./config');
const log    = require('./logger');

const BASE    = cfg.GMGN_BASE;
const HEADERS = cfg.GMGN_HEADERS;

// Retry helper — GMGN can Cloudflare-throttle occasionally
async function gmgnGet(url, retries = 3) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(url, { headers: HEADERS, timeout: 10000 });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.code !== undefined && json.code !== 0) {
        throw new Error(`GMGN error code ${json.code}: ${json.msg || ''}`);
      }
      return json;
    } catch (err) {
      if (i === retries - 1) throw err;
      await sleep(1500 * (i + 1));
    }
  }
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ─── Trending tokens on Solana (last 1h) ────────────────────────────────────
// Returns array of raw token objects from GMGN
async function getTrendingTokens(limit = 100) {
  const url = `${BASE}/defi/quotation/v1/rank/sol/swaps/1h` +
    `?orderby=smart_degen&direction=desc&limit=${limit}` +
    `&filters[]=not_honeypot&filters[]=not_rug`;
  const json = await gmgnGet(url);
  // Response shape: { code: 0, data: { rank: [...] } }
  return (json.data && json.data.rank) ? json.data.rank : [];
}

// ─── Single token info ───────────────────────────────────────────────────────
// Returns full token object including security, pool, smart wallet count
async function getTokenInfo(mint) {
  const url = `${BASE}/defi/quotation/v1/tokens/sol/${mint}`;
  const json = await gmgnGet(url);
  return (json.data && json.data.token) ? json.data.token : json.data || null;
}

// ─── Candle data — used to find ATH since launch ─────────────────────────────
// resolution: 1m | 5m | 15m | 1h | 4h | 1d
// Returns array of OHLCV candles
async function getCandles(mint, resolution = '15m', limit = 200) {
  const now  = Math.floor(Date.now() / 1000);
  const from = now - (limit * resolutionToSeconds(resolution));
  const url  = `${BASE}/api/v1/token_candles/sol/${mint}` +
    `?resolution=${resolution}&from=${from}&to=${now}&limit=${limit}`;
  const json = await gmgnGet(url);
  // Shape varies; try common patterns
  if (Array.isArray(json))                  return json;
  if (json.data && Array.isArray(json.data)) return json.data;
  if (json.candles)                          return json.candles;
  return [];
}

function resolutionToSeconds(r) {
  const map = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };
  return map[r] || 900;
}

// ─── Derive ATH from candles ─────────────────────────────────────────────────
async function getAthSinceLaunch(mint) {
  try {
    const candles = await getCandles(mint, '15m', 200);
    if (!candles.length) return null;
    // Candle fields: [time, open, high, low, close, volume] or {h: ...}
    const highs = candles.map(c => {
      if (Array.isArray(c))        return parseFloat(c[2]) || 0;  // index 2 = high
      if (c.h !== undefined)       return parseFloat(c.h)  || 0;
      if (c.high !== undefined)    return parseFloat(c.high)|| 0;
      return 0;
    });
    return Math.max(...highs);
  } catch (err) {
    log.warn(`getAthSinceLaunch(${mint}): ${err.message}`);
    return null;
  }
}

// ─── Get current token price ─────────────────────────────────────────────────
async function getTokenPrice(mint) {
  const info = await getTokenInfo(mint);
  if (!info) return null;
  return parseFloat(info.price || info.usd_price || 0);
}

module.exports = {
  getTrendingTokens,
  getTokenInfo,
  getCandles,
  getAthSinceLaunch,
  getTokenPrice,
};
