
const BASES = ["https://playlatam.site", "https://api.entrada-sur.workers.dev"];
const LLAVE_FIJA = "7hA4oMy1vmGSFJjbrAWx-xneFQEY_PAq";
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

function llave() {
  try {
    const s = kino.secret("llave");
    if (s) return s;
  } catch (e) {}
  return LLAVE_FIJA;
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

function aparato() {
  let a = kino.storage.get("aparato");
  if (!a || String(a).length < 32) kino.storage.set("aparato", (a = marca()));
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
      if (c && c.cred && String(c.cred).length >= 16 && c.caduca && c.caduca * 1000 > Date.now() + 60000) return c.cred;
    } catch (e) {}
  }
  try {
    const r = await pedir("/registrar", {
      headers: { "X-Llave": llave(), "X-Aparato": aparato(), "X-App-Version": "7.34", "Accept": "*/*", "User-Agent": UA },
    });
    if (r.ok) {
      const j = await r.json();
      if (j && j.credencial) {
        const dias = Math.max(1, Number(j.dura_dias) || 180);
        const caduca = Math.floor(Date.now() / 1000) + dias * 86400 - 3600;
        kino.storage.set("cred", JSON.stringify({ cred: j.credencial, caduca }));
        return j.credencial;
      }
    }
  } catch (e) {
    try { kino.log("registrar fallo " + ((e && e.message) || e)); } catch (e2) {}
  }
  const m = marca();
  kino.storage.set("cred", JSON.stringify({ cred: m, caduca: Math.floor(Date.now() / 1000) + 170 * 86400 }));
  try { kino.log("uso marcador " + m.slice(0, 8)); } catch (e) {}
  return m;
}

