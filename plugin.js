cd ~/t2 && cat > plugin.js <<'JS'
const BASE = "https://api.entrada-sur.workers.dev";
const LLAVE = "7hA4oMy1vmGSFJjbrAWx-xneFQEY_PAq";
const UA = "Ranger/4.9.4-17294ac0";
const APP = "7.34";
const HLS = "application/vnd.apple.mpegurl";
const ESPERA = (ms) => new Promise((r) => setTimeout(r, ms));

const t = (es, en) => (kino.lang === "en-US" ? en : es);

function fail(code, detail, opts) {
  try { kino.error(code, detail, opts); } catch (e) { throw e; }
  throw new Error(code + " " + (detail || ""));
}

const enc = (s) => encodeURIComponent(String(s));

async function sget(k) { try { return await kino.storage.get(k); } catch (e) { return null; } }
async function sset(k, v) { try { await kino.storage.set(k, v); } catch (e) {} }
async function sdel(k) { try { await kino.storage.remove(k); } catch (e) {} }
async function jget(r) { try { return await r.json(); } catch (e) { return null; } }

function rnd(n) {
  let s = "";
  const abc = "0123456789abcdef";
  for (let i = 0; i < n; i++) s += abc.charAt(Math.floor(Math.random() * 16));
  return s;
}

async function aparato() {
  let a = await sget("aparato");
  if (!a || String(a).length < 32) {
    a = rnd(32);
    await sset("aparato", a);
  }
  return a;
}

// El registro depende de md2.playlatam.site, que corta el TLS. Un solo intento:
// si falla se guarda un marcador de 32 hex, que el Worker acepta igual que una credencial.
async function cred() {
  const g = await sget("cred");
  if (g) {
    try {
      const o = JSON.parse(g);
      if (o && o.cred && String(o.cred).length >= 16 && o.caduca * 1000 > Date.now() + 60000) return o.cred;
    } catch (e) {}
  }
  try {
    const ap = await aparato();
    const r = await kino.fetch(BASE + "/registrar", {
      headers: { "X-Llave": LLAVE, "X-Aparato": ap, "X-App-Version": APP, Accept: "*/*", "User-Agent": UA },
    });
    kino.log("registrar " + r.status);
    if (r.status === 200) {
      const j = await jget(r);
      const c = j && (j.credencial || j.cred || j.token);
      if (c) {
        const dias = Math.max(1, Number(j.dura_dias) || 180);
        const caduca = Math.floor(Date.now() / 1000) + dias * 86400 - 3600;
        await sset("cred", JSON.stringify({ cred: c, caduca }));
        return c;
      }
    }
  } catch (e) {
    kino.log("registrar fallo " + ((e && e.message) || e));
  }
  const marca = rnd(32);
  const caduca = Math.floor(Date.now() / 1000) + 170 * 86400;
  await sset("cred", JSON.stringify({ cred: marca, caduca }));
  kino.log("uso marcador " + marca.slice(0, 8));
  return marca;
}

async function crudo(path) {
  const c = await cred();
  const ap = await aparato();
  return kino.fetch(BASE + path, {
    headers: {
      "X-Llave": LLAVE,
      "X-Cred": c,
      "X-Aparato": ap,
      "X-App-Version": APP,
      Accept: "*/*",
      "User-Agent": UA,
    },
  });
}

async function api(path, retry) {
  let r = await crudo(path);
  if (r.status === 401 && retry !== false) {
    await sdel("cred");
    return api(path, false);
  }
  for (let i = 0; i < 2 && r.status >= 500; i++) {
    await ESPERA(500 + i * 700);
    r = await crudo(path);
  }
  if (r.status === 404) fail("not_found", path.split("?")[0]);
  if (r.status === 429) fail("rate_limited");
  if (r.status === 401 || r.status === 403) fail("auth_required", String(r.status));
  if (r.status >= 400) fail("unavailable", String(r.status));
  const j = await jget(r);
  if (!j) fail("unavailable", "json");
  return j;
}

