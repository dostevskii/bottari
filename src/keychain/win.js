// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 John HB <producer@frwks.studio>
//
// Windows secret storage: DPAPI, driven through PowerShell. cmdkey can
// write Credential Manager entries but cannot read them back, so DPAPI it
// is — same user-account protection, and the ciphertext lives in a bottari
// file. The script goes in via -EncodedCommand (UTF-16LE base64), which
// sidesteps both quoting and the PowerShell 5.1 BOM trap: no .ps1 file
// ever exists. The value itself goes in on stdin, never argv: a command
// line is readable by other processes and can end up in audit logs.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { homeDir } from '../util/fs.js';
import { atomicWrite } from '../util/fs.js';

const VAULT = () => path.join(homeDir(), '.bottari', 'vault.win.json');

// secret: true means stdin carries the value in the clear — replace such a
// failure's message with a fixed one, so nothing PowerShell says about its
// input can propagate.
function ps(script, input, { secret = false } = {}) {
  // progress records leak to stderr as CLIXML noise otherwise
  const encoded = Buffer.from(`$ProgressPreference='SilentlyContinue'; ${script}`, 'utf16le').toString('base64');
  try {
    return execFileSync('powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { input, encoding: 'utf8', windowsHide: true }).trim();
  } catch (e) {
    if (secret) throw new Error('Windows credential store (DPAPI) write failed.');
    throw e;
  }
}

function dpapi(op, b64) {
  return ps(
    'Add-Type -AssemblyName System.Security; ' +
    '[Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::' +
    `${op}([Convert]::FromBase64String([Console]::In.ReadToEnd()), $null, 'CurrentUser'))`,
    b64,
    { secret: op === 'Protect' },
  );
}

function readVault() {
  try { return JSON.parse(fs.readFileSync(VAULT(), 'utf8')); }
  catch { return {}; }
}

export function set(name, value) {
  const vault = readVault();
  vault[name] = dpapi('Protect', Buffer.from(value, 'utf8').toString('base64'));
  atomicWrite(VAULT(), JSON.stringify(vault, null, 2) + '\n');
}

export function get(name) {
  const enc = readVault()[name];
  if (!enc) return null;
  return Buffer.from(dpapi('Unprotect', enc), 'base64').toString('utf8');
}

export function remove(name) {
  const vault = readVault();
  if (!(name in vault)) return;
  delete vault[name];
  atomicWrite(VAULT(), JSON.stringify(vault, null, 2) + '\n');
}

export const label = 'Windows DPAPI (bound to this user account)';
