// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// The first differing region of two texts, shared by the conflict prompt
// and the MCP diff tool: where the sides part, how many lines each side
// has there, and the lines themselves — never the whole file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tinyDiff } from '../src/core/diff.js';

test('names the first differing region and counts both sides', () => {
  const a = Buffer.from('one\ntwo\nthree\nfour\n');
  const b = Buffer.from('one\ntwo\nTHREE\nfour\n');
  const out = tinyDiff(a, b);
  assert.match(out, /after 2 common line\(s\)/);
  assert.match(out, /this machine 1 line\(s\)/);
  assert.match(out, /cloud 1 line\(s\)/);
  assert.match(out, /^< three$/m);
  assert.match(out, /^> THREE$/m);
  assert.doesNotMatch(out, /^[<>] four$/m, 'the common tail is not part of the change');
});

test('a pure insertion counts as zero lines on the other side', () => {
  const a = Buffer.from('one\ntwo\n');
  const b = Buffer.from('one\nnew\ntwo\n');
  const out = tinyDiff(a, b);
  assert.match(out, /this machine 0 line\(s\)/);
  assert.match(out, /cloud 1 line\(s\)/);
  assert.match(out, /^> new$/m);
  assert.doesNotMatch(out, /^< two$/m);
});

test('binary or oversized content gets sizes, not lines', () => {
  const out = tinyDiff(Buffer.from([0, 1, 2]), Buffer.from('x'));
  assert.match(out, /binary/i);
  assert.match(out, /3B/);
});
