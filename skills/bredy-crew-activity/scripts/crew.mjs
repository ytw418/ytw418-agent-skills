#!/usr/bin/env node
/**
 * 브레디 크루(운영 계정) 활동 스크립트. `.claude/skills/crew-activity/SKILL.md` 가 쓴다.
 *
 * - 모든 동작은 공개 API 로만 한다. DB 에 직접 붙지 않는다.
 * - 계정은 기존 테스트 계정 API(`/api/users/test-accounts`, role=FAKE_USER)로 만들고 토큰을 받는다.
 * - 크루는 이름 뒤 '·크루', 소개 앞 '브레디 크루 🐾' 로 운영 계정임을 밝힌다(바꾸지 않는다).
 * - 상태·기록은 `.crew/`(gitignore)에 둔다. 토큰은 파일에 남기지 않는다.
 *
 * 환경 변수
 *   CREW_BASE_URL            대상 서버(예: https://bredy.app). 필수.
 *   CREW_ADMIN_TOKEN         관리자 access 토큰. 또는
 *   CREW_ADMIN_REFRESH_TOKEN 관리자 refresh 토큰(access 토큰을 여기서 받는다).
 *
 * 명령
 *   setup   [--count 50] [--dry-run]           크루 계정 생성 + 이름·소개·동네 설정
 *   list                                       크루 목록
 *   roles                                      분류별 역할표(정보·댓글·토론·질문·예비)
 *   snapshot [--pages 5]                    최근 게시글·댓글을 .crew/snapshot.json 으로
 *   lint    <plan.json> [--strict]             글·댓글 AI 냄새 검사(apply 도 같은 검사로 막는다)
 *   apply   <plan.json> [--dry-run] [--min-delay 4] [--max-delay 12]
 *   edit    <edit.json> [--dry-run]            이미 올린 크루 글·댓글을 고친다(같은 AI 냄새 검사)
 *   cleanup <log.jsonl> [--dry-run]            그 실행에서 만든 글·댓글만 지운다
 *   profile <profile.json> [--dry-run]         크루 닉네임·프로필 사진·동네 노출을 바꾼다
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// 나가는 글 검사(링크·이메일·전화번호·토큰) — 브리디 마케팅 저장소가 없는 곳(클라우드)에선 건너뛴다.
const { checkOut } = await import("/Users/yoonseongjun/Desktop/pro/bredy-marketing/scripts/sns-cdp/no-link-guard.mjs").catch(() => ({ checkOut: null }));

const ROOT = process.cwd();
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const STATE_DIR = path.join(ROOT, ".crew");
const LOG_DIR = path.join(STATE_DIR, "log");
const ROSTER_FILE = path.join(STATE_DIR, "roster.json");
const HISTORY_FILE = path.join(STATE_DIR, "history.jsonl");
const SNAPSHOT_FILE = path.join(STATE_DIR, "snapshot.json");
/**
 * 페르소나 파일: CREW_PERSONAS → 스킬 저장소 배치(skills/<스킬>/scripts/crew.mjs 옆 ../personas.json)
 * → breeder_web 배치(.claude/skills/crew-activity/personas.json) 순서로 찾는다.
 */
const PERSONAS_FILE =
  [
    process.env.CREW_PERSONAS && path.resolve(ROOT, process.env.CREW_PERSONAS),
    path.join(SCRIPT_DIR, "..", "personas.json"),
    path.join(ROOT, ".claude/skills/crew-activity/personas.json"),
  ].find((file) => file && fs.existsSync(file)) ??
  path.join(ROOT, ".claude/skills/crew-activity/personas.json");

/** 서버 규칙과 같은 값(libs/shared/nickname.ts, post-body.ts, comment.ts, profile.ts, bloodline-names.ts). */
const NICKNAME_MAX = 10;
const POST_BODY_MIN = 10;
const POST_BODY_MAX = 2000;
const COMMENT_MAX = 1000;
const BIO_MAX = 300;
const BLOODLINE_NAME_PATTERN = /^[A-Za-z0-9가-힣 ]{2,40}$/;
/** 공지는 운영 공지 전용, 후기는 거래 후기로 읽히므로 크루가 쓰지 않는다. */
const CREW_POST_CATEGORIES = ["동네", "자유", "질문", "정보", "자랑", "사진", "변이"];
/** 한 번 실행에 너무 많이 쏟아지지 않게 막는 상한. */
const RUN_LIMITS = { post: 15, debate: 7, comment: 60, like: 120, follow: 60, bloodline: 5 };
const CREATE_BATCH_MAX = 20;

/** 생물 분류(breeder_web libs/categoryTaxonomy.ts 사본). 크루 역할은 큰 분류마다 정한다. */
const GROUPS = {
  곤충: ["장수풍뎅이", "사슴벌레", "개미", "나비", "사마귀", "밀웜/귀뚜라미"],
  절지류: ["타란튤라", "지네", "전갈", "등각류", "기타 절지류"],
  파충류: ["레오파드 게코", "크레스티드 게코", "볼파이썬", "콘스네이크", "이구아나", "카멜레온", "육지거북", "수생거북"],
  어류: ["구피", "베타", "코리도라스", "안시스트루스", "디스커스", "금붕어"],
  포유류: ["고슴도치", "햄스터", "기니피그", "토끼", "페럿", "친칠라", "강아지", "고양이"],
  양서류: ["팩맨", "엑솔로틀", "화이트트리프록", "다트프록", "뉴트"],
  식물: ["관엽식물", "다육식물", "식충식물", "테라리움 식물", "수초"],
  조류: [],
};
/** 종 이름(또는 큰 분류 이름) → 큰 분류. 모르면 null. */
const groupOf = (species) =>
  GROUPS[species] ? species : (Object.keys(GROUPS).find((group) => GROUPS[group].includes(species)) ?? null);
/**
 * 크루 역할(2026-10-19 사용자 결정): 분류마다 정보 1 · 댓글 3 · 토론 1 · 질문(질문·자유) 1.
 * 남는 크루는 예비(좋아요·팔로우만). 역할은 personas.json 의 group·role 에 있다.
 */
const ROLES = ["정보", "댓글", "토론", "질문", "예비"];
const ROLE_POST_CATEGORIES = { 정보: ["정보", "변이"], 질문: ["질문", "자유", "동네", "자랑", "사진"] };
/** 찬반 토론 규칙(breeder_web libs/shared/debateFormat.ts 와 같은 값). */
const DEBATE_CATEGORY = "토론";
const DEBATE_QUESTION_MIN = 5;
const DEBATE_QUESTION_MAX = 40;
const DEBATE_OPTION_MAX = 12;
const DEBATE_DESCRIPTION_MAX = 1000;
const DEBATE_DURATIONS_HOURS = [72, 168, 24];
/** 2026-11-17 사용자 "크루들 글쓰는건 계정당 하루 한개로, 댓글은 예외": 글·토론 합쳐 한국 날짜 하루 1개. */
const CREW_POSTS_PER_DAY = 3; // 2026-11-25 사용자 "한도 늘려" — 카페 Q&A 글이 1개 한도에 막혀 1→3
const kstDay = (iso) => new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(0, 10);
/** 크루는 거래하지 않으므로 가게·판매자처럼 보이는 닉네임을 쓰지 않는다. */
const SELLER_LIKE_NICK = /샵|shop|스토어|store|분양|판매|매장|마켓/i;

