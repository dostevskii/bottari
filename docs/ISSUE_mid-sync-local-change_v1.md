# bottari 이슈 브리프 v1 (2026-09-11) — 동기화 도중 로컬 설정이 바뀌면 "자기 충돌"이 난다

> 이 문서는 bottari 프로젝트 세션에 넘기는 인수인계용이다. 실제 경로·머신 ID·세션 ID는
> 적지 않는다(관례: `docs/LOCAL_NOTES.local.md`). 이후 판은 이 파일을 고치지 말고 v2로 만든다.

## 한 줄 요약

`bottari sync`가 도는 동안 외부 도구(이번엔 Codex 데스크톱 앱)가 tier B 설정 파일을
다시 쓰면, 커밋 경쟁에서 진 쪽의 재병합이 **이 머신이 방금 올린 버전**을 "클라우드의
다른 버전"으로 보고 충돌을 묻는다. 진짜 충돌(다른 머신의 변경)과 구별할 근거가 코드에
없고, 사용자에게 보이는 정보(해시 앞 12자리)로도 구별할 수 없다.

## 재현된 사건 (2026-09-11, Windows 머신)

같은 머신에서 두 개의 `bottari sync` 프로세스가 겹쳤고, 그 사이에 Codex가
`codex/config.toml`을 다시 썼다.

```
T+0:00  프로세스 A 시작 (실수로 `bottari sync --help` — 아래 결함 4). 스캔 → 업로드
T+0:40  프로세스 B 시작 (`bottari sync`). 스캔: config.toml 해시 = L1
T+2:20  Codex가 config.toml 재작성 → 로컬 해시 = L2  (바뀐 키는 UI 표시 설정 1줄)
T+3:30  A가 세대 N+1 커밋 (config.toml = L1, A의 스캔본)
T+3:3x  B 커밋 → HEAD가 N+1 → "Another machine committed first. Re-merging"
        B 재병합: base = 세대 N (옛 base), local = L2, remote = L1  →  DIVERGED
        conflict: codex/config.toml / this machine L2… / cloud L1…
        비대화형 실행이라 프롬프트 실패 → 종료 코드 1
T+4:00  A 정상 종료: saveState(base ∋ L1). 이후 `status`는 충돌 없이 "up config.toml"
```

확인한 사실:

- 세대 N+1의 매니페스트 `createdBy.machineId`는 이 머신이었다. "다른 머신"이 아니다.
- 세대 N → N+1의 `codex/config.toml` 차이는 전부 이 머신의 변경이었고, N+1 → 로컬의
  차이는 Codex가 쓴 설정 키 1개였다. 다른 머신의 데이터는 관여하지 않았다.
- 결과적으로는 다음 sync가 로컬(L2)을 올려 끝났지만, 그것은 A가 base를 전진시켜 준
  덕분이다. A가 없었다면 B의 다음 실행도 같은 자기 충돌을 반복했을 것이다.

## 원인 (코드 경로)

`src/core/orchestrator.js` `runSync()`:

1. `const state = loadState()`는 루프 **밖**에서 한 번만 읽는다. base는 모든 전송이
   끝난 뒤 `saveState()`에서만 전진한다. 커밋 경쟁에서 져서 `continue`로 재시도할 때
   base는 옛 세대 그대로다.
