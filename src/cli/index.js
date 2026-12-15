// SPDX-License-Identifier: GPL-3.0-only
// Copyright (C) 2026 JUNG HWANGBO <dostevskii@gmail.com>
//
// Command router. Commands register here as they are implemented; the map
// stays the single source of what the CLI can do.

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pkg = require('../../package.json');

// name -> { summary, usage, options, load: () => import(...) }
// usage answers --help; options is every flag the command understands.
// Anything else is refused before the command loads, so a misspelt option
// can never run the very sync it was meant to modify.
const COMMANDS = new Map([
  ['init', {
    summary: 'first run: gives this machine its role (source publishes, receiver mirrors) and syncs',
    usage: 'bottari init [--role source|receiver] [--dry-run] [--remember-key]',
    options: ['--role', '--dry-run', '--remember-key'],
    load: () => import('./init.js'),
  }],
  ['sync', {
    summary: 'synchronize the environment (--dry-run to preview, --remember-key)',
    usage: 'bottari sync [--dry-run] [--remember-key] [--force-unlock] [--allow-finding <fingerprint>]',
    options: ['--dry-run', '--remember-key', '--force-unlock', '--allow-finding'],
    load: () => import('./sync.js'),
  }],
  ['reset', {
    summary: 'erase the Claude Code, Claude desktop and GPT environments back to a fresh install (asks y/n and the password)',
    usage: 'bottari reset [--claude-code] [--claude-desktop] [--gpt] [--dry-run]',
    options: ['--claude-code', '--claude-desktop', '--gpt', '--dry-run'],
    load: () => import('./reset.js'),
  }],
  ['resolve', {
    summary: 'answer the conflicts a sync left open (no terminal to ask at, or the desktop app)',
    usage: 'bottari resolve',
    options: [],
    load: () => import('./resolve.js'),
  }],
  ['status', {
    summary: 'preview what would go up or down (changes nothing)',
    usage: 'bottari status',
    options: [],
    load: () => import('./status.js'),
  }],
  ['generations', {
    summary: 'list the generations in the cloud',
    usage: 'bottari generations',
    options: [],
    load: () => import('./status.js').then((m) => ({ default: m.generations })),
  }],
  ['restore', {
    summary: 'bring files back to an earlier generation (--generation N [--path p] [--dry-run] [--force])',
    usage: 'bottari restore --generation N [--path prefix] [--dry-run] [--force]',
    options: ['--generation', '--path', '--dry-run', '--force'],
    load: () => import('./restore.js'),
  }],
  ['doctor', {
    summary: 'diagnose the environment and store integrity',
    usage: 'bottari doctor',
    options: [],
    load: () => import('./doctor.js'),
  }],
  ['prune', {
    summary: 'reclaim space by dropping old generations (--keep N [--yes])',
    usage: 'bottari prune --keep N [--yes]',
    options: ['--keep', '--yes'],
    load: () => import('./prune.js'),
  }],
  ['projects', {
    summary: 'register project folders for sync (list / add <path> / remove <name>)',
    usage: 'bottari projects [list | add <path> [--name name] | remove <name>]',
    options: ['--name'],
    load: () => import('./projects.js'),
  }],
  ['tools', {
    summary: 'record installed tools and compare machines (capture / show)',
    usage: 'bottari tools [capture | show]',
    options: [],
    load: () => import('./tools.js'),
  }],
  ['secrets', {
    summary: 'manage secret values kept out of shared configs (list / set <name> / remove <name>)',
    usage: 'bottari secrets [list | set <name> | remove <name> | sync [--enable | --disable]]',
    options: ['--enable', '--disable'],
    load: () => import('./secrets.js'),
  }],
  ['mcp', {
    summary: 'run as an MCP server (for the Claude desktop app)',
    usage: 'bottari mcp',
    options: [],
    load: () => import('./mcp.js'),
  }],
  ['login', {
    summary: 'sign in to Google Drive (the sign-in is kept in the OS credential store)',
    usage: 'bottari login',
    options: [],
    load: () => import('./login.js'),
  }],
  ['logout', {
    summary: 'remove the stored sign-in',
    usage: 'bottari logout',
    options: [],
    load: () => import('./login.js').then((m) => ({ default: m.logout })),
  }],
]);

function printHelp() {
  const lines = [
    `bottari ${pkg.version} — pack up your CLI world and sync it through your own Google Drive.`,
    '',
    'usage: bottari <command> [options]',
    '',
    'commands:',
  ];
  for (const [name, { summary }] of COMMANDS) {
    lines.push(`  ${name.padEnd(12)} ${summary}`);
  }
  lines.push('', 'options: --help  --version');
  process.stdout.write(lines.join('\n') + '\n');
}

export async function run(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    printHelp();
    return 0;
  }
  if (cmd === '--version' || cmd === '-v') {
    process.stdout.write(pkg.version + '\n');
    return 0;
  }
  const entry = COMMANDS.get(cmd);
  if (!entry) {
    process.stderr.write(`unknown command: ${cmd}\n\n`);
    printHelp();
    return 1;
  }
  if (rest.includes('--help') || rest.includes('-h')) {
    process.stdout.write(`usage: ${entry.usage}\n  ${entry.summary}\n`);
    return 0;
  }
  const unknown = rest.filter((a) => a.startsWith('-') && !entry.options.includes(a.split('=')[0]));
  if (unknown.length) {
    process.stderr.write(`unknown option: ${unknown.join(' ')}\nusage: ${entry.usage}\n`);
    return 1;
  }
  const mod = await entry.load();
  return (await mod.default(rest)) ?? 0;
}
