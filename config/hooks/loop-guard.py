#!/usr/bin/env python3
"""
루프·토큰 낭비 가이드 하네스 — Claude Code · Antigravity 겸용 훅 (차단 없음, 가이드 메시지만 주입).

포착 패턴:
1. 연속 실패 루프 (3-Strike): 실행 명령이 3회·6회 연속 실패(중간 파일 수정 포함)하거나 도구 호출이 3회 연속 실패할 때
2. 수정 없는 중복 읽기: 같은 파일의 같은 구간을 수정 없이 다시 읽거나, 한 파일을 수정 없이 4번 이상 읽을 때
3. 상태 폴링 반복: sleep 대기나 상태 조회(gh pr/run, ps, lsof, curl localhost, tail, capture_terminal 등)를 반복 호출할 때
4. 반복 호출·단일 파일 과다 수정: 같은 파일 수정이 길어질 때(Antigravity 4·6회, Claude는 usage-budget 4회 이후 6회 심화 경고) 및 동일 호출 반복(Antigravity 3회)
5. 왕복(Round) 과다·메인 대화 이미지 직접 읽기: 한 질문 내 모델 왕복 15·28회 도달 시, 메인 세션에서 이미지를 직접 읽을 때

차단(deny / terminate)은 절대 하지 않고, 모델 컨텍스트에 방향 전환 가이드만 한 번씩 주입한다.
"""
import json
import os
import re
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
STATE_DIR = os.path.expanduser("~/.claude/loop-guard-state")  # hooks/state 는 slack-send-guard 보호 구역

DEFAULTS = {
    "cmd_fail_warn": 3,
    "cmd_fail_high": 6,
    "tool_fail_warn": 3,
    "poll_warn": 3,
    "sleep_warn": 2,
    "reread_chunks_warn": 5,
    "repeat_warn": 3,
    "edit_warn": 4,
    "edit_high": 6,
    "round_warn": 15,
    "round_high": 28,
    "state_ttl_days": 7,
}

READ_TOOLS = {"Read", "read_file", "view_file"}
EDIT_TOOLS = {
    "Edit", "Write", "MultiEdit", "NotebookEdit",
    "edit_file", "write_file", "multi_edit_file",
    "mcp__plugin_desktop-commander_desktop-commander__write_file",
    "mcp__plugin_desktop-commander_desktop-commander__edit_block",
}
CMD_TOOLS = {
    "Bash", "run_command",
    "mcp__paseo__send_terminal_keys", "mcp_paseo_send_terminal_keys",
    "mcp__plugin_desktop-commander_desktop-commander__start_process",
    "mcp__plugin_desktop-commander_desktop-commander__interact_with_process",
}
POLL_TOOLS = {
    "mcp__paseo__capture_terminal", "mcp_paseo_capture_terminal",
}
IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp")

# 매치 없음(exit 1)이 정상 결과일 수 있는 순수 탐색 명령은 명령 실패 스트라이크에서 제외
BENIGN_EXIT1_CMDS = {"grep", "egrep", "fgrep", "rg", "ag", "diff", "which", "lsof", "pgrep", "test", "["}

POLL_CMD_RE = re.compile(
    r"(?:^|[;&|\n]\s*)(?:"
    r"gh\s+(?:pr\s+(?:checks|view|status)|run\s+(?:view|list|watch))|"
    r"ps\s+|pgrep\s+|lsof\s+|"
    r"docker\s+(?:ps|logs)|kubectl\s+(?:get|logs)|"
    r"tail\s+|"
    r"curl\s+[^\n]*(?:localhost|127\.0\.0\.1)"
    r")\b"
)
SLEEP_CMD_RE = re.compile(r"(?:^|[;&|\n]\s*)sleep\s+\d+")


def load_config():
    cfg = dict(DEFAULTS)
    for base in (HERE, os.path.expanduser("~/.claude/hooks")):
        path = os.path.join(base, "loop-guard.json")
        if os.path.exists(path):
            try:
                with open(path, "r", encoding="utf-8") as f:
                    cfg.update(json.load(f))
                break
            except (OSError, ValueError):
                pass
    return cfg


