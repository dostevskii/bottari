// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// Linux secret storage via secret-tool (libsecret). The value goes in on
// stdin, never argv. A box without secret-tool or without a keyring
// daemon is not available(); keychain/index.js then falls back to the
// warned 0600 file store.

import { spawnSync } from 'node:child_process';

const ATTRS = (name) => ['service', 'bottari', 'key', name];

// Asks the keyring itself, with a lookup for a key that is never stored:
// a working keyring answers 0, or 1 with nothing on stderr (not found).
// `secret-tool --version` cannot be the probe — 0.21.7 has no such option
// and exits 2, which made every keyring look absent.
export function available(run = spawnSync) {
  const r = run('secret-tool', ['lookup', ...ATTRS('__probe__')], { encoding: 'utf8' });
  if (r.error) return false;
  return r.status === 0 || (r.status === 1 && !r.stderr?.trim());
}

export function set(name, value) {
  const r = spawnSync('secret-tool',
    ['store', `--label=bottari ${name}`, ...ATTRS(name)],
    { input: value, encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`secret-tool store failed: ${r.stderr?.trim() || 'unknown'}`);
  }
}

export function get(name) {
  const r = spawnSync('secret-tool', ['lookup', ...ATTRS(name)], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  return r.stdout;
}

export function remove(name) {
  spawnSync('secret-tool', ['clear', ...ATTRS(name)]);
}

export const label = 'libsecret (secret-tool)';
