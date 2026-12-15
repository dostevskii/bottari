// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// First run. One question — is this the machine the environment is made
// on (source), or one that takes it over (receiver)? — then a sync.

import { openCloud, obtainDek, V2_STORE } from './context.js';
import { performSync2 } from './sync.js';
import { askChoice } from './prompt.js';
import { loadConfig, saveConfig } from '../model/config.js';
import { log } from '../util/log.js';

export default async function init(args) {
  const rememberKey = args.includes('--remember-key');
  const dryRun = args.includes('--dry-run');
  const arg = args.find((a) => a.startsWith('--role'));
  let role = arg ? (arg.includes('=') ? arg.split('=')[1] : args[args.indexOf(arg) + 1]) : loadConfig().role;
  if (!role) {
    role = { s: 'source', r: 'receiver' }[await askChoice('What is this machine?', [
      { key: 's', label: 'source — the environment is made here and published' },
      { key: 'r', label: 'receiver — this machine takes the source\'s environment over' },
    ])];
  }
  if (role !== 'source' && role !== 'receiver') {
    log.error(`--role must be source or receiver (got: ${role})`);
    return 1;
  }
  log.out('bottari — signing in to Google Drive.');
  const ctx = await openCloud({ store: V2_STORE });
  if (!ctx.meta && role === 'receiver') {
    log.error('Nothing in the cloud yet. Run `bottari init --role source` on the source machine first.');
    return 1;
  }
  if (role === 'receiver') {
    log.out('');
    log.out('This machine will mirror the source: settings and instruction files are');
    log.out('replaced, and files the source does not have are removed from the managed');
    log.out('folders. What is replaced or removed is kept in ~/.bottari/previous.');
  }
  const dek = await obtainDek(ctx, { rememberKey });
  if (dryRun) {
    // a look first: nothing is saved, nothing here or in the cloud changes
    await performSync2(ctx, dek, { dryRun, role });
    return 0;
  }
  saveConfig({ ...loadConfig(), role });
  await performSync2(ctx, dek, {});
  log.out('');
  log.out('From now on, `bottari sync` does all of this in one step.');
  return 0;
}
