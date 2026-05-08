'use strict';
/**
 * Filter pipeline — each step returns { pass, reason }
 * All filters must pass before a token is considered for entry.
 */

const cfg  = require('./config');
const gmgn = require('./gmgn');
const log  = require('./logger');

// ─── Helper: extract numeric field with fallbacks ────────────────────────────
function num(token, ...keys) {
  for (const k of keys) {
    const v = token[k];
    if (v !== undefined && v !== null) return parseFloat(v);
  }
  return 0;
}

// ─── 1. Liquidity ────────────────────────────────────────────────────────────
function filterLiquidity(token) {
  const liq = num(token, 'liquidity', 'pool_info.liquidity', 'total_liquidity');
  if (liq < cfg.LIQUIDITY_MIN) return { pass: false, reason: `Liq too low: $${liq.toFixed(0)}` };
  if (liq > cfg.LIQUIDITY_MAX) return { pass: false, reason: `Liq too high: $${liq.toFixed(0)}` };
  return { pass: true };
}

// ─── 2. Market cap ───────────────────────────────────────────────────────────
function filterMcap(token) {
  const mc = num(token, 'market_cap', 'usd_market_cap');
  if (mc < cfg.MCAP_MIN) return { pass: false, reason: `MCap too low: $${mc.toFixed(0)}` };
  if (mc > cfg.MCAP_MAX) return { pass: false, reason: `MCap too high: $${mc.toFixed(0)}` };
  return { pass: true };
}

// ─── 3. Pair age (0–48h) ─────────────────────────────────────────────────────
function filterAge(token) {
  const ts  = num(token, 'open_timestamp', 'created_timestamp', 'launch_timestamp', 'open_time');
  if (!ts)  return { pass: true };  // can't check, let it through
  const ageH = (Date.now() / 1000 - ts) / 3600;
  if (ageH < 0)               return { pass: false, reason: 'Invalid timestamp' };
  if (ageH > cfg.PAIR_AGE_MAX_HOURS)
    return { pass: false, reason: `Too old: ${ageH.toFixed(1)}h` };
  return { pass: true };
}

// ─── 4. TX count 1h ≥ 50 ────────────────────────────────────────────────────
function filterTxCount(token) {
  const tx = num(token, 'swaps_1h', 'tx1h', 'transactions_1h', 'volume_1h_txs', 'swaps');
  if (tx < cfg.TX_COUNT_MIN_1H)
    return { pass: false, reason: `TX 1h too low: ${tx}` };
  return { pass: true };
}

// ─── 5. Bot/sniper ratio < 40% ───────────────────────────────────────────────
function filterBotRatio(token) {
  // GMGN field: rat_trader_amount_rate (0–1) or sniper_ratio
  const ratio = num(token, 'rat_trader_amount_rate', 'sniper_ratio', 'bot_ratio', 'sniper_count_pct');
  if (ratio > cfg.BOT_RATIO_MAX)
    return { pass: false, reason: `Bot ratio too high: ${(ratio * 100).toFixed(1)}%` };
  return { pass: true };
}

// ─── 6. Smart wallet count ≥ 2 ───────────────────────────────────────────────
function filterSmartWallets(token) {
  const count = num(token, 'smart_degen_count', 'smart_money_count', 'kol_count', 'renowned_wallet_count');
  if (count < cfg.SMART_WALLET_MIN)
    return { pass: false, reason: `Smart wallets: ${count} < ${cfg.SMART_WALLET_MIN}` };
  return { pass: true };
}

// ─── 7. Dip from ATH — async (needs candle data) ─────────────────────────────
async function filterAthDip(token) {
  const mint    = token.address || token.mint;
  const current = num(token, 'price', 'usd_price');

  try {
    const ath = await gmgn.getAthSinceLaunch(mint);
    if (!ath || ath === 0) return { pass: true };  // no candle data — let through
    if (current === 0)     return { pass: true };  // can't check

    const dipPct = (ath - current) / ath;   // 0.20 = 20% below ATH
    if (dipPct < cfg.ATH_DIP_PCT)
      return { pass: false, reason: `Not dipped enough: ${(dipPct * 100).toFixed(1)}% (need ${cfg.ATH_DIP_PCT * 100}%)` };

    return { pass: true };
  } catch (err) {
    log.warn(`filterAthDip(${mint}): ${err.message}`);
    return { pass: true };  // fail open — don't block on API errors
  }
}

// ─── Master filter pipeline ───────────────────────────────────────────────────
async function applyAllFilters(token) {
  const mint   = token.address || token.mint || '?';
  const symbol = token.symbol || mint.slice(0, 8);

  const syncChecks = [
    filterLiquidity(token),
    filterMcap(token),
    filterAge(token),
    filterTxCount(token),
    filterBotRatio(token),
    filterSmartWallets(token),
  ];

  for (const result of syncChecks) {
    if (!result.pass) {
      log.skip(`[${symbol}] FILTER — ${result.reason}`);
      return false;
    }
  }

  // Async: ATH dip check (network call)
  const athResult = await filterAthDip(token);
  if (!athResult.pass) {
    log.skip(`[${symbol}] FILTER — ${athResult.reason}`);
    return false;
  }

  log.info(`[${symbol}] ✅ All filters passed`);
  return true;
}

module.exports = { applyAllFilters };
