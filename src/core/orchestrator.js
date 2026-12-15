// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// The sync pipeline: scan → three-way union decision → downloads →
// uploads → new generation → commit-with-HEAD-recheck. The only state
// machine in the program; everything it calls is a leaf.

import fs from 'node:fs';
import path from 'node:path';
import { decideAll, UPLOAD, DOWNLOAD, DIVERGED } from './merge.js';
import {
  openStore, readMeta, getManifestById, putObject,
  listObjects, commitGeneration,
} from './generation.js';
import { materialize, fetchEntry } from './restore.js';
import { scanLocal, buildScanCache } from './snapshot.js';
import { allSources, sourceFor, logicalToLocal, mirrorTargets } from '../paths/mapping.js';
import { findCaseCollisions } from '../paths/normalize.js';
import { machineContext } from '../transform/index.js';
import { assertClean, loadAllowed, scanBuffer, redactText } from '../scan/secrets.js';
import { tinyDiff } from './diff.js';
import { resolveAppendOnly, lineUnion, resolveCompressed, dropTwinRestores } from './jsonl.js';
import { makeBar } from '../util/progress.js';
import { newManifest, parseManifest, serializeManifest, hashesOf } from '../model/manifest.js';
import { loadState, saveState } from '../model/state.js';
import { seal, unseal } from '../crypto/envelope.js';
import { subkey, objectId } from '../crypto/keys.js';
import { atomicWrite } from '../util/fs.js';
import { sha256Hex } from '../util/hash.js';
import { log } from '../util/log.js';

const MAX_COMMIT_RETRIES = 3;
const CHUNK_SIZE = 8 * 1024 * 1024;

// n workers over one shared queue — wall-clock is the slowest item, not
// the sum, and Drive tolerates a handful of parallel requests happily.
async function pool(items, n, fn) {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(n, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      await fn(item);
    }
  });
  await Promise.all(workers);
}

