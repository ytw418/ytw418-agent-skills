---
name: pr-completion-loop
description: BHSN allibee-frontend PR을 생성한 뒤 영주님 시안(bhsn-design)·내 Jira 티켓·원페이저·티켓 댓글로 TC를 만들고, e2e·시안 대조·사람 QA식 탐색 테스트로 검증, 수정, 리뷰·CI 대응, i18n·타입 생성 Action, 브랜치 최신화, 최종 스크린샷까지 반복해 사용자가 머지할 수 있는 상태로 만든다. 사용자가 "PR 끝까지 처리", "리뷰와 CI 대응", "이상 없을 때까지 반복", "i18n·타입 생성까지", "2시간 동안 알아서 진행"처럼 PR 완주나 시간 예산을 명시할 때 사용한다. PR 생성만 요청한 경우에는 사용하지 않는다.
---

# PR Completion Loop

PR을 사용자가 직접 머지할 수 있는 상태까지 반복해서 완성한다. 우리가 만든 feature PR은 절대 머지하지 않는다. 자동 머지는 이 작업이 실행한 i18n·type GitHub Action의 생성 PR에만 허용한다. 머지가 허용된 경우 방식은 항상 **스쿼시 머지**(`gh pr merge --squash`)다 — merge commit이나 rebase merge를 사용하지 않는다.

## 선행 스킬과 역할 분담

이 스킬은 **PR 생성 이후의 완주 루프**만 담당한다. PR 생성 자체(사전 점검, Draft 생성, PR 본문 템플릿, 프리뷰 댓글 등록·검증)는 **`pr-workflow`가 단일 기준(SSOT)** 이다. 루프를 시작하기 전에 반드시 `pr-workflow`를 먼저 읽고 그 절차대로 PR을 생성한다. 그 절차를 이 문서에 복제하거나 다르게 수행하지 않는다 — 두 문서가 어긋나면 `pr-workflow`가 우선한다.

상황에 맞게 다음 스킬을 읽고 적용한다.

- PR 생성·프리뷰 댓글(SSOT): `pr-workflow`
- 코드 품질: `code-review-and-quality`
- 브라우저 조작: `playwright` (회사 크롬 9224 또는 격리 Playwright)
- 번역 키: `i18n`
- Actions 실패: `gh-fix-ci`
- 최신화·스택 브랜치: `rebase-develop`

사용자의 명시적 완주 요청은 같은 feature PR 범위의 수정, 커밋, push, 리뷰 답변, 관련 생성 Action 실행을 승인한다. 다른 제품 변경이나 다른 사람의 feature PR 수정으로 범위를 넓히지 않는다.

## 0. 실행 모드 결정

작업 크기, 위험도, 사용자의 시간 예산으로 모드를 고른다. 명시가 없으면 `fast`로 시작하고 아래 승격 조건이 있을 때만 상위 모드로 올린다.

- `fast`(기본): 한두 파일의 명확한 수정, 관련 테스트와 단일 브라우저 시나리오로 판정 가능한 작업. 루트 에이전트가 바로 끝낸다.
- `standard`: 여러 모듈에 걸치거나 코드 리뷰·테스트·브라우저 검증 중 둘 이상에 독립 판단이 필요한 일반 기능 작업. 독립 검증자는 한 명만 사용한다.
- `deep`: 인증·결제·권한·데이터 손상 위험, 대규모 교차 앱 변경, 또는 사용자가 2시간·3시간처럼 장기 작업 예산을 지정한 작업. 이 모드에서만 Codex와 Claude의 병렬 독립 리뷰를 기본으로 한다.

시간 예산은 작업 범위를 넓히는 권한이 아니다. 단순 작업을 예산만큼 늘리지 말고 게이트가 충족되면 즉시 종료한다.
`fast`는 10분 안팎, `standard`는 30분 안팎을 기본 목표로 삼는다. 첫 수정 라운드 뒤 필수 게이트가 충족되면 추가 hardening을 시작하지 않는다.
리뷰어가 많거나 시간이 남았다는 이유만으로 `deep`으로 승격하지 않는다.

### 0.1 시간 절약 규칙 (모든 모드 공통)

루프가 길어지는 원인은 대부분 "외부 시스템 대기"다. 아래는 기다리지 않는다.

