// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// A hand-rolled MCP server: newline-delimited JSON-RPC 2.0 over stdio.
// bottari needs three methods and a handful of tools — the official SDK
// and its dependency tree buy nothing here. If the protocol grows a
// mandatory capability this cannot express, switching to the SDK is the
// agreed follow-up.
//
// stdout belongs to the protocol; every human-facing message in the core
// already goes to stderr.

import readline from 'node:readline';
import { createRequire } from 'node:module';
import { TOOLS } from './tools.js';

const require = createRequire(import.meta.url);
const pkg = require('../../package.json');

// Two eras of the protocol. Legacy revisions open with an initialize
// handshake; from 2026-07-28 there is none — every request states its
// version and the client's capabilities in _meta, and server/discover
// says what this server speaks. A request without that _meta is legacy.
const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const PROTOCOL_VERSION = '2025-06-18'; // offered to a legacy client asking for something else
const META = 'io.modelcontextprotocol/';
const TOOLS_TTL_MS = 60 * 60 * 1000; // the tool list only changes with a new release

export function serve({ input = process.stdin, output = process.stdout } = {}) {
  const send = (obj) => output.write(JSON.stringify(obj) + '\n');
  const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
  const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

  const rl = readline.createInterface({ input, terminal: false });
  rl.on('line', async (line) => {
    line = line.trim();
    if (!line) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return; // not JSON-RPC; nothing sane to answer
    }
    const { id, method, params } = msg;

    const asked = params?._meta?.[META + 'protocolVersion'];
    const modern = asked !== undefined;
    if (modern && id !== undefined) {
      if (asked !== MODERN) {
        send({
          jsonrpc: '2.0', id,
          error: {
            code: -32022, message: 'Unsupported protocol version',
            data: { supported: [MODERN, ...LEGACY], requested: asked },
          },
        });
        return;
      }
      if (typeof params._meta[META + 'clientCapabilities'] !== 'object') {
        fail(id, -32602, `Missing _meta["${META}clientCapabilities"]`);
        return;
      }
    }
    // modern results say they are complete and who answered; legacy ones
    // stay exactly as legacy clients have always seen them
    const done = (result) => reply(id, modern
      ? { resultType: 'complete', ...result, _meta: { [META + 'serverInfo']: { name: 'bottari', version: pkg.version } } }
      : result);

    if (method === 'server/discover') {
      done({
        supportedVersions: [MODERN, ...LEGACY],
        capabilities: { tools: {} },
        ttlMs: TOOLS_TTL_MS,
        cacheScope: 'public',
      });
      return;
    }

    if (method === 'initialize') {
      reply(id, {
        protocolVersion: LEGACY.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'bottari', version: pkg.version },
      });
      return;
    }
    if (method === 'notifications/initialized' || id === undefined) {
      return; // notifications get no response
    }
    if (method === 'ping') {
      reply(id, {});
      return;
    }
    if (method === 'tools/list') {
      done({
        tools: TOOLS.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
        ...(modern ? { ttlMs: TOOLS_TTL_MS, cacheScope: 'public' } : {}),
      });
      return;
    }
    if (method === 'tools/call') {
      const tool = TOOLS.find((t) => t.name === params?.name);
      if (!tool) {
        fail(id, -32602, `Unknown tool: ${params?.name}`);
        return;
      }
      try {
        const result = await tool.handler(params?.arguments ?? {});
        done({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] });
      } catch (e) {
        done({ content: [{ type: 'text', text: 'error: ' + e.message }], isError: true });
      }
      return;
    }
    fail(id, -32601, `Unsupported method: ${method}`);
  });

  return new Promise((resolve) => rl.on('close', resolve));
}