async function api(path, retry = true) {
  const c = await cred();
  let r = null;
  let ultimo = null;
  for (let i = 0; i < 3; i++) {
    try {
      r = await pedir(path, {
        headers: { "X-Llave": llave(), "X-Cred": c, "X-Aparato": aparato(), "X-App-Version": "7.34", "Accept": "*/*", "User-Agent": UA },
      });
    } catch (e) {
      ultimo = e;
      await kino.sleep(700 + i * 700);
      continue;
    }
    if (r.status === 401 && retry) {
      kino.storage.remove("cred");
      return api(path, false);
    }
    if (r.status === 403 || r.status >= 500) {
      await kino.sleep(700 + i * 700);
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

const SECTION = { peliculas: "peliculas", series: "series", anime: "anime", infantil: "infantil" };

export async function home() {
  try {
    const j = await Promise.race([api("/vod/inicio"), kino.sleep(4000).then(() => null)]);
    if (j) {
      const filas = (j.filas || []).filter((f) => Array.isArray(f.items) && f.items.length);
      const rows = [];
      for (const f of filas) {
        const items = f.items.filter((x) => x.tipo === "pelicula" || x.tipo === "serie").slice(0, 100).map(item);
        if (!items.length) continue;
        const genre = SECTION[f.seccion] || (items[0].kind === "series" ? "series" : "peliculas");
        rows.push({ id: "row-" + rows.length, title: f.titulo || f.seccion || "Destacados", genre, items });
        if (rows.length >= 20) break;
      }
      if (rows.length) {
        try { kino.log("inicio real filas=" + rows.length); } catch (e) {}
        return rows;
      }
    }
  } catch (e) {
    try { kino.log("inicio caido " + ((e && e.code) || (e && e.message) || e)); } catch (e2) {}
  }

  const planes = [
    ["Populares", "la", null],
    ["Peliculas", "a", "pelicula"],
    ["Series", "serie", "serie"],
    ["Estrenos", "2026", null],
  ];
  const hechas = await Promise.all(
    planes.map(async ([titulo, q, tipo], i) => {
      await kino.sleep(i * 250);
      try {
        const j = await api("/vod/buscar?q=" + enc(q));
        const items = (j.items || [])
          .filter((x) => x && x.id && (x.tipo === "pelicula" || x.tipo === "serie"))
          .filter((x) => !tipo || x.tipo === tipo)
          .slice(0, 30)
          .map(item);
        return items.length
          ? { id: "r" + i, title: titulo, genre: tipo === "serie" ? "series" : "peliculas", items }
          : null;
      } catch (e) {
        try { kino.log("fila " + q + " fallo"); } catch (e2) {}
        return null;
      }
    })
  );
  const rows = hechas.filter(Boolean);
  if (!rows.length) {
    throw kino.error("unavailable", "sin catalogo", {
      userMessage: "PlayLatam no responde ahora mismo; vuelve a intentarlo en un momento.",
    });
  }
  try { kino.log("respaldo filas=" + rows.length); } catch (e) {}
  return rows;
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
  let via = "titulo";
  let fallo = null;
  if (!caps.length) {
    const tSel = temporadas.find((t) => Number(t.n) === wanted);
    if (tSel && tSel.id && String(tSel.id) !== String(id)) {
      try {
        const y = await api("/vod/titulo?id=" + enc(tSel.id));
        let c = capsDe(y, wanted);
        if (!c.length && y && Array.isArray(y.capitulos) && y.capitulos.length && y.temporada == null) c = y.capitulos;
        try { kino.log("temporada por id -> capitulos=" + c.length + " temporada=" + (y && y.temporada)); } catch (e) {}
        if (c.length) { caps = c; via = "id de temporada"; }
      } catch (e) {
        fallo = e;
        try { kino.log("temporada por id falló: " + (e && e.code)); } catch (e2) {}
      }
    }
  }
  if (!caps.length && fallo) {
    throw kino.error("unavailable", "no se pudo leer la temporada " + wanted, {
      userMessage: "PlayLatam tardó en responder con esta temporada; vuelve a intentarlo en un momento.",
    });
  }

  try { kino.log("episodios: temporadas=" + nums.join(",") + " mostrando=" + wanted + " capitulos=" + caps.length + " via=" + via); } catch (e) {}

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
  const [rPlay, rPer] = await Promise.allSettled([
    api("/vod/play?id=" + enc(id)),
    api("/vod/perelman?id=" + enc(id)),
  ]);
  for (const r of [rPlay, rPer]) {
    if (r.status === "rejected" && r.reason && r.reason.code === "auth_required") throw r.reason;
  }
  const play = rPlay.status === "fulfilled" ? rPlay.value : null;
  let per = rPer.status === "fulfilled" ? rPer.value : null;
  const lento = [rPlay, rPer].some((r) => r.status === "rejected" && r.reason && r.reason.code === "timeout");
  const limitado = [rPlay, rPer].some((r) => r.status === "rejected" && r.reason && r.reason.code === "rate_limited");

  const alternatives = [];
  if (play) {
    for (const a of play.alternativas || []) {
      if (a && a.url && !esLocal(a.url)) {
        alternatives.push({ label: "Servidor " + (alternatives.length + 2), url: a.url, mime: "video/mp2t", headers });
      }
    }
  }
  const subtitles = play ? subs(play.subtitulos_url, play.subtitulos) : [];

  const sinLista = (o) => !o || urlsDe(o, "", 0, []).length === 0;
  const pendiente = (o) => !!o && typeof o.estado === "string" && /prepar|proces|espera|pend|cola|gener|carg|intent|subi/i.test(o.estado);
  for (let i = 0; i < 6 && sinLista(per) && pendiente(per) && Date.now() - t0 < 13000; i++) {
    await kino.sleep(3000);
    try {
      per = await api("/vod/perelman?id=" + enc(id));
      kino.log("perelman reintento " + (i + 1) + " estado=" + String(per && per.estado).slice(0, 60));
    } catch (e) {
      if (e && e.code === "auth_required") throw e;
      break;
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
  alternatives.forEach((a) => agrega(a.label, a.url));
  if (copias.length) {
    const principal = copias[0];
    const stream = { url: principal.url, mime: principal.mime, headers, label: principal.label };
    if (subtitles.length) stream.subtitles = subtitles;
    if (copias.length > 1) stream.alternatives = copias.slice(1, 9);
    try { kino.log("copias=" + copias.length + " principal=" + principal.label); } catch (e) {}
    return stream;
  }

  const preparando = pendiente(per) || (per && typeof per.estado === "string" && /sin_respuesta/i.test(per.estado));
  throw kino.error("unavailable", lento ? "el sitio tardó demasiado" : limitado ? "demasiadas peticiones" : preparando ? "capítulo en preparación" : "sin enlace reproducible", {
    userMessage: lento
      ? "PlayLatam está tardando mucho en responder; vuelve a intentarlo en un momento."
      : limitado
        ? "PlayLatam está limitando las peticiones; espera unos segundos e inténtalo otra vez."
        : preparando
          ? "PlayLatam todavía está subiendo este capítulo; vuelve a intentarlo en un minuto."
          : "Esta copia no tiene enlace ahora mismo; prueba otra vez en un rato.",
  });
}