- **프리뷰 배포를 기다리지 않는다.** `/preview:<앱>` 댓글은 리뷰어용 절차이며 검증 근거가 아니다. 등록 직후 댓글 본문이 슬래시로 시작하는지만 확인하고, 워크플로우 run 생성·배포 완료·"반영 커밋" 댓글은 폴링하지 않는다. run 생성 여부는 최종 handoff 직전에 딱 한 번 조회해 기록만 한다.
- **판정은 항상 로컬이다.** 브라우저 검증·스크린샷은 워크트리의 로컬 dev 서버(+Playwright/CDP)에서 만든다. 프리뷰 링크로 검증하지 않는다.
- **봇 리뷰(CodeRabbit·Gemini 등)를 기다리지 않는다.** 사용량 제한(rate limit) 안내가 뜨면 재요청(`@coderabbitai review`)하거나 해제를 기다리지 않는다. handoff 시점에 이미 올라온 코멘트만 한 번에 판정하고, 이후 도착분은 사용자에게 남긴다. 봇 check가 PENDING이면 최대 한 번(60초 이내)만 재조회한다.
- **렌더링이 바뀌지 않은 커밋은 스크린샷을 다시 찍지 않는다.** 폴백 제거·리팩토링·주석·테스트처럼 화면 출력이 동일한 변경이면 직전 캡처를 그대로 쓰고 handoff에 "캡처 SHA ≠ head SHA, 렌더링 동일" 근거를 한 줄 남긴다. UI 출력이 실제로 바뀐 경우에만 재캡처·재업로드한다.
- **dev 서버는 handoff까지 유지한다.** 캡처마다 서버를 내렸다 올리지 않는다. 종료는 마지막에 한 번.
- **대기는 백그라운드로, 작업은 병렬로.** 외부 대기(생성 Action, 폴링)는 background로 걸고 그 사이 다른 게이트를 진행한다. 동일 SHA에 대한 같은 조회를 반복하지 않는다.

## 1. 대상과 권한 고정

1. 저장소, PR 번호, base, head, 현재 head SHA, 브랜치와 worktree를 기록한다.
2. dirty worktree의 사용자 변경을 보존하고 PR 대상이 아닌 파일은 건드리지 않는다.
3. 사용자가 PR 생성만 요청했다면 `pr-workflow`까지만 수행하고 이 루프를 시작하지 않는다.
4. shared base(`develop`, `cueAi`, `stage`, `main`)는 리베이스하거나 force push하지 않는다.
5. 우리가 만든 feature PR에는 `gh pr merge`, auto-merge 활성화, merge queue 등록을 실행하지 않는다. 사용자가 나중에 feature PR 머지를 요청해도 이 스킬에서는 사용자가 직접 머지하도록 안내한다. Draft 해제도 사용자 요청이 있을 때만 한다.
6. 자동 merge 대상은 이번 루프가 실행한 i18n·type 생성 PR로 제한한다.

## 2. 병렬 역할 분리

`standard`와 `deep`에서만 병렬화한다.

- 루트 에이전트: 계획, git write, 커밋, push, PR 코멘트, 최종 판정
- `standard` 독립 검증자 한 명: 정적 분석·변경 영향 또는 제품 흐름 중 작업에 더 중요한 축을 검토
- `deep` Codex 검증자: 테스트·정적 분석·변경 영향 검토
- `deep` Claude 검증자: 독립 코드 리뷰·제품 흐름·누락 시나리오 검토
- 브라우저 QA 검증자: 4절 TC 실행·탐색 QA·스크린샷 (시안 대조 판정은 루트가 직접 본다)

`standard`에서는 Codex와 Claude를 동시에 부르지 않는다. `deep`에서 두 런타임이 모두 연결되어 있으면 각각 최대 한 번 독립 검토를 받고, 같은 diff의 재리뷰는 blocking 수정이 있었을 때만 요청한다. 한쪽이 없으면 가능한 검증자로 계속 진행하고 사용할 수 없었다고 보고한다. 사용하지 않은 에이전트를 사용했다고 주장하지 않는다.

오케스트레이터가 profile·provider·model 조회를 지원하면 실행 전에 실제 사용 가능한 Codex와 Claude를 조회한다. 저장된 profile이 없으면 provider와 model을 조회해 선택하며 model ID를 추측하지 않는다.

병렬 작업 규칙:

