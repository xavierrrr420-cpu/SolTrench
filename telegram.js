'use strict';
/**
 * Telegram integration.
 * Notifications: buy, sell, errors, scan results.
 * Commands: /status  /sell <mint>  /pause  /resume  /positions
 */

const cfg       = require('./config');
const log       = require('./logger');
const positions = require('./positions');
const fs        = require('fs');
const envPath   = require('path').join(__dirname, '.env');

let bot       = null;
let chatId    = cfg.TELEGRAM_CHAT_ID || '';
let isPaused  = false;

// ─── Init ─────────────────────────────────────────────────────────────────────
function init() {
  if (!cfg.TELEGRAM_BOT_TOKEN) {
    log.warn('TELEGRAM_BOT_TOKEN not set — Telegram disabled');
    return;
  }

  const TelegramBot = require('node-telegram-bot-api');
  bot = new TelegramBot(cfg.TELEGRAM_BOT_TOKEN, { polling: true });

  // Auto-capture chat ID on first message
  bot.on('message', (msg) => {
    if (!chatId) {
      chatId = String(msg.chat.id);
      persistChatId(chatId);
      log.info(`Telegram chat ID captured: ${chatId}`);
    }
  });

  // ── Commands ───────────────────────────────────────────────────────────────
  bot.onText(/\/status/, (msg) => {
    const open = [...positions.openPositions.values()].filter(p => !p.closed);
    const mode  = cfg.DRY_RUN ? '🔵 DRY RUN' : '🟢 LIVE';
    const pause = isPaused     ? '⏸ PAUSED'   : '▶️ RUNNING';
    const lines = open.map(p =>
      `  • ${p.symbol} | entry $${p.entryPrice?.toFixed(8)} | TP $${p.tpPrice?.toFixed(8)} | SL $${p.slPrice?.toFixed(8)}`
    );
    reply(msg.chat.id, [
      `*Trench Bot Status*`,
      `Mode: ${mode}`,
      `State: ${pause}`,
      `Open positions: ${open.length} / ${cfg.MAX_POSITIONS}`,
      ...lines,
    ].join('\n'));
  });

  bot.onText(/\/positions/, (msg) => {
    const open = [...positions.openPositions.values()].filter(p => !p.closed);
    if (!open.length) return reply(msg.chat.id, 'No open positions.');
    const lines = open.map(p =>
      `• *${p.symbol}*\n  Mint: \`${p.mint}\`\n  Entry: $${p.entryPrice?.toFixed(8)}\n  TP: $${p.tpPrice?.toFixed(8)}  SL: $${p.slPrice?.toFixed(8)}`
    );
    reply(msg.chat.id, lines.join('\n\n'));
  });

  bot.onText(/\/sell (.+)/, async (msg, match) => {
    const mint = match[1].trim();
    reply(msg.chat.id, `🔄 Forcing sell for \`${mint}\`...`);
    const res = await positions.forceClose(mint, '📲 Manual override via Telegram');
    reply(msg.chat.id, res.ok ? `✅ Sold \`${mint}\`` : `❌ ${res.msg}`);
  });

  bot.onText(/\/pause/, (msg) => {
    isPaused = true;
    reply(msg.chat.id, '⏸ Bot scan paused. Use /resume to restart.');
  });

  bot.onText(/\/resume/, (msg) => {
    isPaused = false;
    reply(msg.chat.id, '▶️ Bot scan resumed.');
  });

  bot.onText(/\/help/, (msg) => {
    reply(msg.chat.id, [
      '*Trench Bot Commands*',
      '/status — bot status + open positions',
      '/positions — detailed position list',
      '/sell <mint> — force sell a position',
      '/pause — pause scan loop',
      '/resume — resume scan loop',
    ].join('\n'));
  });

  log.info('Telegram bot started');
}

function paused() { return isPaused; }

// ─── Send helpers ─────────────────────────────────────────────────────────────
function send(text) {
  if (!bot || !chatId) return;
  bot.sendMessage(chatId, text, { parse_mode: 'Markdown' })
     .catch(err => log.warn(`Telegram send error: ${err.message}`));
}

function reply(id, text) {
  if (!bot) return;
  bot.sendMessage(id, text, { parse_mode: 'Markdown' })
     .catch(err => log.warn(`Telegram reply error: ${err.message}`));
}

// ─── Notification templates ───────────────────────────────────────────────────
function notifyBuy(pos) {
  const mode = cfg.DRY_RUN ? ' [DRY RUN]' : '';
  send([
    `🟢 *BUY${mode}*`,
    `Token: *${pos.symbol}*`,
    `Mint: \`${pos.mint}\``,
    `Entry: $${pos.entryPrice?.toFixed(8)}`,
    `SOL: ${pos.solEntry} SOL`,
    `TP: $${pos.tpPrice?.toFixed(8)} (+${(cfg.TP_MULTIPLIER * 100 - 100).toFixed(0)}%)`,
    `SL: $${pos.slPrice?.toFixed(8)} (-${(cfg.SL_PERCENT * 100).toFixed(0)}%)`,
  ].join('\n'));
}

function notifyClose(mint, reason, info) {
  const pnlStr = info.pnlSol >= 0
    ? `+${info.pnlSol.toFixed(4)} SOL 🎉`
    : `${info.pnlSol.toFixed(4)} SOL 😬`;
  send([
    `🔴 *CLOSE*`,
    `Token: *${info.symbol}*`,
    `Reason: ${reason}`,
    `PnL: ${pnlStr} (${info.pnlPct?.toFixed(1)}%)`,
  ].join('\n'));
}

function notifySkip(symbol, reason) {
  // Only log skips for interesting tokens (not spam every filtered token)
}

function notifyError(msg) {
  send(`⚠️ *Error*: ${msg}`);
}

function notifyStartup() {
  const mode = cfg.DRY_RUN ? '🔵 DRY RUN' : '🟢 LIVE';
  send([
    `🤖 *Trench Bot Started* ${mode}`,
    `Scan: every ${cfg.SCAN_INTERVAL_MS / 1000}s`,
    `Buy: ${cfg.BUY_AMOUNT_SOL} SOL | TP: ${cfg.TP_MULTIPLIER}x | SL: ${cfg.SL_PERCENT * 100}%`,
    `Filters: Liq $${cfg.LIQUIDITY_MIN}–$${cfg.LIQUIDITY_MAX} | MCap $${cfg.MCAP_MIN}–$${cfg.MCAP_MAX}`,
    `Max positions: ${cfg.MAX_POSITIONS}`,
  ].join('\n'));
}

// ─── Persist chat ID ─────────────────────────────────────────────────────────
function persistChatId(id) {
  try {
    let content = fs.readFileSync(envPath, 'utf8');
    if (content.includes('TELEGRAM_CHAT_ID=')) {
      content = content.replace(/TELEGRAM_CHAT_ID=.*/, `TELEGRAM_CHAT_ID=${id}`);
    } else {
      content += `\nTELEGRAM_CHAT_ID=${id}`;
    }
    fs.writeFileSync(envPath, content);
  } catch (_) {}
}

module.exports = { init, send, notifyBuy, notifyClose, notifyError, notifyStartup, paused };