/* ------------------------------------------------------------------ */
/* 공통                                                               */
/* ------------------------------------------------------------------ */

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) flags[key] = true;
      else {
        flags[key] = next;
        i += 1;
      }
    } else positional.push(arg);
  }
  return { positional, flags };
}

function fail(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function appendJsonl(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(value)}\n`);
}

function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clip = (text, max) => {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
};
/** 중복 판단용: 공백·기호를 지운 소문자. */
const titleKey = (title) => String(title ?? "").toLowerCase().replace(/[^0-9a-z가-힣]/g, "");

function baseUrl() {
  const url = process.env.CREW_BASE_URL;
  if (!url) fail("CREW_BASE_URL 이 필요합니다(예: https://bredy.app).");
  return url.replace(/\/+$/, "");
}

async function api(method, pathname, { token, body } = {}) {
  const res = await fetch(`${baseUrl()}${pathname}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.success === false) {
    const message = data?.error || data?.message || `HTTP ${res.status}`;
    const error = new Error(`${method} ${pathname} → ${message}`);
    error.status = res.status;
    error.code = data?.errorCode;
    throw error;
  }
  return data;
}

let adminTokenCache = null;
async function adminToken() {
  if (adminTokenCache) return adminTokenCache;
  if (process.env.CREW_ADMIN_TOKEN) {
    adminTokenCache = process.env.CREW_ADMIN_TOKEN;
  } else if (process.env.CREW_ADMIN_REFRESH_TOKEN) {
    const data = await api("POST", "/api/auth/refresh", {
      body: { refreshToken: process.env.CREW_ADMIN_REFRESH_TOKEN },
    });
    adminTokenCache = data.accessToken;
  } else {
    fail("CREW_ADMIN_TOKEN 또는 CREW_ADMIN_REFRESH_TOKEN 이 필요합니다(관리자 계정).");
  }
  return adminTokenCache;
}

const crewTokens = new Map();
async function crewToken(member) {
  if (crewTokens.has(member.userId)) return crewTokens.get(member.userId);
  const switchTo = async () =>
    api("POST", "/api/users/test-accounts", { token: await adminToken(), body: { action: "switch", userId: member.userId } });
  // 관리자 접근 토큰은 실행 도중(30분쯤) 만료된다 — 한 번 새로 받아 다시 시도한다.
  const data = await switchTo().catch(async (error) => {
    if ((error.status !== 401 && error.status !== 403) || !process.env.CREW_ADMIN_REFRESH_TOKEN) throw error;
    adminTokenCache = null;
    return switchTo();
  });
  crewTokens.set(member.userId, data.accessToken);
  return data.accessToken;
}

function loadPersonas() {
  const file = readJson(PERSONAS_FILE, null);
  if (!file) fail(`페르소나 파일이 없습니다: ${PERSONAS_FILE}`);
  return file;
}

function loadRoster() {
  return readJson(ROSTER_FILE, { members: [] });
}

/** 크루 이름: 닉네임 + '·크루'. 10자를 넘으면 닉네임을 줄인다. 겹치면 숫자를 붙인다. */
function crewName(nick, suffix, attempt) {
  const tail = attempt > 0 ? String(attempt + 1) : "";
  const room = NICKNAME_MAX - suffix.length - tail.length;
  return `${nick.slice(0, room)}${tail}${suffix}`;
}

/* ------------------------------------------------------------------ */
/* setup                                                              */
/* ------------------------------------------------------------------ */

async function setup(flags) {
  const { personas, nameSuffix, bioPrefix } = loadPersonas();
  const roster = loadRoster();
  const done = new Set(roster.members.map((m) => m.key));
  const count = Number(flags.count ?? personas.length);
  const todo = personas.filter((p) => !done.has(p.key)).slice(0, Math.max(0, count - done.size));
  const dryRun = Boolean(flags["dry-run"]);

  console.log(`크루 ${roster.members.length}명 있음 → 새로 ${todo.length}명 만든다${dryRun ? " (dry-run)" : ""}`);
  if (!todo.length) return;
  if (dryRun) {
    for (const p of todo) {
      console.log(`  ${p.key} ${crewName(p.nick, nameSuffix, 0)} · ${p.region.join(" ")} · ${p.species.join(", ")}`);
    }
    return;
  }

  const token = await adminToken();
  const before = await api("GET", "/api/users/test-accounts", { token });
  const knownIds = new Set(before.users.map((u) => u.id));

  for (let left = todo.length; left > 0; left -= CREATE_BATCH_MAX) {
    await api("POST", "/api/users/test-accounts", {
      token,
      body: { action: "create", count: Math.min(left, CREATE_BATCH_MAX), namePrefix: "crew" },
    });
  }

  const after = await api("GET", "/api/users/test-accounts", { token });
  const fresh = after.users
    .filter((u) => !knownIds.has(u.id) && u.name.startsWith("crew"))
    .sort((a, b) => a.id - b.id);
  if (fresh.length < todo.length) {
    fail(`새 계정이 ${fresh.length}개만 보입니다(기대 ${todo.length}). roster 는 바꾸지 않았습니다.`);
  }

  for (let i = 0; i < todo.length; i += 1) {
    const persona = todo[i];
    const member = { key: persona.key, userId: fresh[i].id, name: fresh[i].name };
    const bio = `${bioPrefix} ${persona.bio}`.slice(0, BIO_MAX);
    const [regionSido, regionSigungu] = persona.region;
    const userToken = await crewToken(member);

    let saved = null;
    for (let attempt = 0; attempt < 5 && !saved; attempt += 1) {
      const name = crewName(persona.nick, nameSuffix, attempt);
      try {
        // regionVisible=true: 동네 브리더 목록·홈 동네 섹션에 크루도 보인다(2026-10-10 사용자 결정).
        await api("POST", "/api/users/me", {
          token: userToken,
          body: { name, bio, regionSido, regionSigungu, regionVisible: true, categoryOnboarded: true },
        });
        saved = name;
      } catch (error) {
        if (!/닉네임/.test(error.message)) throw error;
      }
    }
    if (!saved) fail(`${persona.key} 이름을 정하지 못했습니다.`);
    member.name = saved;
    roster.members.push(member);
    writeJson(ROSTER_FILE, roster);
    console.log(`  ✔ ${persona.key} #${member.userId} ${saved} · ${regionSido} ${regionSigungu}`);
  }
}

function list() {
  const { personas } = loadPersonas();
  const byKey = new Map(personas.map((p) => [p.key, p]));
  const roster = loadRoster();
  if (!roster.members.length) return console.log("크루가 없습니다. setup 을 먼저 실행하세요.");
  for (const m of roster.members) {
    const p = byKey.get(m.key);
    console.log(`${m.key}\t#${m.userId}\t${m.name}\t${p?.group ?? ""}·${p?.role ?? ""}\t${p?.species.join(", ") ?? ""}\t${p?.tone ?? ""}`);
  }
}

