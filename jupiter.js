'use strict';
/**
 * Swap engine using Jupiter v6 + Helius RPC.
 * GMGN is used for data only; actual trades go through Jupiter.
 */

const fetch                  = require('node-fetch');
const { Connection, Keypair,
        VersionedTransaction,
        LAMPORTS_PER_SOL }   = require('@solana/web3.js');
const bs58                   = require('bs58');
const cfg                    = require('./config');
const log                    = require('./logger');

// ─── Wallet setup ─────────────────────────────────────────────────────────────
function getKeypair() {
  const raw = cfg.WALLET_PRIVATE_KEY;
  if (!raw) throw new Error('WALLET_PRIVATE_KEY not set in .env');
  return Keypair.fromSecretKey(bs58.decode(raw));
}

// ─── Helius connection ────────────────────────────────────────────────────────
function getConnection() {
  return new Connection(cfg.RPC_URL, 'confirmed');
}

// ─── SOL balance ─────────────────────────────────────────────────────────────
async function getSolBalance(pubkey) {
  const conn = getConnection();
  const lamps = await conn.getBalance(pubkey);
  return lamps / LAMPORTS_PER_SOL;
}

// ─── Token balance (via Helius enhanced API) ──────────────────────────────────
async function getTokenBalance(walletAddress, mintAddress) {
  try {
    const url = `https://api.helius.xyz/v0/addresses/${walletAddress}/balances?api-key=${cfg.HELIUS_API_KEY}`;
    const res  = await fetch(url, { timeout: 10000 });
    const data = await res.json();
    const tokens = data.tokens || [];
    const found  = tokens.find(t => t.mint === mintAddress);
    return found ? parseInt(found.amount || '0') : 0;
  } catch (err) {
    log.warn(`getTokenBalance error: ${err.message}`);
    return 0;
  }
}

// ─── Jupiter quote ────────────────────────────────────────────────────────────
async function getQuote(inputMint, outputMint, amountLamports) {
  const url = `${cfg.JUPITER_QUOTE_URL}?inputMint=${inputMint}&outputMint=${outputMint}` +
    `&amount=${amountLamports}&slippageBps=${cfg.SLIPPAGE_BPS}&onlyDirectRoutes=false`;
  const res  = await fetch(url, { timeout: 10000 });
  if (!res.ok) throw new Error(`Jupiter quote HTTP ${res.status}`);
  return res.json();
}

// ─── Jupiter swap transaction ─────────────────────────────────────────────────
async function getSwapTx(quoteResponse, userPublicKey) {
  const body = {
    quoteResponse,
    userPublicKey,
    wrapAndUnwrapSol   : true,
    dynamicComputeUnitLimit: true,
    prioritizationFeeLamports: 100000,  // 0.0001 SOL priority fee
  };
  const res = await fetch(cfg.JUPITER_SWAP_URL, {
    method  : 'POST',
    headers : { 'Content-Type': 'application/json' },
    body    : JSON.stringify(body),
    timeout : 15000,
  });
  if (!res.ok) throw new Error(`Jupiter swap HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

// ─── Execute a buy ────────────────────────────────────────────────────────────
async function buy(tokenMint, solAmount) {
  const keypair      = getKeypair();
  const amountLamps  = Math.floor(solAmount * LAMPORTS_PER_SOL);
  const pubkey       = keypair.publicKey.toBase58();

  if (cfg.DRY_RUN) {
    log.trade(`[DRY_RUN] BUY ${solAmount} SOL → ${tokenMint}`);
    return { signature: 'DRY_RUN_SIG', tokensOut: 0, entryPrice: 0 };
  }

  // Check balance
  const bal = await getSolBalance(keypair.publicKey);
  if (bal < solAmount + 0.005) {
    throw new Error(`Insufficient SOL balance: ${bal.toFixed(4)} SOL`);
  }

  const quote   = await getQuote(cfg.SOL_MINT, tokenMint, amountLamps);
  const swapData = await getSwapTx(quote, pubkey);

  const conn    = getConnection();
  const txBuf   = Buffer.from(swapData.swapTransaction, 'base64');
  const tx      = VersionedTransaction.deserialize(txBuf);

  tx.sign([keypair]);

  const sig = await conn.sendRawTransaction(tx.serialize(), {
    skipPreflight    : false,
    maxRetries       : 3,
    preflightCommitment: 'confirmed',
  });

  await conn.confirmTransaction(sig, 'confirmed');

  const tokensOut  = parseInt(quote.outAmount || '0');
  const entryPrice = amountLamps / (tokensOut || 1);  // lamports per token unit

  log.trade(`BUY ✅ ${solAmount} SOL → ${tokenMint} | tx: ${sig}`);
  return { signature: sig, tokensOut, entryPrice };
}

// ─── Execute a sell ───────────────────────────────────────────────────────────
async function sell(tokenMint, tokenAmount, label = '') {
  const keypair = getKeypair();
  const pubkey  = keypair.publicKey.toBase58();

  if (cfg.DRY_RUN) {
    log.trade(`[DRY_RUN] SELL ${tokenAmount} units of ${tokenMint} ${label}`);
    return { signature: 'DRY_RUN_SIG', solOut: 0 };
  }

  // If tokenAmount not supplied, fetch current balance
  let amount = tokenAmount;
  if (!amount || amount <= 0) {
    amount = await getTokenBalance(pubkey, tokenMint);
    if (!amount) throw new Error(`No token balance to sell for ${tokenMint}`);
  }

  const quote    = await getQuote(tokenMint, cfg.SOL_MINT, amount);
  const swapData = await getSwapTx(quote, pubkey);

  const conn  = getConnection();
  const txBuf = Buffer.from(swapData.swapTransaction, 'base64');
  const tx    = VersionedTransaction.deserialize(txBuf);

  tx.sign([keypair]);

  const sig = await conn.sendRawTransaction(tx.serialize(), {
    skipPreflight    : false,
    maxRetries       : 3,
    preflightCommitment: 'confirmed',
  });

  await conn.confirmTransaction(sig, 'confirmed');

  const solOut = parseInt(quote.outAmount || '0') / LAMPORTS_PER_SOL;
  log.trade(`SELL ✅ ${tokenMint} → ${solOut.toFixed(4)} SOL | ${label} | tx: ${sig}`);
  return { signature: sig, solOut };
}

module.exports = { buy, sell, getSolBalance, getTokenBalance };
