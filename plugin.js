
n1=$(grep -n '^function rnd' plugin.js | cut -d: -f1)
n2=$(grep -n '^async function crudo' plugin.js | cut -d: -f1)
head -n $((n1-1)) plugin.js > p.tmp
cat >> p.tmp <<'JS'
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