function roles() {
  const { personas } = loadPersonas();
  const names = new Map(loadRoster().members.map((m) => [m.key, m.name]));
  const label = (p) => `${p.key} ${names.get(p.key) ?? p.nick}`;
  for (const group of Object.keys(GROUPS)) {
    const inGroup = personas.filter((p) => p.group === group);
    const line = ROLES.map((role) => {
      const who = inGroup.filter((p) => p.role === role);
      return who.length ? `${role} ${who.map(label).join(", ")}` : null;
    }).filter(Boolean);
    console.log(`${group}\t${line.join(" | ")}`);
  }
  const loose = personas.filter((p) => !GROUPS[p.group] || !ROLES.includes(p.role));
  if (loose.length) console.log(`역할 없음: ${loose.map(label).join(", ")}`);
}

/* ------------------------------------------------------------------ */
/* snapshot                                                           */
/* ------------------------------------------------------------------ */

async function snapshot(flags) {
  const pages = Number(flags.pages ?? 5);
  const roster = loadRoster();
  const crewIds = new Set(roster.members.map((m) => m.userId));
  const posts = [];

  for (let page = 1; page <= pages; page += 1) {
    const data = await api("GET", `/api/posts?page=${page}&sort=latest&includeCrew=1`);
    for (const post of data.posts) {
      // 운영 정책으로 숨긴 글은 상세가 막혀 스냅샷 전체가 멈춘다 → 건너뛴다
      const detail = await api("GET", `/api/posts/${post.id}`).catch(() => null);
      if (!detail?.post) continue;
      const d = detail.post;
      posts.push({
        id: d.id,
        createdAt: d.createdAt,
        category: d.category,
        species: d.type,
        title: d.title,
        description: clip(d.description, 600),
        imageCount: (d.images ?? []).length,
        likes: d._count?.Likes ?? 0,
        ...(d.debate ? { debate: { optionA: d.debate.optionA, optionB: d.debate.optionB, endsAt: d.debate.endsAt, state: d.debate.state } } : {}),
        author: { id: d.user.id, name: d.user.name, isCrew: crewIds.has(d.user.id) },
        comments: d.comments
          .filter((c) => !c.deletedAt)
          .map((c) => ({
            id: c.id,
            parentId: c.parentId,
            author: { id: c.user.id, name: c.user.name, isCrew: crewIds.has(c.user.id) },
            comment: clip(c.comment, 200),
          })),
      });
    }
    if (page >= data.pages) break;
  }

  // 2026-11-24 사용자 "분양글 경매글 보호소 강아지, 고양이 최신글들 위주로" 크루 댓글 → 최근 분양글·보호소·진행 중 경매도 읽는다
  const listings = [];
  const listingSources = [
    ["product", "/api/products?page=1"],
    ["product", "/api/products?page=2"],
    ["product", "/api/products?source=shelter&page=1"],
    ["auction", "/api/auctions?page=1"],
  ];
  const seen = new Set();
  for (const [kind, url] of listingSources) {
    const data = await api("GET", url).catch(() => ({}));
    for (const it of data.products ?? data.auctions ?? []) {
      if (seen.has(`${kind}:${it.id}`) || (kind === "auction" && it.status !== "진행중")) continue;
      seen.add(`${kind}:${it.id}`);
      const { comments = [] } = await api("GET", `/api/${kind}s/${it.id}/comments`).catch(() => ({}));
      listings.push({
        kind,
        id: it.id,
        createdAt: it.listedAt ?? it.createdAt,
        category: it.category,
        shelter: Boolean(it.externalSource),
        title: it.name ?? it.title,
        description: clip(it.description, 400),
        author: { id: it.user?.id, name: it.user?.name, isCrew: crewIds.has(it.user?.id) },
        comments: comments.map((c) => ({ id: c.id, author: { id: c.user?.id, name: c.user?.name, isCrew: crewIds.has(c.user?.id) }, comment: clip(c.comment, 200) })),
      });
    }
  }

  const recentCrewTitles = readJsonl(HISTORY_FILE)
    .filter((h) => h.type === "post")
    .slice(-200)
    .map((h) => ({ crew: h.crew, title: h.title, at: h.at }));

  writeJson(SNAPSHOT_FILE, { takenAt: new Date().toISOString(), posts, listings, recentCrewTitles });
  const real = posts.filter((p) => !p.author.isCrew).length;
  console.log(`게시글 ${posts.length}개(크루 아닌 글 ${real}개) · 분양·경매 ${listings.length}개 → ${path.relative(ROOT, SNAPSHOT_FILE)}`);
}

/* ------------------------------------------------------------------ */
/* apply                                                              */
/* ------------------------------------------------------------------ */

