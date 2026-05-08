'use strict';
const fs   = require('fs');
const path = require('path');

const LOG_FILE = path.join(__dirname, 'bot.log');
const stream   = fs.createWriteStream(LOG_FILE, { flags: 'a' });

function ts() {
  return new Date().toISOString();
}

function write(level, msg) {
  const line = `[${ts()}] [${level}] ${msg}`;
  console.log(line);
  stream.write(line + '\n');
}

module.exports = {
  info  : (msg) => write('INFO ', msg),
  warn  : (msg) => write('WARN ', msg),
  error : (msg) => write('ERROR', msg),
  trade : (msg) => write('TRADE', msg),
  skip  : (msg) => write('SKIP ', msg),
};
