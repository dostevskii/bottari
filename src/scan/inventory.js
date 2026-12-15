// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// What is installed here? Binaries cannot sync across OSes, but the list
// of them can — enough for another machine to say "this one is missing".

import { execFileSync } from 'node:child_process';

const TOOLS = ['node', 'npm', 'git', 'claude', 'codex'];

export function captureInventory() {
  const tools = {};
  for (const tool of TOOLS) {
    try {
      tools[tool] = execFileSync(tool, ['--version'], {
        encoding: 'utf8',
        timeout: 15000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
        // npm/claude/codex are .cmd shims on Windows
        shell: process.platform === 'win32',
      }).trim().split('\n')[0];
    } catch {
      tools[tool] = null;
    }
  }
  return {
    os: process.platform,
    arch: process.arch,
    capturedAt: new Date().toISOString(),
    tools,
  };
}

// -> lines describing how `theirs` differs from `mine`
export function diffInventories(mine, theirs) {
  const lines = [];
  const names = new Set([...Object.keys(mine.tools), ...Object.keys(theirs.tools)]);
  for (const name of names) {
    const a = mine.tools[name];
    const b = theirs.tools[name];
    if (a === b) continue;
    if (a && !b) lines.push(`${name}: here ${a} <-> not installed there`);
    else if (!a && b) lines.push(`${name}: not installed here <-> there ${b}`);
    else lines.push(`${name}: here ${a} <-> there ${b}`);
  }
  return lines;
}

// A settings.json written by a newer Claude Code can hold a key that makes
// an older one skip the whole file, so a version gap between machines
// that share settings is worth a line. -> one line per machine that
// differs; machines without Claude Code have nothing to lose.
export function versionSkew(mine, others) {
  const here = mine.tools.claude;
  if (!here) return [];
  return others
    .filter((o) => o.tools.claude && o.tools.claude !== here)
    .map((o) => `${o.os}/${o.arch} runs Claude Code ${o.tools.claude}, this machine ${here}`);
}
