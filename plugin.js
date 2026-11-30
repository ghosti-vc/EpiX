const BASE = "https://playlatam.site";
const UA = "Ranger/4.9.4-17294ac0";
const HLS = "application/vnd.apple.mpegurl";
const enc = encodeURIComponent;

const GENRES = {
  "acción": "accion", "accion": "accion", "aventura": "aventura", "animación": "animacion",
  "anime": "anime", "ciencia ficción": "ciencia-ficcion", "comedia": "comedia", "crimen": "crimen",
  "documental": "documental", "drama": "drama", "familia": "familia", "fantasía": "fantasia",
  "guerra": "guerra", "historia": "historia", "infantil": "infantil", "misterio": "misterio",
  "música": "musica", "romance": "romance", "suspense": "suspense", "terror": "terror", "western": "western",
};
const genresOf = (list) =>
  [...new Set((list || []).map((g) => GENRES[String(g).toLowerCase()]).filter(Boolean))].slice(0, 5);

function aparato() {
  let a = kino.storage.get("aparato");
  if (!a) kino.storage.set("aparato", (a = kino.crypto.uuid().replace(/-/g, "").slice(0, 8)));
  return a;
}

async function cred() {
  await null;
  const saved = kino.storage.get("cred");
  if (saved) {
    const c = JSON.parse(saved);
    if (c.caduca && c.caduca * 1000 > Date.now() + 60000) return c.cred;
  }
  const r = await kino.fetch(BASE + "/registrar", {
    headers: { "X-Llave": kino.secret("llave"), "X-Aparato": aparato(), "X-App-Version": "7.34", "Accept": "*/*", "User-Agent": UA },
  });
  try { kino.log("playlatam registrar estado=" + r.status); } catch (e) {}
  if (!r.ok) {
    try {
      const cuerpo = String(await r.text()).replace(/\s+/g, " ").slice(0, 300);
      kino.log("playlatam registrar respuesta=" + cuerpo);
    } catch (e) {}
  }
  if (r.status === 401 || r.status === 403) throw kino.error("auth_required", "registrar " + r.status, { userMessage: "PlayLatam rechazó la llave (registrar " + r.status + ")." });
  if (!r.ok) throw kino.error("unavailable", "registrar " + r.status, { userMessage: "PlayLatam respondió con error en registrar (" + r.status + ")." });
  const j = await r.json();
  if (!j || !j.credencial) throw kino.error("auth_required", "sin credencial");
  const dias = Math.max(1, Number(j.dura_dias) || 180);
  const caduca = Math.floor(Date.now() / 1000) + dias * 86400 - 3600;
  kino.storage.set("cred", JSON.stringify({ cred: j.credencial, caduca }));
  return j.credencial;
}

async function api(path, retry = true) {
  const c = await cred();
  const r = await kino.fetch(BASE + path, {
    headers: { "X-Cred": c, "X-Aparato": aparato(), "X-App-Version": "7.34", "Accept": "application/json", "User-Agent": UA },
  });
  try { kino.log("playlatam " + path.split("?")[0] + " estado=" + r.status); } catch (e) {}
  if ((r.status === 401 || r.status === 403) && retry) {
    // La credencial guardada pudo hacerse con otra salida de internet: se borra, se registra de nuevo y se reintenta una vez.
    try { kino.log("playlatam " + r.status + " en " + path.split("?")[0] + ": se renueva la credencial y se reintenta"); } catch (e) {}
    try { kino.storage.remove("cred"); } catch (e) {}
    return api(path, false);
  }
  if (r.status === 401 || r.status === 403) {
    try { kino.log("playlatam respuesta=" + String(await r.text()).replace(/\s+/g, " ").slice(0, 300)); } catch (e) {}
    throw kino.error("auth_required", "la credencial fue rechazada (" + r.status + ")", { userMessage: "PlayLatam no dejó entrar (" + r.status + ") en " + path.split("?")[0] + "." });
  }
  if (r.status === 404) throw kino.error("not_found", "la fuente respondió 404", { userMessage: "PlayLatam no tiene esa ruta (404): " + path.split("?")[0] });
  if (r.status === 429) throw kino.error("rate_limited");
  if (!r.ok) throw kino.error("unavailable", "la fuente respondió " + r.status, { userMessage: "PlayLatam respondió con error " + r.status + " en " + path.split("?")[0] + "." });
  return r.json();
}

const cartel = (id) => BASE + "/vod/cartel/" + enc(id) + ".jpg";
const fondo = (id) => BASE + "/vod/fondo/" + enc(id) + ".jpg";

function item(x) {
  const serie = x.tipo === "serie";
  const ref = (serie ? "s|" : "p|") + x.id;
  // El id de Kino solo admite letras, números y . _ ~ - ; el ref sí puede llevar "|".
  const id = String(ref).replace(/[^A-Za-z0-9._~-]/g, "-").slice(0, 128);
  return {
    id,
    ref,
    title: x.nombre,
    kind: serie ? "series" : "movie",
    year: x.anio || undefined,
    poster: x.cartel || cartel(x.id),
    backdrop: fondo(x.id),
    rating: x.votos ? Number(x.votos) || undefined : undefined,
    genres: genresOf(x.genero ? [x.genero] : x.generos),
  };
}

const SECTION = { peliculas: "peliculas", series: "series", anime: "anime", infantil: "infantil" };

