// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// The whole v2 decision, as one pure function. Outside the skills folder
// the role decides: the source publishes, a receiver mirrors. Inside it a
// skill is a unit whose arrival and removal travel both ways — the list
// of skill names this machine agreed on last time is what tells "added
// over there" from "removed here".

const SKILLS = 'agents/skills/';

export function skillOf(logical) {
  if (!logical.startsWith(SKILLS)) return null;
  const rest = logical.slice(SKILLS.length);
  const i = rest.indexOf('/');
  return i > 0 ? rest.slice(0, i) : null;
}

const skillNames = (hashes) => new Set(Object.keys(hashes).map(skillOf).filter(Boolean));

// local, remote: {logical: hash}. dirs: logical folders a receiver mirrors
// (a lone file the source lacks is never deleted on a receiver).
// -> { upload, download, removeLocal, removeRemote, skills } — skills is
// the name list to remember once the plan has been applied.
export function planSync({ role, local, remote, lastSkills = [], dirs = [] }) {
  const source = role === 'source';
  const last = new Set(lastSkills);
  const here = skillNames(local);
  const there = skillNames(remote);
  const mirrored = (p) => dirs.some((d) => p.startsWith(d + '/'));
  const plan = { upload: [], download: [], removeLocal: [], removeRemote: [] };

  for (const p of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    if (local[p] === remote[p]) continue;
    const s = skillOf(p);
    if (s && here.has(s) !== there.has(s)) {
      // the skill exists on one side only: known before means removed
      const added = !last.has(s);
      if (here.has(s)) (added ? plan.upload : plan.removeLocal).push(p);
      else (added ? plan.download : plan.removeRemote).push(p);
    } else if (source) {
      (local[p] != null ? plan.upload : plan.removeRemote).push(p);
    } else if (remote[p] != null) {
      plan.download.push(p);
    } else if (mirrored(p)) {
      plan.removeLocal.push(p);
    }
  }
  const skills = [...new Set([...here, ...there])]
    .filter((s) => (here.has(s) && there.has(s)) || !last.has(s))
    .sort();
  return { ...plan, skills };
}
