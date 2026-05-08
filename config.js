'use strict';
require('dotenv').config();

module.exports = {
  // ── Wallet & RPC ──────────────────────────────────────────────────
  WALLET_PRIVATE_KEY : process.env.WALLET_PRIVATE_KEY || '',
  RPC_URL            : process.env.RPC_URL || 'https://api.mainnet-beta.solana.com',
  HELIUS_API_KEY     : process.env.HELIUS_API_KEY || '',

  // ── Telegram ─────────────────────────────────────────────────────
  TELEGRAM_BOT_TOKEN : process.env.TELEGRAM_BOT_TOKEN || '',
  TELEGRAM_CHAT_ID   : process.env.TELEGRAM_CHAT_ID   || '',

  // ── Bot mode ─────────────────────────────────────────────────────
  DRY_RUN : process.env.DRY_RUN !== 'false',   // default: dry run

  // ── Trade params ─────────────────────────────────────────────────
  BUY_AMOUNT_SOL  : parseFloat(process.env.BUY_AMOUNT_SOL  || '0.1'),
  TP_MULTIPLIER   : parseFloat(process.env.TP_MULTIPLIER   || '2.0'),  // 2x = 100% gain
  SL_PERCENT      : parseFloat(process.env.SL_PERCENT      || '0.50'), // 50% loss
  MAX_POSITIONS   : parseInt  (process.env.MAX_POSITIONS   || '3'),
  SMART_WALLET_MIN: parseInt  (process.env.SMART_WALLET_MIN|| '2'),

  // ── Filters ──────────────────────────────────────────────────────
  LIQUIDITY_MIN       : parseInt  (process.env.LIQUIDITY_MIN       || '10000'),
  LIQUIDITY_MAX       : parseInt  (process.env.LIQUIDITY_MAX       || '50000'),
  MCAP_MIN            : parseInt  (process.env.MCAP_MIN            || '100000'),
  MCAP_MAX            : parseInt  (process.env.MCAP_MAX            || '500000'),
  PAIR_AGE_MAX_HOURS  : parseInt  (process.env.PAIR_AGE_MAX_HOURS  || '48'),
  TX_COUNT_MIN_1H     : parseInt  (process.env.TX_COUNT_MIN_1H     || '50'),
  BOT_RATIO_MAX       : parseFloat(process.env.BOT_RATIO_MAX       || '0.40'),
  ATH_DIP_PCT         : parseFloat(process.env.ATH_DIP_PCT         || '0.20'), // dip >= 20% from ATH

  // ── Safety ───────────────────────────────────────────────────────
  DEPLOYER_BLACKLIST_URL: 'https://raw.githubusercontent.com/xavierrrr420-cpu/Polyrrust/main/deployer-blacklist_Version3.json',
  RUGCHECK_URL          : 'https://api.rugcheck.xyz/v1/tokens',

  // ── Scan / monitor ───────────────────────────────────────────────
  SCAN_INTERVAL_MS   : parseInt(process.env.SCAN_INTERVAL_MS || '30000'),
  MONITOR_INTERVAL_MS: 15000,   // check open positions every 15s
  LIQ_DROP_THRESHOLD : parseInt(process.env.LIQUIDITY_MIN || '10000'),

  // ── GMGN ─────────────────────────────────────────────────────────
  GMGN_BASE     : 'https://gmgn.ai',
  GMGN_HEADERS  : {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    'Accept'    : 'application/json',
    'Referer'   : 'https://gmgn.ai/',
  },

  // ── Jupiter ──────────────────────────────────────────────────────
  JUPITER_QUOTE_URL : 'https://quote-api.jup.ag/v6/quote',
  JUPITER_SWAP_URL  : 'https://quote-api.jup.ag/v6/swap',
  SOL_MINT          : 'So11111111111111111111111111111111111111112',
  SLIPPAGE_BPS      : 300,   // 3% slippage
};