export async function home() {
  const j = await api("/vod/inicio");
  try {
    const keys = Object.keys(j || {});
    const f0 = Array.isArray(j && j.filas) ? j.filas[0] : null;
    kino.log("playlatam inicio claves=" + keys.join(",") + " filas=" + (Array.isArray(j && j.filas) ? j.filas.length : "no-es-lista"));
    if (f0) kino.log("playlatam fila0 claves=" + Object.keys(f0).join(",") + " items=" + (Array.isArray(f0.items) ? f0.items.length : "no-es-lista"));
    const it0 = f0 && Array.isArray(f0.items) ? f0.items[0] : null;
    if (it0) kino.log("playlatam item0=" + JSON.stringify(it0).slice(0, 400));
    if (!f0) kino.log("playlatam inicio crudo=" + JSON.stringify(j).slice(0, 500));
  } catch (e) {}
  const filas = (j.filas || []).filter((f) => Array.isArray(f.items) && f.items.length);
  const rows = [];
  for (const f of filas) {
    const items = f.items.filter((x) => x.tipo === "pelicula" || x.tipo === "serie").slice(0, 20).map(item);
    if (!items.length) continue;
    const genre = SECTION[f.seccion] || (items[0].kind === "series" ? "series" : "peliculas");
    rows.push({ id: "row-" + rows.length, title: f.titulo || f.seccion || "Destacados", genre, items });
    if (rows.length >= 20) break;
  }
  return rows;
}

export async function search(query) {
  const q = String(query.q || "").trim();
  if (!q) return [];
  const j = await api("/vod/buscar?q=" + enc(q));
  try {
    kino.log("playlatam buscar claves=" + Object.keys(j || {}).join(",") + " items=" + (Array.isArray(j && j.items) ? j.items.length : "no-es-lista"));
    if (j && Array.isArray(j.items) && j.items[0]) kino.log("playlatam buscar item0=" + JSON.stringify(j.items[0]).slice(0, 400));
    else kino.log("playlatam buscar crudo=" + JSON.stringify(j).slice(0, 500));
  } catch (e) {}
  return (j.items || []).filter((x) => x.tipo === "pelicula" || x.tipo === "serie").slice(0, 100).map(item);
}

export async function episodes(ref) {
  const parts = String(ref).split("|");
  const id = parts[1];
  if (!id) throw kino.error("not_found", "ref sin id");
  const x = await api("/vod/titulo?id=" + enc(id));
  if (x.tipo !== "serie") throw kino.error("not_found", "no es una serie");
  const temporadas = Array.isArray(x.temporadas) ? x.temporadas : [];
  const wanted = parts[2] ? Number(parts[2]) : null;
  const out = [];
  for (const t of temporadas) {
    if (wanted && Number(t.n) !== wanted) continue;
    for (const c of t.capitulos || []) {
      out.push({
        season: Number(t.n),
        number: Number(c.n),
        ref: "e|" + c.id,
        title: c.nombre || "Capítulo " + c.n,
        still: fondo(c.id),
        runtimeMinutes: c.duracion_min || undefined,
      });
    }
  }
  return {
    series: {
      title: x.nombre,
      overview: x.sinopsis,
      poster: x.cartel || cartel(id),
      backdrop: x.fondo || fondo(id),
      genres: genresOf(x.generos),
      year: x.anio || undefined,
    },
    episodes: out,
    seasons: temporadas.map((t) => ({
      id: "s" + t.n,
      ref: "s|" + id + "|" + t.n,
      title: "Temporada " + t.n,
      number: Number(t.n),
      current: wanted ? Number(t.n) === wanted : temporadas.length === 1,
    })),
  };
}

function subs(list, langs) {
  const out = [];
  for (let i = 0; i < (list || []).length; i++) {
    const u = String(list[i] || "");
    if (!u) continue;
    const url = u.startsWith("http") ? u : BASE + (u.startsWith("/") ? u : "/" + u);
    out.push({ lang: (langs || [])[i] || "es", url, format: /\.vtt(\?|$)/.test(url) ? "vtt" : "srt" });
  }
  return out;
}

export async function resolve(ref) {
  const id = String(ref).split("|")[1];
  if (!id) throw kino.error("not_found", "ref sin id");
  const headers = { "User-Agent": UA };

  let play = null;
  try {
    play = await api("/vod/play?id=" + enc(id));
  } catch (e) {
    if (e.code === "auth_required") throw e;
  }

  const alternatives = [];
  if (play) {
    for (const a of play.alternativas || []) {
      if (a && a.url && !a.url.includes("127.0.0.1")) {
        alternatives.push({ label: "Servidor " + (alternatives.length + 2), url: a.url, mime: "video/mp2t", headers });
      }
    }
  }
  const subtitles = play ? subs(play.subtitulos_url, play.subtitulos) : [];

  let hls = null;
  try {
    const h = await api("/vod/perelman?id=" + enc(id));
    if (h && h.lista) hls = h.lista;
  } catch (e) {
    if (e.code === "auth_required") throw e;
  }

  if (hls) {
    const stream = { url: hls, mime: HLS, headers, label: "HLS" };
    if (subtitles.length) stream.subtitles = subtitles;
    if (alternatives.length) stream.alternatives = alternatives.slice(0, 8);
    return stream;
  }

  if (play && play.url && !play.url.includes("127.0.0.1")) {
    const stream = { url: play.url, mime: "video/mp2t", headers, label: "Directo" };
    if (subtitles.length) stream.subtitles = subtitles;
    if (alternatives.length) stream.alternatives = alternatives.slice(0, 8);
    return stream;
  }

  throw kino.error("unavailable", "sin enlace reproducible", {
    userMessage: "Esta copia no tiene enlace ahora mismo; prueba otra vez en un rato.",
  });
}