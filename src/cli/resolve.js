// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// Answer the conflicts a sync could not ask about — no terminal at the
// time, or the desktop app's MCP path. Answers are recorded here and the
// next sync applies them.

import { loadPendingState, setResolution } from '../core/conflicts.js';
import { cliConflict } from './sync.js';
import { log } from '../util/log.js';

export default async function resolve() {
  const state = loadPendingState();
  if (!state.conflicts.length) {
    log.out('No unresolved conflicts.');
    return 0;
  }
  for (const c of state.conflicts) {
    if (state.resolutions[c.id]) {
      log.out(`already answered (${state.resolutions[c.id]}): ${c.path}`);
      continue;
    }
    setResolution(c.id, await cliConflict(c.path, c));
  }
  log.out('');
  log.out('Answers recorded. Run `bottari sync` to apply them.');
  return 0;
}
