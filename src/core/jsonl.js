// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// Automatic resolution for diverged .jsonl files. Session transcripts are
// append-only, so most "conflicts" are just one side being ahead; history
// files are line-independent, so both sides' new lines can coexist.

import zlib from 'node:zlib';

// One side ahead of the other? byte-exact prefix check.
export function resolveAppendOnly(a, b) {
  if (a.equals(b)) return { action: 'equal' };
  const [short, long, winner] = a.length <= b.length ? [a, b, 'b'] : [b, a, 'a'];
  if (short.equals(long.subarray(0, short.length))) {
    return { action: 'take', side: winner, merged: long };
  }
  return null;
}

// For line-independent files: keep the common prefix, then local's new
// lines, then remote's new lines that local does not already have. Only
// meaningful where line order across machines does not matter.
export function lineUnion(localBuf, remoteBuf) {
  const split = (buf) => {
    const t = buf.toString('utf8');
    const lines = t.split('\n');
    if (lines.at(-1) === '') lines.pop();
    return lines;
  };
  const a = split(localBuf);
  const b = split(remoteBuf);
  let common = 0;
  while (common < a.length && common < b.length && a[common] === b[common]) common++;
  const merged = a.slice(0, common);
  const seen = new Set(merged);
  for (const line of [...a.slice(common), ...b.slice(common)]) {
    if (!seen.has(line)) {
      seen.add(line);
      merged.push(line);
    }
  }
  return Buffer.from(merged.join('\n') + (merged.length ? '\n' : ''), 'utf8');
}

// ---- Codex rollouts: one session, two representations ----
//
// Codex compresses a rollout that has been cold for a week — X.jsonl
// becomes X.jsonl.zst and the plain file is removed — and decompresses it
// back before appending. Each form is a catalog entry of its own.

const CODEX_ROLLOUTS = ['sessions/codex/', 'sessions/codex-archived/'];

const twinOf = (p) => {
  if (!CODEX_ROLLOUTS.some((root) => p.startsWith(root))) return null;
  if (p.endsWith('.jsonl.zst')) return p.slice(0, -'.zst'.length);
  if (p.endsWith('.jsonl')) return p + '.zst';
  return null;
};

// The one place a local deletion is respected: the form Codex removed is
// not restored while this machine holds the other form and the cloud copy
// has not moved since base. A remote edit is new content and still comes
// down. Mutates and returns verdicts ({path: verdict}).
export function dropTwinRestores(verdicts, base, local, remote) {
  for (const p of Object.keys(verdicts)) {
    if (verdicts[p] !== 'download' || local[p] != null) continue;
    const twin = twinOf(p);
    if (twin && local[twin] != null && base[p] != null && base[p] === remote[p]) delete verdicts[p];
  }
  return verdicts;
}

// Two machines compress the same session into different bytes. Compare
// what is inside: identical or one ahead of the other is no conflict.
// -> {action: 'take', side: 'a' | 'b'} or null (ask the user).
export function resolveCompressed(a, b) {
  let plainA, plainB;
  try {
    plainA = zlib.zstdDecompressSync(a);
    plainB = zlib.zstdDecompressSync(b);
  } catch {
    return null; // not zstd after all, or a Node without zstd
  }
  const r = resolveAppendOnly(plainA, plainB);
  if (!r) return null;
  // same content either way: settle on the cloud's bytes so machines converge
  return { action: 'take', side: r.action === 'equal' ? 'b' : r.side };
}
