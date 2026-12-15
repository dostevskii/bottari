// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// The command line as a user meets it: --help on every command answers
// without touching the cloud, a misspelt option is refused instead of
// ignored, and a sync with no terminal to ask at leaves its conflicts
// for `bottari resolve` rather than dying — or worse, running anyway.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'bottari.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bottari-cli-'));
const HOME = path.join(tmp, 'home');
process.env.BOTTARI_HOME = HOME;
// The runner hands this file a pipe as stdin. Feed it EOF up front, so a
// prompt that slips through fails at once instead of hanging the suite.
process.stdin.push(null);

const { test } = await import('node:test');
const { default: assert } = await import('node:assert/strict');
const { performSync } = await import('../src/cli/sync.js');
const {
  openStore, readMeta, writeMeta, putManifest, putObject, getManifestById,
} = await import('../src/core/generation.js');
const { generateDek, subkey, objectId } = await import('../src/crypto/keys.js');
const { seal, unseal } = await import('../src/crypto/envelope.js');
const { newManifest, parseManifest, serializeManifest } = await import('../src/model/manifest.js');
const { sha256Hex } = await import('../src/util/hash.js');
const { loadPendingState, setResolution, conflictId } = await import('../src/core/conflicts.js');

// ---- a real child process, stdin closed: no terminal to ask at ----
function run(args, { home = HOME } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [BIN, ...args], {
      env: { ...process.env, BOTTARI_HOME: home, BOTTARI_KEYCHAIN: 'file' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => child.kill(), 10_000);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
  });
}

// Commands that need no sign-in come first: should help ever fall
// through, the failure surfaces before any command could open a browser.
const COMMANDS = [
  'doctor', 'projects', 'tools', 'secrets', 'prune', 'restore', 'resolve', 'mcp', 'logout',
  'init', 'sync', 'status', 'generations', 'login',
];

test('every command answers --help with its usage and runs nothing', async () => {
  for (const cmd of COMMANDS) {
    const r = await run([cmd, '--help']);
    assert.equal(r.code, 0, `${cmd} --help exited ${r.code}: ${r.stderr}`);
    assert.match(r.stdout, new RegExp(`^usage: bottari ${cmd}\\b`, 'm'), `${cmd} --help printed: ${r.stdout}`);
  }
  const short = await run(['sync', '-h']);
  assert.equal(short.code, 0);
  assert.match(short.stdout, /^usage: bottari sync\b/m);
});

test('an unknown option is refused before the command runs', async () => {
  const doctor = await run(['doctor', '--bogus']);
  assert.equal(doctor.code, 1);
  assert.match(doctor.stderr, /unknown option: --bogus/);
  assert.match(doctor.stderr, /usage: bottari doctor/);

  // the incident's trigger: an option sync did not know, silently ignored
  const sync = await run(['sync', '--dryrun']);
  assert.equal(sync.code, 1);
  assert.match(sync.stderr, /unknown option: --dryrun/);

  // an option value form and a known option next to an unknown one
  const prefer = await run(['sync', '--allow-finding=x', '--verbose']);
  assert.equal(prefer.code, 1);
  assert.match(prefer.stderr, /^unknown option: --verbose$/m, 'only the unknown one is named');
});

test('sync on a machine with no role stops before touching the cloud', async () => {
  const r = await run(['sync']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /no role yet.*bottari init --role/);
});

test('resolve with nothing open says so and exits 0', async () => {
  const r = await run(['resolve']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /No unresolved conflicts/);
});

test('resolve needs a terminal to answer at', async () => {
  const home = path.join(tmp, 'home-with-pending');
  fs.mkdirSync(path.join(home, '.bottari'), { recursive: true });
  const p = 'agents/skills/x/SKILL.md';
  fs.writeFileSync(path.join(home, '.bottari', 'pending-conflicts.json'), JSON.stringify({
    conflicts: [{ id: conflictId(p), path: p, localHash: 'a'.repeat(64), remoteHash: 'b'.repeat(64) }],
    resolutions: {},
  }));
  const r = await run(['resolve'], { home });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /interactive terminal/);
});

// ---- the sync pipeline with no terminal, over the fake Drive ----
function fakeDrive() {
  let seq = 0;
  const nodes = new Map();
  const key = (p) => p ?? 'root';
  return {
    async findChild(name, parentId) {
      for (const [id, n] of nodes) {
        if (n.name === name && key(n.parentId) === key(parentId)) {
          return { id, name: n.name, mimeType: n.folder ? 'application/vnd.google-apps.folder' : 'x' };
        }
      }
      return null;
    },
    async ensureFolder(name, parentId) {
      const found = await this.findChild(name, parentId);
      if (found) return found.id;
      const id = `id${++seq}`;
      nodes.set(id, { name, parentId, folder: true });
      return id;
    },
    async list(parentId) {
      const out = [];
      for (const [id, n] of nodes) {
        if (key(n.parentId) === key(parentId)) out.push({ id, name: n.name, modifiedTime: '' });
      }
      return out;
    },
    async uploadSmall({ name, parentId, data, fileId }) {
      if (fileId) {
        const n = nodes.get(fileId);
        n.name = name;
        n.data = Buffer.from(data);
        return { id: fileId, name };
      }
      const id = `id${++seq}`;
      nodes.set(id, { name, parentId, data: Buffer.from(data) });
      return { id, name };
    },
    async download(fileId) {
      const n = nodes.get(fileId);
      if (!n) throw new Error('no such file');
      return Buffer.from(n.data);
    },
    async remove(fileId) {
      nodes.delete(fileId);
    },
  };
}

