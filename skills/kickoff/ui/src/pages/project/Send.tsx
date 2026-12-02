import { api, type SendVia, type TaskDetail } from "../../lib/api";
import { indexIds, sendRoute, sourceOf } from "../../lib/stages";
import { Button, useOverlay } from "../../ui";

/** 보낼 질문을 보낼 곳(질문 근거 → 0장 출처 → 작업 id)별로 묶은 버튼. 누르면 요청만 남기고, 대화창에서 승인받아 보낸다 */
export function SendButtons({ d, qids, refresh }: { d: TaskDetail; qids: string[]; refresh?: () => void }) {
  const { toast } = useOverlay();
  const ids = indexIds(d);
  const groups = new Map<string, { via: SendVia; target: string; qids: string[] }>();
  for (const q of qids) {
    const r = sendRoute(ids.get(q)?.["근거"] ?? "", sourceOf(d), d.check.task_id);
    if (r) groups.set(`${r.via} ${r.target}`, { ...r, qids: [...(groups.get(`${r.via} ${r.target}`)?.qids ?? []), q] });
  }
  if (!groups.size) return null;
  const send = async (g: { via: SendVia; target: string; qids: string[] }) => {
    try { await api.requestSend(d.slug, g.qids, g.via, g.target); toast("요청했어요. 대화창에서 보낼 곳과 글을 확인해 주세요"); refresh?.(); }
    catch (e) { toast((e as Error).message); }
  };
  return (
    <div className="sn-actions">
      {[...groups.values()].map((g) => {
        const asked = g.qids.every((q) => d.requests?.send?.[q]);
        return (
          <Button key={`${g.via} ${g.target}`} size="sm" variant="weak" disabled={asked} onClick={() => send(g)}>
            {asked ? "요청함 · 대화창에서 승인해 주세요" : g.via === "slack" ? "Slack 스레드로 보내기" : `Jira ${g.target} 댓글로 보내기`} · {g.qids.join(", ")}
          </Button>
        );
      })}
    </div>
  );
}

/** 보낸 질문의 Slack 스레드·Jira 댓글에서 새 답을 찾아 달라는 요청. 읽기만 하고, 답이 있으면 '답 옴'으로 바뀐다 */
export function SyncButton({ d, refresh }: { d: TaskDetail; refresh: () => void }) {
  const { toast } = useOverlay();
  const asked = !!d.requests?.sync;
  const sync = async () => {
    try { await api.requestSync(d.slug); toast("요청했어요. 대화창에서 답을 확인할게요"); refresh(); }
    catch (e) { toast((e as Error).message); }
  };
  return (
    <Button size="sm" variant="light" disabled={asked} onClick={sync}>
      {asked ? "답 확인 요청함 · 대화창에서 확인 중이에요" : "답 확인하기"}
    </Button>
  );
}