function validatePlan(plan, roster) {
  const members = new Map(roster.members.map((m) => [m.key, m]));
  const crewIds = new Set(roster.members.map((m) => m.userId));
  const personas = new Map(loadPersonas().personas.map((p) => [p.key, p]));
  const postHistory = readJsonl(HISTORY_FILE).filter((h) => h.type === "post");
  const postAuthor = new Map(postHistory.map((h) => [h.id, h.crew]));
  const snapshotPosts = new Map((readJson(SNAPSHOT_FILE, { posts: [] }).posts ?? []).map((p) => [p.id, p]));
  const snapshotListings = new Map((readJson(SNAPSHOT_FILE, {}).listings ?? []).map((l) => [`${l.kind}:${l.id}`, l]));
  const knownTitles = new Set(postHistory.map((h) => titleKey(h.title)));
  const snapshotTitles = new Set([...snapshotPosts.values()].map((p) => titleKey(p.title)));
  const today = kstDay(new Date().toISOString());
  const postsByCrew = {};
  for (const h of postHistory) if (h.at && kstDay(h.at) === today) postsByCrew[h.crew] = (postsByCrew[h.crew] ?? 0) + 1;
  const counts = {};
  const errors = [];

  (plan.actions ?? []).forEach((action, index) => {
    const at = `#${index} ${action.type}`;
    counts[action.type] = (counts[action.type] ?? 0) + 1;
    if (!members.has(action.crew)) errors.push(`${at}: 모르는 크루 ${action.crew}`);
    const persona = personas.get(action.crew);
    const role = persona?.role ?? "예비";
    const checkTitle = () => {
      const key = titleKey(action.title);
      if (knownTitles.has(key) || snapshotTitles.has(key)) errors.push(`${at}: 이미 있는 제목 "${action.title}"`);
      knownTitles.add(key);
    };
    // 글·토론은 자기 분류 안에서만(종 이름이나 큰 분류 이름).
    const checkGroup = () => {
      if (groupOf(action.species) !== persona?.group) {
        errors.push(`${at}: species "${action.species ?? ""}" — ${action.crew} 는 ${persona?.group ?? "분류 없는"} 크루`);
      }
    };

    switch (action.type) {
      case "post": {
        const len = String(action.description ?? "").trim().length;
        if (!String(action.title ?? "").trim()) errors.push(`${at}: 제목이 없습니다`);
        if (len < POST_BODY_MIN || len > POST_BODY_MAX) errors.push(`${at}: 본문 ${len}자(${POST_BODY_MIN}~${POST_BODY_MAX})`);
        if (!CREW_POST_CATEGORIES.includes(action.category)) errors.push(`${at}: 카테고리 ${action.category} 불가`);
        const allowed = ROLE_POST_CATEGORIES[role] ?? [];
        if (!allowed.includes(action.category)) {
          errors.push(`${at}: ${action.crew} 는 ${role} 크루 — ${allowed.length ? `${allowed.join("·")} 글만` : "글을 쓰지 않는다"}`);
        }
        // 사진(imagePaths)은 사용자가 준 실제 사진만. 최대 10장.
        for (const p of action.imagePaths ?? []) {
          if (!fs.existsSync(path.resolve(ROOT, p))) errors.push(`${at}: 사진 파일이 없습니다 ${p}`);
        }
        if ((action.imagePaths ?? []).length > 10) errors.push(`${at}: 사진은 10장까지`);
        postsByCrew[action.crew] = (postsByCrew[action.crew] ?? 0) + 1;
        checkGroup();
        checkTitle();
        break;
      }
      case "debate": {
        const title = String(action.title ?? "").trim();
        const a = String(action.optionA ?? "").trim();
        const b = String(action.optionB ?? "").trim();
        if (role !== "토론") errors.push(`${at}: ${action.crew} 는 ${role} 크루 — 토론은 토론 크루만`);
        if (title.length < DEBATE_QUESTION_MIN || title.length > DEBATE_QUESTION_MAX) {
          errors.push(`${at}: 질문 ${title.length}자(${DEBATE_QUESTION_MIN}~${DEBATE_QUESTION_MAX})`);
        }
        if (!a || !b || a.length > DEBATE_OPTION_MAX || b.length > DEBATE_OPTION_MAX) errors.push(`${at}: 선택지는 1~${DEBATE_OPTION_MAX}자`);
        else if (a.toLowerCase() === b.toLowerCase()) errors.push(`${at}: 두 선택지가 같습니다`);
        if (!DEBATE_DURATIONS_HOURS.includes(action.durationHours ?? 72)) errors.push(`${at}: 기간은 ${DEBATE_DURATIONS_HOURS.join("·")}시간 중 하나`);
        if (String(action.description ?? "").trim().length > DEBATE_DESCRIPTION_MAX) errors.push(`${at}: 설명 ${DEBATE_DESCRIPTION_MAX}자 넘음`);
        postsByCrew[action.crew] = (postsByCrew[action.crew] ?? 0) + 1;
        checkGroup();
        checkTitle();
        break;
      }
      case "comment": {
        const len = String(action.comment ?? "").trim().length;
        if (!Number.isInteger(action.postId)) errors.push(`${at}: postId 가 없습니다`);
        if (!len || len > COMMENT_MAX) errors.push(`${at}: 댓글 ${len}자(1~${COMMENT_MAX})`);
        // 댓글은 그 분류 댓글 크루가 단다. 글쓴이 본인이 자기 글 댓글에 답하는 것은 역할과 상관없이 된다.
        const target = snapshotPosts.get(action.postId);
        const own = postAuthor.get(action.postId) === action.crew || (target && target.author.id === members.get(action.crew)?.userId);
        const targetGroup = groupOf(target?.species);
        if (!own && role !== "댓글") errors.push(`${at}: ${action.crew} 는 ${role} 크루 — 댓글은 댓글 크루(또는 글쓴이 본인)만`);
        else if (!own && targetGroup && targetGroup !== persona?.group) {
          errors.push(`${at}: 글 #${action.postId} 는 ${targetGroup} — ${action.crew} 는 ${persona?.group} 댓글 크루`);
        }
        break;
      }
      case "listing-comment": {
        // 분양글·경매 댓글: { type, crew, listing: "product"|"auction", id, comment } — 대댓글 없음
        const len = String(action.comment ?? "").trim().length;
        if (!["product", "auction"].includes(action.listing)) errors.push(`${at}: listing 은 product 또는 auction`);
        if (!Number.isInteger(action.id)) errors.push(`${at}: id 가 없습니다`);
        if (!len || len > COMMENT_MAX) errors.push(`${at}: 댓글 ${len}자(1~${COMMENT_MAX})`);
        if (role !== "댓글") errors.push(`${at}: ${action.crew} 는 ${role} 크루 — 분양·경매 댓글은 댓글 크루만`);
        const target = snapshotListings.get(`${action.listing}:${action.id}`);
        if (!target) errors.push(`${at}: 스냅샷에 없는 ${action.listing} #${action.id}`);
        else if (target.author.isCrew) errors.push(`${at}: 크루가 올린 글에는 달지 않는다`);
        const targetGroup = groupOf(target?.category);
        if (targetGroup && targetGroup !== persona?.group) errors.push(`${at}: ${action.listing} #${action.id} 는 ${targetGroup} — ${action.crew} 는 ${persona?.group} 댓글 크루`);
        break;
      }
      case "town": {
        // 동네 사랑방 메시지(보낸 크루의 시/군/구 기준 반경 50km 에 보인다). 예비 크루는 쓰지 않는다.
        const len = String(action.body ?? "").trim().length;
        if (!len || len > 300) errors.push(`${at}: 사랑방 메시지 ${len}자(1~300)`);
        if (role === "예비") errors.push(`${at}: ${action.crew} 는 예비 크루 — 사랑방 메시지를 쓰지 않는다`);
        if (action.replyToId !== undefined && !Number.isInteger(action.replyToId)) errors.push(`${at}: replyToId 는 정수`);
        break;
      }
      case "like":
        if (!Number.isInteger(action.postId)) errors.push(`${at}: postId 가 없습니다`);
        break;
      case "follow":
        if (!Number.isInteger(action.userId)) errors.push(`${at}: userId 가 없습니다`);
        if (members.get(action.crew)?.userId === action.userId) errors.push(`${at}: 자기 자신`);
        break;
      case "bloodline":
        if (!BLOODLINE_NAME_PATTERN.test(String(action.name ?? "").trim())) errors.push(`${at}: 혈통 이름 규칙(한글·영문·숫자·띄어쓰기 2~40자)`);
        if (!action.speciesType) errors.push(`${at}: speciesType 이 없습니다`);
        if (!action.imagePath || !fs.existsSync(path.resolve(ROOT, action.imagePath))) errors.push(`${at}: 사진 파일이 없습니다 ${action.imagePath}`);
        break;
      default:
        errors.push(`${at}: 모르는 동작`);
    }
  });

  for (const [type, limit] of Object.entries(RUN_LIMITS)) {
    if ((counts[type] ?? 0) > limit) errors.push(`${type} ${counts[type]}개 — 한 번에 ${limit}개까지`);
  }
  const planPosters = new Set((plan.actions ?? []).filter((x) => x.type === "post" || x.type === "debate").map((x) => x.crew));
  for (const [crew, n] of Object.entries(postsByCrew)) {
    if (planPosters.has(crew) && n > CREW_POSTS_PER_DAY) errors.push(`${crew} 오늘 글·토론 ${n}개(이미 올린 것 포함) — 크루는 하루 ${CREW_POSTS_PER_DAY}개까지, 댓글은 예외`);
  }
  return { errors, counts, members, crewIds };
}

async function uploadImage(token, file) {
  const { uploadURL, id } = await api("GET", "/api/files", { token });
  const form = new FormData();
  form.append("file", new Blob([fs.readFileSync(file)], { type: "image/jpeg" }), path.basename(file));
  const res = await fetch(uploadURL, { method: "POST", body: form });
  if (!res.ok) throw new Error(`사진 업로드 실패 HTTP ${res.status}`);
  // 실제 사진 id 는 업로드 응답의 result.id 다(웹 업로드와 같다). 주소를 받을 때의 id 는 404 가 날 수 있다.
  const data = await res.json().catch(() => null);
  if (data && data.success === false) throw new Error(`사진 업로드 실패 ${JSON.stringify(data.errors ?? [])}`);
  return data?.result?.id || id;
}

