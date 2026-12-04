const BASES = ["https://playlatam.site", "https://api.entrada-sur.workers.dev"];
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

// La llave va sellada en kino-plugin.json (secreto "llave").
function llave() {
  return kino.secret("llave");
}

function marca() {
  try {
    const u = kino.crypto.uuid().replace(/-/g, "");
    if (u && u.length >= 32) return u.slice(0, 32);
  } catch (e) {}
  let s = "";
  const abc = "0123456789abcdef";
  for (let i = 0; i < 32; i++) s += abc.charAt(Math.floor(Math.random() * 16));
  return s;
}

// El servidor espera un identificador corto (8 caracteres), como el que ya funcionaba antes.
function aparato() {
  let a = kino.storage.get("aparato");
  if (!a || String(a).length !== 8) kino.storage.set("aparato", (a = marca().slice(0, 8)));
  return a;
}

// Dos bases: playlatam.site primero y el Worker como respaldo. Se recuerda la que sirve.
async function pedir(path, headers) {
  const pref = Number(kino.storage.get("base"));
  const orden = [0, 1];
  if (pref === 0 || pref === 1) orden.sort((a, b) => (a === pref ? -1 : b === pref ? 1 : 0));
  let ultima = null;
  for (const i of orden) {
    try {
      const r = await kino.fetch(BASES[i] + path, { headers });
      ultima = r;
      const sirve = r && r.status !== 0 && r.status < 500 && r.status !== 403 && r.status !== 429;
      try { kino.log("base " + i + " " + path.split("?")[0] + "=" + r.status); } catch (e) {}
      if (sirve) {
        if (pref !== i) kino.storage.set("base", i);
        return r;
      }
    } catch (e) {
      try { kino.log("base " + i + " " + path.split("?")[0] + " fallo " + ((e && e.message) || e)); } catch (e2) {}
    }
  }
  if (ultima) return ultima;
  throw kino.error("unavailable", "ninguna base respondió");
}

async function cred() {
  await null;
  const saved = kino.storage.get("cred");
  if (saved) {
    try {
      const c = JSON.parse(saved);
      const inventada = c && !c.ap && /^[0-9a-f]{32}$/.test(String(c.cred));
      if (c && c.cred && !inventada && c.caduca && c.caduca * 1000 > Date.now() + 60000) return c.cred;
    } catch (e) {}
  }
  try {
    const r = await pedir("/registrar", {
      headers: { "X-Llave": llave(), "X-Aparato": aparato(), "X-App-Version": "7.34", "Accept": "*/*", "User-Agent": UA },
    });
    try { kino.log("registrar estado=" + r.status); } catch (e) {}
    if (r.ok) {
      const j = await r.json();
      if (j && j.credencial) {
        const dias = Math.max(1, Number(j.dura_dias) || 180);
        const caduca = Math.floor(Date.now() / 1000) + dias * 86400 - 3600;
        kino.storage.set("cred", JSON.stringify({ cred: j.credencial, caduca, ap: aparato() }));
        return j.credencial;
      }
    }
  } catch (e) {
    try { kino.log("registrar fallo " + ((e && e.message) || e)); } catch (e2) {}
  }
  throw kino.error("auth_required", "no se pudo registrar el aparato", {
    userMessage: "PlayLatam no dejó registrar el aparato. Revisa tu conexión (sin VPN) e inténtalo otra vez.",
  });
}