def fresh_state(user_input="", transcript_offset=0):
    return {
        "updated_at": time.time(),
        "turn_ended": False,
        "user_input": user_input or "",
        "rounds": 0,
        "total_calls": 0,
        "transcript_offset": transcript_offset,
        "seen_msg_ids": [],
        "cmd_fail_streak": 0,
        "tool_fail_streak": 0,
        "poll_count": 0,
        "sleep_count": 0,
        "reads": {},        # path -> list of range_key
        "edits": {},        # path -> int
        "calls": {},        # sig -> int
        "image_reads": 0,
        "warned": [],       # 이미 내보낸 경고 키 (중복 주입 방지)
        "pending_hints": [],
    }


def detect_host(data):
    if "hookEventName" in data:
        return "antigravity", data.get("hookEventName") or ""
    if "hook_event_name" in data:
        return "claude", data.get("hook_event_name") or ""
    return "unknown", ""


def safe_default_output(host, event):
    if host == "antigravity":
        if event == "PreToolUse":
            return {"decision": "allow"}
        if event == "Stop":
            return {"decision": "stop"}
        return {}
    return None


def state_file_for(host, data):
    os.makedirs(STATE_DIR, exist_ok=True)
    if host == "antigravity":
        cid = data.get("conversationId") or "default"
        raw = f"agy_{cid}"
    else:
        sid = data.get("session_id") or "default"
        aid = data.get("agent_id") or ""
        if not aid:
            tp = data.get("transcript_path") or ""
            if "/subagents/" in tp:
                aid = os.path.basename(tp).replace(".jsonl", "")
        raw = f"claude_{sid}_{aid}" if aid else f"claude_{sid}"
    safe = re.sub(r"[^\w.-]", "_", raw)[:160]
    return os.path.join(STATE_DIR, safe + ".json")


def load_state(path):
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                st = json.load(f)
            if isinstance(st, dict) and "warned" in st:
                return st
        except (OSError, ValueError):
            pass
    return fresh_state()


def save_state(path, st):
    st["updated_at"] = time.time()
    st["seen_msg_ids"] = st.get("seen_msg_ids", [])[-300:]
    st["warned"] = st.get("warned", [])[-200:]
    tmp = f"{path}.{os.getpid()}.tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(st, f, ensure_ascii=False)
        os.replace(tmp, path)
    except OSError:
        try:
            if os.path.exists(tmp):
                os.remove(tmp)
        except OSError:
            pass


def cleanup_old_states(ttl_days):
    cutoff = time.time() - ttl_days * 86400
    try:
        for name in os.listdir(STATE_DIR):
            if not name.endswith(".json"):
                continue
            full = os.path.join(STATE_DIR, name)
            try:
                if os.path.getmtime(full) < cutoff:
                    os.remove(full)
            except OSError:
                pass
    except OSError:
        pass


def file_size(path):
    try:
        return os.path.getsize(path) if path else 0
    except OSError:
        return 0


def count_claude_rounds(st, transcript_path):
    """transcript 증분에서 assistant message.id 개수를 세어 병렬 호출과 순차 왕복을 정확히 구분한다."""
    if not transcript_path or not os.path.exists(transcript_path):
        return
    offset = st.get("transcript_offset", 0)
    try:
        with open(transcript_path, "rb") as f:
            size = os.path.getsize(transcript_path)
            if offset > size:
                offset = 0
            f.seek(offset)
            chunk = f.read()
    except OSError:
        return
    end = chunk.rfind(b"\n") + 1
    if end <= 0:
        return
    seen = set(st.get("seen_msg_ids", []))
    added = 0
    for line in chunk[:end].splitlines():
        if b'"assistant"' not in line:
            continue
        try:
            entry = json.loads(line)
        except ValueError:
            continue
        if entry.get("type") != "assistant":
            continue
        mid = (entry.get("message") or {}).get("id")
        if mid:
            if mid in seen:
                continue
            seen.add(mid)
        added += 1
    st["rounds"] = st.get("rounds", 0) + added
    st["seen_msg_ids"] = list(seen)
    st["transcript_offset"] = offset + end


