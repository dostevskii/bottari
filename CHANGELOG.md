# Changelog

All notable changes to this project are documented here. This project
follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

Catching up with three months of Claude Code, Codex and MCP changes.

### Fixed

- Codex now compresses a session that has been cold for a week
  (`X.jsonl` → `X.jsonl.zst`) and removes the plain file. bottari used to
  bring every removed file back and upload the compressed one beside it,
  leaving each session twice on every machine. Inside the Codex session
  folders the form Codex removed is no longer restored while the other
  form is present and the cloud copy has not changed. This is the one
  exception to "deletions never propagate"; see `docs/SYNC-MODEL.md`.
- The same session compressed on two machines no longer ends in a
  conflict prompt: the contents are compared, not the compressed bytes.
- Skills written straight into `~/.claude/skills` or `~/.codex/skills`
  never left the machine. A sync now copies them into `~/.agents/skills`
  first (never over an existing skill; `synced`, `.system` and `.trash`
  are left alone).
- The MCP server answered `initialize` with whatever version the client
  asked for, including ones it does not speak.
- The secret scanner missed GitHub fine-grained tokens (`github_pat_`),
  Hugging Face tokens, Google access tokens and AWS access key ids.

### Added

- Claude Code's user-level `agents`, `rules`, `commands`,
  `output-styles` and `keybindings.json` are synced.
- The MCP server also speaks the stateless 2026-07-28 revision
  (`server/discover`, per-request `_meta`), next to the handshake
  revisions it spoke before.
- After a sync, a warning when another machine runs a different Claude
  Code version: an older one can skip a `settings.json` a newer one
  wrote. Each machine's tool record is now kept current by `sync`.

### Changed

- Node.js 22 or newer is required. Node 20 reached end of life in
  April 2026.

## [0.1.1] — 2026-09-11

Fixes for a sync that overlapped with an editor rewriting a config
(the incident is written up in `docs/ISSUE_mid-sync-local-change_v1.md`).

### Fixed

- A sync that lost the commit race no longer mistakes this machine's own
  work in the new HEAD for another machine's edit: a file that changed
  meanwhile becomes a follow-up upload, not a "conflict with the cloud".
- A file that changes after the scan is neither catalogued nor asked
  about in that sync. It is deferred to the next one with a warning, and
  its base does not move — the rule large files already followed, which
  also no longer lets base slide onto the cloud's version after an
  unapplied resolution.
- Two bottari processes on one machine can no longer sync at the same
  time: the lock carries a per-process token, and a release never
  removes a lock this process does not hold.
- `bottari sync --help` used to run a real sync. Every command now
  answers `--help`/`-h`, and an option a command does not know is
  refused instead of ignored.
- With no terminal to ask at, a conflict no longer kills the sync after
  the upload: it is recorded for `bottari resolve` and the run exits 2.

### Added

- `bottari resolve` — answer the conflicts a sync left open (no terminal
  at the time, or the desktop app). The next sync applies the answers.
- The conflict prompt states which generation the cloud version is, who
  wrote it and how long ago, when the local file was modified relative
  to the start of the sync, and the first lines that differ.

## [0.1.0] — 2026-08-27

First release. Running daily across Windows 11, Arch Linux and macOS.

### The sync model

- **Union merge, no deletion.** Anything present on one side is always
  kept. You are asked only when the same file changed on two machines,
  and a deleted file returns rather than propagating the deletion.
- **Generations.** Every sync commits a new generation; `bottari restore
  --generation N` brings any earlier state back. `prune` reclaims space.
- **Content-addressed storage.** Identical content is stored and
  transferred once, however many generations reference it.

### What syncs

- Skills, `CLAUDE.md`, `AGENTS.md`, hooks and other assets, byte for byte.
- Settings (`settings.json`, `config.toml`, MCP server definitions) in a
  machine-neutral form: paths become placeholders, secrets move to the OS
  credential store, and OS-specific entries stay on the machine that owns
  them.
- Session history in 8 MB chunks, so an append re-uploads one chunk;
  append-only transcripts merge themselves.
- Project folders you register, shared by name with a per-machine path.
- A per-machine record of installed tools, for `bottari tools show`.

### Security

- End-to-end encrypted: AES-256-GCM under a key wrapped by scrypt from
  your password. The cloud holds one plaintext file — the encryption
  parameters and that wrapped key.
- Object names are HMACs of the content hash, so the store leaks no
  fingerprints of what it holds.
- Credential files never leave the machine, and a fail-closed scan blocks
  credential-shaped content before any upload.
- MCP token syncing is available but **off by default**
  (`bottari secrets sync --enable`); bottari's own sign-in and data key
  are never included.

### Interfaces

- CLI: `init`, `sync`, `status`, `restore`, `generations`, `doctor`,
  `prune`, `projects`, `tools`, `secrets`, `login`, `logout`.
- MCP server for the Claude desktop app, shipped as a one-click `.mcpb`
  bundle: status, sync, conflict inspection and resolution, generation
  listing and restore.

### Requirements

Node.js 20 or newer, and a Google account. No other dependencies.
