(function () {
  const $ = (s) => document.querySelector(s);
  const REGIMENES = [
    ['Convertibilidad', '1997-01-01', '2001-12-31'], ['Post-convertibilidad', '2002-01-01', '2011-10-31'],
    ['Cepo I', '2011-11-01', '2015-12-16'], ['Unificación y flotación', '2015-12-17', '2019-08-31'],
    ['Cepo II', '2019-09-01', '2023-12-12'], ['Esquema desde dic-2023', '2023-12-13', '2099-12-31']];
  // Ventanas de promedio: años hacia atrás, 'desde 2002' o toda la serie
  const VENTANAS = [5, 10, 15, 20, 25, '2002', 'todo'];
  const COTIS = ['mayorista', 'oficial', 'ccl', 'blue'];
  const NOMBRE = { mayorista: 'mayorista', oficial: 'oficial BNA', ccl: 'CCL', blue: 'blue' };
  const DIAS_VIGENCIA = 3; // cotizaciones cargadas a mano: se ignoran después de 3 días
  const S = { tab: 'dolar', rango: { teo: 'todo', itcrm: 'todo' } };

  // ---------- Utilidades ----------
  const store = {
    get(k) { try { return localStorage.getItem('itcrm.' + k); } catch (e) { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem('itcrm.' + k) : localStorage.setItem('itcrm.' + k, v); } catch (e) { /* sin almacenamiento */ } }
  };
  // Números escritos a mano: con coma, la coma es el decimal y los puntos son de miles ("1.751,30");
  // sin coma, un único punto seguido de 1 o 2 dígitos al final es decimal ("1751.30"); si no, los puntos son de miles ("1.751").
  function num(v) {
    let s = String(v == null ? '' : v).trim().replace(/\s|\$/g, '');
    if (!s) return NaN;
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    else if (!/^\d*\.\d{1,2}$/.test(s)) s = s.replace(/\./g, '');
    return Number(s);
  }
  const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
  const corte = (last, anios) => (+last.slice(0, 4) - anios) + last.slice(4);
  const hoyISO = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const diasEntre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  const fDM = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7);

  // ---------- Filtros ----------
  // HP con la matriz pentadiagonal guardada como banda (memoria O(n))
  function hp(y, lambda) {
    const n = y.length, A = Array.from({ length: n }, () => new Float64Array(5)), b = y.slice();
    const at = (i, j) => A[i][j - i + 2];
    const add = (i, j, v) => { A[i][j - i + 2] += v; };
    for (let i = 0; i < n; i++) add(i, i, 1);
    const c = [1, -2, 1];
    for (let r = 0; r < n - 2; r++) for (let a = 0; a < 3; a++) for (let k = 0; k < 3; k++) add(r + a, r + k, lambda * c[a] * c[k]);
    for (let k = 0; k < n; k++) for (let i = k + 1; i <= Math.min(k + 2, n - 1); i++) {
      const f = at(i, k) / at(k, k);
      for (let j = k; j <= Math.min(k + 2, n - 1); j++) add(i, j, -f * at(k, j));
      b[i] -= f * b[k];
    }
    const t = new Array(n);
    for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j <= Math.min(i + 2, n - 1); j++) s -= at(i, j) * t[j]; t[i] = s / at(i, i); }
    return t;
  }
  function hamilton(y, h, p) {
    const k = p + 1, X = [], Y = [], idx = [];
    for (let t = h + p - 1; t < y.length; t++) { const row = [1]; for (let j = 0; j < p; j++) row.push(y[t - h - j]); X.push(row); Y.push(y[t]); idx.push(t); }
    const A = Array.from({ length: k }, (_, i) => { const a = new Array(k + 1).fill(0); for (let n = 0; n < X.length; n++) { for (let j = 0; j < k; j++) a[j] += X[n][i] * X[n][j]; a[k] += X[n][i] * Y[n]; } return a; });
    for (let c = 0; c < k; c++) {
      let piv = c; for (let r = c + 1; r < k; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
      [A[c], A[piv]] = [A[piv], A[c]];
      for (let r = 0; r < k; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let j = c; j <= k; j++) A[r][j] -= f * A[c][j]; }
    }
    const beta = A.map((row, i) => row[k] / row[i]);
    return idx.map((t, n) => ({ t, fit: X[n].reduce((s, x, j) => s + x * beta[j], 0) }));
  }

  // ---------- Cálculos que no dependen de las cotizaciones de hoy (una sola vez por carga) ----------
  function calcularFijo(D) {
    const d = D.diario, last = d[d.length - 1].f, vals = d.map((r) => r.v);
    const stat = (grupo, concepto, rows) => { const v = rows.map((r) => r.v); return { grupo, concepto, prom: mean(v), desvio: sd(v), vals: v }; };
    const ventanas = VENTANAS.map((a) => {
      if (a === 'todo') return stat('Promedio por período', 'Toda la serie (desde ' + d[0].f.slice(0, 4) + ')', d);
      if (a === '2002') return stat('Promedio por período', 'Desde 2002 (sin Convertibilidad)', d.filter((r) => r.f >= '2002-01-01'));
      return stat('Promedio por período', 'Últimos ' + a + ' años', d.filter((r) => r.f > corte(last, a)));
    });
    const regimenes = REGIMENES.map(([n, a, b]) => stat('Promedio por régimen', n, d.filter((r) => r.f >= a && r.f <= b)));
    const y0 = +last.slice(0, 4), anual = [];
    for (let y = y0; y > y0 - 11; y--) anual.push(stat('Promedio anual', 'Año ' + y, d.filter((r) => r.f.startsWith(String(y)))));
    // Mensual: variación interanual, HP y Hamilton
    const m = D.mensual, ly = m.map((r) => Math.log(r.v));
    const tHp = hp(ly, 14400);
    const hpRows = m.map((r, i) => ({ mes: r.mes, v: r.v, tend: Math.exp(tHp[i]), ciclo: (r.v / Math.exp(tHp[i]) - 1) * 100 }));
    const ham = hamilton(ly, 24, 12).map(({ t, fit }) => ({ mes: m[t].mes, v: m[t].v, fit: Math.exp(fit), ciclo: (Math.exp(ly[t] - fit) - 1) * 100 }));
    const ia = m.map((r, i) => ({ mes: r.mes, y: i >= 12 ? (r.v / m[i - 12].v - 1) * 100 : null })).filter((r) => r.y != null);
    // ITCRM-CCL diario = ITCRM × CCL / mayorista, con la última cotización hábil (hasta 5 días antes).
    // Si esa cotización no tiene mayorista (fuente congelada), el día queda vacío: no se arrastra un mayorista viejo.
    const cot = D.cot;
    const ccl = []; let j = -1;
    for (const r of d) {
      while (j + 1 < cot.length && cot[j + 1].fecha <= r.f) j++;
      if (j >= 0 && cot[j].mayorista > 0 && cot[j].ccl > 0 && diasEntre(cot[j].fecha, r.f) <= 5) {
        const br = cot[j].ccl / cot[j].mayorista;
        ccl.push({ f: r.f, v: r.v * br, itcrm: r.v, brecha: (br - 1) * 100 });
      } else if (ccl.length) ccl.push({ f: r.f, v: null, itcrm: r.v, brecha: null }); // hueco visible en el gráfico
    }
    const cclOk = ccl.filter((r) => r.v != null);
    const lastCcl = cclOk.length ? cclOk[cclOk.length - 1].f : last;
    const cclVent = [[5, 'Últimos 5 años'], [10, 'Últimos 10 años'], [null, 'Desde ' + (cclOk[0] ? cclOk[0].f.slice(0, 4) : '2013')]].map(([a, n]) => {
      const rows = a ? cclOk.filter((r) => r.f > corte(lastCcl, a)) : cclOk; return { concepto: n, prom: mean(rows.map((r) => r.v)) };
    });
    // Tramo provisorio del ITCRM: aproximadamente los 2 últimos meses (inflación estimada con el REM)
    const provDesde = (() => { const dd = new Date(Date.UTC(+last.slice(0, 4), +last.slice(5, 7) - 2, 1)); return dd.toISOString().slice(0, 10); })();
    return { vals, ventanas, regimenes, anual, hpRows, ham, ia, ccl, cclVent, provDesde };
  }

  // ---------- Cotizaciones de hoy (publicadas o cargadas a mano) ----------
  function cotizacionesHoy(D) {
    const cot = D.cot;
    const ultimaCon = (k) => { for (let i = cot.length - 1; i >= 0; i--) if (cot[i][k] > 0) return cot[i]; return cot[cot.length - 1]; };
    const pub = {}; COTIS.forEach((k) => { const c = ultimaCon(k); pub[k] = { v: c[k], fecha: c.fecha }; });
    const manual = {}, vencidas = [];
    COTIS.forEach((k) => {
      const v = num(store.get(k)), f = store.get(k + '.fecha');
      if (!(v > 0)) return;
      if (!f || diasEntre(f, hoyISO()) > DIAS_VIGENCIA) { vencidas.push(k); store.set(k, null); store.set(k + '.fecha', null); return; }
      manual[k] = { v, fecha: f };
    });
    const q = {}; COTIS.forEach((k) => { q[k] = manual[k] ? manual[k].v : pub[k].v; });
    return { q, pub, manual, vencidas, fechaPub: cot[cot.length - 1].fecha };
  }

  // ---------- Lo que depende de las cotizaciones (barato: se recalcula en cada cambio) ----------
  function calcularHoy(D, F0) {
    const C = cotizacionesHoy(D), q = C.q;
    const itHoy = D.diario[D.diario.length - 1].v;
    const teo = (it) => q.mayorista * it / itHoy;   // en mayorista (A3500), el tipo de cambio con que el BCRA calcula el ITCRM
    const spread = q.oficial / q.mayorista;         // para expresarlo en oficial BNA
    const fila = (s) => {
      const t = teo(s.prom);
      return { grupo: s.grupo, concepto: s.concepto, itcrm: s.prom, teo: t, teoBna: t * spread,
        teoLo: teo(s.prom - s.desvio), teoHi: teo(s.prom + s.desvio),
        difCcl: (q.ccl / t - 1) * 100, difBlue: (q.blue / t - 1) * 100,
        brecha: (itHoy / s.prom - 1) * 100, z: (itHoy - s.prom) / s.desvio, dep: (s.prom / itHoy - 1) * 100,
        pctil: s.vals.filter((x) => x < itHoy).length / s.vals.length * 100 };
    };
    const itCclHoy = itHoy * q.ccl / q.mayorista;
    const cclRef = F0.cclVent.map((r) => ({ concepto: r.concepto, prom: r.prom, teo: q.ccl * r.prom / itCclHoy, dif: (itCclHoy / r.prom - 1) * 100 }));
    return { C, q, itHoy, teo, spread, itCclHoy, cclRef,
      ventanas: F0.ventanas.map(fila), regimenes: F0.regimenes.map(fila), anual: F0.anual.map(fila) };
  }

  // ---------- Render ----------
  const lado = (v) => (v < 0 ? 'abajo' : 'arriba');
  const difTxt = (quien, v) => quien + ' ' + F.f1(Math.abs(v)) + '% ' + (v < 0 ? 'por debajo' : 'por encima');
  function tile(l, v, s, extra) {
    const t = document.createElement('div'); t.className = 'tile';
    const a = document.createElement('span'); a.className = 'l'; a.textContent = l;
    const b = document.createElement('span'); b.className = 'v'; b.textContent = v;
    t.append(a, b);
    if (extra) { const e = document.createElement('span'); e.className = 's'; e.textContent = extra; t.append(e); }
    if (s) { const c = document.createElement('span'); c.className = 's'; s.forEach(([txt, k]) => { const e = document.createElement('span'); e.textContent = txt; if (k) e.className = k; c.append(e); }); t.append(c); }
    return t;
  }
  function setText(el, parts) { el.replaceChildren(...parts.map((p) => { if (typeof p === 'string') return document.createTextNode(p); const b = document.createElement('b'); b.textContent = p.b; return b; })); }
  function tabla(el, head, rows, cells, grupos) {
    el.replaceChildren();
    const th = el.createTHead().insertRow(); head.forEach((h) => { const c = document.createElement('th'); c.textContent = h; th.append(c); });
    const tb = el.createTBody(); let g = null;
    rows.forEach((r) => {
      if (grupos && r.grupo !== g) { g = r.grupo; const tr = tb.insertRow(); const td = tr.insertCell(); td.colSpan = head.length; td.className = 'g'; td.textContent = g; }
      const tr = tb.insertRow(); cells(r).forEach(([txt, cls]) => { const td = tr.insertCell(); td.textContent = txt; if (cls) td.className = cls; });
    });
  }
  function seg(name, opts) {
    const el = document.querySelector('.seg[data-rango="' + name + '"]'); el.replaceChildren();
    opts.forEach(([v, l]) => { const b = document.createElement('button'); b.textContent = l; b.className = S.rango[name] === v ? 'on' : ''; b.onclick = () => { S.rango[name] = v; render(); }; el.append(b); });
  }
  const filtrar = (d, rango) => { const a = rango === '10a' ? 10 : rango === '3a' ? 3 : 0; return a ? d.filter((r) => r.f > corte(d[d.length - 1].f, a)) : d; };
  const corto = (c) => c.replace('Últimos', 'Prom.').replace(/Toda la serie \(desde \d+\)/, 'Prom. toda la serie').replace('Desde 2002 (sin Convertibilidad)', 'Prom. desde 2002');
  const etiqueta = (c) => c.replace(/ \(desde \d+\)/, '').replace(' (sin Convertibilidad)', '');

  function renderAviso(H) {
    const C = H.C, partes = [];
    Object.keys(C.manual).forEach((k) => partes.push('Usando ' + NOMBRE[k] + ' cargado a mano el ' + fDM(C.manual[k].fecha) + ' (' + F.ars(C.manual[k].v) + ')'));
    C.vencidas.forEach((k) => partes.push('Se descartó el ' + NOMBRE[k] + ' cargado a mano porque tenía más de ' + DIAS_VIGENCIA + ' días'));
    document.querySelectorAll('.aviso').forEach((el) => {
      el.hidden = !partes.length;
      el.querySelector('.aviso-texto').textContent = partes.join(' · ') + '.';
      el.querySelector('.aviso-btn').hidden = !Object.keys(C.manual).length;
    });
  }

  function renderDolar(D, F0, H) {
    const q = H.q, v10 = H.ventanas[1];
    setText($('#lead-dolar'), ['Contra el dólar teórico del promedio de 10 años (', { b: F.ars(v10.teo) }, ' mayorista, ', { b: F.ars(v10.teoBna) }, ' en oficial BNA), el CCL está ',
      { b: F.f1(Math.abs(v10.difCcl)) + '% ' + (v10.difCcl < 0 ? 'por debajo' : 'por encima') }, ' y el blue ', { b: F.f1(Math.abs(v10.difBlue)) + '% ' + (v10.difBlue < 0 ? 'por debajo' : 'por encima') }, '.']);
    $('#quotes').replaceChildren(...[['CCL', 'ccl'], ['Blue', 'blue'], ['Mayorista', 'mayorista'], ['Oficial BNA', 'oficial']].map(([l, k]) => {
      const qd = document.createElement('div'); qd.className = 'quote';
      const a = document.createElement('div'); a.className = 'l'; a.textContent = l + (H.C.manual[k] ? ' (a mano)' : '');
      const b = document.createElement('div'); b.className = 'v'; b.textContent = F.ars(q[k]);
      qd.append(a, b); return qd;
    }));
    $('#fecha-cot').textContent = 'Cotizaciones publicadas: cierre del ' + F.fD(F.parseD(H.C.fechaPub)) + '.';
    $('#tiles-teo').replaceChildren(...H.ventanas.map((r) => tile(corto(r.concepto), F.ars(r.teo),
      [[difTxt('CCL', r.difCcl), lado(r.difCcl)], [difTxt('Blue', r.difBlue), lado(r.difBlue)]], 'En oficial BNA ' + F.ars(r.teoBna))));
    compChart($('#ch-comp'), H.ventanas.map((r) => ({ label: etiqueta(r.concepto), v: r.teo,
      tip: ['Teórico ' + F.ars(r.teo) + ' (BNA ' + F.ars(r.teoBna) + ')', difTxt('CCL hoy', r.difCcl), difTxt('Blue hoy', r.difBlue)] })),
      [{ v: q.blue, label: 'Blue ' + F.ars(q.blue), color: 'var(--fg)', dash: '4 3' }, { v: q.ccl, label: 'CCL ' + F.ars(q.ccl), color: 'var(--c1)' }],
      [['Dólar teórico (mayorista)', 'var(--c0)'], ['CCL hoy', 'var(--c1)'], ['Blue hoy', 'var(--fg)', true]]);
    seg('teo', [['todo', 'Desde 1997'], ['10a', '10 años'], ['3a', '3 años']]);
    const rows = filtrar(D.diario, S.rango.teo), data = rows.map((r) => ({ x: F.parseD(r.f), y: H.teo(r.v) }));
    const R = (i, l, col) => ({ y: H.ventanas[i].teo, label: l + ' ' + F.ars(H.ventanas[i].teo), short: F.ars(H.ventanas[i].teo), color: col });
    const lastP = data[data.length - 1];
    lineChart($('#ch-teo'), {
      height: 300, series: [{ data, color: 'var(--c0)', width: 1.2 }],
      refs: [R(6, 'Prom. serie', 'var(--ref)'), R(3, 'Prom. 20a', 'var(--c3)'), R(1, 'Prom. 10a', 'var(--c2)'),
        { y: lastP.y, label: 'Hoy ' + F.ars(lastP.y), short: 'Hoy', color: 'var(--fg)', bold: true, noline: true }],
      points: [lastP], yFmt: (v) => '$' + F.int(v),
      shade: { x0: F.parseD(F0.provDesde), x1: lastP.x, label: 'provisorio' },
      key: [['Dólar teórico diario (mayorista)', 'var(--c0)'], ['Prom. 10 años', 'var(--c2)', true], ['Prom. 20 años', 'var(--c3)', true], ['Prom. toda la serie', 'var(--ref)', true]],
      tip: (i) => ['Teórico ' + F.ars(data[i].y), 'ITCRM ' + F.f1(rows[i].v) + (rows[i].f >= F0.provDesde ? ' (provisorio)' : '')]
    });
    tabla($('#tb-ref'), ['Período', 'ITCRM', 'Teórico', 'Rango habitual (±1 desvío)', 'En BNA', 'CCL hoy', 'Blue hoy'], H.ventanas.concat(H.regimenes, H.anual),
      (r) => [[r.concepto], [F.f1(r.itcrm)], [F.ars(r.teo)], [F.ars(r.teoLo) + ' a ' + F.ars(r.teoHi)], [F.ars(r.teoBna)],
        [F.pct(r.difCcl, true), lado(r.difCcl)], [F.pct(r.difBlue, true), lado(r.difBlue)]], true);
    // Referencia secundaria: dólar teórico medido al CCL
    $('#tiles-ccl').replaceChildren(...H.cclRef.map((r) => { const d = (q.ccl / r.teo - 1) * 100; return tile(r.concepto.replace('Últimos', 'Prom.'), F.ars(r.teo), [[difTxt('CCL hoy', d), lado(d)]]); }));
  }

  function renderItcrm(D, F0, H) {
    const v10 = H.ventanas[1], all = H.ventanas[6];
    const last = D.diario[D.diario.length - 1];
    setText($('#lead-itcrm'), ['Al ', { b: F.fD(F.parseD(last.f)) }, ' el ITCRM está en ', { b: F.f1(H.itHoy) }, ', ', { b: F.pct(Math.abs(v10.brecha)) },
      v10.brecha < 0 ? ' por debajo' : ' por encima', ' del promedio de 10 años y ', { b: F.pct(Math.abs(all.brecha)) }, all.brecha < 0 ? ' por debajo' : ' por encima', ' del de toda la serie.']);
    const ia = F0.ia[F0.ia.length - 1];
    $('#tiles-itcrm').replaceChildren(
      tile('Último ITCRM', F.f1(H.itHoy), [[F.fD(F.parseD(last.f)) + ' (provisorio)']]),
      tile('Prom. 10 años', F.f1(v10.itcrm), [['Hoy ' + F.pct(v10.brecha, true), lado(v10.brecha)]]),
      tile('Prom. toda la serie', F.f1(all.itcrm), [['Hoy ' + F.pct(all.brecha, true), lado(all.brecha)]]),
      tile('Variación interanual', F.pct(ia.y, true), [[F.fM(F.parseM(ia.mes)) + ' vs año anterior']]));
    seg('itcrm', [['todo', 'Desde 1997'], ['10a', '10 años'], ['3a', '3 años']]);
    const rows = filtrar(D.diario, S.rango.itcrm), data = rows.map((r) => ({ x: F.parseD(r.f), y: r.v }));
    const ref = (i, l, col) => ({ y: H.ventanas[i].itcrm, label: l + ' ' + F.f1(H.ventanas[i].itcrm), short: F.f1(H.ventanas[i].itcrm), color: col });
    lineChart($('#ch-itcrm'), {
      height: 300, series: [{ data, color: 'var(--c0)', width: 1.2 }],
      refs: [ref(6, 'Prom. serie', 'var(--ref)'), ref(3, 'Prom. 20a', 'var(--c3)'), ref(1, 'Prom. 10a', 'var(--c2)'),
        { y: H.itHoy, label: 'Hoy ' + F.f1(H.itHoy), short: 'Hoy', color: 'var(--fg)', bold: true, noline: true }],
      points: [data[data.length - 1]], yFmt: (v) => F.int(v),
      shade: { x0: F.parseD(F0.provDesde), x1: data[data.length - 1].x, label: 'provisorio' },
      key: [['ITCRM diario', 'var(--c0)'], ['Prom. 10 años', 'var(--c2)', true], ['Prom. 20 años', 'var(--c3)', true], ['Prom. toda la serie', 'var(--ref)', true]],
      tip: (i) => ['ITCRM ' + F.f1(rows[i].v) + (rows[i].f >= F0.provDesde ? ' (provisorio)' : ''), 'vs prom. 10a ' + F.pct((rows[i].v / v10.itcrm - 1) * 100, true)]
    });
    tabla($('#tb-ventanas'), ['Período', 'Promedio', 'Hoy vs prom.', 'Desvíos (z)', 'Depreciación para volver', 'Percentil'], H.ventanas,
      (r) => [[etiqueta(r.concepto)], [F.f1(r.itcrm)], [F.pct(r.brecha, true)], [F.f1(r.z)], [F.pct(r.dep, true)], [Math.round(r.pctil) + '%']]);
    // ITCRM oficial vs ITCRM-CCL y brecha
    const cc = F0.ccl, ref13 = H.cclRef[2];
    setText($('#lead-ccl'), ['Hoy el ITCRM medido al CCL está en ', { b: F.f1(H.itCclHoy) }, ', contra un promedio de ', { b: F.f1(ref13.prom) }, ' ' + ref13.concepto.toLowerCase(),
      ' (', { b: F.pct(ref13.dif, true) }, '). Brecha CCL / mayorista: ', { b: F.pct((H.q.ccl / H.q.mayorista - 1) * 100, true) }, '.']);
    const xc = (r) => F.parseD(r.f);
    lineChart($('#ch-ccl'), {
      height: 260, series: [{ data: cc.map((r) => ({ x: xc(r), y: r.v })), color: 'var(--c1)', width: 1.2 }, { data: cc.map((r) => ({ x: xc(r), y: r.itcrm })), color: 'var(--c0)', width: 1.2 }],
      refs: [{ y: ref13.prom, label: 'Prom. CCL ' + F.f1(ref13.prom), short: F.f1(ref13.prom), color: 'var(--c1)' }],
      key: [['ITCRM-CCL', 'var(--c1)'], ['ITCRM oficial', 'var(--c0)'], ['Prom. ITCRM-CCL', 'var(--c1)', true]],
      tip: (i) => cc[i].v == null ? ['ITCRM oficial ' + F.f1(cc[i].itcrm), 'Sin mayorista publicado ese día'] : ['ITCRM-CCL ' + F.f1(cc[i].v), 'ITCRM oficial ' + F.f1(cc[i].itcrm), 'Brecha ' + F.pct(cc[i].brecha, true)]
    });
    lineChart($('#ch-brecha'), {
      height: 200, zero: true, series: [{ data: cc.map((r) => ({ x: xc(r), y: r.brecha })), color: 'var(--c3)', width: 1.2 }],
      refs: [{ y: 0, solid: true, width: 1, color: 'var(--axis)' }], yFmt: (v) => (v > 0 ? '+' : '') + v + '%',
      key: [['Brecha CCL / mayorista', 'var(--c3)']], tip: (i) => ['Brecha ' + F.pct(cc[i].brecha, true)]
    });
    barsChart($('#ch-ia'), F0.ia.map((r) => ({ x: F.parseM(r.mes), y: r.y })), {
      height: 220, key: [['Depreciación real', 'var(--c0)'], ['Apreciación real', 'var(--c1)']],
      tip: (d) => ['Var. i.a. ' + F.pct(d.y, true)]
    });
  }

  function renderCiclo(D, F0) {
    const u = F0.hpRows[F0.hpRows.length - 1], hm = F0.ham[F0.ham.length - 1];
    setText($('#lead-ciclo'), ['En ', { b: F.fM(F.parseM(u.mes)) }, ' el ciclo HP da ', { b: F.pct(u.ciclo, true) }, ' y el de Hamilton ', { b: F.pct(hm.ciclo, true) },
      '. La diferencia viene de que el HP mueve su tendencia hacia los datos recientes (tendencia hoy: ', { b: F.f1(u.tend) }, ').']);
    lineChart($('#ch-hp'), {
      height: 260, series: [{ data: F0.hpRows.map((r) => ({ x: F.parseM(r.mes), y: r.v })), color: 'var(--c0)', width: 1.2 },
        { data: F0.hpRows.map((r) => ({ x: F.parseM(r.mes), y: r.tend })), color: 'var(--c2)', width: 2.2 }],
      key: [['ITCRM mensual', 'var(--c0)'], ['Tendencia HP', 'var(--c2)']], tipDate: F.fM,
      tip: (i) => ['ITCRM ' + F.f1(F0.hpRows[i].v), 'Tendencia ' + F.f1(F0.hpRows[i].tend), 'Ciclo ' + F.pct(F0.hpRows[i].ciclo, true)]
    });
    const hpBy = new Map(F0.hpRows.map((r) => [r.mes, r.ciclo]));
    lineChart($('#ch-ciclos'), {
      height: 240, zero: true,
      series: [{ data: F0.ham.map((r) => ({ x: F.parseM(r.mes), y: r.ciclo })), color: 'var(--c3)', width: 1.5 },
        { data: F0.hpRows.filter((r) => r.mes >= F0.ham[0].mes).map((r) => ({ x: F.parseM(r.mes), y: r.ciclo })), color: 'var(--c2)', width: 1.5 }],
      refs: [{ y: 0, solid: true, width: 1, color: 'var(--axis)' }], yFmt: (v) => (v > 0 ? '+' : '') + v + '%',
      key: [['Ciclo Hamilton', 'var(--c3)'], ['Ciclo HP', 'var(--c2)']], tipDate: F.fM,
      tip: (i) => ['Hamilton ' + F.pct(F0.ham[i].ciclo, true), 'HP ' + F.pct(hpBy.get(F0.ham[i].mes), true)]
    });
  }

  function renderCalc(D, F0, H) {
    document.querySelectorAll('[data-in]').forEach((i) => {
      const k = i.dataset.in; i.placeholder = F.int(H.C.pub[k].v);
      if (document.activeElement !== i) i.value = H.C.manual[k] ? F.f1(H.C.manual[k].v).replace(/,0$/, '') : '';
    });
    const it = num($('#c-itcrm').value);
    $('#o-itcrm').textContent = it > 0 ? 'equivale hoy a un dólar mayorista de ' + F.ars(H.teo(it)) + ' (BNA ' + F.ars(H.teo(it) * H.spread) + '). ' + difTxt('El CCL de hoy está', (H.q.ccl / H.teo(it) - 1) * 100) + '.' : '';
    const f = $('#c-fecha').value; let r = null;
    for (const x of D.diario) { if (x.f <= f) r = x; else break; }
    $('#c-fecha').max = D.diario[D.diario.length - 1].f; $('#c-fecha').min = D.diario[0].f;
    $('#o-fecha').textContent = f && r ? 'el ITCRM era ' + F.f1(r.v) + ': a precios de hoy, un mayorista de ' + F.ars(H.teo(r.v)) + ' (BNA ' + F.ars(H.teo(r.v) * H.spread) + ').' : '';
    const dl = num($('#c-dolar').value);
    if (dl > 0) {
      const iti = H.itHoy * dl / H.q.mayorista, pc = F0.vals.filter((x) => x < iti).length / F0.vals.length * 100;
      $('#o-dolar').textContent = 'como mayorista, implica un ITCRM de ' + F.f1(iti) + ' (' + F.pct((iti / H.ventanas[1].itcrm - 1) * 100, true) + ' vs prom. 10 años, percentil ' + Math.round(pc) + '%).';
    } else $('#o-dolar').textContent = '';
  }

  let D = null, F0 = null;
  function render() {
    if (!D) return;
    const H = calcularHoy(D, F0);
    renderAviso(H);
    ({ dolar: renderDolar, itcrm: renderItcrm, ciclo: renderCiclo, calc: renderCalc })[S.tab](D, F0, H);
  }

  // ---------- Navegación y eventos ----------
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
    S.tab = b.dataset.tab;
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('.tab').forEach((t) => { t.hidden = t.id !== 'tab-' + S.tab; });
    try { history.replaceState(null, '', '#' + S.tab); } catch (e) { /* nada */ }
    window.scrollTo(0, 0); render();
  }));
  document.querySelectorAll('[data-in]').forEach((i) => i.addEventListener('change', () => {
    const k = i.dataset.in, v = num(i.value);
    if (v > 0) { store.set(k, String(v)); store.set(k + '.fecha', hoyISO()); } else { store.set(k, null); store.set(k + '.fecha', null); }
    render();
  }));
  ['#c-itcrm', '#c-fecha', '#c-dolar'].forEach((s) => $(s).addEventListener('input', () => S.tab === 'calc' && render()));
  const limpiar = () => { COTIS.forEach((k) => { store.set(k, null); store.set(k + '.fecha', null); }); render(); };
  $('#reset').addEventListener('click', limpiar);
  document.querySelectorAll('.aviso-btn').forEach((b) => b.addEventListener('click', limpiar));
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(render, 150); });

  // ---------- Carga de datos ----------
  const csv = (u) => fetch(u, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(u); return r.text(); }).then((t) => d3.csvParse(t));
  Promise.all([csv('data/itcrm_diario.csv'), csv('data/itcrm_mensual.csv'), csv('data/cotizaciones.csv')])
    .then(([di, me, co]) => {
      const n = (x) => (x === '' || x == null ? NaN : +x);
      D = { diario: di.map((r) => ({ f: r.fecha, v: +r.itcrm })).filter((r) => isFinite(r.v)),
        mensual: me.map((r) => ({ mes: r.mes, v: +r.itcrm })).filter((r) => isFinite(r.v)),
        cot: co.map((r) => ({ fecha: r.fecha, oficial: n(r.oficial), mayorista: n(r.mayorista), blue: n(r.blue), ccl: n(r.ccl) })).filter((r) => r.oficial > 0) };
      F0 = calcularFijo(D);
      $('#estado').textContent = 'ITCRM al ' + F.fD(F.parseD(D.diario[D.diario.length - 1].f)) + ' · cotizaciones: cierre del ' + F.fD(F.parseD(D.cot[D.cot.length - 1].fecha));
      const t = (location.hash || '').slice(1);
      const btn = document.querySelector('.tabs button[data-tab="' + t + '"]');
      if (btn) btn.click(); else render();
    })
    .catch(() => { $('#estado').textContent = 'No se pudieron cargar los datos. Revisá la conexión y volvé a abrir la app.'; });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
