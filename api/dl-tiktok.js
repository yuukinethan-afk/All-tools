
module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  let T;
  try { T = require("./_ttlib"); } catch (e) { return res.status(500).json({ error: "Modul server belum lengkap (_ttlib.js)." }); }
  const _json = res.json.bind(res);
  res.json = (o) => {
    if (o && o.debug && process.env.TT_DEBUG !== "1") { o = Object.assign({}, o); delete o.debug; }
    return _json(o);
  };
  if (req.method !== "POST") return res.status(405).end();
  if (!/application\/json/i.test(req.headers["content-type"] || ""))
    return res.status(415).json({ error: "Content-Type harus JSON." });

  const url = String((req.body && req.body.url) || "").trim();
  if (!T.URL_RE.test(url)) return res.status(400).json({ error: "Tempel link TikTok yang valid." });

  try {
    const r = await T.getInfo(url);
    if (!r.ok) return res.status(r.code).json({ error: r.error, debug: r.debug });
    res.status(200).json(Object.assign({ ok: true, vc: r.cookie.slice(0, 2000) }, r.info));
  } catch (e) {
    res.status(500).json({ error: "Gagal mengambil video.", debug: { stage: "exception", message: String((e && e.message) || e) } });
  }
};
