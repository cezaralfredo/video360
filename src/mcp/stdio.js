#!/usr/bin/env node
require('dotenv').config();
const readline = require('readline');
const { handleMcpJsonRpc } = require('./handler');

/**
 * Transporte STDIO para usar o Video360 Studio como servidor MCP local
 * (compatível com Antigravity, Claude Desktop, Cursor, etc.).
 */
const rl = readline.createInterface({ input: process.stdin, terminal: false });

rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const req = JSON.parse(trimmed);
    const resp = await handleMcpJsonRpc(req);
    if (req.id !== undefined && req.id !== null) {
      process.stdout.write(JSON.stringify(resp) + '\n');
    }
  } catch (err) {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32700, message: `Parse error: ${err.message}` }
    }) + '\n');
  }
});
