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

    const w = await T.tikwm(url);
    if (w.ok) return send(200, Object.assign({ ok: true, vc: "" }, w.info));

    const r = await T.getInfo(url); // cadangan: ambil langsung dari TikTok
    if (!r.ok) return send(r.code, { error: r.error, debug: Object.assign({ tikwm: w.error }, r.debug) });
    return send(200, Object.assign({ ok: true, vc: r.cookie.slice(0, 2000) }, r.info));
  } catch (e) {
    return send(500, { error: "Gagal mengambil video.", debug: { stage: "exception", message: String((e && e.message) || e) } });
  }
}

async function pipeOut(up, res, isAudio, name) {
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
}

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
  const dbg = { tikwm: null, tried: [] };

  try {
    // 1) Utama: file dari tikwm.com
    const w = await T.tikwm(url);
    dbg.tikwm = w.ok ? "ok" : w.error;
    if (w.ok) {
      const src = isAudio ? w.info.audio : w.info.video;
      if (src && /^https:\/\//i.test(src) && T.okHost(src)) {
        const up = await fetch(src, { headers: { "User-Agent": T.UA, Accept: "*/*", "Accept-Encoding": "identity" }, redirect: "follow" });
        dbg.tried.push({ via: "tikwm", host: new URL(src).hostname, status: up.status });
        if (up.ok && up.body) return await pipeOut(up, res, isAudio, name);
        try { await up.arrayBuffer(); } catch (e) {}
      }
    }

    // 2) Cadangan: langsung dari CDN TikTok
    const r = await T.getInfo(url);
    if (!r.ok) {
      const out = { error: r.error };
      if (process.env.TT_DEBUG === "1") out.debug = Object.assign({}, dbg, r.debug);
      return res.status(r.code).json(out);
    }
    const src = isAudio ? r.info.audio : r.info.video;
    if (!src || !/^https:\/\//i.test(src) || !T.okHost(src)) return res.status(404).json({ error: "Sumber file tidak tersedia." });

    const attempts = [{ c: r.cookie, r: "bytes=0-" }, { c: "", r: "bytes=0-" }, { c: r.cookie, r: "" }, { c: "", r: "" }];
    let up = null;
    for (const a of attempts) {
      up = await fetch(src, { headers: T.fileHeaders(a.c, a.r, r.referer), redirect: "follow" });
      dbg.tried.push({ via: "tiktok", cookie: !!a.c, range: !!a.r, status: up.status });
      if (up.ok && up.body) break;
      try { await up.arrayBuffer(); } catch (e) {}
    }
    if (!up || !up.ok || !up.body) {
      const out = { error: "Gagal mengambil file dari sumbernya (HTTP " + (up ? up.status : 0) + ")." };
      if (process.env.TT_DEBUG === "1") out.debug = Object.assign({ host: new URL(src).hostname }, dbg);
      return res.status(502).json(out);
    }
    await pipeOut(up, res, isAudio, name);
  } catch (e) {
    if (!res.headersSent) res.status(500).json({ error: "Gagal menyalurkan file." });
  }
};