def extract_tool(host, data):
    if host == "antigravity":
        tc = data.get("toolCall") or {}
        return tc.get("name") or "", tc.get("args") or {}
    return data.get("tool_name") or "", data.get("tool_input") or {}


def extract_path(args):
    for k in ("file_path", "Path", "path", "notebook_path"):
        v = args.get(k)
        if isinstance(v, str) and v.strip():
            return os.path.normpath(v.strip())
    return ""


def extract_read_range(args):
    parts = []
    for k in ("offset", "limit", "StartLine", "EndLine", "ByteOffset"):
        if args.get(k) is not None:
            parts.append(f"{k}={args[k]}")
    return ",".join(parts) if parts else "full"


def extract_command(tool, args):
    if tool in ("Bash", "run_command"):
        cmd = args.get("command") or args.get("CommandLine") or ""
        return cmd if isinstance(cmd, str) else ""
    if tool in ("mcp__paseo__send_terminal_keys", "mcp_paseo_send_terminal_keys"):
        keys = args.get("keys") or ""
        return keys if isinstance(keys, str) else ""
    if "command" in args and isinstance(args["command"], str):
        return args["command"]
    return ""


def is_benign_search_cmd(cmd):
    stripped = cmd.strip()
    if not stripped or any(op in stripped for op in ("&&", "||", ";", "\n")):
        return False
    first_seg = stripped.split("|")[0].strip().split()
    if not first_seg:
        return False
    prog = os.path.basename(first_seg[0])
    return prog in BENIGN_EXIT1_CMDS


def is_subagent(host, data):
    if host == "claude":
        tp = data.get("transcript_path") or ""
        return bool(data.get("agent_id")) or "/subagents/" in tp
    return False


def user_asked_for_image(user_input, img_path):
    low = (user_input or "").lower()
    base = os.path.basename(img_path).lower()
    if base and base in low:
        return True
    if any(ext in low for ext in IMAGE_EXTS):
        return True
    return any(kw in low for kw in ("직접 봐", "직접 읽", "이 사진", "이 이미지", "첨부한", "스크린샷 봐"))


def warn_once(st, key, message):
    warned = st.setdefault("warned", [])
    if key in warned:
        return None
    warned.append(key)
    return message


def queue_hint(st, hint):
    if hint and hint not in st.setdefault("pending_hints", []):
        st["pending_hints"].append(hint)


def pop_hints_text(st):
    hints = st.get("pending_hints") or []
    st["pending_hints"] = []
    return "\n".join(hints) if hints else ""


def check_round_budget(st, cfg):
    rounds = st.get("rounds", 0)
    if rounds >= cfg["round_high"]:
        return warn_once(
            st, "round_high",
            f"[루프 가이드 — 장기 왕복] 이번 질문에서 모델 왕복이 {rounds}회에 달했다. "
            "루프에 빠졌거나 한 질문 범위가 너무 큰 상태다. 남은 작업을 정리해 마무리하거나, "
            "지금까지 확인한 내용과 막힌 지점을 사용자에게 짧게 보고하고 끊어 간다."
        )
    if rounds >= cfg["round_warn"]:
        return warn_once(
            st, "round_warn",
            f"[낭비 가이드 — 왕복 과다] 이번 질문에서 모델 왕복이 {rounds}회를 넘었다(왕복마다 전체 대화를 다시 읽어 토큰이 급증한다). "
            "단건 조회·수정을 하나씩 끊어 호출하지 말고 병렬 호출이나 스크립트 1회 실행으로 묶고, 넓은 탐색은 가벼운 서브에이전트로 분리한다."
        )
    return None


