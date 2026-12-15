// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// reset erases for good, so what matters most is every way it must NOT
// erase: no sync data, a program still open, an n, a wrong password, a
// preview — and, when it does run, nothing beyond its list.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bottari-reset-'));
process.env.BOTTARI_HOME = path.join(tmp, 'unused');
const { runReset } = await import('../src/cli/reset.js');
const { generateDek, wrapDek } = await import('../src/crypto/keys.js');

const meta = { schema: 1, key: wrapDek(generateDek(), 'right-password'), head: 1, headManifestId: 'x' };
const KEEP = ['.bottari/config.json', 'work/proj/.claude/settings.json', 'work/proj/CLAUDE.md', 'notes.txt', '.claude.jsonx'];
const GONE = ['.claude/CLAUDE.md', '.claude/projects/a/s.jsonl', '.claude.json', '.claude.json.backup',
  '.codex/config.toml', '.agents/skills/x/SKILL.md', '.config/Claude/config.json', '.cache/claude-cli-nodejs/c'];

let n = 0;
function home() {
  const h = path.join(tmp, `h${n++}`);
  for (const f of [...KEEP, ...GONE]) {
    fs.mkdirSync(path.dirname(path.join(h, f)), { recursive: true });
    fs.writeFileSync(path.join(h, f), 'x');
  }
  return h;
}
const left = (h, list) => list.filter((f) => fs.existsSync(path.join(h, f)));
function io({ answer = 'y', pass = 'right-password', running = [] } = {}) {
  const asked = [];
  return {
    asked,
    confirm: async () => { asked.push('confirm'); return answer; },
    password: async () => { asked.push('password'); return pass; },
    running: () => running,
    resetApp: () => { throw new Error('no store apps on linux'); },
  };
}
const entryCount = async () => 3;
const run = (h, o = {}, extra = {}) => runReset({ meta, entryCount, home: h, platform: 'linux', io: io(o), ...extra });

test('with y and the right password, exactly the listed things go', async () => {
  const h = home();
  const r = await run(h);
  assert.deepEqual(left(h, GONE), []);
  assert.deepEqual(left(h, KEEP), KEEP);
  assert.equal(r.failed.length, 0);
  const { loadState } = await import('../src/model/state.js');
  assert.equal(loadState().afterReset, true, 'the next sync is told to restore');
});

test('no sync data in the cloud: refused before anything is asked', async () => {
  for (const m of [null, { ...meta, head: 0 }]) {
    const h = home();
    const i = io();
    await assert.rejects(runReset({ meta: m, home: h, platform: 'linux', io: i }), /sync data/);
    assert.deepEqual(i.asked, []);
    assert.deepEqual(left(h, GONE), GONE);
  }
});

test('anything but y erases nothing and never asks for the password', async () => {
  const h = home();
  const i = io({ answer: 'n' });
  await runReset({ meta, entryCount, home: h, platform: 'linux', io: i });
  assert.deepEqual(i.asked, ['confirm']);
  assert.deepEqual(left(h, GONE), GONE);
});

test('a wrong password erases nothing', async () => {
  const h = home();
  await assert.rejects(run(h, { pass: 'wrong-password' }), /Wrong password/);
  assert.deepEqual(left(h, GONE), GONE);
});

test('a program still open stops it before the question', async () => {
  const h = home();
  const i = io({ running: ['bash', 'claude'] });
  await assert.rejects(runReset({ meta, home: h, platform: 'linux', io: i }), /Still running: claude/);
  assert.deepEqual(i.asked, []);
  assert.deepEqual(left(h, GONE), GONE);
});

test('a preview asks nothing and erases nothing', async () => {
  const h = home();
  const i = io();
  const r = await runReset({ meta, home: h, platform: 'linux', io: i, dryRun: true });
  assert.equal(r.paths.length, 7);
  assert.deepEqual(i.asked, []);
  assert.deepEqual(left(h, GONE), GONE);
});

test('one chosen environment leaves the others alone', async () => {
  const h = home();
  await run(h, {}, { groups: ['claude-desktop'] });
  assert.deepEqual(left(h, GONE), GONE.filter((f) => f !== '.config/Claude/config.json'));
});

test('an empty backup in the cloud: refused even with y and the right password', async () => {
  for (const count of [async () => 0, undefined]) {
    const h = home();
    await assert.rejects(runReset({ meta, entryCount: count, home: h, platform: 'linux', io: io() }), /empty/);
    assert.deepEqual(left(h, GONE), GONE);
  }
});
