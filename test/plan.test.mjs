// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// The v2 decision table: outside the skills folder the role alone
// decides; inside it a skill's arrival and removal travel both ways.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planSync } from '../src/core/plan.js';

const dirs = ['agents/skills', 'claude/agents'];
const plan = (o) => planSync({ dirs, lastSkills: [], local: {}, remote: {}, ...o });
const S = (name, h = 'h') => ({ [`agents/skills/${name}/SKILL.md`]: h });

test('source: a differing or new file goes up, a file gone here leaves the cloud', () => {
  const r = plan({
    role: 'source',
    local: { 'claude/CLAUDE.md': 'new', 'claude/agents/a.md': 'x' },
    remote: { 'claude/CLAUDE.md': 'old', 'claude/agents/gone.md': 'y' },
  });
  assert.deepEqual(r.upload.sort(), ['claude/CLAUDE.md', 'claude/agents/a.md']);
  assert.deepEqual(r.removeRemote, ['claude/agents/gone.md']);
  assert.deepEqual([r.download, r.removeLocal], [[], []]);
});

test('receiver: the cloud wins, and a managed folder is mirrored', () => {
  const r = plan({
    role: 'receiver',
    local: { 'claude/CLAUDE.md': 'mine', 'claude/agents/extra.md': 'x', 'codex/AGENTS.md': 'only-here' },
    remote: { 'claude/CLAUDE.md': 'theirs', 'claude/agents/a.md': 'y' },
  });
  assert.deepEqual(r.download.sort(), ['claude/CLAUDE.md', 'claude/agents/a.md']);
  // a single file the source does not have is left alone; a folder is a mirror
  assert.deepEqual(r.removeLocal, ['claude/agents/extra.md']);
  assert.deepEqual([r.upload, r.removeRemote], [[], []]);
});

for (const role of ['source', 'receiver']) {
  test(`${role}: a skill added here goes up`, () => {
    const r = plan({ role, local: S('new') });
    assert.deepEqual(r.upload, ['agents/skills/new/SKILL.md']);
    assert.deepEqual(r.skills, ['new']);
  });
  test(`${role}: a skill added over there comes down`, () => {
    const r = plan({ role, remote: S('new') });
    assert.deepEqual(r.download, ['agents/skills/new/SKILL.md']);
    assert.deepEqual(r.skills, ['new']);
  });
  test(`${role}: a skill removed here leaves the cloud`, () => {
    const r = plan({ role, remote: S('old'), lastSkills: ['old'] });
    assert.deepEqual(r.removeRemote, ['agents/skills/old/SKILL.md']);
    assert.deepEqual(r.skills, []);
  });
  test(`${role}: a skill removed over there is removed here`, () => {
    const r = plan({ role, local: S('old'), lastSkills: ['old'] });
    assert.deepEqual(r.removeLocal, ['agents/skills/old/SKILL.md']);
    assert.deepEqual(r.skills, []);
  });
}

test('a skill both sides have: differing content follows the role', () => {
  const o = { local: S('s', 'mine'), remote: S('s', 'theirs'), lastSkills: ['s'] };
  assert.deepEqual(plan({ role: 'source', ...o }).upload, ['agents/skills/s/SKILL.md']);
  assert.deepEqual(plan({ role: 'receiver', ...o }).download, ['agents/skills/s/SKILL.md']);
  // the same name added on both sides is the same case
  assert.deepEqual(plan({ role: 'receiver', ...o, lastSkills: [] }).download, ['agents/skills/s/SKILL.md']);
});

test('agreement plans nothing', () => {
  const r = plan({ role: 'receiver', local: S('s'), remote: S('s'), lastSkills: ['s'] });
  assert.deepEqual([r.upload, r.download, r.removeLocal, r.removeRemote], [[], [], [], []]);
  assert.deepEqual(r.skills, ['s']);
});
