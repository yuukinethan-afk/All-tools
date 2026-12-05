module.exports = async (req, res) => {
  const send = (code, o) => {
    if (o && o.debug && process.env.TT_DEBUG !== "1") { o = Object.assign({}, o); delete o.debug; }
    res.setHeader("Cache-Control", "no-store");
    return res.status(code).json(o);
  };
  try {
    if (req.method !== "POST") return res.status(405).end();
    if (!/application\/json/i.test(req.headers["content-type"] || ""))
      return send(415, { error: "Content-Type harus JSON." });

    const T = require("./_ttlib");
    const url = String((req.body && req.body.url) || "").trim();
    if (!T.URL_RE.test(url)) return send(400, { error: "Tempel link TikTok yang valid." });

    const r = await T.getInfo(url);
    if (!r.ok) return send(r.code, { error: r.error, debug: r.debug });
    return send(200, Object.assign({ ok: true, vc: r.cookie.slice(0, 2000) }, r.info));
  } catch (e) {
    return send(500, { error: "Gagal mengambil video.", debug: { stage: "exception", message: String((e && e.message) || e) } });
  }
};
