// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// The store lock over the fake Drive. Two bottari processes on the same
// machine share a machineId, so the lock carries a per-process token: a
// live lock from a different process blocks, from this process it does
// not, and a release never removes a lock this process does not own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openStore, acquireLock, releaseLock } from '../src/core/generation.js';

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
      return Buffer.from(nodes.get(fileId).data);
    },
    async remove(fileId) {
      nodes.delete(fileId);
    },
  };
}

const ME = 'this-machine';

async function freshStore() {
  const store = await openStore(fakeDrive());
  const readLock = async () => {
    const f = await store.files.findChild('lock.json', store.rootId);
    return f ? JSON.parse((await store.files.download(f.id)).toString('utf8')) : null;
  };
  const plant = (lock) => store.files.uploadSmall({
    name: 'lock.json', parentId: store.rootId, data: Buffer.from(JSON.stringify(lock)),
  });
  return { store, readLock, plant };
}

test('a fresh lock records the machine and a process token', async () => {
  const { store, readLock } = await freshStore();
  await acquireLock(store, ME);
  const lock = await readLock();
  assert.equal(lock.machineId, ME);
  assert.equal(typeof lock.token, 'string');
  assert.ok(lock.token.length > 0);
  assert.ok(lock.expiresAt > Date.now());
});

test('a live lock from another process on this machine blocks, and says so', async () => {
  const { store, plant } = await freshStore();
  await plant({ machineId: ME, token: 'another-process', expiresAt: Date.now() + 60_000 });
  await assert.rejects(() => acquireLock(store, ME), /this machine/);
});

test('this process may re-acquire its own live lock', async () => {
  const { store, readLock } = await freshStore();
  await acquireLock(store, ME);
  const first = await readLock();
  await acquireLock(store, ME);
  assert.equal((await readLock()).token, first.token);
});

test('an expired lock from another process on this machine does not block', async () => {
  const { store, plant } = await freshStore();
  await plant({ machineId: ME, token: 'another-process', expiresAt: Date.now() - 1 });
  await acquireLock(store, ME);
});

test('another machine\'s live lock still blocks with the original message', async () => {
  const { store, plant } = await freshStore();
  await plant({ machineId: 'other-machine', token: 'whatever', expiresAt: Date.now() + 60_000 });
  await assert.rejects(() => acquireLock(store, ME), /Another machine/);
});

test('--force-unlock takes over a live lock from any process', async () => {
  const { store, plant, readLock } = await freshStore();
  await plant({ machineId: ME, token: 'another-process', expiresAt: Date.now() + 60_000 });
  await acquireLock(store, ME, { force: true });
  assert.notEqual((await readLock()).token, 'another-process');
});

test('release removes this process\'s lock but leaves another process\'s alone', async () => {
  const { store, plant, readLock } = await freshStore();
  await acquireLock(store, ME);
  await releaseLock(store);
  assert.equal(await readLock(), null);

  // ours expired mid-sync and someone else took the lock in the meantime
  await plant({ machineId: ME, token: 'another-process', expiresAt: Date.now() + 60_000 });
  await releaseLock(store);
  assert.equal((await readLock())?.token, 'another-process');
});
