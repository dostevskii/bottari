// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// The first differing region of two texts — where the sides part, how
// many lines each has there, and a handful of those lines. Enough for a
// human at the conflict prompt, or a model behind the MCP tool, to tell a
// real fork from a stray edit. Never the whole file.

const MAX = 256 * 1024;

export function tinyDiff(aBuf, bBuf) {
  if (aBuf.length > MAX || bBuf.length > MAX || aBuf.includes(0) || bBuf.includes(0)) {
    return `Content too large or binary. Sizes: this machine ${aBuf.length}B <-> cloud ${bBuf.length}B`;
  }
  const a = aBuf.toString('utf8').split('\n');
  const b = bBuf.toString('utf8').split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }
  const clip = (lines, from, to, mark) =>
    lines.slice(from, to + 1).slice(0, 12).map((l) => mark + ' ' + l);
  return [
    `The two sides diverge after ${start} common line(s): ` +
      `this machine ${endA - start + 1} line(s), cloud ${endB - start + 1} line(s).`,
    '--- this machine ---',
    ...clip(a, start, endA, '<'),
    '--- cloud ---',
    ...clip(b, start, endB, '>'),
  ].join('\n');
}
