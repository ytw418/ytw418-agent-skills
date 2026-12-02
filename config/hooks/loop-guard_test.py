#!/usr/bin/env python3
"""loop-guard 상태 전이·호스트별 가이드 주입(비차단) 검증 테스트."""
import importlib.util
import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
HOOK_PATH = os.path.join(HERE, "loop-guard.py")

spec = importlib.util.spec_from_file_location("lg", HOOK_PATH)
lg = importlib.util.module_from_spec(spec)
spec.loader.exec_module(lg)


def test_claude_flow():
    with tempfile.TemporaryDirectory() as tmp:
        lg.STATE_DIR = os.path.join(tmp, "state")
        tp = os.path.join(tmp, "session.jsonl")
        open(tp, "w").close()
        sid = "s1"

        # 1) 새 질문 초기화
        assert lg.process_event({"hook_event_name": "UserPromptSubmit", "session_id": sid, "prompt": "버그 고쳐줘", "transcript_path": tp}) is None

        # 2) 수정→실패 반복 3회 시 다음 PreToolUse 에 연속 실패 가이드 주입(permissionDecision 없음 = 비차단)
        for i in range(3):
            lg.process_event({"hook_event_name": "PreToolUse", "session_id": sid, "transcript_path": tp, "tool_name": "Edit", "tool_input": {"file_path": "/a.ts"}})
            lg.process_event({"hook_event_name": "PostToolUse", "session_id": sid, "transcript_path": tp, "tool_name": "Edit", "tool_input": {"file_path": "/a.ts"}})
            lg.process_event({"hook_event_name": "PostToolUseFailure", "session_id": sid, "transcript_path": tp, "tool_name": "Bash", "tool_input": {"command": f"npm test -- {i}"}, "error": "exit 1"})

        out = lg.process_event({"hook_event_name": "PreToolUse", "session_id": sid, "transcript_path": tp, "tool_name": "Edit", "tool_input": {"file_path": "/a.ts"}})
        hso = out["hookSpecificOutput"]
        assert "permissionDecision" not in hso
        assert "연속 실패 3회" in hso["additionalContext"]

        # 3) rg 매치 없음(exit 1)은 실패 스트라이크로 세지 않음 & 명령 성공 시 스트라이크 리셋
        lg.process_event({"hook_event_name": "PostToolUse", "session_id": sid, "transcript_path": tp, "tool_name": "Bash", "tool_input": {"command": "npm test"}})
        for _ in range(3):
            lg.process_event({"hook_event_name": "PostToolUseFailure", "session_id": sid, "transcript_path": tp, "tool_name": "Bash", "tool_input": {"command": "rg missing_symbol src"}, "error": "exit 1"})
        assert lg.process_event({"hook_event_name": "PreToolUse", "session_id": sid, "transcript_path": tp, "tool_name": "Bash", "tool_input": {"command": "git status"}}) is None

        # 4) 다른 줄 범위 분할 읽기는 통과, 같은 구간 재읽기는 가이드, Edit 후 재읽기는 정상 통과
        assert lg.process_event({"hook_event_name": "PreToolUse", "session_id": sid, "transcript_path": tp, "tool_name": "Read", "tool_input": {"file_path": "/b.ts", "offset": 1, "limit": 100}}) is None
        assert lg.process_event({"hook_event_name": "PreToolUse", "session_id": sid, "transcript_path": tp, "tool_name": "Read", "tool_input": {"file_path": "/b.ts", "offset": 101, "limit": 100}}) is None
        dup = lg.process_event({"hook_event_name": "PreToolUse", "session_id": sid, "transcript_path": tp, "tool_name": "Read", "tool_input": {"file_path": "/b.ts", "offset": 1, "limit": 100}})
        assert "중복 읽기" in dup["hookSpecificOutput"]["additionalContext"]
        lg.process_event({"hook_event_name": "PreToolUse", "session_id": sid, "transcript_path": tp, "tool_name": "Edit", "tool_input": {"file_path": "/b.ts"}})
        assert lg.process_event({"hook_event_name": "PreToolUse", "session_id": sid, "transcript_path": tp, "tool_name": "Read", "tool_input": {"file_path": "/b.ts", "offset": 1, "limit": 100}}) is None

        # 5) 메인 대화 이미지 직접 읽기 경고 vs 서브에이전트는 허용
        img = lg.process_event({"hook_event_name": "PreToolUse", "session_id": sid, "transcript_path": tp, "tool_name": "Read", "tool_input": {"file_path": "/tmp/cap.png"}})
        assert "메인 대화 이미지" in img["hookSpecificOutput"]["additionalContext"]
        sub_tp = os.path.join(tmp, "s1", "subagents", "agent-1.jsonl")
        assert lg.process_event({"hook_event_name": "PreToolUse", "session_id": sid, "transcript_path": sub_tp, "tool_name": "Read", "tool_input": {"file_path": "/tmp/cap2.png"}}) is None


def test_antigravity_flow_and_cli():
    with tempfile.TemporaryDirectory() as tmp:
        lg.STATE_DIR = os.path.join(tmp, "state")
        cid = "conv-1"

        # 1) 첫 PreInvocation 은 빈 객체
        assert lg.process_event({"hookEventName": "PreInvocation", "conversationId": cid, "invocationNum": 1, "lastUserInput": "배포 확인해줘"}) == {}

        # 2) 명령어를 조금씩 바꿔가며 상태 폴링 3회 + sleep 2회 → PostToolUse 는 {}, 다음 PreInvocation 에 systemMessage 주입
        cmds = ["sleep 5 && gh pr checks 10", "gh run view 99", "sleep 5 && gh pr view 10"]
        for i, c in enumerate(cmds):
            res = lg.process_event({
                "hookEventName": "PostToolUse",
                "conversationId": cid,
                "lastUserInput": "배포 확인해줘",
                "stepIdx": i,
                "toolCall": {"id": f"t{i}", "name": "run_command", "args": {"CommandLine": c}},
            })
            assert res == {}

        inj = lg.process_event({"hookEventName": "PreInvocation", "conversationId": cid, "invocationNum": 2, "lastUserInput": "배포 확인해줘"})
        msg = inj["injectSteps"][0]["systemMessage"]["systemMessage"]
        assert "sleep 대기 반복" in msg and "상태 폴링" in msg
        assert "terminationBehavior" not in inj

        # 3) Stop 이후 같은 문구("계속")로 새 턴 시작 시 상태 정상 초기화
        stop_out = lg.process_event({"hookEventName": "Stop", "conversationId": cid, "terminationReason": "NO_TOOL_CALL", "continuationActive": False})
        assert stop_out == {"decision": "stop"}
        assert lg.process_event({"hookEventName": "PreInvocation", "conversationId": cid, "invocationNum": 3, "lastUserInput": "배포 확인해줘"}) == {}

        # 4) 실제 CLI 프로세스 실행 시 유효 JSON 반환 확인
        proc = subprocess.run(
            [sys.executable, HOOK_PATH],
            input=json.dumps({"hookEventName": "Stop", "conversationId": "cli-test"}),
            text=True,
            capture_output=True,
            check=True,
        )
        assert json.loads(proc.stdout) == {"decision": "stop"}


if __name__ == "__main__":
    test_claude_flow()
    test_antigravity_flow_and_cli()
    print("ok")
