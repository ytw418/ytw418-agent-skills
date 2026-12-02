---
trigger: always_on
---

# Claude 와 같은 규칙·스킬·기억을 쓴다 (2026-11-03 사용자 요청)

사용자는 Claude Code 와 일하며 쌓은 규칙·스킬·기억을 Antigravity 에서도 그대로 쓰기를 원한다.

- **규칙**: 전역 규칙 `~/.gemini/GEMINI.md` 는 Claude 전역 규칙과 같은 파일(`ytw418-agent-skills/config/CLAUDE.md` 링크)이다. 그 규칙을 따른다. 작업 저장소의 `AGENTS.md`·`CLAUDE.md` 는 Antigravity 가 저장소 규칙으로 읽는다. 사용자에게 쓰는 글은 한국어다.
- **공통 맥락**: 새 작업을 시작할 때 `~/Desktop/bhsn/ytw418-agent-skills/config/USER_CONTEXT.md` 를 먼저 읽는다.
- **기억 읽기**: Claude 기억은 프로젝트별로 `~/.claude/projects/<작업 경로>/memory/MEMORY.md` 에 있다. `<작업 경로>` 는 절대 경로의 영문·숫자가 아닌 글자(`/` `.` `_` 등)를 `-` 로 바꾼 이름이다(예: `/Users/yoonseongjun/Desktop/pro/bredy_app` → `-Users-yoonseongjun-Desktop-pro-bredy-app`). 작업 시작 때 이 인덱스를 읽고, 주제와 관련된 메모 파일만 골라 읽는다. 메모의 PR·버전·상태는 당시 기록이니 현재 상태라고 말하기 전에 실제로 확인한다.
- **기억 쓰기**: 사용자가 기억해 달라고 하거나, 다음 세션에도 필요한 사용자 결정·피드백이 생기면 같은 `memory/` 폴더에 Claude 와 같은 형식(파일 하나에 사실 하나, frontmatter `name`·`description`·`metadata.type`, 본문에 **Why:**·**How to apply:**)으로 쓰고 `MEMORY.md` 에 한 줄을 더한다. 같은 내용의 메모가 있으면 새로 만들지 말고 고친다.
- **스킬**: Claude 스킬(`~/.claude/skills`)이 이 플러그인의 스킬로 실려 있다. 요청이 스킬 설명에 맞으면 그 `SKILL.md` 를 읽고 따른다.
- **Claude 전용인 것**: 차단용 훅(`db-guard.py`·`prod-deploy-guard.py` 등)·`Agent`/`Skill` 도구·모델 이름(Opus·Fable·haiku)·`/compact` 는 여기 없다(`loop-guard.py` 루프·낭비 가이드만 이 플러그인 `hooks.json` 으로 함께 돈다). 차단 훅이 막아 주지 않으므로 DB 안전·운영 배포 허락·사용량 규칙은 스스로 지킨다. 서브에이전트 위임 지시는 Antigravity 에 있는 기능으로 바꿔 읽거나 직접 한다.