1. 기본적으로 하위 에이전트는 read-only다.
2. 쓰기는 루트만 수행한다. 꼭 위임해야 하면 파일 소유 범위를 겹치지 않게 지정한다.
3. 같은 테스트, 같은 브라우저 시나리오, 같은 리뷰를 중복 실행하지 않는다.
4. 단순 작업에는 committee나 다중 리뷰를 만들지 않는다.
5. 각 작업이 60초 이상 걸리면 진행 상태를 갱신한다.
6. 가능하면 background 실행과 완료 알림을 사용하고 상태 확인용 busy polling을 만들지 않는다.

## 3. PR 생성과 초기 검증

1. `pr-workflow`로 변경 범위, 비밀정보, 컨벤션, 테스트를 점검한다.
2. 저장소 `AGENTS.md`의 브랜치, 제목, 본문, i18n 정책을 우선한다.
3. 커밋·push 후 Draft PR 생성과 변경 앱의 preview 댓글 등록은 `pr-workflow` 7단계 절차를 그대로 따른다. 핵심만 요약하면: 본문은 슬래시로 시작하는 `/preview:<앱>` 한 줄이어야 하고(슬래시 없으면 조용히 무시됨), 등록 직후 댓글 본문만 확인한다. run 생성·배포 완료는 기다리지 않는다(0.1 참고).
4. 원격 head SHA를 다시 조회한다. 이후 모든 검증 결과에 SHA를 연결한다.
5. 정적 검사, 관련 단위 테스트, 앱 빌드 또는 타입 검사를 실행한다. baseline 실패와 변경으로 생긴 실패를 분리한다.
6. UI 변경이면 워크트리 로컬 dev 서버의 인증된 route에서 상호작용을 검증한다. 격리된 Playwright(필요 시 CDP)로 판정하고, 같은 캡처를 최종 스크린샷으로 쓴다. 실제 Chrome 재확인은 사용자가 요청할 때만 한다.

## 4. TC 작성과 QA

피그마는 쓰지 않는다(2026-12-11). 근거는 아래 네 가지이고, 사람 QA 엔지니어가 하듯 "적힌 대로 되나"와 "직접 이것저것 해 봐야 드러나는 것"을 둘 다 본다.

### 4.1 근거 수집 (루프 시작 때 한 번)

| 근거 | 찾는 법 |
| --- | --- |
| 내 Jira 티켓 본문 | 브랜치 티켓 키로 `jira_get_issue` (설명·수용 기준·화면 상태·첨부) |
| 티켓 댓글 | 같은 조회의 댓글 **전부**. 작성일순으로 읽고 본문과 다른 결정을 뽑는다 |
| 원페이저 | 티켓 `issuelinks`(Relates)·본문 '상위 원페이저' 키를 열어 본문·댓글까지 읽는다 |
| 영주님 시안 | 티켓 본문의 handoff.html 링크 → `bhsn-ai/bhsn-design` PR·브랜치(`tickets/<티켓>/`)를 `gh api repos/bhsn-ai/bhsn-design/contents/...` 로 받는다. `handoff/capture-manifest.json` 이 있으면 상태 목록으로 쓴다 |

- 우선순위: 최신 댓글 결정 > 티켓 본문 > 원페이저. 시안과 글이 다르면 추측하지 않고 질문 목록에 올린다.
- 시안이 없으면 `시안 없음`으로 적고 시안 대조(4.4)는 건너뛴다. 화면 모양은 같은 앱의 기존 화면 패턴과 어긋나는지만 본다.
- 티켓 본문 외 링크(Slack·Confluence·원페이저 첨부)도 연다. 확인 질문은 Jira 댓글이 아니라 사용자에게 대화로 넘긴다.

### 4.2 TC 작성

저장소 밖 `~/bredy-media/allibee/<날짜>-<티켓>/tc.md` 에 만든다(커밋 금지, 끝나면 결과만 handoff 에 남기고 지운다). 한 줄 한 TC:

```text
| ID | 종류 | 근거 | 전제 데이터·계정 | 단계 | 기대 결과 | 결과 |
```

- 종류: `E2E`(적힌 흐름) · `시안`(모양·문구·상태) · `탐색`(4.5)
- 근거: `티켓`·`댓글(날짜·작성자)`·`원페이저 <키>`·`시안 <파일>` 중 무엇에서 나왔는지. 근거 없는 기대 결과는 쓰지 않는다 — 비어 있으면 질문 목록으로.
- 상태별로 쪼갠다: 정상, 빈 데이터, 로딩, 오류(BE 실패), 권한·플랜 차이, 경계값(0·1·최대·초과). 결과가 같은 상태는 합친다.
- 규모: `fast` 는 핵심 흐름+탐색 5개 안팎, `standard` 15개 안팎, `deep` 제한 없음. 실행 전에 TC 목록을 사용자에게 한 번 보여 주고 이어 간다(답을 기다리지 않는다).