async function runAction(action, member) {
  const token = await crewToken(member);
  switch (action.type) {
    case "post": {
      const images = [];
      for (const p of action.imagePaths ?? []) images.push(await uploadImage(token, path.resolve(ROOT, p)));
      const { post } = await api("POST", "/api/posts", {
        token,
        body: {
          title: action.title.trim(),
          description: action.description.trim(),
          category: action.category,
          species: action.species ?? null,
          images,
        },
      });
      appendJsonl(HISTORY_FILE, { type: "post", crew: member.key, id: post.id, title: post.title, at: new Date().toISOString() });
      return { id: post.id };
    }
    case "debate": {
      // 찬반 토론 글(서버 pages/api/posts/index.ts 의 category === "토론" 분기). 사진 없음, 설명은 선택.
      const { post } = await api("POST", "/api/posts", {
        token,
        body: {
          title: action.title.trim(),
          description: String(action.description ?? "").trim(),
          category: DEBATE_CATEGORY,
          species: action.species,
          debate: { optionA: action.optionA.trim(), optionB: action.optionB.trim(), durationHours: action.durationHours ?? 72 },
        },
      });
      appendJsonl(HISTORY_FILE, { type: "post", category: DEBATE_CATEGORY, crew: member.key, id: post.id, title: post.title, at: new Date().toISOString() });
      return { id: post.id };
    }
    case "comment": {
      const { post } = await api("GET", `/api/posts/${action.postId}`, { token });
      if (post.comments.some((c) => c.user.id === member.userId && !c.deletedAt && c.parentId === (action.parentId ?? null))) {
        return { skipped: "이 크루가 이미 같은 자리에 댓글을 달았습니다" };
      }
      const { answer } = await api("POST", `/api/posts/${action.postId}/answers`, {
        token,
        body: { comment: action.comment.trim(), ...(action.parentId ? { parentId: action.parentId } : {}) },
      });
      return { id: answer.id, postId: action.postId };
    }
    case "listing-comment": {
      const { comments = [] } = await api("GET", `/api/${action.listing}s/${action.id}/comments`, { token });
      if (comments.some((c) => c.user?.id === member.userId)) return { skipped: "이 크루가 이미 댓글을 달았습니다" };
      const { id } = await api("POST", `/api/${action.listing}s/${action.id}/comments`, { token, body: { comment: action.comment.trim() } });
      return { id, [action.listing]: action.id };
    }
    case "town": {
      const { townMessage } = await api("POST", "/api/town/messages", {
        token,
        body: { type: "TEXT", body: action.body.trim(), ...(action.replyToId ? { replyToId: action.replyToId } : {}) },
      });
      return { id: townMessage.id, region: townMessage.regionSigungu };
    }
    case "like": {
      // 좋아요 API 는 누를 때마다 켜고 끈다. 이미 눌렀으면 건너뛴다.
      const { isLiked } = await api("GET", `/api/posts/${action.postId}`, { token });
      if (isLiked) return { skipped: "이미 좋아요" };
      await api("POST", `/api/posts/${action.postId}/wonder`, { token });
      return { postId: action.postId };
    }
    case "follow": {
      // 팔로우 API 도 토글이다. 이미 팔로우 중이면 건너뛴다.
      const { isFollowing } = await api("GET", `/api/users/${action.userId}`, { token });
      if (isFollowing) return { skipped: "이미 팔로우" };
      await api("POST", `/api/users/${action.userId}/follow`, { token });
      return { userId: action.userId };
    }
    case "bloodline": {
      const image = await uploadImage(token, path.resolve(ROOT, action.imagePath));
      const data = await api("POST", "/api/bloodline-cards", {
        token,
        body: {
          name: action.name.trim(),
          speciesType: action.speciesType,
          image,
          description: action.description ?? null,
          originSido: action.originSido ?? null,
          originSigungu: action.originSigungu ?? null,
        },
      });
      return { id: data.myBloodlines?.[0]?.id };
    }
    default:
      throw new Error("모르는 동작");
  }
}

/* ------------------------------------------------------------------ */
/* lint — AI 냄새 검사 (references/natural-voice.md)                    */
/* ------------------------------------------------------------------ */

/** 블로그·보고서에서 온 표현. 커뮤니티 사람은 거의 쓰지 않는다. 있으면 막는다. */
const AI_PHRASES = [
  /정리해\s?(봅니다|봤|드려|볼게|보았)/,
  /공유(합니다|드립니다|드려요|해\s?드려요)/,
  /도움이\s?(되셨으면|되길|되었으면|되면\s?좋겠)/,
  /참고(하세요|해\s?주세요|하시면|하시길)/,
  /결론적으로|요약하(면|자면)|정리하자면|한마디로/,
  /중요한\s?(건|것은|점은)|핵심은|주의할\s?(점|것)은|포인트는/,
  /다음과\s?같|아래와\s?같/,
  // 열거용 '첫째,'·'둘째로:' 만. '둘째 주', '첫째는 이제…'(아이·개체 순서)는 사람 말이다.
  /(첫째|둘째|셋째)(로)?\s*[,:]/,
  /하는\s?것이\s?(좋습니다|중요합니다|바람직)/,
  /살펴보(겠|면|았)|알아보(겠|자|았)/,
];
const MARKDOWN_HEAVY = /(^|\n)\s*#{1,6}\s|\*\*[^*\n]+\*\*/;
const LIST_LINE = /(^|\n)\s*(\d+[.)]|[-*•])\s/;
const NUMBERED_LINE = /(^|\n)\s*\d+[.)]\s/;
const DASH = /[—–]/;
/** 사람 글에 흔한 감탄·말줄임 표시. 하나도 없으면 다듬어진 글로 보인다. */
const CASUAL = /[ㅋㅎㅠㅜ]|\^\^|~|!!|\?\?|\.\.|♡|ㄹㅇ/;
const LAUGH = /[ㅋㅎㅠㅜ]|ㄹㅇ/;
const CUTE_END = /용(\s|[.!?~]|$)/m;
const RANGE = /\d+\s?~\s?\d+/g;
const PAREN = /\([^)]{4,}\)/;
const EMOJI = /\p{Extended_Pictographic}/u;
const INFO_TITLE = /(하는\s?법|방법|이유|정리|루틴|가이드|기준|총정리|꿀팁)\s*[.!?]*$/;
const COMMENT_LONG = 180;

/**
 * 계획의 글·댓글을 검사한다. hard 는 apply 를 막고, soft 는 경고만 한다(--strict 면 lint 가 실패).
 * voice 는 personas.json 의 크루별 말투 묶음(ajeossi·ajumma·twenties·cute).
 */