def inspect_tool_call(host, st, tool, args, cfg, is_sub=False):
    """도구 호출 패턴(중복 읽기, 폴링, 반복 수정, 이미지 읽기, 반복 호출)을 점검해 새 힌트 목록을 돌려준다."""
    hints = []
    if not tool:
        return hints

    st["total_calls"] = st.get("total_calls", 0) + 1
    cmd = extract_command(tool, args)
    path = extract_path(args)

    # 1) 수정 도구가 호출되면 해당 파일의 이전 읽기 기록을 초기화(수정 후 확인 읽기는 정상)하고 수정 횟수를 센다
    if tool in EDIT_TOOLS and path:
        st.get("reads", {}).pop(path, None)
        edits = st.setdefault("edits", {})
        edits[path] = edits.get(path, 0) + 1
        cnt = edits[path]
        base = os.path.basename(path)
        if cnt >= cfg["edit_high"]:
            h = warn_once(
                st, f"edit_high:{path}",
                f"[루프 가이드 — 반복 수정] {base} 파일을 이번 질문에서만 {cnt}번째 수정 중이다. "
                "부분 땜질이 꼬이고 있을 가능성이 높으니 데이터 구조와 상태 전이를 먼저 정리한 뒤 한 번에 고친다."
            )
            if h:
                hints.append(h)
        elif host == "antigravity" and cnt >= cfg["edit_warn"]:
            # Claude 에서는 usage-budget.py 가 4회 경고를 이미 내보내므로 중복을 피한다
            h = warn_once(
                st, f"edit_warn:{path}",
                f"[루프 가이드 — 반복 수정] {base} 파일을 {cnt}번째 고치고 있다. "
                "고치고 되돌리기를 반복하고 있지 않은지 점검하고, 원인을 한 줄로 정리한 뒤 수정한다."
            )
            if h:
                hints.append(h)

    # 2) 읽기 도구: 메인 대화 이미지 직접 읽기 & 수정 없는 중복 읽기 점검
    if tool in READ_TOOLS and path:
        low_path = path.lower()
        if low_path.endswith(IMAGE_EXTS) and not is_sub:
            st["image_reads"] = st.get("image_reads", 0) + 1
            allowed_first = user_asked_for_image(st.get("user_input", ""), path) and st["image_reads"] == 1
            if not allowed_first:
                h = warn_once(
                    st, "main_image_read",
                    f"[낭비 가이드 — 메인 대화 이미지] {os.path.basename(path)} 이미지를 메인 대화에서 직접 읽고 있다(끝날 때까지 매 왕복마다 다시 읽힌다). "
                    "사용자가 직접 보라고 지정한 1장이 아니면 가벼운 서브에이전트에 맡겨 '맞음/다름 + 차이점' 글만 돌려받고, 다 쓴 캡처는 지운다."
                )
                if h:
                    hints.append(h)

        rng = extract_read_range(args)
        reads = st.setdefault("reads", {})
        prev = reads.setdefault(path, [])
        same_range_seen = rng in prev or ("full" in prev)
        prev.append(rng)
        base = os.path.basename(path)
        if same_range_seen:
            h = warn_once(
                st, f"reread:{path}:{rng}",
                f"[낭비 가이드 — 중복 읽기] {base} 의 이미 읽은 구간({rng})을 수정 없이 다시 읽고 있다. "
                "이번 대화 컨텍스트에 이미 들어 있는 내용은 다시 읽지 말고, 긴 파일은 필요한 줄 범위만 지정해 읽는다."
            )
            if h:
                hints.append(h)
        elif len(prev) >= cfg["reread_chunks_warn"]:
            h = warn_once(
                st, f"reread_many:{path}",
                f"[낭비 가이드 — 쪼개 읽기] {base} 파일을 수정 없이 {len(prev)}번 나눠 읽고 있다. "
                "찾는 심볼·줄 번호를 grep 으로 먼저 좁혀 필요한 구간만 한 번에 읽는다."
            )
            if h:
                hints.append(h)

    # 3) 대기(sleep) 및 상태 폴링 감지
    is_poll = (
        tool in POLL_TOOLS
        or (tool == "manage_task" and args.get("Action") == "status")
        or bool(cmd and POLL_CMD_RE.search(cmd))
    )
    has_sleep = bool(cmd and SLEEP_CMD_RE.search(cmd))

    if has_sleep:
        st["sleep_count"] = st.get("sleep_count", 0) + 1
        if st["sleep_count"] >= cfg["sleep_warn"]:
            h = warn_once(
                st, "sleep_poll",
                f"[낭비 가이드 — sleep 대기 반복] sleep 이 포함된 명령을 {st['sleep_count']}번째 실행 중이다. "
                "짧은 sleep 으로 상태를 폴링하지 말고 백그라운드 실행 완료 알림이나 조건 대기 스크립트 1회 실행으로 바꾼다."
            )
            if h:
                hints.append(h)

    if is_poll:
        st["poll_count"] = st.get("poll_count", 0) + 1
        if st["poll_count"] >= cfg["poll_warn"]:
            h = warn_once(
                st, "status_poll",
                f"[낭비 가이드 — 상태 폴링] 상태·로그 확인 호출을 {st['poll_count']}회 반복 중이다(호출마다 전체 컨텍스트 재읽기 비용 발생). "
                "반복 조회를 멈추고 백그라운드 태스크 완료 알림, subscribe_change_request, 또는 단일 대기 스크립트를 사용한다."
            )
            if h:
                hints.append(h)

    # 4) 완전 동일 호출 반복 (Antigravity 전용 — Claude 는 usage-budget.py 가 3회에 이미 경고함)
    if host == "antigravity":
        sig = tool + ":" + (cmd if cmd else json.dumps(args, sort_keys=True))[:300]
        calls = st.setdefault("calls", {})
        calls[sig] = calls.get(sig, 0) + 1
        if calls[sig] >= cfg["repeat_warn"]:
            h = warn_once(
                st, f"repeat:{sig}",
                f"[루프 가이드 — 동일 호출 반복] 같은 {tool} 호출을 {calls[sig]}번째 반복했다. "
                "대기 중이면 백그라운드 알림을 기다리고, 실패 반복이면 인자나 접근 방식을 바꾼다."
            )
            if h:
                hints.append(h)

    return hints