### 4.3 E2E 실행

- 워크트리 로컬 dev 서버 + Playwright 로 TC 단계를 그대로 밟고, role·text·URL·CSS 값 어서션으로 PASS/FAIL 을 낸다. 프리뷰 배포는 판정에 쓰지 않는다.
- BE 가 아직 없는 동작은 `api-temp-patch` 가짜 응답이나 `page.route` 로 상태를 만든다. 만든 방식은 TC 전제 칸에 적는다.
- 저장소에 그 흐름의 e2e 스펙이 있으면 그 스펙만 돌린다. 새 스펙은 버그 재발 방지 1개만 추가한다(전역 '테스트를 늘리지 않는다').

### 4.4 시안 대조 (시안이 있을 때)

- 시안 서버와 로컬 화면을 **같은 viewport·같은 상태**로 열어 루트가 직접 나란히 본다(전역 지침의 시안 대조 예외).
- manifest 의 모든 상태를 연다. 클래스 이름 말고 렌더된 값(`getComputedStyle`: 크기·간격·색·글꼴·radius)을 잰다. 시안 JS 의 동작(기본 펼침·클릭·정렬·모션)은 코드에서 읽는다.
- 차이 목록을 만든다: `위치 | 시안 | 구현 | 처리(수정/사유)`. 공통 컴포넌트 기본 모양으로 대신한 것도 차이다.
- 반대 방향도 본다: 시안에 없는데 구현에 들어간 UI(툴팁·라벨·아이콘)는 지시·허락이 없으면 뺀다.

### 4.5 탐색 QA (사람 QA 가 손으로 해 봐야 아는 것)

변경 화면과 관련 있는 것만 골라 직접 해 본다. 각 시도는 TC 표에 `탐색` 으로 남긴다.

- 연타·더블클릭·저장 중 다시 누르기, 로딩 중 다른 메뉴로 이동
- 새로고침·뒤로가기·URL 직접 진입·새 탭에서 같은 화면, 다른 탭에서 같은 데이터 수정 뒤 돌아오기
- 입력: 빈 값·공백만·아주 긴 글·특수문자·이모지·붙여넣기·한글 조합 중 Enter
- 데이터 0개·1개·많음(스크롤·말줄임·넘침), 삭제 직후 목록
- 키보드만으로(Tab·Enter·Esc), 모달 밖 클릭, 모달 연 채 뒤로가기
- 창 좁히기(1280·1024), 언어 ko·en·ja 전환(raw 키·잘림), 다른 권한·플랜 계정
- 느린 응답·실패 응답(`page.route` 지연·500) 때 버튼·토스트·재시도
- 변경과 이어진 기존 기능 한 바퀴(같은 컴포넌트를 쓰는 다른 화면 포함)

### 4.6 판정

- TC 마다 `PASS` / `FAIL` / `BLOCKED_SPEC`(근거 충돌·없음) / `BLOCKED_DATA`(계정·데이터 없음). 추측으로 PASS 하지 않는다.
- FAIL 은 5절 루프에서 고치고 같은 TC 를 다시 돈다. 근거와 다르게 가야 할 이유가 있으면 고치지 말고 질문 목록에 올린다.
- raw i18n key 가 보이면 cue·`react.*` 키는 `locales/*.ts` 누락이라 구현 실패로 고친다. contract·`packages.*` 키만 Dev Tools 의 `실시간 시트 연동`을 켜고 재확인해, 정상이면 생성 locale 미반영으로 분류한다.
- 화면이 바뀐 수정 뒤에는 같은 조건으로 final screenshot 을 새로 찍는다.

### 4.7 스크린샷 첨부

