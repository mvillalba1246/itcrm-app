(function () {
  const $ = (s) => document.querySelector(s);
  const REGIMENES = [
    ['Convertibilidad', '1997-01-01', '2001-12-31'], ['Post-convertibilidad', '2002-01-01', '2011-10-31'],
    ['Cepo I', '2011-11-01', '2015-12-16'], ['Unificación y flotación', '2015-12-17', '2019-08-31'],
    ['Cepo II', '2019-09-01', '2023-12-12'], ['Esquema desde dic-2023', '2023-12-13', '2099-12-31']];
  const VENTANAS = [5, 10, 15, 20, 25, null];
  const S = { tab: 'dolar', rango: { teo: 'todo', itcrm: 'todo' } };
  const store = {
    get(k) { try { return localStorage.getItem('itcrm.' + k); } catch (e) { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem('itcrm.' + k) : localStorage.setItem('itcrm.' + k, v); } catch (e) { /* sin almacenamiento */ } }
  };
  const num = (v) => Number(String(v || '').trim().replace(/\./g, '').replace(',', '.'));
  const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1)); };
  const corte = (last, anios) => (+last.slice(0, 4) - anios) + last.slice(4);

  // ---------- Cálculos ----------
  function hp(y, lambda) {
    const n = y.length, A = Array.from({ length: n }, () => new Float64Array(n)), b = y.slice();
    for (let i = 0; i < n; i++) A[i][i] = 1;
    const c = [1, -2, 1];
    for (let r = 0; r < n - 2; r++) for (let a = 0; a < 3; a++) for (let k = 0; k < 3; k++) A[r + a][r + k] += lambda * c[a] * c[k];
    for (let k = 0; k < n; k++) for (let i = k + 1; i <= Math.min(k + 2, n - 1); i++) {
      const f = A[i][k] / A[k][k];
      for (let j = k; j <= Math.min(k + 2, n - 1); j++) A[i][j] -= f * A[k][j];
      b[i] -= f * b[k];
    }
    const t = new Array(n);
    for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j <= Math.min(i + 2, n - 1); j++) s -= A[i][j] * t[j]; t[i] = s / A[i][i]; }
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

  function calcular(D) {
    const d = D.diario, last = d[d.length - 1];
    const vals = d.map((r) => r.v);
    const cot = D.cot, cl = cot[cot.length - 1];
    let cref = cl; for (const c of cot) { if (c.fecha <= last.f) cref = c; else break; }
    const ov = (k, def) => { const v = num(store.get(k)); return v > 0 ? v : def; };
    const hoy = { fecha: last.f, itcrm: last.v, oficial: ov('oficial', cref.oficial), ccl: ov('ccl', cl.ccl), blue: ov('blue', cl.blue), fechaCot: cl.fecha };
    const teo = (it) => hoy.oficial * it / hoy.itcrm;
    const fila = (grupo, concepto, rows) => {
      const v = rows.map((r) => r.v), it = mean(v), t = teo(it);
      return { grupo, concepto, itcrm: it, teo: t, difCcl: (hoy.ccl / t - 1) * 100, difBlue: (hoy.blue / t - 1) * 100,
        desvio: sd(v), brecha: (hoy.itcrm / it - 1) * 100, z: (hoy.itcrm - it) / sd(v), dep: (it / hoy.itcrm - 1) * 100,
        pctil: v.filter((x) => x < hoy.itcrm).length / v.length * 100, desde: rows[0].f };
    };
    const ventanas = VENTANAS.map((a) => fila('Promedio por período', a ? 'Últimos ' + a + ' años' : 'Toda la serie (desde ' + d[0].f.slice(0, 4) + ')',
      a ? d.filter((r) => r.f > corte(last.f, a)) : d));
    const regimenes = REGIMENES.map(([n, a, b]) => fila('Promedio por régimen', n, d.filter((r) => r.f >= a && r.f <= b)));
    const y0 = +last.f.slice(0, 4), anual = [];
    for (let y = y0; y > y0 - 11; y--) anual.push(fila('Promedio anual', 'Año ' + y, d.filter((r) => r.f.startsWith(String(y)))));
    // mensual: variación interanual, HP, Hamilton
    const m = D.mensual, ly = m.map((r) => Math.log(r.v));
    const tHp = hp(ly, 14400);
    const hpRows = m.map((r, i) => ({ mes: r.mes, v: r.v, tend: Math.exp(tHp[i]), ciclo: (r.v / Math.exp(tHp[i]) - 1) * 100 }));
    const ham = hamilton(ly, 24, 12).map(({ t, fit }) => ({ mes: m[t].mes, v: m[t].v, fit: Math.exp(fit), ciclo: (Math.exp(ly[t] - fit) - 1) * 100 }));
    const ia = m.map((r, i) => ({ mes: r.mes, y: i >= 12 ? (r.v / m[i - 12].v - 1) * 100 : null })).filter((r) => r.y != null);
    return { hoy, teo, ventanas, regimenes, anual, hpRows, ham, ia, prom: mean(vals), desvio: sd(vals) };
  }

  // ---------- Render ----------
  function tile(l, v, s, cls) {
    const t = document.createElement('div'); t.className = 'tile';
    const a = document.createElement('span'); a.className = 'l'; a.textContent = l;
    const b = document.createElement('span'); b.className = 'v'; b.textContent = v;
    t.append(a, b);
    if (s) { const c = document.createElement('span'); c.className = 's'; s.forEach(([txt, k]) => { const e = document.createElement('span'); e.textContent = txt; if (k) e.className = k; c.append(e); }); t.append(c); }
    return t;
  }
  const signo = (v) => (v < 0 ? 'neg' : 'pos');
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

  function renderDolar(D, C) {
    const h = C.hoy, v10 = C.ventanas[1];
    setText($('#lead-dolar'), ['Contra el dólar teórico del promedio de 10 años (', { b: F.ars(v10.teo) }, '), el CCL está ', { b: F.pct(v10.difCcl, true) },
      ' y el blue ', { b: F.pct(v10.difBlue, true) }, '. Para llegar a ese teórico, el CCL tendría que subir ', { b: F.pct((v10.teo / h.ccl - 1) * 100, true) }, '.']);
    $('#quotes').replaceChildren(...[['CCL', h.ccl], ['Blue', h.blue], ['Oficial', h.oficial]].map(([l, v]) => {
      const q = document.createElement('div'); q.className = 'quote';
      const a = document.createElement('div'); a.className = 'l'; a.textContent = l; const b = document.createElement('div'); b.className = 'v'; b.textContent = F.ars(v);
      q.append(a, b); return q;
    }));
    $('#tiles-teo').replaceChildren(...C.ventanas.map((r) => tile(r.concepto.replace('Últimos', 'Prom.').replace('Toda la serie (desde 1997)', 'Prom. toda la serie'), F.ars(r.teo),
      [['CCL hoy ' + F.pct(r.difCcl, true), signo(r.difCcl)], ['Blue hoy ' + F.pct(r.difBlue, true), signo(r.difBlue)]])));
    compChart($('#ch-comp'), C.ventanas.map((r) => ({ label: r.concepto.replace(' (desde 1997)', ''), v: r.teo,
      tip: ['Teórico ' + F.ars(r.teo), 'CCL hoy ' + F.pct(r.difCcl, true), 'Blue hoy ' + F.pct(r.difBlue, true)] })),
      [{ v: h.blue, label: 'Blue ' + F.ars(h.blue), color: 'var(--fg)', dash: '4 3' }, { v: h.ccl, label: 'CCL ' + F.ars(h.ccl), color: 'var(--c1)' }],
      [['Dólar teórico del período', 'var(--c0)'], ['CCL hoy', 'var(--c1)'], ['Blue hoy', 'var(--fg)', true]]);
    seg('teo', [['todo', 'Desde 1997'], ['10a', '10 años'], ['3a', '3 años']]);
    const rows = filtrar(D.diario, S.rango.teo), data = rows.map((r) => ({ x: F.parseD(r.f), y: C.teo(r.v) }));
    const R = (i, l, col) => ({ y: C.ventanas[i].teo, label: l + ' ' + F.ars(C.ventanas[i].teo), short: F.ars(C.ventanas[i].teo), color: col });
    const lastP = data[data.length - 1];
    lineChart($('#ch-teo'), {
      height: 300, series: [{ data, color: 'var(--c0)', width: 1.2 }],
      refs: [R(5, 'Prom. serie', 'var(--ref)'), R(3, 'Prom. 20a', 'var(--c3)'), R(1, 'Prom. 10a', 'var(--c2)'),
        { y: lastP.y, label: 'Hoy ' + F.ars(lastP.y), short: 'Hoy', color: 'var(--fg)', bold: true, noline: true }],
      points: [lastP], yFmt: (v) => '$' + F.int(v),
      key: [['Dólar teórico diario', 'var(--c0)'], ['Prom. 10 años', 'var(--c2)', true], ['Prom. 20 años', 'var(--c3)', true], ['Prom. toda la serie', 'var(--ref)', true]],
      tip: (i) => ['Teórico ' + F.ars(data[i].y), 'ITCRM ' + F.f1(rows[i].v)]
    });
    tabla($('#tb-ref'), ['Período', 'ITCRM', 'Teórico', 'CCL hoy', 'Blue hoy'], C.ventanas.concat(C.regimenes, C.anual),
      (r) => [[r.concepto], [F.f1(r.itcrm)], [F.ars(r.teo)], [F.pct(r.difCcl, true), signo(r.difCcl)], [F.pct(r.difBlue, true), signo(r.difBlue)]], true);
  }

  function renderItcrm(D, C) {
    const h = C.hoy, v10 = C.ventanas[1], all = C.ventanas[5];
    setText($('#lead-itcrm'), ['Al ', { b: F.fD(F.parseD(h.fecha)) }, ' el ITCRM está en ', { b: F.f1(h.itcrm) }, ', ', { b: F.pct(Math.abs(v10.brecha)) },
      v10.brecha < 0 ? ' por debajo' : ' por encima', ' del promedio de 10 años y ', { b: F.pct(Math.abs(all.brecha)) }, all.brecha < 0 ? ' por debajo' : ' por encima', ' del de toda la serie.']);
    const ia = C.ia[C.ia.length - 1];
    $('#tiles-itcrm').replaceChildren(
      tile('Último ITCRM', F.f1(h.itcrm), [[F.fD(F.parseD(h.fecha))]]),
      tile('Prom. 10 años', F.f1(v10.itcrm), [['Hoy ' + F.pct(v10.brecha, true), signo(-v10.brecha)]]),
      tile('Prom. toda la serie', F.f1(all.itcrm), [['Hoy ' + F.pct(all.brecha, true), signo(-all.brecha)]]),
      tile('Variación interanual', F.pct(ia.y, true), [[F.fM(F.parseM(ia.mes)) + ' vs año anterior']]));
    seg('itcrm', [['todo', 'Desde 1997'], ['10a', '10 años'], ['3a', '3 años']]);
    const rows = filtrar(D.diario, S.rango.itcrm), data = rows.map((r) => ({ x: F.parseD(r.f), y: r.v }));
    lineChart($('#ch-itcrm'), {
      height: 300, series: [{ data, color: 'var(--c0)', width: 1.2 }],
      refs: [{ y: all.itcrm, label: 'Prom. serie ' + F.f1(all.itcrm), short: F.f1(all.itcrm), color: 'var(--ref)' },
        { y: C.ventanas[3].itcrm, label: 'Prom. 20a ' + F.f1(C.ventanas[3].itcrm), short: F.f1(C.ventanas[3].itcrm), color: 'var(--c3)' },
        { y: v10.itcrm, label: 'Prom. 10a ' + F.f1(v10.itcrm), short: F.f1(v10.itcrm), color: 'var(--c2)' },
        { y: h.itcrm, label: 'Hoy ' + F.f1(h.itcrm), short: 'Hoy', color: 'var(--fg)', bold: true, noline: true }],
      points: [data[data.length - 1]], yFmt: (v) => F.int(v),
      key: [['ITCRM diario', 'var(--c0)'], ['Prom. 10 años', 'var(--c2)', true], ['Prom. 20 años', 'var(--c3)', true], ['Prom. toda la serie', 'var(--ref)', true]],
      tip: (i) => ['ITCRM ' + F.f1(rows[i].v), 'vs prom. 10a ' + F.pct((rows[i].v / v10.itcrm - 1) * 100, true)]
    });
    tabla($('#tb-ventanas'), ['Período', 'Promedio', 'Hoy vs prom.', 'Desvíos (z)', 'Depreciación para volver', 'Percentil'], C.ventanas,
      (r) => [[r.concepto.replace(' (desde 1997)', '')], [F.f1(r.itcrm)], [F.pct(r.brecha, true)], [F.f1(r.z)], [F.pct(r.dep, true)], [Math.round(r.pctil) + '%']]);
    barsChart($('#ch-ia'), C.ia.map((r) => ({ x: F.parseM(r.mes), y: r.y })), {
      height: 220, key: [['Depreciación real', 'var(--c0)'], ['Apreciación real', 'var(--c1)']],
      tip: (d) => ['Var. i.a. ' + F.pct(d.y, true)]
    });
  }

  function renderCiclo(D, C) {
    const u = C.hpRows[C.hpRows.length - 1], hm = C.ham[C.ham.length - 1];
    setText($('#lead-ciclo'), ['En ', { b: F.fM(F.parseM(u.mes)) }, ' el ciclo HP da ', { b: F.pct(u.ciclo, true) }, ' y el de Hamilton ', { b: F.pct(hm.ciclo, true) },
      '. La diferencia viene de que el HP mueve su tendencia hacia los datos recientes (tendencia hoy: ', { b: F.f1(u.tend) }, ').']);
    lineChart($('#ch-hp'), {
      height: 260, series: [{ data: C.hpRows.map((r) => ({ x: F.parseM(r.mes), y: r.v })), color: 'var(--c0)', width: 1.2 },
        { data: C.hpRows.map((r) => ({ x: F.parseM(r.mes), y: r.tend })), color: 'var(--c2)', width: 2.2 }],
      key: [['ITCRM mensual', 'var(--c0)'], ['Tendencia HP', 'var(--c2)']], tipDate: F.fM,
      tip: (i) => ['ITCRM ' + F.f1(C.hpRows[i].v), 'Tendencia ' + F.f1(C.hpRows[i].tend), 'Ciclo ' + F.pct(C.hpRows[i].ciclo, true)]
    });
    const hpBy = new Map(C.hpRows.map((r) => [r.mes, r.ciclo]));
    lineChart($('#ch-ciclos'), {
      height: 240, zero: true,
      series: [{ data: C.ham.map((r) => ({ x: F.parseM(r.mes), y: r.ciclo })), color: 'var(--c3)', width: 1.5 },
        { data: C.hpRows.filter((r) => r.mes >= C.ham[0].mes).map((r) => ({ x: F.parseM(r.mes), y: r.ciclo })), color: 'var(--c2)', width: 1.5 }],
      refs: [{ y: 0, solid: true, width: 1, color: 'var(--axis)' }], yFmt: (v) => (v > 0 ? '+' : '') + v + '%',
      key: [['Ciclo Hamilton', 'var(--c3)'], ['Ciclo HP', 'var(--c2)']], tipDate: F.fM,
      tip: (i) => ['Hamilton ' + F.pct(C.ham[i].ciclo, true), 'HP ' + F.pct(hpBy.get(C.ham[i].mes), true)]
    });
  }

  function renderCalc(D, C) {
    const h = C.hoy;
    document.querySelectorAll('[data-in]').forEach((i) => { const k = i.dataset.in; i.placeholder = F.int(k === 'oficial' ? h.oficial : k === 'ccl' ? D.cot[D.cot.length - 1].ccl : D.cot[D.cot.length - 1].blue); if (document.activeElement !== i) i.value = store.get(k) || ''; });
    const it = num($('#c-itcrm').value);
    $('#o-itcrm').textContent = it > 0 ? 'equivale hoy a un dólar de ' + F.ars(C.teo(it)) + ' (CCL hoy ' + F.pct((h.ccl / C.teo(it) - 1) * 100, true) + ').' : '';
    const f = $('#c-fecha').value; let r = null;
    for (const x of D.diario) { if (x.f <= f) r = x; else break; }
    $('#c-fecha').max = h.fecha; $('#c-fecha').min = D.diario[0].f;
    $('#o-fecha').textContent = f && r ? 'el ITCRM era ' + F.f1(r.v) + ': a precios de hoy, un dólar de ' + F.ars(C.teo(r.v)) + '.' : '';
    const dl = num($('#c-dolar').value);
    if (dl > 0) {
      const iti = h.itcrm * dl / h.oficial, pc = D.diario.filter((x) => x.v < iti).length / D.diario.length * 100;
      $('#o-dolar').textContent = 'como oficial, implica un ITCRM de ' + F.f1(iti) + ' (' + F.pct((iti / C.ventanas[1].itcrm - 1) * 100, true) + ' vs prom. 10 años, percentil ' + Math.round(pc) + '%).';
    } else $('#o-dolar').textContent = '';
  }

  let D = null, C = null;
  function render() {
    if (!D) return;
    C = calcular(D);
    ({ dolar: renderDolar, itcrm: renderItcrm, ciclo: renderCiclo, calc: renderCalc })[S.tab](D, C);
  }

  // ---------- Navegación y eventos ----------
  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => {
    S.tab = b.dataset.tab;
    document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('.tab').forEach((t) => { t.hidden = t.id !== 'tab-' + S.tab; });
    try { history.replaceState(null, '', '#' + S.tab); } catch (e) { /* nada */ }
    window.scrollTo(0, 0); render();
  }));
  document.querySelectorAll('[data-in]').forEach((i) => i.addEventListener('change', () => { const v = num(i.value); store.set(i.dataset.in, v > 0 ? String(v) : null); render(); }));
  ['#c-itcrm', '#c-fecha', '#c-dolar'].forEach((s) => $(s).addEventListener('input', () => S.tab === 'calc' && render()));
  $('#reset').addEventListener('click', () => { ['oficial', 'ccl', 'blue'].forEach((k) => store.set(k, null)); render(); });
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(render, 150); });

  // ---------- Carga de datos ----------
  const csv = (u) => fetch(u, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(u); return r.text(); }).then((t) => d3.csvParse(t));
  Promise.all([csv('data/itcrm_diario.csv'), csv('data/itcrm_mensual.csv'), csv('data/cotizaciones.csv'),
    fetch('data/meta.json', { cache: 'no-cache' }).then((r) => r.json()).catch(() => ({}))])
    .then(([di, me, co, meta]) => {
      D = { diario: di.map((r) => ({ f: r.fecha, v: +r.itcrm })).filter((r) => isFinite(r.v)),
        mensual: me.map((r) => ({ mes: r.mes, v: +r.itcrm })).filter((r) => isFinite(r.v)),
        cot: co.map((r) => ({ fecha: r.fecha, oficial: +r.oficial, mayorista: +r.mayorista, blue: +r.blue, ccl: +r.ccl })).filter((r) => r.oficial > 0) };
      $('#estado').textContent = 'ITCRM al ' + F.fD(F.parseD(D.diario[D.diario.length - 1].f)) + ' · cotizaciones al ' + F.fD(F.parseD(D.cot[D.cot.length - 1].fecha));
      const t = (location.hash || '').slice(1);
      const btn = document.querySelector('.tabs button[data-tab="' + t + '"]');
      if (btn) btn.click(); else render();
    })
    .catch(() => { $('#estado').textContent = 'No se pudieron cargar los datos. Revisá la conexión y volvé a abrir la app.'; });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
