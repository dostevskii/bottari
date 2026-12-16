<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/bottari_logo_dark.svg">
    <img src="docs/assets/bottari_logo_light.svg" alt="BOTTARI" width="440">
  </picture>
</p>

<p align="center"><b>보따리</b> — 한 컴퓨터의 CLI 환경을 보따리에 싸서,<br>
내 Google Drive를 거쳐 다른 컴퓨터에서 그대로 이어받습니다.</p>

<p align="center"><a href="README.md">English</a> · <a href="README.ko.md"><b>한국어</b></a></p>

---

주로 쓰는 컴퓨터에 Claude Code와 Codex CLI 환경을 만들어 둡니다. 스킬, 지침,
설정, MCP 서버 같은 것들입니다. **bottari**는 그 환경을 다른 컴퓨터로 옮겨서,
리눅스 노트북이 윈도우 데스크톱과 똑같이 움직이게 합니다. 환경은 **내 Google
Drive**에 암호화된 보따리로 올라갑니다. 클라우드에는 암호화된 데이터만 갑니다.

- **원본 하나, 받는 쪽 여럿.** 환경을 만드는 컴퓨터가 *원본(source)*이고 환경을
  올립니다. 나머지 컴퓨터는 *받는 쪽(receiver)*이고 원본을 그대로 따라갑니다.
- **환경만 옮깁니다.** 세션, 기록, 프로젝트 폴더는 만든 컴퓨터에 그대로 둡니다.
- **스킬은 양쪽으로 갑니다.** 어느 컴퓨터에서 추가하거나 지운 스킬이든 모든
  컴퓨터에서 추가되고 지워집니다.
- **종단 간 암호화.** 비밀번호를 잊으면 여는 방법이 없습니다. 백도어가 없습니다.
- **의존성 0개.** Node.js 22 이상만 있으면 됩니다.

> **상태: v2, `v2-redesign` 브랜치에서 개발 중.** v2는 새로 설계한 버전이라
> 0.1.x 보따리를 읽지 않고, Drive에 자기 폴더(`bottari-v2`)를 따로 씁니다.
> 지금까지 윈도우 원본 한 대와 리눅스 받는 쪽 한 대 사이에서 실제로 돌렸습니다.
> macOS는 v2에서 확인하지 못했습니다. 잃으면 안 되는 것을 맡기기 전에
> [SECURITY.md](SECURITY.md)를 먼저 읽어보시길 권합니다. 마지막 0.1.x 릴리스는
> `main` 브랜치에 있습니다.

## 설치

**Node.js 22 이상**, **git**, **Google 계정**이 필요합니다. Node는 `node -v`로
확인합니다.

```bash
git clone -b v2-redesign https://github.com/dostevskii/bottari.git
cd bottari
npm link          # 어디서든 `bottari` 명령을 쓸 수 있게 합니다
```

- **윈도우:** Node가 없으면 `winget install OpenJS.NodeJS.LTS`.
- **리눅스:** `npm link`가 `EACCES`로 실패하면 `sudo npm link`를 쓰거나, 링크 없이
  `bottari` 자리에 `node bin/bottari.mjs`를 씁니다. 데스크톱 키링(gnome-keyring +
  libsecret)을 권장합니다. 없으면 로그인 정보를 `0600` 파일에 두고 경고합니다.
- **macOS:** Node가 없으면 `brew install node`.

나중에 업데이트할 때는 폴더에서 `git pull`만 하면 됩니다. 링크가 따라갑니다.

## 첫 실행

**1. 원본에서** (이 컴퓨터의 환경을 모든 곳에서 쓰고 싶은 컴퓨터):

```
bottari init --role source
```

브라우저로 Google에 로그인하고 비밀번호를 정하게 합니다. **이 비밀번호를
기억하세요.** 보따리 전체를 잠그며, 잊으면 복구할 수 없습니다.
`--remember-key`를 붙이면 열쇠를 OS 자격 증명 저장소에 두어 다시 묻지 않습니다.

**2. 받는 쪽마다:**

```
bottari init --role receiver --dry-run    # 먼저 보기. 아무것도 바꾸지 않습니다
bottari init --role receiver
```

같은 비밀번호를 묻고, 이 컴퓨터를 원본과 같게 맞춥니다. 바꾸거나 지운 파일은
`~/.bottari/previous`에 남깁니다. 받는 쪽에만 있던 스킬은 사라지지 않습니다.
클라우드로 올라가서 원본이 다음에 싱크할 때 원본에도 들어갑니다.

**3. 평소에는 어느 컴퓨터에서든:**

```
bottari sync
```

## 옮기는 것

| | 예시 | 방식 |
|---|---|---|
| 스킬 | `~/.agents/skills`, Claude Code 자체 스킬 폴더 | 그대로, 양쪽으로 |
| 지침 | `CLAUDE.md`, `AGENTS.md`, agents, rules, commands, output styles, 키 설정, 상태 줄 스크립트, Codex rules와 hooks | 그대로, 원본에서 받는 쪽으로 |
| 설정 | `settings.json`, `settings.local.json`, `~/.claude.json`의 MCP 서버, Codex `config.toml` | 컴퓨터에 묶이지 않는 꼴로. 경로는 자리표시자가 되고, 비밀 값은 OS 자격 증명 저장소로 갑니다 |

