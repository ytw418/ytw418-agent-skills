#!/usr/bin/env node
// 동네업체 엑셀(breeder_web 업체 내보내기) → 네이버 지도에서 업체 사진·정보·방문자 리뷰를 긁어 JSONL 로 쌓는다.
//   node naver-place.mjs <동네업체.xlsx> [--out <파일.jsonl>] [--limit N] [--kind 동물병원]
//   node naver-place.mjs --selftest
// 브리디 자동화 크롬(CDP 9222)에 자기 탭 하나를 열어 pcmap.place.naver.com 페이지의 __APOLLO_STATE__ 를 읽는다.
// map.naver.com 검색 API 는 캡차 토큰을 요구해서 쓰지 않는다(2026-12-01 확인).
// 결과는 엑셀 옆 naver-places.jsonl(기본). 이미 있는 id 는 건너뛰므로 끊겨도 다시 돌리면 이어서 한다.
// 사진은 URL 만 저장한다(내려받지 않음). 리뷰는 첫 페이지 10개 + 키워드 통계.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";

const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
const GAP_MS = Number(process.env.NAVER_GAP_MS || 2500); // 업체 하나(페이지 2장)마다 쉬는 시간. 너무 줄이면 캡차가 뜬다
const MAX_DIST_M = 700; // 엑셀 좌표와 네이버 좌표가 이보다 멀면 다른 업체로 본다

