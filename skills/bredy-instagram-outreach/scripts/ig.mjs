#!/usr/bin/env node
// 브리디 인스타 DM — 브리디 자동화 크롬(CDP 9222)의 자기 탭에서 보낸다(2026-10-18, 예전엔 자기 프로필 창).
// Paseo 브라우저는 사용자와 같이 써서 탭이 화면에 없으면 Enter 가 안 먹고, 사용자 타이핑이 섞인다(10-11).
// 이 스크립트는 자기 크롬 프로필(OUTREACH_DIR/chrome-profile)로 띄운 창에서 실제 키 입력으로 보낸다.
//
// 준비(한 번): cd $OUTREACH_DIR/runner && npm i playwright-core   (Google Chrome 이 설치돼 있어야 한다)
//
//   node ig.mjs login                크롬 창을 띄운다 → 사용자가 bredy_official(또는 IG_ACCOUNT) 로 직접 로그인(비밀번호는 스크립트가 보지 않음)
//   node ig.mjs check                로그인 상태 확인
//   node ig.mjs send [n]             후보(targets.csv '후보')에게 첫 메시지 — 실제 보냄 n명(기본 10)이 될 때까지
//   node ig.mjs inbox [--peek]      읽지 않은 대화를 열어 handle·최근 메시지를 JSON 으로(--peek: 열지 않고 목록 줄만 — '읽음'이 안 됨)
//   node ig.mjs read <handle>        그 사람 대화 최근 메시지 JSON
//   node ig.mjs reply <handle> <글>  답장(여러 줄은 글 안의 \n)
//   node ig.mjs harvest <계정> <검색어...>  그 계정 팔로잉 창을 한글 검색어로 훑어 handle·표시 이름 JSON(기록 안 함 → outreach add)
//   IG_FIELD=물고기,소동물 node ig.mjs send 30 --ignore-limit   그 분야(쉼표로 여럿) 후보만 보낸다(한도를 넘길 땐 OUTREACH_DAILY_LIMIT 도 올린다)
//   IG_TEMPLATE='## 식집사 1차' IG_TEMPLATE2='## 식집사 2차' … send   두 번에 나눠 보낸다(1차 확인 뒤 IG_PAIR_SEC(80)초 쉬고 2차)
// 옵션: --headless(창 안 띄움 — 읽기용. 보낼 땐 쓰지 않는다: 10-11 headless 로 6분에 28명 보낸 뒤 로그아웃) --dry(입력·검사까지만, 전송 안 함) --ignore-limit(하루 한도 무시, 사용자 승인 때만)
// 밤 9시~아침 8시(KST)엔 send 를 거부한다(정보통신망법 50조 3항). 보낸 뒤 다음 사람까지 IG_GAP_SEC(기본 45초) 쉰다.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const DIR = process.env.OUTREACH_DIR || path.join(os.homedir(), "Documents", "bredy-outreach");
// 두 번째 계정(10-20 사용자: 본인 계정 yy_jun_0 도 마케팅에)은 IG_ACCOUNT 로 고른다. 자동화 크롬 하나에서 '계정 전환'으로 바꾸고 끝나면 되돌린다.
// 다른 계정으로 잘못 보내는 일이 없게 한다. 후보·보낸 수(targets.csv)는 두 계정이 같이 써서 한 사람에게 두 번 가지 않고 하루 한도도 합쳐 센다.
const ACCOUNT = process.env.IG_ACCOUNT || "bredy_official";
const PROFILE = path.join(DIR, ACCOUNT === "bredy_official" ? "chrome-profile" : `chrome-profile-${ACCOUNT}`);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "outreach.mjs");
const TEMPLATES = path.join(HERE, "..", "references", "templates.md");

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => a.startsWith("--")));
const [cmd, ...args] = argv.filter((a) => !a.startsWith("--"));
const HEADLESS = flags.has("--headless");
const DRY = flags.has("--dry");
const GAP_MS = Number(process.env.IG_GAP_SEC || 45) * 1000; // 보낸 뒤 다음 사람까지 쉬는 시간
const PAIR_MS = Number(process.env.IG_PAIR_SEC || 80) * 1000; // 1차와 2차 사이

