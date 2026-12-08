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
    if (r === 'data:omitido') return (typeof l === 'string' && l.startsWith('data:')) ? l : r;
    if (Array.isArray(r)) return r.map((x, i) => conFotos(x, Array.isArray(l) ? l[i] : undefined));
    if (r && typeof r === 'object') { const o = {}; for (const k of Object.keys(r)) o[k] = conFotos(r[k], l && typeof l === 'object' ? l[k] : undefined); return o; }
    return r;
  };
  const hdr = (c, extra) => Object.assign({ apikey: c.key, Authorization: 'Bearer ' + (token || c.key), 'Content-Type': 'application/json' }, extra || {});

  async function entrar(c) {
    if (token && Date.now() < tokenExp - 60000) return;
    if (!c.mail || !c.pass) throw new Error('Falta el correo y la contraseña de la cuenta de la nube');
    const r = await fetch(c.url + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: c.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: c.mail, password: c.pass }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw new Error(r.status === 400 ? 'Correo o contraseña de la nube incorrectos' : (j.msg || j.error_description || 'No se pudo iniciar sesión en la nube'));
    token = j.access_token; tokenExp = Date.now() + (j.expires_in || 3600) * 1000;
  }

  // ---------- subir ----------
  async function subir(c) {
    let col = cola(); const keys = Object.keys(col); if (!keys.length) return 0;
    let n = 0;
    for (let i = 0; i < keys.length; i += 100) {
      const lote = keys.slice(i, i + 100), rows = [];
      lote.forEach(k => {
        const p = k.indexOf('|'), s = k.slice(0, p), id = k.slice(p + 1), obj = col[k] === 'p' ? DATA[s].find(x => x.id === id) : null;
        rows.push(obj ? { store: s, id, data: ligero(obj), borrado: false } : { store: s, id, data: null, borrado: true });
      });
      const r = await fetch(c.url + '/rest/v1/registros?on_conflict=store,id', { method: 'POST', headers: hdr(c, { Prefer: 'resolution=merge-duplicates,return=minimal' }), body: JSON.stringify(rows) });
      if (!r.ok) { const t = await r.text().catch(() => ''); throw new Error(r.status === 404 ? 'Falta crear la tabla en Supabase (Paso 1)' : (r.status === 401 || r.status === 403 ? 'La cuenta de la nube no tiene permiso (revise el Paso 1)' : 'Error al subir (' + r.status + ') ' + t.slice(0, 120))); }
      const actual = cola(); lote.forEach(k => { if (actual[k] === col[k]) delete actual[k]; }); guardaCola(actual); n += lote.length;
    }
    return n;
  }

  // ---------- bajar ----------
  async function bajar(c) {
    let cur = null; try { cur = JSON.parse(LS.g('desde') || 'null'); } catch (e) { }
    let total = 0;
    for (; ;) {
      let q = c.url + '/rest/v1/registros?select=store,id,data,borrado,actualizado&order=actualizado.asc,store.asc,id.asc&limit=500';
      if (cur) { const t = cur.t, S = cur.s, I = cur.i; q += '&or=' + encodeURIComponent('(actualizado.gt."' + t + '",and(actualizado.eq."' + t + '",store.gt."' + S + '"),and(actualizado.eq."' + t + '",store.eq."' + S + '",id.gt."' + I + '"))'); }
      const r = await fetch(q, { headers: hdr(c) });
      if (!r.ok) throw new Error(r.status === 404 ? 'Falta crear la tabla en Supabase (Paso 1)' : 'Error al bajar (' + r.status + ')');
      const rows = await r.json(); if (!rows.length) break;
      const pend = cola(), porStore = {};
      rows.forEach(x => { if (SYNC.includes(x.store) && !pend[x.store + '|' + x.id]) (porStore[x.store] = porStore[x.store] || []).push(x); });
      for (const s of Object.keys(porStore)) total += await aplicar(s, porStore[s]);
      const u = rows[rows.length - 1]; cur = { t: u.actualizado, s: u.store, i: u.id }; LS.s('desde', JSON.stringify(cur));
      if (rows.length < 500) break;
    }
    return total;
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
        nuevo.id = x.id; poner.push(nuevo);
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
  async function recibirBuzon(c) {
    let total = 0; const omit = new Set(saltados());
    for (let vuelta = 0; vuelta < 10; vuelta++) {
      const r = await fetch(c.url + '/rest/v1/buzon?select=id,app,payload&order=id.asc&limit=10', { headers: hdr(c) });
      if (!r.ok) { if (r.status === 404 || r.status === 403) return total; throw new Error('Error al revisar el buzón (' + r.status + ')'); }
      const filas = (await r.json()).filter(f => !omit.has(f.id)); if (!filas.length) break;
      for (const f of filas) {
        let cuenta = null;
        try { cuenta = await importarArchivos([new File([JSON.stringify(f.payload)], f.app + '_nube_' + f.id + '.json', { type: 'application/json' })]); } catch (e) { cuenta = null; }
        if (!cuenta || (cuenta.error && !(cuenta.rondines + cuenta.accesos + cuenta.incidencias + cuenta.operativo + cuenta.opAct + cuenta.accesosAct + (cuenta.duplicados || 0)))) { omit.add(f.id); LS.s('buzon_saltados', JSON.stringify([...omit])); continue; }
        const d = await fetch(c.url + '/rest/v1/buzon?id=eq.' + f.id, { method: 'DELETE', headers: hdr(c) });
        if (!d.ok) throw new Error('No se pudo retirar un envío del buzón (' + d.status + ')');
        total++;
      }
    }
    return total;
  }

  // ---------- ciclo ----------
  function pintaEstado() {
    const el = document.getElementById('nubeEst'); const t = ST.msg + (ST.pend ? ' · ' + ST.pend + ' por subir' : '');
    if (el) { el.textContent = '☁ ' + t; el.style.color = ST.cls === 'mal' ? '#ffb4a8' : ''; }
    const c = document.getElementById('nubeEstCard'); if (c) c.textContent = t + (ST.ult ? ' · última sincronización ' + new Date(ST.ult).toLocaleTimeString() : '');
  }
  const listo = () => typeof _db !== 'undefined' && _db && (document.getElementById('quien') || {}).textContent;
  async function sincronizar(manual) {
    if (!listo()) return;
    const c = cfg(); if (!c.on) { ST.msg = 'Nube apagada'; ST.cls = ''; pintaEstado(); return; }
    if (ST.ocupado) return; if (!navigator.onLine) { ST.msg = 'Sin señal: se guarda en este equipo'; ST.cls = ''; pintaEstado(); return; }
    ST.ocupado = true; ST.msg = 'Sincronizando…'; pintaEstado();
    try {
      await entrar(c); const g = await recibirBuzon(c), s = await subir(c), b = await bajar(c);
      ST.ult = Date.now(); ST.msg = 'Nube al día'; ST.cls = 'ok'; { const sk = saltados().length; if (sk) { ST.msg += ' · ' + sk + ' envío(s) de guardias no se pudieron importar'; ST.cls = 'mal'; } }
      if (g) { toast('Recibidos ' + g + ' envíos de los guardias', 'ok'); refrescar(g); } else if (b) { ST.nuevos += b; refrescar(b); }
      if (manual) toast('Nube al día' + (g ? ' · envíos de guardias: ' + g : '') + (s ? ' · subidos ' + s : '') + (b ? ' · recibidos ' + b : ''), 'ok');
    } catch (e) { ST.msg = (e && e.message) || 'Error de sincronización'; ST.cls = 'mal'; token = null; if (manual) toast(ST.msg, 'mal'); }
    ST.ocupado = false; pintaEstado();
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
    ST.pend = Object.keys(cola()).length; sincronizar(false); timer = setInterval(() => sincronizar(false), 30000);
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
      <div class="barra-acc"><button class="btn" id="nbGuardar">Guardar y probar</button> <button class="btn sec" id="nbAhora">Sincronizar ahora</button> <button class="btn sec" id="nbTodo">Subir todos los datos de este equipo</button></div>
      <p class="nota" id="nubeEstCard"></p>
      <p class="nota">Use «Subir todos los datos» una sola vez, en el equipo que tiene la información completa. Los demás equipos la reciben solos. Los usuarios, PIN y ajustes del ERP no se suben.</p>`);
  };
  window.nubeBind = function (el) {
    const g = id => el.querySelector(id); if (!g('#nbGuardar')) return;
    ST.pend = Object.keys(cola()).length; pintaEstado();
    g('#nbGuardar').onclick = async () => { LS.s('mail', g('#nbMail').value.trim()); LS.s('pass', g('#nbPass').value); LS.s('on', g('#nbOn').checked ? '1' : '0'); token = null; arrancar(); await sincronizar(true); };
    g('#nbAhora').onclick = () => sincronizar(true);
    g('#nbTodo').onclick = async () => { if (!cfg().on) { toast('Primero encienda la nube y guarde', 'mal'); return; } if (!confirm('Se subirán a la nube todos los datos de este equipo (sin fotos). ¿Continuar?')) return; const n = await subirTodo(); toast('Se enviaron ' + n + ' registros', 'ok'); };
  };

  window.NUBE = { sincronizar, subirTodo, estado: ST, cfg };
  window.addEventListener('load', () => {
    const pie = document.querySelector('.pie-lat'); if (pie && !document.getElementById('nubeEst')) { const d = document.createElement('div'); d.id = 'nubeEst'; d.className = 'nota'; d.style.cssText = 'font-size:11px;opacity:.85'; pie.insertBefore(d, pie.firstChild); }
    const esp = setInterval(() => { if (listo()) { clearInterval(esp); arrancar(); } }, 1000);
  });
})();
