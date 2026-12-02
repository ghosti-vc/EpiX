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
  if (r.status === 401 && retry) {
    kino.storage.remove("cred");
    return api(path, false);
  }
  if (r.status === 401) throw kino.error("auth_required", "la credencial fue rechazada");
  try { kino.log("playlatam " + path.split("?")[0] + " estado=" + r.status); } catch (e) {}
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
  await null; // nunca lances antes del primer await
  const q = String(query.q || "").trim();
  if (!q) return [];
  const j = await api("/vod/buscar?q=" + enc(q));
  return (j.items || []).filter((x) => x.tipo === "pelicula" || x.tipo === "serie").slice(0, 100).map(item);
}

export async function episodes(ref) {
  await null; // nunca lances antes del primer await
  const parts = String(ref).split("|");
  const id = parts[1];
  if (!id) throw kino.error("not_found", "ref sin id");
  const x = await api("/vod/titulo?id=" + enc(id));
  if (x.tipo !== "serie") throw kino.error("not_found", "no es una serie");
  const temporadas = Array.isArray(x.temporadas) ? x.temporadas : [];
  const wanted = parts[2] ? Number(parts[2]) :