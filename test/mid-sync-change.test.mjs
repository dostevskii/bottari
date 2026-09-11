// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// A file that changes after the scan is neither catalogued nor asked
// about in this sync — it is deferred to the next one, and its base does
// not move. The torn-read rule large files already had, applied to every
// upload and to the conflict prompt.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bottari-mid-'));
const HOME = path.join(tmp, 'home');
process.env.BOTTARI_HOME = HOME;

const { test } = await import('node:test');
const { default: assert } = await import('node:assert/strict');
const { runSync } = await import('../src/core/orchestrator.js');
const {
  openStore, readMeta, writeMeta, putManifest, putObject, getManifestById,
} = await import('../src/core/generation.js');
const { generateDek, subkey, objectId } = await import('../src/crypto/keys.js');
const { seal, unseal } = await import('../src/crypto/envelope.js');
const { newManifest, parseManifest, serializeManifest } = await import('../src/model/manifest.js');
const { sha256Hex } = await import('../src/util/hash.js');
const { loadState } = await import('../src/model/state.js');

// ---- in-memory Drive with hooks after a listing and after an upload ----
function fakeDrive() {
  let seq = 0;
  const nodes = new Map();
  const key = (p) => p ?? 'root';
  const d = {
    onList: null,
    onUpload: null,
    async findChild(name, parentId) {
      for (const [id, n] of nodes) {
        if (n.name === name && key(n.parentId) === key(parentId)) {
          return { id, name: n.name, mimeType: n.folder ? 'application/vnd.google-apps.folder' : 'x' };
        }
      }
      return null;
    },
    async ensureFolder(name, parentId) {
      const found = await d.findChild(name, parentId);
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
      if (d.onList) await d.onList({ parentId });
      return out;
    },
    async uploadSmall({ name, parentId, data, fileId }) {
      let id = fileId;
      if (fileId) {
        const n = nodes.get(fileId);
        n.name = name;
        n.data = Buffer.from(data);
      } else {
        id = `id${++seq}`;
        nodes.set(id, { name, parentId, data: Buffer.from(data) });
      }
      if (d.onUpload) await d.onUpload({ name, parentId, id });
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
  return d;
}

const drive = fakeDrive();
const dek = generateDek();
const objKey = subkey(dek, 'objid');
const ME = 'this-machine';

const X = 'agents/skills/x/SKILL.md';
const BIG = 'agents/skills/big/SKILL.md';
const localPath = (logical) => path.join(HOME, '.agents', 'skills', ...logical.split('/').slice(2));
const put = (logical, text) => {
  const p = localPath(logical);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};
const hashOf = (text) => sha256Hex(Buffer.from(text));
const baseOf = (logical) => loadState().base[logical];

let asked = [];
const io = { resolveConflict: async (p) => { asked.push(p); return 'local'; } };

async function sync() {
  asked = [];
  const store = await openStore(drive);
  const { meta, fileId } = await readMeta(store);
  return runSync({ store, dek, meta, metaFileId: fileId, machineId: ME, io });
}

async function head() {
  const store = await openStore(drive);
  const { meta } = await readMeta(store);
  const m = parseManifest(unseal(await getManifestById(store, meta.headManifestId), dek).plain);
  return { generation: meta.head, entries: m.entries };
}

async function contentEntry(store, text) {
  const buf = Buffer.from(text);
  const hash = sha256Hex(buf);
  const oid = objectId(objKey, hash);
  await putObject(store, oid, seal(buf, dek, { oid, gzip: true }));
  return { hash, size: buf.length, mtime: Date.now(), exec: false, tier: 'A', objects: [oid], gzip: true };
}

// Another machine publishes a new generation on top of HEAD.
async function otherMachineCommits(changes) {
  const store = await openStore(drive);
  const { meta, fileId } = await readMeta(store);
  const current = parseManifest(unseal(await getManifestById(store, meta.headManifestId), dek).plain);
  const entries = { ...current.entries };
  for (const [p, text] of Object.entries(changes)) entries[p] = await contentEntry(store, text);
  const gen = meta.head + 1;
  const m = newManifest({ generation: gen, parent: meta.head, machineId: 'other-machine', os: 'linux', entries });
  m.parentManifestId = meta.headManifestId;
  const id = await putManifest(store, gen, 'other-machine', seal(serializeManifest(m), dek, { gzip: true }));
  await writeMeta(store, { ...meta, head: gen, headManifestId: id }, fileId);
}

// The pipeline lists the objects folder right after the scan and before
// any prompt or transfer — the moment an editor rewrites a file.
function afterScanOnce(fn) {
  drive.onList = async () => {
    drive.onList = null;
    fn();
  };
}

// bootstrap: generation 1 holds X v1
{
  const store = await openStore(drive);
  await writeMeta(store, { schema: 1, key: { note: 'wrapped-dek-here' }, head: 0 });
}
put(X, 'X v1\n');
await sync();

test('an upload whose file changed after the scan is deferred, base untouched, next sync takes it', async () => {
  put(X, 'X v2\n');
  afterScanOnce(() => put(X, 'X v3, rewritten after the scan\n'));
  const before = await head();

  const r = await sync();

  assert.deepEqual(r.deferred, [X]);
  assert.ok(!r.applied.uploaded.includes(X), 'the stale scan must not be catalogued');
  assert.equal(r.generation, before.generation, 'nothing else changed, so no generation');
  assert.equal(baseOf(X), hashOf('X v1\n'), 'base stays on the last agreed content');

  const again = await sync();
  assert.ok(again.applied.uploaded.includes(X));
  assert.equal((await head()).entries[X].hash, hashOf('X v3, rewritten after the scan\n'));
});

test('a conflict whose file changed after the scan is not asked about; the fork is asked next time', async () => {
  await otherMachineCommits({ [X]: 'X edited elsewhere\n' });
  put(X, 'X v4\n');
  afterScanOnce(() => put(X, 'X v5, rewritten after the scan\n'));
  const baseBefore = baseOf(X);

  const r = await sync();

  assert.deepEqual(asked, [], 'a prompt about a version the user no longer has is wrong');
  assert.deepEqual(r.deferred, [X]);
  assert.deepEqual(r.plan.conflicts, []);
  assert.ok(!r.applied.uploaded.includes(X));
  assert.equal(baseOf(X), baseBefore, 'the fork is still open, so base must not move to the cloud');

  const again = await sync();
  assert.deepEqual(asked, [X], 'still a real fork — now asked with the current file');
  assert.equal((await head()).entries[X].hash, hashOf('X v5, rewritten after the scan\n'));
});

test('a torn read of a large file keeps base where it was, even after a local resolution', async () => {
  const CHUNK = 8 * 1024 * 1024;
  const line = 'session line that repeats itself over and over again\n';
  const v1 = line.repeat(Math.ceil((CHUNK + 4096) / line.length)); // two chunks
  put(BIG, v1);
  await sync();
  await otherMachineCommits({ [BIG]: 'a different transcript from another machine\n' });
  const baseBefore = baseOf(BIG);
  assert.equal(baseBefore, hashOf(v1));

  // this machine appended → a real fork; the user picks this machine's
  // version, and the file is appended to again while it is being read
  fs.appendFileSync(localPath(BIG), 'one more line\n');
  drive.onUpload = ({ parentId, name }) => {
    if (name.endsWith('.manifest.enc')) return;
    drive.onUpload = null;
    fs.appendFileSync(localPath(BIG), 'and another, mid-read\n');
  };

  const r = await sync();

  assert.deepEqual(asked, [BIG]);
  assert.deepEqual(r.deferred, [BIG]);
  assert.ok(!r.applied.uploaded.includes(BIG));
  assert.equal(baseOf(BIG), baseBefore, 'an unapplied resolution must not silently adopt the cloud');
});
