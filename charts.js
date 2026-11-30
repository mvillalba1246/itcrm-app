// Gráficos (d3). Los rótulos de las líneas de referencia van en un margen derecho,
// separados entre sí, para que nunca tapen la serie ni se superpongan.
(function () {
  const L = d3.formatLocale({ decimal: ',', thousands: '.', grouping: [3], currency: ['$', ''] });
  const f1 = L.format(',.1f'), f0 = L.format(',.0f');
  const F = window.F = {
    f1: (x) => (x == null || !isFinite(x) ? '—' : f1(x)),
    int: (x) => (x == null || !isFinite(x) ? '—' : f0(x)),
    ars: (x) => (x == null || !isFinite(x) ? '—' : '$ ' + f0(x)),
    pct: (x, sign) => (x == null || !isFinite(x) ? '—' : (sign && x > 0 ? '+' : '') + f1(x) + '%'),
    parseD: d3.utcParse('%Y-%m-%d'), parseM: d3.utcParse('%Y-%m'),
    fD: d3.utcFormat('%d/%m/%Y'),
    fM: (d) => ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][d.getUTCMonth()] + '-' + d.getUTCFullYear()
  };

  function dodge(items, gap, lo, hi) {
    items.sort((a, b) => a.y - b.y);
    for (let i = 1; i < items.length; i++) if (items[i].y - items[i - 1].y < gap) items[i].y = items[i - 1].y + gap;
    const over = items.length ? items[items.length - 1].y - hi : 0;
    if (over > 0) items.forEach((it) => { it.y -= over; });
    for (let i = items.length - 2; i >= 0; i--) if (items[i + 1].y - items[i].y < gap) items[i].y = items[i + 1].y - gap;
    if (items.length && items[0].y < lo) { const d = lo - items[0].y; items.forEach((it) => { it.y += d; }); }
    return items;
  }

  function key(el, items) {
    if (!items || !items.length) return;
    const k = document.createElement('div'); k.className = 'key';
    items.forEach(([txt, col, dashed]) => {
      const s = document.createElement('span'); const i = document.createElement('i');
      i.style.borderColor = col; if (dashed) i.className = 'd';
      s.appendChild(i); s.appendChild(document.createTextNode(txt)); k.appendChild(s);
    });
    el.appendChild(k);
  }

  function tipBox(el) { const t = document.createElement('div'); t.className = 'tip'; t.hidden = true; el.appendChild(t); return t; }
  function fillTip(tip, lines) {
    tip.replaceChildren();
    lines.forEach((s, i) => { const d = document.createElement('div'); if (i === 0) d.className = 't'; d.textContent = s; tip.appendChild(d); });
    tip.hidden = false;
  }
  function placeTip(tip, el, px, py) {
    const W = el.clientWidth, tw = tip.offsetWidth;
    tip.style.left = (px + 14 + tw > W ? Math.max(0, px - tw - 14) : px + 14) + 'px';
    tip.style.top = Math.max(0, py - 24) + 'px';
  }

  // Línea temporal con referencias horizontales
  window.lineChart = function (el, cfg) {
    el.replaceChildren();
    key(el, cfg.key);
    const W = Math.max(260, el.clientWidth - 12), H = cfg.height || 260;
    const narrow = W < 520;
    const m = { t: 10, r: 10, b: 24, l: 36 };
    const all = cfg.series.flatMap((s) => s.data.filter((p) => p.y != null).map((p) => p.y)).concat((cfg.refs || []).map((r) => r.y));
    let [y0, y1] = d3.extent(all);
    if (cfg.zero) { y0 = Math.min(0, y0); y1 = Math.max(0, y1); }
    const pad = (y1 - y0) * 0.06;
    const svg = d3.select(el).append('svg').attr('width', W).attr('height', H);
    const yFmt = cfg.yFmt || ((v) => F.int(v));
    const y = d3.scaleLinear().domain([y0 - pad, y1 + pad]).nice();
    const meas = svg.append('g').attr('class', 'axis');
    const tw = (s) => { const t = meas.append('text').text(s); const w = t.node().getComputedTextLength(); t.remove(); return w; };
    m.l = Math.max(24, ...y.ticks(5).map((v) => tw(yFmt(v)))) + 10;
    const labs = (cfg.refs || []).filter((r) => r.label).map((r) => ({ y: r.y, text: narrow && r.short ? r.short : r.label, color: r.color, bold: r.bold }));
    if (labs.length) m.r = Math.min(W * 0.36, Math.max(...labs.map((r) => tw(r.text))) + 12);
    meas.remove();
    const x = d3.scaleUtc().domain(d3.extent(cfg.series[0].data, (p) => p.x)).range([m.l, W - m.r]);
    y.range([H - m.b, m.t]);
    svg.append('g').attr('class', 'grid').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat(''));
    svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat(yFmt)).select('.domain').remove();
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).ticks(Math.max(2, Math.floor((W - m.l - m.r) / 70))).tickFormat(d3.utcFormat('%Y')).tickSizeOuter(0));
    if (cfg.shade) {
      const a = Math.max(m.l, x(cfg.shade.x0)), b = Math.min(W - m.r, x(cfg.shade.x1));
      if (b > a) {
        svg.append('rect').attr('x', a).attr('y', m.t).attr('width', b - a).attr('height', H - m.t - m.b).style('fill', 'var(--band)').style('opacity', 0.18);
        const t = svg.append('text').attr('class', 'lab').attr('y', m.t + 11).text(cfg.shade.label);
        const w = t.node().getComputedTextLength();
        t.attr('x', b - w - 3 > m.l ? b - w - 3 : a + 3);
      }
    }
    if (cfg.area) {
      svg.append('path').datum(cfg.area.data).attr('d', d3.area().defined((p) => p.y != null).x((p) => x(p.x)).y0(y(0)).y1((p) => y(p.y)))
        .style('fill', cfg.area.color).style('opacity', 0.35);
    }
    (cfg.refs || []).filter((r) => !r.noline).forEach((r) => svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(r.y)).attr('y2', y(r.y))
      .style('stroke', r.color || 'var(--ref)').style('stroke-width', r.width || 1.4).style('stroke-dasharray', r.solid ? null : '5 4'));
    cfg.series.forEach((s) => svg.append('path').datum(s.data)
      .attr('d', d3.line().defined((p) => p.y != null).x((p) => x(p.x)).y((p) => y(p.y)))
      .style('fill', 'none').style('stroke', s.color).style('stroke-width', s.width || 1.4));
    dodge(labs.map((r) => ({ r, y: y(r.y) + 4 })), 13, m.t + 4, H - m.b).forEach(({ r, y: ly }) => {
      svg.append('text').attr('class', 'lab').attr('x', W - m.r + 5).attr('y', ly).text(r.text)
        .style('fill', r.color || 'var(--muted)').style('font-weight', r.bold ? 600 : null);
    });
    (cfg.points || []).forEach((p) => svg.append('circle').attr('cx', x(p.x)).attr('cy', y(p.y)).attr('r', 3.5)
      .style('fill', 'var(--fg)').style('stroke', 'var(--panel)').style('stroke-width', 1.5));
    // tooltip (toque o puntero)
    const main = cfg.series[0].data, bis = d3.bisector((p) => p.x).center, tip = tipBox(el);
    const vl = svg.append('line').attr('y1', m.t).attr('y2', H - m.b).style('stroke', 'var(--axis)').style('display', 'none');
    const dot = svg.append('circle').attr('r', 3.5).style('fill', cfg.series[0].color).style('display', 'none');
    const move = (ev) => {
      const [mx] = d3.pointer(ev, svg.node()); const i = bis(main, x.invert(mx)); const p = main[i];
      if (!p || p.y == null) return;
      vl.attr('x1', x(p.x)).attr('x2', x(p.x)).style('display', null);
      dot.attr('cx', x(p.x)).attr('cy', y(p.y)).style('display', null);
      fillTip(tip, [(cfg.tipDate || F.fD)(p.x)].concat(cfg.tip(i)));
      placeTip(tip, el, x(p.x), y(p.y) + (el.querySelector('.key') ? el.querySelector('.key').offsetHeight : 0));
    };
    svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).style('fill', 'transparent')
      .on('pointermove', move).on('pointerdown', move)
      .on('pointerleave', () => { tip.hidden = true; vl.style('display', 'none'); dot.style('display', 'none'); });
  };

  // Barras mensuales positivas/negativas
  window.barsChart = function (el, rows, cfg) {
    el.replaceChildren();
    key(el, cfg.key);
    const W = Math.max(260, el.clientWidth - 12), H = cfg.height || 240, m = { t: 10, r: 10, b: 24, l: 40 };
    const labs = (cfg.refs || []);
    if (labs.length) {
      const meas = d3.select(el).append('svg').attr('width', 0).attr('height', 0).append('text').attr('class', 'lab');
      m.r = Math.max(...labs.map((r) => meas.text(r.label).node().getComputedTextLength())) + 12;
      meas.node().parentNode.remove();
    }
    const x = d3.scaleUtc().domain([rows[0].x, d3.utcMonth.offset(rows[rows.length - 1].x, 1)]).range([m.l, W - m.r]);
    const y = d3.scaleLinear().domain(d3.extent(rows.map((d) => d.y).concat(labs.map((r) => r.y), [0]))).nice().range([H - m.b, m.t]);
    const svg = d3.select(el).append('svg').attr('width', W).attr('height', H);
    svg.append('g').attr('class', 'grid').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickSize(-(W - m.l - m.r)).tickFormat(''));
    const bw = Math.max(0.6, (W - m.l - m.r) / rows.length - 0.3);
    svg.append('g').selectAll('rect').data(rows).join('rect').attr('x', (d) => x(d.x)).attr('width', bw)
      .attr('y', (d) => y(Math.max(0, d.y))).attr('height', (d) => Math.abs(y(d.y) - y(0)))
      .style('fill', (d) => (d.y >= 0 ? 'var(--c0)' : 'var(--c1)')).style('opacity', 0.85);
    svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(0)).attr('y2', y(0)).style('stroke', 'var(--axis)');
    labs.forEach((r) => {
      svg.append('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y(r.y)).attr('y2', y(r.y)).style('stroke', 'var(--ref)').style('stroke-dasharray', '5 4');
      svg.append('text').attr('class', 'lab').attr('x', W - m.r + 5).attr('y', y(r.y) + 4).text(r.label);
    });
    svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(y).ticks(5).tickFormat((v) => (v > 0 ? '+' : '') + v + '%')).select('.domain').remove();
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(x).ticks(Math.max(2, Math.floor((W - m.l - m.r) / 70))).tickFormat(d3.utcFormat('%Y')).tickSizeOuter(0));
    const tip = tipBox(el), bis = d3.bisector((d) => d.x).center;
    const move = (ev) => {
      const [mx] = d3.pointer(ev, svg.node()); const d = rows[bis(rows, x.invert(mx))];
      fillTip(tip, [F.fM(d.x)].concat(cfg.tip(d)));
      placeTip(tip, el, x(d.x), y(d.y) + (el.querySelector('.key') ? el.querySelector('.key').offsetHeight : 0));
    };
    svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', W - m.l - m.r).attr('height', H - m.t - m.b).style('fill', 'transparent')
      .on('pointermove', move).on('pointerdown', move).on('pointerleave', () => { tip.hidden = true; });
  };

  // Barras horizontales del teórico por período con líneas verticales de las cotizaciones de hoy
  window.compChart = function (el, rows, marks, keyItems) {
    el.replaceChildren();
    key(el, keyItems);
    const W = Math.max(260, el.clientWidth - 12), bh = 24, gap = 10;
    const m = { t: 18 + marks.length * 14, r: 12, b: 22, l: 10 };
    const H = m.t + m.b + rows.length * (bh + gap) - gap;
    const svg = d3.select(el).append('svg').attr('width', W).attr('height', H);
    const tx = rows.map((r) => svg.append('text').attr('class', 'lab').text(r.label));
    m.l = Math.min(W * 0.4, Math.max(...tx.map((t) => t.node().getComputedTextLength())) + 10);
    const x = d3.scaleLinear().domain([0, d3.max(rows, (r) => r.v) * 1.16]).range([m.l, W - m.r]);
    tx.forEach((t, i) => t.attr('x', m.l - 6).attr('y', m.t + i * (bh + gap) + bh / 2 + 4).attr('text-anchor', 'end'));
    svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`)
      .call(d3.axisBottom(x).ticks(Math.max(2, Math.floor((W - m.l - m.r) / 80))).tickFormat((v) => '$' + F.int(v)).tickSizeOuter(0)).select('.domain').remove();
    const g = svg.append('g').selectAll('g').data(rows).join('g').attr('transform', (r, i) => `translate(0,${m.t + i * (bh + gap)})`);
    g.append('rect').attr('x', m.l).attr('height', bh).attr('width', (r) => x(r.v) - m.l).style('fill', 'var(--c0)').style('opacity', 0.65).attr('rx', 3);
    g.append('text').attr('class', 'lab').attr('x', (r) => x(r.v) + 4).attr('y', bh / 2 + 4).text((r) => F.ars(r.v)).style('fill', 'var(--fg)');
    marks.slice().sort((a, b) => a.v - b.v).forEach((mk, i) => {
      const px = x(mk.v);
      svg.append('line').attr('x1', px).attr('x2', px).attr('y1', 10 + i * 14 + 3).attr('y2', H - m.b).style('stroke', mk.color).style('stroke-width', 2).style('stroke-dasharray', mk.dash || null);
      const t = svg.append('text').attr('class', 'lab').attr('y', 10 + i * 14).text(mk.label).style('fill', mk.color).style('font-weight', 600);
      const w = t.node().getComputedTextLength();
      t.attr('x', i === 0 ? Math.max(0, px - w - 4) : Math.min(W - w, px + 4));
    });
    const tip = tipBox(el);
    g.append('rect').attr('x', m.l).attr('height', bh).attr('width', W - m.l - m.r).style('fill', 'transparent')
      .on('pointermove pointerdown', (ev, r) => {
        const [mx, my] = d3.pointer(ev, el);
        fillTip(tip, [r.label].concat(r.tip)); placeTip(tip, el, mx, my);
      })
      .on('pointerleave', () => { tip.hidden = true; });
  };
})();