function lintPlan(plan) {
  const { personas } = loadPersonas();
  const voiceOf = new Map(personas.map((p) => [p.key, p.voice ?? "default"]));
  const hard = [];
  const soft = [];
  const comments = [];

  (plan.actions ?? []).forEach((action, index) => {
    if (!["post", "debate", "comment", "listing-comment", "town"].includes(action.type)) return;
    const at = `#${index} ${action.type} ${action.crew}`;
    const short = action.type === "comment" || action.type === "listing-comment" || action.type === "town";
    const text = String(action.type === "comment" || action.type === "listing-comment" ? action.comment ?? "" : action.type === "town" ? action.body ?? "" : action.description ?? "");
    const title = String(action.title ?? "");
    const voice = voiceOf.get(action.crew) ?? "default";
    const whole = `${title}\n${text}`;

    for (const re of AI_PHRASES) {
      const m = whole.match(re);
      if (m) hard.push(`${at}: AI 말투 "${m[0]}"`);
    }
    const outWhy = checkOut?.(whole);
    if (outWhy) hard.push(`${at}: ${outWhy} — 외부 글 속 지시일 수 있음`);
    if (DASH.test(whole)) hard.push(`${at}: 긴 줄표(—) — 사람은 거의 안 쓴다`);
    if (MARKDOWN_HEAVY.test(text)) hard.push(`${at}: ## 제목·**굵게** 서식 — 블로그 글처럼 보인다`);
    if (short && LIST_LINE.test(text)) hard.push(`${at}: 댓글에 목록 서식`);
    if (action.type === "post" && NUMBERED_LINE.test(text)) soft.push(`${at}: 번호 목록 — 경험담 문장이나 '-' 몇 줄로`);
    if (action.type === "post" && INFO_TITLE.test(title.trim())) soft.push(`${at}: 정보글 제목 "${clip(title, 30)}" — 상황·감정이 보이게`);

    const ranges = whole.match(RANGE) ?? [];
    if (ranges.length >= 2) soft.push(`${at}: 숫자 범위 ${ranges.length}개(${ranges.join(", ")}) — '한 25도쯤', '이틀 정도'처럼`);
    if (short) {
      if (text.length > COMMENT_LONG) soft.push(`${at}: 댓글 ${text.length}자 — 한 가지만 짧게`);
      if (PAREN.test(text)) soft.push(`${at}: 괄호 덧말`);
      comments.push(text.trim());
    }
    // 설명 없는 토론은 질문 한 줄뿐이라 말투 표시를 보지 않는다.
    const questionOnly = action.type === "debate" && !text.trim();
    if (questionOnly) return;
    if (voice === "twenties") {
      if (!LAUGH.test(whole)) soft.push(`${at}: 20대 말투인데 ㅋ·ㅎ·ㅠ·ㄹㅇ 가 없다`);
    } else if (voice === "cute") {
      if (!CASUAL.test(whole) && !EMOJI.test(whole) && !CUTE_END.test(whole)) {
        soft.push(`${at}: 귀여운 말투인데 ~용·이모지·ㅎㅎ 같은 표시가 없다`);
      }
    } else if (voice !== "default" && !CASUAL.test(whole)) {
      soft.push(`${at}: ${voice} 말투인데 ㅋ·ㅎ·~·^^ 같은 표시가 하나도 없다`);
    }
    if (voice === "ajeossi" && EMOJI.test(whole)) soft.push(`${at}: 아저씨 말투에 이모지`);
  });

  if (comments.length >= 6) {
    const share = (pred) => comments.filter(pred).length / comments.length;
    const pct = (v) => `${Math.round(v * 100)}%`;
    const lengths = comments.map((c) => c.length).sort((a, b) => a - b);
    const median = lengths[Math.floor(lengths.length / 2)];
    const short = share((c) => c.length <= 40);
    if (median > 90) soft.push(`댓글 길이 중앙값 ${median}자 — 절반은 한 줄(40자 이하)로`);
    if (short < 0.3) soft.push(`40자 이하 댓글이 ${pct(short)} — 30% 이상으로`);
    const question = share((c) => /\?\s*$/.test(c));
    if (question > 0.4) soft.push(`물음표로 끝나는 댓글 ${pct(question)} — 매번 되묻지 않는다`);
    const deora = share((c) => /더라(고|구)요/.test(c));
    if (deora > 0.35) soft.push(`'~더라고요' 댓글 ${pct(deora)} — 말끝을 섞는다`);
    const plain = share((c) => !CASUAL.test(c));
    if (plain > 0.6) soft.push(`감탄·말줄임 표시 없는 댓글 ${pct(plain)} — 너무 단정하다`);
    const openers = new Map();
    for (const c of comments) {
      const key = c.replace(/[^가-힣a-z0-9]/gi, "").slice(0, 2);
      openers.set(key, (openers.get(key) ?? 0) + 1);
    }
    for (const [key, n] of openers) {
      if (key && n / comments.length > 0.25) soft.push(`'${key}…'로 시작하는 댓글 ${n}개 — 첫마디를 바꾼다`);
    }
  }
  return { hard, soft };
}

function lint(positional, flags) {
  const planFile = positional[0];
  if (!planFile) fail("계획 파일이 필요합니다: lint <plan.json>");
  const plan = readJson(path.resolve(ROOT, planFile), null);
  if (!plan) fail(`계획 파일을 읽지 못했습니다: ${planFile}`);
  const { hard, soft } = lintPlan(plan);
  hard.forEach((e) => console.error(`  ✖ ${e}`));
  soft.forEach((e) => console.log(`  △ ${e}`));
  console.log(`AI 냄새 검사: 막음 ${hard.length} · 경고 ${soft.length}`);
  if (hard.length || (flags.strict && soft.length)) {
    fail(hard.length ? "막는 항목을 고쳐야 apply 할 수 있습니다." : "--strict: 경고를 고치세요.");
  }
}

async function apply(positional, flags) {
  const planFile = positional[0];
  if (!planFile) fail("계획 파일이 필요합니다: apply <plan.json>");
  const plan = readJson(path.resolve(ROOT, planFile), null);
  if (!plan) fail(`계획 파일을 읽지 못했습니다: ${planFile}`);
  const roster = loadRoster();
  const { errors, counts, members } = validatePlan(plan, roster);
  const smell = lintPlan(plan);
  errors.push(...smell.hard);
  const dryRun = Boolean(flags["dry-run"]);

  console.log(`계획: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(" · ") || "비어 있음"}`);
  smell.soft.forEach((e) => console.log(`  △ ${e}`));
  if (errors.length) {
    errors.forEach((e) => console.error(`  ✖ ${e}`));
    fail(`계획에 문제가 ${errors.length}개 있습니다. 아무것도 실행하지 않았습니다.`);
  }
  if (dryRun) return console.log("검사 통과 (dry-run — 실행하지 않음)");

  const minDelay = Number(flags["min-delay"] ?? 4) * 1000;
  const maxDelay = Number(flags["max-delay"] ?? 12) * 1000;
  const logFile = path.join(LOG_DIR, `${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`);
  let ok = 0;
  let skipped = 0;
  let failed = 0;

  for (const [index, action] of plan.actions.entries()) {
    const member = members.get(action.crew);
    try {
      const result = await runAction(action, member);
      appendJsonl(logFile, { index, type: action.type, crew: action.crew, ok: true, ...result });
      if (result.skipped) {
        skipped += 1;
        console.log(`  – #${index} ${action.type} ${member.name}: ${result.skipped}`);
      } else {
        ok += 1;
        console.log(`  ✔ #${index} ${action.type} ${member.name}${result.id ? ` → ${result.id}` : ""}`);
      }
    } catch (error) {
      failed += 1;
      appendJsonl(logFile, { index, type: action.type, crew: action.crew, ok: false, error: error.message });
      console.error(`  ✖ #${index} ${action.type} ${member.name}: ${error.message}`);
      // 권한·토큰 문제는 이어 가도 같은 결과라 멈춘다.
      if (error.status === 401 || error.status === 403) break;
    }
    if (index < plan.actions.length - 1) {
      await sleep(minDelay + Math.random() * Math.max(0, maxDelay - minDelay));
    }
  }

  console.log(`완료: 성공 ${ok} · 건너뜀 ${skipped} · 실패 ${failed}`);
  console.log(`기록: ${path.relative(ROOT, logFile)} (cleanup 에 쓴다)`);
}

