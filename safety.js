'use strict';
/**
 * Safety checks before any trade:
 *  1. RugCheck — honeypot / sell tax / freeze authority
 *  2. Deployer blacklist — compare deployer against known bad actors
 */

const fetch = require('node-fetch');
const cfg   = require('./config');
const log   = require('./logger');

// ─── Deployer blacklist (loaded once at startup) ─────────────────────────────
let blacklistedDeployers = new Set();

async function loadDeployerBlacklist() {
  try {
    const res  = await fetch(cfg.DEPLOYER_BLACKLIST_URL, { timeout: 10000 });
    const json = await res.json();

    // The JSON can be an array of strings or array of objects with address field
    let addresses = [];
    if (Array.isArray(json)) {
      addresses = json.map(entry =>
        typeof entry === 'string' ? entry : (entry.address || entry.deployer || '')
      );
    } else if (json.deployers) {
      addresses = json.deployers;
    }

    blacklistedDeployers = new Set(addresses.filter(Boolean).map(a => a.toLowerCase()));
    log.info(`Deployer blacklist loaded: ${blacklistedDeployers.size} addresses`);
  } catch (err) {
    log.error(`Failed to load deployer blacklist: ${err.message}`);
  }
}

function isDeployerBlacklisted(deployerAddress) {
  if (!deployerAddress) return false;
  return blacklistedDeployers.has(deployerAddress.toLowerCase());
}

// ─── RugCheck API ────────────────────────────────────────────────────────────
// https://api.rugcheck.xyz/v1/tokens/{mint}/report
async function rugCheck(mint) {
  try {
    const url = `${cfg.RUGCHECK_URL}/${mint}/report`;
    const res  = await fetch(url, { timeout: 15000 });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    const result = {
      pass        : false,
      reason      : '',
      score       : data.score || 0,
      deployer    : data.creator || data.deployer || '',
      canSell     : true,
      buyTax      : 0,
      sellTax     : 0,
      isMintable  : false,
      isFrozen    : false,
      isHoneypot  : false,
    };

    // Parse RugCheck response fields
    // RugCheck returns `risks` array and individual flags
    const risks = data.risks || [];

    for (const risk of risks) {
      const name  = (risk.name  || '').toLowerCase();
      const level = (risk.level || '').toLowerCase(); // danger | warn | info

      if (name.includes('honeypot'))                        result.isHoneypot = true;
      if (name.includes('freeze'))                          result.isFrozen   = true;
      if (name.includes('mint') && level === 'danger')      result.isMintable = true;
      if (name.includes('high sell tax') || name.includes('sell tax'))
        result.sellTax = risk.value || 99;
      if (name.includes('high buy tax') || name.includes('buy tax'))
        result.buyTax  = risk.value || 99;
    }

    // Some versions expose direct fields
    if (data.token) {
      if (data.token.freezeAuthority)  result.isFrozen   = true;
      if (data.token.mintAuthority)    result.isMintable = true;
    }

    // Deployer blacklist check
    if (isDeployerBlacklisted(result.deployer)) {
      result.reason = `Deployer ${result.deployer} is blacklisted`;
      return result;
    }

    // Fail conditions
    if (result.isHoneypot)           { result.reason = 'Honeypot detected';           return result; }
    if (result.isFrozen)             { result.reason = 'Freeze authority active';      return result; }
    if (result.isMintable)           { result.reason = 'Mint authority active (danger)'; return result; }
    if (result.sellTax > 5)          { result.reason = `Sell tax too high: ${result.sellTax}%`; return result; }
    if (result.buyTax  > 5)          { result.reason = `Buy tax too high: ${result.buyTax}%`;   return result; }

    // RugCheck score: 0 = good, higher = riskier. Fail if > 700
    if (result.score > 700)          { result.reason = `RugCheck score too high: ${result.score}`; return result; }

    result.pass   = true;
    result.reason = 'OK';
    return result;

  } catch (err) {
    log.warn(`rugCheck(${mint}) failed: ${err.message} — skipping token`);
    return { pass: false, reason: `RugCheck error: ${err.message}` };
  }
}

// ─── Combined safety check ───────────────────────────────────────────────────
async function safetyCheck(mint) {
  const rc = await rugCheck(mint);
  if (!rc.pass) {
    log.skip(`[${mint.slice(0,8)}] SAFETY FAIL — ${rc.reason}`);
    return { pass: false, reason: rc.reason };
  }
  return { pass: true, reason: 'OK', deployer: rc.deployer };
}

module.exports = { loadDeployerBlacklist, safetyCheck, rugCheck };
