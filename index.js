'use strict';
/**
 * Trench Bot — Solana memecoin scanner + auto-trader
 *
 * Flow per scan tick:
 *   1. Fetch trending tokens from GMGN (1h, sorted by smart_degen)
 *   2. Apply filter pipeline (liq, mcap, age, tx, bot ratio, smart wallets, ATH dip)
 *   3. Run safety checks (RugCheck honeypot + deployer blacklist)
 *   4. Buy via Jupiter if < MAX_POSITIONS open
 *   5. Position monitor runs in parallel every 15s (TP / SL / liq guard)
 */

require('dotenv').config();

const cfg       = require('./config');
const log       = require('./logger');
const gmgn      = require('./gmgn');
const filter    = require('./filter');
const safety    = require('./safety');
const jupiter   = require('./jupiter');
const positions = require('./positions');
const tg        = require('./telegram');

// Track which mints we've already processed this session (avoid double-buying)
const seen = new Set();

// ─── Main scan loop ──────────────────────────────────────────────────────────
async function scanOnce() {
  if (tg.paused()) {
    log.info('Scan paused via Telegram');
    return;
  }

  // Don't scan if already at max positions
  if (positions.openCount() >= cfg.MAX_POSITIONS) {
    log.info(`Max positions reached (${cfg.MAX_POSITIONS}) — skipping scan`);
    return;
  }

  log.info('── Scan tick ──────────────────────────────────');

  let tokens;
  try {
    tokens = await gmgn.getTrendingTokens(100);
    log.info(`Fetched ${tokens.length} trending tokens from GMGN`);
  } catch (err) {
    log.error(`GMGN fetch error: ${err.message}`);
    tg.notifyError(`GMGN fetch failed: ${err.message}`);
    return;
  }

  for (const token of tokens) {
    // Stop buying if max positions filled
    if (positions.openCount() >= cfg.MAX_POSITIONS) break;

    const mint   = token.address || token.mint;
    const symbol = token.symbol || mint?.slice(0, 8) || '?';

    if (!mint)          continue;
    if (seen.has(mint)) continue;   // already evaluated this run
    if (positions.hasPosition(mint)) continue;  // already holding

    seen.add(mint);

    // ── Filter pipeline ──────────────────────────────────────────────
    const passes = await filter.applyAllFilters(token);
    if (!passes) continue;

    // ── Safety check ─────────────────────────────────────────────────
    const safe = await safety.safetyCheck(mint);
    if (!safe.pass) {
      log.skip(`[${symbol}] UNSAFE — ${safe.reason}`);
      continue;
    }

    // ── Execute buy ───────────────────────────────────────────────────
    log.trade(`[${symbol}] → BUYING ${cfg.BUY_AMOUNT_SOL} SOL`);

    try {
      const price    = parseFloat(token.price || token.usd_price || 0);
      const result   = await jupiter.buy(mint, cfg.BUY_AMOUNT_SOL);

      const entryPrice = price || 0;
      const tpPrice    = entryPrice * cfg.TP_MULTIPLIER;             // 2x
      const slPrice    = entryPrice * (1 - cfg.SL_PERCENT);          // -50%

      const pos = {
        mint,
        symbol,
        entryPrice,
        tpPrice,
        slPrice,
        tokensOut : result.tokensOut,
        solEntry  : cfg.BUY_AMOUNT_SOL,
        openedAt  : Date.now(),
        txSig     : result.signature,
      };

      positions.addPosition(pos);
      tg.notifyBuy(pos);

      log.trade(`[${symbol}] Position opened | TP: $${tpPrice.toFixed(8)} | SL: $${slPrice.toFixed(8)}`);

    } catch (err) {
      log.error(`[${symbol}] Buy failed: ${err.message}`);
      tg.notifyError(`Buy failed for ${symbol}: ${err.message}`);
    }
  }
}

// ─── Bootstrap ───────────────────────────────────────────────────────────────
async function main() {
  log.info('='.repeat(50));
  log.info('  TRENCH BOT STARTING');
  log.info(`  Mode: ${cfg.DRY_RUN ? 'DRY RUN 🔵' : 'LIVE 🟢'}`);
  log.info(`  Buy: ${cfg.BUY_AMOUNT_SOL} SOL | TP: ${cfg.TP_MULTIPLIER}x | SL: ${cfg.SL_PERCENT * 100}%`);
  log.info('='.repeat(50));

  // Load deployer blacklist
  await safety.loadDeployerBlacklist();

  // Init Telegram
  tg.init();
  tg.notifyStartup();

  // Start position monitor
  positions.startMonitor((mint, reason, info) => {
    tg.notifyClose(mint, reason, info);
  });

  // First scan immediately
  await scanOnce();

  // Recurring scan every SCAN_INTERVAL_MS
  setInterval(async () => {
    try {
      await scanOnce();
    } catch (err) {
      log.error(`Uncaught scan error: ${err.message}`);
    }
  }, cfg.SCAN_INTERVAL_MS);

  log.info(`Scan loop started — every ${cfg.SCAN_INTERVAL_MS / 1000}s`);
}

main().catch(err => {
  log.error(`Fatal: ${err.message}`);
  process.exit(1);
});