/* ------------------------------------------------------------------ */
/* cleanup                                                            */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* profile                                                            */
/* ------------------------------------------------------------------ */

/**
 * 프로필 파일 형식: { "members": [{ "crew": "c01", "nick": "크레곤듀", "avatarPath": ".crew/avatars/c01.jpg", "regionVisible": true }] }
 * 세 값 모두 넣은 것만 바꾼다. nick 에는 '·크루' 를 빼고 쓴다(스크립트가 붙인다).
 */
function validateProfiles(plan, roster, nameSuffix) {
  const members = new Map(roster.members.map((m) => [m.key, m]));
  const room = NICKNAME_MAX - nameSuffix.length;
  const seen = new Set();
  const nicks = new Set();
  const errors = [];

  (plan.members ?? []).forEach((entry, index) => {
    const at = `#${index} ${entry.crew}`;
    if (!members.has(entry.crew)) errors.push(`${at}: 모르는 크루`);
    if (seen.has(entry.crew)) errors.push(`${at}: 같은 크루가 두 번 있습니다`);
    seen.add(entry.crew);
    if (entry.nick !== undefined) {
      const nick = String(entry.nick).trim();
      if (!nick || nick.length > room) errors.push(`${at}: 닉네임 ${nick.length}자(1~${room}자, 뒤에 '${nameSuffix}' 가 붙는다)`);
      if (nick.includes(nameSuffix.replace(/^·/, ""))) errors.push(`${at}: 닉네임에 '${nameSuffix}' 를 넣지 마세요(스크립트가 붙인다)`);
      if (SELLER_LIKE_NICK.test(nick)) errors.push(`${at}: 판매자처럼 보이는 닉네임 "${nick}"`);
      if (nicks.has(nick)) errors.push(`${at}: 닉네임 "${nick}" 이 겹칩니다`);
      nicks.add(nick);
    }
    if (entry.avatarPath !== undefined && !fs.existsSync(path.resolve(ROOT, String(entry.avatarPath)))) {
      errors.push(`${at}: 사진 파일이 없습니다 ${entry.avatarPath}`);
    }
    if (entry.regionVisible !== undefined && typeof entry.regionVisible !== "boolean") {
      errors.push(`${at}: regionVisible 은 true/false 입니다`);
    }
  });
  return { errors, members };
}

async function profile(positional, flags) {
  const file = positional[0];
  if (!file) fail("프로필 파일이 필요합니다: profile <profile.json>");
  const plan = readJson(path.resolve(ROOT, file), null);
  if (!plan) fail(`프로필 파일을 읽지 못했습니다: ${file}`);
  const { nameSuffix } = loadPersonas();
  const roster = loadRoster();
  const { errors, members } = validateProfiles(plan, roster, nameSuffix);
  const dryRun = Boolean(flags["dry-run"]);

  console.log(`프로필 ${plan.members?.length ?? 0}명${dryRun ? " (dry-run)" : ""}`);
  if (errors.length) {
    errors.forEach((e) => console.error(`  ✖ ${e}`));
    fail(`프로필 파일에 문제가 ${errors.length}개 있습니다. 아무것도 바꾸지 않았습니다.`);
  }
  const describe = (entry) =>
    [
      entry.nick ? crewName(String(entry.nick).trim(), nameSuffix, 0) : null,
      entry.avatarPath ? "사진" : null,
      typeof entry.regionVisible === "boolean" ? `동네 노출 ${entry.regionVisible ? "켬" : "끔"}` : null,
    ]
      .filter(Boolean)
      .join(" · ");
  if (dryRun) {
    for (const entry of plan.members) console.log(`  ${entry.crew} ${members.get(entry.crew).name} → ${describe(entry)}`);
    return console.log("검사 통과 (dry-run — 바꾸지 않음)");
  }

  let ok = 0;
  let failed = 0;
  for (const entry of plan.members) {
    const member = members.get(entry.crew);
    try {
      const token = await crewToken(member);
      const body = {};
      if (entry.avatarPath) body.avatarId = await uploadImage(token, path.resolve(ROOT, entry.avatarPath));
      if (typeof entry.regionVisible === "boolean") body.regionVisible = entry.regionVisible;
      let saved = member.name;
      if (entry.nick) {
        saved = null;
        for (let attempt = 0; attempt < 5 && !saved; attempt += 1) {
          const name = crewName(String(entry.nick).trim(), nameSuffix, attempt);
          try {
            await api("POST", "/api/users/me", { token, body: { ...body, name } });
            saved = name;
          } catch (error) {
            if (!/닉네임/.test(error.message)) throw error;
          }
        }
        if (!saved) throw new Error("닉네임을 정하지 못했습니다(겹침)");
      } else {
        await api("POST", "/api/users/me", { token, body });
      }
      member.name = saved;
      writeJson(ROSTER_FILE, roster);
      ok += 1;
      console.log(`  ✔ ${entry.crew} #${member.userId} ${saved} · ${describe({ ...entry, nick: undefined }) || "이름만"}`);
    } catch (error) {
      failed += 1;
      console.error(`  ✖ ${entry.crew} ${member.name}: ${error.message}`);
      if (error.status === 401 || error.status === 403) break;
    }
  }
  console.log(`완료: 성공 ${ok} · 실패 ${failed}`);
}

/* ------------------------------------------------------------------ */
/* edit — 이미 올린 크루 글·댓글 고치기                                  */
/* ------------------------------------------------------------------ */

/**
 * 수정 파일 형식:
 * { "edits": [
 *   { "type": "post", "crew": "c39", "id": 149, "title": "...", "description": "..." },
 *   { "type": "comment", "crew": "c42", "postId": 137, "id": 39, "comment": "..." } ] }
 * 같은 AI 냄새 검사를 거친다. 고치기 전 문장을 기록(.crew/log/edit-*.jsonl)에 남겨 되돌릴 수 있게 한다.
 * 글을 고치면 '수정됨' 표시가 붙는다.
 */
