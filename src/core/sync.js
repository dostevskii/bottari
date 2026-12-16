// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// The v2 pipeline: scan → plan (core/plan.js) → uploads → commit →
// local changes. Nothing on this machine is touched until the cloud has
// accepted the new catalog, and whatever a run overwrites or removes here
// is first copied to ~/.bottari/previous — one run deep.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { planSync, skillOf } from './plan.js';
import {
  getManifestById, putObject, listObjects, listGenerations, commitGeneration,
} from './generation.js';
import { materialize, fetchEntry } from './restore.js';
import { scanLocal, buildScanCache } from './snapshot.js';
import { v2Sources, logicalToLocal, sourceFor } from '../paths/mapping.js';
import { machineContext } from '../transform/index.js';
import { assertClean, loadAllowed } from '../scan/secrets.js';
import { adoptSkills } from '../scan/adopt-skills.js';
import { newManifest, parseManifest, serializeManifest, hashesOf } from '../model/manifest.js';
import { loadState, saveState } from '../model/state.js';
import { seal, unseal } from '../crypto/envelope.js';
import { subkey, objectId } from '../crypto/keys.js';
import { homeDir } from '../util/fs.js';
import { sha256File } from '../util/hash.js';
import { log } from '../util/log.js';
import { makeBar } from '../util/progress.js';

const MAX_COMMIT_RETRIES = 3;
const CHUNK_SIZE = 8 * 1024 * 1024;

const present = (p) => {
  try { fs.lstatSync(p); return true; } catch { return false; }
};

// A catalog path becomes a local path, and a skill name a folder to
// delete: nothing that could climb out of its source folder is accepted,
// even from a sealed catalog.
const SEGMENT = /^[^\\/:\0]+$/;
export function assertSafePath(logical) {
  const ok = logical.split('/').every((seg) => SEGMENT.test(seg) && seg !== '.' && seg !== '..');
  if (!ok) throw new Error(`Unsafe path in the cloud catalog, refusing to sync: ${JSON.stringify(logical)}`);
}

async function pool(items, n, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(n, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await fn(item);
  }));
}

