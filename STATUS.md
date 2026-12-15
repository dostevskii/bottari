# STATUS

프로젝트 진행 히스토리. **새 항목은 위에 쌓고, 지난 항목은 고치지 않는다** —
그때 무엇이 사실이었는지가 기록의 가치이기 때문이다.

상세한 재개 지침은 `docs/HANDOVER_v4.md`(최신 판)에 있다.

---

## 2026-12-15 · 석 달 치 도구 변화 따라잡기 (미릴리스)

**0.1.1 이후 Claude Code(2.1.269 → 2.1.347), Codex(0.154 → 0.177), MCP 규격,
Node 지원 주기의 변화를 조사하고 일곱 건을 고쳤다.** 조사 기록은
`docs/RESEARCH_post-0.1.1_v1.local.md`(저장소 밖).

1. **Codex 세션 압축 대응** — Codex가 식은 세션을 `.jsonl.zst`로 압축하고
   평문을 지운다. 이 머신은 498개가 전부 압축본이었고 장부에는 평문 423개가
   있었다. 그대로 sync 했다면 423개가 되살아났을 것이다. Codex 세션 폴더
   한정으로 "치워진 쪽 표현은 복원하지 않는다"는 예외를 SYNC-MODEL에 넣었다.
   이 머신의 실제 장부로 오프라인 대조: 복원 대상 423 → 2(짝이 없는 진짜
   삭제 2건은 명세대로 복원)
2. **`.jsonl.zst` 충돌 자동 해소** — 풀어서 내용 비교(Node 내장 zstd)
3. **도구 폴더의 스킬 입양** — `~/.claude/skills`·`~/.codex/skills`에만 있던
   스킬을 sync 때 `~/.agents/skills`로 복사
4. **Claude Code 자산 폴더 추가** — agents, rules, commands, output-styles,
   keybindings.json
5. **MCP 2026-07-28 지원** — 핸드셰이크 없는 요청, `server/discover`. 기존
   방식도 그대로. initialize가 모르는 버전을 되돌려 주던 것도 수정
6. **스캐너 패턴 4종 추가** — 이 머신의 실제 티어 A/B 242개 파일에서 오탐 0건
7. **Claude Code 버전 차이 경고** + sync가 머신 도구 기록을 스스로 갱신
8. **Node 22 이상 요구**

**상태:** 테스트 145개 통과(135 → 145). 커밋·릴리스는 아직 하지 않았다.
실제 Drive를 상대로 한 sync는 돌리지 않았다.

알려진 한계: 한 머신이 세션을 이어 쓴 뒤 sync 없이 7일이 지나 다시 압축되면
평문 갱신본은 클라우드에 올라간 적이 없다. 평문만 가진 다른 머신은 새
압축본을 받지만 Codex는 평문을 우선하므로 그 머신에서는 옛 내용으로 보인다.
입양된 스킬을 그 뒤 도구 폴더 쪽에서 고치면 전파되지 않는다.

## 2026-09-11 · 동기화 도중 로컬 변경 → "자기 충돌" 수정

**같은 머신에서 sync 두 개가 겹치고 그 사이 Codex가 config.toml을 다시 쓰자,
커밋 경쟁에 진 쪽이 이 머신이 방금 올린 버전을 "클라우드의 다른 버전"으로
보고 충돌을 물었다.** 사건 재구성과 원인은
`docs/ISSUE_mid-sync-local-change_v1.md`. 다섯 건을 각각 회귀 테스트와 함께
별도 커밋으로 고쳤다.

1. **커밋 경쟁 재병합의 base 보정** — 새 HEAD가 이 프로세스의 업로드(규칙 A)
   거나 이 머신이 직전 HEAD 바로 위에 커밋한 것(규칙 B)이면 base로 인정.
   자기 충돌 대신 후속 업로드가 된다. 규칙 B는 HEAD가 정확히 한 세대 앞일
   때만 — 더 앞서면 다른 머신의 변경이 섞일 수 있어 보정하지 않는다
2. **스캔 이후 바뀐 파일은 미룸** — 업로드 직전과 충돌 질의 직전에 다시 stat.
   바뀌었으면 올리지도 묻지도 않고 다음 sync로, base는 그대로. 큰 파일의
   torn-read 처리가 base를 원격 해시로 밀던 잠복 결함도 같은 장부로 해결
3. **락에 프로세스 토큰** — 같은 머신의 두 bottari가 동시에 돌지 못한다.
   release는 남의 락을 지우지 않는다
4. **CLI 마감** — 모든 명령이 `--help`에 답하고 모르는 옵션은 거부(이번
   사건의 방아쇠였던 `sync --help`가 실제 동기화를 돌렸다). TTY 없는 충돌은
   pending 기록 + 종료 코드 2. doctor가 안내만 하던 `bottari resolve`를 실제로
   만들었다
5. **충돌 프롬프트에 판단 근거** — 세대, 작성 머신(이 머신/다른 머신), 경과
   시간, 로컬 수정 시각(이번 sync 시작 전/후), 첫 diff 구간과 줄 수. diff
   루틴은 MCP에서 core로 옮겨 공유

**상태:** 테스트 135개 통과(110 → 135). 0.1.1로 릴리스:
https://github.com/dostevskii/bottari/releases/tag/v0.1.1
(`bottari-0.1.1.mcpb` 첨부). 다른 머신은 `git pull`로 갱신.

