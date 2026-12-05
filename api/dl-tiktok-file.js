const { Readable } = require("stream");

function safeName(n, fallback) {
  n = String(n || "").trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, "").slice(0, 80);
  return n || fallback;
}

// POST = ambil info video (dulu api/dl-tiktok.js, digabung supaya muat batas 12 fungsi Hobby).
async function handleInfo(req, res, T) {
  const send = (code, o) => {
    if (o && o.debug && process.env.TT_DEBUG !== "1") { o = Object.assign({}, o); delete o.debug; }
    return res.status(code).json(o);
  };
  try {
    if (!/application\/json/i.test(req.headers["content-type"] || ""))
      return send(415, { error: "Content-Type harus JSON." });
    const url = String((req.body && req.body.url) || "").trim();
    if (!T.URL_RE.test(url)) return send(400, { error: "Tempel link TikTok yang valid." });
    const r = await T.getInfo(url);
    if (!r.ok) return send(r.code, { error: r.error, debug: r.debug });
    return send(200, Object.assign({ ok: true, vc: r.cookie.slice(0, 2000) }, r.info));
  } catch (e) {
    return send(500, { error: "Gagal mengambil video.", debug: { stage: "exception", message: String((e && e.message) || e) } });
  }
}

// Ambil info halaman DAN unduh file dalam satu eksekusi, supaya IP dan cookie sama.
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  let T;
  try { T = require("./_ttlib"); } catch (e) { return res.status(500).json({ error: "Modul server belum lengkap (_ttlib.js)." }); }
  if (req.method === "POST") return handleInfo(req, res, T);
  if (req.method !== "GET") return res.status(405).end();

  const q = req.query || {};
  const url = String(q.url || "").trim();
  if (!T.URL_RE.test(url)) return res.status(400).json({ error: "Link TikTok tidak valid." });
  const isAudio = String(q.type || "") === "audio";
  const name = safeName(q.name, isAudio ? "audio.mp3" : "video.mp4");

  try {
    const r = await T.getInfo(url);
    if (!r.ok) {
      const out = { error: r.error };
      if (process.env.TT_DEBUG === "1") out.debug = r.debug;
      return res.status(r.code).json(out);
    }
    const src = isAudio ? r.info.audio : r.info.video;
    if (!src || !/^https:\/\//i.test(src) || !T.okHost(src)) return res.status(404).json({ error: "Sumber file tidak tersedia." });

    const attempts = [{ c: r.cookie, r: "bytes=0-" }, { c: "", r: "bytes=0-" }, { c: r.cookie, r: "" }, { c: "", r: "" }];
    let up = null;
    const tried = [];
    for (const a of attempts) {
      up = await fetch(src, { headers: T.fileHeaders(a.c, a.r), redirect: "follow" });
      tried.push({ cookie: !!a.c, range: !!a.r, status: up.status });
      if (up.ok && up.body) break;
      try { await up.arrayBuffer(); } catch (e) {}
    }
    if (!up || !up.ok || !up.body) {
      const out = { error: "Gagal mengambil file dari sumbernya (HTTP " + (up ? up.status : 0) + ")." };
      if (process.env.TT_DEBUG === "1") out.debug = { tried, host: new URL(src).hostname };
      return res.status(502).json(out);
    }

    res.status(200);
    res.setHeader("Content-Type", isAudio ? "audio/mpeg" : "video/mp4");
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
                