const LIMIT_TEXT = /나중에 다시 시도|활동이 제한|Try Again Later|We restrict certain activity/;
const BLOCKED_TEXT = /메시지를 받을 수 없습니다|보낼 수 있는 사람이 제한|메시지 요청을 허용하지 않|Not everyone can message/;

let chromium;
try {
  ({ chromium } = createRequire(path.join(DIR, "runner", "package.json"))("playwright-core"));
} catch {
  console.error(`playwright-core 가 없다 → cd ${path.join(DIR, "runner")} && npm i playwright-core`);
  process.exit(2);
}

const log = (...a) => console.error(...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const outreach = (...a) => {
  // 보낸 계정을 메모에 남긴다(답장은 그 계정 메시지함에서 읽어야 한다)
  if (a[0] === "mark" && ACCOUNT !== "bredy_official") a[3] = `[${ACCOUNT}] ${a[3] || ""}`.trim();
  return execFileSync("node", [OUT, ...a], { encoding: "utf8", env: { ...process.env, OUTREACH_DAILY_LIMIT: "100000" } });
};

function kstHour() {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Seoul", hour: "numeric", hour12: false }).format(new Date())) % 24;
}

// templates.md 의 '### <제목>' 아래 첫 코드 블록 = 첫 메시지 틀(문구를 한 곳에서만 고치려고 파일에서 읽는다)
function template(kind) {
  const md = fs.readFileSync(TEMPLATES, "utf8");
  // 10-12 부터 모든 유형에 '첫 메시지 — 기본'(사용자 문구)을 쓴다. 10-14 까지 이 함수가 '이전 판' 칸을 읽어 74명이 옛 문구를 받았다.
  if (process.env.IG_TEMPLATE) return templateBlock(md, process.env.IG_TEMPLATE);
  const heading = md.includes("## 첫 메시지 — 기본")
    ? "## 첫 메시지 — 기본"
    : kind === "샵" ? "### 샵" : kind === "행사" ? "### 행사" : "### 브리더";
  const at = md.indexOf(heading);
  if (at < 0) throw new Error(`templates.md 에 '${heading}' 이 없다`);
  const m = md.slice(at).match(/```\n([\s\S]*?)\n```/);
  if (!m) throw new Error(`templates.md '${heading}' 아래 코드 블록이 없다`);
  return m[1];
}

// templates.md 에서 heading 으로 시작하는 줄 아래 첫 코드 블록
function templateBlock(md, heading) {
  const at = md.search(new RegExp(`^${heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "m"));
  if (at < 0) throw new Error(`templates.md 에 '${heading}' 이 없다`);
  const m = md.slice(at).match(/```\n([\s\S]*?)\n```/);
  if (!m) throw new Error(`templates.md '${heading}' 아래 코드 블록이 없다`);
  return m[1];
}

function fillNick(text, nick) {
  return (nick ? text.replaceAll("{닉네임}", nick) : text.replace(/ ?\{닉네임\}(님| 운영진님)?/, "")).split("\n");
}

function firstMessage(nick, kind, left, source = "") {
  // 동네업체(출처 place:<id>): {업체}=업체명(닉네임 칸), {링크}=그 업체 페이지
  const place = /^place:(\d+)$/.exec(source);
  let text = template(kind).replaceAll("{남은자리}", String(left));
  if (place) text = text.replaceAll("{업체}", nick).replaceAll("{링크}", `https://bredy.app/places/${place[1]}`);
  text = nick ? text.replaceAll("{닉네임}", nick) : text.replace(/ ?\{닉네임\}(님| 운영진님)?/, "");
  return text.split("\n");
}

// 문구에 {초대링크}가 있으면 받는 사람 전용 초대장을 새로 만든다(2026-11-16 사용자 "줄까요? 물어보지 말고 그냥 처음부터 줘").
// IG_LOUNGE(reptile|insect|aquatic|smallpet|dog|cat|arthropod) 라운지로 만든다. 못 만들면 null.
// 비동기여야 한다: connectOverCDP 로 붙은 Playwright 가 새 탭을 놓아주려면 이벤트 루프가 돌아야 해서, 동기 호출이면 invite.mjs 가 60초 막혔다가 실패한다(11-16~11-20).
async function newInviteCode() {
  const lounge = process.env.IG_LOUNGE;
  if (!lounge) throw new Error("{초대링크} 문구는 IG_LOUNGE 가 필요하다");
  try {
    const { stdout: out } = await promisify(execFile)("node", [path.join(path.dirname(fileURLToPath(import.meta.url)), "invite.mjs"), lounge], { encoding: "utf8", timeout: 60000 });
    return out.match(/"new":\["invite\/([A-Za-z0-9_-]+)"/)?.[1] ?? null;
  } catch {
    return null;
  }
}

async function slotsLeft() {
  const res = await fetch("https://bredy.app/content/breeder-program");
  const m = (await res.text()).match(/(\d+)\/100/);
  if (!m) throw new Error("창립 브리더 수를 못 찾았다");
  return 100 - Number(m[1]);
}

// 2026-10-18 정책: 브리디 자동화 크롬(~/.bredy-chrome, CDP 9222)에 붙어 '자기 탭'에서만 한다.
// 창이 켜졌다 꺼지지 않고(10-12 불편 해소), 인스타 게시 스크립트와 같은 'instagram' 사이트 잠금을 써서 겹치지 않는다.
// ctx.close() = 내 탭 닫기 + 잠금 풀기 + 연결만 끊기(크롬은 그대로).
const BCHROME = "/Users/yoonseongjun/Desktop/pro/bredy-marketing/scripts/bchrome.mjs";
// 계정별 인스타 사용자 번호(공개 값). 활성 계정은 쿠키 ds_user_id 로 판별한다(화면 글자는 계정마다 배치가 달라 믿지 않는다).
const IG_IDS = { bredy_official: "67629482183", yy_jun_0: "4581041541", bredy_memorial: "71392370786", lcaros_rn: "45157540962", bredy_dogs: "73151515230" };
// 2026-11-24 사용자 "dogs·lcaros·memorial 계정도 인스타 DM 영업 진행": 계정마다 자기 크롬 프로필이 있어 IG_PORT 로 그 크롬에 붙는다(계정 전환 없음).
// 9222 가 아니면 bredy-chrome 을 켜지 않고, 잠금도 포트별로 잡는다. 번호를 모르는 계정은 로그인된 계정의 사용자 이름이 IG_ACCOUNT 와 같아야 보낸다.
const IG_PORT = Number(process.env.IG_PORT || 9222);
const DEFAULT_ACCOUNT = "bredy_official";

async function activeId(context) {
  const cs = await context.cookies("https://www.instagram.com");
  // ds_user_id 가 빠진 세션도 있다(2026-11-24 dogs). sessionid 앞부분이 사용자 번호다.
  return cs.find((c) => c.name === "ds_user_id")?.value || decodeURIComponent(cs.find((c) => c.name === "sessionid")?.value || "").split(":")[0] || undefined;
}

// 자동화 크롬 하나에 저장된 계정을 '계정 전환' 메뉴에서 고른다(비밀번호 입력 없음, 10-20 사용자: "셀렉터에서 선택만 하면 된다").
// 판별·전환은 따로 연 임시 탭에서 하고 닫는다(작업 탭 화면 크기를 건드리지 않게).
async function ensureAccount(context, account) {
  if (IG_PORT !== 9222) {  // 계정 전용 크롬: 전환하지 않고 로그인된 계정이 맞는지만 본다
    const id = await activeId(context);
    if (!id) throw new Error(`포트 ${IG_PORT} 인스타 로그인 안 됨`);
    if (IG_IDS[account]) { if (id !== IG_IDS[account]) throw new Error(`포트 ${IG_PORT} 계정이 ${account} 가 아님`); return; }
    const r = await context.request.get(`https://www.instagram.com/api/v1/users/${id}/info/`, { headers: { "x-ig-app-id": "936619743392459" } }).catch(() => null);
    const name = r && r.ok() ? (await r.json()).user?.username : null;
    if (name !== account) throw new Error(`포트 ${IG_PORT} 계정 확인 실패(${name || "?"} ≠ ${account})`);
    return;
  }
  const want = IG_IDS[account];
  if (!want) throw new Error(`IG_IDS 에 ${account} 번호가 없다 — 먼저 등록`);
  if ((await activeId(context)) === want) return;
  const p = await context.newPage();
  try {
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.goto("https://www.instagram.com/", { waitUntil: "domcontentloaded" });
    await sleep(5000);
    await dismissPopups(p);
    await p.locator('svg[aria-label="설정"]').first().click({ force: true });
    await sleep(2500);
    await p.getByText(/^(계정 전환|Switch accounts)$/).first().click({ timeout: 10000 });
    await sleep(3000);
    await p.getByRole("dialog").last().getByText(account, { exact: true }).first().click({ timeout: 10000 });
    await sleep(9000);
  } finally {
    await p.close().catch(() => {});
  }
  if ((await activeId(context)) !== want) throw new Error(`계정 전환 실패: ${account}`);
  log(`계정 전환 — ${account}`);
}

async function openBrowser({ keepTab = false } = {}) {
  const { lockSite } = await import(BCHROME);
  const release = await lockSite(IG_PORT === 9222 ? "instagram" : `instagram-${IG_PORT}`);
  if (IG_PORT === 9222) execFileSync(path.join(os.homedir(), ".local/bin/bredy-chrome"));
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${IG_PORT}`);
  const context = browser.contexts()[0];
  try {
    await ensureAccount(context, ACCOUNT);
  } catch (e) {
    release();
    await browser.close().catch(() => {});
    throw e;
  }
  const page = await context.newPage();
  const ctx = {
    cookies: (u) => context.cookies(u),
    close: async () => {
      if (!keepTab) await page.close().catch(() => {});
      // 두 번째 계정으로 일했으면 기본 계정으로 되돌려 둔다(다른 일정·세션이 bredy_official 로 알고 붙는다)
      if (IG_PORT === 9222 && ACCOUNT !== DEFAULT_ACCOUNT) await ensureAccount(context, DEFAULT_ACCOUNT).catch((e) => log("되돌리기 실패: " + e.message));
      release();
      await browser.close().catch(() => {});
    },
  };
  return { ctx, page };
}

// 로그인 화면에 저장된 계정(ACCOUNT)의 '계속' 버튼이 있으면 눌러서 다시 들어간다(10-12 사용자: "계속 누르면 되는데 니가 해").
// 비밀번호 입력·본인 확인은 하지 않는다 — 그 화면이면 false 를 돌려 사용자에게 넘긴다.
async function continueSavedLogin(page) {
  if ((await page.getByText(ACCOUNT).count()) === 0) return false;
  const btn = page.getByRole("button", { name: /^(계속|Continue)/ }).first();
  // 11-12 로그인 화면이 '저장된 프로필 목록'으로 바뀜 — 그 줄은 마우스 클릭이 먹지 않고 element.click() 만 먹는다
  const picked = (await btn.count()) === 0 && (await page.evaluate((a) => {
    const row = [...document.querySelectorAll('[role="button"]')].find((e) => e.textContent.trim() === a);
    row?.click();
    return !!row;
  }, ACCOUNT));
  if (!picked && (await btn.count()) === 0) return false;
  if (!picked) await btn.click();
  await sleep(6000);
  return true;
}

async function loggedIn(page) {
  await page.goto("https://www.instagram.com/direct/inbox/", { waitUntil: "domcontentloaded" });
  await sleep(3000);
  if (page.url().includes("/accounts/login") && (await continueSavedLogin(page))) {
    await page.goto("https://www.instagram.com/direct/inbox/", { waitUntil: "domcontentloaded" });
    await sleep(3000);
  }
  if (/\/accounts\/login|\/challenge|\/checkpoint/.test(page.url())) return false;
  if (IG_IDS[ACCOUNT]) return (await activeId(page.context())) === IG_IDS[ACCOUNT];
  return (await page.getByText(ACCOUNT).count()) > 0;
}

async function limitHit(page) {
  return (await page.getByText(LIMIT_TEXT).count()) > 0;
}

function composerOf(page) {
  return page.locator('div[role="textbox"][contenteditable="true"]').last();
}

// 대화방을 연다. 입력창이 안 나오면 null(ig.me 가 없는 페이지로 가거나 DM 을 못 받는 계정)
class LoggedOut extends Error {}

// 알림 설정 같은 팝업이 입력창을 가리면 클릭이 막힌다(10-16) → '나중에 하기'를 누른다
async function dismissPopups(page) {
  const later = page.getByRole("button", { name: /^(나중에 하기|Not Now)$/ }).first();
  if (await later.isVisible().catch(() => false)) { await later.click().catch(() => {}); await sleep(800); }
}

async function openThread(page, handle, retried = false) {
  try {
    await page.goto(`https://ig.me/m/${handle}`, { waitUntil: "domcontentloaded" });
  } catch {
    // 2026-11-13 ig.me 가 이 네트워크에서 연결 시간 초과 → 프로필의 '메시지 보내기'로 연다
    await sleep(1500); // 실패한 이동이 chrome-error 로 끝날 때까지 기다린다(안 기다리면 다음 이동이 끊긴다)
    await page.goto(`https://www.instagram.com/${handle}/`, { waitUntil: "domcontentloaded" });
    await sleep(3000);
    await page.getByRole("button", { name: /^(메시지 보내기|Message)$/ }).first().click({ timeout: 10000 }).catch(() => {});
  }
  const composer = composerOf(page);
  try {
    await composer.waitFor({ timeout: 15000 });
  } catch {
    // 로그아웃·보안 확인으로 튕긴 것을 'DM 못 받는 계정'으로 잘못 기록하지 않는다(10-11: 28명 뒤 로그아웃 → 10명 오기록)
    if (/\/accounts\/login|\/challenge|\/checkpoint/.test(page.url())) {
      if (!retried && page.url().includes("/accounts/login") && (await continueSavedLogin(page))) return openThread(page, handle, true);
      throw new LoggedOut(page.url());
    }
    return null;
  }
  await sleep(2500); // 이전 대화가 그려질 시간
  await dismissPopups(page);
  return composer;
}

const norm = (s) => s.replace(/ /g, " ").replace(/\n+/g, "\n").trim();

// 실제 키 입력으로 넣고(줄 사이 Shift+Enter) 입력창 내용이 정확히 같은지 확인한다
async function typeExact(page, composer, lines) {
  await composer.click();
  await sleep(200);
  if (norm(await composer.innerText())) {
    await page.keyboard.press("Meta+A");
    await page.keyboard.press("Backspace");
    await sleep(400); // 지운 직후 바로 넣으면 첫 줄이 사라진다(10-11 확인)
  }
  for (let i = 0; i < lines.length; i++) {
    if (i) await page.keyboard.press("Shift+Enter");
    await page.keyboard.insertText(lines[i]);
  }
  await sleep(300);
  return norm(await composer.innerText()) === norm(lines.join("\n"));
}

// Enter 로 보내고, 그 글이 담긴 말풍선이 생겼는지 본다
async function sendAndVerify(page, composer, lines, probe) {
  // 말풍선 innerText 에는 이모지가 빠진다(10-13: '감사합니다!!' 로 찾다가 보낸 답장 2건을 실패로 봄)
  // 이모지 자리는 줄바꿈처럼 그려지기도 해서 첫 이모지 앞까지만 쓴다
  const beforeEmoji = probe.split(/\p{Extended_Pictographic}/u)[0].trim();
  probe = (beforeEmoji || probe.replace(/\p{Extended_Pictographic}|️/gu, "").trim()).slice(0, 10);
  await page.keyboard.press("Enter");
  const bubble = page.getByRole("article").filter({ hasText: probe }).last();
  try {
    await bubble.waitFor({ timeout: 12000 });
  } catch {
    return { ok: false };
  }
  const text = norm(await bubble.innerText());
  return { ok: true, lineBreaks: text.split("\n").length >= Math.min(lines.length, 3) };
}

function candidates(n) {
  const rows = outreach("next", "500").trim().split("\n").filter(Boolean);
  // IG_FIELD=물고기 처럼 주면 그 분야 후보만 보낸다(10-14 사용자: "물생활 하는 사람한테 30개")
  const only = process.env.IG_FIELD;
  return rows
    .map((r) => {
      const [handle, nick = "", field = "", kind = ""] = r.split("\t");
      return { handle, nick, field, kind, source: r.split("\t")[4] ?? "" };
    })
    .filter((t) => !only || only.split(",").includes(t.field))
    .slice(0, n);
}

function roomToday() {
  const s = JSON.parse(execFileSync("node", [OUT, "stats"], { encoding: "utf8" }));
  return Math.max(0, s.dailyLimit - s.sentToday);
}

async function cmdSend(want) {
  const h = kstHour();
  if (h >= 21 || h < 8) throw new Error("밤 9시~아침 8시엔 영업 메시지를 보내지 않는다(정보통신망법 50조 3항)");
  if (!flags.has("--ignore-limit")) want = Math.min(want, roomToday());
  if (!want) return log("오늘 한도를 다 썼다(--ignore-limit 은 사용자 승인 때만).");
  const left = await slotsLeft();
  const { ctx, page } = await openBrowser();
  const result = { sent: [], existing: [], blocked: [], noThread: [], failed: [], stopped: null };
  try {
    if (!(await loggedIn(page))) throw new Error("로그인 안 됨 → node ig.mjs login");
    for (const t of candidates(want * 4)) {
      if (kstHour() >= 21) { result.stopped = "밤 9시 — 영업 메시지 중단(정보통신망법 50조 3항)"; break; }
      if (result.sent.length >= want) break;
      let composer;
      try {
        composer = await openThread(page, t.handle);
      } catch (e) {
        if (!(e instanceof LoggedOut)) throw e;
        result.stopped = "로그아웃됨 → node ig.mjs login 후 다시(보낸 속도를 줄일 것)";
        break;
      }
      if (await limitHit(page)) { result.stopped = "제한 문구"; break; }
      if (!composer) {
        outreach("mark", t.handle, "보류", "ig.me 실패(크롬)");
        result.noThread.push(t.handle);
        continue;
      }
      if ((await page.getByRole("article").count()) > 0) {
        outreach("mark", t.handle, "제외", "기존 대화");
        result.existing.push(t.handle);
        continue;
      }
      let lines = firstMessage(t.nick, t.kind, left, t.source);
      let invite = null;
      if (lines.some((l) => l.includes("{초대링크}"))) {
        invite = DRY ? "DRYRUN00" : await newInviteCode();
        if (!invite) { result.stopped = "초대장을 못 만들었다(bredy.app 운영자 로그인 확인)"; break; }
        lines = lines.map((l) => l.replaceAll("{초대링크}", `https://bredy.app/invite/${invite}`));
      }
      if (!(await typeExact(page, composer, lines)) && !(await typeExact(page, composer, lines))) {
        if (!DRY) outreach("mark", t.handle, "확인필요", "입력 불일치(크롬)");
        result.failed.push(t.handle);
        continue;
      }
      const second = process.env.IG_TEMPLATE2
        ? fillNick(templateBlock(fs.readFileSync(TEMPLATES, "utf8"), process.env.IG_TEMPLATE2), t.nick)
        : null;
      if (DRY) {
        if (second && !(await typeExact(page, composer, second))) log(`[dry] ${t.handle}: 2차 입력 불일치`);
        log(`[dry] ${t.handle}: 입력 확인까지 OK${second ? "(1·2차)" : ""}`);
        result.sent.push(t.handle);
        continue;
      }
      const r = await sendAndVerify(page, composer, lines, lines[1]);
      if (!r.ok) {
        outreach("mark", t.handle, "확인필요", "전송 확인 실패(크롬)");
        result.failed.push(t.handle);
        if (result.failed.length >= 2 && result.sent.length === 0) { result.stopped = "연속 전송 실패"; break; }
        continue;
      }
      if (!r.lineBreaks) { result.stopped = `줄바꿈 빠짐(${t.handle})`; outreach("mark", t.handle, "보냄", "v4 크롬, 줄바꿈 빠짐"); break; }
      await sleep(3000);
      if ((await page.getByRole("article").filter({ hasText: BLOCKED_TEXT }).count()) > 0) {
        outreach("mark", t.handle, "제외", "DM 막힘");
        result.blocked.push(t.handle);
        continue;
      }
      const memo = `${process.env.IG_TEMPLATE || "기본 문구"} 크롬${invite ? `, VIP 초대장 ${invite}` : ""}`;
      if (second) {
        // 10-14 사용자: "첨부터 광고처럼 보내지 말고 두 번에 나눠서" → 1차(인사) 1~2분 뒤 2차(소개·링크)
        await sleep(PAIR_MS);
        if (await limitHit(page)) { outreach("mark", t.handle, "보냄", `${memo}, 1차만`); result.stopped = "제한 문구"; break; }
        const ok2 = (await typeExact(page, composer, second)) && (await sendAndVerify(page, composer, second, second[0])).ok;
        if (!ok2) {
          outreach("mark", t.handle, "확인필요", `${memo}, 2차 전송 확인 실패`);
          result.failed.push(t.handle);
          continue;
        }
      }
      outreach("mark", t.handle, "보냄", second ? `${memo} + 2차` : memo);
      result.sent.push(t.handle);
      // slot.mjs 가 몇 분 뒤 이 대화방을 다시 열어 보낸 글이 남아 있는지 본다(말풍선만 보고 ok 판단 금지 — 10-15)
      if (!result.sample) result.sample = { handle: t.handle, text: lines.join("\n") };
      log(`보냄 ${result.sent.length}/${want}: ${t.handle}`);
      if (await limitHit(page)) { result.stopped = "제한 문구"; break; }
      await sleep(GAP_MS); // 몰아서 보내면 로그아웃된다(10-11: 6분에 28명 → 세션 끊김)
    }
  } finally {
    await ctx.close();
  }
  console.log(JSON.stringify(result, null, 2));
}

async function threadMessages(page, n = 12) {
  const arts = page.getByRole("article");
  const count = await arts.count();
  const out = [];
  for (let i = Math.max(0, count - n); i < count; i++) out.push(norm(await arts.nth(i).innerText()));
  return out;
}

async function cmdInbox() {
  const { ctx, page } = await openBrowser();
  const items = [];
  try {
    if (!(await loggedIn(page))) throw new Error("로그인 안 됨 → node ig.mjs login");
    const unread = page.getByRole("button").filter({ hasText: "Unread" });
    const n = await unread.count();
    const names = [];
    for (let i = 0; i < n; i++) names.push(norm(await unread.nth(i).innerText()).split("\n")[0]);
    if (flags.has("--peek")) {
      // 대화를 열지 않고 목록 줄만 읽는다 — 열면 '읽음'이 돼 다음 실행의 안 읽은 목록에서 빠진다(시험·점검용)
      for (let i = 0; i < n; i++) items.push({ name: names[i], preview: norm(await unread.nth(i).innerText()).replace(/\n/g, " | ") });
      console.log(JSON.stringify(items, null, 2));
      return; // finally 가 탭을 닫고 잠금을 푼다
    }
    for (const name of names) {
      await page.goto("https://www.instagram.com/direct/inbox/", { waitUntil: "domcontentloaded" });
      await sleep(2500);
      await page.getByRole("button").filter({ hasText: name }).filter({ hasText: "Unread" }).first().click();
      await sleep(3000);
      const link = page.locator('a[aria-label^="Open the profile page of"]').first();
      const label = (await link.getAttribute("aria-label").catch(() => "")) || "";
      items.push({ name, handle: label.replace("Open the profile page of ", ""), messages: await threadMessages(page) });
    }
  } finally {
    await ctx.close();
  }
  console.log(JSON.stringify(items, null, 2));
}

async function cmdRead(handle) {
  const { ctx, page } = await openBrowser();
  try {
    if (!(await openThread(page, handle))) throw new Error("대화방을 못 열었다");
    console.log(JSON.stringify({ handle, messages: await threadMessages(page) }, null, 2));
  } finally {
    await ctx.close();
  }
}

async function cmdReply(handle, text) {
  const lines = text.replaceAll("\\n", "\n").split("\n");
  const { ctx, page } = await openBrowser();
  try {
    const composer = await openThread(page, handle);
    if (!composer) throw new Error("대화방을 못 열었다");
    if (!(await typeExact(page, composer, lines))) throw new Error("입력 불일치 — 보내지 않았다");
    if (DRY) return log("[dry] 입력 확인까지 OK");
    const r = await sendAndVerify(page, composer, lines, lines[0].slice(0, 12));
    console.log(JSON.stringify({ handle, ...r }));
  } finally {
    await ctx.close();
  }
}

async function cmdLogin() {
  if (HEADLESS) throw new Error("login 은 창을 띄워야 한다(--headless 빼기)");
  const { ctx, page } = await openBrowser();
  try {
    if (await loggedIn(page)) return log(`이미 ${ACCOUNT} 로 로그인돼 있다.`);
    await page.goto("https://www.instagram.com/accounts/login/", { waitUntil: "domcontentloaded" });
    log(`크롬 창에서 ${ACCOUNT} 로 로그인해 주세요(최대 15분 기다림). 로그인 정보 저장 질문엔 '저장'을 누르면 다음부터 편하다.`);
    for (let i = 0; i < 300; i++) {
      await sleep(3000);
      const cookies = await ctx.cookies("https://www.instagram.com");
      if (cookies.some((c) => c.name === "sessionid" && c.value)) {
        await sleep(4000);
        const ok = await loggedIn(page);
        return log(ok ? `로그인 확인 — ${ACCOUNT}` : `로그인은 됐지만 ${ACCOUNT} 화면이 아니다. 계정을 확인해 주세요.`);
      }
    }
    log("15분 안에 로그인이 확인되지 않았다.");
  } finally {
    await ctx.close();
  }
}

// 계정의 팔로잉 창에서 검색어마다 결과를 모은다(검색은 표시 이름까지 찾으니 한글로). 기록은 하지 않고 JSON 만 낸다.
async function cmdHarvest(account, queries) {
  const { ctx, page } = await openBrowser();
  const found = {};
  try {
    if (!(await loggedIn(page))) throw new LoggedOut(page.url()); // 받은 메시지함으로 이동하니 프로필보다 먼저
    await page.goto(`https://www.instagram.com/${account}/`, { waitUntil: "domcontentloaded" });
    await sleep(4000);
    // 팔로잉 수 링크는 href 가 '#' 이고 글자가 '팔로우 956' 이다(10-14 확인)
    await page.locator("a", { hasText: /^팔로우\s*[\d,.]+/ }).first().click({ timeout: 20000 });
    const dialog = page.locator('div[role="dialog"]').last();
    const search = dialog.locator("input").first();
    await search.waitFor({ timeout: 15000 });
    for (const q of queries) {
      await search.fill(q);
      await sleep(3000);
      const rows = await dialog.evaluate((dlg) => {
        const out = {};
        for (const a of dlg.querySelectorAll("a[href]")) {
          const m = a.getAttribute("href").match(/^\/([A-Za-z0-9._]+)\/$/);
          if (!m || out[m[1]]) continue;
          let row = a;
          for (let i = 0; i < 8 && row.parentElement && row.innerText.split("\n").length < 2; i++) row = row.parentElement;
          out[m[1]] = row.innerText.replace(/\n+/g, " | ");
        }
        return out;
      });
      for (const [handle, text] of Object.entries(rows)) if (!found[handle]) found[handle] = { q, text };
      await sleep(1500);
    }
  } finally {
    await ctx.close();
  }
  console.log(JSON.stringify(found, null, 2));
}

const main = {
  login: cmdLogin,
  harvest: () => cmdHarvest(args[0], args.slice(1)),
  check: async () => {
    const { ctx, page } = await openBrowser();
    try { console.log((await loggedIn(page)) ? "로그인됨" : "로그인 안 됨"); } finally { await ctx.close(); }
  },
  // 2026-11-24 bredy_official 이 '금지된 커머스 활동' 으로 DM 제한(12-24까지) → 모든 계정 첫 DM 발송을 끈다.
  // 다시 켜는 건 사용자가 직접 정한 뒤 ~/.config/bredy-chrome/dm-off 파일을 지울 때만.
  send: () => {
    const off = `${process.env.HOME}/.config/bredy-chrome/dm-off`;
    if (fs.existsSync(off)) { console.log(`DM 발송 꺼짐(${off}): ${fs.readFileSync(off, "utf8").trim()}`); process.exit(4); }
    return cmdSend(Number(args[0] || 7));
  },
  inbox: cmdInbox,
  read: () => cmdRead(args[0]),
  reply: () => cmdReply(args[0], args.slice(1).join(" ")),
}[cmd];

if (!main) {
  console.log("usage: ig.mjs login|check|send [n]|inbox [--peek]|read <handle>|reply <handle> <글>|harvest <계정> <검색어...>  [--headless --dry --ignore-limit]");
  process.exit(1);
}
main().catch((e) => {
  console.error(`실패: ${e.message}`);
  process.exit(1);
});