1. PR 증빙용 스크린샷 바이너리를 `.github/pr-assets`, `pr-assets`, `screenshots` 같은 경로에 커밋하지 않는다. GitHub PR 편집창이나 댓글에 업로드해 `https://github.com/user-attachments/assets/...` URL만 본문 또는 댓글에 남긴다.
   - user-attachments 업로드는 GitHub 웹 세션(브라우저 쿠키)으로만 가능하다. 자동화 브라우저에 GitHub 로그인 세션이 없으면 사용자에게 미루지 말고 **전용 assets 레포 fallback을 반드시 실행**한다. gh 토큰만으로 동작하므로 스크린샷 첨부를 생략할 이유가 없다:

     ```bash
     base64 -i <스크린샷.png> -o /tmp/shot.b64
     gh api --method PUT /repos/ytw418/pr-assets/contents/<대상레포명>/pr-<번호>/<파일명>.png \
       -f message="Add <티켓> PR#<번호> screenshot" -f content="$(cat /tmp/shot.b64)" \
       --jq '.content.download_url'
     ```

     반환된 `raw.githubusercontent.com` URL을 `![...](URL)`로 PR 본문 또는 댓글에 삽입한다.
2. 스크린샷을 PR에 반영한 뒤 다음 하네스로 base 이후 전체 커밋과 PR 본문·댓글을 검사한다. 하네스는 diff에 UI 파일(`.svelte`, `.tsx`, `.css` 등)이 있으면 **플래그 없이도 첨부를 자동 요구**한다(assets 레포 raw URL도 첨부로 인정). `--require-attachment`는 강제, `--skip-attachment`는 시각 변화가 정말 없는 UI 파일 변경(타입만 수정 등)에만 사유와 함께 사용한다.

   ```bash
   cd <PR 워크트리> && node ~/.codex/skills/pr-completion-loop/scripts/check-pr-screenshot-storage.js \
     --pr <PR 번호> --repo bhsn-ai/allibee-frontend
   ```

   스크립트는 diff를 현재 폴더의 git에서 읽는다. 다른 저장소에서 돌리면 그 저장소 diff를 보고 `uiChange=false`로 잘못 통과한다(ALLIBEE-1680, 2026-11-03).

3. 하네스가 저장소 이미지 경로를 발견하면 삭제 커밋만 추가하지 말고, feature 브랜치의 해당 커밋을 다시 작성해 base 이후 히스토리에서도 바이너리를 제거한다. 공개 feature 브랜치는 원격 SHA를 고정한 `--force-with-lease`로만 갱신한다.

## 5. 검증-수정 루프

head SHA가 바뀌어도 모든 검증을 다시 시작하지 않는다. 먼저 [verification-optimization.md](references/verification-optimization.md)의 변경 경로별 게이트와 로컬 캐시를 적용해 영향받은 검증만 반복한다.

1. base...head 변경 경로를 분류하고 필요한 게이트를 계산한다.
2. 동일한 base, 관련 파일 내용, 실행 명령, 환경 조건에서 이미 통과한 게이트는 캐시 결과를 재사용한다.
3. 캐시 miss인 로컬 검증만 실행한다.
4. 실패를 `CHANGE`, `BASELINE`, `ENVIRONMENT`, `EXTERNAL`로 분류한다.
5. `CHANGE`만 최소 범위로 수정하고 회귀 테스트를 보강한다.
6. diff를 다시 리뷰하고 커밋·push한다.
7. 새 SHA에서 무효화된 로컬·브라우저 게이트만 다시 수행한다.
8. 프리뷰 갱신(기존 트리거 댓글 정리 후 `/preview:<앱>` 재등록)은 push마다 하지 않고 **최종 handoff 직전에 한 번**만 `pr-workflow` 절차로 수행한다. 등록 후 배포를 기다리지 않는다. 문서·스킬만 바뀐 push에는 생략한다.

문서·PR 본문·스킬만 바뀐 커밋 때문에 앱 브라우저 검증을 반복하지 않는다. 화면 출력이 실제로 바뀐 코드가 마지막 캡처 뒤에 들어왔을 때만 재캡처한다(0.1 참고).

같은 원인의 수정이 세 번 연속 실패하면 무한 반복하지 말고 로그, 시도, 필요한 외부 결정을 정리해 차단 상태로 보고한다.

## 6. 리뷰와 CI 대응 루프

1. review, unresolved thread, issue comment, PR check를 모두 조회한다.
2. 리뷰 label보다 실제 재현 가능성, 제품 영향, 운영 환경의 threat model을 기준으로 판정한다.
   - 즉시 수정: 정상 사용에서 재현되는 기능 실패, 실제 자격 증명 노출, 데이터 손상, 필수 CI 실패, 높은 확률의 회귀.
   - 근거를 남기고 패스: Info·Low hardening, 스타일 선호, 이미 테스트된 경로의 중복 방어, 악성 로컬 서버·사용자 PC 장악을 전제로 한 이론적 race.
   - dev-only 하네스에는 prod 서비스 수준의 공격 모델을 강제하지 않는다. 단, dev 자격 증명이 외부 origin으로 실제 전송되는 정상 경로가 있으면 수정한다.
