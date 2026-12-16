<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/bottari_logo_dark.svg">
    <img src="docs/assets/bottari_logo_light.svg" alt="BOTTARI" width="440">
  </picture>
</p>

<p align="center"><b>보따리</b> — pack up your CLI environment on one machine<br>
and pick it up on another, through your own Google Drive.</p>

<p align="center"><a href="README.md"><b>English</b></a> · <a href="README.ko.md">한국어</a></p>

---

You set up Claude Code and Codex CLI on your main machine: skills,
instructions, settings, MCP servers. **bottari** carries that environment to
your other machines, so the Linux laptop behaves like the Windows desktop.
It travels as an encrypted bundle on **your own Google Drive**. Only
encrypted data ever leaves your computer.

- **One source, many receivers.** The machine where you build the
  environment is the *source* and publishes it. Every other machine is a
  *receiver* and mirrors it.
- **Only the environment travels.** Sessions, history and project folders
  stay where they were made.
- **Skills travel both ways.** A skill added or removed on any machine is
  added or removed everywhere.
- **End-to-end encrypted.** Forget your password and there is no way in.
  There is no back door.
- **Zero dependencies.** Node.js 22+ and nothing else.

> **Status: v2, in development on the `v2-redesign` branch.** v2 is a
> redesign and does not read 0.1.x bundles; it keeps its own folder
> (`bottari-v2`) on Drive. So far it has run for real between one Windows
> source and one Linux receiver. macOS is untested on v2. Read
> [SECURITY.md](SECURITY.md) before trusting it with anything you cannot lose.
> The last 0.1.x release is on the `main` branch.

## Install

You need **Node.js 22 or newer**, **git** and a **Google account**. Check
Node with `node -v`.

```bash
git clone -b v2-redesign https://github.com/dostevskii/bottari.git
cd bottari
npm link          # makes `bottari` available everywhere
```

- **Windows:** `winget install OpenJS.NodeJS.LTS` if Node is missing.
- **Linux:** if `npm link` fails with `EACCES`, run `sudo npm link`, or skip
  the link and run `node bin/bottari.mjs` in place of `bottari`. A desktop
  keyring (gnome-keyring + libsecret) is recommended; without one, bottari
  keeps the sign-in in a `0600` file and warns.
- **macOS:** `brew install node` if Node is missing.

To update later: `git pull` in the folder. The link follows it.

## First run

**1. On the source** (the machine whose environment you want everywhere):

```
bottari init --role source
```

It signs you in to Google in the browser and asks you to set a password.
**Remember this password.** It locks the whole bundle and cannot be
recovered. Add `--remember-key` to keep the key in the OS credential store
so you are not asked again.

**2. On each receiver:**

```
bottari init --role receiver --dry-run    # look first, changes nothing
bottari init --role receiver
```

It asks for the same password, then makes this machine match the source.
Files it replaces or removes are kept in `~/.bottari/previous`. Skills that
exist only on the receiver are not lost: they go up and reach the source on
its next sync.

**3. Day to day, on any machine:**

```
bottari sync
```

## What travels

| | example | how |
|---|---|---|
| skills | `~/.agents/skills`, Claude Code's own skills folder | as-is, both ways |
| instructions | `CLAUDE.md`, `AGENTS.md`, agents, rules, commands, output styles, keybindings, status line script, Codex rules and hooks | as-is, source to receivers |
| settings | `settings.json`, `settings.local.json`, MCP servers in `~/.claude.json`, Codex `config.toml` | machine-neutral form: paths become placeholders, secrets move to the OS credential store |

What does **not** travel:

- sessions, history and project folders (use git for projects)
- sign-ins (`.credentials.json`, `auth.json`): each machine signs in itself
- plugin files: settings say which plugins are on, and Claude Code installs them
- Codex automations, which are schedules bound to one machine
- desktop app data

An MCP server that only runs on one OS stays off on the others, and sync
says so. A fail-closed scan stops the upload if a file looks like it holds a
credential.

## How a sync decides

| situation | source | receiver |
|---|---|---|
| a file differs | publishes its copy | takes the source's copy |
| a file exists only here | publishes it | removes it (kept in `~/.bottari/previous`) |
| a skill was added here | published | published |
| a skill was removed here | removed everywhere | removed everywhere |
| the same skill changed on both | source wins | source wins |

The cloud keeps the current catalog and the one before it. A sync that would
leave the cloud empty stops before changing anything.

## Reset

```
bottari reset --dry-run     # list what would go, erase nothing
bottari reset
```

`reset` erases the Claude Code, Claude desktop app and Codex/ChatGPT data on
this machine, back to a fresh install. The programs themselves stay. Limit
it with `--claude-code`, `--claude-desktop` or `--gpt`.

- It only runs when a non-empty backup exists on Drive.
- It refuses while those programs are open.
- It warns, asks `y/n`, then asks for the bundle password.
- Erasing is permanent. Sign-ins, sessions and history are gone for good.

The next `bottari sync` after a reset only downloads: the backup comes back
and nothing is published, on a source as well as on a receiver.

## Commands

| | |
|---|---|
| `bottari init [--role source\|receiver]` | first run: give this machine its role and sync (`--dry-run` to preview) |
| `bottari sync` | synchronize (`--dry-run` to preview) |
| `bottari reset` | erase the tool environments back to a fresh install |
| `bottari secrets set <name>` | fill a token that was split out of a settings file (tokens do not travel) |
| `bottari login` / `logout` | sign in / out of Google Drive |

Every command answers `--help`. An option a command does not know is
refused rather than ignored.

The other commands in `--help` (`status`, `restore`, `generations`, `prune`,
`resolve`, `projects`, `tools`, `secrets sync`, `doctor`, `mcp`) are from
0.1.x. They still act on the old 0.1.x bundle, not on v2, and are being
removed or rebuilt.

## Google account

The build embeds an OAuth client scoped to `drive.file`: it only ever sees
files this app created, never the rest of your Drive. Any Google account can
sign in. Because the app is not through Google's verification (which
`drive.file` does not require), the browser shows an "unverified app" notice
once; **Advanced → continue** proceeds.

As with any installed app, the embedded client is not a secret (RFC 8252
§8.5). It identifies bottari, not you. If you fork and redistribute,
register your own client and set `BOTTARI_CLIENT_ID` / `BOTTARI_CLIENT_SECRET`.

## Security

Encryption design and threat model: [SECURITY.md](SECURITY.md).
The sync model is defined in [docs/SYNC-MODEL.md](docs/SYNC-MODEL.md).

## License

GPL-3.0-only · Copyright (C) 2026 JUNG HWANGBO &lt;dostevskii@gmail.com&gt;
