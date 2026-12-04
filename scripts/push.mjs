// 매일 오전 9시: 마감 임박 혜택과 우리 동네 새 혜택을 푸시로 알려요.
import webpush from "web-push";
import { readFile } from "node:fs/promises";

const { SUPABASE_URL: U, SUPABASE_SERVICE_KEY: K, VAPID_PUBLIC, VAPID_PRIVATE } = process.env;
if (!U || !K || !VAPID_PUBLIC || !VAPID_PRIVATE) { console.log("푸시 설정(Secrets)이 아직 없어서 건너뛰어요."); process.exit(0); }
webpush.setVapidDetails("mailto:benefit-apps@users.noreply.github.com", VAPID_PUBLIC, VAPID_PRIVATE);
const H = { apikey: K, Authorization: `Bearer ${K}` };

const res = await fetch(`${U}/rest/v1/subs?select=*`, { headers: H });
if (!res.ok) { console.error("구독 목록을 못 읽었어요:", res.status, await res.text()); process.exit(1); }
const subs = await res.json();

let upd = [];
try { upd = JSON.parse(await readFile("data/updates.json", "utf8")).filter((u) => u.isNew); } catch (_) {}

const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); // 한국 날짜
const dday = (d) => Math.round((Date.parse(d) - Date.parse(today)) / 864e5);
const since = new Date(Date.parse(today) - 864e5).toISOString().slice(0, 10);
const short = (s) => (s || "").replace(/(특별시|광역시|특별자치시|특별자치도|도)$/, "").slice(0, 2);

let sent = 0, removed = 0;
for (const s of subs) {
  const msgs = [];
  for (const it of s.items || []) {
    const n = dday(it.d);
    if ([7, 3, 1].includes(n)) msgs.push(`${it.t} 마감 ${n}일 전이에요`);
    if (n === 0) msgs.push(`${it.t} 오늘 마감이에요`);
  }
  if (s.sido) {
    const fresh = upd.filter((u) => u.reg >= since && (u.org || "").replace(/\s/g, "").startsWith(short(s.sido)) &&
      (!s.sgg || !/(시|군|구)$/.test((u.org || "").split(" ")[1] || "") || (u.org || "").includes(s.sgg)));
    if (fresh.length) msgs.push(`${s.sgg || s.sido}에 새 혜택 ${fresh.length}개: ${fresh[0].n}${fresh.length > 1 ? " 외" : ""}`);
  }
  if (!msgs.length) continue;
  const payload = JSON.stringify({ title: msgs.length > 1 ? `챙길 혜택 ${msgs.length}건` : "청년 혜택 알림", body: msgs.slice(0, 3).join("\n"), url: "./" });
  try {
    await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
    sent++;
  } catch (e) {
    if (e.statusCode === 404 || e.statusCode === 410) {
      await fetch(`${U}/rest/v1/subs?endpoint=eq.${encodeURIComponent(s.endpoint)}`, { method: "DELETE", headers: H });
      removed++;
    } else console.warn("보내기 실패:", e.statusCode || e.message);
  }
}
console.log(`구독 ${subs.length}명 중 ${sent}명에게 알림, 만료된 구독 ${removed}개 정리`);
