# Changelog

All notable changes to this project are documented here. This project
follows [Semantic Versioning](https://semver.org/).

## [Unreleased] — v2 (`v2-redesign` branch)

A redesign. One idea is kept: the CLI environment made on one machine is
picked up as-is on another. v2 does not read 0.1.x bundles and keeps its own
folder (`bottari-v2`) and key on Drive. The model is in `docs/SYNC-MODEL.md`.

### Changed

- **Roles replace merging.** A machine is a *source* (publishes) or a
  *receiver* (mirrors), chosen once with `bottari init --role`. There is no
  three-way merge and no conflict prompt.
- **Deletions travel.** What the source removes is removed from the cloud
  and from receivers. A receiver keeps what a sync replaced or removed in
  `~/.bottari/previous`, one run deep.
- **Skills travel both ways.** A skill added or removed on any machine is
  added or removed everywhere. The same skill changed on both: source wins.
- The cloud keeps the current catalog and the one before it, not a chain of
  generations.

### Added

- `bottari init --dry-run`: see what a machine would take on before it
  commits to a role.
- `bottari reset`: erase the Claude Code, Claude desktop app and
  Codex/ChatGPT data back to a fresh install (`--claude-code`,
  `--claude-desktop`, `--gpt`, `--dry-run`). It needs a non-empty backup
  on Drive, refuses while those programs run, warns, asks y/n and asks for
  the password.
- After a reset the next sync only downloads, on a source too. A sync that
  would leave the cloud empty stops before changing anything.
- Progress bars for upload and download.
- A catalog path that points outside its folder is refused.

### Removed from the sync

- Session history, project folders and Codex automations no longer travel.
- Secret syncing (`secrets sync`) is not part of a v2 sync; tokens stay on
  the machine that holds them.

### Fixed

- **A settings file a receiver was given is no longer downloaded on every
  run.** Rendered for the receiving machine, it packed back into other
  bytes than the cloud holds, so each sync fetched it again and replaced
  the one-run-deep backup. The machine now remembers what it wrote.
- **A hook command's script path arrives whole.** A Windows path quoted
  inside a command is escaped twice in JSON; only the home part was
  rewritten, and the hook silently did nothing on Linux.
- **Codex `config.toml`: machine-only parts stay home.** `[projects.…]`
  trust entries, marketplaces whose source is a `\\?\` path, and the
  plugins enabled from those no longer travel.
- **An MCP server kept on its machine is named on the others.** The
- Three switches Claude Code keeps in `~/.claude.json` (`showSpinnerTree`, `autoConnectIde`, `diffSidebarOpen`) now travel, so what is off on the source is off on a receiver.
  receiver says which servers it did not get instead of staying silent.

- The secret scanner stopped an upload on `"Authorization": "Bearer
  ${MY_TOKEN}"`. A value that only names an environment variable is not a
  credential.
- On Linux a working keyring was never used. bottari probed it with
  `secret-tool --version`, which 0.21.7 does not have, so every keyring
  looked absent and secrets went into `~/.bottari/vault.plain.json`. The
  keyring is now asked directly, and values already in that file move into
  the keyring on the next run; the file is then removed. 0.1.x (the `main`
  branch) still has the old probe.
- On Windows a secret being stored was briefly part of the PowerShell command
  line, base64-encoded, where other processes and audit logs could see it. It
  now goes in on stdin, which also lifts the length limit a command line put
  on a value. Release 0.1.1 still has the old call; `main` has the fix.

### Known issues

- `status`, `restore`, `generations`, `prune`, `resolve`, `projects`,
  `secrets sync`, `doctor` and `mcp` still act on the 0.1.x bundle.

### Before the redesign

Catching up with three months of Claude Code, Codex and MCP changes. The
session and MCP-server items below concern 0.1.x code paths that a v2 sync
no longer uses.

#### Fixed

- Codex now compresses a session that has been cold for a week
  (`X.jsonl` → `X.jsonl.zst`) and removes the plain file. bottari used to
  bring every removed file back and upload the compressed one beside it,
  leaving each session twice on every machine. Inside the Codex session
  folders the form Codex removed is no longer restored while the other
  form is present and the cloud copy has not changed. This is the one
  exception to "deletions never propagate"; see `docs/SYNC-MODEL-0.1.md`.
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

#### Added

- Claude Code's user-level `agents`, `rules`, `commands`,
  `output-styles` and `keybindings.json` are synced.
- The MCP server also speaks the stateless 2026-07-28 revision
  (`server/discover`, per-request `_meta`), next to the handshake
  revisions it spoke before.
- After a sync, a warning when another machine runs a different Claude
  Code version: an older one can skip a `settings.json` a newer one
  wrote. Each machine's tool record is now kept current by `sync`.

#### Changed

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
