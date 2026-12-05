const L = require("./_lib");
const COOKIE = "; Path=/; HttpOnly; Secure; SameSite=Strict";

async function loadKeys() {
  if (!L.hasStore()) return [];
  try { const raw = await L.redis(["GET", L.VIP_KEY]); return raw ? JSON.parse(raw) : []; } catch (e) { return []; }
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "GET") {
    const id = L.vipIdFromReq(req);
    if (!id) return res.status(200).json({ ok: false });
    const keys = await loadKeys();
    const k = keys.find((x) => x.id === id);
    return res.status(200).json({ ok: !!(k && k.active) });
  }

  if (req.method === "DELETE") {
    res.setHeader("Set-Cookie", "nx_vip=" + COOKIE + "; Max-Age=0");
    return res.status(200).json({ ok: true });
  }

  if (req.method !== "POST") return res.status(405).end();
  if ((process.env.SESSION_SECRET || "").length < 16)
    return res.status(500).json({ error: "Server belum dikonfigurasi (SESSION_SECRET)." });

  // Rate limit disimpan di Redis (bertahan antar instance serverless).
  // IP diambil dari header yang diisi Vercel, bukan dari x-forwarded-for klien.
  const ip = String(req.headers["x-real-ip"] || req.headers["x-vercel-forwarded-for"] || "x").split(",")[0].trim();
  const rk = "vipfail:" + ip;
  let n = 0;
  if (L.hasStore()) { try { n = Number(await L.redis(["GET", rk])) || 0; } catch (e) {} }
  if (n >= 8) return res.status(429).json({ error: "Terlalu banyak percobaan. Coba lagi 15 menit lagi." });

  const key = String((req.body && req.body.key) || "").trim();
  if (!key) return res.status(400).json({ error: "Masukkan kunci VIP." });

  const keys = await loadKeys();
  const found = keys.find((x) => x.key && L.eqStr(key, x.key));
  if (!found || !found.active) {
    try {
      const c = await L.redis(["INCR", rk]);
      if (Number(c) === 1) await L.redis(["EXPIRE", rk, 900]);
    } catch (e) {}
    await new Promise((r) => setTimeout(r, 500));
    return res.status(401).json({ error: "Kunci salah atau sudah tidak aktif." });
  }
  try { await L.redis(["DEL", rk]); } catch (e) {}
  res.setHeader("Set-Cookie", "nx_vip=" + encodeURIComponent(L.vipToken(found.id)) + COOKIE + "; Max-Age=15552000");
  res.status(200).json({ ok: true });
};