export async function runSync2({ store, dek, meta, metaFileId, machineId, role, dryRun = false }) {
  if (!meta) throw new Error('The store has no meta yet. Run `bottari init` first.');
  if (role !== 'source' && role !== 'receiver') throw new Error(`Unknown role: ${role}`);
  const home = homeDir();
  const claudeSkills = path.join(home, '.claude', 'skills');
  const previous = path.join(home, '.bottari', 'previous');
  const sources = v2Sources();
  const dirs = sources.filter((s) => s.kind === 'dir').map((s) => s.logical);
  const objKey = subkey(dek, 'objid');
  const state = loadState();
  // `bottari reset` just emptied this machine: this run only takes the
  // backup back. An emptied machine must never read as "everything was
  // removed here" — on either role.
  const restoring = state.afterReset === true;
  if (restoring) log.info('After a reset: taking the backup back. Nothing is published this run.');

  for (let attempt = 1; attempt <= MAX_COMMIT_RETRIES; attempt++) {
    const head = meta.head ?? 0;
    if (head === 0 && role === 'receiver') {
      throw new Error('Nothing in the cloud yet. Run `bottari sync` on the source machine first.');
    }
    const remoteEntries = head > 0
      ? parseManifest(unseal(await getManifestById(store, meta.headManifestId), dek).plain).entries
      : {};
    for (const p of Object.keys(remoteEntries)) assertSafePath(p);
    // only what v2 manages is compared; anything else in the catalog is left as it is
    const managed = (p) => sources.some((s) => p === s.logical || (s.kind === 'dir' && p.startsWith(s.logical + '/')));
    const remote = Object.fromEntries(Object.entries(hashesOf(remoteEntries)).filter(([p]) => managed(p)));
    // an empty store knows no history: a remembered list must not read as
    // "everything was removed over there"
    const lastSkills = head > 0 ? (state.skills ?? []) : [];

    if (!dryRun && !restoring) {
      for (const name of adoptSkills(lastSkills)) {
        log.info(`skill '${name}' copied into ~/.agents/skills so it can travel.`);
      }
    }
    const { files: local, skipped } = await scanLocal(sources, state.scanCache);
    for (const s of skipped) {
      if (s.reason === 'link') log.warn(`links are never followed: ${s.source}/${s.rel}`);
    }
    const localHashes = Object.fromEntries([...local].map(([p, f]) => [p, f.hash]));
    // A settings file that was downloaded is the cloud's copy rendered for
    // this machine, and packing it again need not give the same bytes back
    // (a server skipped for its OS, a separator). So the machine remembers
    // what it wrote: an untouched file counts as the copy it came from.
    // On a source this only follows a reset, and lasts until the file is
    // next edited.
    for (const [p, a] of Object.entries(state.applied ?? {})) {
      if (local.has(p) && await sha256File(local.get(p).abs) === a.local) localHashes[p] = a.remote;
    }

    // A skill deleted from Claude Code's own folder is a removal too, even
    // though the canonical copy is still lying in ~/.agents/skills.
    const dropped = restoring ? [] : lastSkills.filter((s) =>
      (state.claudeSkills ?? []).includes(s) && !present(path.join(claudeSkills, s)));
    for (const p of Object.keys(localHashes)) {
      if (dropped.includes(skillOf(p))) delete localHashes[p];
    }

    const plan = restoring
      ? {
        upload: [], removeLocal: [], removeRemote: [],
        download: Object.keys(remote).filter((p) => localHashes[p] !== remote[p]).sort(),
        skills: [...new Set(Object.keys(remote).map(skillOf).filter(Boolean))].sort(),
      }
      : planSync({ role, local: localHashes, remote, lastSkills, dirs });
    if (dryRun) return { dryRun: true, generation: head, plan };

    // ---- cloud first ----
    const objectsIndex = await listObjects(store);
    const newEntries = { ...remoteEntries };
    const allowed = loadAllowed();
    const bar = makeBar('upload', plan.upload.reduce((n, p) => n + local.get(p).size, 0), { min: 1024 * 1024 });
    await pool(plan.upload, 4, async (p) => {
      const f = local.get(p);
      const oids = [];
      const hash = crypto.createHash('sha256');
      let size = 0;
      const put = async (piece) => {
        // fail closed: a credential never leaves, encrypted or not
        assertClean(p, piece, allowed);
        hash.update(piece);
        size += piece.length;
        const oid = objectId(objKey, crypto.createHash('sha256').update(piece).digest('hex'));
        await putObject(store, oid, seal(piece, dek, { oid, gzip: true }), objectsIndex);
        oids.push(oid);
        bar.tick(piece.length);
      };
      if (f.packed) {
        await put(f.packed);
      } else {
        const fd = fs.openSync(f.abs, 'r');
        try {
          const chunk = Buffer.alloc(Math.min(CHUNK_SIZE, f.size || 1));
          for (let n; (n = fs.readSync(fd, chunk, 0, chunk.length, size)) > 0;) {
            await put(Buffer.from(chunk.subarray(0, n)));
          }
        } finally {
          fs.closeSync(fd);
        }
      }
      // the hash of what was actually read, so the entry always matches
      // its objects even when the file moved after the scan
      newEntries[p] = {
        hash: hash.digest('hex'), size, mtime: Math.round(f.mtimeMs), exec: f.exec,
        tier: sourceFor(p)?.tier ?? 'A', objects: oids, gzip: true,
      };
    });
    bar.finish();
    for (const p of plan.removeRemote) delete newEntries[p];
    // whatever the reason, a run that would leave the backup with no files stops here
    if (Object.keys(remoteEntries).length && !Object.keys(newEntries).length) {
      throw new Error('This sync would empty the backup in the cloud — nothing on this machine is left to publish. Stopped; the backup is untouched.');
    }

    let generation = head;
    if (plan.upload.length || plan.removeRemote.length) {
      const manifest = newManifest({
        generation: head + 1, parent: head > 0 ? head : null, machineId, os: process.platform, entries: newEntries,
      });
      manifest.parentManifestId = head > 0 ? meta.headManifestId : null;
      const res = await commitGeneration(store, {
        gen: head + 1, machineId, sealedManifest: seal(serializeManifest(manifest), dek, { gzip: true }),
        expectedHead: head, meta, metaFileId,
      });
      if (!res.ok) {
        log.info('Another sync committed first. Starting over on top of it.');
        meta = res.meta;
        metaFileId = res.metaFileId;
        continue; // nothing local was touched yet; uploaded objects are reused
      }
      // keep this catalog and the one before it, drop the rest
      const keep = new Set([res.meta.headManifestId, meta.headManifestId]);
      for (const g of await listGenerations(store)) {
        if (!keep.has(g.fileId)) await store.files.remove(g.fileId).catch(() => {});
      }
      const used = new Set([...Object.values(newEntries), ...Object.values(remoteEntries)].flatMap((e) => e.objects));
      for (const [oid, id] of objectsIndex) {
        if (!used.has(oid)) await store.files.remove(id).catch(() => {});
      }
      meta = res.meta;
      metaFileId = res.metaFileId;
      generation = head + 1;
    }

    // ---- then this machine ----
    let cleared = false;
    const backup = (abs, logical) => {
      if (!present(abs)) return;
      if (!cleared) fs.rmSync(previous, { recursive: true, force: true });
      cleared = true;
      const dest = path.join(previous, logical);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(abs, dest);
    };
    const remove = (logical) => {
      const abs = logicalToLocal(logical);
      backup(abs, logical);
      fs.rmSync(abs, { force: true });
      const root = sourceFor(logical).local;
      for (let d = path.dirname(abs); d.startsWith(root + path.sep); d = path.dirname(d)) {
        try { fs.rmdirSync(d); } catch { break; } // not empty: stop climbing
      }
    };

    const ctx = machineContext();
    const dbar = makeBar('download', plan.download.reduce((n, p) => n + (remoteEntries[p].size || 0), 0), { min: 1024 * 1024 });
    await pool(plan.download, 4, async (p) => {
      const buf = await fetchEntry(store, dek, remoteEntries[p], objectsIndex, p);
      dbar.tick(remoteEntries[p].size || 0);
      const abs = logicalToLocal(p);
      if (abs) backup(abs, p);
      if (!(await materialize(p, remoteEntries[p], buf, { ctx }))) {
        log.warn(`no place for this path on this machine, not downloading: ${p}`);
      }
    });
    dbar.finish();
    const applied = { ...(state.applied ?? {}) };
    for (const p of plan.download) {
      if (sourceFor(p)?.transform) applied[p] = { remote: remoteEntries[p].hash, local: await sha256File(logicalToLocal(p)) };
    }
    for (const p of plan.removeLocal) remove(p);
    for (const [p] of local) {
      if (dropped.includes(skillOf(p))) remove(p);
    }

    // a removed skill leaves every folder a tool could find it in
    const gone = new Set([...dropped, ...[...plan.removeLocal, ...plan.removeRemote].map(skillOf).filter(Boolean)]);
    for (const s of gone) {
      if (plan.skills.includes(s)) continue;
      for (const dir of [path.join(home, '.agents', 'skills'), claudeSkills, path.join(home, '.codex', 'skills')]) {
        fs.rmSync(path.join(dir, s), { recursive: true, force: true });
      }
      log.info(`skill '${s}' removed.`);
    }
    // Claude Code reads its own folder: a skill that arrived gets a plain
    // copy there (never over a link — that one already points somewhere)
    if (present(path.join(home, '.claude'))) {
      for (const s of new Set(plan.download.map(skillOf).filter(Boolean))) {
        const dest = path.join(claudeSkills, s);
        if (present(dest) && fs.lstatSync(dest).isSymbolicLink()) continue;
        fs.rmSync(dest, { recursive: true, force: true });
        fs.cpSync(path.join(home, '.agents', 'skills', s), dest, { recursive: true });
      }
    }

    const { files: rescanned } = await scanLocal(sources, buildScanCache(local), { progress: false });
    saveState({
      ...state,
      afterReset: false,
      applied,
      skills: plan.skills,
      claudeSkills: plan.skills.filter((s) => present(path.join(claudeSkills, s))),
      scanCache: buildScanCache(rescanned),
    });
    return { generation, plan, meta, metaFileId };
  }
  throw new Error(`Lost the commit race ${MAX_COMMIT_RETRIES} times in a row. Try again shortly.`);
}
