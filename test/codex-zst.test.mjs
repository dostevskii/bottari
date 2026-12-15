// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// Codex compresses a rollout that has been cold for a week: X.jsonl
// becomes X.jsonl.zst and the plain file is removed; before appending it
// decompresses back. To a union merge that looks like a deletion plus a
// new file — these tests pin down that the removed twin is not
// resurrected, that real remote edits still arrive, and that two
// machines compressing the same session do not end in a prompt.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bottari-zst-'));
const HOME1 = path.join(tmp, 'm1');
const HOME2 = path.join(tmp, 'm2');
process.env.BOTTARI_HOME = HOME1;

const { test } = await import('node:test');
const { default: assert } = await import('node:assert/strict');
const { runSync } = await import('../src/core/orchestrator.js');
const { openStore, readMeta, writeMeta } = await import('../src/core/generation.js');
const { generateDek } = await import('../src/crypto/keys.js');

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

const drive = fakeDrive();
const dek = generateDek();
let prompts = 0;
const io = { resolveConflict: async () => { prompts++; return 'local'; } };

async function syncAs(home, opts = {}) {
  process.env.BOTTARI_HOME = home;
  const store = await openStore(drive);
  const { meta, fileId } = await readMeta(store);
  return runSync({ store, dek, meta, metaFileId: fileId, machineId: path.basename(home), io, ...opts });
}

const rollout = (home, name) => path.join(home, '.codex', 'sessions', '2026', '10', '01', name);
const write = (file, data) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
};
const zst = (text, level = 3) =>
  zlib.zstdCompressSync(Buffer.from(text), { params: { [zlib.constants.ZSTD_c_compressionLevel]: level } });
// what Codex does to a cold rollout
const compress = (home, name, level) => {
  const plain = rollout(home, name);
  write(plain + '.zst', zst(fs.readFileSync(plain, 'utf8'), level));
  fs.rmSync(plain);
};

const V1 = Array.from({ length: 3000 }, (_, i) => JSON.stringify({ n: i, text: `line ${i * 7919 % 1013} of the session` })).join('\n') + '\n';
const LOGICAL = 'sessions/codex/2026/10/01/';

test('setup: an empty store', async () => {
  const store = await openStore(drive);
  await writeMeta(store, { schema: 1, head: 0, headManifestId: null }, null);
});

test('a rollout Codex compressed is not resurrected as plain .jsonl', async () => {
  write(rollout(HOME1, 'a.jsonl'), V1);
  await syncAs(HOME1);
  compress(HOME1, 'a.jsonl');

  const preview = await syncAs(HOME1, { dryRun: true });
  assert.deepEqual(preview.plan.downloads, [], 'the preview must not promise a restore either');

  const r = await syncAs(HOME1);
  assert.deepEqual(r.applied.downloaded, []);
  assert.deepEqual(r.applied.uploaded, [LOGICAL + 'a.jsonl.zst']);
  assert.equal(fs.existsSync(rollout(HOME1, 'a.jsonl')), false);

  // and it stays that way: the next sync has nothing to do
  const again = await syncAs(HOME1);
  assert.deepEqual([...again.applied.downloaded, ...again.applied.uploaded], []);
});

test('a .zst Codex decompressed for an append is not resurrected', async () => {
  // Codex resumes the session: plain file back, compressed one gone
  write(rollout(HOME1, 'a.jsonl'), V1 + '{"n":3}\n');
  fs.rmSync(rollout(HOME1, 'a.jsonl.zst'));
  const r = await syncAs(HOME1);
  assert.deepEqual(r.applied.uploaded, [LOGICAL + 'a.jsonl']);
  assert.deepEqual(r.applied.downloaded, []);
  assert.equal(fs.existsSync(rollout(HOME1, 'a.jsonl.zst')), false);
});

test('a remote edit to the plain file still reaches a machine holding only the .zst', async () => {
  await syncAs(HOME2);            // machine2 receives a.jsonl (3 lines) and a.jsonl.zst
  compress(HOME2, 'a.jsonl');     // …and its Codex compresses the plain one away
  await syncAs(HOME2);
  assert.equal(fs.existsSync(rollout(HOME2, 'a.jsonl')), false);

  write(rollout(HOME1, 'a.jsonl'), V1 + '{"n":3}\n{"n":4}\n');
  await syncAs(HOME1);
  await syncAs(HOME2);
  assert.equal(fs.readFileSync(rollout(HOME2, 'a.jsonl'), 'utf8'), V1 + '{"n":3}\n{"n":4}\n',
    'remote moved past base — that is new content, not a deletion to respect');
});

test('the same session compressed on two machines settles without a prompt', async () => {
  write(rollout(HOME1, 'b.jsonl.zst'), zst(V1, 3));
  write(rollout(HOME2, 'b.jsonl.zst'), zst(V1, 19));
  assert.notDeepEqual(fs.readFileSync(rollout(HOME1, 'b.jsonl.zst')), fs.readFileSync(rollout(HOME2, 'b.jsonl.zst')));
  prompts = 0;
  await syncAs(HOME1);
  await syncAs(HOME2);
  assert.equal(prompts, 0);
  assert.deepEqual(fs.readFileSync(rollout(HOME2, 'b.jsonl.zst')), fs.readFileSync(rollout(HOME1, 'b.jsonl.zst')));
});

test('a compressed session that is simply longer on one machine wins without a prompt', async () => {
  write(rollout(HOME1, 'c.jsonl.zst'), zst(V1));
  write(rollout(HOME2, 'c.jsonl.zst'), zst(V1 + '{"n":3}\n'));
  prompts = 0;
  await syncAs(HOME1);
  await syncAs(HOME2);
  await syncAs(HOME1);
  assert.equal(prompts, 0);
  assert.equal(zlib.zstdDecompressSync(fs.readFileSync(rollout(HOME1, 'c.jsonl.zst'))).toString(), V1 + '{"n":3}\n');
});

test('outside the Codex session folders a deleted .jsonl still comes back', async () => {
  const p = (home, name) => path.join(home, '.claude', 'projects', 'proj', name);
  write(p(HOME1, 's.jsonl'), V1);
  await syncAs(HOME1);
  write(p(HOME1, 's.jsonl.zst'), zst(V1));
  fs.rmSync(p(HOME1, 's.jsonl'));
  await syncAs(HOME1);
  assert.equal(fs.readFileSync(p(HOME1, 's.jsonl'), 'utf8'), V1, 'deletions do not propagate — the model is unchanged');
});
