export async function episodes(ref) {
  await null; // nunca lances antes del primer await
  const parts = String(ref).split("|");
  const id = parts[1];
  if (!id) throw kino.error("not_found", "ref sin id");
  const x = await api("/vod/titulo?id=" + enc(id));
  if (x.tipo !== "serie") throw kino.error("not_found", "no es una serie");
  const temporadas = Array.isArray(x.temporadas) ? x.temporadas : [];
  const wanted = parts[2] ? Number(parts[2]) : null;

  const tieneCaps = (t) => !!t && Array.isArray(t.capitulos) && t.capitulos.length > 0;
  let target = null;
  if (wanted) {
    target = temporadas.find((t) => Number(t.n) === wanted) || null;
  } else {
    target = temporadas.find(tieneCaps) || temporadas[0] || null;
  }
  const tn = target ? Number(target.n) : null;
  let lista = tieneCaps(target) ? target.capitulos : [];

  if (target && !lista.length && target.id) {
    try {
      const y = await api("/vod/titulo?id=" + enc(target.id));
      const yts = Array.isArray(y.temporadas) ? y.temporadas : [];
      const exacta = yts.find((t) => Number(t.n) === tn && tieneCaps(t));
      if (exacta) lista = exacta.capitulos;
      else if (Array.isArray(y.capitulos)) lista = y.capitulos;
      kino.log("playlatam temporada " + tn + " por id: caps=" + lista.length + " claves=" + Object.keys(y).join(","));
    } catch (err) {
      if (err && err.code === "auth_required") throw err;
    }
  }
  if (!lista.length && !wanted && Array.isArray(x.capitulos)) lista = x.capitulos;

  const out = [];
  for (const c of lista) {
    out.push({
      season: tn,
      number: Number(c.n),
      ref: "e|" + c.id,
      title: c.nombre || "Capítulo " + c.n,
      still: fondo(c.id),
      runtimeMinutes: c.duracion_min || undefined,
    });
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
      current: Number(t.n) === tn,
    })),
  };
}