2. 재시도의 `decideAll(state.base, local, remote)`에서 `remote`는 방금 이 머신이 올린
   내용이 될 수 있다(같은 머신의 다른 프로세스가 커밋했거나, 앞으로 "첫 시도 업로드 →
   커밋 실패 → 재시도" 경로에서도 동일). `decide()`는 해시 셋만 보므로
   base ≠ local, base ≠ remote → `DIVERGED`. 누가 remote를 만들었는지는 보지 않는다.
3. `src/core/generation.js` `acquireLock()`은 `lock.machineId !== machineId`일 때만
   "살아 있는 락"으로 본다. **같은 머신의 두 프로세스는 서로를 막지 않는다.**
4. `src/cli/sync.js`는 `--help`를 모른다. 알 수 없는 옵션이 섞여도 실제 동기화를
   실행한다(이번 사건의 방아쇠).
5. `src/cli/prompt.js`는 TTY가 없으면 예외를 던진다(설계 의도대로). 그러나 그 시점엔
   객체 업로드가 이미 끝났고, 보류 목록(`pending-conflicts.json`)은 MCP 경로에서만
   기록되므로 CLI는 아무것도 남기지 않는다. `doctor.js`가 안내하는 `bottari resolve`
   명령은 `src/cli/`에 존재하지 않는다.

큰 파일(청크 업로드)에는 이미 "읽는 동안 바뀌면 다음 sync로 미룸"(torn read) 처리가
있다. 작은 파일과 tier B(packed) 파일에는 같은 보호가 없다.

## 진짜 충돌인지 확인하는 방법 (현행 코드로 가능한 절차)

충돌 프롬프트가 떴을 때, 답하기 전에 아래 네 가지를 본다. 이번 사건에서 실제로 쓴 절차다.

1. **HEAD의 작성자와 시각**: `manifestAtGeneration(store, meta, dek, head)`의
   `createdBy.machineId`와 `createdAt`. 이 머신이고 몇 분 전이면 자기 충돌을 의심한다.
2. **세 버전의 shared 형태 diff**: base 세대와 HEAD 세대의 엔트리를 `fetchEntry()`로
   받고, 로컬 파일은 해당 변환기의 `pack(raw, machineContext())`로 shared 형태를 만든
   뒤 셋을 diff한다. "base→HEAD"가 이 머신의 변경만 담고 "HEAD→로컬"이 방금 생긴
   한두 줄이면 충돌이 아니다.
3. **로컬 파일의 mtime**: 스캔 시작 시각과 커밋 시각 사이에 있으면 "동기화 중 변경"이다.
4. **같은 머신의 다른 bottari 프로세스**: 락이 막지 않으므로 프로세스 목록으로 확인한다.

참고 스크립트(ESM, 프로젝트 `src/`를 직접 import, 읽기 전용). `bottari diff`
명령의 씨앗으로 쓸 수 있다.

```js
// usage: node diff-versions.mjs <logical-path> <baseGen> <headGen>
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const SRC = '<bottari 저장소>/src/';
const u = (p) => pathToFileURL(SRC + p).href;
const { openCloud, obtainDek } = await import(u('cli/context.js'));
const { manifestAtGeneration, fetchEntry } = await import(u('core/restore.js'));
const { listObjects } = await import(u('core/generation.js'));
const { sourceFor, logicalToLocal } = await import(u('paths/mapping.js'));
const { machineContext } = await import(u('transform/index.js'));

const [logical, baseGen, headGen] = [process.argv[2], Number(process.argv[3]), Number(process.argv[4])];
const ctx = await openCloud({ interactive: false });
const dek = await obtainDek(ctx);            // 키체인에 DEK가 있으면 비대화형
const index = await listObjects(ctx.store);
for (const gen of [baseGen, headGen]) {
  const m = await manifestAtGeneration(ctx.store, ctx.meta, dek, gen);
  const e = m.entries[logical];
  console.log(`gen ${gen} by ${m.createdBy?.machineId?.slice(0, 8)} at ${m.createdAt}`);
  if (e) fs.writeFileSync(`${logical.replaceAll('/', '__')}.gen${gen}`, await fetchEntry(ctx.store, dek, e, index, logical));
}
const src = sourceFor(logical);
const raw = fs.readFileSync(logicalToLocal(logical));
const shared = src?.transform ? (await src.transform.pack(raw, machineContext())).shared : raw;
fs.writeFileSync(`${logical.replaceAll('/', '__')}.local`, shared);
// 이후 세 파일을 diff한다.
```

## 제안하는 수정 (작은 것부터)

### P1. 재병합 때 "이 머신이 올린 것"은 base로 인정한다 — 자기 충돌 제거

`runSync()`의 재시도 루프에서, 커밋 경쟁에 진 직후 다음 시도의 `decideAll` 입력을
보정한다.

- 규칙 A: 첫 시도에서 이 프로세스가 올린 경로 p에 대해, 새 HEAD의 `entries[p].hash`가
  그 업로드 해시와 같으면 `base[p] = 그 해시`. (HEAD가 우리 객체를 그대로 담고 있다.)
- 규칙 B: 새 HEAD 매니페스트의 `createdBy.machineId`가 이 머신이면, HEAD에서 base와
  달라진 모든 경로에 대해 `base[p] = remote[p]`. (같은 머신의 다른 프로세스가 올린
  것도 "우리 것"이다.)

두 규칙 뒤에는 `decide()`가 base = remote, local ≠ base → `UPLOAD`를 낸다. 즉
"동기화 중 로컬이 한 번 더 바뀜"은 충돌이 아니라 후속 업로드가 된다. 다른 머신이
커밋한 HEAD는 두 규칙 모두 건드리지 않으므로 진짜 충돌 판정은 그대로다.

구현 위치: `orchestrator.js`의 `if (!res.ok) { ... continue; }` 직전에 보정 맵을
만들고, 루프 상단의 `decideAll(state.base, ...)`를 `decideAll({ ...state.base,
...baseOverride }, ...)`로 바꾼다. `saveState`의 base 계산은 이미 `finalHashes`를
쓰므로 그대로 둔다.

### P2. 스캔 이후 바뀐 파일은 묻지 말고 다음 sync로 미룬다

충돌 프롬프트 직전(`io.resolveConflict` 호출 전)과 업로드 직전에, 대상 파일을 다시
`stat`한다(tier B는 다시 `pack`해서 해시 비교). 스캔 때와 다르면:

- 프롬프트를 띄우지 않고 `log.warn('<p> changed while syncing — deferred to the next sync.')`
- `plan.conflicts`/`plan.uploads`에서 빼고, base도 전진시키지 않는다.

큰 파일의 torn-read 처리와 같은 정책이라 사용자에게 새 개념이 아니다. 다음 sync에서는
P1 덕분에 `UPLOAD`로 정리된다.

### P3. 같은 머신의 동시 실행을 락으로 막는다

`acquireLock()`의 락 레코드에 프로세스 토큰(`pid` + 난수)을 넣고, 살아 있는 락의
토큰이 이 프로세스와 다르면 machineId가 같아도 막는다. 오류 메시지는 "이 머신에서
다른 bottari가 실행 중"으로 구분한다. `--force-unlock`은 그대로 둔다.

### P4. CLI 마감

- 모든 하위 명령이 `--help`/`-h`를 받으면 사용법만 출력하고 끝낸다(`src/cli/index.js`
  공통 처리). 알 수 없는 옵션은 오류로 거부한다.
- TTY가 없을 때 충돌이 나면 예외 대신 MCP처럼 `pending`으로 기록하고 종료 코드 2,
  메시지에 `bottari resolve` 또는 `sync --prefer …`를 안내한다.
- `doctor.js`가 이미 안내하는 `bottari resolve` 명령을 실제로 만든다
  (`pending-conflicts.json`을 읽어 위 CLI 프롬프트로 답을 받고, 다음 sync가 적용).

### P5. 충돌 프롬프트에 판단 근거를 보여 준다

해시 앞자리만으로는 아무것도 알 수 없다. 최소한 다음을 함께 출력한다.

```
conflict: codex/config.toml
  cloud   : generation N+1, written by <this machine|other machine>, 3 minutes ago
  local   : modified 1 minute ago (after this sync started)
  diff    : 1 line changed (desktop.conversationDetailMode)
```

diff 요약은 "진짜 충돌인지 확인하는 방법" 2번의 절차를 그대로 함수화하면 된다.

## 회귀 테스트 (제안, `node --test` 관례)

- `orchestrator.test.mjs`: 첫 시도 업로드 후 커밋 경쟁 패배 + 같은 머신 HEAD + 로컬
  재변경 → 재시도 판정이 `UPLOAD`(P1). 다른 머신 HEAD면 여전히 `DIVERGED`.
- `orchestrator.test.mjs`: 스캔 뒤 파일이 바뀐 경우 프롬프트가 호출되지 않고 경고와
  함께 미뤄진다(P2). base가 그 경로에 대해 전진하지 않는다.
- `maintenance` 또는 새 `lock.test.mjs`: 같은 machineId·다른 토큰의 살아 있는 락은
  차단한다(P3).
- CLI 테스트: `sync --help`가 클라우드를 열지 않고 사용법만 출력한다(P4).

## 우선순위 판단

P1과 P2만으로 이번 사건은 재발하지 않는다. P3는 사용자가 두 창에서 sync를 돌리는
흔한 실수를 막는다. P4·P5는 발생했을 때 사람이 올바르게 판단하게 하는 장치다.
어느 것도 데이터 모델(합집합 병합, 세대 체인)을 바꾸지 않는다.
