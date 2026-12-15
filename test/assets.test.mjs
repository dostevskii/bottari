// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// What counts as a syncable asset: skills written straight into a tool's
// own folder get adopted into the canonical ~/.agents/skills, Claude
// Code's user-level asset folders are tier A, and a Claude Code version
// gap between machines is called out.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bottari-assets-'));
process.env.BOTTARI_HOME = HOME;

const { test } = await import('node:test');
const { default: assert } = await import('node:assert/strict');
const { adoptSkills } = await import('../src/scan/adopt-skills.js');
const { scanLocal } = await import('../src/core/snapshot.js');
const { tierASources } = await import('../src/paths/mapping.js');
const { versionSkew } = await import('../src/scan/inventory.js');

const write = (rel, text) => {
  const file = path.join(HOME, ...rel.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const read = (rel) => fs.readFileSync(path.join(HOME, ...rel.split('/')), 'utf8');
const exists = (rel) => fs.existsSync(path.join(HOME, ...rel.split('/')));

test('skills that live only in a tool folder are adopted into ~/.agents/skills', () => {
  write('.agents/skills/shared/SKILL.md', 'canonical');
  write('.claude/skills/shared/SKILL.md', 'mirror copy');          // already canonical: untouched
  write('.claude/skills/mine/SKILL.md', 'written in claude');
  write('.claude/skills/mine/ref/notes.md', 'notes');
  write('.claude/skills/synced/account-skill/SKILL.md', 'from claude.ai'); // account sync: not ours
  write('.claude/skills/.trash/old/SKILL.md', 'trash');
  write('.claude/skills/not-a-skill/readme.txt', 'no SKILL.md');
  write('.codex/skills/.system/builtin/SKILL.md', 'bundled with codex');
  write('.codex/skills/mine/SKILL.md', 'codex has one by the same name');
  write('.codex/skills/codex-only/SKILL.md', 'written in codex');

  assert.deepEqual(adoptSkills().sort(), ['codex-only', 'mine']);
  assert.equal(read('.agents/skills/mine/SKILL.md'), 'written in claude', 'claude folder is looked at first');
  assert.equal(read('.agents/skills/mine/ref/notes.md'), 'notes');
  assert.equal(read('.agents/skills/codex-only/SKILL.md'), 'written in codex');
  assert.equal(read('.agents/skills/shared/SKILL.md'), 'canonical', 'an existing canonical skill is never overwritten');
  for (const no of ['synced', '.trash', '.system', 'not-a-skill', 'account-skill', 'builtin']) {
    assert.equal(exists(`.agents/skills/${no}`), false, `${no} must not be adopted`);
  }
  assert.deepEqual(adoptSkills(), [], 'a second run finds nothing left to adopt');
});

test('Claude Code user-level asset folders are tier A', async () => {
  write('.claude/agents/reviewer.md', 'agent');
  write('.claude/rules/style.md', 'rule');
  write('.claude/commands/ship.md', 'command');
  write('.claude/output-styles/terse.md', 'style');
  write('.claude/keybindings.json', '{}');
  const { files } = await scanLocal(tierASources(), {}, { progress: false });
  for (const p of ['claude/agents/reviewer.md', 'claude/rules/style.md', 'claude/commands/ship.md',
    'claude/output-styles/terse.md', 'claude/keybindings.json']) {
    assert.ok(files.has(p), `${p} not scanned`);
  }
});

test('a Claude Code version gap between machines is reported, agreement is silent', () => {
  const inv = (os_, claude) => ({ os: os_, arch: 'x64', tools: { claude } });
  assert.deepEqual(versionSkew(inv('win32', '2.1.347 (Claude Code)'), [inv('linux', '2.1.347 (Claude Code)')]), []);
  assert.deepEqual(versionSkew(inv('win32', '2.1.347 (Claude Code)'), [inv('linux', null)]), [],
    'a machine without Claude Code has no settings to lose');
  const lines = versionSkew(inv('win32', '2.1.347 (Claude Code)'),
    [inv('linux', '2.1.269 (Claude Code)'), inv('darwin', '2.1.347 (Claude Code)')]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /linux.*2\.1\.269/);
});