def record_tool_outcome(st, tool, args, failed, cfg):
    """도구 성공·실패 결과를 반영해 연속 실패(3-Strike) 힌트를 만든다."""
    cmd = extract_command(tool, args)
    is_cmd = tool in CMD_TOOLS

    if failed:
        if is_cmd and is_benign_search_cmd(cmd):
            return []
        st["tool_fail_streak"] = st.get("tool_fail_streak", 0) + 1
        if is_cmd:
            st["cmd_fail_streak"] = st.get("cmd_fail_streak", 0) + 1

        cf = st.get("cmd_fail_streak", 0)
        tf = st.get("tool_fail_streak", 0)
        hints = []
        if cf >= cfg["cmd_fail_high"]:
            h = warn_once(
                st, "cmd_fail_high",
                f"[루프 가이드 — 연속 실패 {cf}회] 수정과 재실행에도 명령이 {cf}회 연속 실패하고 있다. "
                "지금 방향의 코드 수정을 멈춘다: ① 당연하다고 여긴 전제를 한 줄로 적어 검증하거나(Attack the Premise), "
                "② paseo-committee 로 제3자 원인 분석을 받거나, ③ 지금까지 확인한 사실만 추려 사용자에게 방향을 묻는다."
            )
            if h:
                hints.append(h)
        elif cf >= cfg["cmd_fail_warn"]:
            h = warn_once(
                st, "cmd_fail_warn",
                f"[루프 가이드 — 연속 실패 {cf}회] 명령 실행이 {cf}회 연속 실패했다(수정→실패 반복 포함). "
                "코드를 바로 덧대지 말고 잠시 멈춰 지금 가정한 원인이 실제 에러 원문·로그와 맞는지 먼저 확인한다(Attack the Premise)."
            )
            if h:
                hints.append(h)
        elif tf >= cfg["tool_fail_warn"]:
            h = warn_once(
                st, "tool_fail_warn",
                f"[루프 가이드 — 도구 오류 반복] 도구 호출이 {tf}회 연속 오류를 냈다. "
                "같은 방식으로 재시도하지 말고 경로·권한·도구 스키마를 먼저 확인한다."
            )
            if h:
                hints.append(h)
        return hints

    # 성공한 경우
    st["tool_fail_streak"] = 0
    if is_cmd and not is_benign_search_cmd(cmd):
        st["cmd_fail_streak"] = 0
        # 명령이 성공적으로 통과했으면 다음 새로운 문제에서도 3-Strike 경고가 다시 작동할 수 있게 풀어 준다
        warned = st.get("warned") or []
        st["warned"] = [w for w in warned if w not in ("cmd_fail_warn", "cmd_fail_high", "tool_fail_warn")]
    return []


