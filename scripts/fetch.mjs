import { writeFile, mkdir } from "node:fs/promises";

const KEY = (process.env.DATA_GO_KR_KEY || "").replace(/\s/g, "");
if (!KEY) { console.error("DATA_GO_KR_KEY 비밀값이 없어요."); process.exit(1); }
console.log(`인증키 길이: ${KEY.length}자 (정상은 64자)`);
const BASE = "https://api.odcloud.kr/api/gov24/v3";
const PER_PAGE = 1000;
const NEW_DAYS = 14;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJSON(url, tries = 4) {
  for (let t = 1; t <= tries; t++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60000), headers: { Authorization: "Infuser " + KEY } });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
      return await res.json();
    } catch (e) {
      if (t === tries) throw e;
      console.warn(`다시 시도 (${t}): ${e.message}`);
      await sleep(3000 * t);
    }
  }
}

async function getAll(path) {
  const out = [];
  let page = 1, total = Infinity;
  while (out.length < total) {
    const url = `${BASE}/${path}?page=${page}&perPage=${PER_PAGE}&serviceKey=${encodeURIComponent(KEY)}`;
    const j = await getJSON(url);
    total = j.totalCount ?? 0;
    const rows = j.data ?? [];
    out.push(...rows);
    console.log(`${path} ${page}쪽: ${out.length}/${total}`);
    if (!rows.length) break;
    page++;
  }
  return out;
}

function day(s) {
  const d = String(s ?? "").replace(/\D/g, "");
  return d.length >= 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : "";
}
const cut = (s, n) => {
  s = String(s ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
};

const list = await getAll("serviceList");
const conds = await getAll("supportConditions");
const condById = new Map(conds.map((c) => [c["서비스ID"], c]));

const services = [];
for (const s of list) {
  const users = String(s["사용자구분"] ?? "");
  if (users && !/개인|가구/.test(users)) continue;
  const c = condById.get(s["서비스ID"]) ?? {};
  const codes = Object.keys(c).filter((k) => /^JA\d{4}$/.test(k) && c[k] === "Y");
  const a0 = Number(c.JA0110), a1 = Number(c.JA0111);
  services.push({
    id: s["서비스ID"], n: cut(s["서비스명"], 80), sum: cut(s["서비스목적요약"], 160),
    type: s["지원유형"] ?? "", field: s["서비스분야"] ?? "",
    org: s["소관기관명"] ?? "", orgType: s["소관기관유형"] ?? "",
    target: cut(s["지원대상"], 300), crit: cut(s["선정기준"], 300),
    benefit: cut(s["지원내용"], 300), how: cut(s["신청방법"], 160),
    due: cut(s["신청기한"], 120), dueType: s["신청기한유형"] ?? "",
    url: s["상세조회URL"] ?? "", reg: day(s["등록일시"]), mod: day(s["수정일시"]),
    age: Number.isFinite(a0) && Number.isFinite(a1) && (a0 || a1) ? [a0, a1] : null,
    c: codes,
  });
}

const since = new Date(Date.now() - NEW_DAYS * 864e5).toISOString().slice(0, 10);
const updates = services
  .filter((s) => s.reg >= since || s.mod >= since)
  .map((s) => ({ id: s.id, n: s.n, org: s.org, reg: s.reg, mod: s.mod, isNew: s.reg >= since }))
  .sort((a, b) => (b.mod || b.reg).localeCompare(a.mod || a.reg));

await mkdir("data", { recursive: true });
await writeFile("data/services.json", JSON.stringify(services));
await writeFile("data/updates.json", JSON.stringify(updates, null, 1));
await writeFile("data/meta.json", JSON.stringify({ updatedAt: new Date().toISOString(), apiTotal: list.length, kept: services.length, updates: updates.length, source: "행정안전부 대한민국 공공서비스(혜택) 정보" }, null, 1));
console.log(`완료: ${list.length}개 중 ${services.length}개 저장, 최근 변경 ${updates.length}개`);