const norm = (s) => String(s || "").replace(/\(.*?\)|주식회사|\(주\)|[\s·.,\-_'"]/g, "").toLowerCase();
function distM(lat1, lon1, lat2, lon2) {
  const R = 6371000, r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
// 검색 결과 중 이름이 같거나 포함되고 가장 가까운 것. 좌표가 없으면 이름이 똑같은 것만 믿는다.
export function pickMatch(row, items) {
  const n = norm(row.상호), lat = Number(row.위도), lon = Number(row.경도), hasXY = lat && lon;
  let best = null;
  for (const it of items) {
    const m = norm(it.name);
    const nameOk = m === n || (n.length >= 3 && (m.includes(n) || n.includes(m)));
    if (!nameOk) continue;
    const d = hasXY ? distM(lat, lon, Number(it.y), Number(it.x)) : m === n ? 0 : Infinity;
    if (d > MAX_DIST_M) continue;
    if (!best || d < best.d) best = { it, d };
  }
  return best && { ...best.it, distanceM: Math.round(best.d) };
}

if (argv.includes("--selftest")) {
  const row = { 상호: "강릉동물병원", 위도: "37.7578", 경도: "128.8994" };
  const near = { name: "강릉 동물병원", x: "128.8995", y: "37.7579" };
  const far = { name: "강릉동물병원", x: "127.0", y: "37.5" };
  const other = { name: "보듬동물병원", x: "128.8994", y: "37.7578" };
  console.assert(pickMatch(row, [far, other, near])?.x === "128.8995", "가까운 같은 이름");
  console.assert(pickMatch(row, [far, other]) === null, "멀거나 다른 이름은 버림");
  console.assert(pickMatch({ 상호: "A동물병원" }, [{ name: "A동물병원", x: "1", y: "1" }]), "좌표 없으면 이름 일치");
  console.log("selftest ok");
  process.exit(0);
}

// --- 엑셀 읽기: 이 파일은 inlineStr 시트 하나라 unzip + 정규식으로 충분하다 ---
// shortcut: sharedStrings 를 쓰는 엑셀(사람이 저장한 파일)은 못 읽는다, 그런 파일이 오면 openpyxl 로 csv 변환 뒤 넣자.
function readXlsx(file) {
  const xml = execFileSync("unzip", ["-p", file, "xl/worksheets/sheet1.xml"], { maxBuffer: 1 << 30, encoding: "utf8" });
  const unesc = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  const rows = [];
  for (const [, body] of xml.matchAll(/<row [^>]*>(.*?)<\/row>/gs)) {
    const cells = {};
    for (const [, col, inner] of body.matchAll(/<c r="([A-Z]+)\d+"[^>]*?(?:\/>|>(.*?)<\/c>)/gs)) {
      const t = inner?.match(/<t[^>]*>(.*?)<\/t>|<v>(.*?)<\/v>/s);
      cells[col] = t ? unesc(t[1] ?? t[2]) : "";
    }
    rows.push(cells);
  }
  const head = rows.shift();
  if (!head || !Object.values(head).includes("상호")) throw new Error("첫 줄에 '상호' 열이 없다: " + JSON.stringify(head));
  return rows.map((c) => Object.fromEntries(Object.entries(head).map(([col, name]) => [name, c[col] ?? ""])));
}

const xlsx = argv.find((a) => a.endsWith(".xlsx"));
if (!xlsx) { console.error("usage: naver-place.mjs <동네업체.xlsx> [--out f.jsonl] [--limit N] [--kind 분류]"); process.exit(1); }
const OUT = opt("--out") || path.join(path.dirname(path.resolve(xlsx)), "naver-places.jsonl");
const LIMIT = Number(opt("--limit") || Infinity);
const KIND = opt("--kind");

const done = new Set(fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8").split("\n").filter(Boolean).map((l) => String(JSON.parse(l).id)) : []);
const todo = readXlsx(xlsx).filter((r) => r.상호 && !done.has(String(r.id)) && (!KIND || r.분류 === KIND)).slice(0, LIMIT);
console.error(`대상 ${todo.length}곳 (이미 한 곳 ${done.size}) → ${OUT}`);

const RUNNER = path.join(os.homedir(), "Documents", "bredy-outreach", "runner", "package.json");
const { chromium } = createRequire(RUNNER)("playwright-core");
const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const page = await browser.contexts()[0].newPage();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function apollo(url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  const st = await page.evaluate(() => window.__APOLLO_STATE__ || null);
  if (!st) {
    const body = await page.evaluate(() => document.body?.innerText?.slice(0, 200) || "");
    throw Object.assign(new Error(`APOLLO 없음(캡차·차단 의심): ${url}\n${body}`), { blocked: true });
  }
  return st;
}
const deref = (st, v) => (v && v.__ref ? st[v.__ref] : v);
const rootOf = (st, prefix) => Object.entries(st.ROOT_QUERY || {}).find(([k]) => k.startsWith(prefix))?.[1];

async function scrape(row) {
  const q = `${row.시군구 || ""} ${row.상호}`.trim();
  const xy = row.경도 && row.위도 ? `&x=${row.경도}&y=${row.위도}` : "";
  const list = await apollo(`https://pcmap.place.naver.com/place/list?query=${encodeURIComponent(q)}${xy}`);
  const items = Object.entries(list).filter(([k]) => k.startsWith("PlaceListBusinessesItem:")).map(([, v]) => v);
  const hit = pickMatch(row, items);
  if (!hit) return { matched: false, query: q, candidates: items.slice(0, 3).map((i) => i.name) };

  const st = await apollo(`https://pcmap.place.naver.com/place/${hit.id}/review/visitor`);
  const pd = rootOf(st, "placeDetail(") || {};
  const base = deref(st, pd.base) || {};
  const stats = deref(st, pd.visitorReviewStats) || {};
  const reviewsQ = Object.entries(st.ROOT_QUERY || {}).find(([k, v]) => k.startsWith("visitorReviews(") && k.includes('"includeContent":true') && v?.items)?.[1];
  const hours = (pd.newBusinessHours || []).flatMap((h) => h.businessHours || []).map((h) => `${h.day} ${h.businessHours ? `${h.businessHours.start}~${h.businessHours.end}` : h.description || "휴무"}`);
  return {
    matched: true,
    naverId: hit.id,
    url: `https://map.naver.com/p/entry/place/${hit.id}`,
    distanceM: hit.distanceM,
    name: base.name,
    category: base.category,
    roadAddress: base.roadAddress,
    address: base.address,
    phone: base.phone || base.virtualPhone,
    homepage: pd.homepages?.repr?.url || null,
    homepagesEtc: (pd.homepages?.etc || []).map((h) => h.url),
    description: pd.description || null,
    directions: base.road || null,
    hours,
    hoursNote: (pd.newBusinessHours || [])[0]?.freeText || null,
    keywords: pd.informationTab?.keywordList || [],
    treatableAnimals: (pd.petMedicalService?.treatableAnimals || []).map((a) => a.name),
    visitorReviewsTotal: base.visitorReviewsTotal ?? null,
    visitorReviewsScore: base.visitorReviewsScore ?? null,
    blogCafeReviewsTotal: base.cafeBlogReviewsTotal ?? null,
    lat: base.coordinate?.y, lng: base.coordinate?.x,
    photos: (pd.images?.images || []).map((i) => i.origin).filter(Boolean),
    photosTotal: pd.images?.totalImages ?? null,
    reviewPhotos: (rootOf(st, "visitorReviewPhotos(") || []).map((p) => p.originalUrl).filter(Boolean).slice(0, 20),
    reviewKeywords: (stats.analysis?.votedKeyword?.details || []).map((d) => ({ name: d.displayName, count: d.count })),
    // 작성자 정보는 개인정보라 담지 않는다
    reviews: (reviewsQ?.items || []).map((r) => deref(st, r)).filter(Boolean).map((r) => ({
      body: r.body, rating: r.rating, visited: r.visited, created: r.created, visitCount: r.visitCount,
      keywords: (r.votedKeywords || []).map((k) => k.name),
      media: (r.media || []).map((m) => m.thumbnail || m.url).filter(Boolean),
    })),
  };
}

let ok = 0, miss = 0, fail = 0;
try {
  for (const [i, row] of todo.entries()) {
    let res;
    try {
      res = await scrape(row);
    } catch (e) {
      if (e.blocked) { console.error(`\n멈춤: ${e.message}\n크롬에서 캡차를 풀고 다시 실행하면 이어서 한다.`); break; }
      fail++; console.error(`! ${row.id} ${row.상호}: ${e.message.split("\n")[0]}`);
      await sleep(GAP_MS);
      continue; // 줄을 안 쓰니 다음 실행 때 다시 시도한다
    }
    res.matched ? ok++ : miss++;
    fs.appendFileSync(OUT, JSON.stringify({ id: row.id, 분류: row.분류, 상호: row.상호, 주소: row.주소, scrapedAt: new Date().toISOString(), ...res }) + "\n");
    if (i % 20 === 0) console.error(`${i + 1}/${todo.length} 찾음 ${ok} 못찾음 ${miss} 오류 ${fail} — ${row.상호}`);
    await sleep(GAP_MS + Math.random() * 1000);
  }
} finally {
  console.error(`끝: 찾음 ${ok} 못찾음 ${miss} 오류 ${fail} → ${OUT}`);
  await page.close().catch(() => {});
  process.exit(0); // CDP 연결이 사용자 크롬을 붙잡고 있어 직접 끝낸다
}
