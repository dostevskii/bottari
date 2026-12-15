// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>

import { openCloud, obtainDek, V2_STORE } from './context.js';
import { runSync } from '../core/orchestrator.js';
import { runSync2 } from '../core/sync.js';
import { syncSecrets } from '../core/secret-sync.js';
import { acquireLock, releaseLock } from '../core/generation.js';
import { loadProfile, loadConfig } from '../model/config.js';
import { recordPending, resolutionFor } from '../core/conflicts.js';
import { askChoice } from './prompt.js';
import { adoptSkills } from '../scan/adopt-skills.js';
import { noteVersionSkew } from './tools.js';
import { log } from '../util/log.js';

// "3 minutes ago" — coarse on purpose: the prompt needs the order of
// events, not timestamps.
function ago(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

// The lines above the question: enough to tell a real fork (another
// machine, a while ago) from this machine's own work landing under a
// file that moved on. A conflict recorded before this existed carries
// only the hashes, and is shown as such.
export function describeConflict(p, info, now = Date.now()) {
  const cloudHash = `${info.remoteHash.slice(0, 12)}…`;
  const localHash = `${info.localHash.slice(0, 12)}…`;
  const lines = [`conflict: ${p}`];
  if (info.remote) {
    const who = info.remote.sameMachine ? 'this machine' : 'another machine';
    const when = info.remote.createdAt ? `, ${ago(now - Date.parse(info.remote.createdAt))}` : '';
    lines.push(`  cloud   : generation ${info.remote.generation}, written by ${who}${when}  (${cloudHash})`);
  } else {
    lines.push(`  cloud   : ${cloudHash}`);
  }
  if (info.local?.mtimeMs != null && info.startedAt != null) {
    const rel = info.local.mtimeMs > info.startedAt ? 'after' : 'before';
    lines.push(`  local   : modified ${ago(now - info.local.mtimeMs)} (${rel} this sync started)  (${localHash})`);
  } else {
    lines.push(`  local   : ${localHash}`);
  }
  return lines;
}

// Also what `bottari resolve` asks, later, for conflicts left open.
export async function cliConflict(p, info) {
  log.out('');
  for (const line of describeConflict(p, info)) log.out(line);
  if (info.diff) {
    let text;
    try {
      text = await info.diff();
    } catch (e) {
      text = `(not available: ${e.message})`;
    }
    const [head, ...rest] = text.split('\n');
    log.out(`  diff    : ${head}`);
    for (const line of rest) log.out(`    ${line}`);
  }
  const k = await askChoice('Which one should win?', [
    { key: 'l', label: 'this machine\'s version (the cloud gets updated)' },
    { key: 'r', label: 'the cloud\'s version (this machine\'s file changes)' },
    { key: 'b', label: 'keep both (the cloud version lands as a copy next to the file)' },
  ]);
  return { l: 'local', r: 'remote', b: 'both' }[k];
}

// An answer recorded by `bottari resolve` wins; then --prefer, for
// scripted runs; then the terminal. With no terminal to ask at (a pipe,
// a scheduler, a harness) the conflict stays open for `bottari resolve` —
// the sync must neither die mid-way nor pick a side on its own.
function conflictPolicy(prefer) {
  return async (p, info) => {
    const recorded = resolutionFor(p);
    if (recorded) {
      log.info(`conflict -> ${recorded} (answered with bottari resolve): ${p}`);
      return recorded;
    }
    if (prefer) {
      log.info(`conflict -> ${prefer}: ${p}`);
      return prefer;
    }
    if (!process.stdin.isTTY) {
      log.warn(`conflict left open (no terminal to ask at): ${p}`);
      return 'pending';
    }
    return cliConflict(p, info);
  };
}

function report(r) {
  if (r.dryRun) {
    log.out(`[preview] current generation ${r.generation}`);
    for (const p of r.plan.uploads) log.out(`  up        ${p}`);
    for (const p of r.plan.downloads) log.out(`  down      ${p}`);
    for (const p of r.plan.conflicts) log.out(`  conflict  ${p}`);
    if (!r.plan.uploads.length && !r.plan.downloads.length && !r.plan.conflicts.length) {
      log.out('  nothing to do — both sides agree.');
    }
    return;
  }
  const a = r.applied;
  log.out('');
  log.out(`synced — generation ${r.generation}`);
  log.out(`  up ${a.uploaded.length} · down ${a.downloaded.length}` +
    (a.kept.length ? ` · kept copies ${a.kept.length}` : ''));
  if (r.pending.length) {
    log.out(`  unresolved conflicts: ${r.pending.length} — finish them with \`bottari resolve\`.`);
  }
}

// Shared by `sync` and `init` — the pipeline is identical once the store
// and the key are in hand.
export async function performSync(ctx, dek, { dryRun = false, force = false, prefer = null } = {}) {
  const profile = loadProfile();
  if (!dryRun) await acquireLock(ctx.store, profile.machineId, { force });
  try {
    if (!dryRun) {
      for (const name of adoptSkills()) {
        log.info(`skill '${name}' copied into ~/.agents/skills so it can travel.`);
      }
    }
    const r = await runSync({
      store: ctx.store,
      dek,
      meta: ctx.meta,
      metaFileId: ctx.metaFileId,
      machineId: profile.machineId,
      io: { resolveConflict: conflictPolicy(prefer) },
      dryRun,
    });
    report(r);
    if (!dryRun) {
      // the open list is always current: answered or settled ones drop out
      recordPending(r.pendingDetails ?? []);
      // opt-in, and only after the files themselves landed
      const s = await syncSecrets(ctx.store, ctx.files, dek, r.meta ?? ctx.meta);
      if (s && (s.added || s.pushed)) {
        log.out(`  secrets: ${s.added} received · ${s.pushed} shared` +
          (s.rebuilt ? ` · ${s.rebuilt} config(s) rewritten with them` : ''));
      }
      await noteVersionSkew(ctx, dek);
    }
    return r;
  } finally {
    if (!dryRun) await releaseLock(ctx.store);
  }
}

// ---- v2 ----

function report2(r) {
  const p = r.plan;
  const rows = [['up', p.upload], ['down', p.download], ['remove', p.removeLocal], ['unpublish', p.removeRemote]];
  if (r.dryRun) {
    log.out(`[preview] current generation ${r.generation}`);
    for (const [label, list] of rows) for (const x of list) log.out(`  ${label.padEnd(9)} ${x}`);
    if (rows.every(([, list]) => !list.length)) log.out('  nothing to do — both sides agree.');
    return;
  }
  log.out('');
  log.out(`synced — generation ${r.generation}`);
  log.out('  ' + rows.map(([label, list]) => `${label} ${list.length}`).join(' · '));
  if (p.download.length || p.removeLocal.length) {
    log.out('  what this run replaced or removed here is in ~/.bottari/previous');
  }
}

export async function performSync2(ctx, dek, { dryRun = false, force = false, role = loadConfig().role } = {}) {
  const profile = loadProfile();
  if (!dryRun) await acquireLock(ctx.store, profile.machineId, { force });
  try {
    const r = await runSync2({
      store: ctx.store, dek, meta: ctx.meta, metaFileId: ctx.metaFileId,
      machineId: profile.machineId, role, dryRun,
    });
    report2(r);
    if (!dryRun) {
      const s = await syncSecrets(ctx.store, ctx.files, dek, r.meta);
      if (s && (s.added || s.pushed)) {
        log.out(`  secrets: ${s.added} received · ${s.pushed} shared` +
          (s.rebuilt ? ` · ${s.rebuilt} config(s) rewritten with them` : ''));
      }
      await noteVersionSkew(ctx, dek);
    }
    return r;
  } finally {
    if (!dryRun) await releaseLock(ctx.store);
  }
}

export default async function sync(args) {
  const dryRun = args.includes('--dry-run');
  const force = args.includes('--force-unlock');
  const rememberKey = args.includes('--remember-key');
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--allow-finding' && args[i + 1]) {
      const { addAllowed } = await import('../scan/secrets.js');
      addAllowed(args[++i]);
      log.out(`fingerprint allowed: ${args[i]}`);
    }
  }
  if (!loadConfig().role) {
    log.error('This machine has no role yet. Start with `bottari init --role source` (or receiver).');
    return 1;
  }
  const ctx = await openCloud({ store: V2_STORE });
  if (!ctx.meta) {
    log.error('No bundle in the cloud yet. Start with `bottari init`.');
    return 1;
  }
  const dek = await obtainDek(ctx, { rememberKey });
  await performSync2(ctx, dek, { dryRun, force });
  return 0;
}
