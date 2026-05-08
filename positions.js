'use strict';
/**
 * Position manager.
 * Tracks open positions and fires TP / SL / liq-drop exits.
 */

const gmgn    = require('./gmgn');
const jupiter = require('./jupiter');
const cfg     = require('./config');
const log     = require('./logger');

// Map: mint → Position object
const openPositions = new Map();

/*
Position shape:
{
  mint         : string,
  symbol       : string,
  entryPrice   : number,   // price at buy (USD)
  tokensOut    : number,   // raw token units bought
  solEntry     : number,   // SOL spent
  tpPrice      : number,   // TP target price (USD)
  slPrice      : number,   // SL target price (USD)
  openedAt     : number,   // timestamp ms
  closed       : boolean,
}
*/

function addPosition(pos) {
  openPositions.set(pos.mint, { ...pos, closed: false });
  log.trade(`Position opened: ${pos.symbol} entry=$${pos.entryPrice?.toFixed(8)} TP=$${pos.tpPrice?.toFixed(8)} SL=$${pos.slPrice?.toFixed(8)}`);
}

function getPosition(mint) {
  return openPositions.get(mint) || null;
}

function hasPosition(mint) {
  return openPositions.has(mint) && !openPositions.get(mint).closed;
}

function openCount() {
  let n = 0;
  for (const p of openPositions.values()) if (!p.closed) n++;
  return n;
}

function markClosed(mint) {
  const p = openPositions.get(mint);
  if (p) p.closed = true;
}

// ─── Monitor loop (runs every MONITOR_INTERVAL_MS) ───────────────────────────
let monitorRunning = false;
let onClose        = null;   // callback(mint, reason, pos)

async function monitorTick() {
  for (const [mint, pos] of openPositions) {
    if (pos.closed) continue;

    try {
      const info = await gmgn.getTokenInfo(mint);
      if (!info) continue;

      const price = parseFloat(info.price || info.usd_price || 0);
      const liq   = parseFloat(info.liquidity || 0);

      // ── 1. Liquidity drop guard ────────────────────────────────────────
      if (liq > 0 && liq < cfg.LIQ_DROP_THRESHOLD) {
        await exitPosition(pos, `⚠️ Liq dropped to $${liq.toFixed(0)}`);
        continue;
      }

      if (!price) continue;

      // ── 2. Take profit ─────────────────────────────────────────────────
      if (price >= pos.tpPrice) {
        await exitPosition(pos, `✅ TP hit @ $${price.toFixed(8)}`);
        continue;
      }

      // ── 3. Stop loss ───────────────────────────────────────────────────
      if (price <= pos.slPrice) {
        await exitPosition(pos, `🛑 SL hit @ $${price.toFixed(8)}`);
        continue;
      }

    } catch (err) {
      log.warn(`Monitor error for ${pos.symbol}: ${err.message}`);
    }
  }
}

async function exitPosition(pos, reason) {
  if (pos.closed) return;
  pos.closed = true;

  log.trade(`Closing [${pos.symbol}]: ${reason}`);

  try {
    const result = await jupiter.sell(pos.mint, pos.tokensOut, reason);

    const pnlSol  = result.solOut - pos.solEntry;
    const pnlPct  = (pnlSol / pos.solEntry) * 100;

    log.trade(`[${pos.symbol}] CLOSED | SOL in: ${pos.solEntry} → out: ${result.solOut?.toFixed(4)} | PnL: ${pnlSol >= 0 ? '+' : ''}${pnlSol.toFixed(4)} SOL (${pnlPct.toFixed(1)}%)`);

    if (onClose) {
      onClose(pos.mint, reason, { ...pos, pnlSol, pnlPct, solOut: result.solOut });
    }
  } catch (err) {
    log.error(`Failed to exit [${pos.symbol}]: ${err.message}`);
    pos.closed = false;   // re-open so next tick retries
  }
}

function startMonitor(closeCallback) {
  if (monitorRunning) return;
  onClose        = closeCallback;
  monitorRunning = true;

  setInterval(async () => {
    await monitorTick();
  }, cfg.MONITOR_INTERVAL_MS);

  log.info(`Position monitor started (interval: ${cfg.MONITOR_INTERVAL_MS / 1000}s)`);
}

// Manual sell override (from Telegram)
async function forceClose(mint, reason = 'Manual override') {
  const pos = openPositions.get(mint);
  if (!pos || pos.closed) return { ok: false, msg: 'Position not found or already closed' };
  await exitPosition(pos, reason);
  return { ok: true };
}

module.exports = {
  addPosition,
  getPosition,
  hasPosition,
  openCount,
  markClosed,
  startMonitor,
  forceClose,
  openPositions,
};