3. reviewer의 `Critical`·`High` 표시는 자동 수정 명령이 아니다. 루트 에이전트가 현실적 공격·실패 경로를 확인하고 과잉 방어면 한국어 근거와 함께 패스한다.
4. `standard`는 원칙적으로 한 번의 리뷰-수정 라운드만 수행한다. 이후에는 새로 확인된 blocking 항목만 수정하고, 이론적 새 hardening 때문에 SHA를 계속 바꾸지 않는다.
5. 질문에는 근거를 들어 한국어로 답변한다.
6. 자동 생성 안내·중복·이미 해결된 코멘트는 근거를 남기고 resolve 가능한 thread만 resolve한다.
7. 제품 결정이나 외부 시스템이 필요하면 임의로 결정하지 않는다.
8. Actions 실패는 로그의 최초 실제 오류를 찾아 같은 PR 범위에서 수정한다. 외부 CI는 URL과 상태만 기록한다.
9. push 후 변경 영향에 필요한 검증만 새 SHA에서 반복한다.
10. 필수 CI checks가 진행 중이면 상태 변화가 예상되는 간격으로 poll하고 60초 이내에 사용자에게 상태를 갱신한다. 봇 리뷰 check(CodeRabbit 등)는 필수 CI가 아니므로 기다리지 않는다(0.1 참고). 동일 SHA의 동일 결과를 반복 출력하지 않는다.

## 7. i18n 처리

0. cue·Cue 안 React MFE 키(`apps.cue.*`·`react.*`)는 같은 PR에서 `apps/cue/src/lib/i18n/locales/{ko,en,ja}.ts`를 직접 고치고 `locales.test.ts`로 검사한다. 시트 행·생성 Action이 없으니 아래 1~6은 contract·`packages.*` 키에만 적용한다(2026-11-04, `i18n` 스킬).
1. 신규·변경 키를 `i18n` 스킬의 앱별 포맷으로 정리한다.
2. contract·packages 생성 locale 파일을 직접 수정하지 않는다.
3. `AGENTS.md`가 시트 자동 입력을 금지하면 복사 가능한 행을 사용자에게 전달하고 시트 반영 확인을 기다린다. 이 단계는 생략하거나 우회하지 않는다. 행은 마크다운 표가 아니라 `text` 코드블록 안 탭 구분 줄로 준다(`i18n` 스킬 공통 규칙 5).
4. 시트 반영 확인 후 관련 i18n workflow를 실행하고 완료를 기다린다. [allibee-actions.md](references/allibee-actions.md)를 따른다.
5. 생성 PR diff가 허용된 locale 경로에만 있는지 확인하고 checks 통과 후 생성 PR만 스쿼시 머지(`gh pr merge --squash`)한다.
6. 생성 결과가 없으면 대상 시트와 workflow 로그를 확인한다. generated 파일을 수동 생성하지 않는다.

## 8. 타입 생성 처리

1. BE schema가 바뀌었거나 사용자가 타입 생성을 명시한 경우 대상 앱의 type workflow를 실행한다.
2. 실행 전 같은 고정 생성 브랜치의 open PR과 stale remote branch를 확인한다.
3. stale branch의 소유권이 불명확하면 삭제하거나 덮어쓰지 않는다.
4. workflow run ID를 고정해 완료를 기다린다.
5. 생성 PR diff가 허용된 API generated 경로에만 있는지 확인하고 build와 checks 통과 후 생성 PR만 스쿼시 머지(`gh pr merge --squash`)한다.
6. 생성 PR이 없으면 `no changes`와 실패를 로그로 구분한다.

## 9. 생성 Action과 최신화

1. workflow는 `develop` 최신 SHA에서 실행한다.
2. 고정 생성 브랜치 workflow는 동시에 여러 번 실행하지 않는다.
3. 생성 PR merge 후 `git fetch origin --prune`으로 base SHA를 갱신한다.
4. feature PR base가 `cueAi`이면 `develop`을 shared `cueAi`에 저장소 방식으로 반영한다. `cueAi`를 리베이스하거나 force push하지 않는다.
5. 생성 PR commit을 feature branch에 cherry-pick하지 말고 최신 base를 반영한다.
6. 공개 feature branch를 rebase해야 하면 원본 SHA를 기록하고 `--force-with-lease`만 사용한다.
7. 최신화 후 검증·리뷰·CI 루프로 돌아간다.