async function api(path, retry = true) {
  const c = await cred();
  let r = null;
  let ultimo = null;
  for (let i = 0; i < 2; i++) {
    try {
      r = await pedir(path, {
        headers: { "X-Llave": llave(), "X-Cred": c, "X-Aparato": aparato(), "X-App-Version": "7.34", "Accept": "*/*", "User-Agent": UA },
      });
    } catch (e) {
      ultimo = e;
      await kino.sleep(600 + i * 900);
      continue;
    }
    if (r.status === 401 && retry) {
      kino.storage.remove("cred");
      return api(path, false);
    }
    if (r.status === 403 || r.status >= 500) {
      await kino.sleep(600 + i * 900);
      continue;
    }
    break;
  }
  if (!r) throw ultimo || kino.error("unavailable", "sin respuesta");
  if (r.status === 401) throw kino.error("auth_required", "la credencial fue rechazada");
  if (r.status === 404) throw kino.error("not_found", "la fuente respondió 404", { userMessage: "PlayLatam no tiene esa ruta (404): " + path.split("?")[0] });
  if (r.status === 403) throw kino.error("unavailable", "la fuente rechazó la petición (403)");
  if (r.status === 429) throw kino.error("rate_limited");
  if (!r.ok) throw kino.error("unavailable", "la fuente respondió " + r.status, { userMessage: "PlayLatam respondió con error " + r.status + " en " + path.split("?")[0] + "." });
  return r.json();
}

const cartel = (id) => BASES[0] + "/vod/cartel/" + enc(id) + ".jpg";
const fondo = (id) => BASES[0] + "/vod/fondo/" + enc(id) + ".jpg";

function item(x) {
  const serie = x.tipo === "serie";
  const ref = (serie ? "s|" : "p|") + x.id;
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

const CLAVE_HOME = "home_cache";

function leerCache() {
  try {
    const s = kino.storage.get(CLAVE_HOME);
    if (!s) return null;
    const o = JSON.parse(s);
    if (o && Array.isArray(o.rows) && o.ts && o.rows.length) return o;
  } catch (e) {}
  return null;
}

function guardarCache(rows) {
  try { kino.storage.set(CLAVE_HOME, JSON.stringify({ ts: Date.now(), rows })); } catch (e) {}
}

// Una sola petición por menú: el origen se ahoga con varias a la vez.
export async function home() {
  const c = leerCache();
  if (c && Date.now() - c.ts < 20 * 60 * 1000) {
    try { kino.log("menu de cache filas=" + c.rows.length); } catch (e) {}
    return c.rows;
  }
  try {
    let rows = [];
    try {
      const j0 = await api("/vod/inicio");
      for (const f of (j0.filas || [])) {
        const its = (Array.isArray(f.items) ? f.items : [])
          .filter((x) => x && x.id && (x.tipo === "pelicula" || x.tipo === "serie"))
          .slice(0, 20)
          .map(item);
        if (its.length) rows.push({ id: "row-" + rows.length, title: f.titulo || f.seccion || "Destacados", genre: its[0].kind === "series" ? "series" : "peliculas", items: its });
        if (rows.length >= 20) break;
      }
    } catch (e) {
      try { kino.log("inicio falló: " + String((e && (e.code || e.message)) || e).slice(0, 60)); } catch (e2) {}
    }
    if (!rows.length) {
      const j = await api("/vod/buscar?q=la");
      const items = (j.items || [])
        .filter((x) => x && x.id && (x.tipo === "pelicula" || x.tipo === "serie"))
        .slice(0, 40)
        .map(item);
      if (!items.length) throw kino.error("unavailable", "sin filas");
      rows = [{ id: "r0", title: "Populares", genre: "peliculas", items }];
    }
    guardarCache(rows);
    try { kino.log("menu filas=" + rows.length); } catch (e) {}
    return rows;
  } catch (e) {
    if (c) {
      try { kino.log("menu de cache vieja"); } catch (e2) {}
      return c.rows;
    }
    throw kino.error("unavailable", "sin catalogo", {
      userMessage: "PlayLatam no responde ahora mismo; vuelve a intentarlo en un momento.",
    });
  }
}

export async function search(query) {
  await null;
  const q = String(query.q || "").trim();
  if (!q) return [];
  const j = await api("/vod/buscar?q=" + enc(q));
  try {
    const tipos = {};
    (j.items || []).forEach((x) => { tipos[x.tipo] = (tipos[x.tipo] || 0) + 1; });
    kino.log("buscar items=" + (j.items || []).length + " total=" + String(JSON.stringify(j.total)) + " tipos=" + JSON.stringify(tipos));
  } catch (e) {}
  return (j.items || []).filter((x) => x.tipo === "pelicula" || x.tipo === "serie").slice(0, 100).map(item);
}

export async function episodes(ref) {
  await null;
  const parts = String(ref).split("|");
  const id = parts[1];
  if (!id) throw kino.error("not_found", "ref sin id");
  const x = await api("/vod/titulo?id=" + enc(id));
  if (x.tipo !== "serie") throw kino.error("not_found", "no es una serie");
  const temporadas = (Array.isArray(x.temporadas) ? x.temporadas : [])
    .filter((t) => t && Number.isFinite(Number(t.n)))
    .sort((a, b) => Number(a.n) - Number(b.n));
  const nums = temporadas.map((t) => Number(t.n));
  let wanted = parts[2] ? Number(parts[2]) : nums[0];
  if (!nums.includes(wanted)) wanted = nums[0];

  const capsDe = (o, n) => {
    const ts = Array.isArray(o && o.temporadas) ? o.temporadas : [];
    const t = ts.find((q) => q && Number(q.n) === n);
    if (t && Array.isArray(t.capitulos) && t.capitulos.length) return t.capitulos;
    const marca2 = o && (o.temporada != null ? o.temporada : o.t != null ? o.t : o.season != null ? o.season : null);
    if (o && Array.isArray(o.capitulos) && o.capitulos.length && Number(marca2) === n) return o.capitulos;
    return [];
  };

  let caps = capsDe(x, wanted);
  if (!caps.length) {
    const tSel = temporadas.find((t) => Number(t.n) === wanted);
    if (tSel && tSel.id && String(tSel.id) !== String(id)) {
      const y = await api("/vod/titulo?id=" + enc(tSel.id));
      let c = capsDe(y, wanted);
      if (!c.length && y && Array.isArray(y.capitulos) && y.capitulos.length && y.temporada == null) c = y.capitulos;
      if (c.length) caps = c;
    }
  }

  try { kino.log("episodios: temporadas=" + nums.join(",") + " mostrando=" + wanted + " capitulos=" + caps.length); } catch (e) {}

  const out = caps.map((c) => ({
    season: wanted,
    number: Number(c.n),
    ref: "e|" + c.id,
    title: c.nombre || "Capítulo " + c.n,
    still: fondo(c.id),
    runtimeMinutes: c.duracion_min || undefined,
  }));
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
      current: Number(t.n) === wanted,
    })),
  };
}