const drive = fakeDrive();
const dek = generateDek();
const objKey = subkey(dek, 'objid');
const X = 'agents/skills/x/SKILL.md';
const xPath = path.join(HOME, '.agents', 'skills', 'x', 'SKILL.md');
const putX = (text) => {
  fs.mkdirSync(path.dirname(xPath), { recursive: true });
  fs.writeFileSync(xPath, text);
};
const hashOf = (text) => sha256Hex(Buffer.from(text));

async function cloud() {
  const store = await openStore(drive);
  const { meta, fileId } = await readMeta(store);
  return { store, files: drive, meta, metaFileId: fileId };
}

// A prompt that hangs is the failure mode this guards against, so every
// pipeline call here is bounded.
function bounded(promise, what) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} did not finish — waiting on a prompt?`)), 5000);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function otherMachineCommits(text) {
  const store = await openStore(drive);
  const { meta, fileId } = await readMeta(store);
  const current = parseManifest(unseal(await getManifestById(store, meta.headManifestId), dek).plain);
  const buf = Buffer.from(text);
  const hash = sha256Hex(buf);
  const oid = objectId(objKey, hash);
  await putObject(store, oid, seal(buf, dek, { oid, gzip: true }));
  const entries = {
    ...current.entries,
    [X]: { hash, size: buf.length, mtime: Date.now(), exec: false, tier: 'A', objects: [oid], gzip: true },
  };
  const gen = meta.head + 1;
  const m = newManifest({ generation: gen, parent: meta.head, machineId: 'other-machine', os: 'linux', entries });
  m.parentManifestId = meta.headManifestId;
  const id = await putManifest(store, gen, 'other-machine', seal(serializeManifest(m), dek, { gzip: true }));
  await writeMeta(store, { ...meta, head: gen, headManifestId: id }, fileId);
}

async function headHash() {
  const store = await openStore(drive);
  const { meta } = await readMeta(store);
  return parseManifest(unseal(await getManifestById(store, meta.headManifestId), dek).plain).entries[X].hash;
}

test('with no terminal, a conflict is recorded as pending instead of failing the sync', async () => {
  {
    const store = await openStore(drive);
    await writeMeta(store, { schema: 1, key: { note: 'wrapped-dek-here' }, head: 0 });
  }
  putX('X v1\n');
  await bounded(performSync(await cloud(), dek, {}), 'first sync');
  await otherMachineCommits('X edited elsewhere\n');
  putX('X v2\n');

  const r = await bounded(performSync(await cloud(), dek, {}), 'conflicting sync');

  assert.deepEqual(r.pending, [X]);
  const state = loadPendingState();
  assert.deepEqual(state.conflicts.map((c) => c.path), [X]);
  assert.equal(state.conflicts[0].id, conflictId(X));
  assert.equal(fs.readFileSync(xPath, 'utf8'), 'X v2\n', 'nothing was decided, so nothing moved');
  assert.equal(await headHash(), hashOf('X edited elsewhere\n'));
});

test('the conflict prompt says where the cloud version came from and when the file moved', async () => {
  const { describeConflict } = await import('../src/cli/sync.js');
  const now = Date.parse('2026-09-11T10:00:00Z');
  const base = {
    localHash: 'a'.repeat(64),
    remoteHash: 'b'.repeat(64),
    remote: { generation: 19, machineId: 'm1', sameMachine: true, createdAt: new Date(now - 3 * 60_000).toISOString() },
    local: { mtimeMs: now - 60_000 },
    startedAt: now - 2 * 60_000,
  };
  const mine = describeConflict('codex/config.toml', base, now).join('\n');
  assert.match(mine, /^conflict: codex\/config\.toml$/m);
  assert.match(mine, /cloud\s+: generation 19, written by this machine, 3 minutes ago/);
  assert.match(mine, /local\s+: modified 1 minute ago \(after this sync started\)/);

  const theirs = describeConflict('codex/config.toml', {
    ...base,
    remote: { ...base.remote, machineId: 'm2', sameMachine: false, createdAt: new Date(now - 2 * 3600_000).toISOString() },
    local: { mtimeMs: now - 26 * 3600_000 },
  }, now).join('\n');
  assert.match(theirs, /cloud\s+: generation 19, written by another machine, 2 hours ago/);
  assert.match(theirs, /local\s+: modified 1 day ago \(before this sync started\)/);

  // a conflict recorded earlier may carry no origin at all (an old pending file)
  const bare = describeConflict('codex/config.toml', { localHash: base.localHash, remoteHash: base.remoteHash }, now).join('\n');
  assert.match(bare, /cloud\s+: bbbbbbbbbbbb/);
  assert.match(bare, /local\s+: aaaaaaaaaaaa/);
});

test('a recorded answer is applied by the next sync, which then clears the list', async () => {
  setResolution(conflictId(X), 'local');

  const r = await bounded(performSync(await cloud(), dek, {}), 'applying sync');

  assert.deepEqual(r.pending, []);
  assert.ok(r.applied.uploaded.includes(X));
  assert.equal(await headHash(), hashOf('X v2\n'));
  assert.deepEqual(loadPendingState().conflicts, []);
});