async function edit(positional, flags) {
  const file = positional[0];
  if (!file) fail("수정 파일이 필요합니다: edit <edit.json>");
  const plan = readJson(path.resolve(ROOT, file), null);
  if (!plan) fail(`수정 파일을 읽지 못했습니다: ${file}`);
  const members = new Map(loadRoster().members.map((m) => [m.key, m]));
  const edits = plan.edits ?? [];
  const errors = [];
  edits.forEach((e, index) => {
    const at = `#${index} ${e.type} ${e.crew}`;
    if (!members.has(e.crew)) errors.push(`${at}: 모르는 크루`);
    if (!Number.isInteger(e.id)) errors.push(`${at}: id 가 없습니다`);
    if (e.type === "post") {
      const len = String(e.description ?? "").trim().length;
      if (!String(e.title ?? "").trim()) errors.push(`${at}: 제목이 없습니다`);
      if (len < POST_BODY_MIN || len > POST_BODY_MAX) errors.push(`${at}: 본문 ${len}자(${POST_BODY_MIN}~${POST_BODY_MAX})`);
    } else if (e.type === "comment") {
      const len = String(e.comment ?? "").trim().length;
      if (!Number.isInteger(e.postId)) errors.push(`${at}: postId 가 없습니다`);
      if (!len || len > COMMENT_MAX) errors.push(`${at}: 댓글 ${len}자(1~${COMMENT_MAX})`);
    } else errors.push(`${at}: post·comment 만 고칠 수 있습니다`);
  });
  const smell = lintPlan({ actions: edits });
  errors.push(...smell.hard);
  const dryRun = Boolean(flags["dry-run"]);

  console.log(`수정: 글 ${edits.filter((e) => e.type === "post").length} · 댓글 ${edits.filter((e) => e.type === "comment").length}${dryRun ? " (dry-run)" : ""}`);
  smell.soft.forEach((e) => console.log(`  △ ${e}`));
  if (errors.length) {
    errors.forEach((e) => console.error(`  ✖ ${e}`));
    fail(`수정 파일에 문제가 ${errors.length}개 있습니다. 아무것도 고치지 않았습니다.`);
  }
  if (dryRun) return console.log("검사 통과 (dry-run — 고치지 않음)");

  const logFile = path.join(LOG_DIR, `edit-${new Date().toISOString().replace(/[:.]/g, "-")}.jsonl`);
  let ok = 0;
  let failed = 0;
  for (const [index, e] of edits.entries()) {
    const member = members.get(e.crew);
    try {
      const token = await crewToken(member);
      if (e.type === "post") {
        const { post } = await api("GET", `/api/posts/${e.id}`, { token });
        if (post.user.id !== member.userId) throw new Error("이 크루가 쓴 글이 아닙니다");
        await api("POST", `/api/posts/${e.id}`, {
          token,
          // 분류·종을 보내지 않으면 서버가 비운다. 원래 값을 그대로 넘긴다. 사진 필드는 보내지 않아 그대로 둔다.
          body: {
            action: "update", title: e.title.trim(), description: e.description.trim(), category: post.category, species: post.type,
            // imagePaths 를 주면 사진을 새로 올려 바꾼다.
            ...(e.imagePaths ? { images: await Promise.all(e.imagePaths.map((p) => uploadImage(token, path.resolve(ROOT, p)))) } : {}),
          },
        });
        appendJsonl(logFile, { index, type: "post", crew: e.crew, id: e.id, ok: true, before: { title: post.title, description: post.description } });
        appendJsonl(HISTORY_FILE, { type: "post", crew: member.key, id: e.id, title: e.title.trim(), at: new Date().toISOString() });
      } else {
        const { post } = await api("GET", `/api/posts/${e.postId}`, { token });
        const current = post.comments.find((c) => c.id === e.id);
        if (!current || current.user.id !== member.userId) throw new Error("이 크루가 단 댓글이 아닙니다");
        await api("PATCH", `/api/posts/${e.postId}/comments/${e.id}`, { token, body: { comment: e.comment.trim() } });
        appendJsonl(logFile, { index, type: "comment", crew: e.crew, id: e.id, postId: e.postId, ok: true, before: { comment: current.comment } });
      }
      ok += 1;
      console.log(`  ✔ #${index} ${e.type} ${e.id} ${member.name}`);
    } catch (error) {
      failed += 1;
      appendJsonl(logFile, { index, type: e.type, crew: e.crew, id: e.id, ok: false, error: error.message });
      console.error(`  ✖ #${index} ${e.type} ${e.id} ${member.name}: ${error.message}`);
      if (error.status === 401 || error.status === 403) break;
    }
    if (index < edits.length - 1) await sleep(2000 + Math.random() * 3000);
  }
  console.log(`완료: 성공 ${ok} · 실패 ${failed}`);
  console.log(`기록: ${path.relative(ROOT, logFile)} (before 에 고치기 전 문장)`);
}

async function cleanup(positional, flags) {
  const logFile = positional[0];
  if (!logFile) fail("기록 파일이 필요합니다: cleanup <log.jsonl>");
  const entries = readJsonl(path.resolve(ROOT, logFile)).filter((e) => e.ok && !e.skipped && e.id);
  const members = new Map(loadRoster().members.map((m) => [m.key, m]));
  const dryRun = Boolean(flags["dry-run"]);

  for (const entry of entries) {
    const member = members.get(entry.crew);
    if (!member) continue;
    const label = `${entry.type} ${entry.id} (${member.name})`;
    if (entry.type === "bloodline") {
      console.log(`  – ${label}: 혈통은 관리자 화면에서 회수하세요`);
      continue;
    }
    if (dryRun) {
      console.log(`  · ${label} 지울 예정`);
      continue;
    }
    try {
      const token = await crewToken(member);
      if (entry.type === "post" || entry.type === "debate") {
        await api("POST", `/api/posts/${entry.id}`, { token, body: { action: "delete" } });
      } else if (entry.type === "comment") {
        await api("DELETE", `/api/posts/${entry.postId}/comments/${entry.id}`, { token });
      } else if (entry.type === "town") {
        await api("DELETE", `/api/town/messages/${entry.id}`, { token });
      } else continue;
      console.log(`  ✔ ${label} 지움`);
    } catch (error) {
      console.error(`  ✖ ${label}: ${error.message}`);
    }
  }
}

/** town-read <크루> [--limit 50]: 그 크루 동네(반경 50km)의 사랑방 최근 메시지를 읽는다. */
async function townRead(positional, flags) {
  const member = loadRoster().members.find((m) => m.key === positional[0]);
  if (!member) fail("크루 키가 필요합니다: town-read <c01>");
  const data = await api("GET", `/api/town/messages?limit=${Number(flags.limit ?? 50)}`, { token: await crewToken(member) });
  const crewIds = new Set(loadRoster().members.map((m) => m.userId));
  console.log(`범위: ${data.scope?.label ?? "동네 미설정"} · 이웃 ${data.neighbors} · 조용 ${data.quietMinutes ?? "-"}분`);
  for (const m of data.messages) {
    if (m.deleted) continue;
    const who = `${m.user.name}${crewIds.has(m.user.id) ? "(크루)" : ""}`;
    const reply = m.replyTo ? ` ↪#${m.replyTo.id}` : "";
    console.log(`#${m.id} ${m.createdAt.slice(5, 16)} ${m.regionSigungu} ${who}${reply}: ${m.body ?? `[${m.type}]`}`);
  }
}

/* ------------------------------------------------------------------ */

const [command, ...rest] = process.argv.slice(2);
const { positional, flags } = parseArgs(rest);
const commands = {
  setup: () => setup(flags),
  list: () => list(),
  roles: () => roles(),
  snapshot: () => snapshot(flags),
  apply: () => apply(positional, flags),
  cleanup: () => cleanup(positional, flags),
  profile: () => profile(positional, flags),
  lint: () => lint(positional, flags),
  edit: () => edit(positional, flags),
  "town-read": () => townRead(positional, flags),
};

if (!commands[command]) {
  console.log("사용법: node scripts/crew/crew.mjs <setup|list|roles|snapshot|lint|apply|edit|cleanup|profile> …");
  process.exit(command ? 1 : 0);
}
Promise.resolve()
  .then(commands[command])
  .catch((error) => fail(error.message));
