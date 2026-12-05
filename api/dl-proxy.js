const { Readable } = require("stream");

// Hanya domain CDN TikTok/Pinterest yang boleh disalurkan lewat sini — mencegah
// proxy ini disalahgunakan jadi "open proxy" buat alamat sembarang (SSRF).
const ALLOWED_SUFFIX = [
  ".tiktokcdn.com", ".tiktokcdn-us.com", ".tiktokcdn-eu.com", ".tiktokcdn-in.com",
  ".tiktokv.com", ".tiktokv.us", ".tiktok.com",
  ".muscdn.com", ".ibyteimg.com", ".ibytedtos.com", ".byteoversea.com",
  ".pinimg.com",
];
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.5 Mobile/15E148 Safari/604.1";

function okHost(u) {
  try {
    const h = new URL(u).hostname.toLowerCase();
    return ALLOWED_SUFFIX.some((suf) => h === suf.slice(1) || h.endsWith(suf));
  } catch (e) { return false; }
}
function safeName(n, fallback) {
  n = String(n || "").trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").slice(0, 80);
  return n || fallback;
}

// Header meniru pemutar video di browser: tanpa Origin, dengan Range.
function mkHeaders(cookie, range) {
  const h = {
    "User-Agent": UA,
    Accept: "*/*",
    "Accept-Language": "en-US,en;q=0.9",
    "Accept-Encoding": "identity",
    Referer: "https://www.tiktok.com/",
  };
  if (cookie) h.Cookie = cookie;
  if (range) h.Range = range;
  return h;
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") return res.status(405).end();

  const src = String((req.query && req.query.url) || "");
  if (!src || !/^https:\/\//i.test(src) || !okHost(src))
    return res.status(400).json({ error: "URL sumber tidak diizinkan." });

  const ct = String((req.query && req.query.ct) || "").trim();
  const isAudio = /audio|mp3/i.test(ct);
  const name = safeName(req.query && req.query.name, isAudio ? "audio.mp3" : "video.mp4");
  const vc = String((req.query && req.query.vc) || "").slice(0, 2000);

  // Urutan percobaan: CDN TikTok sering menolak tanpa Range, atau menolak cookie basi.
  const attempts = [];
  if (vc) attempts.push({ c: vc, r: "bytes=0-" });
  attempts.push({ c: "", r: "bytes=0-" });
  if (vc) attempts.push({ c: vc, r: "" });
  attempts.push({ c: "", r: "" });

  try {
    let up = null;
    const tried = [];
    for (const a of attempts) {
      up = await fetch(src, { headers: mkHeaders(a.c, a.r), redirect: "follow" });
      tried.push({ cookie: !!a.c, range: !!a.r, status: up.status });
      if (up.ok && up.body) break;
      try { await up.arrayBuffer(); } catch (e) {}
    }
    if (!up || !up.ok || !up.body) {
      const out = { error: "Gagal mengambil file dari sumbernya (HTTP " + (up ? up.status : 0) + ")." };
      if (process.env.TT_DEBUG === "1") out.debug = { tried };
      return res.status(502).json(out);
    }

    // 206 dari upstream dikirim ulang sebagai 200 penuh (Range: bytes=0- = seluruh file).
    res.status(200);
    res.setHeader("Content-Type", ct || up.headers.get("content-type") || "application/octet-stream");
    res.setHeader("Content-Disposition", 'attachment; filename="' + name.replace(/"/g, "") + '"');
    const len = up.headers.get("content-length");
    if (len) res.setHeader("Content-Length", len);

    await new Promise((resolve, reject) => {
      const node = Readable.fromWeb(up.body);
      node.pipe(res);
      node.on("error", reject);
      res.on("finish", resolve);
      res.on("close", resolve);
    });
  } catch (e) {
    if (!res.headersSent) res.status(500).json({ error: "Gagal menyalurkan file." });
  }
};
      
