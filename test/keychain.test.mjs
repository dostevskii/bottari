// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 John HB <producer@frwks.studio>
//
// BOTTARI_HOME points at a temp dir before any import, so no vault file
// ever lands in the real home directory.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.BOTTARI_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bottari-kc-'));

const { test } = await import('node:test');
const { default: assert } = await import('node:assert/strict');

test('file fallback store: set/get/remove roundtrip', async () => {
  process.env.BOTTARI_KEYCHAIN = 'file';
  const kc = await import('../src/keychain/index.js');
  await kc.setSecret('t-alpha', 'value-1');
  await kc.setSecret('t-beta', '한글 값도 그대로');
  assert.equal(await kc.getSecret('t-alpha'), 'value-1');
  assert.equal(await kc.getSecret('t-beta'), '한글 값도 그대로');
  await kc.deleteSecret('t-alpha');
  assert.equal(await kc.getSecret('t-alpha'), null);
  assert.equal(await kc.getSecret('never-set'), null);
});

test('platform backend roundtrip (real DPAPI on Windows)', { skip: process.platform !== 'win32' }, async () => {
  const win = await import('../src/keychain/win.js');
  win.set('bottari-selftest', 'secret-value-123');
  assert.equal(win.get('bottari-selftest'), 'secret-value-123');
  // the value must not sit in the vault file as plaintext
  const vault = fs.readFileSync(
    path.join(process.env.BOTTARI_HOME, '.bottari', 'vault.win.json'), 'utf8');
  assert.ok(!vault.includes('secret-value-123'));
  win.remove('bottari-selftest');
  assert.equal(win.get('bottari-selftest'), null);
});

test('windows: a value never reaches the command line', { skip: process.platform !== 'win32' }, async (t) => {
  const { default: cp } = await import('node:child_process');
  const { syncBuiltinESMExports } = await import('node:module');
  const win = await import('../src/keychain/win.js');
  const real = cp.execFileSync;
  const argvs = [];
  cp.execFileSync = (cmd, args, opts) => { argvs.push(args); return real(cmd, args, opts); };
  syncBuiltinESMExports();
  t.after(() => { cp.execFileSync = real; syncBuiltinESMExports(); });

  const value = '한글 canary ' + 'x'.repeat(40_000); // also longer than a command line can be
  win.set('bottari-argv', value);
  assert.equal(win.get('bottari-argv'), value);
  win.remove('bottari-argv');

  assert.equal(argvs.length, 2, 'both calls were observed');
  const b64 = Buffer.from(value, 'utf8').toString('base64');
  for (const args of argvs) {
    const script = Buffer.from(args.at(-1), 'base64').toString('utf16le');
    assert.ok(!script.includes(b64.slice(0, 24)), 'the value is in the command line');
  }
});

test('linux: the keyring is asked directly, not through --version', async () => {
  const { available } = await import('../src/keychain/linux.js');
  const says = (r) => available(() => r);
  assert.equal(says({ status: 0, stdout: '', stderr: '' }), true);
  assert.equal(says({ status: 1, stdout: '', stderr: '' }), true, 'not found is a working keyring');
  assert.equal(says({ status: 2, stdout: '', stderr: 'usage: secret-tool ...' }), false);
  assert.equal(says({ status: 1, stderr: 'Cannot autolaunch D-Bus without X11 $DISPLAY' }), false);
  assert.equal(says({ error: Object.assign(new Error('spawn'), { code: 'ENOENT' }) }), false);
});

test('plaintext secrets move into a keyring that is found later', async () => {
  const kc = await import('../src/keychain/index.js');
  const file = path.join(process.env.BOTTARI_HOME, '.bottari', 'vault.plain.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ 'a': '1', 'secret:b': '2' }));
  const kept = {};
  assert.equal(kc.migrateFallback({ set: (n, v) => { kept[n] = v; } }), 2);
  assert.deepEqual(kept, { 'a': '1', 'secret:b': '2' });
  assert.ok(!fs.existsSync(file), 'the plaintext file is gone');

  // a keyring that refuses: nothing is lost
  fs.writeFileSync(file, JSON.stringify({ a: '1' }));
  assert.equal(kc.migrateFallback({ set: () => { throw new Error('locked'); } }), 0);
  assert.ok(fs.existsSync(file));
  fs.rmSync(file);
  assert.equal(kc.migrateFallback({ set: () => {} }), 0, 'no file, nothing to do');
});