const GEN = {
  accion: "accion", comedia: "comedia", drama: "drama", terror: "terror",
  suspenso: "suspenso", misterio: "misterio", crimen: "crimen", romance: "romance",
  fantasia: "fantasia", aventura: "aventura", animacion: "animacion", anime: "anime",
  documental: "documental", deporte: "deportes", deportes: "deportes",
  infantil: "infantil", "ciencia-ficcion": "ciencia-ficcion", familia: "familia",
  musical: "musical", guerra: "guerra", western: "western", historia: "historia",
};

function slug(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function genresOf(a) {
  const out = [];
  for (const g of Array.isArray(a) ? a : []) {
    const s = GEN[slug(g)] || slug(g);
    if (s && !out.includes(s)) out.push(s);
  }
  return out.length ? out : undefined;
}

function item(x) {
  const serie = x.tipo === "serie";
  const ref = (serie ? "s|" : "p|") + x.id;
  const out = {
    id: ref.replace(/\|/g, "-"),
    ref,
    title: x.nombre || "Sin titulo",
    kind: serie ? "series" : "movie",
  };
  if (x.anio) out.year = Number(x.anio) || undefined;
  if (x.cartel) out.poster = x.cartel;
  if (x.fondo) out.backdrop = x.fondo;
  if (x.sinopsis) out.overview = x.sinopsis;
  const g = genresOf(x.generos);
  if (g) out.genres = g;
  return out;
}

export async function home() {
  try {
    const j = await api("/vod/inicio");
    const filas = (j.filas || []).filter((f) => Array.isArray(f.items) && f.items.length);
    const rows = [];
    for (const f of filas) {
      const items = f.items.slice(0, 30).map(item);
      if (!items.length) continue;
      rows.push({ id: "row-" + rows.length, title: f.titulo || "Destacados", genre: f.seccion || "peliculas", items });
      if (rows.length >= 20) break;
    }
    if (rows.length) {
      kino.log("inicio filas=" + rows.length);
      return rows;
    }
    kino.log("inicio vacio, paso a respaldo");
  } catch (e) {
    kino.log("inicio fallo " + ((e && e.message) || e) + ", paso a respaldo");
  }

  const terms = [
    [t("Recientes", "Recent"), "2026"],
    [t("Accion", "Action"), "accion"],
    [t("Comedia", "Comedy"), "comedia"],
    [t("Drama", "Drama"), "drama"],
    [t("Series", "Series"), "serie"],
  ];
  const rows = [];
  for (const [titulo, q] of terms) {
    try {
      const j = await api("/vod/buscar?q=" + enc(q));
      const items = (j.items || []).filter((x) => x.id).slice(0, 30).map(item);
      if (items.length) rows.push({ id: "fb-" + rows.length, title: titulo, genre: "peliculas", items });
    } catch (e) {
      kino.log("respaldo " + q + " fallo");
    }
  }
  if (!rows.length) {
    fail("unavailable", "sin catalogo", {
      userMessage: t("La fuente no responde. Intenta de nuevo en un momento.", "The source is not responding. Try again in a moment."),
    });
  }
  kino.log("respaldo filas=" + rows.length);
  return rows;
}

export async function search(query) {
  const q = String((query && query.q) || "").trim();
  if (!q) return [];
  const j = await api("/vod/buscar?q=" + enc(q));
  const items = (j.items || []).filter((x) => x.id && (x.tipo === "pelicula" || x.tipo === "serie")).slice(0, 100).map(item);
  kino.log("buscar " + q + " resultados=" + items.length);
  return items;
}

export async function details(id) {
  const ref = String(id).replace(/^(p|s)-/, "$1|");
  const real = ref.split("|")[1];
  if (!real) fail("not_found", "id sin titulo");
  const x = await api("/vod/titulo?id=" + enc(real));
  const it = item(x);
  if (x.puntaje) it.rating = Number(x.puntaje) || undefined;
  return it;
}

export async function episodes(ref) {
  await null;
  const p = String(ref).split("|");
  const id = p[1];
  if (!id) fail("not_found", "ref sin id");
  const x = await api("/vod/titulo?id=" + enc(id));
  if (x.tipo !== "serie") fail("not_found", "no es serie");
  const temps = (Array.isArray(x.temporadas) ? x.temporadas : [])
    .filter((z) => z && Number.isFinite(Number(z.n)))
    .sort((a, b) => Number(a.n) - Number(b.n));
  const nums = temps.map((z) => Number(z.n));
  if (!nums.length) fail("not_found", "sin temporadas");
  let want = p[2] ? Number(p[2]) : nums[0];
  if (!nums.includes(want)) want = nums[0];
  const temp = temps.find((z) => Number(z.n) === want);
  const caps = (temp && Array.isArray(temp.capitulos) ? temp.capitulos : []).filter((c) => c && c.id);
  if (!caps.length) {
    fail("not_found", "sin capitulos", {
      userMessage: t("Esa temporada no tiene capitulos.", "That season has no episodes."),
    });
  }
  const out = caps.map((c) => ({
    season: want,
    number: Number(c.n) || 0,
    ref: "e|" + c.id,
    title: c.nombre || t("Capitulo " + c.n, "Episode " + c.n),
    runtimeMinutes: c.duracion_min || undefined,
  }));
  kino.log("episodios " + id + " temporada=" + want + " capitulos=" + out.length);
  return {
    series: {
      title: x.nombre,
      overview: x.sinopsis || undefined,
      poster: x.cartel || undefined,
      backdrop: x.fondo || undefined,
      genres: genresOf(x.generos),
      year: x.anio || undefined,
      seasons: nums,
    },
    episodes: out,
  };
}

const esLocal = (u) => /^https?:\/\/(127\.|10\.|192\.168\.|localhost|0\.0\.0\.0)/i.test(String(u));
const mimeDe = (u) => (/\.m3u8(\?|$)/i.test(u) ? HLS : /\.mp4(\?|$)/i.test(u) ? "video/mp4" : "video/mp2t");

export async function resolve(ref) {
  await null;
  const p = String(ref).split("|");
  let id = p[1];
  if (!id) fail("not_found", "ref sin id");

  if (p[0] === "s") {
    const x = await api("/vod/titulo?id=" + enc(id));
    const t0 = (x.temporadas || [])[0];
    const c0 = (t0 && t0.capitulos) || [];
    if (!c0[0] || !c0[0].id) fail("not_found", "serie sin capitulos");
    id = c0[0].id;
  }

  const j = await api("/vod/play?id=" + enc(id));
  const list = [];
  if (j.url) list.push({ url: j.url, headers: Object.assign({ "User-Agent": UA }, j.cabeceras || {}) });
  for (const a of j.alternativas || []) {
    if (a && a.url) list.push({ url: a.url, headers: Object.assign({ "User-Agent": UA }, a.cabeceras || {}) });
  }
  if (!list.length) {
    fail("unavailable", "sin enlaces", {
      userMessage: t("Ese titulo no tiene servidores.", "That title has no servers."),
    });
  }

  const bueno = list.find((x) => !esLocal(x.url)) || list[0];
  const resto = list.filter((x) => x !== bueno);
  const out = { url: bueno.url, mime: mimeDe(bueno.url), headers: bueno.headers };
  if (resto.length) {
    out.alternatives = resto.map((x, i) => ({
      url: x.url,
      mime: mimeDe(x.url),
      headers: x.headers,
      label: t("Servidor " + (i + 2), "Server " + (i + 2)),
    }));
  }
  if (Array.isArray(j.subtitulos) && j.subtitulos.length) {
    out.subtitles = j.subtitulos
      .map((s) => (typeof s === "string" ? { url: s } : { url: s && s.url, lang: s && (s.lang || s.idioma), label: s && s.nombre }))
      .filter((s) => s && s.url);
  }
  kino.log("play " + id + " enlaces=" + list.length + " principal=" + (esLocal(bueno.url) ? "local" : "externo"));
  return out;
}