function subs(list, langs) {
  const out = [];
  for (let i = 0; i < (list || []).length; i++) {
    const u = String(list[i] || "");
    if (!u) continue;
    const url = u.startsWith("http") ? u : BASES[0] + (u.startsWith("/") ? u : "/" + u);
    out.push({ lang: (langs || [])[i] || "es", url, format: /\.vtt(\?|$)/.test(url) ? "vtt" : "srt" });
  }
  return out;
}

const esLocal = (u) => /^https?:\/\/(127\.|localhost|0\.0\.0\.0|10\.|192\.168\.)/i.test(u);

function urlsDe(o, key, depth, out) {
  if (depth > 4 || o == null) return out;
  if (typeof o === "string") {
    if (/^https?:\/\//i.test(o) && !esLocal(o)) out.push({ key, url: o });
  } else if (Array.isArray(o)) {
    o.forEach((v, i) => urlsDe(v, key + "[" + i + "]", depth + 1, out));
  } else if (typeof o === "object") {
    Object.keys(o).forEach((k) => urlsDe(o[k], key ? key + "." + k : k, depth + 1, out));
  }
  return out;
}

const mimeDe = (u) => (/\.m3u8(\?|$)/i.test(u) ? HLS : /\.mp4(\?|$)/i.test(u) ? "video/mp4" : "video/mp2t");

export async function resolve(ref) {
  await null;
  const t0 = Date.now();
  const id = String(ref).split("|")[1];
  if (!id) throw kino.error("not_found", "ref sin id");
  const headers = { "User-Agent": UA };
  await cred();

  // Primero play (enlace directo). Perelman solo si play no trajo nada: una petición menos.
  let play = null;
  let per = null;
  let lento = false;
  let limitado = false;
  try {
    play = await api("/vod/play?id=" + enc(id));
  } catch (e) {
    if (e && e.code === "auth_required") throw e;
    if (e && e.code === "rate_limited") limitado = true;
    if (e && e.code === "timeout") lento = true;
  }

  const alternativas = [];
  if (play) {
    for (const a of play.alternativas || []) {
      if (a && a.url && !esLocal(a.url)) {
        alternativas.push({ label: "Servidor " + (alternativas.length + 2), url: a.url, mime: "video/mp2t", headers });
      }
    }
  }
  const subtitles = play ? subs(play.subtitulos_url, play.subtitulos) : [];

  const directoPlay =
    !!play &&
    ((typeof play.url === "string" && /^https?:\/\//i.test(play.url) && !esLocal(play.url)) || alternativas.length > 0);

  if (!directoPlay) {
    try {
      per = await api("/vod/perelman?id=" + enc(id));
    } catch (e) {
      if (e && e.code === "auth_required") throw e;
      if (e && e.code === "rate_limited") limitado = true;
      if (e && e.code === "timeout") lento = true;
    }
    const sinLista = (o) => !o || urlsDe(o, "", 0, []).length === 0;
    const pendiente = (o) => !!o && typeof o.estado === "string" && /prepar|proces|espera|pend|cola|gener|carg|intent|subi/i.test(o.estado);
    for (let i = 0; i < 5 && sinLista(per) && pendiente(per) && Date.now() - t0 < 13000; i++) {
      await kino.sleep(3000);
      try {
        per = await api("/vod/perelman?id=" + enc(id));
        kino.log("perelman reintento " + (i + 1) + " estado=" + String(per && per.estado).slice(0, 60));
      } catch (e) {
        if (e && e.code === "auth_required") throw e;
        break;
      }
    }
  }

  let hls = null;
  if (per && typeof per.lista === "string" && /^https?:\/\//i.test(per.lista) && !esLocal(per.lista)) hls = per.lista;
  if (!hls && per) {
    const c = urlsDe(per, "", 0, []);
    const m = c.find((x) => /\.m3u8(\?|$)/i.test(x.url)) || c[0];
    if (m) hls = m.url;
  }

  let directo = null;
  if (play && typeof play.url === "string" && /^https?:\/\//i.test(play.url) && !esLocal(play.url)) directo = play.url;
  if (!directo && play) {
    const c = urlsDe(play, "", 0, []).filter((x) => !/subtitulo/i.test(x.key) && !/alternativ/i.test(x.key));
    const m = c.find((x) => /\.m3u8(\?|$)/i.test(x.url)) || c[0];
    if (m) directo = m.url;
  }

  const copias = [];
  const agrega = (label, url) => {
    if (url && !esLocal(url) && !copias.some((x) => x.url === url)) {
      copias.push({ label, url, mime: mimeDe(url), headers });
    }
  };
  agrega("HLS", hls);
  agrega("Directo", directo);
  alternativas.forEach((a) => agrega(a.label, a.url));
  if (copias.length) {
    const principal = copias[0];
    const stream = { url: principal.url, mime: principal.mime, headers, label: principal.label };
    if (subtitles.length) stream.subtitles = subtitles;
    if (copias.length > 1) stream.alternatives = copias.slice(1, 9);
    try { kino.log("copias=" + copias.length + " principal=" + principal.label); } catch (e) {}
    return stream;
  }

  throw kino.error("unavailable", lento ? "el sitio tardó demasiado" : limitado ? "demasiadas peticiones" : "sin enlace reproducible", {
    userMessage: lento
      ? "PlayLatam está tardando mucho en responder; vuelve a intentarlo en un momento."
      : limitado
        ? "PlayLatam está limitando las peticiones; espera unos segundos e inténtalo otra vez."
        : "Esta copia no tiene enlace ahora mismo; prueba otra vez en un rato.",
  });
}
