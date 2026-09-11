// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// A sync that loses the commit race re-merges on top of the new HEAD. When
// that HEAD holds this machine's own work — this process's uploads, or a
// second bottari process on the same machine — a local file that changed
// meanwhile must become a follow-up upload, not a "conflict with the
// cloud". Another machine's HEAD still yields a real conflict.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bottari-self-'));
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

// ---- in-memory Drive, plus a hook that fires after every upload ----
function fakeDrive() {
  let seq = 0;
  const nodes = new Map();
  const key = (p) => p ?? 'root';
  const d = {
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
      if (d.onUpload) await d.onUpload({ name, parentId, data, id });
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
const Y = 'agents/skills/y/SKILL.md';
const localPath = (logical) => path.join(HOME, '.agents', 'skills', ...logical.split('/').slice(2));
const put = (logical, text) => {
  const p = localPath(logical);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};

let asked = [];
const io = { resolveConflict: async (p) => { asked.push(p); return 'local'; } };

async function sync() {
  asked = [];
  const store = await openStore(drive);
  const { meta, fileId } = await readMeta(store);
  return runSync({ store, dek, meta, metaFileId: fileId, machineId: ME, io });
}

async function headEntries() {
  const store = await openStore(drive);
  const { meta } = await readMeta(store);
  return parseManifest(unseal(await getManifestById(store, meta.headManifestId), dek).plain).entries;
}

// A real catalog entry for `text`, the way the pipeline would make one.
async function contentEntry(store, text) {
  const buf = Buffer.from(text);
  const hash = sha256Hex(buf);
  const oid = objectId(objKey, hash);
  await putObject(store, oid, seal(buf, dek, { oid, gzip: true }));
  return { hash, size: buf.length, mtime: Date.now(), exec: false, tier: 'A', objects: [oid], gzip: true };
}

async function commitAs(store, meta, fileId, machineId, entries) {
  const gen = meta.head + 1;
  const m = newManifest({ generation: gen, parent: meta.head, machineId, os: 'linux', entries });
  m.parentManifestId = meta.headManifestId;
  const id = await putManifest(store, gen, machineId, seal(serializeManifest(m), dek, { gzip: true }));
  const next = { ...meta, head: gen, headManifestId: id };
  await writeMeta(store, next, fileId);
  return next;
}

// The race: the moment the syncing process uploads its manifest, someone
// else commits on top of the HEAD it expected. `build` receives the
// manifest the loser was about to commit and publishes the winner(s).
function raceOnce(build) {
  drive.onUpload = async ({ name, data }) => {
    if (!name.endsWith('.manifest.enc')) return;
    drive.onUpload = null;
    const store = await openStore(drive);
    const { meta, fileId } = await readMeta(store);
    const ours = parseManifest(unseal(data, dek).plain);
    await build({ store, meta, fileId, ours });
  };
}

const hashOf = (text) => sha256Hex(Buffer.from(text));

// bootstrap: generation 1 holds X v1 and Y v1
{
  const store = await openStore(drive);
  await writeMeta(store, { schema: 1, key: { note: 'wrapped-dek-here' }, head: 0 });
}
put(X, 'X v1\n');
put(Y, 'Y v1\n');
await sync();

test('rule A: HEAD carries this process\'s own upload — a later local edit is a plain upload', async () => {
  put(X, 'X v2\n');
  raceOnce(async ({ store, meta, fileId, ours }) => {
    // a second bottari process on this machine committed the very same scan
    await commitAs(store, meta, fileId, ME, { ...ours.entries });
    // …and the editor rewrote the file while this sync was still running
    put(X, 'X v3, edited mid-sync\n');
  });
  const before = (await readMeta(await openStore(drive))).meta.head;

  const r = await sync();

  assert.deepEqual(asked, [], 'nobody should have been asked');
  assert.deepEqual(r.plan.conflicts, []);
  assert.ok(r.applied.uploaded.includes(X));
  assert.equal(r.generation, before + 2);
  assert.equal((await headEntries())[X].hash, hashOf('X v3, edited mid-sync\n'));
});

test('rule B: HEAD by this machine holds a path this process did not upload identically', async () => {
  put(Y, 'Y v2\n');
  raceOnce(async ({ store, meta, fileId, ours }) => {
    // the other process on this machine scanned Y slightly earlier
    const earlier = await contentEntry(store, 'Y v1.5, scanned by the other process\n');
    await commitAs(store, meta, fileId, ME, { ...ours.entries, [Y]: earlier });
  });
  const before = (await readMeta(await openStore(drive))).meta.head;

  const r = await sync();

  assert.deepEqual(asked, []);
  assert.deepEqual(r.plan.conflicts, []);
  assert.ok(r.applied.uploaded.includes(Y));
  assert.equal(r.generation, before + 2);
  assert.equal((await headEntries())[Y].hash, hashOf('Y v2\n'));
});

// Guard, not a change: another machine's HEAD is still a real conflict.
test('another machine\'s HEAD with different content still diverges', async () => {
  put(X, 'X v4\n');
  raceOnce(async ({ store, meta, fileId, ours }) => {
    const theirs = await contentEntry(store, 'X edited elsewhere\n');
    await commitAs(store, meta, fileId, 'other-machine', { ...ours.entries, [X]: theirs });
  });

  const r = await sync();

  assert.deepEqual(asked, [X]);
  assert.deepEqual(r.plan.conflicts, [X]);
});

test('rule B is withheld when HEAD is more than one generation ahead', async () => {
  put(X, 'X v5\n');
  put(Y, 'Y v3\n');
  raceOnce(async ({ store, meta, fileId, ours }) => {
    // another machine commits first, then this machine's other process on
    // top of it: HEAD is ours, but its parent is not what we merged from
    const theirs = await contentEntry(store, 'Y edited elsewhere\n');
    const m1 = await commitAs(store, meta, fileId, 'other-machine', { ...ours.entries, [Y]: theirs });
    await commitAs(store, m1, fileId, ME, { ...ours.entries, [Y]: theirs });
    put(X, 'X v6, edited mid-sync\n');
  });

  const r = await sync();

  assert.deepEqual([...asked].sort(), [Y], 'Y is a real fork; X is our own work (rule A)');
  assert.deepEqual([...r.plan.conflicts].sort(), [Y]);
  assert.ok(r.applied.uploaded.includes(X));
  assert.equal((await headEntries())[X].hash, hashOf('X v6, edited mid-sync\n'));
});

// What the prompt needs in order to judge: who wrote the cloud version
// and when, when the local file changed relative to this sync, and the
// lines that actually differ. Hash prefixes alone tell a human nothing.
test('a real conflict tells the prompt its origin, timing and diff', async () => {
  {
    const store = await openStore(drive);
    const { meta, fileId } = await readMeta(store);
    const theirs = await contentEntry(store, 'X edited elsewhere again\n');
    await commitAs(store, meta, fileId, 'other-machine', { ...(await headEntries()), [X]: theirs });
  }
  put(X, 'X v7\n');
  const told = [];
  const store = await openStore(drive);
  const { meta, fileId } = await readMeta(store);

  await runSync({
    store, dek, meta, metaFileId: fileId, machineId: ME,
    io: { resolveConflict: async (p, info) => { told.push({ p, info }); return 'local'; } },
  });

  assert.equal(told.length, 1);
  const { p, info } = told[0];
  assert.equal(p, X);
  assert.equal(info.localHash, hashOf('X v7\n'));
  assert.equal(info.remoteHash, hashOf('X edited elsewhere again\n'));
  assert.ok(info.remote, 'the prompt is told where the cloud version came from');
  assert.equal(info.remote.generation, meta.head);
  assert.equal(info.remote.machineId, 'other-machine');
  assert.equal(info.remote.sameMachine, false);
  assert.equal(typeof Date.parse(info.remote.createdAt), 'number');
  assert.equal(info.local.mtimeMs, fs.statSync(localPath(X)).mtimeMs);
  assert.equal(typeof info.startedAt, 'number');
  const diff = await info.diff();
  assert.match(diff, /^< X v7$/m);
  assert.match(diff, /^> X edited elsewhere again$/m);
});
