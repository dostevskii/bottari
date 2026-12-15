// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// Back to the day of installation: the programs stay, everything they
// have piled up in the home folder goes. Erasing is final, so every gate
// comes first — the programs must be closed, the user says y, the bundle
// password must open the key, and the cloud must hold a backup that is
// not empty. Without a backup to take the environment back from, reset
// does not run.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { openCloud, V2_STORE } from './context.js';
import { ask, askHidden } from './prompt.js';
import { unwrapDek } from '../crypto/keys.js';
import { getManifestById } from '../core/generation.js';
import { parseManifest } from '../model/manifest.js';
import { unseal } from '../crypto/envelope.js';
import { loadState, saveState } from '../model/state.js';
import { homeDir } from '../util/fs.js';
import { log } from '../util/log.js';

const GROUPS = ['claude-code', 'claude-desktop', 'gpt'];

// process names that mean "still open", per group
const PROGRAMS = {
  'claude-code': ['claude'],
  'claude-desktop': ['claude', 'claude-desktop'],
  gpt: ['codex', 'chatgpt'],
};

// Windows Store apps keep their data where only Windows should clear it.
const STORE_APPS = {
  'claude-desktop': ['Claude'],
  gpt: ['OpenAI.Codex', 'OpenAI.ChatGPT-Desktop'],
};

// Every path this command may erase is written out here; nothing is
// taken from a file, an argument or the cloud.
export function resetTargets({ home = homeDir(), platform = process.platform, groups = GROUPS } = {}) {
  const win = platform === 'win32';
  const local = path.join(home, 'AppData', 'Local');
  const has = (g) => groups.includes(g);
  const paths = [];
  if (has('claude-code')) {
    paths.push(path.join(home, '.claude'));
    for (const n of fs.existsSync(home) ? fs.readdirSync(home) : []) {
      if (n === '.claude.json' || n.startsWith('.claude.json.')) paths.push(path.join(home, n));
    }
    paths.push(win ? path.join(local, 'claude-cli-nodejs') : path.join(home, '.cache', 'claude-cli-nodejs'));
  }
  if (has('claude-desktop')) paths.push(win ? path.join(local, 'Claude') : path.join(home, '.config', 'Claude'));
  if (has('gpt')) {
    paths.push(path.join(home, '.codex'));
    if (win) paths.push(path.join(local, 'OpenAI'));
  }
  if (has('claude-code') || has('gpt')) paths.push(path.join(home, '.agents', 'skills'));
  return {
    paths: paths.filter((p) => fs.lstatSync(p, { throwIfNoEntry: false })),
    apps: win ? groups.flatMap((g) => STORE_APPS[g] ?? []) : [],
  };
}

// strictly inside home, never home itself
function inside(home, p) {
  const rel = path.relative(home, p);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function runningPrograms() {
  const out = process.platform === 'win32'
    ? execFileSync('tasklist', ['/FO', 'CSV', '/NH'], { encoding: 'utf8' })
      .split('\n').map((l) => l.split('","')[0].replace(/^"/, ''))
    : execFileSync('ps', ['-eo', 'comm='], { encoding: 'utf8' }).split('\n');
  // ponytail: by process name only — a Claude Code installed through npm
  // runs as `node` and is not seen. Match command lines if that bites.
  return out.map((n) => path.basename(n.trim()).toLowerCase().replace(/\.exe$/, ''));
}

function resetStoreApp(name) {
  execFileSync('powershell', ['-NoProfile', '-Command', `Get-AppxPackage -Name '${name}' | Reset-AppxPackage`], { stdio: 'ignore' });
}

const realIo = { confirm: ask, password: askHidden, running: runningPrograms, resetApp: resetStoreApp };

export async function runReset({
  meta, entryCount = async () => 0, groups = GROUPS, dryRun = false,
  home = homeDir(), platform = process.platform, io = realIo,
}) {
  if (!meta || !(meta.head > 0)) {
    throw new Error('reset runs only when there is sync data in Google Drive. Run `bottari sync` on the source machine first.');
  }
  const { paths, apps } = resetTargets({ home, platform, groups });
  if (!paths.length && !apps.length) {
    log.out('Nothing to reset — none of these environments has data on this machine.');
    return { removed: [], failed: [] };
  }
  log.out(dryRun ? '[preview] reset would erase:' : 'reset will erase:');
  for (const p of paths) log.out(`  ${p}`);
  for (const a of apps) log.out(`  Windows Store app data: ${a} (if installed)`);
  if (dryRun) {
    log.out('(a real run also opens the backup with the password and refuses if it is empty)');
    return { dryRun: true, paths, apps };
  }

  const open = new Set(io.running());
  const busy = [...new Set(groups.flatMap((g) => PROGRAMS[g]))].filter((n) => open.has(n));
  if (busy.length) throw new Error(`Still running: ${busy.join(', ')}. Close them and run reset again. Nothing was erased.`);

  log.out('');
  log.out('* Everything listed above is ERASED FOR GOOD. There is no copy and no undo.');
  log.out('* Sign-ins, sessions, history, settings, skills and plugins all go.');
  if ((await io.confirm('Erase all of it? (y/n) ')).toLowerCase() !== 'y') {
    log.out('Nothing was erased.');
    return { removed: [], failed: [] };
  }
  let dek;
  try {
    dek = unwrapDek(meta.key, await io.password('password: '));
  } catch {
    throw new Error('Wrong password. Nothing was erased.');
  }
  // the backup itself, opened with that key: it must hold files
  if (!((await entryCount(dek)) > 0)) {
    throw new Error('The sync data in Google Drive is empty. reset needs a backup to exist. Nothing was erased.');
  }

  const removed = [];
  const failed = [];
  for (const p of paths) {
    try {
      if (!inside(home, p)) throw new Error('outside the home folder');
      fs.rmSync(p, { recursive: true, force: true });
      removed.push(p);
    } catch (e) {
      failed.push(`${p} — ${e.message}`);
    }
  }
  for (const a of apps) {
    try {
      io.resetApp(a);
      removed.push(`Windows Store app data: ${a}`);
    } catch (e) {
      failed.push(`Windows Store app data: ${a} — ${e.message.split('\n')[0]}`);
    }
  }
  // the next sync must take the backup back, never publish the emptiness
  if (removed.length) saveState({ ...loadState(), afterReset: true });
  log.out('');
  log.out(`reset — erased ${removed.length}, failed ${failed.length}`);
  for (const f of failed) log.warn(`not erased: ${f}`);
  log.out('The next `bottari sync` brings the backup back and publishes nothing.');
  return { removed, failed };
}

export default async function reset(args) {
  const picked = GROUPS.filter((g) => args.includes(`--${g}`));
  log.out('bottari — signing in to Google Drive.');
  const ctx = await openCloud({ store: V2_STORE });
  const r = await runReset({
    meta: ctx.meta, groups: picked.length ? picked : GROUPS,
    entryCount: async (dek) => Object.keys(
      parseManifest(unseal(await getManifestById(ctx.store, ctx.meta.headManifestId), dek).plain).entries,
    ).length,
    dryRun: args.includes('--dry-run'),
  });
  return r.failed?.length ? 1 : 0;
}
