/* Sincronización con la nube (Supabase). Opcional: si está apagada, el ERP funciona exactamente igual que antes.
   - Cada cambio local se pone en una cola y se sube en cuanto hay señal; los cambios de otros equipos se bajan cada 30 s.
   - Sin señal todo sigue guardándose en el equipo; al volver la señal se sincroniza solo.
   - Las fotos NO se suben (se quedan en el equipo donde se capturaron): se suben solo los datos.
   - El store 'config' (usuarios, PIN y ajustes) nunca se sube. */
(function () {
  const URL0 = 'https://wadxvywmuwmniuaqqdku.supabase.co', KEY0 = 'sb_publishable_giyrrq2BmwYuPg4GW4lhWg_wvGZSrJ6';
  const SYNC = STORES.filter(s => s !== 'config');
  const LS = {
    g: k => { try { return localStorage.getItem('nube_' + k); } catch (e) { return null; } },
    s: (k, v) => { try { localStorage.setItem('nube_' + k, v); } catch (e) { } },
    d: k => { try { localStorage.removeItem('nube_' + k); } catch (e) { } }
  };
  const cfg = () => ({ url: (LS.g('url') || URL0).replace(/\/$/, ''), key: LS.g('key') || KEY0, mail: LS.g('mail') || '', pass: LS.g('pass') || '', on: LS.g('on') === '1' });
  const ST = { msg: 'Nube apagada', cls: '', ult: 0, pend: 0, ocupado: false, nuevos: 0 };
  let token = null, tokenExp = 0, timer = null;

  // ---------- cola de cambios pendientes ----------
  const cola = () => { try { return JSON.parse(LS.g('cola') || '{}'); } catch (e) { return {}; } };
  const guardaCola = c => { LS.s('cola', JSON.stringify(c)); ST.pend = Object.keys(c).length; pintaEstado(); };
  const enc = (store, id, op) => { if (!SYNC.includes(store) || !id || !cfg().on) return; const c = cola(); c[store + '|' + id] = op; guardaCola(c); disparar(); };

  const _put = dbPut, _putMany = dbPutMany, _del = dbDel, _clear = dbClear;
  window.dbPut = async function (store, obj) { const r = await _put(store, obj); enc(store, obj && obj.id, 'p'); return r; };
  window.dbPutMany = async function (store, objs) { const r = await _putMany(store, objs); (objs || []).forEach(o => enc(store, o && o.id, 'p')); return r; };
  window.dbDel = async function (store, id) { const r = await _del(store, id); enc(store, id, 'd'); return r; };
  window.dbClear = async function (store) { const ids = (DATA[store] || []).map(x => x.id); const r = await _clear(store); ids.forEach(id => enc(store, id, 'd')); return r; };

  // ---------- utilidades ----------
  const ligero = o => JSON.parse(JSON.stringify(o, (k, v) => typeof v === 'string' && v.startsWith('data:') && v.length > 200 ? 'data:omitido' : v));
  // al bajar un registro, conserva las fotos que ya están en este equipo
  const conFotos = (r, l) => {
    if (r === 'data:omitido' || (typeof r === 'string' && r.startsWith('nube:'))) return (typeof l === 'string' && l.startsWith('data:')) ? l : r;
    if (Array.isArray(r)) return r.map((x, i) => conFotos(x, Array.isArray(l) ? l[i] : undefined));
    if (r && typeof r === 'object') { const o = {}; for (const k of Object.keys(r)) o[k] = conFotos(r[k], l && typeof l === 'object' ? l[k] : undefined); return o; }
    return r;
  };
  // fetch con límite de tiempo: si una conexión se cuelga, se corta y se reintenta (antes dejaba la sincronización pausada)
  const ft = (u, o) => { const ac = new AbortController(), t = setTimeout(() => ac.abort(), 60000); return fetch(u, { ...(o || {}), signal: ac.signal }).finally(() => clearTimeout(t)); };
  const hdr = (c, extra) => Object.assign({ apikey: c.key, Authorization: 'Bearer ' + (token || c.key), 'Content-Type': 'application/json' }, extra || {});

  async function entrar(c) {
    if (token && Date.now() < tokenExp - 60000) return;
    if (!c.mail || !c.pass) throw new Error('Falta el correo y la contraseña de la cuenta de la nube');
    const r = await ft(c.url + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: c.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: c.mail, password: c.pass }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw new Error(r.status === 400 ? 'Correo o contraseña de la nube incorrectos' : (j.msg || j.error_description || 'No se pudo iniciar sesión en la nube'));
    token = j.access_token; tokenExp = Date.now() + (j.expires_in || 3600) * 1000;
  }

  // ---------- fotos (almacén privado «evidencias») ----------
  // Al subir, cada foto se reduce de tamaño y se guarda como archivo; en el registro queda solo la referencia «nube:ruta».
  // Al bajar, la foto se descarga en segundo plano y se guarda en el equipo; el original sigue en el equipo donde se tomó.
  const esFoto = v => typeof v === 'string' && v.startsWith('data:image') && v.length > 200;
  const hayFoto = o => { let f = false; JSON.stringify(o, (k, v) => { if (!f && esFoto(v)) f = true; return v; }); return f; };
  const fotosOn = () => LS.g('fotos') !== '0';
  const okFotos = () => { try { return JSON.parse(LS.g('fotos_ok') || '{}'); } catch (e) { return {}; } };
  const alias = () => { try { return JSON.parse(LS.g('fotos_alias') || '{}'); } catch (e) { return {}; } };
  const redF = () => { try { return JSON.parse(LS.g('fotos_red') || '{}'); } catch (e) { return {}; } };
  let bloqueoFotos = 0;
  async function sha(t) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
  function comprimir(u) {
    return new Promise(res => {
      const im = new Image();
      im.onload = () => { const k = Math.min(1, 1280 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.width * k)); c.height = Math.max(1, Math.round(im.height * k)); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); c.toBlob(b => res(b), 'image/jpeg', 0.65); };
      im.onerror = () => res(null); im.src = u;
    });
  }
  async function subirBlob(c, ruta, blob, up) {
    const r = await ft(c.url + '/storage/v1/object/evidencias/' + ruta, { method: 'POST', headers: { apikey: c.key, Authorization: 'Bearer ' + token, 'Content-Type': blob.type || 'image/jpeg', ...(up ? { 'x-upsert': 'true' } : {}) }, body: blob });
    if (r.ok) return; const t = await r.text().catch(() => '');
    if (r.status === 409 || (r.status === 400 && /duplicate|exists/i.test(t))) return;
    if (r.status === 413 || /exceed|quota|too large|storage limit/i.test(t)) throw Object.assign(new Error('Se llenó el espacio de fotos del plan gratuito de Supabase'), { bloquea: true });
    if (r.status === 404 || /bucket/i.test(t)) throw Object.assign(new Error('Falta crear el almacén de fotos en Supabase (Paso 3)'), { bloquea: true });
    if (r.status === 401 || r.status === 403) throw Object.assign(new Error('La cuenta de la nube no tiene permiso para subir fotos (revise el Paso 3)'), { bloquea: true });
    throw new Error('No se pudo subir una foto (' + r.status + ')');
  }
  // devuelve una copia del registro con las fotos cambiadas por referencias «nube:»
  async function conRefs(obj, c) {
    const ok = okFotos(), memo = new Map();
    async function w(v) {
      if (esFoto(v)) {
        if (memo.has(v)) return memo.get(v);
        const h = await sha(v), al = alias()[h], ruta = al || (h.slice(0, 2) + '/' + h + '.jpg');
        if (!al && !ok[h]) {
          if (Object.values(ok).reduce((x, y) => x + y, 0) > 950 * 1048576) throw Object.assign(new Error('El espacio de fotos está casi lleno (≈950 de 1,000 MB)'), { bloquea: true }); const b = (await comprimir(v)) || await (await ft(v)).blob(); await subirBlob(c, ruta, b); ok[h] = b.size; LS.s('fotos_ok', JSON.stringify(ok)); const rd = redF(); rd[h] = 1; LS.s('fotos_red', JSON.stringify(rd)); }
        const ref = 'nube:' + ruta; memo.set(v, ref); return ref;
      }
      if (Array.isArray(v)) { const o = []; for (const x of v) o.push(await w(x)); return o; }
      if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[k] = await w(v[k]); return o; }
      return v;
    }
    return w(obj);
  }
  async function descargarFoto(c, ruta) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 45000); // cubre también la descarga del cuerpo
    try {
      const r = await fetch(c.url + '/storage/v1/object/authenticated/evidencias/' + ruta, { headers: { apikey: c.key, Authorization: 'Bearer ' + token }, signal: ac.signal });
      if (!r.ok) { const tx = await r.text().catch(() => ''); throw Object.assign(new Error('foto ' + r.status + ' ' + tx.slice(0, 120)), { st: r.status }); }
      const b = await r.blob(); return await new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = rej; f.readAsDataURL(b); });
    } finally { clearTimeout(t); }
  }
  const refsDe = o => { const s = new Set(); JSON.stringify(o, (k, v) => { if (typeof v === 'string' && v.startsWith('nube:')) s.add(v); return v; }); return [...s]; };
  const cambiaRefs = (v, m) => { if (typeof v === 'string' && v.startsWith('nube:')) return m.has(v) ? m.get(v) : v; if (Array.isArray(v)) return v.map(x => cambiaRefs(x, m)); if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[k] = cambiaRefs(v[k], m); return o; } return v; };
  const colaHid = () => { try { return JSON.parse(LS.g('hid') || '[]'); } catch (e) { return []; } };
  async function hidratar(c) {
    const q = colaHid(); if (!q.length || !fotosOn()) return 0;
    const t0 = Date.now(), resto = []; let hechos = 0, idx = 0; ST.hidErr = '';
    async function uno(k) {
      const p = k.indexOf('|'), s = k.slice(0, p), id = k.slice(p + 1), loc = DATA[s] && DATA[s].find(x => x.id === id); if (!loc) return;
      const m = new Map(); let falta = false;
      await Promise.all(refsDe(loc).map(async ref => { try { const du = await descargarFoto(c, ref.slice(5)); m.set(ref, du); const h = await sha(du), a = alias(); a[h] = ref.slice(5); LS.s('fotos_alias', JSON.stringify(a)); } catch (e) { if (!(e && e.st === 404)) { falta = true; ST.hidErr = (e && e.name === 'AbortError') ? 'tiempo agotado al bajar una foto (internet lento)' : ((e && ((e.name && e.name !== 'Error' ? e.name + ': ' : '') + (e.message || ''))) || 'no se pudo guardar la foto en este equipo (poco espacio, o navegador en modo invitado/incógnito)'); } } }));
      if (m.size) {
        const cur = DATA[s].find(x => x.id === id) || loc, nuevo = cambiaRefs(cur, m);
        await new Promise((res, rej) => { const tx = _db.transaction(s, 'readwrite'); tx.objectStore(s).put(nuevo); tx.oncomplete = res; tx.onerror = () => rej(tx.error || new Error('no se pudo guardar la foto en este equipo (poco espacio, o navegador en modo invitado/incógnito)')); tx.onabort = () => rej(tx.error || new Error('no se pudo guardar la foto en este equipo (poco espacio, o navegador en modo invitado/incógnito)')); });
        const i = DATA[s].findIndex(x => x.id === id); if (i >= 0) DATA[s][i] = nuevo; hechos++;
      }
      if (falta) resto.push(k);
    }
    // varios registros a la vez (6): la descarga de fotos es mucho más rápida que de una en una
    async function obrero() { while (idx < q.length) { const k = q[idx++]; ST.msg = 'Sincronizando… (bajando fotos ' + idx + ' de ' + q.length + ')'; pintaEstado(); if (Date.now() - t0 > 25000) { resto.push(k); continue; } let to; try { await Promise.race([uno(k), new Promise((_, rj) => { to = setTimeout(() => rj(new Error('se atascó un registro (' + k.split('|')[0] + ')')), 90000); })]); } catch (e) { resto.push(k); ST.hidErr = (e && e.message) || 'error'; } finally { clearTimeout(to); } } }
    await Promise.all(Array.from({ length: 6 }, obrero));
    LS.s('hid', JSON.stringify(resto)); return hechos;
  }

  // ---------- subir ----------
  async function subir(c) {
    let col = cola(); const keys = Object.keys(col); if (!keys.length) return 0;
    let n = 0;
    for (let i = 0; i < keys.length; i += 100) {
      const lote = keys.slice(i, i + 100), rows = [];
      for (const k of lote) {
        const p = k.indexOf('|'), s = k.slice(0, p), id = k.slice(p + 1), obj = col[k] === 'p' ? DATA[s].find(x => x.id === id) : null;
        if (!obj) { rows.push({ store: s, id, data: null, borrado: true }); continue; }
        let d = obj;
        if (fotosOn() && hayFoto(obj)) {
          if (Date.now() < bloqueoFotos) { ST.fotosPend = (ST.fotosPend || 0) + 1; }
          else { try { ST.msg = 'Subiendo fotos…'; pintaEstado(); d = await conRefs(obj, c); ST.fotosErr = ''; } catch (e) { if (e && e.bloquea) { bloqueoFotos = Date.now() + 600000; ST.fotosErr = e.message; } else throw e; } }
        }
        rows.push({ store: s, id, data: ligero(d), borrado: false });
      }
      const r = await ft(c.url + '/rest/v1/registros?on_conflict=store,id', { method: 'POST', headers: hdr(c, { Prefer: 'resolution=merge-duplicates,return=minimal' }), body: JSON.stringify(rows) });
      if (!r.ok) { const t = await r.text().catch(() => ''); throw new Error(r.status === 404 ? 'Falta crear la tabla en Supabase (Paso 1)' : (r.status === 401 || r.status === 403 ? 'La cuenta de la nube no tiene permiso (revise el Paso 1)' : 'Error al subir (' + r.status + ') ' + t.slice(0, 120))); }
      const actual = cola(); lote.forEach(k => { if (actual[k] === col[k]) delete actual[k]; }); guardaCola(actual); n += lote.length;
    }
    return n;
  }

  // ---------- bajar ----------
  async function bajar(c) {
    // Una vez (o al pedirlo) se revisa toda la nube; después se vuelven a leer los últimos 10 minutos, por si un
    // equipo terminó de subir con una hora anterior a la última que ya se había leído.
    const completa = LS.g('rep') !== '1', enNube = new Set();
    let cur = null; try { if (!completa) cur = JSON.parse(LS.g('desde') || 'null'); } catch (e) { }
    if (cur && !isNaN(Date.parse(cur.t))) cur = { t: new Date(Date.parse(cur.t) - 600000).toISOString(), s: '', i: '' };
    let total = 0;
    for (; ;) {
      let q = c.url + '/rest/v1/registros?select=store,id,data,borrado,actualizado&order=actualizado.asc,store.asc,id.asc&limit=500';
      if (cur) { const t = cur.t, S = cur.s, I = cur.i; q += '&or=' + encodeURIComponent('(actualizado.gt."' + t + '",and(actualizado.eq."' + t + '",store.gt."' + S + '"),and(actualizado.eq."' + t + '",store.eq."' + S + '",id.gt."' + I + '"))'); }
      const r = await ft(q, { headers: hdr(c) });
      if (!r.ok) throw new Error(r.status === 404 ? 'Falta crear la tabla en Supabase (Paso 1)' : 'Error al bajar (' + r.status + ')');
      const rows = await r.json(); if (!rows.length) break; ST.msg = 'Sincronizando… (bajando datos: ' + (total + rows.length) + ')'; pintaEstado();
      const pend = cola(), porStore = {};
      rows.forEach(x => { enNube.add(x.store + '|' + x.id); if (SYNC.includes(x.store) && !pend[x.store + '|' + x.id]) (porStore[x.store] = porStore[x.store] || []).push(x); });
      for (const s of Object.keys(porStore)) total += await aplicar(s, porStore[s]);
      const u = rows[rows.length - 1]; cur = { t: u.actualizado, s: u.store, i: u.id }; LS.s('desde', JSON.stringify(cur));
      if (rows.length < 500) break;
    }
    if (completa) { // lo que este equipo tiene y nunca llegó a la nube (los borrados sí constan allá, no se reviven)
      const q = cola(); let faltan = 0;
      SYNC.forEach(s => (DATA[s] || []).forEach(o => { const k = s + '|' + (o && o.id); if (o && o.id && !enNube.has(k) && !q[k]) { q[k] = 'p'; faltan++; } }));
      if (faltan) { guardaCola(q); await subir(c); }
      LS.s('rep', '1');
    }
    return total;
  }
  // ---------- comparar este equipo con la nube (diagnóstico) ----------
  async function comparar() {
    const c = cfg(); if (!c.on) throw new Error('Primero encienda la nube y guarde');
    await entrar(c);
    const nube = {}, borr = {}; let off = 0;
    for (; ;) {
      const r = await ft(c.url + '/rest/v1/registros?select=store,id,borrado&order=store.asc,id.asc&limit=1000&offset=' + off, { headers: hdr(c) });
      if (!r.ok) throw new Error('No se pudo leer la nube (' + r.status + ')');
      const rows = await r.json(); rows.forEach(x => { if (x.borrado) { borr[x.store + '|' + x.id] = 1; } else (nube[x.store] = nube[x.store] || new Set()).add(x.id); });
      off += rows.length; if (rows.length < 1000) break;
    }
    const q = cola(), L = [];
    SYNC.forEach(s => {
      const loc = new Set((DATA[s] || []).map(x => x && x.id).filter(Boolean)), nb = nube[s] || new Set();
      let soloLoc = 0, soloNube = 0, pend = 0; loc.forEach(i => { if (!nb.has(i)) { if (q[s + '|' + i]) pend++; else soloLoc++; } }); nb.forEach(i => { if (!loc.has(i)) soloNube++; });
      let extra = '';
      if (s === 'operativo') { const m = {}; (DATA.operativo || []).forEach(x => { const k = x.campo + '|' + x.fecha; m[k] = (m[k] || 0) + 1; }); const d = Object.values(m).filter(n => n > 1).length; if (d) extra = ' · ⚠ ' + d + ' campo/semana con más de un registro (posible doble conteo)'; }
      if (loc.size || nb.size) L.push((soloLoc || soloNube || pend || extra ? '⚠ ' : '✓ ') + s + ': este equipo ' + loc.size + ' · nube ' + nb.size + (soloLoc ? ' · solo aquí ' + soloLoc + ' (no subidos)' : '') + (pend ? ' · por subir ' + pend : '') + (soloNube ? ' · solo en la nube ' + soloNube + ' (no bajados)' : '') + extra);
    });
    return L.join('\n');
  }
  // Corrige el control operativo de ESTE equipo tomando la nube como referencia: lo que solo existe aquí y repite un campo/semana
  // que la nube ya tiene (doble conteo) se quita; lo que solo existe aquí y no repite nada se sube.
  async function repararOperativo() {
    const c = cfg(); if (!c.on) throw new Error('Primero encienda la nube y guarde');
    await entrar(c);
    const nube = new Map(); let off = 0;
    for (; ;) {
      const r = await ft(c.url + '/rest/v1/registros?select=id,data&store=eq.operativo&borrado=eq.false&order=id.asc&limit=500&offset=' + off, { headers: hdr(c) });
      if (!r.ok) throw new Error('No se pudo leer la nube (' + r.status + ')');
      const rows = await r.json(); rows.forEach(x => nube.set(x.id, x.data || {})); off += rows.length; if (rows.length < 500) break;
    }
    const claves = new Set([...nube.values()].map(d => d.campo + '|' + d.fecha)), q = cola();
    const quitar = [], subir_ = []; let protegidos = 0;
    (DATA.operativo || []).forEach(o => {
      if (!o || !o.id || nube.has(o.id) || q['operativo|' + o.id]) return;
      if (claves.has(o.campo + '|' + o.fecha)) { if (o.editadoEn) protegidos++; else quitar.push(o.id); } else subir_.push(o.id);
    });
    for (const id of quitar) await _del('operativo', id);
    if (quitar.length) { const ks = new Set(quitar); DATA.operativo = DATA.operativo.filter(x => !ks.has(x.id)); }
    if (subir_.length) { const cc = cola(); subir_.forEach(id => { cc['operativo|' + id] = 'p'; }); guardaCola(cc); }
    if (quitar.length || subir_.length) { try { refrescar(quitar.length + subir_.length); } catch (e) { } }
    if (subir_.length) sincronizar(false);
    return 'Control operativo corregido: ' + quitar.length + ' registro(s) repetido(s) quitado(s) de este equipo (la nube ya tenía ese campo/semana), ' + subir_.length + ' registro(s) nuevo(s) subido(s) a la nube' + (protegidos ? ', ' + protegidos + ' editado(s) a mano que se dejaron para revisar' : '') + '.';
  }
  function aplicar(s, rows) {
    return new Promise((res, rej) => {
      const locales = new Map(DATA[s].map(x => [x.id, x])), poner = [], quitar = [];
      rows.forEach(x => {
        const loc = locales.get(x.id);
        if (x.borrado) { if (loc) quitar.push(x.id); return; }
        if (!x.data) return;
        const nuevo = conFotos(x.data, loc);
        if (loc && JSON.stringify(ligero(loc)) === JSON.stringify(ligero(nuevo))) return;
        nuevo.id = x.id; poner.push(nuevo); if (refsDe(nuevo).length) { const q = colaHid(), kk = s + '|' + x.id; if (!q.includes(kk)) { q.push(kk); LS.s('hid', JSON.stringify(q)); } }
      });
      if (!poner.length && !quitar.length) return res(0);
      const tx = _db.transaction(s, 'readwrite'), os = tx.objectStore(s);
      poner.forEach(o => os.put(o)); quitar.forEach(id => os.delete(id));
      tx.oncomplete = () => {
        const m = new Map(DATA[s].map(x => [x.id, x])); poner.forEach(o => m.set(o.id, o)); quitar.forEach(id => m.delete(id)); DATA[s] = [...m.values()];
        res(poner.length + quitar.length);
      };
      tx.onerror = () => rej(tx.error);
    });
  }

  // ---------- buzón: envíos de las apps de los guardias ----------
  const saltados = () => { try { return JSON.parse(LS.g('buzon_saltados') || '[]'); } catch (e) { return []; } };
  const logBuzon = () => { try { return JSON.parse(LS.g('buzon_log') || '[]'); } catch (e) { return []; } };
  const idq = i => /^\d+$/.test(String(i)) ? String(i) : '"' + String(i).replace(/"/g, '') + '"';
  async function recibirBuzon(c) {
    let total = 0; const omit = new Set(saltados()); ST.buzonErr = ''; ST.buzonRes = '';
    for (let vuelta = 0; vuelta < 30; vuelta++) {
      // los envíos ya saltados se excluyen en la consulta: antes, 3 envíos atorados al inicio de la fila bloqueaban todos los nuevos
      let q = c.url + '/rest/v1/buzon?select=id,app,payload&order=id.asc&limit=3';
      if (omit.size) q += '&id=not.in.(' + [...omit].map(idq).join(',') + ')';
      const r = await ft(q, { headers: hdr(c) });
      if (!r.ok) {
        if (r.status === 404 || r.status === 403 || r.status === 401) { ST.buzonErr = 'No se pudo leer el buzón de los guardias (' + r.status + '): revise en Supabase que la cuenta del ERP tenga permiso de leer y borrar en la tabla buzon'; return total; }
        throw new Error('Error al revisar el buzón (' + r.status + ')');
      }
      const filas = await r.json(); if (!filas.length) break;
      for (const f of filas) {
        let cuenta = null;
        try { cuenta = await importarArchivos([new File([JSON.stringify(f.payload)], f.app + '_nube_' + f.id + '.json', { type: 'application/json' })]); } catch (e) { cuenta = null; }
        const nuevos = cuenta ? (cuenta.rondines + cuenta.accesos + cuenta.incidencias + cuenta.operativo + cuenta.opAct + cuenta.accesosAct + (cuenta.otros || 0) + (cuenta.rhMov || 0) + (cuenta.rhPlantilla || 0) + (cuenta.desempeno || 0)) : 0;
        if (!cuenta || (cuenta.error && !(nuevos + (cuenta.duplicados || 0)))) { omit.add(f.id); LS.s('buzon_saltados', JSON.stringify([...omit])); const l = logBuzon(); l.unshift({ id: f.id, app: f.app, t: Date.now(), r: 'NO SE PUDO IMPORTAR (formato no reconocido)' }); LS.s('buzon_log', JSON.stringify(l.slice(0, 30))); continue; }
        const d = await ft(c.url + '/rest/v1/buzon?id=eq.' + idq(f.id), { method: 'DELETE', headers: hdr(c) });
        if (!d.ok) throw new Error('No se pudo retirar un envío del buzón (' + d.status + '): falta permiso de borrar en la tabla buzon');
        const res = resumenImport(cuenta); ST.buzonRes += (ST.buzonRes ? ' ' : '') + '[' + f.app + '] ' + res;
        const l = logBuzon(); l.unshift({ id: f.id, app: f.app, t: Date.now(), r: res }); LS.s('buzon_log', JSON.stringify(l.slice(0, 30)));
        total++;
      }
    }
    return total;
  }
  function textoBuzon() {
    const l = logBuzon().slice(0, 6), sk = saltados().length;
    return (ST.buzonErr ? '⚠ ' + ST.buzonErr + '\n' : '') + (sk ? '⚠ ' + sk + ' envío(s) de guardias atorados (no se pudieron importar).\n' : (ST.buzonErr ? '' : '✅ Envíos atorados: 0\n')) + (l.length ? 'Historial de envíos ya recibidos en este equipo:\n' + l.map(x => '• ' + new Date(x.t).toLocaleString() + ' [' + x.app + '] ' + x.r).join('\n') : 'Aún no ha llegado ningún envío de guardias a este equipo.');
  }

  // ---------- ciclo ----------
  function pintaEstado() {
    const el = document.getElementById('nubeEst'); const t = ST.msg + (ST.pend ? ' · ' + ST.pend + ' por subir' : '');
    if (el) { el.textContent = '☁ ' + t; el.style.color = ST.cls === 'mal' ? '#ffb4a8' : ''; }
    const bz = document.getElementById('nbBuzon'); if (bz) bz.textContent = textoBuzon();
    const re = document.getElementById('nbReint'); if (re) re.style.display = saltados().length ? '' : 'none';
    const c = document.getElementById('nubeEstCard'); if (c) c.textContent = t + (ST.ult ? ' · última sincronización ' + new Date(ST.ult).toLocaleTimeString() : '');
  }
  const listo = () => typeof _db !== 'undefined' && _db && (document.getElementById('quien') || {}).textContent;
  async function sincronizar(manual) {
    if (!listo()) return;
    const c = cfg(); if (!c.on) { ST.msg = 'Nube apagada'; ST.cls = ''; pintaEstado(); return; }
    if (ST.ocupado) { if (Date.now() - (ST.ini || 0) > 180000) ST.ocupado = false; else return; } if (!navigator.onLine) { ST.msg = 'Sin señal: se guarda en este equipo'; ST.cls = ''; pintaEstado(); return; }
    ST.ocupado = true; ST.ini = Date.now(); ST.msg = 'Sincronizando…'; pintaEstado();
    try {
      const fase = t => { ST.msg = 'Sincronizando… ' + t; pintaEstado(); };
      fase('(entrando)'); await entrar(c); fase('(revisando buzón)'); const g = await recibirBuzon(c); fase('(subiendo cambios)'); const s = await subir(c); fase('(bajando datos)'); const b = await bajar(c); fase('(bajando fotos)'); const fh = await hidratar(c);
      ST.ult = Date.now(); ST.msg = 'Nube al día'; ST.cls = 'ok'; if (ST.buzonErr) { ST.msg += ' · ' + ST.buzonErr; ST.cls = 'mal'; } if (ST.fotosErr) { ST.msg += ' · fotos pendientes: ' + ST.fotosErr; ST.cls = 'mal'; } else if (colaHid().length) { ST.msg += ' · descargando fotos (' + colaHid().length + ')'; if (ST.hidErr) { ST.msg += ' · ERROR: ' + ST.hidErr; ST.cls = 'mal'; } } { const sk = saltados().length; if (sk) { ST.msg += ' · ' + sk + ' envío(s) de guardias no se pudieron importar'; ST.cls = 'mal'; } }
      if (fh && !g && !b) refrescar(fh);
      if (g) { toast('Recibidos ' + g + ' envío(s) de guardias. ' + (ST.buzonRes || ''), 'ok'); refrescar(g); } else if (b) { ST.nuevos += b; refrescar(b); }
      if (manual) toast((ST.buzonErr ? 'Atención: ' + ST.buzonErr : 'Nube al día') + (g ? ' · envíos de guardias: ' + g : '') + (s ? ' · subidos ' + s : '') + (b ? ' · recibidos ' + b : ''), 'ok');
    } catch (e) { ST.msg = (e && e.message) || 'Error de sincronización'; ST.cls = 'mal'; token = null; if (manual) toast(ST.msg, 'mal'); }
    ST.ocupado = false; pintaEstado();
    if (colaHid().length && fotosOn() && cfg().on && !ST.cls.includes('mal')) setTimeout(() => sincronizar(false), 1500); // sigue bajando fotos sin esperar 30 s
  }
  function refrescar(n) {
    const ae = document.activeElement, escribiendo = ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName);
    if (escribiendo || document.querySelector('.modal')) { toast('Llegaron ' + n + ' cambios de la nube; se verán al cambiar de pantalla', 'ok'); return; }
    try { renderApp(); } catch (e) { }
  }
  let pronto = null;
  function disparar() { clearTimeout(pronto); pronto = setTimeout(() => sincronizar(false), 1500); }
  function arrancar() {
    clearInterval(timer);
    if (!cfg().on) { ST.msg = 'Nube apagada'; pintaEstado(); return; }
    ST.pend = Object.keys(cola()).length; sincronizar(false); timer = setInterval(() => sincronizar(false), 15000);
  }
  window.addEventListener('online', () => sincronizar(false));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) sincronizar(false); });

  async function subirTodo() {
    const c = cola(); let n = 0;
    SYNC.forEach(s => (DATA[s] || []).forEach(o => { if (o && o.id) { c[s + '|' + o.id] = 'p'; n++; } }));
    guardaCola(c); await sincronizar(true); return n;
  }

  // ---------- pantalla (Importar / respaldo) ----------
  window.nubeCardHTML = function () {
    const c = cfg();
    return card('Nube (sincronización entre equipos)', `<p>Con la nube encendida, lo que se captura o importa en un equipo aparece solo en los demás (se actualiza cada 30 segundos). Sin señal todo se guarda en el equipo y se sube después. Las fotos se quedan en el equipo donde se capturaron.</p>
      <label>Correo de la cuenta de la nube</label><input id="nbMail" type="email" value="${esc(c.mail)}" autocomplete="off">
      <label>Contraseña</label><input id="nbPass" type="password" value="${esc(c.pass)}" autocomplete="new-password">
      <p><label><input type="checkbox" id="nbOn" ${c.on ? 'checked' : ''}> Sincronizar con la nube</label></p>
      <p><label><input type="checkbox" id="nbFotos" ${fotosOn() ? 'checked' : ''}> Subir y descargar las fotos (evidencias) — recomendado</label></p>
      <div class="barra-acc"><button class="btn" id="nbGuardar">Guardar y probar</button> <button class="btn sec" id="nbAhora">Sincronizar ahora</button> <button class="btn sec" id="nbRevisar">Revisar todo de nuevo</button> <button class="btn sec" id="nbTodo">Subir todos los datos de este equipo</button> <button class="btn sec" id="nbFotosTodas">Subir las fotos de este equipo</button> <button class="btn sec" id="nbReducir">Reducir las fotos ya subidas</button></div>
      <p class="nota" id="nbFotosInfo"></p>
      <p class="nota" id="nubeEstCard"></p>
      <p class="nota" id="nbBuzon" style="white-space:pre-line"></p>
      <div class="barra-acc"><button class="btn sec" id="nbComparar">Comparar este equipo con la nube</button> <button class="btn sec" id="nbRepOp">Corregir control operativo de este equipo</button></div>
      <p class="nota" id="nbComp" style="white-space:pre-line"></p>
      <div class="barra-acc"><button class="btn sec" id="nbReint">Reintentar envíos atorados de guardias</button></div>
      <p class="nota">Use «Subir todos los datos» una sola vez, en el equipo que tiene la información completa. Los demás equipos la reciben solos. Los usuarios, PIN y ajustes del ERP no se suben.</p>`);
  };
  window.nubeBind = function (el) {
    const g = id => el.querySelector(id); if (!g('#nbGuardar')) return;
    ST.pend = Object.keys(cola()).length; pintaEstado();
    g('#nbGuardar').onclick = async () => { LS.s('mail', g('#nbMail').value.trim()); LS.s('pass', g('#nbPass').value); LS.s('on', g('#nbOn').checked ? '1' : '0'); LS.s('fotos', g('#nbFotos').checked ? '1' : '0'); token = null; arrancar(); await sincronizar(true); };
    const info = () => { const ok = okFotos(), n = Object.keys(ok).length, mb = Object.values(ok).reduce((a, b) => a + b, 0) / 1048576; g('#nbFotosInfo').textContent = 'Fotos en la nube desde este equipo: ' + n + ' (≈ ' + mb.toFixed(0) + ' MB de 1,000 MB gratuitos). Por descargar a este equipo: ' + colaHid().length + '.'; }; info(); setInterval(() => { if (document.body.contains(g('#nbFotosInfo'))) info(); }, 5000);
    g('#nbReducir').onclick = async () => { if (!cfg().on) { toast('Primero encienda la nube y guarde', 'mal'); return; } if (!confirm('Se volverán a comprimir (1280 px) las fotos que ya están en la nube y se reemplazarán por la versión más ligera, para ahorrar espacio. Debe hacerse en el equipo que tiene las fotos originales. Puede tardar; use Wi-Fi. ¿Continuar?')) return; const b = g('#nbReducir'); b.disabled = true; try { const r = await reducirFotos((i, n) => { b.textContent = 'Reduciendo… ' + i + ' de ' + n; }); if (r) toast('Se redujeron ' + r.hechas + ' fotos; ahorro ≈ ' + r.ahorro.toFixed(0) + ' MB', 'ok'); } catch (e) { toast(e.message, 'mal'); } b.disabled = false; b.textContent = 'Reducir las fotos ya subidas'; };
    g('#nbFotosTodas').onclick = async () => { if (!cfg().on) { toast('Primero encienda la nube y guarde', 'mal'); return; } if (!confirm('Se subirán a la nube las fotos de este equipo, reducidas de tamaño. Puede tardar varios minutos y consumir datos; use Wi-Fi si puede. ¿Continuar?')) return; const n = await subirFotosTodas(); toast('Se pusieron en cola ' + n + ' registros con fotos', 'ok'); };
    g('#nbComparar').onclick = async () => { const b = g('#nbComparar'), o = g('#nbComp'); b.disabled = true; o.textContent = 'Comparando…'; try { o.textContent = 'Comparación (' + new Date().toLocaleTimeString() + '):\n' + await comparar(); } catch (e) { o.textContent = e.message; } b.disabled = false; };
    g('#nbRepOp').onclick = async () => { if (!confirm('Se tomará la nube como referencia: los registros de control operativo que solo existen en este equipo y repiten un campo/semana que la nube ya tiene se quitarán de este equipo (es un doble conteo). Los demás se subirán. ¿Continuar?')) return; const b = g('#nbRepOp'), o = g('#nbComp'); b.disabled = true; o.textContent = 'Corrigiendo…'; try { o.textContent = await repararOperativo(); toast('Control operativo corregido', 'ok'); } catch (e) { o.textContent = e.message; } b.disabled = false; };
    g('#nbAhora').onclick = () => sincronizar(true);
    g('#nbRevisar').onclick = () => { LS.d('rep'); toast('Comparando este equipo con la nube…', 'ok'); sincronizar(true); };
    g('#nbReint').onclick = () => { LS.d('buzon_saltados'); toast('Se reintentarán los envíos atorados', 'ok'); sincronizar(true); };
    g('#nbTodo').onclick = async () => { if (!cfg().on) { toast('Primero encienda la nube y guarde', 'mal'); return; } if (!confirm('Se subirán a la nube todos los datos de este equipo (sin fotos). ¿Continuar?')) return; const n = await subirTodo(); toast('Se enviaron ' + n + ' registros', 'ok'); };
  };

  async function subirFotosTodas() {
    const c = cola(); let n = 0;
    SYNC.forEach(st => (DATA[st] || []).forEach(o => { if (o && o.id && hayFoto(o)) { c[st + '|' + o.id] = 'p'; n++; } }));
    guardaCola(c); bloqueoFotos = 0; await sincronizar(true); return n;
  }
  // reduce (en la nube) las fotos que se subieron antes con mayor tamaño; reemplaza el mismo archivo
  let reduciendo = false;
  async function reducirFotos(prog) {
    if (reduciendo) return null; reduciendo = true;
    try {
      const c = cfg(); if (!c.on) throw new Error('Primero encienda la nube');
      await entrar(c);
      const ok = okFotos(), rd = redF(), vistas = new Set(), lista = [];
      const w = v => { if (esFoto(v)) { if (!vistas.has(v)) { vistas.add(v); lista.push(v); } } else if (Array.isArray(v)) v.forEach(w); else if (v && typeof v === 'object') Object.values(v).forEach(w); };
      SYNC.forEach(st => (DATA[st] || []).forEach(w));
      let hechas = 0, antes = 0, despues = 0, i = 0;
      for (const v of lista) {
        i++; if (prog) prog(i, lista.length);
        const h = await sha(v); if (!ok[h] || rd[h]) continue;
        const ruta = alias()[h] || (h.slice(0, 2) + '/' + h + '.jpg');
        const b = await comprimir(v);
        if (b && b.size < ok[h] * 0.9) {
          try { await subirBlob(c, ruta, b, true); } catch (e) { if (/permiso/.test(e.message)) throw new Error('Falta el Paso 4 de Supabase (permiso para reemplazar fotos)'); throw e; }
          antes += ok[h]; despues += b.size; ok[h] = b.size; hechas++;
        }
        rd[h] = 1; LS.s('fotos_ok', JSON.stringify(ok)); LS.s('fotos_red', JSON.stringify(rd));
      }
      return { hechas, ahorro: (antes - despues) / 1048576 };
    } finally { reduciendo = false; }
  }
  window.NUBE = { reducirFotos, sincronizar, subirTodo, estado: ST, cfg };
  window.addEventListener('load', () => {
    const pie = document.querySelector('.pie-lat'); if (pie && !document.getElementById('nubeEst')) { const d = document.createElement('div'); d.id = 'nubeEst'; d.className = 'nota'; d.style.cssText = 'font-size:11px;opacity:.85'; pie.insertBefore(d, pie.firstChild); }
    const esp = setInterval(() => { if (listo()) { clearInterval(esp); arrancar(); } }, 1000);
  });
})();