남은 관찰 두 가지: 다운로드 쪽은 스캔 이후 바뀐 로컬 파일을 여전히 덮어쓴다
(원격이 권위인 경로에서는 사용자의 그 사이 편집이 사라진다). 커밋 직후·상태
저장 전에 죽어 base가 뒤처진 **새 프로세스**는 규칙 B의 범위 밖이다(재시도
루프 안에서만 적용).

## 2026-08-27 · 0.1.0 공개 릴리스

**저장소 공개, 릴리스 발행, 세 머신 동일 구조 통일까지 완료.**

- 릴리스: https://github.com/dostevskii/bottari/releases/tag/v0.1.0
  (`bottari-0.1.0.mcpb` 129KB 첨부, 외부 다운로드 검증)
- 저장소 PUBLIC 전환 — PRIVACY.md 링크가 살아나 Google 동의 화면의
  개인정보처리방침 링크가 실제로 열린다
- OAuth 클라이언트 **프로덕션 게시** — 아무 Google 계정으로 로그인 가능
  (`drive.file`은 비민감이라 검수 불요)
- 공개 전 전체 히스토리 개인정보·시크릿 검사: 0건
  (`GOCSPX-` 1건은 "소스에 시크릿이 없는지" 검사하는 테스트 코드였음)

### 이날 고친 실제 사고 — codex 설정 손상

사용자의 codex가 양쪽 머신에서 기동 실패(`os error 123`,
`Error loading config.toml`). 원인은 전부 bottari 변환기였고 **6건**을
찾아 고쳤다. 모두 회귀 테스트로 박제:

1. `shrink`가 POSIX 홈의 선행 `/`를 토큰 밖에 남겨, Windows 복원 때
   드라이브 문자 앞에 `/`가 왕복 1회당 1개씩 누적 (`//C:\...`)
2. `expand`의 tail이 경로 경계를 넘어 다음 placeholder를 삼킴
3. codex 변환기가 OS 전용 실행파일(.exe)을 공유 → 리눅스에 죽은 경로 전파
4. 공유본이 확장되면 오버레이와 같아지는 테이블을 중복 선언 → TOML 거부
5. `pack`이 축약 후 같아지는 헤더를 두 번 기록(드라이브 문자 대소문자)
6. 키체인 쓰기 실패 시 **Google refresh token이 평문으로 화면 출력**

양쪽 config.toml 복구 완료(원본은 `.pre-bottari-repair`,
`.pre-dedupe`로 보존). 리눅스의 Sanity MCP 서버가 병합 중 한 번
사라져 백업에서 복원 — 이것이 남은 개선 과제 1번의 근거다.

### 추가된 것

- **옵트인 시크릿 동기화** (`bottari secrets sync --enable`, 기본 꺼짐).
  `${BOTTARI_SECRET:*}`만 이동하며 bottari 자신의 로그인·데이터 키는
  이름과 테스트로 격리. 수신 즉시 관련 설정을 재조립
- **`sync --prefer local|remote|both`** — 비대화형/자동화용 충돌 정책
- 로그인 완료·거부 페이지를 Figma 디자인대로 구현. Inter 폰트 내장
  (SIL OFL은 재배포 허용. Switzer는 저장소 재배포를 금지해 불가했다)
- 한/영 README 분리, PRIVACY.md, CHANGELOG, BOTTARI 로고, GitHub About
- 세 머신 모두 git 저장소로 통일 — 업데이트가 `git pull` 한 줄
- `bin/bottari.mjs`에 실행 비트 기록(clone 후 chmod 불요)

**상태:** 테스트 110개 통과, 세대 18, Windows·Linux·macOS 실사용.

---

## 2026-08-27 · 3-OS 합류 완료

macOS(맥북프로 arm64)가 "일반인 경로" 그대로 합류: GitHub ZIP → Node
설치 → `init --remember-key` → 브라우저 로그인 → 676MB 수신 → 세대 8.

- 세 키체인 백엔드 모두 실기기 검증
  (Windows DPAPI · Linux 파일 폴백 · macOS Keychain)
- Claude Desktop에 MCPB 설치 후 `bottari_status` 실호출 성공
- 티어 A 327파일이 Windows↔Linux 해시 완전 일치

## 2026-08-26 · 첫 실사용

- Windows 진짜 `init`: 세대 1, 807객체, 원본 613MB → 실저장 338MB, 약 7분
- Arch Linux 정식 합류: 649MB 수신, 충돌 18건 해소, 고유 파일 64개 보존
- 진행 바 도입(scan/upload/download, %·MB·ETA)
- OAuth 클라이언트 내장, Drive API 활성화

## 2026-08-26 · 계획부터 M0~M7 구현

폐기된 agentrc의 교훈("저장 위치부터 만들고 동기화 모델을 나중에 정했다")을
반전시켜, **동기화 데이터 모델을 먼저 확정하고** 시작.

- 합집합 병합 15케이스 판정표가 곧 명세이자 테스트
- 단일 정본 카탈로그 + 세대 체인, 콘텐츠 주소화(CAS)
- 암호화 봉투(AES-256-GCM + scrypt DEK/KEK), 개인정보 게이트
