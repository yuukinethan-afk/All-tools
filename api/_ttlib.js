// Logika bersama TikTok: ambil info video dari halaman publik.
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.5 Mobile/15E148 Safari/604.1";
const URL_RE = /^https?:\/\/(www\.|vt\.|vm\.|m\.)?tiktok\.com\//i;
const ALLOWED_SUFFIX = [
  ".tiktokcdn.com", ".tiktokcdn-us.com", ".tiktokcdn-eu.com", ".tiktokcdn-in.com",
  ".tiktokv.com", ".tiktokv.us", ".tiktok.com",
  ".muscdn.com", ".ibyteimg.com", ".ibytedtos.com", ".byteoversea.com", ".tikwm.com",
];

function pick(obj, path) {
  try { return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj); } catch (e) { return undefined; }
}
function cookieHeaderFrom(r) {
  let raw = [];
  try { raw = typeof r.headers.getSetCookie === "function" ? r.headers.getSetCookie() : []; } catch (e) { raw = []; }
  if (!raw.length) { const one = r.headers.get("set-cookie"); if (one) raw = [one]; }
  return raw.map((c) => c.split(";")[0]).join("; ");
}
function mergeCookies(a, b) {
  const m = new Map();
  [a, b].forEach((str) => String(str || "").split(";").forEach((p) => {
    const i = p.indexOf("=");
    if (i > 0) m.set(p.slice(0, i).trim(), p.slice(i + 1).trim());
  }));
  return Array.from(m, ([k, v]) => k + "=" + v).join("; ");
}
function okHost(u) {
  try {
    const h = new URL(u).hostname.toLowerCase();
    return ALLOWED_SUFFIX.some((suf) => h === suf.slice(1) || h.endsWith(suf));
  } catch (e) { return false; }
}
function fileHeaders(cookie, range, referer) {
  const h = { "User-Agent": UA, Accept: "*/*", "Accept-Language": "en-US,en;q=0.9", "Accept-Encoding": "identity", Referer: referer || "https://www.tiktok.com/" };
  if (cookie) h.Cookie = cookie;
  if (range) h.Range = range;
  return h;
}

// Hasil: { ok:true, cookie, info } atau { ok:false, code, error, debug }
async function getInfo(url) {
  const warm = await fetch("https://www.tiktok.com/", { headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9" } });
  const cookie = cookieHeaderFrom(warm);
  const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9", Cookie: cookie }, redirect: "follow" });
  const html = await r.text();
  const pageCookie = cookieHeaderFrom(r);
  const allCookie = mergeCookies(cookie, pageCookie);
  const base = { status: r.status, finalUrl: r.url, warmStatus: warm.status, cookieCount: cookie ? cookie.split(";").length : 0, htmlLength: html.length };

  if (!r.ok) return { ok: false, code: 502, error: "TikTok tidak bisa diakses (HTTP " + r.status + ").", debug: Object.assign({ stage: "fetch_video_page" }, base) };

  const m = html.match(/<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return { ok: false, code: 502, error: "Skrip data video tidak ketemu di halaman.", debug: Object.assign({ stage: "script_not_found", hasSigiState: html.includes("SIGI_STATE"), hasCaptcha: /captcha|verify|unusual traffic/i.test(html), snippet: html.slice(0, 300) }, base) };

  let data;
  try { data = JSON.parse(m[1]); } catch (e) { return { ok: false, code: 502, error: "Gagal membaca data video (JSON rusak).", debug: { stage: "json_parse" } }; }

  const scope = pick(data, "__DEFAULT_SCOPE__") || {};
  let detail = scope["webapp.video-detail"] || scope["webapp.reflow.video.detail"] || scope["webapp.a-b"];
  if (!detail) {
    const k = Object.keys(scope).find((x) => /video/i.test(x) && /detail/i.test(x));
    if (k) detail = scope[k];
  }
  const item = pick(detail, "itemInfo.itemStruct");
  if (!item || !item.video) return { ok: false, code: 404, error: "Video tidak ditemukan di data halaman.", debug: { stage: "item_not_found", scopeKeys: Object.keys(scope), statusMsg: pick(detail, "statusMsg") || "", statusCode: pick(detail, "statusCode") } };

  const video = item.video;
  const playUrl = video.playAddr || video.downloadAddr || (Array.isArray(video.bitrateInfo) && video.bitrateInfo[0] && pick(video.bitrateInfo[0], "PlayAddr.UrlList.0"));
  if (!playUrl) return { ok: false, code: 404, error: "Link video tidak ditemukan.", debug: { stage: "no_play_url", videoKeys: Object.keys(video) } };

  const music = item.music || {};
  return {
    ok: true,
    cookie: allCookie,
    referer: r.url || url,
    info: {
      title: String(item.desc || "").slice(0, 200),
      author: pick(item, "author.nickname") || pick(item, "author.uniqueId") || "",
      cover: video.cover || video.originCover || "",
      video: playUrl,
      audio: music.playUrl || pick(music, "playUrl.url") || "",
      audioTitle: String(music.title || "").slice(0, 120),
    },
  };
}


// Sumber utama: layanan pihak ketiga tikwm.com (IP server Vercel diblokir CDN TikTok kalau diunduh langsung).
const TIKWM_BASE = "https://www.tikwm.com";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const absTikwm = (u) => (!u ? "" : /^https?:\/\//i.test(u) ? u : TIKWM_BASE + (u[0] === "/" ? "" : "/") + u);

async function tikwm(url) {
  for (let i = 0; i < 2; i++) {
    let j;
    try {
      const r = await fetch(TIKWM_BASE + "/api/", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "User-Agent": UA, Accept: "application/json" },
        body: "url=" + encodeURIComponent(url) + "&hd=0",
      });
      j = await r.json();
    } catch (e) { return { ok: false, error: "tikwm_exception: " + String((e && e.message) || e) }; }
    const d = j && j.code === 0 && j.data;
    if (d && d.play) {
      const mi = d.music_info || {};
      return {
        ok: true,
        info: {
          title: String(d.title || "").slice(0, 200),
          author: pick(d, "author.nickname") || pick(d, "author.unique_id") || "",
          cover: absTikwm(d.cover),
          video: absTikwm(d.play),
          audio: absTikwm(typeof d.music === "string" ? d.music : mi.play),
          audioTitle: String(mi.title || "").slice(0, 120),
        },
      };
    }
    const msg = String((j && j.msg) || "");
    if (i === 0 && /limit|second/i.test(msg)) { await sleep(1300); continue; }
    return { ok: false, error: "tikwm: " + (msg || "respons kosong") };
  }
  return { ok: false, error: "tikwm: gagal" };
}

module.exports = { getInfo, tikwm, okHost, fileHeaders, URL_RE, UA };
  
