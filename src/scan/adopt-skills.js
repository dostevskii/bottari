// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// Only ~/.agents/skills travels. A skill written straight into a tool's
// own folder would stay on the machine it was written on, so before a
// sync each such skill is copied into the canonical folder — once, never
// over a skill that is already there.
//
// Not adopted: dot-folders (.system holds the skills Codex ships with,
// .trash what was deleted) and ~/.claude/skills/synced, which Claude Code
// fills from the claude.ai account and keeps in step by itself.

import fs from 'node:fs';
import path from 'node:path';
import { homeDir } from '../util/fs.js';

// skip: names never to adopt — v2 passes the skills it already knows, so a
// stale copy in a tool's folder cannot bring a removed skill back.
// -> names of the skills adopted by this call
export function adoptSkills(skip = []) {
  const home = homeDir();
  const canonical = path.join(home, '.agents', 'skills');
  const adopted = [];
  // order decides who wins a shared name: Claude's folder is looked at first
  for (const from of [path.join(home, '.claude', 'skills'), path.join(home, '.codex', 'skills')]) {
    let entries;
    try { entries = fs.readdirSync(from, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      // links are never followed anywhere in bottari; isDirectory() is false for them
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === 'synced' || skip.includes(e.name)) continue;
      if (!fs.existsSync(path.join(from, e.name, 'SKILL.md'))) continue;
      const target = path.join(canonical, e.name);
      if (fs.existsSync(target)) continue;
      fs.cpSync(path.join(from, e.name), target, { recursive: true });
      adopted.push(e.name);
    }
  }
  return adopted;
}