def handle_claude(event, data, cfg):
    path = state_file_for("claude", data)
    tp = data.get("transcript_path") or ""

    if event == "UserPromptSubmit":
        cleanup_old_states(cfg["state_ttl_days"])
        st = fresh_state(user_input=data.get("prompt") or "", transcript_offset=file_size(tp))
        save_state(path, st)
        return None

    st = load_state(path)

    if event == "PostToolUse":
        tool, args = extract_tool("claude", data)
        record_tool_outcome(st, tool, args, failed=False, cfg=cfg)
        save_state(path, st)
        return None

    if event == "PostToolUseFailure":
        tool, args = extract_tool("claude", data)
        for h in record_tool_outcome(st, tool, args, failed=True, cfg=cfg):
            queue_hint(st, h)
        save_state(path, st)
        return None

    if event == "PreToolUse":
        count_claude_rounds(st, tp)
        round_hint = check_round_budget(st, cfg)
        if round_hint:
            queue_hint(st, round_hint)
        tool, args = extract_tool("claude", data)
        for h in inspect_tool_call("claude", st, tool, args, cfg, is_sub=is_subagent("claude", data)):
            queue_hint(st, h)
        combined = pop_hints_text(st)
        save_state(path, st)
        if combined:
            return {
                "hookSpecificOutput": {
                    "hookEventName": "PreToolUse",
                    "additionalContext": combined,
                }
            }
        return None

    return None


def handle_antigravity(event, data, cfg):
    path = state_file_for("antigravity", data)
    user_input = data.get("lastUserInput") or ""

    if event == "SessionStart":
        cleanup_old_states(cfg["state_ttl_days"])
        save_state(path, fresh_state(user_input=user_input))
        return {}

    st = load_state(path)

    if event == "Stop":
        if not data.get("continuationActive"):
            st["turn_ended"] = True
            save_state(path, st)
        return {"decision": "stop"}

    if event == "PreInvocation":
        inv_num = data.get("invocationNum") or 0
        prev_input = st.get("user_input") or ""
        # 직전 턴이 종료되었거나 새 사용자 입력으로 바뀐 경우 턴 카운터 초기화
        if st.get("turn_ended") or (prev_input and user_input and user_input != prev_input) or inv_num == 1:
            cleanup_old_states(cfg["state_ttl_days"])
            st = fresh_state(user_input=user_input)
        elif not prev_input and user_input:
            st["user_input"] = user_input

        st["rounds"] = st.get("rounds", 0) + 1
        round_hint = check_round_budget(st, cfg)
        if round_hint:
            queue_hint(st, round_hint)

        combined = pop_hints_text(st)
        save_state(path, st)
        if combined:
            return {
                "injectSteps": [
                    {
                        "systemMessage": {
                            "systemMessage": combined,
                        }
                    }
                ]
            }
        return {}

    if event == "PostToolUse":
        if not st.get("user_input") and user_input:
            st["user_input"] = user_input
        tool, args = extract_tool("antigravity", data)
        for h in inspect_tool_call("antigravity", st, tool, args, cfg, is_sub=False):
            queue_hint(st, h)
        failed = bool(data.get("error"))
        for h in record_tool_outcome(st, tool, args, failed=failed, cfg=cfg):
            queue_hint(st, h)
        save_state(path, st)
        return {}

    if event == "PreToolUse":
        return {"decision": "allow"}

    return {}


def process_event(data, cfg=None):
    cfg = cfg or load_config()
    host, event = detect_host(data)
    if host == "claude":
        return handle_claude(event, data, cfg)
    if host == "antigravity":
        return handle_antigravity(event, data, cfg)
    return None


def main():
    host, event = "unknown", ""
    try:
        raw = sys.stdin.read()
        if not raw.strip():
            return 0
        data = json.loads(raw)
        host, event = detect_host(data)
        out = process_event(data)
    except Exception:
        out = safe_default_output(host, event)

    if out is not None:
        print(json.dumps(out, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
