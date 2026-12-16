// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// v2 end to end over a fake Drive: one source home, one receiver home.
// The environment arrives, sessions never leave, a file removed on the
// source disappears on the receiver, and a skill added or removed on
// either machine is added or removed on the other.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bottari-v2-'));
const WIN = path.join(tmp, 'win');
const LIN = path.join(tmp, 'lin');
process.env.BOTTARI_HOME = WIN;

const { test } = await import('node:test');
const { default: assert } = await import('node:assert/strict');
const { runSync2 } = await import('../src/core/sync.js');
const { openStore, readMeta, writeMeta, listGenerations } = await import('../src/core/generation.js');
const { generateDek } = await import('../src/crypto/keys.js');
const { parseManifest } = await import('../src/model/manifest.js');
const { unseal } = await import('../src/crypto/envelope.js');

function fakeDrive() {
  let seq = 0;
  const nodes = new Map();
  const key = (p) => p ?? 'root';
  const api = {
    writes: 0,
    async findChild(name, parentId) {
      for (const [id, n] of nodes) {
        if (n.name === name && key(n.parentId) === key(parentId)) return { id, name: n.name };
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
      api.writes++;
      if (fileId) {
        Object.assign(nodes.get(fileId), { name, data: Buffer.from(data) });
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
      api.writes++;
      nodes.delete(fileId);
    },
  };
  return api;
}

const drive = fakeDrive();
const dek = generateDek();
const store = () => openStore(drive, 'bottari-v2');

async function syncAs(home, opts = {}) {
  process.env.BOTTARI_HOME = home;
  const s = await store();
  const { meta, fileId } = await readMeta(s);
  return runSync2({
    store: s, dek, meta, metaFileId: fileId, machineId: path.basename(home),
    role: home === WIN ? 'source' : 'receiver', ...opts,
  });
}
const both = async () => { await syncAs(WIN); await syncAs(LIN); await syncAs(WIN); await syncAs(LIN); };
const put = (home, rel, data) => {
  const file = path.join(home, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
};
const has = (home, rel) => fs.existsSync(path.join(home, rel));
const read = (home, rel) => fs.readFileSync(path.join(home, rel), 'utf8');
const skill = (home, name, body = name) => put(home, `.agents/skills/${name}/SKILL.md`, `# ${body}\n`);
async function cloudPaths() {
  const s = await store();
  const { meta } = await readMeta(s);
  return Object.keys(parseManifest(unseal(await drive.download(meta.headManifestId), dek).plain).entries);
}

test('setup: an empty v2 store', async () => {
  const s = await store();
  await writeMeta(s, { schema: 1, key: {}, head: 0, headManifestId: null }, null);
  await assert.rejects(syncAs(LIN), /source machine first/, 'a receiver has nothing to mirror yet');
});

test('the environment arrives; sessions, history and automations never leave', async () => {
  put(WIN, '.claude/CLAUDE.md', 'rules\n');
  put(WIN, '.claude/agents/helper.md', 'agent\n');
  put(WIN, '.codex/AGENTS.md', 'codex rules\n');
  skill(WIN, 'alpha');
  put(WIN, '.claude/projects/p/session.jsonl', '{"secret-ish":"chat"}\n');
  put(WIN, '.claude/history.jsonl', '{}\n');
  put(WIN, '.codex/sessions/2026/10/01/rollout-x.jsonl', '{}\n');
  put(WIN, '.codex/automations/a/automation.toml', 'x=1\n');
  fs.mkdirSync(path.join(LIN, '.claude'), { recursive: true });

  await syncAs(WIN);
  await syncAs(LIN);
  assert.equal(read(LIN, '.claude/CLAUDE.md'), 'rules\n');
  assert.equal(read(LIN, '.claude/agents/helper.md'), 'agent\n');
  assert.equal(read(LIN, '.codex/AGENTS.md'), 'codex rules\n');
  assert.equal(read(LIN, '.agents/skills/alpha/SKILL.md'), '# alpha\n');
  assert.equal(read(LIN, '.claude/skills/alpha/SKILL.md'), '# alpha\n', 'Claude Code gets its copy');
  const paths = await cloudPaths();
  assert.deepEqual(paths.filter((p) => /session|history|automation/.test(p)), []);
});

test('a receiver that changed nothing writes nothing', async () => {
  const before = drive.writes;
  const r = await syncAs(LIN);
  assert.equal(drive.writes, before);
  assert.deepEqual([r.plan.upload, r.plan.download, r.plan.removeLocal, r.plan.removeRemote], [[], [], [], []]);
});

// The receiver's settings file is rendered for that machine (separators
// here), so packing it again gives other bytes than the cloud holds. It
// must still count as unchanged, or every run downloads it again and wipes
// the one-run-deep backup.
test('a settings file the receiver was given is not downloaded again', async () => {
  put(WIN, '.claude/settings.json', JSON.stringify({ note: `${WIN}\\Documents\\x` }));
  await syncAs(WIN);
  const first = await syncAs(LIN);
  assert.deepEqual(first.plan.download, ['claude/settings.json']);
  assert.equal(JSON.parse(read(LIN, '.claude/settings.json')).note, `${LIN}/Documents/x`.split(path.sep).join('/'));
  const again = await syncAs(LIN);
  assert.deepEqual(again.plan.download, []);
  put(LIN, '.claude/settings.json', '{"note":"edited here"}');
  assert.deepEqual((await syncAs(LIN)).plan.download, ['claude/settings.json'], 'an edit still goes back to the source\'s');
  assert.deepEqual((await syncAs(LIN)).plan.download, []);
});

test('a file removed on the source disappears on the receiver, kept one run deep', async () => {
  fs.rmSync(path.join(WIN, '.claude/agents/helper.md'));
  await both();
  assert.equal(has(LIN, '.claude/agents/helper.md'), false);
  assert.equal(read(LIN, '.bottari/previous/claude/agents/helper.md'), 'agent\n');
});

test('an instruction file edited on the receiver goes back to the source\'s', async () => {
  put(LIN, '.claude/CLAUDE.md', 'linux edit\n');
  await both();
  assert.equal(read(LIN, '.claude/CLAUDE.md'), 'rules\n');
  assert.equal(read(WIN, '.claude/CLAUDE.md'), 'rules\n');
  assert.equal(read(LIN, '.bottari/previous/claude/CLAUDE.md'), 'linux edit\n');
});

test('a skill added on the receiver appears on the source', async () => {
  skill(LIN, 'from-linux');
  await syncAs(LIN);
  await syncAs(WIN);
  assert.equal(read(WIN, '.agents/skills/from-linux/SKILL.md'), '# from-linux\n');
});

test('a skill written into Claude Code\'s own folder on the receiver travels too', async () => {
  put(LIN, '.claude/skills/in-claude/SKILL.md', '# c\n');
  await syncAs(LIN);
  await syncAs(WIN);
  assert.equal(read(WIN, '.agents/skills/in-claude/SKILL.md'), '# c\n');
});

test('a skill removed on the receiver disappears on the source', async () => {
  fs.rmSync(path.join(LIN, '.agents/skills/alpha'), { recursive: true });
  await syncAs(LIN);
  assert.equal(has(LIN, '.claude/skills/alpha'), false, 'the stale copy is not adopted back');
  await syncAs(WIN);
  assert.equal(has(WIN, '.agents/skills/alpha'), false);
  assert.equal(read(WIN, '.bottari/previous/agents/skills/alpha/SKILL.md'), '# alpha\n');
  await both();
  assert.equal(has(LIN, '.agents/skills/alpha'), false, 'and it stays gone');
});

test('removing a skill from Claude Code\'s folder alone counts as removing it', async () => {
  fs.rmSync(path.join(LIN, '.claude/skills/in-claude'), { recursive: true });
  await syncAs(LIN);
  assert.equal(has(LIN, '.agents/skills/in-claude'), false);
  await syncAs(WIN);
  assert.equal(has(WIN, '.agents/skills/in-claude'), false);
});

test('a skill added, then removed, on the source', async () => {
  skill(WIN, 'beta');
  await both();
  assert.equal(read(LIN, '.agents/skills/beta/SKILL.md'), '# beta\n');
  fs.rmSync(path.join(WIN, '.agents/skills/beta'), { recursive: true });
  await both();
  assert.equal(has(LIN, '.agents/skills/beta'), false);
  assert.equal(has(LIN, '.claude/skills/beta'), false);
});

test('a skill whose content differs takes the source\'s', async () => {
  skill(WIN, 'gamma', 'v1');
  await both();
  skill(LIN, 'gamma', 'linux edit');
  skill(WIN, 'gamma', 'v2');
  await both();
  assert.equal(read(LIN, '.agents/skills/gamma/SKILL.md'), '# v2\n');
  assert.equal(read(WIN, '.agents/skills/gamma/SKILL.md'), '# v2\n');
});

test('the cloud keeps the current catalog and the one before it', async () => {
  for (const v of ['a', 'b', 'c']) {
    put(WIN, '.claude/CLAUDE.md', `${v}\n`);
    await syncAs(WIN);
  }
  const s = await store();
  assert.equal((await listGenerations(s)).length, 2);
  const objects = await drive.list(s.objsId);
  await syncAs(LIN); // every object the head needs is still there
  assert.equal(read(LIN, '.claude/CLAUDE.md'), 'c\n');
  assert.ok(objects.length < 12, `old objects are dropped (${objects.length} left)`);
});

const { loadState, saveState } = await import('../src/model/state.js');
const erase = (home) => {
  for (const d of ['.claude', '.codex', '.agents']) fs.rmSync(path.join(home, d), { recursive: true, force: true });
};
const head = async () => (await readMeta(await store())).meta.head;

for (const [name, home] of [['source', WIN], ['receiver', LIN]]) {
  test(`after a reset on the ${name}, sync brings the backup back and publishes nothing`, async () => {
    await both();
    const before = await cloudPaths();
    const gen = await head();
    erase(home);
    process.env.BOTTARI_HOME = home;
    saveState({ ...loadState(), afterReset: true });
    const r = await syncAs(home);
    assert.deepEqual([r.plan.upload, r.plan.removeRemote, r.plan.removeLocal], [[], [], []]);
    const missing = before.filter((p) => p.startsWith('agents/skills/') && !has(home, '.' + p));
    assert.deepEqual(missing, []);
    assert.ok(before.some((p) => p.startsWith('agents/skills/')) && has(home, '.claude/CLAUDE.md'));
    assert.equal(loadState().afterReset, false);
    await syncAs(home); // the ordinary sync after it removes nothing either
    assert.deepEqual(await cloudPaths(), before);
    assert.equal(await head(), gen);
  });
}

test('a source with nothing left does not empty the backup', async () => {
  await both();
  const before = await cloudPaths();
  erase(WIN);
  await assert.rejects(syncAs(WIN), /would empty the backup/);
  assert.deepEqual(await cloudPaths(), before);
  process.env.BOTTARI_HOME = WIN;
  saveState({ ...loadState(), afterReset: true });
  await syncAs(WIN);
  assert.ok(has(WIN, '.claude/CLAUDE.md'));
});

test('a credential in a skill stops the sync', async () => {
  put(WIN, '.agents/skills/leaky/SKILL.md', `token: ghp_${'a1B2'.repeat(9)}\n`);
  await assert.rejects(syncAs(WIN));
  fs.rmSync(path.join(WIN, '.agents/skills/leaky'), { recursive: true });
});

test('--dry-run changes nothing anywhere', async () => {
  skill(WIN, 'delta');
  const before = drive.writes;
  const r = await syncAs(WIN, { dryRun: true });
  assert.deepEqual(r.plan.upload, ['agents/skills/delta/SKILL.md']);
  assert.equal(drive.writes, before);
});

test('a catalog path that could climb out of its folder is refused', async () => {
  const { assertSafePath } = await import('../src/core/sync.js');
  for (const bad of ['agents/skills/../../x/SKILL.md', 'agents/skills/..\\..\\x', 'agents/skills//a', 'C:/x', 'agents/skills/./a', 'a\0b']) {
    assert.throws(() => assertSafePath(bad), /Unsafe path/, bad);
  }
  assertSafePath('agents/skills/my.skill-1/scripts/run.sh');
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