옮기지 **않는** 것:

- 세션, 기록, 프로젝트 폴더 (프로젝트는 git으로 옮깁니다)
- 로그인 정보(`.credentials.json`, `auth.json`). 컴퓨터마다 따로 로그인합니다
- 플러그인 파일. 설정에 어떤 플러그인이 켜져 있는지만 가고, 설치는 Claude Code가 합니다
- Codex 자동화. 한 컴퓨터에 묶인 일정입니다
- 데스크톱 앱 데이터

한 OS에서만 도는 MCP 서버는 다른 OS에서 꺼 두고, 싱크가 그 사실을 알립니다.
자격 증명처럼 보이는 내용이 든 파일이 있으면 검사가 올리기를 멈춥니다.

## 싱크가 정하는 방식

| 상황 | 원본 | 받는 쪽 |
|---|---|---|
| 파일이 다르다 | 자기 것을 올린다 | 원본 것을 받는다 |
| 여기에만 있는 파일 | 올린다 | 지운다 (`~/.bottari/previous`에 남김) |
| 여기서 스킬을 추가했다 | 올라간다 | 올라간다 |
| 여기서 스킬을 지웠다 | 모든 곳에서 지워진다 | 모든 곳에서 지워진다 |
| 같은 스킬이 양쪽에서 바뀌었다 | 원본이 이긴다 | 원본이 이긴다 |

클라우드에는 지금 목록과 바로 앞 목록을 둡니다. 클라우드를 빈 상태로 만들
싱크는 아무것도 바꾸기 전에 멈춥니다.

## 초기화

```
bottari reset --dry-run     # 지울 대상만 보여 주고 지우지 않습니다
bottari reset
```

`reset`은 이 컴퓨터의 Claude Code, Claude 데스크톱 앱, Codex/ChatGPT 데이터를
지워 처음 설치한 상태로 돌립니다. 프로그램 자체는 남습니다. `--claude-code`,
`--claude-desktop`, `--gpt`로 범위를 줄일 수 있습니다.

- Drive에 비어 있지 않은 백업이 있을 때만 실행됩니다.
- 해당 프로그램이 열려 있으면 거부합니다.
- 경고를 보여 주고, `y/n`을 묻고, 보따리 비밀번호를 묻습니다.
- 지운 것은 되돌릴 수 없습니다. 로그인, 세션, 기록은 완전히 사라집니다.

초기화한 뒤 처음 하는 `bottari sync`는 내려받기만 합니다. 백업이 돌아오고
아무것도 올리지 않습니다. 원본에서도, 받는 쪽에서도 같습니다.

## 명령어

| | |
|---|---|
| `bottari init [--role source\|receiver]` | 첫 실행. 이 컴퓨터의 역할을 정하고 싱크합니다 (`--dry-run`으로 미리 보기) |
| `bottari sync` | 싱크 (`--dry-run`으로 미리 보기) |
| `bottari reset` | 도구 환경을 처음 설치한 상태로 지웁니다 |
| `bottari secrets set <이름>` | 설정 파일에서 떼어 낸 토큰을 채웁니다 (토큰은 옮기지 않습니다) |
| `bottari login` / `logout` | Google Drive 로그인 / 로그아웃 |

모든 명령은 `--help`에 답합니다. 명령이 모르는 옵션은 무시하지 않고 거부합니다.

`--help`에 나오는 나머지 명령(`status`, `restore`, `generations`, `prune`,
`resolve`, `projects`, `tools`, `secrets sync`, `doctor`, `mcp`)은 0.1.x의 것입니다.
아직 v2가 아니라 예전 0.1.x 보따리에 작동하며, 없애거나 다시 만드는 중입니다.

## Google 계정

빌드에는 `drive.file` 범위의 OAuth 클라이언트가 들어 있습니다. 이 앱이 만든
파일만 볼 수 있고, Drive의 다른 파일은 보지 못합니다. 어떤 Google 계정으로든
로그인할 수 있습니다. 앱이 Google 검증을 거치지 않았기 때문에(`drive.file`은
검증을 요구하지 않습니다) 브라우저가 "확인되지 않은 앱" 안내를 한 번 보여 줍니다.
**고급 → 계속**으로 진행합니다.

설치형 앱이 다 그렇듯 들어 있는 클라이언트는 비밀이 아닙니다(RFC 8252 §8.5).
bottari를 식별할 뿐, 사용자를 식별하지 않습니다. 포크해서 다시 배포한다면 자기
클라이언트를 등록하고 `BOTTARI_CLIENT_ID` / `BOTTARI_CLIENT_SECRET`을 설정하세요.

## 보안

암호화 설계와 위협 모델: [SECURITY.md](SECURITY.md).
싱크 모델의 정의는 [docs/SYNC-MODEL.md](docs/SYNC-MODEL.md)에 있습니다.

## 라이선스

GPL-3.0-only · Copyright (C) 2026 JUNG HWANGBO &lt;dostevskii@gmail.com&gt;
