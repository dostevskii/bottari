<div align="center">

# bottari

**your CLI world, packed and carried between machines**

Skills, settings, session history and project folders for Claude Code and Codex CLI —
encrypted on your computer, kept in step through your own Google Drive.

**[▶ Get started](#getting-started)**

</div>

---

![bottari — a second machine previews a sync, then runs it](docs/screenshots/sync.png)

## What is bottari?

*Bottari* (보따리) is the Korean word for a cloth bundle you wrap your things in and carry.
This one holds your Claude Code and Codex CLI setup. Run `bottari init` on the machine that has
the most, run it again on the others, and from then on `bottari sync` keeps them in step. What
exists on only one side is always kept, and you are asked only when the same file changed on two
machines.

Everything is encrypted before it leaves the computer, and the bundle lives in your own Google
Drive; there is no bottari server. Each sync that uploads something becomes a new generation you
can go back to. The program is plain Node.js with no npm dependencies.

## Screenshots

| Conflict — both sides changed the same file | Sign-in — the page the browser lands on |
| --- | --- |
| ![Conflict prompt](docs/screenshots/conflict.png) | ![Signed in](docs/screenshots/signed-in.png) |

The terminal text is real program output, made with sample files and a simulated Drive; the
colors were added for the picture.

## Features

- **Union merge** — a file that exists on one side is kept. Deleting a file locally does not
  delete it elsewhere; it comes back on the next sync
- **Asks only about real forks** — the prompt shows which generation the cloud version is, whether
  this machine or another one wrote it, and the first lines that differ. Keep yours, keep the
  cloud's, or keep both
- **Generations** — `bottari restore --generation N` brings files back to an earlier state, and
  `bottari prune --keep N` reclaims the space of old ones
- **End-to-end encryption** — AES-256-GCM, with a key locked by your password through scrypt
  (N = 2¹⁷). File names on Drive are HMACs, so they do not show what you have
- **Settings that fit each machine** — home paths become placeholders and inline tokens move to
  the OS credential store before a settings file is shared
- **Upload stops on a credential** — skills and settings are scanned first, and one hit halts the
  whole upload. Credential files such as `.credentials.json` and `auth.json` never sync
- **Large sessions** — history travels in 8 MB chunks, so a session that grew sends only the
  chunks that changed. Appended `.jsonl` files merge without a question
- **Claude Desktop extension** — an MCP server with 7 tools: status, sync, conflict diff, conflict
  answers, generations, projects and restore

## Controls

There is no control panel — everything is a `bottari` command:

| Input | Result |
| --- | --- |
| `bottari init` | First run: sign in, set or enter the password, upload or merge |
| `bottari sync` | Synchronize (`--dry-run` previews) |
| `bottari status` | Show what would go up or down; changes nothing |
| `bottari resolve` | Answer the conflicts a sync left open; the next sync applies them |
| `bottari generations` | List the versions in the cloud |
| `bottari restore --generation N` | Bring files back to version N (`--dry-run` previews) |
| `bottari prune --keep N` | Drop all but the newest N versions |
| `bottari projects add <path>` | Add a project folder to the sync |
| `bottari tools capture` / `show` | Record the installed tools / compare machines |
| `bottari secrets set <name>` | Fill in a secret that was split out of a settings file |
| `bottari secrets sync --enable` | Carry those secrets in the bundle too (off by default) |
| `bottari doctor` | Check the environment and the cloud store |
| `bottari login` / `logout` | Sign in to / out of Google Drive |
| `bottari mcp` | Run as an MCP server |

Every command answers `--help` and refuses an option it does not know.

## How a sync decides

Each file has three versions: what the last sync agreed on (*base*), what is on this machine
(*local*) and what is in the cloud (*remote*).

| Situation | Result |
| --- | --- |
| New or changed only here | Goes up |
| New or changed only in the cloud | Comes down |
| Same content on both sides | Nothing |
| Deleted here | Comes back from the cloud |
| Changed differently on both sides | Asks you |

- **Conflicts do not block the rest** — everything else is committed. With no terminal to ask at,
  the conflict is left for `bottari resolve` and the command exits with code 2
- **Two machines at once** — after uploading, bottari reads the cloud's current version again. If
  another machine got there first, it merges on top of that
- **A file edited during the sync** — it is not uploaded in that run; it waits for the next one

| What syncs | Examples | How |
| --- | --- | --- |
| Assets | skills, `CLAUDE.md`, `AGENTS.md`, Codex rules and hooks | Byte for byte |
| Settings | `settings.json`, `.claude.json`, `config.toml` | Machine-neutral form |
| Session history | conversation `.jsonl` files | 8 MB chunks |
| Projects | folders you register | Shared by name, own path on each machine |

`node_modules`, `.git`, `dist`, `build`, caches and logs are left out. The full decision table is
in [docs/SYNC-MODEL.md](docs/SYNC-MODEL.md) (Korean).

## Tech stack

- [Node.js](https://nodejs.org) 20+ — no npm dependencies
- [Google Drive API](https://developers.google.com/workspace/drive/api) with the `drive.file`
  scope — bottari sees only the files it created
- `node:crypto` — AES-256-GCM, scrypt, HKDF, HMAC-SHA-256
- Secret storage — Windows DPAPI, macOS Keychain, Linux libsecret
- [Model Context Protocol](https://modelcontextprotocol.io) — the Claude Desktop extension
- `node --test` — 136 tests
- [Inter](https://rsms.me/inter/) (SIL OFL 1.1), embedded in the sign-in page

## Project structure

```
bin/bottari.mjs      # Entry point
src/
├── cli/             # One file per command, prompts
├── core/            # Merge decisions, sync pipeline, generations, restore
├── crypto/          # Key wrapping and the encrypted file format
├── drive/           # Google Drive requests and file operations
├── auth/            # Google sign-in and its result pages
├── keychain/        # DPAPI, Keychain, libsecret, file fallback
├── transform/       # Settings to and from the machine-neutral form
├── scan/            # Credential scan, installed-tool list
├── paths/           # What syncs, where it lives, placeholders
├── model/           # Manifest, config and state files
├── mcp/             # MCP server and its tools
└── util/            # Files, hashing, gzip, logging, progress
scripts/             # Extension build, personal-information check
test/                # node --test
docs/                # Sync model, handover notes, screenshots
```

Each machine keeps its own state in `~/.bottari`; what is shared lives in the `bottari` folder on
Drive.

## Getting started

You need Node.js 20 or newer (`node -v`) and a Google account.

```bash
git clone https://github.com/dostevskii/bottari.git
cd bottari
npm link                        # makes `bottari` available everywhere
```

Start on the machine that has the most data, then run the same command on the others:

```bash
bottari init --remember-key     # sign in, choose or enter the password, sync
bottari sync                    # from then on
```

**Remember the password.** It locks the whole bundle and cannot be recovered. `--remember-key`
keeps the key in the OS credential store, so you are not asked again and the Claude Desktop
extension can work.

Google may show an "unverified app" notice once; choose **Advanced → continue**.

Claude Desktop extension:

```bash
npm run mcpb                    # builds dist/bottari.mcpb
```

Drag the file into **Settings → Extensions**, then ask Claude to "check my bottari status".

Development:

```bash
npm test                        # test suite
npm run pii                     # personal-information check
```

## Known limitations

- Deletions do not travel. To remove a file for good, there is no command yet
- A forgotten password cannot be reset, unless a machine still has the key from `--remember-key`
- A file changed on this machine during a sync can still be overwritten by a download in that run
- A credential inside session history does not stop the upload; bottari warns, and the history is
  uploaded encrypted
- On Linux with `secret-tool` 0.21.7 the keyring is not detected, and secrets go into a plaintext
  file readable only by you (mode 0600); bottari warns when this happens
- On macOS a secret being stored is briefly visible in the process list
- The design documents are in Korean

Read [SECURITY.md](SECURITY.md) (Korean) before trusting it with anything you cannot lose.

---

# 한국어

## bottari란?

**보따리**에 담는 것은 Claude Code와 Codex CLI 환경입니다. 데이터가 가장 많은 컴퓨터에서
`bottari init`을 실행하고 다른 컴퓨터에서도 한 번씩 실행하면, 그 뒤로는 `bottari sync`가 모두를
맞춥니다. 한쪽에만 있는 것은 항상 보존하고, 같은 파일이 두 컴퓨터에서 다르게 바뀌었을 때만
묻습니다.

모든 데이터는 컴퓨터를 떠나기 전에 암호화되고, 보따리는 사용자 본인의 Google Drive에 저장됩니다.
bottari 서버는 없습니다. 올린 것이 있는 동기화마다 되돌아갈 수 있는 새 세대가 생깁니다.
npm 의존성이 없는 순수 Node.js 프로그램입니다.

## 스크린샷

| 충돌 — 양쪽이 같은 파일을 고쳤을 때 | 로그인 — 브라우저에 뜨는 완료 화면 |
| --- | --- |
| ![충돌 질문](docs/screenshots/conflict.png) | ![로그인 완료](docs/screenshots/signed-in.png) |

터미널 글자는 예시 파일과 가상 Drive로 프로그램을 실제로 돌려 얻은 출력입니다. 색은 그림을 위해
입혔습니다.

## 기능

- **합집합 병합** — 한쪽에만 있는 파일은 보존합니다. 한 컴퓨터에서 지워도 다른 곳에서 지워지지
  않으며, 다음 동기화 때 되살아납니다
- **진짜 충돌만 질문** — 클라우드 버전이 몇 세대인지, 이 컴퓨터와 다른 컴퓨터 중 어디서 썼는지,
  처음 달라지는 줄이 무엇인지 보여 줍니다. 내 것, 클라우드 것, 둘 다 중에서 고릅니다
- **세대** — `bottari restore --generation N`으로 이전 상태로 되돌리고,
  `bottari prune --keep N`으로 오래된 세대의 공간을 비웁니다
- **종단 간 암호화** — AES-256-GCM을 쓰고, 열쇠는 scrypt(N = 2¹⁷)를 거친 비밀번호로 잠급니다.
  Drive의 파일 이름은 HMAC이라 무엇을 갖고 있는지 드러나지 않습니다
- **컴퓨터마다 맞는 설정** — 설정 파일을 공유하기 전에 홈 경로는 자리표시자로 바꾸고, 안에 적힌
  토큰은 OS 자격증명 저장소로 옮깁니다
- **자격증명이 보이면 업로드 중단** — 스킬과 설정을 먼저 검사해 하나라도 걸리면 업로드 전체를
  멈춥니다. `.credentials.json`, `auth.json` 같은 자격증명 파일은 동기화하지 않습니다
- **큰 세션** — 기록을 8MB 조각으로 나눠, 세션이 늘어나면 바뀐 조각만 보냅니다. 뒤에 덧붙은
  `.jsonl`은 묻지 않고 합칩니다
- **Claude Desktop 확장** — 도구 7개를 가진 MCP 서버: 상태, 동기화, 충돌 비교, 충돌 답변, 세대,
  프로젝트, 복원

## 조작

별도의 조작 화면은 없습니다. 모든 것이 `bottari` 명령입니다.

| 입력 | 결과 |
| --- | --- |
| `bottari init` | 첫 실행: 로그인, 비밀번호 설정 또는 입력, 업로드 또는 병합 |
| `bottari sync` | 동기화 (`--dry-run`은 미리보기) |
| `bottari status` | 무엇이 오르내릴지 표시, 변경 없음 |
| `bottari resolve` | 남겨 둔 충돌에 답하기. 다음 동기화가 적용 |
| `bottari generations` | 클라우드의 버전 목록 |
| `bottari restore --generation N` | N 버전으로 파일 되돌리기 (`--dry-run`은 미리보기) |
| `bottari prune --keep N` | 최신 N개만 남기고 정리 |
| `bottari projects add <경로>` | 프로젝트 폴더를 동기화에 추가 |
| `bottari tools capture` / `show` | 설치된 도구 기록 / 컴퓨터끼리 비교 |
| `bottari secrets set <이름>` | 설정에서 분리된 비밀값 채우기 |
| `bottari secrets sync --enable` | 그 비밀값도 보따리에 싣기 (기본 꺼짐) |
| `bottari doctor` | 환경과 클라우드 저장소 점검 |
| `bottari login` / `logout` | Google Drive 로그인 / 로그아웃 |
| `bottari mcp` | MCP 서버로 실행 |

모든 명령이 `--help`에 답하고, 모르는 옵션은 거부합니다.

## 동기화가 판단하는 법

파일마다 세 버전을 봅니다. 지난 동기화가 합의한 것(*base*), 이 컴퓨터에 있는 것(*local*),
클라우드에 있는 것(*remote*)입니다.

| 상황 | 결과 |
| --- | --- |
| 여기에서만 새로 생기거나 바뀜 | 올림 |
| 클라우드에서만 새로 생기거나 바뀜 | 내림 |
| 양쪽 내용이 같음 | 없음 |
| 여기에서 지움 | 클라우드에서 되살림 |
| 양쪽이 다르게 바뀜 | 질문 |

- **충돌이 나머지를 막지 않습니다** — 나머지는 그대로 반영합니다. 물어볼 터미널이 없으면
  `bottari resolve`에 남기고 종료 코드 2로 끝납니다
- **두 컴퓨터가 동시에 동기화하면** — 올린 뒤 클라우드의 현재 버전을 다시 읽습니다. 다른 컴퓨터가
  먼저 올렸다면 그 위에서 다시 병합합니다
- **동기화 도중 고친 파일** — 그 실행에서는 올리지 않고 다음 동기화로 미룹니다

| 동기화 대상 | 예 | 방식 |
| --- | --- | --- |
| 자산 | 스킬, `CLAUDE.md`, `AGENTS.md`, Codex 규칙과 훅 | 바이트 그대로 |
| 설정 | `settings.json`, `.claude.json`, `config.toml` | 컴퓨터에 묶이지 않는 형태 |
| 세션 기록 | 대화 `.jsonl` 파일 | 8MB 조각 |
| 프로젝트 | 등록한 폴더 | 이름을 공유하고 경로는 컴퓨터마다 따로 |

`node_modules`, `.git`, `dist`, `build`, 캐시, 로그는 뺍니다. 전체 판정표는
[docs/SYNC-MODEL.md](docs/SYNC-MODEL.md)에 있습니다.

## 기술 스택

- [Node.js](https://nodejs.org) 20 이상 — npm 의존성 없음
- [Google Drive API](https://developers.google.com/workspace/drive/api), `drive.file` 범위 —
  bottari가 만든 파일만 볼 수 있음
- `node:crypto` — AES-256-GCM, scrypt, HKDF, HMAC-SHA-256
- 비밀값 저장 — Windows DPAPI, macOS Keychain, Linux libsecret
- [Model Context Protocol](https://modelcontextprotocol.io) — Claude Desktop 확장
- `node --test` — 테스트 136개
- [Inter](https://rsms.me/inter/) (SIL OFL 1.1) — 로그인 화면에 내장

## 프로젝트 구조

```
bin/bottari.mjs      # 시작점
src/
├── cli/             # 명령마다 파일 하나, 질문
├── core/            # 병합 판정, 동기화 과정, 세대, 복원
├── crypto/          # 열쇠 봉인, 암호화 파일 형식
├── drive/           # Google Drive 요청과 파일 작업
├── auth/            # Google 로그인과 결과 화면
├── keychain/        # DPAPI, Keychain, libsecret, 파일 대체 저장
├── transform/       # 설정을 공유 형태로 바꾸고 되돌리기
├── scan/            # 자격증명 검사, 설치된 도구 목록
├── paths/           # 동기화 대상, 위치, 자리표시자
├── model/           # 목록, 설정, 상태 파일
├── mcp/             # MCP 서버와 도구
└── util/            # 파일, 해시, gzip, 로그, 진행 표시
scripts/             # 확장 빌드, 개인정보 검사
test/                # node --test
docs/                # 동기화 모델, 인수인계 문서, 스크린샷
```

컴퓨터마다의 상태는 `~/.bottari`에, 공유하는 것은 Drive의 `bottari` 폴더에 있습니다.

## 시작하기

Node.js 20 이상(`node -v`)과 Google 계정이 필요합니다.

```bash
git clone https://github.com/dostevskii/bottari.git
cd bottari
npm link                        # 어디서나 `bottari` 명령을 쓸 수 있게 함
```

데이터가 가장 많은 컴퓨터에서 시작하고, 다른 컴퓨터에서도 같은 명령을 실행합니다.

```bash
bottari init --remember-key     # 로그인, 비밀번호 설정 또는 입력, 동기화
bottari sync                    # 그 뒤로는 이것만
```

**비밀번호를 꼭 기억하세요.** 보따리 전체를 잠그는 비밀번호이며 복구할 수 없습니다.
`--remember-key`는 열쇠를 OS 자격증명 저장소에 보관합니다. 그러면 다시 묻지 않고, Claude Desktop
확장도 동작합니다.

Google이 "확인되지 않은 앱" 안내를 한 번 띄울 수 있습니다. **고급 → 계속**을 누르면 됩니다.

Claude Desktop 확장:

```bash
npm run mcpb                    # dist/bottari.mcpb 생성
```

만든 파일을 **설정 → 확장**에 끌어다 놓고, Claude에게 "bottari 상태 확인해 줘"라고 말하면 됩니다.

개발:

```bash
npm test                        # 테스트
npm run pii                     # 개인정보 검사
```

## 알려진 제한

- 삭제는 전파되지 않습니다. 파일을 모든 곳에서 완전히 지우는 명령은 아직 없습니다
- 잊은 비밀번호는 재설정할 수 없습니다. `--remember-key`로 열쇠를 보관한 컴퓨터가 남아 있을 때만
  예외입니다
- 동기화 도중 이 컴퓨터에서 고친 파일을 그 실행의 내려받기가 덮어쓸 수 있습니다
- 세션 기록 안에 든 자격증명은 업로드를 막지 않고 경고만 합니다. 기록은 암호화되어 올라갑니다
- `secret-tool` 0.21.7을 쓰는 Linux에서는 키링을 찾지 못해, 비밀값이 본인만 읽을 수 있는 평문
  파일(권한 0600)에 저장됩니다. 이때 bottari가 경고합니다
- macOS에서는 비밀값을 저장하는 동안 값이 프로세스 목록에 잠깐 보입니다
- 설계 문서는 한국어로만 있습니다

잃으면 안 되는 것을 맡기기 전에 [SECURITY.md](SECURITY.md)를 읽어 보세요.

---

<div align="center">

© 2026 FRAMEWORKS · producer@frwks.studio · Licensed under [GPL-3.0-only](LICENSE)

</div>
