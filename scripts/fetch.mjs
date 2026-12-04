// 행정안전부 「대한민국 공공서비스(혜택) 정보」 API에서
// 서비스 목록 + 지원조건을 모두 받아 data/ 폴더에 정리해 저장합니다.
import { writeFile, mkdir, rm } from "node:fs/promises";

const KEY = (process.env.DATA_GO_KR_KEY || "").replace(/\s/g, "");
if (!KEY) {
  console.error("DATA_GO_KR_KEY 비밀값이 없어요. 저장소 Settings > Secrets에 등록해 주세요.");
  process.exit(1);
}
const BASE = "https://api.odcloud.kr/api/gov24/v3";
const PER_PAGE = 1000;
const NEW_DAYS = 14; // 최근 며칠 안에 새로 생기거나 바뀐 혜택을 updates.json에 모을지

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJSON(url, tries = 4) {
  for (let t = 1; t <= tries; t++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60000), headers: { Authorization: "Infuser " + KEY } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (t === tries) throw e;
      console.warn(`  다시 시도 (${t}/${tries - 1}): ${e.message}`);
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
    console.log(`  ${path} ${page}쪽: ${out.length}/${total}`);
    if (!rows.length) break;
    page++;
  }
  return out;
}

// "20230524153000", "2023-05-24 15:30:00" 등 여러 형식을 YYYY-MM-DD로
function day(s) {
  if (!s) return "";
  const d = String(s).replace(/\D/g, "");
  return d.length >= 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : "";
}
const cut = (s, n) => {
  s = String(s ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
};


// ── 지역 나누기: 앱이 내 지역 파일만 받도록 시·도별로 쪼개 저장해요 ──
const SIDO = [
  ["seoul", "서울특별시", ["서울"], "종로구 중구 용산구 성동구 광진구 동대문구 중랑구 성북구 강북구 도봉구 노원구 은평구 서대문구 마포구 양천구 강서구 구로구 금천구 영등포구 동작구 관악구 서초구 강남구 송파구 강동구"],
  ["busan", "부산광역시", ["부산"], "중구 서구 동구 영도구 부산진구 동래구 남구 북구 해운대구 사하구 금정구 강서구 연제구 수영구 사상구 기장군"],
  ["daegu", "대구광역시", ["대구"], "중구 동구 서구 남구 북구 수성구 달서구 달성군 군위군"],
  ["incheon", "인천광역시", ["인천"], "제물포구 영종구 미추홀구 연수구 남동구 부평구 계양구 서구 검단구 강화군 옹진군"],
  ["daejeon", "대전광역시", ["대전"], "동구 중구 서구 유성구 대덕구"],
  ["ulsan", "울산광역시", ["울산"], "중구 남구 동구 북구 울주군"],
  ["sejong", "세종특별자치시", ["세종"], ""],
  ["gyeonggi", "경기도", ["경기"], "수원시 성남시 의정부시 안양시 부천시 광명시 평택시 동두천시 안산시 고양시 과천시 구리시 남양주시 오산시 시흥시 군포시 의왕시 하남시 용인시 파주시 이천시 안성시 김포시 화성시 광주시 양주시 포천시 여주시 연천군 가평군 양평군"],
  ["gangwon", "강원특별자치도", ["강원도", "강원"], "춘천시 원주시 강릉시 동해시 태백시 속초시 삼척시 홍천군 횡성군 영월군 평창군 정선군 철원군 화천군 양구군 인제군 고성군 양양군"],
  ["chungbuk", "충청북도", ["충북"], "청주시 충주시 제천시 보은군 옥천군 영동군 증평군 진천군 괴산군 음성군 단양군"],
  ["chungnam", "충청남도", ["충남"], "천안시 공주시 보령시 아산시 서산시 논산시 계룡시 당진시 금산군 부여군 서천군 청양군 홍성군 예산군 태안군"],
  ["jeonbuk", "전북특별자치도", ["전라북도", "전북"], "전주시 군산시 익산시 정읍시 남원시 김제시 완주군 진안군 무주군 장수군 임실군 순창군 고창군 부안군"],
  ["jngj", "전남광주통합특별시", ["전남광주특별시", "전남광주", "광주광역시", "전라남도", "전남", "광주광역"], "동구 서구 남구 북구 광산구 목포시 여수시 순천시 나주시 광양시 담양군 곡성군 구례군 고흥군 보성군 화순군 장흥군 강진군 해남군 영암군 무안군 함평군 영광군 장성군 완도군 진도군 신안군"],
  ["gyeongbuk", "경상북도", ["경북"], "포항시 경주시 김천시 안동시 구미시 영주시 영천시 상주시 문경시 경산시 의성군 청송군 영양군 영덕군 청도군 고령군 성주군 칠곡군 예천군 봉화군 울진군 울릉군"],
  ["gyeongnam", "경상남도", ["경남"], "창원시 진주시 통영시 사천시 김해시 밀양시 거제시 양산시 의령군 함안군 창녕군 고성군 남해군 하동군 산청군 함양군 거창군 합천군"],
  ["jeju", "제주특별자치도", ["제주"], "제주시 서귀포시"],
].map(([slug, name, alias, sgg]) => ({ slug, name, alias, sgg: sgg ? sgg.split(" ") : [] }));
// 전국에서 이름이 하나뿐인 시·군·구 (이름만 보고 지역을 알 수 있는 것)
const SGG_UNIQ = new Map();
{
  const seen = new Map();
  for (const r of SIDO) for (const g of r.sgg) { seen.set(g, (seen.get(g) || 0) + 1); SGG_UNIQ.set(g, r); }
  for (const [g, n] of seen) if (n > 1) SGG_UNIQ.delete(g);
}
function region(org) {
  let o = String(org || "").replace(/\s+/g, "").replace(/^(\(재\)|\(사\)|재단법인|사단법인|\(주\))/, "");
  for (const r of SIDO) {
    for (const pre of [r.name, ...r.alias]) {
      if (!o.startsWith(pre)) continue;
      if (pre === "광주" ) continue;
      let rest = o.slice(pre.length).replace(/^(특별시|광역시|특별자치시|특별자치도|통합특별시|도)/, "");
      const g = r.sgg.find((x) => rest.startsWith(x)) || r.sgg.find((x) => x.length > 2 && rest.startsWith(x.slice(0, -1)));
      return { rg: r.slug, sg: g || "" };
    }
  }
  // "용산구시설관리공단", "시흥도시공사"처럼 시·군·구 이름으로 시작하면 그 지역으로
  for (const [g, r] of SGG_UNIQ) if (o.startsWith(g)) return { rg: r.slug, sg: g };
  for (const [g, r] of SGG_UNIQ) if (g.length >= 3 && o.startsWith(g.slice(0, -1)) && !/^광주/.test(o)) return { rg: r.slug, sg: g };
  return { rg: "", sg: "" };
}
const LOCAL_TYPE = /시도|시군구|광역|지방|지자체|자치|교육청/;
// 모든 항목이 Y인 조건 묶음은 "제한 없음"과 같아서 빼요 (파일 크기 줄이기)
const GROUPS = [
  ["JA0101", "JA0102"],
  ["JA0201", "JA0202", "JA0203", "JA0204", "JA0205"],
  ["JA0301", "JA0302", "JA0303", "JA0313", "JA0314", "JA0315", "JA0316", "JA0317", "JA0318", "JA0319", "JA0320", "JA0322", "JA0326", "JA0327", "JA0328", "JA0329", "JA0330"],
  ["JA0401", "JA0402", "JA0403", "JA0404", "JA0410", "JA0411", "JA0412", "JA0413", "JA0414"],
];
function slimCodes(codes) {
  const set = new Set(codes);
  for (const g of GROUPS) if (g.every((k) => set.has(k))) g.forEach((k) => set.delete(k));
  return [...set];
}

console.log("1/2 서비스 목록 받는 중…");
const list = await getAll("serviceList");
console.log("2/2 지원조건 받는 중…");
const conds = await getAll("supportConditions");

const condById = new Map(conds.map((c) => [c["서비스ID"], c]));
const services = [];
for (const s of list) {
  const users = String(s["사용자구분"] ?? "");
  // 개인·가구 대상만 남기기 (법인·단체 전용 제외)
  if (users && !/개인|가구/.test(users)) continue;
  const c = condById.get(s["서비스ID"]) ?? {};
  const codes = Object.keys(c).filter((k) => /^JA\d{4}$/.test(k) && c[k] === "Y");
  const a0 = Number(c.JA0110), a1 = Number(c.JA0111);
  const reg = region(s["소관기관명"]);
  services.push({
    rg: reg.rg,
    sg: reg.sg,
    lx: !reg.rg && LOCAL_TYPE.test(s["소관기관유형"] ?? "") ? 1 : 0,
    id: s["서비스ID"],
    n: cut(s["서비스명"], 80),
    sum: cut(s["서비스목적요약"], 120),
    field: s["서비스분야"] ?? "",
    org: s["소관기관명"] ?? "",
    orgType: s["소관기관유형"] ?? "",
    target: cut(s["지원대상"], 220),
    benefit: cut(s["지원내용"], 220),
    how: cut(s["신청방법"], 120),
    due: cut(s["신청기한"], 80),
    url: s["상세조회URL"] ?? "",
    reg: day(s["등록일시"]),
    mod: day(s["수정일시"]),
    age: Number.isFinite(a0) && Number.isFinite(a1) && (a0 || a1) ? [a0, a1] : null,
    c: slimCodes(codes),
  });
}

const since = new Date(Date.now() - NEW_DAYS * 864e5).toISOString().slice(0, 10);
const updates = services
  .filter((s) => s.reg >= since || s.mod >= since)
  .map((s) => ({ id: s.id, n: s.n, org: s.org, reg: s.reg, mod: s.mod, isNew: s.reg >= since }))
  .sort((a, b) => (b.mod || b.reg).localeCompare(a.mod || a.reg));

await mkdir("data/r", { recursive: true });
// 시·도별 파일 + 전국 파일 (앱은 전국 + 내 시·도 파일 2개만 받아요)
const byRg = new Map([["all", []], ...SIDO.map((r) => [r.slug, []])]);
for (const s of services.sort((a, b) => a.id.localeCompare(b.id))) byRg.get(s.rg || "all").push(s);
for (const [k, arr] of byRg) await writeFile(`data/r/${k}.json`, JSON.stringify(arr));
await rm("data/services.json", { force: true }); // 예전 한 덩어리 파일(7MB)은 더 이상 안 써요
await writeFile("data/updates.json", JSON.stringify(updates, null, 1));
await writeFile(
  "data/meta.json",
  JSON.stringify({ updatedAt: new Date().toISOString(), apiTotal: list.length, kept: services.length, updates: updates.length, split: 2, regions: Object.fromEntries([...byRg].map(([k, a]) => [k, a.length])), source: "행정안전부 대한민국 공공서비스(혜택) 정보" }, null, 1)
);
console.log(`완료: 전체 ${list.length}개 중 개인·가구 대상 ${services.length}개 저장, 최근 ${NEW_DAYS}일 변경 ${updates.length}개`);