## 10. 완료 게이트

다음 조건을 모두 만족해야 완료로 판정한다.

- head SHA가 마지막 검증 SHA와 같다.
- 4절 TC가 모두 `PASS` 이거나, 남은 `BLOCKED_*` 가 질문 목록에 올라 있다. 시안 차이는 모두 수정됐거나 사유가 있다.
- 필수 checks가 모두 성공했다.
- unresolved actionable review thread가 없다.
- mergeable 상태이며 base 최신화가 끝났다.
- 관련 i18n·type 생성 PR이 merge됐다.
- 마지막 **화면 출력이 바뀐** 코드 변경 후 동일 조건의 final screenshot이 있다. 이후 커밋이 렌더링을 바꾸지 않았으면 직전 캡처를 재사용하고 그 근거를 handoff에 남긴다.
- **완료 보고 직전에 `check-pr-screenshot-storage.js`를 실행해 성공했다.** 이 스크립트 실행은 모드·작업 크기와 무관하게 생략할 수 없는 마지막 게이트다. UI 변경 여부를 스스로 판단해 건너뛰지 않는다 — 스크립트가 diff에서 자동 판정한다. 성공 출력 한 줄(`uiChange=`, `attachmentRequired=`, `attachment=` 포함)을 최종 handoff에 그대로 인용한다. 이 출력이 없는 완료 보고는 완료가 아니다.
- 위 스크립트 기준으로 PR 증빙용 스크린샷이 base 이후 Git 히스토리에 없고, PR 본문 또는 댓글에는 GitHub `user-attachments` URL(웹 세션 없으면 `ytw418/pr-assets` raw URL fallback)로 첨부됐다.
- `deep` 장기 실행이나 직전에 상태가 변한 CI·리뷰가 있으면 같은 SHA에서 30초 이상 간격의 두 번의 조회가 모두 clean이다. 일반 `fast`·`standard`는 마지막 단일 clean 조회로 충분하다.

게이트를 통과해도 feature PR은 머지하지 않는다. 스크린샷과 결과를 PR에 남기고 사용자가 확인해 머지할 수 있도록 URL과 상태를 전달한다. feature PR도 팀 정책상 스쿼시 머지가 기본이므로 handoff에 스쿼시 머지 기준임을 명시한다.

## 11. deep 시간 예산 종료

1. 마감 10분 전 새 대규모 수정을 시작하지 않는다.
2. 실행 중인 안전한 검증을 마무리하고 worktree를 일관된 상태로 둔다.
3. 완료 게이트를 못 채웠으면 남은 실패, 마지막 clean SHA, 실행 중인 checks, 다음 행동을 남긴다.
4. 사용자가 자리를 비운 동안 질문이 필요한 제품 결정이 생기면 가능한 다른 검증을 계속하고 그 결정만 차단 항목으로 남긴다.

## 12. 최종 handoff

**완료·차단 어느 경우든 handoff 직후 반드시 `PushNotification`으로 사용자에게 알린다** (PR URL·상태 한 줄). 사용자는 루프가 도는 동안 자리를 비우므로, 알림 없이 텍스트 보고만 남기는 것은 미완료다.

다음을 보고하고 feature PR은 열린 상태로 둔다.

- feature PR과 자동 merge한 생성 PR URL
- 최종 head SHA (캡처 SHA가 다르면 "렌더링 동일" 근거 한 줄)
- 프리뷰 댓글 등록 여부와 run 생성 여부(1회 조회 결과, 배포 완료는 보고 대상 아님)
- 실행한 검증과 리뷰 대응
- `check-pr-screenshot-storage.js` 성공 출력 한 줄
- 근거 목록(티켓·댓글·원페이저 키·시안 경로 또는 `시안 없음`), route, viewport, final screenshot 경로
- TC 결과 요약(종류별 PASS/FAIL/BLOCKED 수)과 시안 차이 목록·탐색 QA 발견
- 질문 목록(근거 충돌·미정 정책) — Jira 댓글이 아니라 이 보고로 넘긴다
- i18n·type Action 결과
- baseline·환경·외부 차단 사항
- `Ready to merge` 또는 남은 작업