// io.resolveConflict(path) -> 'local' | 'remote' | 'both'  (CLI asks the
// user; MCP records the conflict and returns 'pending' to defer it).
export async function runSync({
  store, dek, meta, metaFileId, machineId, io, dryRun = false, sources = allSources(),
}) {
  if (!meta) {
    // A null meta must never reach the commit path: {...null, head} would
    // silently drop the wrapped key record from the store.
    throw new Error('The store has no meta yet. Run `bottari init` first.');
  }
  const objKey = subkey(dek, 'objid');
  const state = loadState();
  const startedAt = Date.now();
  // what this process has put in the store so far (kept across retries)
  const uploadedHashes = {};
  // the HEAD a lost commit attempt was merged against
  let lostAgainst = null;

  for (let attempt = 1; attempt <= MAX_COMMIT_RETRIES; attempt++) {
    const head = meta.head ?? 0;
    const remoteManifest = head > 0
      ? parseManifest(unseal(await getManifestById(store, meta.headManifestId), dek).plain)
      : { entries: {} };
    const remoteEntries = remoteManifest.entries;
    const remote = hashesOf(remoteEntries);

    // After a lost commit race the new HEAD may hold this machine's own
    // work — what this process uploaded (rule A), or what another bottari
    // process on this machine committed (rule B). That is agreed content,
    // not another machine's edit: counting it as base turns a local change
    // made meanwhile into a follow-up upload instead of a self-conflict.
    // Rule B only trusts a HEAD sitting directly on the generation we
    // merged from; anything further ahead may carry other machines' work.
    const baseFix = {};
    for (const [p, h] of Object.entries(uploadedHashes)) {
      if (remote[p] === h) baseFix[p] = h;
    }
    if (lostAgainst && remoteManifest.createdBy?.machineId === machineId &&
        (remoteManifest.parent ?? 0) === lostAgainst.head) {
      for (const [p, h] of Object.entries(remote)) {
        if (h !== lostAgainst.remote[p]) baseFix[p] = h;
      }
    }
    const base = { ...state.base, ...baseFix };

    const { files: local, skipped } = await scanLocal(sources, state.scanCache);
    for (const s of skipped) {
      if (s.reason === 'link') log.warn(`links are never followed: ${s.source}/${s.rel}`);
    }
    const localHashes = Object.fromEntries([...local].map(([p, f]) => [p, f.hash]));

    const collisions = findCaseCollisions([...Object.keys(remote), ...Object.keys(localHashes)]);
    for (const c of collisions) {
      log.warn(`paths differing only in case coexist (they collide on case-insensitive filesystems): ${c.paths.join(' <-> ')}`);
    }

    const verdicts = dropTwinRestores(decideAll(base, localHashes, remote), base, localHashes, remote);

    const plan = { uploads: [], downloads: [], conflicts: [], pending: [] };
    for (const [p, v] of Object.entries(verdicts)) {
      if (v === UPLOAD) plan.uploads.push(p);
      else if (v === DOWNLOAD) plan.downloads.push(p);
      else if (v === DIVERGED) plan.conflicts.push(p);
    }

    if (dryRun) {
      return { dryRun: true, generation: head, plan };
    }

    const objectsIndex = await listObjects(store);
    const nextGen = head + 1;
    const newEntries = { ...remoteEntries };
    let entriesChanged = false;
    const applied = { uploaded: [], downloaded: [], kept: [] };

    const ctx = machineContext();
    const allowed = loadAllowed();
    let tierDFindings = 0;
    // real bars are attached right before the transfer pools run
    const bars = { download: { tick() {}, finish() {} }, upload: { tick() {}, finish() {} } };

    const writeLocal = async (logical, entry, buf, opts = {}) => {
      const ok = await materialize(logical, entry, buf, { ctx, ...opts });
      if (!ok) log.warn(`no place for this path on this machine, not downloading: ${logical}`);
      return ok;
    };

    const download = (logical, entry) => fetchEntry(store, dek, entry, objectsIndex, logical);

    const gateOrReport = (logical, buf, tier) => {
      if (tier === 'D') {
        // session transcripts: users paste keys into chats; the payload is
        // encrypted — count and tell, never block
        tierDFindings += scanBuffer(buf).length;
      } else {
        // The fail-closed gate: transformers are supposed to have stripped
        // credentials from tiers A/B — assume they have a bug.
        assertClean(logical, buf, allowed);
      }
    };

    // A file that moved since the scan is neither catalogued nor asked
    // about: the catalog must describe what was scanned, and a prompt must
    // describe what the user has. Left for the next sync with its base
    // untouched — the torn-read rule for large files, applied everywhere.
    const deferred = new Set();
    const changedSinceScan = (f) => {
      let st;
      try { st = fs.statSync(f.abs); } catch { return true; }
      return st.mtimeMs !== f.mtimeMs || (!f.packed && st.size !== f.size);
    };
    const deferIfChanged = (logical, why) => {
      if (!changedSinceScan(local.get(logical))) return false;
      deferred.add(logical);
      log.warn(`${logical} changed ${why} — deferred to the next sync.`);
      return true;
    };

    const upload = async (logical) => {
      const f = local.get(logical);
      const tier = sourceFor(logical)?.tier ?? 'A';
      if (deferIfChanged(logical, 'while syncing')) return;

      if (f.packed || f.size <= CHUNK_SIZE) {
        const buf = f.packed ?? fs.readFileSync(f.abs);
        gateOrReport(logical, buf, tier);
        const hash = f.packed ? f.hash : sha256Hex(buf);
        const oid = objectId(objKey, hash);
        await putObject(store, oid, seal(buf, dek, { oid, gzip: true }), objectsIndex);
        bars.upload.tick(buf.length);
        newEntries[logical] = {
          hash, size: buf.length, mtime: Math.round(f.mtimeMs), exec: f.exec,
          tier, objects: [oid], gzip: true,
        };
        uploadedHashes[logical] = hash;
      } else {
        // Large file: fixed 8MB chunks, each its own content-addressed
        // object. An append re-uploads only the chunks it touched.
        const fd = fs.openSync(f.abs, 'r');
        const oids = [];
        try {
          const chunk = Buffer.alloc(CHUNK_SIZE);
          for (let offset = 0; offset < f.size; ) {
            const n = fs.readSync(fd, chunk, 0, CHUNK_SIZE, offset);
            if (n <= 0) break;
            const piece = Buffer.from(chunk.subarray(0, n));
            gateOrReport(logical, piece, tier);
            const oid = objectId(objKey, sha256Hex(piece));
            await putObject(store, oid, seal(piece, dek, { oid, gzip: true }), objectsIndex);
            bars.upload.tick(n);
            oids.push(oid);
            offset += n;
          }
        } finally {
          fs.closeSync(fd);
        }
        // torn read? the tool may have appended while we were reading — a
        // changed file is left for the next sync instead of catalogued in
        // an inconsistent state (uploaded chunks stay reusable)
        if (deferIfChanged(logical, 'while being read')) return;
        newEntries[logical] = {
          hash: f.hash, size: f.size, mtime: Math.round(f.mtimeMs), exec: f.exec,
          tier, objects: oids, chunkSize: CHUNK_SIZE, gzip: true,
        };
        uploadedHashes[logical] = f.hash;
      }
      entriesChanged = true;
      applied.uploaded.push(logical);
    };

    // ---- conflicts: jsonl resolves itself where the data allows it ----
    const resolutions = new Map();
    const conflictNotes = [];
    const pendingDetails = [];
    for (const p of plan.conflicts.slice()) {
      const src = sourceFor(p);
      if (src?.tier === 'D' && /\.jsonl(\.zst)?$/.test(p)) {
        const remoteBuf = await download(p, remoteEntries[p]);
        const localBuf = fs.readFileSync(local.get(p).abs);
        const auto = p.endsWith('.zst')
          ? resolveCompressed(localBuf, remoteBuf)
          : resolveAppendOnly(localBuf, remoteBuf);
        if (auto?.action === 'take') {
          if (auto.side === 'a') {
            plan.uploads.push(p); // local is simply ahead
          } else if (await writeLocal(p, remoteEntries[p], remoteBuf)) {
            applied.downloaded.push(p);
          }
          plan.conflicts.splice(plan.conflicts.indexOf(p), 1);
          continue;
        }
        if (src.lineUnion) {
          const merged = lineUnion(localBuf, remoteBuf);
          atomicWrite(local.get(p).abs, merged);
          const f = local.get(p);
          local.set(p, {
            ...f, hash: sha256Hex(merged), size: merged.length, packed: undefined,
            mtimeMs: fs.statSync(f.abs).mtimeMs, // the merge itself is not a change to defer
          });
          plan.uploads.push(p);
          plan.conflicts.splice(plan.conflicts.indexOf(p), 1);
          conflictNotes.push({ path: p, choice: 'merge-lines', machineId });
          continue;
        }
      }
      if (deferIfChanged(p, 'while syncing')) {
        plan.conflicts.splice(plan.conflicts.indexOf(p), 1);
        continue;
      }
      // What a prompt needs in order to judge: who wrote the cloud version
      // and when, when the local file moved relative to this sync, and —
      // on request — the lines that differ. Hash prefixes alone say nothing.
      const f = local.get(p);
      const info = {
        localHash: localHashes[p],
        remoteHash: remote[p],
        remote: {
          generation: head,
          machineId: remoteManifest.createdBy?.machineId ?? null,
          sameMachine: remoteManifest.createdBy?.machineId === machineId,
          createdAt: remoteManifest.createdAt ?? null,
        },
        local: { mtimeMs: f.mtimeMs },
        startedAt,
      };
      const choice = await io.resolveConflict(p, {
        ...info,
        // this text reaches a screen or a model, so credentials never do
        diff: async () => redactText(tinyDiff(
          f.packed ?? fs.readFileSync(f.abs), await download(p, remoteEntries[p]),
        )),
      });
      if (choice === 'pending') {
        plan.pending.push(p);
        pendingDetails.push({ path: p, ...info });
        continue;
      }
      resolutions.set(p, choice);
      conflictNotes.push({ path: p, choice, machineId });
    }

    // gate the whole upload set before anything is written anywhere
    for (const p of plan.uploads) {
      const f = local.get(p);
      if ((sourceFor(p)?.tier ?? 'A') === 'D') continue; // counted during upload
      if (f.packed || f.size <= CHUNK_SIZE) {
        assertClean(p, f.packed ?? fs.readFileSync(f.abs), allowed);
      }
    }

    // The user can only tell "working" from "dead" by watching something
    // move — both transfer directions get a byte-accurate bar.
    const sizeOfLocal = (p) => {
      const f = local.get(p);
      return f ? (f.packed?.length ?? f.size) : 0;
    };
    const dlTotal = plan.downloads.reduce((s, p) => s + (remoteEntries[p].size ?? 0), 0) +
      [...resolutions].reduce((s, [p, c]) =>
        s + (c === 'remote' || c === 'both' ? (remoteEntries[p].size ?? 0) : 0), 0);
    const upTotal = plan.uploads.reduce((s, p) => s + sizeOfLocal(p), 0) +
      [...resolutions].reduce((s, [p, c]) =>
        s + (c === 'local' || c === 'both' ? sizeOfLocal(p) : 0), 0);
    bars.download = makeBar('download', dlTotal, { min: 512 * 1024 });
    bars.upload = makeBar('upload', upTotal, { min: 512 * 1024 });

    // ---- downloads (remote is authoritative for these paths) ----
    await pool(plan.downloads, 4, async (p) => {
      const buf = await download(p, remoteEntries[p]);
      if (await writeLocal(p, remoteEntries[p], buf)) applied.downloaded.push(p);
      bars.download.tick(remoteEntries[p].size ?? 0);
    });

    // ---- uploads ----
    await pool(plan.uploads, 4, upload);

    // ---- resolved conflicts ----
    for (const [p, choice] of resolutions) {
      if (choice === 'remote') {
        const buf = await download(p, remoteEntries[p]);
        if (await writeLocal(p, remoteEntries[p], buf)) applied.downloaded.push(p);
        bars.download.tick(remoteEntries[p].size ?? 0);
      } else if (choice === 'local') {
        await upload(p);
      } else if (choice === 'both') {
        // Keep both: the remote version lands next to the local file and
        // becomes its own catalog entry, so no machine ever loses either.
        const copyLogical = `${p}.bottari-r${nextGen}`;
        const buf = await download(p, remoteEntries[p]);
        bars.download.tick(remoteEntries[p].size ?? 0);
        if (await writeLocal(p, remoteEntries[p], buf, { suffix: `.bottari-r${nextGen}` })) {
          newEntries[copyLogical] = { ...remoteEntries[p], tier: remoteEntries[p].tier ?? 'A' };
          applied.kept.push(copyLogical);
        }
        await upload(p);
      }
    }
    bars.download.finish();
    bars.upload.finish();

    // ---- commit (only when the catalog itself changed) ----
    let generation = head;
    if (entriesChanged || applied.kept.length > 0) {
      const manifest = newManifest({
        generation: nextGen,
        parent: head > 0 ? head : null,
        machineId,
        os: process.platform,
        entries: newEntries,
        conflictNotes,
      });
      // the parent's storage id rides inside the sealed content, so restore
      // can walk the chain by id without trusting any file names
      manifest.parentManifestId = head > 0 ? meta.headManifestId : null;
      const sealed = seal(serializeManifest(manifest), dek, { gzip: true });
      const res = await commitGeneration(store, {
        gen: nextGen, machineId, sealedManifest: sealed, expectedHead: head, meta, metaFileId,
      });
      if (!res.ok) {
        log.info('Another sync committed first. Re-merging on top of the new HEAD.');
        meta = res.meta;
        metaFileId = res.metaFileId;
        lostAgainst = { head, remote };
        continue; // objects already uploaded are all reused
      }
      meta = res.meta;
      metaFileId = res.metaFileId;
      generation = nextGen;
    }

    // ---- base moves forward only after everything above landed ----
    const finalHashes = hashesOf(newEntries);
    // paths still open — pending answers, files that moved during the sync —
    // keep their old base so the next run looks at them again
    for (const p of [...plan.pending, ...deferred]) delete finalHashes[p];
    // the post-apply rescan is bookkeeping, not work the user waits on
    const { files: rescanned } = await scanLocal(sources, buildScanCache(local), { progress: false });
    saveState({
      lastGeneration: generation,
      base: { ...state.base, ...finalHashes },
      scanCache: buildScanCache(rescanned),
    });

    mirror(applied);

    if (tierDFindings > 0) {
      log.warn(`${tierDFindings} credential-looking string(s) went up inside session transcripts. ` +
        'They are stored encrypted, but consider whether a pasted key should be rotated.');
    }

    return {
      generation, plan, applied, pending: plan.pending, pendingDetails,
      deferred: [...deferred], tierDFindings, meta, metaFileId,
    };
  }
  throw new Error(`Lost the commit race ${MAX_COMMIT_RETRIES} times in a row. Try again shortly.`);
}

// ~/.claude/skills is a physical duplicate of the canonical skills; keep
// it in step whenever anything under the canonical prefix moved. Copies,
// never links; never deletes extras.
function mirror(applied) {
  const touched = [...applied.downloaded, ...applied.uploaded, ...applied.kept];
  for (const { logicalPrefix, target } of mirrorTargets()) {
    if (!touched.some((p) => p.startsWith(logicalPrefix + '/'))) continue;
    const source = logicalToLocal(logicalPrefix);
    if (!source || !fs.existsSync(source)) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.cpSync(source, target, { recursive: true, force: true });
    log.info(`mirror refreshed: ${target}`);
  }
}

// Shared bootstrap for CLI commands: what does the cloud currently hold?
export async function fetchRemoteState(files, name) {
  const store = await openStore(files, name);
  const { meta, fileId } = await readMeta(store);
  return { store, meta, metaFileId: fileId };
}
