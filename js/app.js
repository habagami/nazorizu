// 画面操作・ツール・ダイアログ
(function () {
  const NZ = window.NZ;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = NZ.esc;
  const AI_ON = !(NZ.EDITION && NZ.EDITION.aiEnabled === false); // js/config.js で切り替え
  const r2 = (n) => Math.round(n * 100) / 100;

  const st = {
    view: 'plan', // plan=平面図 / elev=展開図
    elevRoom: null,
    project: null,
    settings: NZ.loadSettings(),
    views: { draw: { cx: 5000, cy: 3500, zoom: 0.08 }, sheet: { cx: 210, cy: 148, zoom: 2 } },
    mode: 'draw',
    tool: 'select',
    sel: null,
    temp: null,
    S: 50,
    hist: [],
    hi: -1,
    underSrc: null,
    issues: [],
    issueSel: null,
    last: { kind: 'existing', thick: 120, just: 'center', fixtureType: 'kitchen' },
  };
  NZ.settings = st.settings;
  const P = () => st.project;
  const view = () => st.views[st.mode];

  // ---------- 数値入力(全角・四則演算可) ----------
  function num(v) {
    if (typeof v === 'number') return v;
    let s = String(v || '').replace(/[０-９．＋－ー×＊÷／（）]/g, (c) => ({ '．': '.', '＋': '+', '－': '-', 'ー': '-', '×': '*', '＊': '*', '÷': '/', '／': '/', '（': '(', '）': ')' }[c] || String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
    s = s.replace(/[,\s]/g, '');
    if (!s) return NaN;
    if (!/^[0-9+\-*/().]+$/.test(s)) return NaN;
    try { const r = Function('"use strict";return (' + s + ')')(); return isFinite(r) ? r : NaN; } catch (e) { return NaN; }
  }
  const roundTo = (v) => { const r = +st.settings.round || 1; return Math.round(v / r) * r; };

  // ---------- 履歴・保存 ----------
  const snap = () => JSON.stringify(P(), (k, v) => (k === 'src' ? undefined : v));
  function resetHistory() { st.hist = [snap()]; st.hi = 0; }
  function commit() {
    // 内法(実測値)と接続する壁の厚みから壁の長さを決め直す
    NZ.solveWalls(P());
    st.hist = st.hist.slice(0, st.hi + 1);
    st.hist.push(snap());
    if (st.hist.length > 80) st.hist.shift();
    st.hi = st.hist.length - 1;
    renderAll(); // 入力の途中では知らせない(入れた実寸はいったんそのまま受け付け、辻褄は「辻褄確認」でまとめて見る)
    scheduleSave();
  }
  // 図面の形が変わらない変更(見積の入力など): 履歴に積んで保存するだけで、画面は描き直さない
  function commitData() {
    st.hist = st.hist.slice(0, st.hi + 1);
    st.hist.push(snap());
    if (st.hist.length > 80) st.hist.shift();
    st.hi = st.hist.length - 1;
    scheduleSave();
  }
  function restore(i) {
    const p = JSON.parse(st.hist[i]);
    if (p.underlay) p.underlay.src = st.underSrc;
    st.project = p;
    st.hi = i;
    if (st.sel && !findEl(st.sel)) st.sel = null;
    renderUnderlay();
    renderAll();
    scheduleSave();
  }
  let saveTimer = null;
  function scheduleSave() {
    $('#save-state').textContent = '未保存';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 700);
  }
  async function saveNow() {
    try {
      await NZ.db.saveProject(P());
      localStorage.setItem('naiso-zumen.last', P().id);
      $('#save-state').textContent = '保存済み';
    } catch (e) {
      $('#save-state').textContent = '保存失敗';
    }
  }

  // ---------- 要素検索 ----------
  const COLLS = ['walls', 'columns', 'fixtures', 'labels', 'photos', 'dims', 'lines', 'shapes', 'zones', 'floors'];
  function findEl(id) {
    for (const c of COLLS) {
      const el = P()[c].find((e) => e.id === id);
      if (el) return { coll: c, el };
    }
    return null;
  }
  function removeEl(id) {
    for (const c of COLLS) P()[c] = P()[c].filter((e) => e.id !== id);
  }

  // ---------- つなぎ目を、直角を保ったまま動かす ----------
  // ends の端([壁, 1か2])を (dx, dy) 動かす。横の壁は上下のずれを、縦の壁は左右のずれを反対の端にも伝えて、
  // まっすぐなまま伸び縮み・平行移動させる。ほかの壁の途中に突き当たっている端(T字)もついていく。
  // 壁は、ドラッグを始めたときの位置(orig)から毎回計算し直す。動かした壁の id の集まりを返す
  function orthoShift(orig, ends, dx, dy) {
    const list = P().walls;
    restoreWalls(orig);
    const pos = (w, k) => { const o = orig.get(w.id); return k === 1 ? { x: o.x1, y: o.y1 } : { x: o.x2, y: o.y2 }; };
    const axisOf = (w) => { const o = orig.get(w.id), ax = Math.abs(o.x2 - o.x1), ay = Math.abs(o.y2 - o.y1); return ay <= ax * 0.02 ? 'h' : ax <= ay * 0.02 ? 'v' : null; };
    const moved = new Set();
    for (const [axis, delta, keep] of [['x', dx, 'v'], ['y', dy, 'h']]) {
      if (!delta) continue;
      const set = new Set();
      const queue = [];
      const add = (w, k) => { const key = w.id + ':' + k; if (!set.has(key)) { set.add(key); queue.push([w, k]); } };
      ends.forEach(([w, k]) => add(w, k));
      while (queue.length) {
        const [w, k] = queue.pop(), q = pos(w, k);
        // 同じ点につながっている端
        if (!w['free' + k]) for (const o of list) for (const j of [1, 2]) {
          if (o === w || o['free' + j]) continue;
          const r = pos(o, j);
          if (Math.hypot(r.x - q.x, r.y - q.y) < 2) add(o, j);
        }
        // この向きのずれで傾く壁は、反対の端も一緒に動かす
        if (axisOf(w) !== keep) continue;
        add(w, k === 1 ? 2 : 1);
        // この壁の途中に突き当たっている端(T字)
        const a = pos(w, 1), b = pos(w, 2), L = Math.hypot(b.x - a.x, b.y - a.y) || 1, u = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
        for (const o of list) for (const j of [1, 2]) {
          if (o === w || o['free' + j] || axisOf(o) === axisOf(w)) continue;
          const r = pos(o, j), along = (r.x - a.x) * u.x + (r.y - a.y) * u.y, across = Math.abs((r.x - a.x) * -u.y + (r.y - a.y) * u.x);
          if (along > 1 && along < L - 1 && across <= w.thick / 2 + 5) add(o, j);
        }
      }
      for (const key of set) {
        const [id, k] = [key.slice(0, key.lastIndexOf(':')), key.slice(key.lastIndexOf(':') + 1)];
        const w = list.find((x) => x.id === id);
        w[axis + k] = orig.get(id)[axis + k] + delta;
        moved.add(id);
      }
    }
    return moved;
  }
  const restoreWalls = (orig) => { for (const w of P().walls) Object.assign(w, orig.get(w.id)); };
  const wallCoords = () => new Map(P().walls.map((w) => [w.id, { x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2 }]));
  const changedWalls = (orig) => new Set(P().walls.filter((w) => { const o = orig.get(w.id); return o && Math.max(Math.abs(o.x1 - w.x1), Math.abs(o.y1 - w.y1), Math.abs(o.x2 - w.x2), Math.abs(o.y2 - w.y2)) > 0.5; }).map((w) => w.id));
  // この端に、ほかの壁がつながっているか
  const jointAt = (w, k) => !w['free' + k] && P().walls.some((o) => o !== w && ((!o.free1 && Math.hypot(o.x1 - w['x' + k], o.y1 - w['y' + k]) < 2) || (!o.free2 && Math.hypot(o.x2 - w['x' + k], o.y2 - w['y' + k]) < 2)));

  // ---------- 座標変換 ----------
  const cv = $('#cv');
  function screenToWorld(cx, cy) {
    const r = cv.getBoundingClientRect(), v = view();
    return { x: (cx - r.left - r.width / 2) / v.zoom + v.cx, y: (cy - r.top - r.height / 2) / v.zoom + v.cy };
  }
  function worldToScreen(x, y) {
    const r = cv.getBoundingClientRect(), v = view();
    return { x: (x - v.cx) * v.zoom + r.left + r.width / 2, y: (y - v.cy) * v.zoom + r.top + r.height / 2 };
  }
  function updateView() {
    const r = cv.getBoundingClientRect(), v = view();
    $('#vp').setAttribute('transform', `translate(${r2(r.width / 2 - v.cx * v.zoom)} ${r2(r.height / 2 - v.cy * v.zoom)}) scale(${v.zoom})`);
    updateInfo();
  }
  function updateInfo() {
    const v = view();
    if (st.mode === 'draw') {
      const u = P().underlay;
      $('#info').textContent = `縮尺 1/${st.S}${P().meta.scale === 'auto' ? '(自動)' : ''}  表示 ${Math.round(v.zoom * 1000) / 10}%${u ? (u.calibrated ? '  下図:縮尺合せ済' : '  下図:縮尺未設定') : ''}`;
    } else {
      $('#info').textContent = `用紙 ${P().meta.paper}${P().meta.orient === 'portrait' ? '(縦)' : '(横)'}  縮尺 1/${st.S}`;
    }
  }
  function fitView() {
    const r = cv.getBoundingClientRect();
    const v = view();
    let b;
    if (st.mode === 'sheet') {
      const [W, H] = NZ.paperSize(P().meta);
      b = { x0: 0, y0: 0, x1: W, y1: H };
    } else {
      b = NZ.annotatedBBox(P(), st.S);
      const u = P().underlay;
      if (u && u.visible && !P().walls.length) b = { x0: u.x, y0: u.y, x1: u.x + u.w * u.mmPerPx, y1: u.y + u.h * (u.mmPerPxY || u.mmPerPx) };
    }
    v.cx = (b.x0 + b.x1) / 2; v.cy = (b.y0 + b.y1) / 2;
    v.zoom = Math.min((r.width - 40) / (b.x1 - b.x0), (r.height - 40) / (b.y1 - b.y0));
    updateView();
  }

  // ---------- 描画 ----------
  function renderUnderlay() {
    const g = $('#g-under'), u = P().underlay;
    if (st.mode !== 'draw' || !u || !u.src || !u.visible || !$('#lay-under').checked) { g.innerHTML = ''; return; }
    // 下図は薄い青で表示し、自分で引いた線(墨色)と見分けやすくする
    g.innerHTML = `<filter id="under-tint" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0.213 0.419 0.078 0 0.29  0.132 0.260 0.048 0 0.56  0.045 0.089 0.017 0 0.85  0 0 0 1 0"/></filter>`
      + `<image href="${u.src}" x="${u.x}" y="${u.y}" width="${u.w * u.mmPerPx}" height="${u.h * (u.mmPerPxY || u.mmPerPx)}" opacity="${$('#lay-model').checked ? u.opacity : 1}" preserveAspectRatio="none" filter="url(#under-tint)"/>`;
  }
  function renderAll() {
    st.S = NZ.sheetScale(P());
    $('#proj-name').textContent = P().meta.name || '(無題の図面)';
    if (st.mode === 'draw') {
      $('#g-model').innerHTML = NZ.svgDefs(st.S, 'ed') + NZ.renderModel(P(), st.S, {
        prefix: 'ed',
        zones: $('#lay-zones').checked,
        photos: $('#lay-photos').checked,
        grid: $('#lay-grid').checked,
        dims: $('#lay-dims').checked,
      });
    } else {
      const sh = NZ.renderSheet(P());
      $('#g-model').innerHTML = `<rect x="2" y="2" width="${sh.W}" height="${sh.H}" fill="rgba(0,0,0,.18)"/>` + sh.svg.replace('<svg ', `<svg x="0" y="0" width="${sh.W}" height="${sh.H}" `).replace(/ width="\d+mm" height="\d+mm"/, '');
    }
    cv.classList.toggle('model-off', modelHidden());
    $('#lay-roomdims').checked = P().meta.roomDims === true;
    $('#ts-val').textContent = Math.round(NZ.textScale(P()) * 100) + '%';
    runCheck();
    renderOverlay();
    renderSelbar();
    updateInfo();
    updateWelcome();
    if (st.view === 'elev') renderElev();
    if (st.view === 'est') NZ.renderEstimate();
    if (st.view === 'pers' && NZ.renderPers) NZ.renderPers();
  }

  function renderOverlay() {
    const g = $('#g-over');
    if (st.mode !== 'draw') { g.innerHTML = ''; return; }
    const z = view().zoom, px = (n) => r2(n / z);
    let s = '';
    if (st.multi) for (const id of st.multi) {
      const f = findEl(id);
      if (!f) continue;
      const e = f.el, fr = NZ.wallFrame(e), off = NZ.wallOffset(e), t = e.thick;
      const q = (s0, k) => ({ x: e.x1 + fr.u.x * s0 + fr.n.x * k, y: e.y1 + fr.u.y * s0 + fr.n.y * k });
      const pts = [q(0, off - t / 2), q(fr.L, off - t / 2), q(fr.L, off + t / 2), q(0, off + t / 2)];
      s += `<polygon points="${pts.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' ')}" fill="#E2552D" fill-opacity=".25" stroke="#E2552D" stroke-width="${px(2.5)}"/>`;
    }
    if (st.sel && !st.multi) {
      const f = findEl(st.sel);
      if (f) {
        const e = f.el;
        const sty = `fill="none" stroke="#E2552D" stroke-width="${px(2)}"`;
        if (f.coll === 'walls') {
          const fr = NZ.wallFrame(e), off = NZ.wallOffset(e), t = e.thick;
          const q = (s0, k) => ({ x: e.x1 + fr.u.x * s0 + fr.n.x * k, y: e.y1 + fr.u.y * s0 + fr.n.y * k });
          const pts = [q(0, off - t / 2), q(fr.L, off - t / 2), q(fr.L, off + t / 2), q(0, off + t / 2)];
          s += `<polygon points="${pts.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' ')}" ${sty} fill-opacity=".1"/>`;
          const dash = (k) => (e['free' + k] ? ` stroke-dasharray="${px(3)} ${px(3)}"` : '');
          s += `<circle cx="${e.x1}" cy="${e.y1}" r="${px(11)}" fill="#fff" stroke="#E2552D" stroke-width="${px(2.5)}"${dash(1)}/>`;
          s += `<circle cx="${e.x2}" cy="${e.y2}" r="${px(11)}" fill="${e.free2 ? '#fff' : '#E2552D'}" stroke="${e.free2 ? '#E2552D' : '#fff'}" stroke-width="${px(e.free2 ? 2.5 : 2)}"${dash(2)}/>`;
          if (e.free1 || e.free2) s += `<text x="${(e.x1 + e.x2) / 2}" y="${(e.y1 + e.y2) / 2 - 22 / z}" font-size="${px(12)}" text-anchor="middle" fill="#E2552D">切り離し中</text>`;
          s += `<text x="${e.x1}" y="${e.y1 - 16 / z}" font-size="${px(12)}" text-anchor="middle" fill="#E2552D">始点</text>`;
        } else {
          const b = elBBox(f);
          s += `<rect x="${r2(b.x0)}" y="${r2(b.y0)}" width="${r2(b.x1 - b.x0)}" height="${r2(b.y1 - b.y0)}" ${sty} stroke-dasharray="${px(6)} ${px(4)}"/>`;
          if (f.coll === 'fixtures') for (const h of toiletHandles(e)) {
            if (h.line) s += `<line x1="${r2(h.line.x)}" y1="${r2(h.line.y)}" x2="${r2(h.x)}" y2="${r2(h.y)}" stroke="#E2552D" stroke-width="${px(1.5)}" stroke-dasharray="${px(4)} ${px(3)}"/>`;
            s += `<circle cx="${r2(h.x)}" cy="${r2(h.y)}" r="${px(h.r)}" fill="${h.fill}" stroke="${h.fill === '#fff' ? '#E2552D' : '#fff'}" stroke-width="${px(2.5)}"/>`;
            if (h.label) s += `<text x="${r2(h.x)}" y="${r2(h.y - (h.r + 6) / z)}" font-size="${px(11)}" text-anchor="middle" fill="#E2552D" stroke="#fff" stroke-width="${px(3)}" paint-order="stroke">${h.label}</text>`;
          }
          if (f.coll === 'shapes') for (const q of e.pts) s += `<circle cx="${r2(q.x)}" cy="${r2(q.y)}" r="${px(10)}" fill="#fff" stroke="#E2552D" stroke-width="${px(2.5)}"/>`;
          if (f.coll === 'lines' && !e.rect) for (const q of [{ x: e.x1, y: e.y1 }, { x: e.x2, y: e.y2 }]) s += `<circle cx="${r2(q.x)}" cy="${r2(q.y)}" r="${px(11)}" fill="#fff" stroke="#E2552D" stroke-width="${px(2.5)}"/>`;
          if (f.coll === 'floors' || f.coll === 'zones' || (f.coll === 'lines' && e.rect)) {
            for (const h of rectHandles(e)) s += `<circle cx="${r2(h.x)}" cy="${r2(h.y)}" r="${px(h.k.length === 2 ? 11 : 9)}" fill="#fff" stroke="#E2552D" stroke-width="${px(2.5)}"/>`;
          }
        }
      }
    }
    if ($('#lay-check').checked && !modelHidden()) s += issueMarkers(px);
    const t = st.temp;
    if (t) {
      if (t.erase) s += eraseMarks(px);
      if (t.pts && t.pts.length > 1) s += `<polyline points="${t.pts.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' ')}" fill="none" stroke="#E2552D" stroke-width="${px(3)}" stroke-linecap="round" stroke-linejoin="round" opacity=".8"/>`;
      if (t.wall) s += `<g opacity=".75">${NZ.renderModel({ walls: [t.wall], columns: [], fixtures: [], labels: [], dims: [], zones: [], grid: { xs: [], ys: [], visible: false } }, st.S, { prefix: 'tw' })}</g>`;
      if (t.line) s += `<line x1="${t.line.a.x}" y1="${t.line.a.y}" x2="${t.line.b.x}" y2="${t.line.b.y}" stroke="#E2552D" stroke-width="${px(3)}"/>` + [t.line.a, t.line.b].map((p) => `<circle cx="${p.x}" cy="${p.y}" r="${px(6)}" fill="#E2552D"/>`).join('');
      if (t.rect) s += `<rect x="${Math.min(t.rect.a.x, t.rect.b.x)}" y="${Math.min(t.rect.a.y, t.rect.b.y)}" width="${Math.abs(t.rect.b.x - t.rect.a.x)}" height="${Math.abs(t.rect.b.y - t.rect.a.y)}" fill="rgba(226,85,45,.10)" stroke="#E2552D" stroke-width="${px(2)}" stroke-dasharray="${px(6)} ${px(4)}"/>`;
      if (t.snap) s += `<circle cx="${t.snap.x}" cy="${t.snap.y}" r="${px(9)}" fill="none" stroke="#E2552D" stroke-width="${px(2.5)}"/>`;
      if (t.label) s += `<text x="${t.label.x}" y="${t.label.y}" font-size="${px(15)}" fill="#E2552D" font-weight="700" text-anchor="middle" paint-order="stroke" stroke="#fff" stroke-width="${px(4)}">${esc(t.label.text)}</text>`;
    }
    g.innerHTML = s;
  }

  function elBBox(f) {
    const e = f.el;
    switch (f.coll) {
      case 'columns': return { x0: e.x - e.w / 2, y0: e.y - e.d / 2, x1: e.x + e.w / 2, y1: e.y + e.d / 2 };
      case 'fixtures': {
        const a = ((e.rot || 0) * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
        const hw = (e.w * c + e.d * s) / 2, hd = (e.w * s + e.d * c) / 2;
        return { x0: e.x - hw, y0: e.y - hd, x1: e.x + hw, y1: e.y + hd };
      }
      case 'photos': { const r = NZ.PHOTO_R * st.S; return { x0: e.x - r, y0: e.y - r, x1: e.x + r, y1: e.y + r }; }
      case 'labels': { const fs = (e.size || 3.5) * st.S, w = Math.max(2, e.text.length) * fs * 0.55; return { x0: e.x - w, y0: e.y - fs, x1: e.x + w, y1: e.y + (e.sub ? fs * 1.2 : fs * 0.3) }; }
      case 'shapes': { const xs = e.pts.map((q) => q.x), ys = e.pts.map((q) => q.y); return { x0: Math.min(...xs) - 40, y0: Math.min(...ys) - 40, x1: Math.max(...xs) + 40, y1: Math.max(...ys) + 40 }; }
      case 'lines': return e.rect ? { x0: e.x - 30, y0: e.y - 30, x1: e.x + e.w + 30, y1: e.y + e.h + 30 } : { x0: Math.min(e.x1, e.x2) - 40, y0: Math.min(e.y1, e.y2) - 40, x1: Math.max(e.x1, e.x2) + 40, y1: Math.max(e.y1, e.y2) + 40 };
      case 'dims': return { x0: Math.min(e.x1, e.x2) - 50, y0: Math.min(e.y1, e.y2) - 50, x1: Math.max(e.x1, e.x2) + 50, y1: Math.max(e.y1, e.y2) + 50 };
      case 'zones':
      case 'floors': return { x0: e.x, y0: e.y, x1: e.x + e.w, y1: e.y + e.h };
    }
    return { x0: 0, y0: 0, x1: 0, y1: 0 };
  }

  // ---------- ヒットテスト ----------
  function distToSeg(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
    return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
  }
  function wallFaceDist(w, p) {
    const fr = NZ.wallFrame(w), off = NZ.wallOffset(w);
    const c = { x: fr.n.x * off, y: fr.n.y * off };
    return distToSeg(p, { x: w.x1 + c.x, y: w.y1 + c.y }, { x: w.x2 + c.x, y: w.y2 + c.y }) - w.thick / 2;
  }
  function hitTest(p) {
    // 指は先が太いので、ペンやマウスより広めに拾う
    const tol = (lastPointerType === 'touch' ? 28 : 14) / view().zoom;
    const pr = P();
    if ($('#lay-photos').checked) for (const ph of [...(pr.photos || [])].reverse()) if (Math.hypot(p.x - ph.x, p.y - ph.y) <= NZ.PHOTO_R * st.S + tol) return ph.id;
    for (const l of [...pr.labels].reverse()) { const b = elBBox({ coll: 'labels', el: l }); if (p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1) return l.id; }
    for (const sh of [...(pr.shapes || [])].reverse()) {
      const q = sh.pts, n = sh.closed ? q.length : q.length - 1;
      for (let i = 0; i < n; i++) if (distToSeg(p, q[i], q[(i + 1) % q.length]) < tol) return sh.id;
      if (sh.closed && sh.fill && sh.fill !== 'none') { // 塗りのある形は中をタップしても選べる
        let inside = false;
        for (let i = 0, j = q.length - 1; i < q.length; j = i++) if ((q[i].y > p.y) !== (q[j].y > p.y) && p.x < ((q[j].x - q[i].x) * (p.y - q[i].y)) / (q[j].y - q[i].y) + q[i].x) inside = !inside;
        if (inside) return sh.id;
      }
    }
    for (const l of [...(pr.lines || [])].reverse()) {
      if (l.rect) {
        const q = [{ x: l.x, y: l.y }, { x: l.x + l.w, y: l.y }, { x: l.x + l.w, y: l.y + l.h }, { x: l.x, y: l.y + l.h }];
        if (q.some((a, i) => distToSeg(p, a, q[(i + 1) % 4]) < tol)) return l.id;
      } else if (distToSeg(p, { x: l.x1, y: l.y1 }, { x: l.x2, y: l.y2 }) < tol) return l.id;
    }
    for (const f of [...pr.fixtures].reverse()) {
      const a = (-(f.rot || 0) * Math.PI) / 180, dx = p.x - f.x, dy = p.y - f.y;
      const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
      if (Math.abs(lx) <= f.w / 2 + tol / 2 && Math.abs(ly) <= f.d / 2 + tol / 2) return f.id;
    }
    for (const d of pr.dims) if (distToSeg(p, { x: d.x1, y: d.y1 }, { x: d.x2, y: d.y2 }) < tol + Math.abs(d.offset || 0) * st.S) {
      // オフセット線上も判定
      const L = Math.hypot(d.x2 - d.x1, d.y2 - d.y1) || 1, nx = -(d.y2 - d.y1) / L, ny = (d.x2 - d.x1) / L, o = (d.offset || 0) * st.S;
      if (distToSeg(p, { x: d.x1 + nx * o, y: d.y1 + ny * o }, { x: d.x2 + nx * o, y: d.y2 + ny * o }) < tol) return d.id;
    }
    for (const c of pr.columns) if (Math.abs(p.x - c.x) <= c.w / 2 + tol / 2 && Math.abs(p.y - c.y) <= c.d / 2 + tol / 2) return c.id;
    let best = null, bd = Infinity;
    for (const w of pr.walls) { const d = wallFaceDist(w, p); if (d < tol && d < bd) { bd = d; best = w.id; } }
    if (best) return best;
    for (const z of [...pr.zones].reverse()) if (p.x >= z.x && p.x <= z.x + z.w && p.y >= z.y && p.y <= z.y + z.h) return z.id;
    for (const z of [...pr.floors].reverse()) if (p.x >= z.x && p.x <= z.x + z.w && p.y >= z.y && p.y <= z.y + z.h) return z.id;
    return null;
  }

  // ---------- スナップ ----------
  function snapPoint(p, exclude, forWall) {
    const skip = exclude instanceof Set ? exclude : new Set([exclude]);
    if (!$('#opt-snap').checked) return null;
    const tol = 12 / view().zoom;
    let best = null, bd = tol;
    const cand = (x, y) => { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = { x, y }; } };
    for (const w of P().walls) { if (skip.has(w.id)) continue; cand(w.x1, w.y1); cand(w.x2, w.y2); }
    // 壁の端点は柱の角に吸着させない(壁の芯が柱の角に来て、壁の半分の厚みだけずれるため)。柱の面には snapEndToColumn で合わせる
    if (!forWall) for (const c of P().columns) {
      cand(c.x, c.y);
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) cand(c.x + (sx * c.w) / 2, c.y + (sy * c.d) / 2);
    }
    const g = P().grid;
    if (g.visible) for (const x of g.xs) for (const y of g.ys) cand(x, y);
    return best;
  }
  // ---------- 面の吸着 ----------
  // 壁・柱の「面」の線の一覧。h: 水平な線(y = v、x は a〜b の範囲) / v: 垂直な線(x = v、y は a〜b)
  // kind: face=面、end=壁の端、center=壁の芯
  function faceLines(excludeId) {
    const H = [], V = [];
    for (const w of P().walls) {
      if (w.id === excludeId) continue;
      const fr = NZ.wallFrame(w), off = NZ.wallOffset(w), t = +w.thick || 0;
      // 角でつながる壁があると、描画では相手の厚みの半分だけ伸びて角が閉じる(render.js の endExtensions と同じ)
      let e0 = 0, e1 = 0;
      for (const o of P().walls) {
        if (o === w) continue;
        for (const q of [{ x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 }]) {
          if (Math.hypot(q.x - w.x1, q.y - w.y1) < 2) e0 = Math.max(e0, o.thick / 2);
          if (Math.hypot(q.x - w.x2, q.y - w.y2) < 2) e1 = Math.max(e1, o.thick / 2);
        }
      }
      if (Math.abs(fr.u.x) >= 0.996) {
        const c = w.y1 + fr.n.y * off, x0 = Math.min(w.x1, w.x2), x1 = Math.max(w.x1, w.x2);
        const ext0 = w.x1 <= w.x2 ? e0 : e1, ext1 = w.x1 <= w.x2 ? e1 : e0;
        const a = x0 - ext0, b = x1 + ext1;
        H.push({ v: c - t / 2, a, b, kind: 'face' }, { v: c + t / 2, a, b, kind: 'face' }, { v: c, a, b, kind: 'center' });
        V.push({ v: a, a: c - t / 2, b: c + t / 2, kind: 'end' }, { v: b, a: c - t / 2, b: c + t / 2, kind: 'end' });
      } else if (Math.abs(fr.u.y) >= 0.996) {
        const c = w.x1 + fr.n.x * off, y0 = Math.min(w.y1, w.y2), y1 = Math.max(w.y1, w.y2);
        const ext0 = w.y1 <= w.y2 ? e0 : e1, ext1 = w.y1 <= w.y2 ? e1 : e0;
        const a = y0 - ext0, b = y1 + ext1;
        V.push({ v: c - t / 2, a, b, kind: 'face' }, { v: c + t / 2, a, b, kind: 'face' }, { v: c, a, b, kind: 'center' });
        H.push({ v: a, a: c - t / 2, b: c + t / 2, kind: 'end' }, { v: b, a: c - t / 2, b: c + t / 2, kind: 'end' });
      }
    }
    for (const c of P().columns) {
      if (c.id === excludeId) continue;
      V.push({ v: c.x - c.w / 2, a: c.y - c.d / 2, b: c.y + c.d / 2, kind: 'face' }, { v: c.x + c.w / 2, a: c.y - c.d / 2, b: c.y + c.d / 2, kind: 'face' });
      H.push({ v: c.y - c.d / 2, a: c.x - c.w / 2, b: c.x + c.w / 2, kind: 'face' }, { v: c.y + c.d / 2, a: c.x - c.w / 2, b: c.x + c.w / 2, kind: 'face' });
    }
    return { H, V };
  }
  // 四角(中心 x,y、半幅 hw、半奥行 hd)の辺を、近くの壁・柱の面にそろえる。centers=true なら柱の中心を壁の芯にも合わせる
  function snapRect(x, y, hw, hd, excludeId, centers) {
    if (!$('#opt-snap').checked) return { x, y, sx: false, sy: false };
    const tol = 16 / view().zoom, L = faceLines(excludeId);
    const best = (lines, pos, half, lo, hi) => {
      let d = null;
      for (const l of lines) {
        if (l.b < lo - tol || l.a > hi + tol) continue; // 横の範囲が離れている線は使わない
        const cand = l.kind === 'center' ? (centers ? [l.v - pos] : []) : [l.v - (pos - half), l.v - (pos + half)];
        for (const c of cand) if (Math.abs(c) <= tol && (d === null || Math.abs(c) < Math.abs(d))) d = c;
      }
      return d;
    };
    const dx = best(L.V, x, hw, y - hd, y + hd);
    const nx = x + (dx || 0);
    const dy = best(L.H, y, hd, nx - hw, nx + hw);
    return { x: nx, y: y + (dy || 0), sx: dx !== null, sy: dy !== null };
  }
  // 設備の向き(0/90/180/270)に応じた半幅・半奥行
  const fixHalf = (f) => { const r = (((+f.rot || 0) % 180) + 180) % 180; return r === 90 ? [f.d / 2, f.w / 2] : r === 0 ? [f.w / 2, f.d / 2] : null; };
  function snapElement(f) {
    if (f.coll === 'columns') { const e = f.el, r = snapRect(e.x, e.y, e.w / 2, e.d / 2, e.id, true); e.x = r.x; e.y = r.y; return r.sx || r.sy; }
    if (f.coll === 'fixtures') { const e = f.el, h = fixHalf(e); if (!h) return false; const r = snapRect(e.x, e.y, h[0], h[1], e.id, false); e.x = r.x; e.y = r.y; return r.sx || r.sy; }
    return false;
  }
  // 壁の端点 np(向き dir で伸びる壁の先端)を、柱の面に合わせる
  function snapEndToColumn(np, dir, excludeId) {
    if (!$('#opt-snap').checked) return null;
    const tol = 16 / view().zoom;
    let best = null;
    for (const c of P().columns) {
      if (c.id === excludeId) continue;
      if (Math.abs(dir.x) >= 0.996) {
        if (np.y < c.y - c.d / 2 - 1 || np.y > c.y + c.d / 2 + 1) continue;
        for (const fx of [c.x - c.w / 2, c.x + c.w / 2]) { const d = Math.abs(fx - np.x); if (d <= tol && (!best || d < best.d)) best = { d, p: { x: fx, y: np.y } }; }
      } else if (Math.abs(dir.y) >= 0.996) {
        if (np.x < c.x - c.w / 2 - 1 || np.x > c.x + c.w / 2 + 1) continue;
        for (const fy of [c.y - c.d / 2, c.y + c.d / 2]) { const d = Math.abs(fy - np.y); if (d <= tol && (!best || d < best.d)) best = { d, p: { x: np.x, y: fy } }; }
      }
    }
    return best ? best.p : null;
  }

  function orthoDir(dir) {
    if (!$('#opt-ortho').checked) return dir;
    const ang = Math.atan2(dir.y, dir.x);
    const q = Math.round(ang / (Math.PI / 2)) * (Math.PI / 2);
    if (Math.abs(ang - q) < (10 * Math.PI) / 180) return { x: Math.round(Math.cos(q)), y: Math.round(Math.sin(q)) };
    const q45 = Math.round(ang / (Math.PI / 4)) * (Math.PI / 4);
    if (Math.abs(ang - q45) < (4 * Math.PI) / 180) return { x: Math.cos(q45), y: Math.sin(q45) };
    return dir;
  }
  // なぞった点列を直線に当てはめ(主成分方向)
  function fitStroke(pts) {
    const a = pts[0], b = pts[pts.length - 1];
    let mx = 0, my = 0;
    for (const p of pts) { mx += p.x; my += p.y; }
    mx /= pts.length; my /= pts.length;
    let sxx = 0, sxy = 0, syy = 0;
    for (const p of pts) { const dx = p.x - mx, dy = p.y - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    let dir = { x: Math.cos(th), y: Math.sin(th) };
    if ((b.x - a.x) * dir.x + (b.y - a.y) * dir.y < 0) dir = { x: -dir.x, y: -dir.y };
    const proj = (p) => { const t = (p.x - mx) * dir.x + (p.y - my) * dir.y; return { x: mx + dir.x * t, y: my + dir.y * t }; };
    const A = proj(a), B = proj(b);
    return { A, B, dir, len: Math.hypot(B.x - A.x, B.y - A.y) };
  }

  // 壁端点を移動(接続している他の壁の端点も追従)
  function moveWallEnd(w, which, np) {
    const ox = which === 1 ? w.x1 : w.x2, oy = which === 1 ? w.y1 : w.y2;
    // 「切り離す」を押した端(free1/free2)は、ほかの壁を連れて動かさない・連れて動かされない
    if (!w['free' + which]) for (const o of P().walls) {
      if (o === w) continue;
      if (!o.free1 && Math.hypot(o.x1 - ox, o.y1 - oy) < 2) { o.x1 = np.x; o.y1 = np.y; }
      if (!o.free2 && Math.hypot(o.x2 - ox, o.y2 - oy) < 2) { o.x2 = np.x; o.y2 = np.y; }
    }
    if (which === 1) { w.x1 = np.x; w.y1 = np.y; } else { w.x2 = np.x; w.y2 = np.y; }
  }

  // ---------- 入力(ペン/指) ----------
  const pointers = new Map();
  let gesture = null, action = null, lastTap = { t: 0, id: null }, lastPointerType = 'mouse';
  let insertWall = null; // 「窓・扉を入れる」で、窓・扉にする範囲を決めている壁
  let insertPick = null; // 1点目(壁の始点からの距離 s と、その点)
  // 複数の壁を選んでいるとき(直交でつなぐ用)。null なら1つだけ選ぶふつうの選び方
  st.multi = null;
  let spaceDown = false;

  // 「作成した図面」をオフにして下図だけを見ている間は、移動と拡大だけ(見えない物を直さないように)。縮尺合せは使える
  const modelHidden = () => st.mode === 'draw' && !$('#lay-model').checked;
  cv.addEventListener('pointerdown', (e) => {
    try { cv.setPointerCapture(e.pointerId); } catch (err) { /* 合成イベント等 */ }
    // 画面に触れている指がないのに、前の指の記録が残っていたら消す
    // (離したことが伝わらなかった指が残ると、次の操作がすべて「図面を動かす」になってしまうため)
    if (e.isPrimary && pointers.size) { pointers.clear(); gesture = null; if (action) { action = null; st.temp = null; } }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    lastPointerType = e.pointerType;
    const isTouch = e.pointerType === 'touch';
    if (pointers.size >= 2 || e.button === 1 || e.button === 2 || spaceDown || st.mode === 'sheet' || (modelHidden() && st.tool !== 'calib') || (isTouch && !$('#opt-finger').checked)) {
      if (action) { action = null; st.temp = null; renderOverlay(); }
      startGesture();
      // 「指1本で描く」がオフでも、動かさずに離したタップは、選ぶ・柱・部屋名などの操作として受け付ける
      if (pointers.size === 1 && st.mode !== 'sheet' && !modelHidden() && e.button === 0) gesture.tap = { id: e.pointerId, x: e.clientX, y: e.clientY };
      return;
    }
    const p = screenToWorld(e.clientX, e.clientY);
    action = { id: e.pointerId, start: p, startScr: { x: e.clientX, y: e.clientY }, pts: [p], moved: false };
    toolDown(p, e);
  });
  cv.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, Object.assign(pointers.get(e.pointerId), { x: e.clientX, y: e.clientY }));
    if (gesture) {
      if (gesture.tap && Math.hypot(e.clientX - gesture.tap.x, e.clientY - gesture.tap.y) > 8) gesture.tap = null;
      moveGesture(); return;
    }
    if (action && action.id === e.pointerId) {
      const p = screenToWorld(e.clientX, e.clientY);
      if (Math.hypot(e.clientX - action.startScr.x, e.clientY - action.startScr.y) > 6) action.moved = true;
      action.pts.push(p);
      toolMove(p, e);
    }
  });
  // 右クリック(トラックパッドの2本指タップ): 選んだ図形・トイレのタンクの「点」を消す。辺の上なら点を足す
  cv.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (st.mode !== 'draw' || !st.sel) return;
    const f = findEl(st.sel);
    if (!f) return;
    let pts = null, ox = 0, oy = 0, min = 3;
    if (f.coll === 'shapes') { pts = f.el.pts; min = f.el.closed ? 3 : 2; }
    else if (f.coll === 'fixtures' && toiletHandles(f.el).length) { pts = ensureTkPts(f.el); ox = f.el.x; oy = f.el.y; }
    if (!pts) return;
    const p = screenToWorld(e.clientX, e.clientY), z = view().zoom, tol = (lastPointerType === 'touch' ? 26 : 14) / z;
    const i = pts.findIndex((q) => Math.hypot(p.x - (ox + q.x), p.y - (oy + q.y)) < tol);
    if (i >= 0) {
      if (pts.length <= min) { toast(`これ以上は消せません(最低${min}点)`); return; }
      pts.splice(i, 1);
      commit();
      return;
    }
    const closed = f.coll === 'fixtures' || f.el.closed, n = closed ? pts.length : pts.length - 1;
    let best = -1, bd = tol * 1.4, bp = null;
    for (let k = 0; k < n; k++) {
      const a = { x: ox + pts[k].x, y: oy + pts[k].y }, b = { x: ox + pts[(k + 1) % pts.length].x, y: oy + pts[(k + 1) % pts.length].y };
      const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
      const q = { x: a.x + dx * t, y: a.y + dy * t }, dd = Math.hypot(p.x - q.x, p.y - q.y);
      if (dd < bd) { bd = dd; best = k; bp = q; }
    }
    if (best >= 0) { pts.splice(best + 1, 0, Object.assign({}, { x: Math.round(bp.x - ox), y: Math.round(bp.y - oy) })); commit(); }
  });
  const endPointer = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (gesture) {
      const tap = gesture.tap;
      if (pointers.size === 0) gesture = null; else startGesture();
      if (tap && tap.id === e.pointerId && e.type === 'pointerup' && pointers.size === 0) {
        const p = screenToWorld(e.clientX, e.clientY);
        action = { id: e.pointerId, start: p, startScr: { x: e.clientX, y: e.clientY }, pts: [p], moved: false };
        toolDown(p, e);
        const a = action; action = null;
        toolUp(p, a, e);
      }
      return;
    }
    if (action && action.id === e.pointerId) {
      const a = action;
      action = null;
      if (e.type === 'pointercancel') { st.temp = null; renderOverlay(); return; }
      toolUp(screenToWorld(e.clientX, e.clientY), a, e);
    }
  };
  cv.addEventListener('pointerup', endPointer);
  cv.addEventListener('pointercancel', endPointer);
  // 指を離したことが別の形で伝わった場合も、記録を消す
  cv.addEventListener('lostpointercapture', (e) => { if (pointers.has(e.pointerId)) endPointer({ pointerId: e.pointerId, type: 'pointercancel', clientX: e.clientX, clientY: e.clientY }); });
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  // 画面の位置(clientX, clientY)を中心に拡大・縮小する
  function zoomAt(factor, clientX, clientY) {
    const v = view(), before = screenToWorld(clientX, clientY);
    v.zoom = Math.max(0.005, Math.min(st.mode === 'sheet' ? 40 : 2, v.zoom * factor));
    const after = screenToWorld(clientX, clientY);
    v.cx += before.x - after.x; v.cy += before.y - after.y;
    updateView(); renderOverlay();
  }
  // 2本指のなぞり(マウスのホイール)は画面の移動。2本指でつまむ/Ctrl(⌘)+ホイールは拡大・縮小
  cv.addEventListener('wheel', (e) => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    let dx = e.deltaX * unit, dy = e.deltaY * unit;
    if (e.ctrlKey || e.metaKey) { zoomAt(Math.exp(-Math.max(-30, Math.min(30, dy)) * 0.01), e.clientX, e.clientY); return; }
    if (e.shiftKey && !dx) { dx = dy; dy = 0; }
    const v = view();
    v.cx += dx / v.zoom; v.cy += dy / v.zoom;
    updateView(); renderOverlay();
  }, { passive: false });
  // 道具の列や一覧の上でつまんでも、ページ全体が拡大しないようにする
  // (拡大されると、左の道具や一覧の「×」が画面の外へ出て、戻せなくなるため)
  document.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false, capture: true });
  // Safari のトラックパッドのピンチ(指で触れているときは、上の pointer の処理が受け持つ)
  let pinchScale = 1;
  document.addEventListener('gesturestart', (e) => { e.preventDefault(); pinchScale = 1; });
  document.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    if (!pointers.size && e.target.closest && e.target.closest('#cv')) zoomAt(e.scale / pinchScale, e.clientX, e.clientY);
    pinchScale = e.scale;
  });
  // 何かの拍子に画面の枠がずれても、すぐ戻す
  document.addEventListener('scroll', (e) => {
    const el = e.target === document ? document.scrollingElement : e.target;
    if (el && (el === document.scrollingElement || el === document.body || el.id === 'app' || el.id === 'stage')) { el.scrollLeft = 0; el.scrollTop = 0; }
  }, true);
  const zoomCenter = (f) => { const r = cv.getBoundingClientRect(); zoomAt(f, r.left + r.width / 2, r.top + r.height / 2); };
  $('#zoom-in').onclick = () => zoomCenter(1.3);
  $('#zoom-out').onclick = () => zoomCenter(1 / 1.3);
  // iPhoneのSafariで、図面の上の指の動きがページのスクロールや拡大に使われないようにする
  // 展開図・見積・パース・寸法チェックの一覧は、指でスクロールできるようにする
  $('#stage').addEventListener('touchmove', (e) => { if (!e.target.closest('.elev, .issues')) e.preventDefault(); }, { passive: false });

  function startGesture() {
    const pts = [...pointers.values()];
    const c = pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length }), { x: 0, y: 0 });
    const d = pts.length > 1 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0;
    gesture = { c, d, world: screenToWorld(c.x, c.y), zoom: view().zoom };
  }
  function moveGesture() {
    const pts = [...pointers.values()];
    const c = pts.reduce((a, p) => ({ x: a.x + p.x / pts.length, y: a.y + p.y / pts.length }), { x: 0, y: 0 });
    const v = view();
    if (pts.length > 1 && gesture.d > 0) {
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      v.zoom = gesture.zoom * (d / gesture.d);
    }
    const r = cv.getBoundingClientRect();
    v.cx = gesture.world.x - (c.x - r.left - r.width / 2) / v.zoom;
    v.cy = gesture.world.y - (c.y - r.top - r.height / 2) / v.zoom;
    updateView(); renderOverlay();
  }

  // ---------- ツール ----------
  const HINTS = {
    select: 'タップで選ぶ ・ ドラッグで動かす(何もない所は画面が動く) ・ 2回タップで直す',
    erase: '消したい物をタップ ・ なぞると、なぞった物をまとめて消す(間違えたら右上の「戻す」)',
    wall: '測った壁をなぞる → 長さを入れる',
    column: '柱の位置をタップ',
    fixture: '設備を置く所をタップ',
    furniture: '家具を置く所をタップ',
    floor: '床の範囲を指で囲む',
    dim: '測った2点の間をなぞる',
    line: '点線・破線を引く所を、端から端までなぞる(例: 上にある棚の線)',
    trace: '下図の線で囲まれた形の中をタップ → その形を図形にします(便器・浴槽・流しなど)',
    shape: '自由に図形を描く: 形をなぞる(丸・曲がった線・L字など)。描いたあと点を引いて整えられる',
    linebox: '点線の枠(上にある棚・吊戸棚など)を、対角に囲む',
    text: '部屋名を入れる所をタップ',
    photo: '写真を撮った所をタップ',
    zone: 'キッチン・トイレ・浴室の範囲を囲む',
    balcony: 'バルコニーの範囲を、建物の壁の角から外へ囲む',
    calib: '長さの分かる所をなぞる → 実寸を入れる',
    opening: '壁の上で、窓・扉の両端を1点ずつタップ(なぞってもよい)',
  };
  function setTool(t) {
    insertWall = null; insertPick = null;
    if (st.multi) { st.multi = null; renderSelbar(); }
    st.tool = t;
    st.temp = null;
    if (t !== 'select') st.welcomeOff = true;
    $$('#tools button').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
    $('#hint').textContent = HINTS[t] || '';
    $('#fit4-btn').classList.toggle('hidden', !(t === 'calib' && P().underlay));
    // 描く・消す道具を選んだら、隠していた図面を戻す
    if (t !== 'select' && t !== 'calib' && !$('#lay-model').checked) { $('#lay-model').checked = true; renderUnderlay(); renderAll(); }
    renderOverlay();
    updateWelcome();
  }

  // 「自由」にしたトイレの、タンク・便器をつかむ印(図面の座標・図面の向きで動く)
  function ensureTkPts(e) {
    e.opt = e.opt || {};
    if (!Array.isArray(e.opt.tkPts) || e.opt.tkPts.length < 3) e.opt.tkPts = NZ.toiletTankPts(e).map((q) => ({ x: q.x, y: q.y }));
    return e.opt.tkPts;
  }
  function toiletHandles(e) {
    if (!e || e.type !== 'toilet' || NZ.fixtureOpt(e, 'tank') !== 'free') return [];
    const o = (k) => +NZ.fixtureOpt(e, k) || 0, out = [], pts = NZ.toiletTankPts(e);
    const W = (q) => ({ x: e.x + q.x, y: e.y + q.y });
    // タンク: 四隅(頂点)・辺の中点(新しい頂点を足す)・中央(全体を動かす)・向き(全体を回す)
    pts.forEach((q, i) => { const w = W(q); out.push({ part: 'tk', mode: 'v', i, x: w.x, y: w.y, r: 12, fill: '#E2552D', pri: 1, label: i === 0 ? 'タンクの角' : '' }); });
    pts.forEach((q, i) => { const n = pts[(i + 1) % pts.length], w = W({ x: (q.x + n.x) / 2, y: (q.y + n.y) / 2 }); out.push({ part: 'tk', mode: 'add', i, x: w.x, y: w.y, r: 7, fill: '#fff', pri: 4, label: '' }); });
    const cx = pts.reduce((s0, q) => s0 + q.x, 0) / pts.length, cy = pts.reduce((s0, q) => s0 + q.y, 0) / pts.length;
    out.push({ part: 'tk', mode: 'move', x: e.x + cx, y: e.y + cy, r: 12, fill: '#1c7c54', pri: 3, label: 'タンク全体' });
    out.push({ part: 'tk', mode: 'rot', x: e.x + cx + 240, y: e.y + cy, line: { x: e.x + cx, y: e.y + cy }, r: 11, fill: '#fff', pri: 2, label: 'タンクを回す' });
    // 便器(だ円): 中心(動かす)・幅・長さ・向き
    const bx = e.x + o('bwX'), by = e.y + o('bwY'), a = (o('bwAng') * Math.PI) / 180, bw = Math.max(50, o('bwW')), bl = Math.max(50, o('bwL'));
    const ax = (u, v) => ({ x: bx + u * Math.cos(a) - v * Math.sin(a), y: by + u * Math.sin(a) + v * Math.cos(a) });
    out.push({ part: 'bw', mode: 'move', x: bx, y: by, r: 12, fill: '#1c7c54', pri: 3, label: '便器全体' });
    const pw = ax(bw / 2, 0), pl = ax(0, bl / 2), pr = ax(0, -bl / 2 - 120);
    out.push({ part: 'bw', mode: 'w', x: pw.x, y: pw.y, r: 10, fill: '#E2552D', pri: 1, label: '便器の幅' });
    out.push({ part: 'bw', mode: 'l', x: pl.x, y: pl.y, r: 10, fill: '#E2552D', pri: 1, label: '便器の長さ' });
    out.push({ part: 'bw', mode: 'rot', x: pr.x, y: pr.y, line: { x: bx, y: by }, r: 11, fill: '#fff', pri: 2, label: '便器を回す' });
    return out;
  }
  function toolDown(p) {
    const t = st.tool;
    if (insertWall || t === 'opening') { st.temp = Object.assign({}, insertPick ? { snap: insertPick.pt } : {}, { pts: [p] }); renderOverlay(); return; }
    if (t === 'erase') { st.temp = { pts: [p], erase: new Set() }; eraseCollect(p); renderOverlay(); return; }
    if (t === 'select' && st.multi) { action.hit = hitTest(p); return; }
    if (t === 'select') {
      // 選択中の壁の端点を優先
      const z = view().zoom;
      if (st.sel) {
        const f = findEl(st.sel);
        if (f && f.coll === 'walls') {
          const w = f.el;
          if (Math.hypot(p.x - w.x1, p.y - w.y1) < 22 / z) { action.drag = { kind: 'end', which: 1, w, walls: wallCoords() }; return; }
          if (Math.hypot(p.x - w.x2, p.y - w.y2) < 22 / z) { action.drag = { kind: 'end', which: 2, w, walls: wallCoords() }; return; }
        }
      }
      if (st.sel) {
        const f = findEl(st.sel);
        if (f && f.coll === 'fixtures') {
          const tolT = (lastPointerType === 'touch' ? 34 : 20) / z;
          const hs = toiletHandles(f.el).sort((u, v) => u.pri - v.pri);
          let h = hs.find((q) => Math.hypot(p.x - q.x, p.y - q.y) < tolT * (q.r / 12));
          if (h && h.mode === 'add') { // 辺の中点: 新しい頂点を足して、そのまま動かす
            const pts = ensureTkPts(f.el);
            pts.splice(h.i + 1, 0, { x: Math.round(p.x - f.el.x), y: Math.round(p.y - f.el.y) });
            h = { part: 'tk', mode: 'v', i: h.i + 1 };
          }
          if (h && h.part === 'tk' && h.mode === 'move') { const pts0 = ensureTkPts(f.el); h = Object.assign({}, h, { orig: pts0.map((q) => ({ x: q.x, y: q.y })), start: p }); }
          if (h && h.part === 'tk' && h.mode === 'rot') { const pts0 = ensureTkPts(f.el), c0 = { x: f.el.x + pts0.reduce((s0, q) => s0 + q.x, 0) / pts0.length, y: f.el.y + pts0.reduce((s0, q) => s0 + q.y, 0) / pts0.length }; h = Object.assign({}, h, { orig: pts0.map((q) => ({ x: q.x, y: q.y })), c0, a0: Math.atan2(p.y - c0.y, p.x - c0.x) }); }
          if (h) { action.drag = { kind: 'tpart', el: f.el, h }; action.hit = f.el.id; return; }
        }
        if (f && f.coll === 'shapes') {
          const tolE = (lastPointerType === 'touch' ? 30 : 18) / z;
          const i = f.el.pts.findIndex((q) => Math.hypot(p.x - q.x, p.y - q.y) < tolE);
          if (i >= 0) { action.drag = { kind: 'vpt', i, el: f.el }; action.hit = f.el.id; return; }
        }
        if (f && f.coll === 'lines' && !f.el.rect) {
          const tolE = (lastPointerType === 'touch' ? 30 : 18) / z;
          for (const k of [1, 2]) if (Math.hypot(p.x - f.el['x' + k], p.y - f.el['y' + k]) < tolE) { action.drag = { kind: 'lend', which: k, el: f.el }; action.hit = f.el.id; return; }
        }
      }
      if (st.sel) {
        const f = findEl(st.sel);
        if (f && (f.coll === 'floors' || f.coll === 'zones' || (f.coll === 'lines' && f.el.rect))) {
          const tolH = (lastPointerType === 'touch' ? 30 : 18) / z;
          const h = rectHandles(f.el).find((q) => Math.hypot(p.x - q.x, p.y - q.y) < tolH);
          if (h) { action.drag = { kind: 'rect', f, h: h.k, orig: { x: f.el.x, y: f.el.y, w: f.el.w, h: f.el.h } }; action.hit = f.el.id; return; }
        }
      }
      const id = hitTest(p);
      if (id) {
        const f = findEl(id);
        action.drag = { kind: 'move', f, orig: JSON.parse(JSON.stringify(f.el)), attached: f.coll === 'walls' ? attachedEnds(f.el) : [], walls: f.coll === 'walls' ? wallCoords() : null };
      } else action.drag = { kind: 'pan', cx: view().cx, cy: view().cy };
      action.hit = id;
    } else if (t === 'wall' || t === 'dim' || t === 'calib' || t === 'line' || t === 'shape') {
      st.temp = { pts: [p] };
    } else if (t === 'zone' || t === 'floor' || t === 'balcony' || t === 'linebox') {
      st.temp = { rect: { a: snapPoint(p) || p, b: p } };
    }
    renderOverlay();
  }
  // 選んだ壁を、縦・横にまっすぐ直してから、近くで交わる所(L字・T字)でつなぐ
  // ・傾きが15°以内の壁だけ縦・横に直す(壁の中心を軸に回す)
  // ・縦の壁と横の壁の中心線が交わる点の近く(800mm以内)に壁の端があれば、その端を交点まで伸ばす・縮める
  // ・交点が壁の途中なら、その壁はそのまま(T字)。両方の端が交点に来ればL字
  function orthoJoin(ids) {
    const ws = ids.map((id) => findEl(id)).filter((f) => f && f.coll === 'walls').map((f) => f.el);
    if (ws.length < 2) return '壁を2本以上選んでください';
    const H = [], V = [];
    let fixedAngle = 0;
    for (const w of ws) {
      const fr = NZ.wallFrame(w);
      const deg = Math.abs((Math.atan2(fr.u.y, fr.u.x) * 180) / Math.PI) % 180;
      const dh = Math.min(deg, 180 - deg), dv = Math.abs(deg - 90);
      if (dh <= 15) { if (dh > 0.01) fixedAngle++; const y = (w.y1 + w.y2) / 2; w.y1 = y; w.y2 = y; H.push(w); }
      else if (dv <= 15) { if (dv > 0.01) fixedAngle++; const x = (w.x1 + w.x2) / 2; w.x1 = x; w.x2 = x; V.push(w); }
    }
    // 壁の中心線の位置(なぞった線が壁の面のときは、壁厚の半分ずらす)
    const cy = (h) => { const fr = NZ.wallFrame(h); return h.y1 + fr.n.y * NZ.wallOffset(h); };
    const cx = (v) => { const fr = NZ.wallFrame(v); return v.x1 + fr.n.x * NZ.wallOffset(v); };
    const TOL = 800;
    let joins = 0;
    const snapEnd = (w, axis, at) => {
      // w の端のうち at に近い方を、at までの距離が TOL 以内なら合わせる。壁の途中(両端とも遠い)ならそのまま
      const k = axis === 'x' ? ['x1', 'x2'] : ['y1', 'y2'];
      const d1 = Math.abs(w[k[0]] - at), d2 = Math.abs(w[k[1]] - at);
      const lo = Math.min(w[k[0]], w[k[1]]), hi = Math.max(w[k[0]], w[k[1]]);
      const inside = at > lo + TOL && at < hi - TOL;
      if (inside) return 'through';
      const which = d1 <= d2 ? 1 : 2, d = Math.min(d1, d2);
      if (d > TOL) return null;
      w[k[which - 1]] = at;
      delete w['free' + which];
      return 'end';
    };
    for (const h of H) for (const v of V) {
      const X = cx(v), Y = cy(h);
      const hlo = Math.min(h.x1, h.x2), hhi = Math.max(h.x1, h.x2), vlo = Math.min(v.y1, v.y2), vhi = Math.max(v.y1, v.y2);
      if (X < hlo - TOL || X > hhi + TOL || Y < vlo - TOL || Y > vhi + TOL) continue; // 交わらない
      const a = snapEnd(h, 'x', X), b = snapEnd(v, 'y', Y);
      if (a === 'end' || b === 'end') joins++;
    }
    NZ.syncInner(P());
    commit();
    const left = ws.length - H.length - V.length;
    return `${H.length + V.length}本を縦・横に揃え${fixedAngle ? `(${fixedAngle}本の傾きを直し)` : ''}、${joins}か所でつなぎました${left ? `。斜めの壁 ${left}本はそのままです` : ''}`;
  }

  // 床・範囲の四角に付ける点(四隅=2文字、各辺の中央=1文字)
  function rectHandles(e) {
    const x0 = e.x, y0 = e.y, x1 = e.x + e.w, y1 = e.y + e.h, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    return [{ k: 'nw', x: x0, y: y0 }, { k: 'ne', x: x1, y: y0 }, { k: 'se', x: x1, y: y1 }, { k: 'sw', x: x0, y: y1 },
      { k: 'n', x: mx, y: y0 }, { k: 'e', x: x1, y: my }, { k: 's', x: mx, y: y1 }, { k: 'w', x: x0, y: my }];
  }
  // ほかの壁の端とつながっているか
  function wallTouches(w) {
    if (P().walls.some((o) => o !== w && [[o.x1, o.y1], [o.x2, o.y2]].some(([x, y]) => Math.hypot(x - w.x1, y - w.y1) < 2 || Math.hypot(x - w.x2, y - w.y2) < 2))) return true;
    const r = NZ.wallEndExt(P().walls.filter((o) => o !== w), w); // T字(壁の途中に突き当たる)
    return r.c0 || r.c1;
  }
  // 壁いっぱいに扉・窓が入っている(壁の部分がない)ときは、その建具の名前を返す
  function fullOpening(w) {
    const segs = NZ.resolveSegments(w).filter((g) => !g.hidden && g.len > 0.5);
    if (!segs.length || segs.some((g) => g.type === 'wall')) return null;
    return [...new Set(segs.map((g) => (NZ.SEG_TYPES[g.type] || {}).label || '建具'))].join('・');
  }
  function attachedEnds(w) {
    const r = [];
    for (const o of P().walls) {
      if (o === w) continue;
      for (const k of [1, 2]) {
        if (o['free' + k]) continue;
        const ox = k === 1 ? o.x1 : o.x2, oy = k === 1 ? o.y1 : o.y2;
        if ((!w.free1 && Math.hypot(ox - w.x1, oy - w.y1) < 2) || (!w.free2 && Math.hypot(ox - w.x2, oy - w.y2) < 2)) r.push({ o, k, x: ox, y: oy });
      }
    }
    return r;
  }
  // 「消す」でなぞった所にある物を集める。床・水回りの範囲は広く、なぞると巻き込みやすいので、タップしたときだけ消す
  function eraseCollect(p) {
    const id = hitTest(p);
    if (!id) return;
    const f = findEl(id);
    if (f && (f.coll === 'floors' || f.coll === 'zones')) return;
    st.temp.erase.add(id);
  }
  function eraseMarks(px) {
    let s = '';
    for (const id of st.temp.erase) {
      const f = findEl(id);
      if (!f) continue;
      const e = f.el;
      const sty = `fill="#E2552D" fill-opacity=".28" stroke="#E2552D" stroke-width="${px(2.5)}"`;
      if (f.coll === 'walls') {
        const fr = NZ.wallFrame(e), off = NZ.wallOffset(e), t = e.thick;
        const q = (s0, k) => ({ x: e.x1 + fr.u.x * s0 + fr.n.x * k, y: e.y1 + fr.u.y * s0 + fr.n.y * k });
        const pts = [q(0, off - t / 2), q(fr.L, off - t / 2), q(fr.L, off + t / 2), q(0, off + t / 2)];
        s += `<polygon points="${pts.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' ')}" ${sty}/>`;
      } else {
        const b = elBBox(f);
        s += `<rect x="${r2(b.x0)}" y="${r2(b.y0)}" width="${r2(b.x1 - b.x0)}" height="${r2(b.y1 - b.y0)}" ${sty}/>`;
      }
    }
    return s;
  }
  function toolMove(p, ev) {
    const t = st.tool;
    if (t === 'select' && action.drag && action.drag.kind === 'pan') {
      if (!action.moved) return;
      const v = view();
      v.cx = action.drag.cx - (ev.clientX - action.startScr.x) / v.zoom;
      v.cy = action.drag.cy - (ev.clientY - action.startScr.y) / v.zoom;
      updateView(); renderOverlay();
      return;
    }
    if (t === 'erase' && st.temp && st.temp.erase) { st.temp.pts.push(p); eraseCollect(p); renderOverlay(); return; }
    if ((insertWall || t === 'opening') && st.temp && st.temp.pts) {
      st.temp.pts.push(p);
      const a0 = st.temp.pts[0];
      st.temp.label = { x: p.x, y: p.y - 30 / view().zoom, text: `≈${Math.round(Math.hypot(p.x - a0.x, p.y - a0.y))}` };
      renderOverlay();
      return;
    }
    if (t === 'select' && action.drag && action.moved) {
      const d = action.drag;
      if (d.kind === 'tpart') {
        const e = d.el, k = d.h.part, hm = d.h.mode;
        e.opt = e.opt || {};
        const num0 = (kk) => +NZ.fixtureOpt(e, kk) || 0;
        if (k === 'tk') {
          const pts = ensureTkPts(e);
          if (hm === 'v') {
            const sp = snapPoint(p) || p;
            pts[d.h.i] = { x: Math.round(sp.x - e.x), y: Math.round(sp.y - e.y) };
          } else if (hm === 'move') {
            const dx = p.x - d.h.start.x, dy = p.y - d.h.start.y;
            d.h.orig.forEach((q, i) => { pts[i] = { x: Math.round(q.x + dx), y: Math.round(q.y + dy) }; });
          } else if (hm === 'rot') {
            let da = Math.atan2(p.y - d.h.c0.y, p.x - d.h.c0.x) - d.h.a0;
            const dg = (da * 180) / Math.PI, nr = Math.round(dg / 15) * 15;
            if (Math.abs(dg - nr) < 2.5) da = (nr * Math.PI) / 180;
            const cx = d.h.c0.x - e.x, cy = d.h.c0.y - e.y;
            d.h.orig.forEach((q, i) => { const ux = q.x - cx, uy = q.y - cy; pts[i] = { x: Math.round(cx + ux * Math.cos(da) - uy * Math.sin(da)), y: Math.round(cy + ux * Math.sin(da) + uy * Math.cos(da)) }; });
          }
        } else {
          const bx = e.x + num0('bwX'), by = e.y + num0('bwY'), a = (num0('bwAng') * Math.PI) / 180;
          if (hm === 'move') { const sp = snapPoint(p) || p; e.opt.bwX = Math.round(sp.x - e.x); e.opt.bwY = Math.round(sp.y - e.y); }
          else if (hm === 'w') e.opt.bwW = Math.max(60, Math.round(2 * ((p.x - bx) * Math.cos(a) + (p.y - by) * Math.sin(a))));
          else if (hm === 'l') e.opt.bwL = Math.max(60, Math.round(2 * (-(p.x - bx) * Math.sin(a) + (p.y - by) * Math.cos(a))));
          else if (hm === 'rot') {
            let ang = (Math.atan2(p.y - by, p.x - bx) * 180) / Math.PI + 90;
            ang = ((ang % 360) + 360) % 360;
            const nr = Math.round(ang / 15) * 15;
            if (Math.abs(ang - nr) < 2.5) ang = nr % 360;
            e.opt.bwAng = Math.round(ang * 10) / 10;
          }
        }
        st.temp = null;
      } else if (d.kind === 'vpt') {
        const sp = snapPoint(p);
        const np = sp || p;
        Object.assign(d.el.pts[d.i], { x: np.x, y: np.y });
        st.temp = { snap: sp };
      } else if (d.kind === 'lend') {
        // 点線・実線の端を引く: 近くの壁の角に吸着し、まっすぐ(縦・横)にそろえる
        const e = d.el, o = d.which === 1 ? { x: e.x2, y: e.y2 } : { x: e.x1, y: e.y1 };
        const sp = snapPoint(p);
        let np = sp || p;
        if (!sp && $('#opt-ortho').checked) {
          const L = Math.hypot(np.x - o.x, np.y - o.y) || 1;
          const dir = orthoDir({ x: (np.x - o.x) / L, y: (np.y - o.y) / L });
          np = { x: o.x + dir.x * L, y: o.y + dir.y * L };
        }
        e['x' + d.which] = np.x; e['y' + d.which] = np.y;
        st.temp = { snap: sp, label: { x: np.x, y: np.y - 30 / view().zoom, text: `${Math.round(Math.hypot(np.x - o.x, np.y - o.y))}` } };
      } else if (d.kind === 'rect') {
        // 床・範囲の点を引く: 壁の角・面に吸着しながら、その辺だけを動かす
        const sp = snapPoint(p);
        const q = sp || p, o = d.orig, MIN = 100;
        let x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
        if (d.h.includes('w')) x0 = Math.min(q.x, x1 - MIN);
        if (d.h.includes('e')) x1 = Math.max(q.x, x0 + MIN);
        if (d.h.includes('n')) y0 = Math.min(q.y, y1 - MIN);
        if (d.h.includes('s')) y1 = Math.max(q.y, y0 + MIN);
        Object.assign(d.f.el, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
        st.temp = { snap: sp, label: { x: (x0 + x1) / 2, y: y0 - 20 / view().zoom, text: `${Math.round(x1 - x0)} × ${Math.round(y1 - y0)}` } };
      } else if (d.kind === 'end' && $('#opt-ortho').checked && (restoreWalls(d.walls), jointAt(d.w, d.which))) {
        // つなぎ目: つながっている壁は直角のまま伸び縮み・平行移動する
        const from = d.walls.get(d.w.id), fx = from['x' + d.which], fy = from['y' + d.which];
        let moved = orthoShift(d.walls, [[d.w, d.which]], p.x - fx, p.y - fy);
        const sp = snapPoint(p, moved, true);
        let np = sp;
        if (!np) {
          // ほとんど動かしていない向きは、元の位置のままにする
          const tol = 10 / view().zoom;
          np = { x: Math.abs(p.x - fx) < tol ? fx : Math.round(p.x), y: Math.abs(p.y - fy) < tol ? fy : Math.round(p.y) };
        }
        moved = orthoShift(d.walls, [[d.w, d.which]], np.x - fx, np.y - fy);
        const L = Math.hypot(d.w.x2 - d.w.x1, d.w.y2 - d.w.y1);
        st.temp = { snap: sp, label: { x: d.w['x' + d.which], y: d.w['y' + d.which] - 30 / view().zoom, text: `${Math.round(L)}` } };
      } else if (d.kind === 'end') {
        let sp = snapPoint(p, d.w.id, true);
        let np = sp || p;
        const other = d.which === 1 ? { x: d.w.x2, y: d.w.y2 } : { x: d.w.x1, y: d.w.y1 };
        if (!sp && $('#opt-ortho').checked) {
          const L = Math.hypot(np.x - other.x, np.y - other.y);
          const dir = orthoDir({ x: (np.x - other.x) / L, y: (np.y - other.y) / L });
          np = { x: other.x + dir.x * L, y: other.y + dir.y * L };
        }
        if (!sp && !d.w['free' + d.which]) {
          // 柱の面、または他の壁(T字につながる位置)に合わせる
          const L = Math.hypot(np.x - other.x, np.y - other.y) || 1, dir = { x: (np.x - other.x) / L, y: (np.y - other.y) / L };
          const cp = snapEndToColumn(np, dir, null);
          if (cp) { np = cp; sp = cp; }
          else {
            const h = rayToWall(other, dir, L, 16 / view().zoom, L * 0.5, d.w.id);
            if (h) { np = { x: other.x + dir.x * h.t, y: other.y + dir.y * h.t }; sp = np; }
          }
        }
        moveWallEnd(d.w, d.which, np);
        const L = Math.hypot(d.w.x2 - d.w.x1, d.w.y2 - d.w.y1);
        st.temp = { snap: sp, label: { x: np.x, y: np.y - 30 / view().zoom, text: `${Math.round(L)}` } };
      } else {
        const dx = p.x - action.start.x, dy = p.y - action.start.y;
        const e = d.f.el, o = d.orig;
        let ddx = dx, ddy = dy, snapped = null;
        const u0 = d.f.coll === 'walls' ? NZ.wallFrame(o).u : null;
        const axis = u0 && (Math.abs(u0.y) <= 0.02 ? 'h' : Math.abs(u0.x) <= 0.02 ? 'v' : null);
        if (axis && $('#opt-ortho').checked && (restoreWalls(d.walls), jointAt(e, 1) || jointAt(e, 2))) {
          // つながっている壁は、横の壁なら上下・縦の壁なら左右にだけ動き、隣の壁が直角のまま伸び縮みする
          const tol = 16 / view().zoom;
          let mx = axis === 'v' ? dx : 0, my = axis === 'h' ? dy : 0;
          const moved = orthoShift(d.walls, [[e, 1], [e, 2]], mx, my);
          const sp = [1, 2].map((k) => { const q = { x: e['x' + k], y: e['y' + k] }, s = snapPoint(q, moved, true); return s && { s, q }; }).find(Boolean);
          if (sp && Math.hypot(sp.s.x - sp.q.x, sp.s.y - sp.q.y) < tol) {
            if (axis === 'v') mx += sp.s.x - sp.q.x; else my += sp.s.y - sp.q.y;
            orthoShift(d.walls, [[e, 1], [e, 2]], mx, my);
            snapped = sp.s;
          }
          st.temp = snapped ? { snap: snapped } : null;
          $('#g-model').innerHTML = NZ.svgDefs(st.S, 'ed') + NZ.renderModel(P(), st.S, { prefix: 'ed', zones: $('#lay-zones').checked, grid: $('#lay-grid').checked, dims: $('#lay-dims').checked, photos: $('#lay-photos').checked });
          renderOverlay();
          return;
        }
        if ('x1' in o) {
          // 壁: どちらかの端点が他の壁の端点・柱の面に近ければ、そこへ合わせる(つながっている壁は除く)
          if (d.f.coll === 'walls' && !d.attached.length) {
            const L = Math.hypot(o.x2 - o.x1, o.y2 - o.y1) || 1, u = { x: (o.x2 - o.x1) / L, y: (o.y2 - o.y1) / L };
            for (const [px, py, dir] of [[o.x1 + dx, o.y1 + dy, { x: -u.x, y: -u.y }], [o.x2 + dx, o.y2 + dy, u]]) {
              const q = { x: px, y: py };
              const sp = snapPoint(q, e.id, true) || snapEndToColumn(q, dir, null);
              if (sp) { ddx += sp.x - px; ddy += sp.y - py; snapped = sp; break; }
            }
          }
          e.x1 = o.x1 + ddx; e.y1 = o.y1 + ddy; e.x2 = o.x2 + ddx; e.y2 = o.y2 + ddy;
        } else if (o.pts) {
          e.pts = o.pts.map((q) => Object.assign({}, q, { x: q.x + dx, y: q.y + dy }));
        } else {
          e.x = o.x + dx; e.y = o.y + dy;
          if (snapElement(d.f)) snapped = { x: e.x, y: e.y };
        }
        for (const a of d.attached) { if (a.k === 1) { a.o.x1 = a.x + ddx; a.o.y1 = a.y + ddy; } else { a.o.x2 = a.x + ddx; a.o.y2 = a.y + ddy; } }
        st.temp = snapped ? { snap: snapped } : null;
      }
      $('#g-model').innerHTML = NZ.svgDefs(st.S, 'ed') + NZ.renderModel(P(), st.S, { prefix: 'ed', zones: $('#lay-zones').checked, grid: $('#lay-grid').checked, dims: $('#lay-dims').checked, photos: $('#lay-photos').checked });
      renderOverlay();
    } else if (t === 'wall' || t === 'dim' || t === 'calib' || t === 'line' || t === 'shape') {
      st.temp.pts.push(p);
      const a = st.temp.pts[0];
      st.temp.label = { x: p.x, y: p.y - 30 / view().zoom, text: `≈${Math.round(Math.hypot(p.x - a.x, p.y - a.y))}` };
      renderOverlay();
    } else if (t === 'zone' || t === 'floor' || t === 'balcony' || t === 'linebox') {
      st.temp.rect.b = t !== 'zone' ? snapPoint(p) || p : p;
      const r = st.temp.rect;
      st.temp.label = { x: (r.a.x + r.b.x) / 2, y: Math.min(r.a.y, r.b.y) - 20 / view().zoom, text: `${Math.round(Math.abs(r.b.x - r.a.x))} × ${Math.round(Math.abs(r.b.y - r.a.y))}` };
      renderOverlay();
    }
  }
  function toolUp(p, a, e) {
    const t = st.tool;
    const scrLen = Math.hypot(e.clientX - a.startScr.x, e.clientY - a.startScr.y);
    if (t === 'erase') {
      const ids = st.temp && st.temp.erase ? [...st.temp.erase] : [];
      // タップのときは、床・水回りの範囲も消せる
      if (scrLen < 14 && !ids.length) { const id = hitTest(p); if (id) ids.push(id); }
      st.temp = null;
      if (!ids.length) { renderOverlay(); toast('消す物がありません。線や記号の上をタップするか、なぞってください'); return; }
      for (const id of ids) removeEl(id);
      if (ids.includes(st.sel)) st.sel = null;
      commit();
      toast(`${ids.length}個 消しました(戻すときは右上の「戻す」)`);
      return;
    }
    if (insertWall || t === 'opening') {
      if (scrLen < 14) { handleInsertTap(p, e); return; }
      if (!insertWall) {
        const mid = a.pts[Math.floor(a.pts.length / 2)];
        insertWall = wallNear(mid);
        if (!insertWall) { st.temp = null; renderOverlay(); toast('壁の上をなぞってください'); return; }
      }
      insertPick = null;
      handleInsertStroke(a.pts, e);
      return;
    }
    if (t === 'select' && st.multi) {
      const f = a.hit && findEl(a.hit);
      if (f && f.coll === 'walls') { if (st.multi.has(f.el.id)) st.multi.delete(f.el.id); else st.multi.add(f.el.id); }
      else if (!a.hit) toast('壁をタップしてください');
      renderOverlay(); renderSelbar();
      return;
    }
    if (t === 'select') {
      if (a.drag && a.drag.kind === 'pan' && a.moved) return;
      if (a.drag && a.drag.kind === 'vpt' && !a.moved) { cornerDialog(a.drag.el, a.drag.i, e); return; }
      if (a.drag && a.drag.kind === 'tpart' && a.drag.h.part === 'tk' && a.drag.h.mode === 'v' && !a.moved) {
        const key = a.drag.el.id + ':' + a.drag.h.i, now = Date.now(), pts = ensureTkPts(a.drag.el);
        if (st.lastV && st.lastV.key === key && now - st.lastV.t < 600 && pts.length > 3) { pts.splice(a.drag.h.i, 1); st.lastV = null; commit(); toast('タンクの角を1つ消しました'); return; }
        st.lastV = { key, t: now };
      }
      if (a.drag && a.drag.kind !== 'pan' && a.moved) {
        if (a.drag.kind === 'end' && st.temp && st.temp.snap) delete a.drag.w['free' + a.drag.which];
        st.temp = null; // 吸着の印を消す
        // 手で壁を動かした場合は、動かした形を正として内法を取り直す
        if (a.drag.walls) NZ.syncInner(P(), changedWalls(a.drag.walls));
        commit();
        return;
      }
      const now = Date.now();
      if (a.hit && lastTap.id === a.hit && now - lastTap.t < 550) { editEl(a.hit); lastTap = { t: 0, id: null }; return; }
      lastTap = { t: now, id: a.hit };
      st.sel = a.hit;
      st.temp = null;
      renderOverlay(); renderSelbar();
      return;
    }
    if (t === 'wall') {
      if (scrLen < 14 && a.pts.length < 4) { st.temp = null; selectAt(p); return; }
      handleWallStroke(a.pts, e);
      return;
    }
    if (t === 'dim') {
      if (scrLen < 14) { st.temp = null; renderOverlay(); return; }
      handleDimStroke(a.pts, e);
      return;
    }
    if (t === 'line') {
      if (scrLen < 14) { st.temp = null; renderOverlay(); return; }
      handleLineStroke(a.pts, e);
      return;
    }
    if (t === 'trace') { st.temp = null; renderOverlay(); traceAt(p, e); return; }
    if (t === 'shape') {
      // 丸のように、書き始めと書き終わりが近い形もあるので、なぞった道のりの長さで見る
      const pathLen = a.pts.reduce((sum, q, i) => (i ? sum + Math.hypot(q.x - a.pts[i - 1].x, q.y - a.pts[i - 1].y) : 0), 0) * view().zoom;
      if (pathLen < 20) { st.temp = null; renderOverlay(); return; }
      handleShapeStroke(a.pts, e);
      return;
    }
    if (t === 'calib') {
      if (scrLen < 14) { st.temp = null; renderOverlay(); return; }
      handleCalib(a.pts, e);
      return;
    }
    if (t === 'zone' || t === 'floor' || t === 'balcony' || t === 'linebox') {
      const r = st.temp.rect;
      if (Math.abs(r.b.x - r.a.x) < 50 || Math.abs(r.b.y - r.a.y) < 50) { st.temp = null; renderOverlay(); return; }
      const rect = { x: Math.min(r.a.x, r.b.x), y: Math.min(r.a.y, r.b.y), w: Math.abs(r.b.x - r.a.x), h: Math.abs(r.b.y - r.a.y) };
      if (t === 'zone') zoneDialog(null, rect, e);
      else if (t === 'balcony') balconyDialog(null, rect, e);
      else if (t === 'linebox') lineDialog(null, Object.assign({ rect: true }, rect), e);
      else floorDialog(null, rect, e);
      return;
    }
    if (t === 'column') { columnDialog(null, snapPoint(p, null, true) || p, e); return; }
    if (t === 'fixture') { fixtureDialog(null, p, e, 'equip'); return; }
    if (t === 'furniture') { fixtureDialog(null, p, e, 'furniture'); return; }
    if (t === 'text') { labelDialog(null, p, e); return; }
    if (t === 'photo') { photoDialog(null, p); return; }
  }
  // ---------- 壁の一部を窓・扉にする(壁の上をなぞる) ----------
  function startInsert(w) {
    insertWall = w; insertPick = null;
    st.temp = null;
    $('#hint').textContent = 'この壁の上で、窓・扉の両端を1点ずつタップ(なぞってもよい)';
    renderOverlay();
  }
  // 点の近くの壁(指は広めに拾う)
  function wallNear(p) {
    const tol = (lastPointerType === 'touch' ? 28 : 14) / view().zoom;
    let best = null, bd = Infinity;
    for (const w of P().walls) { const d = wallFaceDist(w, p); if (d < tol && d < bd) { bd = d; best = w; } }
    return best;
  }
  // 壁に点を打つ: 1点目 → 2点目 で、その間を窓・扉にする
  function handleInsertTap(p, e) {
    const near = wallNear(p);
    if (!insertPick) {
      const w = insertWall && (!near || near === insertWall) ? insertWall : near;
      if (!w || (insertWall && near && near !== insertWall)) {
        if (insertWall && st.tool !== 'opening') { insertWall = null; $('#hint').textContent = HINTS[st.tool] || ''; st.temp = null; renderOverlay(); toast('窓・扉を入れるのをやめました'); return; }
        st.temp = null; renderOverlay(); toast('壁の上をタップしてください'); return;
      }
      const fr = NZ.wallFrame(w), s = (p.x - w.x1) * fr.u.x + (p.y - w.y1) * fr.u.y;
      const pt = { x: w.x1 + fr.u.x * s, y: w.y1 + fr.u.y * s };
      insertWall = w; insertPick = { s, pt };
      st.temp = { snap: pt, label: { x: pt.x, y: pt.y - 30 / view().zoom, text: '1点目' } };
      $('#hint').textContent = '同じ壁の上で、もう一方の端をタップ';
      renderOverlay();
      return;
    }
    if (near && near !== insertWall) { toast('1点目と同じ壁の上をタップしてください'); return; }
    const w = insertWall, A = insertPick.pt;
    insertPick = null;
    handleInsertStroke([A, p], e);
  }
  function handleInsertStroke(pts, e) {
    const w = insertWall;
    insertWall = null; insertPick = null;
    $('#hint').textContent = HINTS[st.tool] || '';
    const fr = NZ.wallFrame(w), [i0, i1] = NZ.wallInset(w);
    const pr = (q) => (q.x - w.x1) * fr.u.x + (q.y - w.y1) * fr.u.y;
    const span = fr.L - i0 - i1;
    let a = pr(pts[0]) - i0, b = pr(pts[pts.length - 1]) - i0;
    if (a > b) [a, b] = [b, a];
    a = Math.max(0, Math.min(span, a)); b = Math.max(0, Math.min(span, b));
    // 壁の端・ほかの建具の境目の近く(画面で約20px)なら、そこに合わせる
    const tol = Math.max(30, 20 / view().zoom);
    const edges = [0, span];
    for (const g of NZ.resolveSegments(w)) if (!g.hidden) edges.push(g.s0 - i0, g.s1 - i0);
    for (const x of edges) { if (Math.abs(a - x) < tol) a = x; if (Math.abs(b - x) < tol) b = x; }
    st.temp = null; renderOverlay();
    if (b - a < 100) { toast('もう少し長く、壁の上をなぞってください'); return; }
    insertDialog(w, Math.round(a), Math.round(b - a), e, span);
  }
  function insertDialog(w, pos, width, anchor, span) {
    const types = Object.entries(NZ.SEG_TYPES).filter(([k]) => k !== 'wall');
    const t0 = st.last.insertType && NZ.SEG_TYPES[st.last.insertType] ? st.last.insertType : 'windowSliding';
    const dlg = openDialog({
      title: '壁に建具を入れる', anchor,
      html: `<div class="row"><label class="f">種類<select name="type">${types.map(([k, v]) => `<option value="${k}" ${k === t0 ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label></div>
        <div class="row"><label class="f">幅 (mm)<input name="w" class="big" inputmode="decimal" value="${width}"></label><label class="f">始点からの位置 (mm)<input name="pos" class="big" inputmode="decimal" value="${pos}"></label></div>
        <div class="note">壁の長さ(内法) ${Math.round(span)} mm。なぞった範囲だけが建具になり、残りは壁のままです。枚数・高さなどは、あとで壁の「編集」で直せます。</div>`,
      buttons: [
        { label: 'キャンセル' },
        { label: 'OK', cls: 'primary', onClick: (d) => {
          const type = d.querySelector('[name=type]').value, wd = num(d.querySelector('[name=w]').value), ps = num(d.querySelector('[name=pos]').value);
          if (!(wd > 0) || !(ps >= 0)) { toast('幅と位置を数値で入力してください'); return false; }
          if (ps + wd > span + 0.5) { toast(`位置+幅が壁の長さ ${Math.round(span)} mm を超えています`); return false; }
          if (!insertOpening(w, type, ps, wd)) return false;
          st.last.insertType = type;
        } },
      ],
    });
    focusFirst(dlg.dlg);
  }
  // 壁の分割に、位置 A〜A+W の建具を差し込む(その範囲の壁は消える)
  function insertOpening(w, type, A, W) {
    const [i0] = NZ.wallInset(w);
    const B = A + W;
    const cur = NZ.resolveSegments(w).filter((g) => !g.hidden).map((g) => Object.assign({}, g, { s0: g.s0 - i0, s1: g.s1 - i0 }));
    if (cur.some((g) => g.type !== 'wall' && g.s0 < B - 0.5 && g.s1 > A + 0.5)) { toast('ほかの扉・窓と重なっています。位置か幅を直してください'); return false; }
    const def = NZ.SEG_TYPES[type];
    const add = { type, len: W, hinge: 'start', side: 'right', panels: def.panels ? def.panels[0] : undefined };
    const clean = (g, len) => { const c = Object.assign({}, g, { len }); delete c.s0; delete c.s1; delete c.auto; delete c.hidden; return c; };
    const out = [];
    let done = false;
    for (const g of cur) {
      if (g.type !== 'wall' || g.s1 <= A + 0.5 || g.s0 >= B - 0.5) {
        if (!done && g.s0 >= B - 0.5) { out.push(add); done = true; }
        out.push(clean(g, g.len));
        continue;
      }
      if (g.s0 < A - 0.5) out.push(clean(g, A - g.s0));
      if (!done) { out.push(add); done = true; }
      if (g.s1 > B + 0.5) out.push(clean(g, g.s1 - B));
    }
    if (!done) out.push(add);
    // 壁の部分がほぼ残らない(30mm以下)なら、壁いっぱいの建具にする
    const walls = out.filter((g) => g.type === 'wall').reduce((s, g) => s + g.len, 0);
    let segs = out.filter((g) => g.len > 0.5);
    if (walls <= 30 && segs.some((g) => g.type !== 'wall')) {
      segs = segs.filter((g) => g.type !== 'wall');
      segs[segs.length - 1].len += walls;
    }
    w.segments = segs;
    commit();
    toast(`${def.label} ${Math.round(W)} mm を入れました`);
    return true;
  }

  function selectAt(p) {
    st.sel = hitTest(p);
    renderOverlay(); renderSelbar();
  }

  // ---------- 壁なぞり ----------
  function handleWallStroke(pts, e) {
    const fit = fitStroke(pts);
    // 既存の壁をなぞった場合 → その壁の実寸修正
    for (const w of P().walls) {
      const fr = NZ.wallFrame(w);
      if (Math.abs(fr.u.x * fit.dir.x + fr.u.y * fit.dir.y) < 0.97) continue;
      // 壁の面の上を、壁の長さの6割以上なぞったときだけ「既存壁の修正」とみなす
      const tol = w.thick / 2 + 10 / view().zoom;
      const mid = { x: (fit.A.x + fit.B.x) / 2, y: (fit.A.y + fit.B.y) / 2 };
      if (wallFaceDist(w, fit.A) < tol && wallFaceDist(w, fit.B) < tol && wallFaceDist(w, mid) < tol && fit.len > fr.L * 0.6) {
        const fixStart = Math.hypot(fit.A.x - w.x1, fit.A.y - w.y1) <= Math.hypot(fit.A.x - w.x2, fit.A.y - w.y2);
        st.sel = w.id;
        st.temp = null;
        renderOverlay();
        wallDialog(w, { measured: Math.round(fit.len), fixStart, anchor: e, altNew: () => newWallFromFit(fit, e) });
        return;
      }
    }
    newWallFromFit(fit, e);
  }

  // なぞった線の位置をそのまま使う(近くの端点にだけ小さく吸着)
  function newWallFromFit(fit, e) {
    const dir = orthoDir(fit.dir);
    const tol = 15 / view().zoom;
    let A = snapPoint(fit.A, null, true);
    let len = fit.len;
    // 始点・終点が既存の壁に掛かっていれば、その壁の芯までつなぐ(内法はあとで壁厚分を差し引く)
    if (!A) {
      const h = rayToWall(fit.A, dir, 0, tol, -Infinity);
      const cA = snapEndToColumn(fit.A, { x: -dir.x, y: -dir.y }, null);
      if (cA) { const t = (cA.x - fit.A.x) * dir.x + (cA.y - fit.A.y) * dir.y; A = cA; len -= t; }
      else if (h) { A = { x: fit.A.x + dir.x * h.t, y: fit.A.y + dir.y * h.t }; len -= h.t; } else A = fit.A;
    }
    const Bfree = { x: A.x + dir.x * len, y: A.y + dir.y * len };
    const sB = snapPoint(Bfree, null, true);
    const cB = sB ? null : snapEndToColumn(Bfree, dir, null);
    const hEnd = sB || cB ? null : rayToWall(A, dir, len, tol, len * 0.5);
    if (sB) { const t = (sB.x - A.x) * dir.x + (sB.y - A.y) * dir.y; if (t > 0 && Math.hypot(A.x + dir.x * t - sB.x, A.y + dir.y * t - sB.y) < 1) len = t; }
    else if (cB) len = (cB.x - A.x) * dir.x + (cB.y - A.y) * dir.y;
    else if (hEnd) len = hEnd.t;
    // 寸法の表示側: 図形の外側
    const bb = NZ.modelBBox(P(), false);
    const c = { x: (bb.x0 + bb.x1) / 2, y: (bb.y0 + bb.y1) / 2 };
    const n = { x: -dir.y, y: dir.x };
    const mid = { x: A.x + (dir.x * len) / 2, y: A.y + (dir.y * len) / 2 };
    const dimSide = P().walls.length && n.x * (c.x - mid.x) + n.y * (c.y - mid.y) > 0 ? 'left' : 'right';
    const w = {
      id: NZ.uid(), x1: A.x, y1: A.y, x2: A.x + dir.x * len, y2: A.y + dir.y * len,
      thick: st.last.thick, kind: st.last.kind, just: st.last.just, dim: dimSide, segments: [],
    };
    // 縮尺合せ済みの下図上でなぞった長さを記録(入力ミスの検出に使う)
    if (P().underlay && P().underlay.calibrated) w.traced = Math.round(len);
    st.sel = null;
    st.temp = { wall: w, snap: A !== fit.A ? A : null };
    renderOverlay();
    wallDialog(w, { isNew: true, measured: Math.round(len), anchor: e });
  }

  // 点 A から dir 方向の直線が、t≈tAt の位置で既存の壁の芯線と交わるか
  function rayToWall(A, dir, tAt, tol, tMin, excludeId) {
    let best = null;
    for (const o of P().walls) {
      if (o.id === excludeId) continue;
      const fo = NZ.wallFrame(o);
      const den = dir.x * fo.u.y - dir.y * fo.u.x;
      if (Math.abs(den) < 0.1) continue;
      const dx = o.x1 - A.x, dy = o.y1 - A.y;
      const t = (dx * fo.u.y - dy * fo.u.x) / den;
      const s = (dx * dir.y - dy * dir.x) / den;
      if (s < -o.thick || s > fo.L + o.thick || t <= tMin) continue;
      const d = Math.abs(t - tAt);
      if (d < o.thick / 2 + tol && (!best || d < best.d)) best = { t, d, o };
    }
    return best;
  }

  function segRowHTML(g, i) {
    const def = NZ.SEG_TYPES[g.type] || NZ.SEG_TYPES.wall;
    const opts = Object.entries(NZ.SEG_TYPES).map(([k, v]) => `<option value="${k}" ${k === g.type ? 'selected' : ''}>${v.label}</option>`).join('');
    const hl = def.hingeLabel || ['吊元:始点側', '吊元:終点側'];
    let o = '';
    if (def.opts.includes('hinge')) o += `<select data-k="hinge"><option value="start" ${g.hinge !== 'end' ? 'selected' : ''}>${hl[0]}</option><option value="end" ${g.hinge === 'end' ? 'selected' : ''}>${hl[1]}</option></select>`;
    if (def.opts.includes('side')) o += `<select data-k="side"><option value="right" ${g.side !== 'left' ? 'selected' : ''}>右側へ開く</option><option value="left" ${g.side === 'left' ? 'selected' : ''}>左側へ開く</option></select>`;
    if (def.opts.includes('panels')) o += `<select data-k="panels">${def.panels.map((n) => `<option value="${n}" ${+(g.panels || def.panels[0]) === n ? 'selected' : ''}>${n}枚</option>`).join('')}</select>`;
    if (def.opts.includes('sill')) {
      const on = g.sill === undefined ? !!def.sillDef : g.sill;
      o += `<label class="sill-chk"><input type="checkbox" data-k="sill" ${on ? 'checked' : ''}>敷居</label>`;
    }
    // 展開図用の高さ(空欄=標準値)
    const v0 = NZ.elevOpeningDefault && NZ.elevOpeningDefault(g.type);
    if (v0) {
      const val = (x) => (x === undefined || x === null || x === '' ? '' : esc(x));
      if (v0.canBot) o += `<label class="seg-num">腰高<input data-k="bot" inputmode="decimal" value="${val(g.bot)}" placeholder="${v0.bot}"></label>`;
      o += `<label class="seg-num">高さH<input data-k="ht" inputmode="decimal" value="${val(g.ht)}" placeholder="${v0.ht}"></label>`;
    }
    return `<div class="seg-row" data-i="${i}"><select data-k="type">${opts}</select><input data-k="len" inputmode="decimal" value="${g.len}" placeholder="mm"><div class="seg-opts">${o}</div><button class="del" data-del="${i}" aria-label="削除">×</button></div>`;
  }

  // 壁のどちら側かを、画面で見たとおりの言葉にする(sign: 1=右手側の法線、-1=その反対)
  function sideName(w, sign) {
    const n = NZ.wallFrame(w).n, x = n.x * sign, y = n.y * sign;
    return Math.abs(y) >= Math.abs(x) ? (y > 0 ? '下' : '上') : x > 0 ? '右' : '左';
  }

  function wallDialog(w, o = {}) {
    const segs = JSON.parse(JSON.stringify(w.segments || []));
    const L0 = NZ.wallFrame(w).L;
    const end0 = { x: w.x2, y: w.y2 }; // なぞった終点(入力中の下書き表示で w.x2 は動くので、控えておく)
    // 両端で接続する壁の厚み分(内法 → 壁芯の長さへの加算量)
    const others = P().walls.filter((x) => x !== w);
    const ex = NZ.wallEndExt(others, w);
    // 新しい壁・検出した壁・以前の壁は設定の入力方法(既定は内法)、内法/芯々を選んだ壁はその方法
    let inner = o.isNew || w.innerMode === undefined ? (st.last.inner ?? st.settings.innerMode !== false) : !!w.innerMode;
    const initVal = inner ? (o.isNew ? roundTo(L0 - ex.e0 - ex.e1) : Math.round(w.inner || L0 - ex.e0 - ex.e1)) : o.isNew ? roundTo(L0) : Math.round(L0);
    const kinds = Object.entries(NZ.WALL_KINDS).map(([k, v]) => `<option value="${k}" ${k === w.kind ? 'selected' : ''}>${v.label}</option>`).join('');
    const html = `
      <div class="row"><label class="f"><span class="len-label">${inner ? '内法・実測値 (mm)' : '壁芯の長さ (mm)'}</span><input name="len" class="big" inputmode="decimal" value="${initVal}"></label></div>
      <div class="dimkind" role="radiogroup" aria-label="入れる数字の種類">
        <label><input type="radio" name="dimkind" value="inner" ${inner ? 'checked' : ''}><span><b>内法</b><small>現場で壁の面から面を測った数字</small></span></label>
        <label><input type="radio" name="dimkind" value="center" ${inner ? '' : 'checked'}><span><b>芯々</b><small>図面に印字してある寸法(壁の中心から中心)</small></span></label>
      </div>
      <div class="note inner-info"></div>
      <div class="note">${o.measured ? `なぞった長さ ≈ ${o.measured} mm(下図換算)。` : ''}${!o.isNew ? (o.fixStart === false ? '終点側を固定して長さを変更します。' : '始点側を固定して長さを変更します。') : ''} 「1820+910」のような計算式も入力できます。</div>
      <div class="row">
        <label class="f">種別<select name="kind">${kinds}</select></label>
        <label class="f">壁厚 (mm)<input name="thick" inputmode="decimal" value="${w.thick}"></label>
        <label class="f">壁高 (mm)<input name="height" inputmode="decimal" value="${Math.round(w.height || NZ.DEFAULT_WALL_HEIGHT)}"></label>
      </div>
      <div class="row">
        <label class="f">なぞった線に対する壁の位置<select name="just">
          <option value="center" ${w.just === 'center' ? 'selected' : ''}>線が壁の真ん中</option>
          <option value="right" ${w.just === 'right' ? 'selected' : ''}>線の${sideName(w, 1)}側に壁</option>
          <option value="left" ${w.just === 'left' ? 'selected' : ''}>線の${sideName(w, -1)}側に壁</option></select></label>
        <label class="f">寸法線<select name="dim">
          <option value="left" ${w.dim === 'left' ? 'selected' : ''}>壁の${sideName(w, -1)}側に表示</option>
          <option value="right" ${w.dim === 'right' ? 'selected' : ''}>壁の${sideName(w, 1)}側に表示</option>
          <option value="none" ${w.dim === 'none' ? 'selected' : ''}>表示しない</option></select></label>
      </div>
      <div class="seg-head">分割(始点から順に。ドア・引き戸・折れ戸・ガラス窓などを入れる)</div>
      <div class="note">長さを変えて合計が合わなくなるときは、ほかの「壁」の長さを自動で調整します。</div>
      <div class="segs"></div>
      <div class="seg-add">${['wall', 'door', 'entrance', 'sliding', 'sliding2', 'fusuma', 'folding', 'window', 'windowSliding', 'windowFixed', 'windowSash', 'opening'].map((k) => `<button data-add="${k}">＋${NZ.SEG_TYPES[k].label}</button>`).join('')}</div>
      <div class="seg-rest"></div>
      <svg class="preview"></svg>
      <div class="note">分割の扉の「左・右」は、始点から終点に向かって見た向きです。</div>`;
    const dlg = openDialog({
      title: o.isNew ? '壁の寸法入力' : '壁の編集',
      html, wide: true, anchor: o.anchor,
      buttons: [
        ...(o.isNew ? [] : [{ label: '消す', cls: 'danger', onClick: () => { removeEl(w.id); st.sel = null; commit(); } }]),
        ...(o.altNew ? [{ label: '新しい壁として追加', onClick: () => { setTimeout(o.altNew, 0); } }] : []),
        { label: 'キャンセル', onClick: () => { st.temp = null; renderAll(); } },
        { label: 'OK', cls: 'primary', onClick: (d) => apply(d) },
      ],
    });
    const body = dlg.dlg;
    const fv = (n) => body.querySelector(`[name="${n}"]`).value;
    // 入力欄の値 → 壁芯の長さ
    const centerLen = (v) => (inner ? v + ex.e0 + ex.e1 : v);
    const tmpWall = () => {
      const len = centerLen(num(fv('len')) || (inner ? L0 - ex.e0 - ex.e1 : L0));
      return Object.assign({}, w, { x1: 0, y1: 0, x2: len, y2: 0, thick: num(fv('thick')) || w.thick, kind: fv('kind'), just: fv('just'), dim: fv('dim'), segments: segs, detected: false, innerMode: inner, ext0: ex.e0, ext1: ex.e1 });
    };
    const showInner = () => {
      const v = num(fv('len'));
      const end = (c, e) => (c ? `+${Math.round(e)}` : '未接続');
      body.querySelector('.inner-info').innerHTML = inner
        ? `壁芯の長さ = 内法 ${isFinite(v) ? Math.round(v) : '?'} + 始点側 ${end(ex.c0, ex.e0)} + 終点側 ${end(ex.c1, ex.e1)} = <b>${isFinite(v) ? Math.round(centerLen(v)) : '?'}</b> mm。` +
          `<br>図面上の位置は仮置きです。${!ex.c0 || !ex.c1 ? '未接続の端に壁をつなぐと、その壁厚分を自動で調整します。' : '接続する壁の厚みが変わると自動で調整します。'}`
        : '壁の芯から芯までの長さとして作図します。';
    };
    const drawSegs = () => {
      body.querySelector('.segs').innerHTML = segs.map(segRowHTML).join('') || '<div class="note">分割なし(全長が壁)</div>';
      update();
    };
    const update = () => {
      const tw = tmpWall();
      const len = num(fv('len'));
      const sum = segs.reduce((a, g) => a + (num(g.len) || 0), 0);
      const rest = body.querySelector('.seg-rest');
      if (!isFinite(len)) rest.innerHTML = '<span class="note warn">長さを数値で入力してください</span>';
      else if (sum > len + 0.5) rest.innerHTML = `<span class="note warn">分割の合計 ${Math.round(sum)} mm が全長を ${Math.round(sum - len)} mm 超えています</span>`;
      else rest.innerHTML = segs.length ? `分割合計 ${Math.round(sum)} mm / 残り(壁) <b>${Math.round(len - sum)}</b> mm` : '';
      // プレビュー
      const S = Math.max(5, (tw.x2 + 1500) / 110);
      const leafMax = segs.reduce((a, g) => (g.type === 'wall' ? a : Math.max(a, num(g.len) || 0)), 0);
      const m = Math.max(16 * S + tw.thick, leafMax + tw.thick + 2 * S);
      const pv = body.querySelector('.preview');
      pv.setAttribute('viewBox', `${-m} ${-m} ${tw.x2 + 2 * m} ${2 * m}`);
      const pj = { walls: [Object.assign({}, tw, { segments: segs.map((g) => Object.assign({}, g, { len: num(g.len) || 0 })) })], columns: [], fixtures: [], labels: [], dims: [], zones: [], grid: { xs: [], ys: [], visible: false } };
      pv.innerHTML = NZ.svgDefs(S, 'pv') + NZ.renderModel(pj, S, { prefix: 'pv' }) +
        `<text x="0" y="${-tw.thick / 2 - 1.5 * S}" font-size="${2.6 * S}" text-anchor="middle" fill="#E2552D">始点</text><text x="${tw.x2}" y="${-tw.thick / 2 - 1.5 * S}" font-size="${2.6 * S}" text-anchor="middle" fill="#E2552D">終点</text>` +
        `<path d="M${tw.x2 * 0.4},${-m * 0.75} L${tw.x2 * 0.6},${-m * 0.75}" stroke="#E2552D" stroke-width="${0.4 * S}"/><path d="M${tw.x2 * 0.6 - 1.5 * S},${-m * 0.75 - S} L${tw.x2 * 0.6},${-m * 0.75} L${tw.x2 * 0.6 - 1.5 * S},${-m * 0.75 + S}" fill="none" stroke="#E2552D" stroke-width="${0.4 * S}"/>`;
      showInner();
      if (o.isNew && st.temp && st.temp.wall && isFinite(len) && len > 0) {
        const fr = NZ.wallFrame(w), cl = centerLen(len);
        Object.assign(st.temp.wall, { x2: w.x1 + fr.u.x * cl, y2: w.y1 + fr.u.y * cl, thick: tw.thick, kind: tw.kind, just: tw.just, dim: tw.dim, segments: pj.walls[0].segments, innerMode: inner, ext0: ex.e0, ext1: ex.e1 });
        renderOverlay();
      }
    };
    // 分割の合計が全長ぴったり(または超過)のとき、直した所以外の「壁」で差を吸収する。
    // 入力の途中では変えず、欄を離れたときと OK のときに調整する
    let typed = false; // 長さの欄に、自分で数字を入れたか(なぞった長さのままの壁は、寸法チェックの対象にしない)
    body.addEventListener('input', (ev) => { if (ev.target.name === 'len') typed = true; });
    let pending = null; // {key: 直した行の番号 or 'len', filled: 直す前に合計が全長ぴったりだったか}
    let prevLen = initVal;
    const segSum = () => segs.reduce((a, g) => a + (num(g.len) || 0), 0);
    const isFilled = () => segs.length > 0 && Math.abs(prevLen - segSum()) <= 0.5;
    function balance() {
      if (!pending) return;
      const { key, filled } = pending;
      pending = null;
      const total = num(fv('len'));
      if (!(total > 0)) return;
      prevLen = total;
      let diff = total - segSum();
      if (Math.abs(diff) <= 0.5 || (diff > 0 && !filled)) return;
      // 終点側の「壁」から順に調整する(始点側に入れた寸法はなるべく変えない)
      const order = segs.map((g, i) => i).filter((i) => i !== key && (segs[i].type || 'wall') === 'wall').reverse();
      if (!order.length) return;
      if (diff < 0 && order.reduce((a, i) => a + (num(segs[i].len) || 0), 0) < -diff - 0.5) return; // 吸収しきれないときは警告のまま
      for (const i of order) {
        const cur = num(segs[i].len) || 0;
        const next = Math.max(0, Math.round(cur + diff));
        diff -= next - cur;
        segs[i].len = next;
        const el = body.querySelector(`.seg-row[data-i="${i}"] input[data-k="len"]`);
        if (el) el.value = next;
        if (Math.abs(diff) <= 0.5) break;
      }
      update();
    }
    body.addEventListener('change', (ev) => { if (ev.target.name === 'len' || ev.target.dataset.k === 'len') balance(); });
    body.querySelector('.dimkind').addEventListener('change', (ev) => {
      const v = num(fv('len'));
      inner = ev.target.value === 'inner';
      st.last.inner = inner;
      // 自分で打った数字は書き換えない(内法か芯々かだけを切り替える)。打つ前の目安の数字は換算する
      if (!typed && isFinite(v)) body.querySelector('[name="len"]').value = Math.round(inner ? v - ex.e0 - ex.e1 : v + ex.e0 + ex.e1);
      body.querySelector('.len-label').textContent = inner ? '内法・実測値 (mm)' : '壁芯の長さ (mm)';
      prevLen = num(fv('len')) || prevLen;
      pending = null;
      update();
    });
    body.addEventListener('input', (ev) => {
      const row = ev.target.closest('.seg-row');
      if (row) {
        const i = +row.dataset.i, k = ev.target.dataset.k;
        if (k === 'len' && (!pending || pending.key !== i)) { balance(); pending = { key: i, filled: isFilled() }; }
        segs[i][k] = k === 'sill' ? ev.target.checked : k === 'panels' ? +ev.target.value : ev.target.value;
        if (k === 'type') {
          const d = NZ.SEG_TYPES[segs[i].type];
          if (d.def && !num(segs[i].len)) segs[i].len = d.def;
          segs[i].panels = d.panels ? d.panels[0] : undefined;
          delete segs[i].sill;
          delete segs[i].ht;
          delete segs[i].bot;
          drawSegs();
          return;
        }
      } else if (ev.target.name === 'len' && (!pending || pending.key !== 'len')) {
        pending = { key: 'len', filled: isFilled() };
      }
      update();
    });
    body.addEventListener('change', (ev) => { if (ev.target.closest('.seg-row') && ev.target.dataset.k === 'type') drawSegs(); });
    body.addEventListener('click', (ev) => {
      const add = ev.target.dataset.add;
      if (add) {
        const def = NZ.SEG_TYPES[add];
        const len = num(fv('len')) || 0;
        const sum = segs.reduce((a, g) => a + (num(g.len) || 0), 0);
        const rest = Math.max(0, Math.round(len - sum));
        // 窓は、残りの長さが標準の幅の2.2倍までなら、残り全部を窓にする(壁いっぱいのサッシが多いため)
        const fill = ['window', 'windowSliding', 'windowFixed'].includes(add) && rest > 0 && rest <= def.def * 2.2;
        segs.push({ type: add, len: fill ? rest : def.def ? Math.min(def.def, rest) || def.def : rest, hinge: 'start', side: 'right', panels: def.panels ? def.panels[0] : undefined });
        drawSegs();
        const inputs = body.querySelectorAll('.seg-row input[data-k="len"]');
        if (inputs.length) inputs[inputs.length - 1].select();
      }
      if (ev.target.dataset.del !== undefined) { segs.splice(+ev.target.dataset.del, 1); drawSegs(); }
    });
    drawSegs();
    const li = body.querySelector('[name="len"]');
    setTimeout(() => { li.focus(); li.select(); }, 50);

    function apply(d) {
      balance();
      const len = num(fv('len')), thick = num(fv('thick')), height = num(fv('height'));
      if (!(len > 0) || !(thick > 0) || !(height > 0)) { toast('長さ・壁厚・壁高を正しく入力してください'); return false; }
      const segsOut = segs.map((g) => Object.assign({}, g, { len: num(g.len) || 0 })).filter((g) => g.len > 0);
      if (segsOut.reduce((a, g) => a + g.len, 0) > len + 0.5) { toast('分割の合計が全長を超えています'); return false; }
      // 扉・窓で壁がほぼ埋まっている(残りの壁が30mm以下)ときは、壁の部分を消して、建具を壁いっぱいにする
      let fullOpen = false;
      {
        const ops = segsOut.filter((g) => g.type !== 'wall');
        const wallLeft = len - ops.reduce((a, g) => a + g.len, 0);
        if (ops.length && wallLeft <= 30 && wallLeft > -0.5) {
          for (let i = segsOut.length - 1; i >= 0; i--) if (segsOut[i].type === 'wall') segsOut.splice(i, 1);
          segsOut[segsOut.length - 1].len += Math.max(0, wallLeft);
          fullOpen = true;
        }
      }
      // 建具の高さ・腰高(空欄=標準値)
      for (const g of segsOut) {
        for (const k of ['ht', 'bot']) {
          if (g[k] === undefined || String(g[k]).trim() === '') { delete g[k]; continue; }
          const v = num(g[k]);
          if (!(v >= 0) || (k === 'ht' && !(v > 0))) { toast(`${NZ.SEG_TYPES[g.type].label}の${k === 'ht' ? '高さ' : '腰高'}を正しく入力してください`); return false; }
          g[k] = Math.round(v);
        }
        const v0 = NZ.elevOpeningDefault && NZ.elevOpeningDefault(g.type);
        if (v0 && (g.ht !== undefined || g.bot !== undefined)) {
          const top = (g.bot ?? v0.bot) + (g.ht ?? v0.ht);
          if (top > height) { toast(`${NZ.SEG_TYPES[g.type].label}の上端(${v0.canBot ? '腰高+高さ' : '高さ'}=${top}mm)が壁高 ${height}mm を超えています`); return false; }
        }
      }
      const fr = NZ.wallFrame(w);
      Object.assign(st.last, { kind: fv('kind'), thick, just: fv('just') });
      const props = { thick, height, kind: fv('kind'), just: fv('just'), dim: fv('dim'), segments: segsOut, innerMode: inner };
      if (fullOpen) setTimeout(() => toast('壁いっぱいの建具にしました(壁の部分はありません)'), 0);
      if (inner) props.inner = len; else delete w.inner;
      if (typed) props.entered = true;
      else if (o.isNew) props.entered = false;
      const cl = centerLen(len);
      if (o.isNew) {
        // つながっていない端は、角で同じ厚みの壁とつながる見込み(壁厚の半分)を足した長さで比べる
        const clFit = inner ? cl + (ex.c0 ? 0 : thick / 2) + (ex.c1 ? 0 : thick / 2) : cl;
        const fitMsg = fitUnderlayToWall(w, fr, clFit, o.measured);
        if (fitMsg) { setTimeout(() => toast(fitMsg), 0); w.traced = Math.round(clFit); }
        // 終点側だけが既存の壁に付いているときは、そこを動かさず、始点側を寸法に合わせる
        if (ex.c1 && !ex.c0) Object.assign(w, props, { anchor: 'end', assumeCorner: true, x1: end0.x - fr.u.x * cl, y1: end0.y - fr.u.y * cl, x2: end0.x, y2: end0.y });
        else Object.assign(w, props, { anchor: 'start', assumeCorner: true, x2: w.x1 + fr.u.x * cl, y2: w.y1 + fr.u.y * cl });
        P().walls.push(w);
        st.temp = null;
        st.sel = null;
      } else {
        Object.assign(w, props);
        delete w.detected;
        if (o.fixStart !== undefined) w.anchor = o.fixStart === false ? 'end' : 'start';
        if (o.measured && P().underlay && P().underlay.calibrated) w.traced = o.measured;
        // 内法入力の壁は commit 時の solveWalls で長さとつながる壁の位置を決める
        if (!inner && Math.abs(cl - fr.L) > 0.01) {
          if (w.anchor === 'end') moveWallEnd(w, 1, { x: w.x2 - fr.u.x * cl, y: w.y2 - fr.u.y * cl });
          else moveWallEnd(w, 2, { x: w.x1 + fr.u.x * cl, y: w.y1 + fr.u.y * cl });
        }
      }
      commit();
    }
  }

  // ---------- 寸法 ----------
  function handleDimStroke(pts, e) {
    const fit = fitStroke(pts);
    const A = snapPoint(fit.A) || fit.A;
    const B0 = snapPoint(fit.B);
    let dir = B0 ? null : orthoDir(fit.dir);
    const B = B0 || { x: A.x + dir.x * fit.len, y: A.y + dir.y * fit.len };
    st.temp = { line: { a: A, b: B } };
    renderOverlay();
    dimDialog(null, { x1: A.x, y1: A.y, x2: B.x, y2: B.y, offset: -8 }, e);
  }
  function dimDialog(d, init, anchor) {
    const isNew = !d;
    const e = d || Object.assign({ id: NZ.uid(), text: '' }, init);
    const L = Math.round(Math.hypot(e.x2 - e.x1, e.y2 - e.y1));
    const dlg = openDialog({
      title: isNew ? '寸法の入力' : '寸法の編集', anchor,
      html: `<div class="row"><label class="f">実測値 (mm)<input name="val" class="big" inputmode="decimal" value="${isNew ? roundTo(L) : L}"></label></div>
        <label class="chk"><input type="checkbox" name="fit" checked>線の長さを実測値に合わせる(始点固定)</label>
        <div class="row"><label class="f">寸法線の離れ(紙面mm、+/-で反対側)<input name="off" inputmode="decimal" value="${e.offset}"></label>
        <label class="f">表示文字(空欄=数値)<input name="text" value="${esc(e.text || '')}"></label></div>`,
      buttons: [
        ...(isNew ? [] : [{ label: '消す', cls: 'danger', onClick: () => { removeEl(e.id); st.sel = null; commit(); } }]),
        { label: 'キャンセル', onClick: () => { st.temp = null; renderOverlay(); } },
        {
          label: 'OK', cls: 'primary', onClick: (dd) => {
            const v = num(dd.querySelector('[name=val]').value);
            if (!(v > 0)) { toast('数値を入力してください'); return false; }
            if (dd.querySelector('[name=fit]').checked) {
              const l = Math.hypot(e.x2 - e.x1, e.y2 - e.y1) || 1;
              e.x2 = e.x1 + ((e.x2 - e.x1) / l) * v; e.y2 = e.y1 + ((e.y2 - e.y1) / l) * v;
            }
            e.offset = num(dd.querySelector('[name=off]').value) || 0;
            e.text = dd.querySelector('[name=text]').value.trim();
            if (isNew) P().dims.push(e);
            st.temp = null;
            commit();
          },
        },
      ],
    });
    focusFirst(dlg.dlg);
  }

  // ---------- 下図トレース: 下図の閉じた線の中をタップすると、その形を自由図形にする ----------
  const TRACE_SENS = [['ふつう', 140], ['薄い線も拾う', 185], ['濃い線だけ', 105]];
  const TRACE_FINE = [['標準', 1], ['細かい', 0.5], ['粗い', 2.5]];
  async function traceAt(p, anchor) {
    const u = P().underlay;
    if (!u || !u.src || !u.visible) { toast('下図がありません。先に間取り図を読み込んでください'); return; }
    const sens = (st.last.traceSens || 0) % TRACE_SENS.length, thr = TRACE_SENS[sens][1];
    toast('下図から形を取っています…');
    let c = st.traceCache;
    if (!c || c.src !== u.src) {
      const img = new Image(); img.src = u.src;
      try { await img.decode(); } catch (err) { toast('下図を読み取れませんでした'); return; }
      const sc = Math.min(1, 3200 / Math.max(img.naturalWidth, img.naturalHeight));
      const W = Math.max(1, Math.round(img.naturalWidth * sc)), H = Math.max(1, Math.round(img.naturalHeight * sc));
      const cvs = document.createElement('canvas'); cvs.width = W; cvs.height = H;
      const cx = cvs.getContext('2d', { willReadFrequently: true });
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, W, H); cx.drawImage(img, 0, 0, W, H);
      const dta = cx.getImageData(0, 0, W, H).data, gray = new Uint8Array(W * H);
      for (let i = 0; i < W * H; i++) gray[i] = Math.max(dta[i * 4], dta[i * 4 + 1], dta[i * 4 + 2]);
      c = st.traceCache = { src: u.src, W, H, gray };
    }
    const { W, H, gray } = c;
    const mmx = u.w * u.mmPerPx / W, mmy = u.h * (u.mmPerPxY || u.mmPerPx) / H; // 1画素あたりのmm
    let sx = Math.round((p.x - u.x) / mmx), sy = Math.round((p.y - u.y) / mmy);
    if (sx < 0 || sy < 0 || sx >= W || sy >= H) { toast('下図の上をタップしてください'); return; }
    const isDark = (i) => gray[i] < thr;
    if (isDark(sy * W + sx)) { // 線の上をタップしたときは、近くの明るい所を探す
      let ok = false;
      for (let r = 1; r <= 8 && !ok; r++) for (let dy = -r; dy <= r && !ok; dy++) for (let dx = -r; dx <= r && !ok; dx++) {
        const x = sx + dx, y = sy + dy;
        if (x >= 0 && y >= 0 && x < W && y < H && !isDark(y * W + x)) { sx = x; sy = y; ok = true; }
      }
      if (!ok) { toast('線の上です。囲みの中をタップしてください'); return; }
    }
    // 4方向で塗りつぶし(斜めの隙間は通さない)
    const mask = new Uint8Array(W * H), stack = [sy * W + sx];
    mask[stack[0]] = 1;
    let area = 0;
    while (stack.length) {
      const i = stack.pop(); area++;
      const x = i % W, y = (i - x) / W;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) if (j >= 0 && !mask[j] && !isDark(j)) { mask[j] = 1; stack.push(j); }
      if (area > W * H * 0.3) { toast('囲みが閉じていません(線が途切れています)。「感度」を変えるか、「自由図形」でなぞってください'); return; }
    }
    if (area < 30) { toast('囲みが小さすぎます。もう少し大きい囲みの中をタップしてください'); return; }
    // 輪郭をたどる(Moore近傍)
    const dirs = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
    const at = (x, y) => x >= 0 && y >= 0 && x < W && y < H && mask[y * W + x] === 1;
    let fx = -1, fy = -1;
    outer: for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (mask[y * W + x]) { fx = x; fy = y; break outer; }
    const pts = [[fx, fy]];
    let cx0 = fx, cy0 = fy, b = 4, guard = 0;
    while (guard++ < W * H * 4) {
      let moved = false;
      for (let k = 1; k <= 8; k++) {
        const di = (b + k) % 8, nx = cx0 + dirs[di][0], ny = cy0 + dirs[di][1];
        if (at(nx, ny)) {
          const pv = dirs[(b + k - 1) % 8], px0 = cx0 + pv[0], py0 = cy0 + pv[1];
          b = dirs.findIndex((d0) => d0[0] === px0 - nx && d0[1] === py0 - ny);
          cx0 = nx; cy0 = ny; moved = true; break;
        }
      }
      if (!moved) break;
      if (cx0 === fx && cy0 === fy) break;
      pts.push([cx0, cy0]);
    }
    // 画素のギザギザをならしてから、点を間引く
    const nP = pts.length, win = Math.min(1, Math.floor(nP / 8));
    const sm = pts.map((_, i) => {
      let sx2 = 0, sy2 = 0;
      for (let k = -win; k <= win; k++) { const v = pts[(i + k + nP * 4) % nP]; sx2 += v[0]; sy2 += v[1]; }
      return [sx2 / (2 * win + 1), sy2 / (2 * win + 1)];
    });
    let mm = sm.map(([x, y]) => ({ x: u.x + (x + 0.5) * mmx, y: u.y + (y + 0.5) * mmy }));
    const fine = TRACE_FINE[(st.last.traceFine || 0) % TRACE_FINE.length];
    let tol = Math.max(2, 1.6 * Math.max(mmx, mmy)) * fine[1];
    let q = simplifyPts(mm.concat([mm[0]]), tol);
    q.pop();
    while (q.length > 220) { tol *= 1.3; q = simplifyPts(mm.concat([mm[0]]), tol); q.pop(); }
    q = q.map((v) => ({ x: Math.round(v.x), y: Math.round(v.y) }));
    if (q.length < 3) { toast('形がうまく取れませんでした'); return; }
    const fi = (st.last.traceFine || 0) % TRACE_FINE.length;
    shapeDialog(null, { pts: q, closed: true }, anchor, [{
      label: `細かさ: ${TRACE_FINE[fi][0]}`,
      onClick: () => { st.last.traceFine = fi + 1; setTimeout(() => traceAt(p, anchor), 0); },
    }, {
      label: `感度: ${TRACE_SENS[sens][0]}`,
      onClick: () => { st.last.traceSens = sens + 1; setTimeout(() => traceAt(p, anchor), 0); },
    }]);
  }

  // ---------- 自由図形(なぞった形を、折れ線・閉じた形・曲線にする) ----------
  // 線の点を間引く(Douglas-Peucker)
  function simplifyPts(pts, tol) {
    if (pts.length < 3) return pts.slice();
    const keep = new Array(pts.length).fill(false);
    keep[0] = keep[pts.length - 1] = true;
    const rec = (a, b) => {
      let mx = 0, mi = -1;
      for (let i = a + 1; i < b; i++) { const dd = distToSeg(pts[i], pts[a], pts[b]); if (dd > mx) { mx = dd; mi = i; } }
      if (mi >= 0 && mx > tol) { keep[mi] = true; rec(a, mi); rec(mi, b); }
    };
    rec(0, pts.length - 1);
    return pts.filter((_, i) => keep[i]);
  }
  function handleShapeStroke(pts, e) {
    const z = view().zoom;
    let q = simplifyPts(pts.map((s) => ({ x: s.x, y: s.y })), 12 / z);
    const L = Math.hypot(q[q.length - 1].x - q[0].x, q[q.length - 1].y - q[0].y);
    const closed = q.length > 3 && L < 40 / z;
    if (closed) q = q.slice(0, -1);
    // 壁の角・面に近い点は吸着させる
    q = q.map((s) => { const sp = snapPoint(s); return sp ? { x: sp.x, y: sp.y } : { x: Math.round(s.x), y: Math.round(s.y) }; });
    st.temp = null; renderOverlay();
    shapeDialog(null, { pts: q, closed }, e);
  }
  // 図形の角ひとつのR(丸み)
  function cornerDialog(sh, i, anchor) {
    const v = sh.pts[i];
    const dlg = openDialog({
      title: `この角のR(丸み) — 点${i + 1}/${sh.pts.length}`, anchor,
      html: `<div class="row"><label class="f">R (mm・0で直角)<input name="r" class="big" inputmode="decimal" value="${Math.round(+v.r || 0)}"></label></div>
        <label class="chk"><input type="checkbox" name="all">すべての角に同じRを入れる</label>
        <div class="note">角の点を引いて動かすこともできます。長い辺の半分より大きいRは、その長さまでになります。</div>`,
      buttons: [
        { label: 'この点を消す', cls: 'danger', onClick: () => { const min = sh.closed ? 3 : 2; if (sh.pts.length <= min) { toast(`これ以上は消せません(最低${min}点)`); return false; } sh.pts.splice(i, 1); commit(); } },
        { label: 'キャンセル' },
        {
          label: 'OK', cls: 'primary', onClick: (d) => {
            const r = num(d.querySelector('[name=r]').value);
            if (!(r >= 0)) { toast('0以上の数値で入力してください'); return false; }
            if (d.querySelector('[name=all]').checked) sh.pts.forEach((q) => { q.r = r; }); else v.r = r;
            commit();
          },
        },
      ],
    });
    focusFirst(dlg.dlg);
  }
  function shapeDialog(sh, init, anchor, extra) {
    const isNew = !sh;
    const e = sh || Object.assign({ id: NZ.uid(), style: st.last.shapeStyle || 'solid', weight: st.last.shapeWeight || 2, fill: st.last.shapeFill || 'none', smooth: false, closed: false }, init);
    const opt = (map, cur) => Object.entries(map).map(([k, v]) => `<option value="${k}" ${String(k) === String(cur) ? 'selected' : ''}>${v}</option>`).join('');
    const dlg = openDialog({
      title: isNew ? '自由図形' : '自由図形の編集', anchor,
      html: `<div class="row"><label class="f">線の種類<select name="style">${opt(NZ.LINE_STYLES, e.style)}</select></label><label class="f">太さ<select name="weight">${opt(NZ.LINE_WEIGHTS, e.weight)}</select></label></div>
        <div class="row"><label class="f">中の塗り<select name="fill">${opt({ none: 'なし', white: '白', grey: 'うすいグレー' }, e.fill || 'none')}</select></label></div>
        <div class="row"><label class="f">名前(図形の中に表示・空欄は表示なし)<input name="name" value="${esc(e.name || '')}" placeholder="例: トイレ"></label><label class="f">全部の角のR (mm・空欄は変えない)<input name="allr" inputmode="decimal" value=""></label></div>
        <label class="chk"><input type="checkbox" name="closed" ${e.closed ? 'checked' : ''}>端をつないで、閉じた形にする</label>
        <label class="chk"><input type="checkbox" name="smooth" ${e.smooth ? 'checked' : ''}>角をなめらかな曲線にする(丸い形・湯船など)</label>
        <div class="note">描いたあと、選ぶと現れる丸い点を引いて形を整えられます。点をタップすると、その角だけRを変えたり消したりできます。点の上で右クリックでも消せ、辺の上で右クリックすると点が増えます。寸法は「寸法」ツールで入れてください。</div>`,
      buttons: [
        ...(isNew ? [] : [{ label: '消す', cls: 'danger', onClick: () => { removeEl(e.id); st.sel = null; commit(); } }]),
        ...(extra || []),
        { label: 'キャンセル', onClick: () => { st.temp = null; renderOverlay(); } },
        {
          label: 'OK', cls: 'primary', onClick: (d) => {
            const g = (n) => d.querySelector(`[name=${n}]`);
            const ar = g('allr').value.trim();
            if (ar !== '') { const rv = num(ar); if (!(rv >= 0)) { toast('Rは0以上の数値で入力してください'); return false; } e.pts.forEach((q) => { q.r = rv; }); }
            e.name = g('name').value.trim();
            Object.assign(e, { style: g('style').value, weight: +g('weight').value || 2, fill: g('fill').value, closed: g('closed').checked, smooth: g('smooth').checked });
            st.last.shapeStyle = e.style; st.last.shapeWeight = e.weight; st.last.shapeFill = e.fill;
            if (isNew) P().shapes.push(e);
            st.temp = null;
            commit();
          },
        },
      ],
    });
    focusFirst(dlg.dlg);
  }

  // ---------- 点線・破線・実線(上にある棚、見えない所の線など) ----------
  function handleLineStroke(pts, e) {
    const fit = fitStroke(pts);
    const A = snapPoint(fit.A) || fit.A;
    const B0 = snapPoint(fit.B);
    const dir = B0 ? null : orthoDir(fit.dir);
    const B = B0 || { x: A.x + dir.x * fit.len, y: A.y + dir.y * fit.len };
    st.temp = { line: { a: A, b: B } };
    renderOverlay();
    lineDialog(null, { x1: A.x, y1: A.y, x2: B.x, y2: B.y }, e);
  }
  function lineDialog(l, init, anchor) {
    const isNew = !l;
    const e = l || Object.assign({ id: NZ.uid(), style: st.last.lineStyle || 'dot', weight: st.last.lineWeight || 2 }, init);
    const L0 = e.rect ? 0 : Math.hypot(e.x2 - e.x1, e.y2 - e.y1);
    const opt = (map, cur) => Object.entries(map).map(([k, v]) => `<option value="${k}" ${String(k) === String(cur) ? 'selected' : ''}>${v}</option>`).join('');
    const dlg = openDialog({
      title: (isNew ? '' : '') + (e.rect ? '点線の枠' : '点線・線'), anchor,
      html: `<div class="row"><label class="f">線の種類<select name="style">${opt(NZ.LINE_STYLES, e.style)}</select></label><label class="f">太さ<select name="weight">${opt(NZ.LINE_WEIGHTS, e.weight)}</select></label></div>`
        + (e.rect
          ? `<div class="row"><label class="f">幅 (mm)<input name="w" class="big" inputmode="decimal" value="${Math.round(e.w)}"></label><label class="f">奥行 (mm)<input name="h" class="big" inputmode="decimal" value="${Math.round(e.h)}"></label></div>`
          : `<div class="row"><label class="f">長さ (mm)<input name="len" class="big" inputmode="decimal" value="${isNew ? roundTo(L0) : Math.round(L0)}"></label></div><label class="chk"><input type="checkbox" name="fit" checked>線の長さを、入れた数字に合わせる(始点を動かさない)</label>`)
        + '<div class="note">上にある棚・吊戸棚など、見えない所や上の物は「点線」や「破線」で。端の丸い点を引いても直せます。</div>',
      buttons: [
        ...(isNew ? [] : [{ label: '消す', cls: 'danger', onClick: () => { removeEl(e.id); st.sel = null; commit(); } }]),
        { label: 'キャンセル', onClick: () => { st.temp = null; renderOverlay(); } },
        {
          label: 'OK', cls: 'primary', onClick: (d) => {
            const g = (n) => d.querySelector(`[name=${n}]`);
            if (e.rect) {
              const w = num(g('w').value), h = num(g('h').value);
              if (!(w > 0) || !(h > 0)) { toast('幅と奥行を数値で入力してください'); return false; }
              e.w = w; e.h = h;
            } else {
              const v = num(g('len').value);
              if (!(v > 0)) { toast('長さを数値で入力してください'); return false; }
              if (g('fit').checked && Math.abs(v - L0) >= 0.5) {
                const k = L0 || 1;
                e.x2 = e.x1 + ((e.x2 - e.x1) / k) * v; e.y2 = e.y1 + ((e.y2 - e.y1) / k) * v;
              }
            }
            e.style = g('style').value; e.weight = +g('weight').value || 2;
            st.last.lineStyle = e.style; st.last.lineWeight = e.weight;
            if (isNew) P().lines.push(e);
            st.temp = null;
            commit();
          },
        },
      ],
    });
    focusFirst(dlg.dlg);
  }

  // ---------- 下図の縮尺を、最初に入れた壁の寸法に自動で合わせる ----------
  // 下図(写真・スキャン・PDF)は縮尺がずれていたり、縦と横で縮み方が違ったりする。
  // 横向きの壁・縦向きの壁それぞれ、図面で最初の1本の「入れた寸法」と「なぞった長さ」の比で、その向きの縮尺を直す。
  // 直すときは壁の始点を中心に伸び縮みさせるので、なぞった壁の下に下図の線が来る。
  function fitUnderlayToWall(w, fr, cl, measured) {
    const u = P().underlay;
    // 自分で縮尺を合わせた下図は動かさない。短い壁はなぞりの誤差が大きいので、基準にしない
    if (!u || !u.src || !u.visible || u.manual || !(measured >= 1500) || !(cl > 0)) return null;
    const ax = Math.abs(fr.u.x) > 0.94 ? 'x' : Math.abs(fr.u.y) > 0.94 ? 'y' : null;
    if (!ax) return null;
    u.fitAxes = u.fitAxes || {};
    if (u.fitAxes[ax]) return null;
    // すでにこの向きの壁(確定済み)がある図面では、勝手に動かさない
    const same = P().walls.some((o) => !o.detected && o !== w && (ax === 'x' ? Math.abs(NZ.wallFrame(o).u.x) > 0.94 : Math.abs(NZ.wallFrame(o).u.y) > 0.94));
    if (same) return null;
    u.fitAxes[ax] = true;
    const k = cl / measured;
    if (Math.abs(k - 1) < 0.02 || Math.abs(k - 1) > 0.6) return null; // 2%未満は合っている、60%超は入力ミスの疑い
    if (ax === 'x') { u.x = w.x1 - (w.x1 - u.x) * k; u.mmPerPx *= k; if (!u.mmPerPxY) u.mmPerPxY = u.mmPerPx / k; }
    else { const my = u.mmPerPxY || u.mmPerPx; u.y = w.y1 - (w.y1 - u.y) * k; u.mmPerPxY = my * k; }
    u.calibrated = true;
    renderUnderlay();
    return `下図の${ax === 'x' ? '横' : '縦'}の縮尺を、入れた寸法に合わせました(${k > 1 ? '+' : ''}${Math.round((k - 1) * 100)}%)`;
  }

  // ---------- 縮尺合わせ ----------
  // 下図は縦と横で縮み方が違うことがあるので、横の寸法・縦の寸法で別々に合わせられる
  function handleCalib(pts, e) {
    const u = P().underlay;
    if (!u) { st.temp = null; renderOverlay(); toast('先に下図画像を読み込んでください'); return; }
    const fit = fitStroke(pts);
    st.temp = { line: { a: fit.A, b: fit.B } };
    renderOverlay();
    const axis = Math.abs(fit.dir.x) > 0.97 ? 'x' : Math.abs(fit.dir.y) > 0.97 ? 'y' : null;
    const other = axis === 'x' ? 'y' : 'x';
    // もう一方の向きを先に合わせてあれば、今度はこの向きだけ
    const only = !!(axis && u.manual && u.manual[other]);
    const axisName = axis === 'x' ? '横' : '縦';
    const dlg = openDialog({
      title: '下図の縮尺合わせ', anchor: e,
      html: `<div class="note">なぞった部分の実際の長さを入力してください(図面に印字してある寸法や実測値)。寸法線の端から端まで、まっすぐなぞるほど正確に合います。</div>
        <div class="row"><label class="f">実寸 (mm)<input name="val" class="big" inputmode="decimal" value=""></label></div>
        ${axis ? `<label class="chk"><input type="checkbox" name="only" ${only ? 'checked' : ''}>${axisName}の縮尺だけを合わせる(${axisName === '横' ? '縦' : '横'}は変えない)</label>` : ''}
        <label class="chk"><input type="checkbox" name="scaleAll" checked>下図に合わせて置いた要素も一緒に拡大縮小する</label>
        <div class="note">寸法を入力して描いた壁(実測値)は、長さ・位置とも動かしません。自動検出した壁・柱、設備・文字・写真などの位置が対象です。${only ? '' : '<br>このあと、直角の向きの寸法ももう1本合わせると、ズレが小さくなります。'}</div>`,
      buttons: [
        { label: 'キャンセル', onClick: () => { st.temp = null; renderOverlay(); } },
        {
          label: 'OK', cls: 'primary', onClick: (d) => {
            const v = num(d.querySelector('[name=val]').value);
            if (!(v > 0)) { toast('数値を入力してください'); return false; }
            const k = v / fit.len;
            const one = !!d.querySelector('[name=only]')?.checked;
            st.temp = null;
            calibrate(one && axis === 'y' ? 1 : k, one && axis === 'x' ? 1 : k, fit.A, d.querySelector('[name=scaleAll]').checked, axis);
            toast(one ? `下図の${axisName}の縮尺を合わせました` : `下図の縮尺を合わせました${axis ? `。次は${axis === 'x' ? '縦' : '横'}の寸法を1本なぞると、さらに正確になります` : ''}`, 5000);
          },
        },
      ],
    });
    focusFirst(dlg.dlg);
  }
  // なぞり始めの点 A を動かさずに、下図を横 kx 倍・縦 ky 倍にする
  function calibrate(kx, ky, A, scaleAll, axis) {
    const u = P().underlay;
    const my = u.mmPerPxY || u.mmPerPx;
    u.x = A.x - (A.x - u.x) * kx; u.y = A.y - (A.y - u.y) * ky;
    u.mmPerPx *= kx; u.mmPerPxY = my * ky;
    u.calibrated = true;
    u.manual = Object.assign({}, u.manual, axis ? { [axis]: true } : { x: true, y: true });
    for (const w of P().walls) delete w.traced; // 合わせ直す前になぞった長さは、もう比べない
    if (scaleAll) scaleModel(A.x, A.y, kx, ky);
    renderUnderlay();
    commit();
    fitView();
  }
  function scaleModel(ox, oy, kx, ky) {
    const sx = (x) => ox + (x - ox) * kx, sy = (y) => oy + (y - oy) * ky, k = Math.sqrt(kx * ky);
    const p = P();
    // 寸法を入力して描いた壁(実測値)は対象外。下図から自動検出した(未確定の)壁だけを拡大縮小する
    for (const w of p.walls) {
      if (!w.detected) continue;
      w.x1 = sx(w.x1); w.y1 = sy(w.y1); w.x2 = sx(w.x2); w.y2 = sy(w.y2);
      w.thick = Math.max(50, Math.round((w.thick * k) / 5) * 5);
      (w.segments || []).forEach((g) => (g.len *= k));
    }
    for (const c of p.columns) { c.x = sx(c.x); c.y = sy(c.y); if (c.detected) { c.w *= kx; c.d *= ky; } }
    for (const f of p.fixtures) { f.x = sx(f.x); f.y = sy(f.y); }
    for (const l of p.labels) { l.x = sx(l.x); l.y = sy(l.y); }
    for (const ph of p.photos || []) { ph.x = sx(ph.x); ph.y = sy(ph.y); }
    for (const d of p.dims) { d.x1 = sx(d.x1); d.y1 = sy(d.y1); d.x2 = sx(d.x2); d.y2 = sy(d.y2); }
    for (const sh of p.shapes || []) sh.pts = sh.pts.map((q) => Object.assign({}, q, { x: sx(q.x), y: sy(q.y) }));
    for (const l of p.lines || []) { if (l.rect) { l.x = sx(l.x); l.y = sy(l.y); l.w *= kx; l.h *= ky; } else { l.x1 = sx(l.x1); l.y1 = sy(l.y1); l.x2 = sx(l.x2); l.y2 = sy(l.y2); } }
    for (const z of [...p.zones, ...p.floors]) { z.x = sx(z.x); z.y = sy(z.y); z.w *= kx; z.h *= ky; }
    p.grid.xs = p.grid.xs.map(sx); p.grid.ys = p.grid.ys.map(sy);
  }

  // ---------- 柱 ----------
  function columnDialog(c, p, anchor) {
    const isNew = !c;
    const e = c || { id: NZ.uid(), x: p.x, y: p.y, w: 600, d: 600, kind: 'structure' };
    const dlg = openDialog({
      title: isNew ? '柱の配置' : '柱の編集', anchor,
      html: `<div class="row"><label class="f">幅 X (mm)<input name="w" class="big" inputmode="decimal" value="${Math.round(e.w)}"></label><label class="f">奥行 Y (mm)<input name="d" class="big" inputmode="decimal" value="${Math.round(e.d)}"></label></div>
        <div class="row"><label class="f">種別<select name="kind"><option value="structure" ${e.kind === 'structure' ? 'selected' : ''}>構造柱(変更不可)</option><option value="existing" ${e.kind === 'existing' ? 'selected' : ''}>既存柱・PS等</option></select></label></div>`,
      buttons: [
        ...(isNew ? [] : [{ label: '消す', cls: 'danger', onClick: () => { removeEl(e.id); st.sel = null; commit(); } }]),
        { label: 'キャンセル' },
        {
          label: 'OK', cls: 'primary', onClick: (d) => {
            const w = num(d.querySelector('[name=w]').value), dd = num(d.querySelector('[name=d]').value);
            if (!(w > 0 && dd > 0)) { toast('サイズを入力してください'); return false; }
            Object.assign(e, { w, d: dd, kind: d.querySelector('[name=kind]').value });
            delete e.detected;
            snapElement({ coll: 'columns', el: e });
            if (isNew) P().columns.push(e);
            commit();
          },
        },
      ],
    });
    focusFirst(dlg.dlg);
  }

  // ---------- 設備 ----------
  function fixtureDialog(f, p, anchor, mode) {
    const isNew = !f;
    const furn = mode ? mode === 'furniture' : NZ.fixtureCat(f.type) !== 'equip';
    const type0 = f ? f.type : furn ? st.last.furnitureType || 'table' : st.last.fixtureType;
    const pre0 = NZ.FIXTURE_TYPES[type0].presets[0];
    const e = f || Object.assign({ id: NZ.uid(), x: p.x, y: p.y, type: type0, w: pre0.w, d: pre0.d, h: pre0.h, rot: 0, model: '', label: '', shape: pre0.shape }, pre0.opt ? { opt: Object.assign({}, pre0.opt) } : {});
    const cats = furn ? ['loose', 'built'] : ['equip', 'part', 'loose', 'built'];
    const typeOpts = cats.map((c) => `<optgroup label="${NZ.FIXTURE_CATS[c]}">` + Object.entries(NZ.FIXTURE_TYPES).filter(([k]) => NZ.fixtureGroup(k) === c).map(([k, v]) => `<option value="${k}" ${k === e.type ? 'selected' : ''}>${v.label}</option>`).join('') + '</optgroup>').join('');
    let shape = e.shape;
    // 種類ごとの細かい設定(口数・タンクの位置など)の入力欄
    const optRows = (type, cur) => ((NZ.FIXTURE_TYPES[type] || {}).opts || []).filter((o) => {
      const at = (k) => (cur && cur[k] !== undefined ? cur[k] : ((NZ.FIXTURE_TYPES[type].opts || []).find((x) => x.key === k) || {}).def);
      const hit = (k, v) => (Array.isArray(v) ? v.map(String).includes(String(at(k))) : String(at(k)) === String(v));
      if (o.when && !Object.entries(o.when).every(([k, v]) => hit(k, v))) return false;
      if (o.unless && Object.entries(o.unless).some(([k, v]) => hit(k, v))) return false;
      return true;
    }).reduce((acc, o) => {
      const v = cur && cur[o.key] !== undefined ? cur[o.key] : o.def;
      const h = o.num
        ? `<label class="f">${o.label}<input name="opt-${o.key}" inputmode="decimal" value="${esc(String(v))}"></label>`
        : `<label class="f">${o.label}<select name="opt-${o.key}">${o.choices.map(([cv, cl]) => `<option value="${cv}" ${String(cv) === String(v) ? 'selected' : ''}>${cl}</option>`).join('')}</select></label>`;
      if (o.fold) acc.fold.push(h); else acc.main.push(h);
      return acc;
    }, { main: [], fold: [] });
    const optHtml = (type, cur) => {
      const r = optRows(type, cur);
      const free = (NZ.FIXTURE_TYPES[type].opts || []).some((o) => o.fold) && r.fold.length;
      return r.main.join('')
        + (free ? `<div class="note" style="flex:1 1 100%">「OK」を押すと、図面のトイレに赤い丸(タンク・便器)が出ます。タンクの角(赤い丸)を1つずつつかんで、下図の形に合わせます。辺の白い小さな丸をつかむと角が増えます。角の上で右クリック(トラックパッドは2本指タップ)か、角を2回タップで消せます。辺の上で右クリックすると角が増えます。緑の丸でタンク・便器の全体を動かし、白い大きな丸で回します。</div>
        <details style="flex:1 1 100%"><summary style="cursor:pointer;font-weight:700;padding:6px 0">数字で入れる(つかんで動かすときは不要)</summary><div class="row">${r.fold.join('')}</div></details>` : '');
    };
    const dlg = openDialog({
      title: (isNew ? (furn ? '家具の配置' : '設備の配置') : furn ? '家具の編集' : '設備の編集'), anchor, wide: true,
      html: `<div class="row"><label class="f">種類<select name="type">${typeOpts}</select></label><label class="f">サイズ選択<select name="preset"></select></label></div>
        <div class="row"><label class="f">品番<input name="model" value="${esc(e.model || '')}" placeholder="例: TOTO CES9151 / LIXIL BKW-1616"></label></div>
        ${AI_ON ? `<div class="row" style="align-items:center"><button class="btn-search" style="border:0;border-radius:9px;padding:10px 14px;background:var(--accent);color:#fff;cursor:pointer">品番の寸法をネット検索</button><span class="note">AI(Claude)がメーカー情報を検索します。結果は端末に保存され次回から再利用されます。</span></div>
        <div class="search-res"></div>` : ''}
        <div class="row"><label class="f">幅 W (mm)<input name="w" inputmode="decimal" value="${Math.round(e.w)}"></label><label class="f">奥行 D (mm)<input name="d" inputmode="decimal" value="${Math.round(e.d)}"></label><label class="f">高さ H (mm)<input name="h" inputmode="decimal" value="${Math.round(e.h || 0)}"></label></div>
        <div class="row opt-row">${optHtml(e.type, e.opt)}</div>
        <div class="row"><label class="f">向き(背面の方向)<select name="rot">${[[0, '上(背面が上)'], [90, '右'], [180, '下'], [270, '左'], [45, '右上(斜め)'], [135, '右下(斜め)'], [225, '左下(斜め)'], [315, '左上(斜め)']].map(([v, l]) => `<option value="${v}" ${+e.rot === v ? 'selected' : ''}>${l}</option>`).join('')}${[0, 90, 180, 270].includes(+e.rot) ? '' : `<option value="${e.rot}" selected>${e.rot}°</option>`}</select></label><label class="f">表示名(空欄=種類名)<input name="label" value="${esc(e.label || '')}"></label></div>`,
      buttons: [
        ...(isNew ? [] : [{ label: '消す', cls: 'danger', onClick: () => { removeEl(e.id); st.sel = null; commit(); } }]),
        { label: 'キャンセル' },
        {
          label: 'OK', cls: 'primary', onClick: (d) => {
            const g = (n) => d.querySelector(`[name=${n}]`).value;
            const w = num(g('w')), dd = num(g('d'));
            if (!(w > 0 && dd > 0)) { toast('幅と奥行を入力してください'); return false; }
            Object.assign(e, { type: g('type'), w, d: dd, h: num(g('h')) || 0, rot: +g('rot') || 0, model: g('model').trim(), label: g('label').trim() });
            if (shape === 'round' && e.type === 'table') e.shape = 'round'; else delete e.shape;
            const opt = Object.assign({}, e.opt, readOpts());
            if (Object.keys(opt).length) e.opt = opt; else delete e.opt;
            delete e.detected;
            if (NZ.fixtureCat(e.type) === 'equip') st.last.fixtureType = e.type; else st.last.furnitureType = e.type;
            snapElement({ coll: 'fixtures', el: e });
            if (isNew) P().fixtures.push(e);
            commit();
            if (e.type === 'toilet' && NZ.fixtureOpt(e, 'tank') === 'free') {
              st.sel = e.id; setTool('select'); renderOverlay();
              toast('タンクの角(赤い丸)を、下図の形に合わせて1つずつ動かします', 7000);
            }
          },
        },
      ],
    });
    const d = dlg.dlg;
    // 種類の設定を読み取る(欄が見えているものだけ)
    const readOpts = () => {
      const opt = {};
      for (const o of (NZ.FIXTURE_TYPES[d.querySelector('[name=type]').value].opts || [])) {
        const el = d.querySelector(`[name=opt-${o.key}]`);
        if (!el) continue;
        if (o.num) { const n = parseFloat(String(el.value).replace(/[０-９．－]/g, (c) => ({ '．': '.', '－': '-' }[c] || String.fromCharCode(c.charCodeAt(0) - 0xfee0)))); opt[o.key] = isNaN(n) ? o.def : n; }
        else { const ch = o.choices.find((c) => String(c[0]) === el.value); opt[o.key] = ch ? ch[0] : el.value; }
      }
      return opt;
    };
    d.querySelector('.opt-row').addEventListener('change', (ev) => {
      if (ev.target.name === 'opt-tank') d.querySelector('.opt-row').innerHTML = optHtml(d.querySelector('[name=type]').value, Object.assign({}, e.opt, readOpts()));
    });
    const fillPresets = () => {
      const t = d.querySelector('[name=type]').value;
      d.querySelector('[name=preset]').innerHTML = '<option value="">— 選択 —</option>' + NZ.FIXTURE_TYPES[t].presets.map((p, i) => `<option value="${i}">${p.name} (${p.w}×${p.d})</option>`).join('');
    };
    fillPresets();
    d.querySelector('[name=type]').addEventListener('change', () => {
      fillPresets();
      const t0 = d.querySelector('[name=type]').value, p0 = NZ.FIXTURE_TYPES[t0].presets[0];
      d.querySelector('[name=w]').value = p0.w; d.querySelector('[name=d]').value = p0.d; d.querySelector('[name=h]').value = p0.h;
      d.querySelector('.opt-row').innerHTML = optHtml(t0, p0.opt);
      shape = p0.shape;
    });
    d.querySelector('[name=preset]').addEventListener('change', (ev) => {
      if (ev.target.value === '') return;
      const t1 = d.querySelector('[name=type]').value, p0 = NZ.FIXTURE_TYPES[t1].presets[+ev.target.value];
      d.querySelector('[name=w]').value = p0.w; d.querySelector('[name=d]').value = p0.d; d.querySelector('[name=h]').value = p0.h;
      if (p0.opt) d.querySelector('.opt-row').innerHTML = optHtml(t1, Object.assign({}, e.opt, p0.opt));
      shape = p0.shape;
    });
    if (AI_ON) d.querySelector('.btn-search').addEventListener('click', async () => {
      const code = d.querySelector('[name=model]').value.trim();
      const res = d.querySelector('.search-res');
      if (!code) { res.innerHTML = '<span class="note warn">品番を入力してください</span>'; return; }
      const key = code.toUpperCase().replace(/\s+/g, '');
      res.innerHTML = '<span class="spinner"></span>検索中…(30秒〜1分ほどかかることがあります)';
      try {
        let r = await NZ.db.getProduct(key);
        let cached = !!r;
        if (!r) {
          const typeLabel = NZ.FIXTURE_TYPES[d.querySelector('[name=type]').value].label;
          r = await NZ.aiSearchProduct(code, typeLabel);
          r.key = key;
          if (r.w && r.d) await NZ.db.putProduct(r);
        }
        if (r.w) d.querySelector('[name=w]').value = Math.round(r.w);
        if (r.d) d.querySelector('[name=d]').value = Math.round(r.d);
        if (r.h) d.querySelector('[name=h]').value = Math.round(r.h);
        const src = r.source && /^https?:\/\//.test(r.source) ? `<a href="${esc(r.source)}" target="_blank" rel="noopener">${esc(r.source)}</a>` : esc(r.source || '');
        res.innerHTML = `<b>${esc(r.maker || '')} ${esc(r.name || '')}</b> W${r.w ?? '?'} × D${r.d ?? '?'} × H${r.h ?? '?'} mm${cached ? '(保存済みの結果)' : ''}<br>${esc(r.note || '')}<br>${src}<br><span class="note">※必ずメーカー資料で確認してください。</span>`;
      } catch (err) {
        res.innerHTML = `<span class="note warn">検索できませんでした: ${esc(err.message || err)}</span>`;
      }
    });
  }

  // ---------- 室名 ----------
  function labelDialog(l, p, anchor) {
    const isNew = !l;
    const e = l || { id: NZ.uid(), x: p.x, y: p.y, text: '', sub: '', size: 3.5 };
    const dlg = openDialog({
      title: isNew ? '室名・文字' : '文字の編集', anchor,
      html: `<div class="row"><label class="f">室名<input name="text" value="${esc(e.text)}" list="room-names"></label></div>
        <datalist id="room-names">${['LDK', 'リビング', 'ダイニング', 'キッチン', '洋室', '和室', '寝室', '子供室', '浴室', '洗面脱衣室', 'トイレ', '玄関', 'ホール', '廊下', 'WIC', '収納', 'クローゼット', 'バルコニー', 'PS', 'MB'].map((s) => `<option value="${s}">`).join('')}</datalist>
        <div class="row"><label class="f">2行目(広さ・仕上など)<input name="sub" value="${esc(e.sub || '')}" placeholder="例: 12.5帖"></label><label class="f">文字の大きさ(紙面mm)<input name="size" inputmode="decimal" value="${e.size}"></label></div>`,
      buttons: [
        ...(isNew ? [] : [{ label: '消す', cls: 'danger', onClick: () => { removeEl(e.id); st.sel = null; commit(); } }]),
        { label: 'キャンセル' },
        {
          label: 'OK', cls: 'primary', onClick: (d) => {
            const t = d.querySelector('[name=text]').value.trim();
            if (!t) { toast('文字を入力してください'); return false; }
            Object.assign(e, { text: t, sub: d.querySelector('[name=sub]').value.trim(), size: num(d.querySelector('[name=size]').value) || 3.5 });
            if (isNew) P().labels.push(e);
            commit();
          },
        },
      ],
    });
    focusFirst(dlg.dlg);
  }

  // ---------- 水回り範囲 ----------
  function zoneDialog(z, rect, anchor) {
    const isNew = !z;
    const e = z || Object.assign({ id: NZ.uid(), type: 'kitchen', label: '' }, rect);
    openDialog({
      title: isNew ? '範囲の種類' : '範囲の編集', anchor,
      html: `<div class="row"><label class="f">種類<select name="type">${Object.entries(NZ.ZONE_TYPES).map(([k, v]) => `<option value="${k}" ${k === e.type ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label><label class="f">表示名(空欄=種類名)<input name="label" value="${esc(e.label || '')}"></label></div>
        <div class="row"><label class="f">幅 (mm)<input name="w" inputmode="decimal" value="${Math.round(e.w)}"></label><label class="f">奥行 (mm)<input name="h" inputmode="decimal" value="${Math.round(e.h)}"></label></div>
        <div class="note">おおよその位置の目安です。印刷には含まれません(図面情報で変更可)。</div>`,
      buttons: [
        ...(isNew ? [] : [{ label: '消す', cls: 'danger', onClick: () => { removeEl(e.id); st.sel = null; commit(); } }]),
        { label: 'キャンセル', onClick: () => { st.temp = null; renderOverlay(); } },
        {
          label: 'OK', cls: 'primary', onClick: (d) => {
            Object.assign(e, { type: d.querySelector('[name=type]').value, label: d.querySelector('[name=label]').value.trim(), w: num(d.querySelector('[name=w]').value) || e.w, h: num(d.querySelector('[name=h]').value) || e.h });
            delete e.detected;
            if (isNew) P().zones.push(e);
            st.temp = null;
            commit();
          },
        },
      ],
    });
  }

  // ---------- 床仕上げ ----------
  // バルコニー(床の仲間として持つ。手すりの線で描き、床の面積・見積には数えない)
  function balconyDialog(bl, rect, anchor) {
    const isNew = !bl;
    const e = bl || Object.assign({ id: NZ.uid(), type: 'balcony' }, rect);
    const band = NZ.balconyBand(e);
    const dlg = openDialog({
      title: isNew ? 'バルコニー' : 'バルコニーの編集', anchor,
      html: `<div class="row"><label class="f">幅・横 (mm)<input name="w" class="big" inputmode="decimal" value="${roundTo(e.w)}"></label><label class="f">奥行・縦 (mm)<input name="h" class="big" inputmode="decimal" value="${roundTo(e.h)}"></label></div>
        <div class="row"><label class="f">手すりの厚さ 上 (mm)<input name="bt" inputmode="decimal" value="${roundTo(band.t)}"></label><label class="f">手すりの厚さ 下 (mm)<input name="bb" inputmode="decimal" value="${roundTo(band.b)}"></label></div>
        <div class="row"><label class="f">手すりの厚さ 左 (mm)<input name="bl" inputmode="decimal" value="${roundTo(band.l)}"></label><label class="f">手すりの厚さ 右 (mm)<input name="br" inputmode="decimal" value="${roundTo(band.r)}"></label></div>
        <div class="note band-info"></div>
        <div class="note">幅・奥行は、手すりの外側の大きさです。建物の壁に接する辺は、厚さを 0 にすると手すりを描きません(壁の線だけになります)。大きさは、選んで丸い点を引いても直せます。</div>`,
      buttons: [
        ...(isNew ? [] : [{ label: '消す', cls: 'danger', onClick: () => { removeEl(e.id); st.sel = null; commit(); } }]),
        { label: 'キャンセル', onClick: () => { st.temp = null; renderOverlay(); } },
        {
          label: 'OK', cls: 'primary', onClick: (d) => {
            const w = num(d.querySelector('[name=w]').value), h = num(d.querySelector('[name=h]').value);
            if (!(w > 0) || !(h > 0)) { toast('幅と奥行を数値で入力してください'); return false; }
            // 上や左へ広がる形で囲んだ場合も、建物に近い側(手前の辺)は元の位置のまま
            const p = P(), bb = p.walls.length ? NZ.modelBBox(p, false) : null;
            if (bb && e.y + e.h / 2 < (bb.y0 + bb.y1) / 2) e.y += e.h - h;
            if (bb && e.x + e.w / 2 < (bb.x0 + bb.x1) / 2 && e.x + e.w <= (bb.x0 + bb.x1) / 2) e.x += e.w - w;
            const bv = (n) => { const t = d.querySelector(`[name=${n}]`).value.trim(); return t === '' ? 0 : num(t); };
            const nb = { t: bv('bt'), b: bv('bb'), l: bv('bl'), r: bv('br') };
            if ([nb.t, nb.b, nb.l, nb.r].some((v) => !(v >= 0))) { toast('手すりの厚さは 0 以上の数値で入力してください'); return false; }
            if (nb.l + nb.r >= w || nb.t + nb.b >= h) { toast('手すりの厚さが大きすぎて、内側が残りません'); return false; }
            e.w = w; e.h = h;
            const df = NZ.balconyBand({ w, h });
            if (['t', 'b', 'l', 'r'].every((k) => Math.abs(nb[k] - df[k]) < 0.5) && !e.band) delete e.band; else e.band = nb;
            if (isNew) p.floors.push(e);
            st.temp = null;
            commit();
          },
        },
      ],
    });
    const dd = dlg.dlg, info = () => {
      const v = (n) => num(dd.querySelector(`[name=${n}]`).value) || 0;
      const iw = v('w') - v('bl') - v('br'), ih = v('h') - v('bt') - v('bb');
      dd.querySelector('.band-info').textContent = iw > 0 && ih > 0 ? `内側(有効)の大きさ: ${Math.round(iw)} × ${Math.round(ih)} mm` : '';
    };
    dd.addEventListener('input', info); info();
    focusFirst(dlg.dlg);
  }

  function floorDialog(fl, rect, anchor) {
    const isNew = !fl;
    const e = fl || Object.assign({ id: NZ.uid(), type: st.last.floorType || 'flooring', size: 0, dir: 'h', showName: false }, rect);
    const dlg = openDialog({
      title: isNew ? '床仕上げ' : '床仕上げの編集', anchor,
      html: `<div class="row"><label class="f">仕上げ<select name="type">${Object.entries(NZ.FLOOR_TYPES).map(([k, v]) => `<option value="${k}" ${k === e.type ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label></div>
        <div class="row"><label class="f fl-size">サイズ<select name="size"></select></label><label class="f fl-dir">向き<select name="dir"><option value="h" ${e.dir !== 'v' ? 'selected' : ''}>横方向</option><option value="v" ${e.dir === 'v' ? 'selected' : ''}>縦方向</option></select></label></div>
        <div class="row"><label class="f">幅 (mm)<input name="w" inputmode="decimal" value="${Math.round(e.w)}"></label><label class="f">奥行 (mm)<input name="h" inputmode="decimal" value="${Math.round(e.h)}"></label></div>
        <label class="chk"><input type="checkbox" name="showName" ${e.showName ? 'checked' : ''}>仕上げ名を図面に表示</label>
        <div class="note">L字の部屋は範囲を2つに分けて作成してください。壁の下に隠れる部分は気にせず、壁芯まで囲んで大丈夫です。</div>`,
      buttons: [
        ...(isNew ? [] : [{ label: '消す', cls: 'danger', onClick: () => { removeEl(e.id); st.sel = null; commit(); } }]),
        { label: 'キャンセル', onClick: () => { st.temp = null; renderOverlay(); } },
        {
          label: 'OK', cls: 'primary', onClick: (d) => {
            const g = (n) => d.querySelector(`[name=${n}]`);
            Object.assign(e, { type: g('type').value, size: +g('size').value || 0, dir: g('dir').value, showName: g('showName').checked, w: num(g('w').value) || e.w, h: num(g('h').value) || e.h });
            st.last.floorType = e.type;
            if (isNew) P().floors.push(e);
            st.temp = null;
            commit();
          },
        },
      ],
    });
    const d = dlg.dlg;
    const sync = () => {
      const ft = NZ.FLOOR_TYPES[d.querySelector('[name=type]').value];
      const sel = d.querySelector('[name=size]');
      const cur = +e.size || (ft.sizes[1] || ft.sizes[0] || [0])[0];
      sel.innerHTML = ft.sizes.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`).join('');
      d.querySelector('.fl-size').style.display = ft.sizes.length ? '' : 'none';
      d.querySelector('.fl-size').firstChild.textContent = ft.sizeLabel || 'サイズ';
      d.querySelector('.fl-dir').style.display = ft.dir ? '' : 'none';
    };
    d.querySelector('[name=type]').addEventListener('change', () => { e.size = 0; sync(); });
    sync();
  }

  function editEl(id) {
    const f = findEl(id);
    if (!f) return;
    st.sel = id;
    renderOverlay();
    const e = f.el;
    if (f.coll === 'walls') wallDialog(e, {});
    else if (f.coll === 'columns') columnDialog(e);
    else if (f.coll === 'fixtures') fixtureDialog(e);
    else if (f.coll === 'labels') labelDialog(e);
    else if (f.coll === 'photos') photoDialog(e);
    else if (f.coll === 'dims') dimDialog(e);
    else if (f.coll === 'lines') lineDialog(e);
    else if (f.coll === 'shapes') shapeDialog(e);
    else if (f.coll === 'zones') zoneDialog(e);
    else if (f.coll === 'floors') (e.type === 'balcony' ? balconyDialog : floorDialog)(e);
  }

  // ---------- 選択バー ----------
  const COLL_LABEL = { walls: '壁', columns: '柱', fixtures: '設備・家具', labels: '文字', photos: '写真', dims: '寸法', lines: '線', shapes: '図形', zones: '範囲', floors: '床' };
  function renderSelbar() {
    const bar = $('#selbar');
    if (st.multi && st.mode === 'draw') {
      const n = st.multi.size;
      bar.innerHTML = `<span class="sel-title">壁 ${n}本を選択中</span>`
        + `<button data-sa="ortho-join" class="${n >= 2 ? '' : 'off'}" ${n >= 2 ? '' : 'disabled'}>直交でつなぐ</button>`
        + `<button data-sa="multi-end">選び終わる</button>`;
      bar.classList.remove('hidden');
      $('#hint').textContent = 'つなぐ壁を続けてタップ(もう一度タップで外す)';
      return;
    }
    const f = st.sel && st.mode === 'draw' ? findEl(st.sel) : null;
    if (!f) { bar.classList.add('hidden'); return; }
    const e = f.el;
    let title = COLL_LABEL[f.coll];
    if (f.coll === 'walls') title = `${(NZ.WALL_KINDS[e.kind] || {}).label || '壁'} ${Math.round(NZ.wallFrame(e).L)}mm`;
    if (f.coll === 'fixtures') title = `${(NZ.FIXTURE_TYPES[e.type] || {}).label} ${Math.round(e.w)}×${Math.round(e.d)}`;
    if (f.coll === 'shapes') title = `自由図形(点${e.pts.length})`;
    if (f.coll === 'lines') title = (NZ.LINE_STYLES[e.style] || '線') + (e.rect ? `の枠 ${Math.round(e.w)}×${Math.round(e.h)}` : ` ${Math.round(Math.hypot(e.x2 - e.x1, e.y2 - e.y1))}mm`);
    if (f.coll === 'floors') title = e.type === 'balcony' ? `バルコニー ${Math.round(e.w)}×${Math.round(e.h)}` : `床: ${(NZ.FLOOR_TYPES[e.type] || {}).label}`;
    const btns = [['edit', '編集']];
    if (e.detected) btns.unshift(['confirm', '確定']);
    if (f.coll === 'fixtures') btns.push(['rot', '回転90°']);
    if (f.coll === 'photos') { title = `写真 No.${e.no}${e.note ? ' ' + e.note : ''}`; btns.unshift(['view', '写真を見る']); btns.push(['rot', '向き45°']); }
    if (f.coll === 'walls' && e.innerMode) title = `${(NZ.WALL_KINDS[e.kind] || {}).label || '壁'} 内法${Math.round(e.inner)}mm`;
    if (f.coll === 'walls') {
      if (e.free1 || e.free2) btns.push(['join', 'つなぎ直す']);
      else if (wallTouches(e)) btns.push(['detach', '切り離す']);
      btns.push(['multi', '複数選ぶ'], ['insert', '窓・扉を入れる'], ['flip', '向き反転'], ['measure', '写真で測る']);
      // 壁いっぱいの建具は、壁ではなく建具の名前で表示する
      const op = fullOpening(e);
      if (op) title = `${op} ${Math.round(e.innerMode ? e.inner : NZ.wallFrame(e).L)}mm`;
    }
    if (['fixtures', 'columns', 'walls', 'labels', 'floors', 'lines', 'shapes'].includes(f.coll)) btns.push(['dup', '複製']);
    btns.push(['del', '消す']);
    bar.innerHTML = `<span class="sel-title">${esc(title)}${e.detected ? '(未確定)' : ''}</span>` + btns.map(([k, l]) => `<button data-sa="${k}" class="${k === 'del' ? 'danger' : ''}">${l}</button>`).join('');
    bar.classList.remove('hidden');
  }
  $('#selbar').addEventListener('click', (ev) => {
    const a = ev.target.dataset.sa;
    if (!a) return;
    if (a === 'multi-end') { st.multi = null; $('#hint').textContent = HINTS[st.tool] || ''; renderOverlay(); renderSelbar(); return; }
    if (a === 'ortho-join') {
      const ids = st.multi ? [...st.multi] : [];
      const msg = orthoJoin(ids);
      st.multi = null; $('#hint').textContent = HINTS[st.tool] || '';
      renderOverlay(); renderSelbar();
      toast(msg);
      return;
    }
    const f = findEl(st.sel);
    if (!f) return;
    const e = f.el;
    if (a === 'edit') editEl(e.id);
    if (a === 'confirm') { delete e.detected; commit(); }
    if (a === 'rot') { e.rot = ((e.rot || 0) + (f.coll === 'photos' ? 45 : 90)) % 360; commit(); }
    if (a === 'view') viewPhoto(e);
    if (a === 'measure') NZ.photoMeasure(e);
    if (a === 'detach') {
      e.free1 = true; e.free2 = true;
      if (e.innerMode) e.inner = NZ.wallFrame(e).L; // 形を変えずに切り離す(壁厚分の加算をやめる)
      commit(); toast('切り離しました(L字・T字とも)。この壁の端の丸を引くと、この壁だけが動きます');
    }
    if (a === 'join') { delete e.free1; delete e.free2; NZ.syncInner(P()); commit(); toast('つなぎ直しました。端を動かすと、つながっている壁も一緒に動きます'); }
    if (a === 'insert') { startInsert(e); }
    if (a === 'multi') { st.multi = new Set([e.id]); st.sel = null; renderOverlay(); renderSelbar(); }
    if (a === 'flip') {
      [e.x1, e.y1, e.x2, e.y2] = [e.x2, e.y2, e.x1, e.y1];
      e.segments = (e.segments || []).slice().reverse().map((g) => Object.assign({}, g, { hinge: g.hinge === 'end' ? 'start' : 'end', side: g.side === 'left' ? 'right' : 'left' }));
      const [i0, i1] = NZ.wallInset(e);
      const total = NZ.wallFrame(e).L - i0 - i1, sum = e.segments.reduce((s, g) => s + g.len, 0);
      if (total - sum > 0.5 && e.segments.length) e.segments.unshift({ type: 'wall', len: total - sum });
      [e.ext0, e.ext1] = [e.ext1, e.ext0];
      e.anchor = e.anchor === 'end' ? 'start' : 'end';
      e.dim = e.dim === 'left' ? 'right' : e.dim === 'right' ? 'left' : e.dim;
      e.just = e.just === 'left' ? 'right' : e.just === 'right' ? 'left' : e.just;
      commit();
    }
    if (a === 'dup') {
      const c = JSON.parse(JSON.stringify(e));
      c.id = NZ.uid();
      const dd = 300;
      if (c.pts) c.pts = c.pts.map((q) => Object.assign({}, q, { x: q.x + dd, y: q.y + dd })); else if ('x1' in c) { c.x1 += dd; c.y1 += dd; c.x2 += dd; c.y2 += dd; } else { c.x += dd; c.y += dd; }
      P()[f.coll].push(c);
      st.sel = c.id;
      commit();
    }
    if (a === 'del') { removeEl(e.id); st.sel = null; commit(); }
  });

  // ---------- 寸法チェック(コーション) ----------
  // 一覧を開いている間だけ調べて、図面に番号を出す
  const checking = () => !$('#issues').classList.contains('hidden');
  function runCheck() {
    st.issues = NZ.checkDrawing(P(), { tol: +st.settings.checkTol || 10 });
    if (!checking()) st.issues = [];
    const real = st.issues.filter((i) => i.level !== 'info');
    const b = $('#check-badge');
    b.textContent = !checking() ? '' : real.length ? String(real.length) : '✓';
    b.className = 'badge' + (real.some((i) => i.level === 'error') ? ' error' : real.length ? ' warn' : '');
    if (st.issueSel && !st.issues.some((i) => i.key === st.issueSel)) st.issueSel = null;
    if (!$('#issues').classList.contains('hidden')) renderIssues();
  }
  function issueMarkers(px) {
    if (st.mode !== 'draw') return '';
    let s = '';
    st.issues.forEach((it, i) => {
      if (it.level === 'info') return;
      const col = it.level === 'error' ? '#d23c3c' : '#e08a00';
      const on = it.key === st.issueSel;
      if (on) {
        if (it.area) s += `<polygon points="${it.area.map((p) => `${r2(p.x)},${r2(p.y)}`).join(' ')}" fill="${col}" fill-opacity=".18" stroke="${col}" stroke-width="${px(2)}"/>`;
        if (it.line) s += `<line x1="${it.line.a.x}" y1="${it.line.a.y}" x2="${it.line.b.x}" y2="${it.line.b.y}" stroke="${col}" stroke-width="${px(3)}" stroke-dasharray="${px(6)} ${px(4)}"/>`;
        s += `<circle cx="${it.x}" cy="${it.y}" r="${px(26)}" fill="none" stroke="${col}" stroke-width="${px(3)}"/>`;
      } else if (it.line) {
        s += `<line x1="${it.line.a.x}" y1="${it.line.a.y}" x2="${it.line.b.x}" y2="${it.line.b.y}" stroke="${col}" stroke-width="${px(2)}" stroke-dasharray="${px(4)} ${px(4)}" opacity=".7"/>`;
      }
      const h = 22, x = it.x, y = it.y;
      s += `<g data-issue="${i}"><path d="M${x},${y - px(h * 0.62)} L${x + px(h * 0.58)},${y + px(h * 0.42)} L${x - px(h * 0.58)},${y + px(h * 0.42)}Z" fill="${col}" stroke="#fff" stroke-width="${px(2)}"/>`;
      s += `<text x="${x}" y="${y + px(h * 0.3)}" font-size="${px(12)}" font-weight="800" text-anchor="middle" fill="#fff">${i + 1}</text></g>`;
    });
    return s;
  }
  const LV = { error: '要再測', warn: '要確認', info: 'お知らせ' };
  function renderIssues() {
    const list = $('#issues-list');
    const real = st.issues.filter((i) => i.level !== 'info');
    const ne = real.filter((i) => i.level === 'error').length;
    $('#issues-sum').textContent = real.length ? `要再測 ${ne}件 / 要確認 ${real.length - ne}件` : '';
    if (!st.issues.length) { list.innerHTML = '<div class="issues-ok">✓ 辻褄の合わない寸法は見つかりません</div>'; return; }
    list.innerHTML = st.issues.map((it, i) => {
      const targets = [...new Set(it.ids)].map((id) => findEl(id)).filter(Boolean).slice(0, 3);
      const btns = targets.map((f, k) => {
        let name = COLL_LABEL[f.coll];
        // 壁は、画面の寸法と同じ数字(内法で入れた壁は内法、それ以外は芯々)で示す
        if (f.coll === 'walls') name = f.el.innerMode && f.el.inner > 0 ? `壁 内法${Math.round(f.el.inner)}` : `壁 芯々${Math.round(NZ.wallFrame(f.el).L)}`;
        if (f.coll === 'fixtures') name = (NZ.FIXTURE_TYPES[f.el.type] || {}).label || name;
        return `<button data-fix="${f.el.id}" class="${k === 0 ? 'primary' : ''}">測り直す: ${esc(name)}</button>`;
      }).join('');
      return `<div class="issue ${it.level} ${it.key === st.issueSel ? 'on' : ''}" data-key="${esc(it.key)}"><div class="msg"><span class="lv">${it.level === 'info' ? '' : `${i + 1}. `}${LV[it.level]}</span>${esc(it.msg)}</div>
        <div class="acts">${btns}${it.level === 'info' ? '' : `<button data-ign="${esc(it.key)}">無視</button>`}</div></div>`;
    }).join('');
  }
  function focusIssue(key) {
    const it = st.issues.find((i) => i.key === key);
    if (!it) return;
    st.issueSel = key;
    const v = st.views.draw;
    v.cx = it.x; v.cy = it.y;
    v.zoom = Math.max(v.zoom, 0.12);
    updateView();
    renderOverlay();
    renderIssues();
  }
  function toggleIssues(open) {
    const el = $('#issues');
    const show = open ?? el.classList.contains('hidden');
    el.classList.toggle('hidden', !show);
    if (show) {
      setIssuesMini(false);
      if (st.mode !== 'draw') $('#mode-switch [data-mode=draw]').click();
      runCheck();
      renderIssues();
      renderOverlay();
    } else { st.issueSel = null; runCheck(); renderOverlay(); }
  }
  function setIssuesMini(mini) {
    $('#issues').classList.toggle('mini', mini);
    $('#issues-min').textContent = mini ? '開く' : 'たたむ';
    $('#issues-min').setAttribute('aria-expanded', String(!mini));
  }
  $('#issues-min').onclick = () => setIssuesMini(!$('#issues').classList.contains('mini'));
  $('#btn-check').onclick = () => toggleIssues();
  $('#issues-close').onclick = () => toggleIssues(false);
  $('#issues-list').addEventListener('click', (ev) => {
    const fix = ev.target.dataset.fix, ign = ev.target.dataset.ign;
    if (fix) { editEl(fix); return; }
    if (ign) { (P().ignoredIssues = P().ignoredIssues || []).push(ign); commit(); return; }
    const card = ev.target.closest('.issue');
    if (card) focusIssue(card.dataset.key);
  });
  $('#issues-unignore').onclick = () => { P().ignoredIssues = []; commit(); };
  $('#issues-print').onclick = printIssues;
  $('#lay-check').addEventListener('change', renderOverlay);

  // 要再測リスト(図面に番号を付けたもの+一覧)を印刷
  function printIssues() {
    const real = st.issues.filter((i) => i.level !== 'info');
    if (!real.length) { toast('要再測・要確認の項目はありません'); return; }
    const sh = NZ.renderSheet(P());
    let marks = '';
    st.issues.forEach((it, i) => {
      if (it.level === 'info') return;
      const x = sh.tx + it.x / sh.S, y = sh.ty + it.y / sh.S, col = it.level === 'error' ? '#d23c3c' : '#e08a00';
      marks += `<circle cx="${r2(x)}" cy="${r2(y)}" r="3.2" fill="${col}" stroke="#fff" stroke-width="0.4"/><text x="${r2(x)}" y="${r2(y + 1.2)}" font-size="3.2" font-weight="700" text-anchor="middle" fill="#fff" font-family="sans-serif">${i + 1}</text>`;
    });
    const svg = sh.svg.replace(/<\/svg>$/, marks + '</svg>');
    const rows = st.issues.map((it, i) => (it.level === 'info' ? '' : `<tr><td>${i + 1}</td><td>${LV[it.level]}</td><td>${esc(it.msg)}</td><td style="width:40mm"></td></tr>`)).join('');
    $('#print-area').innerHTML = `<style>@page{size:${sh.W}mm ${sh.H}mm;margin:0}.ip{page-break-before:always;padding:12mm;font-family:${NZ.FONT};font-size:10pt}.ip table{border-collapse:collapse;width:100%}.ip td,.ip th{border:0.3mm solid #333;padding:2mm;vertical-align:top}.ip th{background:#eee}</style>${svg}
      <div class="ip"><h2 style="margin:0 0 4mm">要再測リスト ${esc(P().meta.name || '')}</h2><p>作成 ${new Date().toLocaleString('ja-JP')} / 許容差 ${+st.settings.checkTol || 10}mm</p>
      <table><tr><th style="width:10mm">No</th><th style="width:18mm">区分</th><th>内容</th><th>再測結果メモ</th></tr>${rows}</table></div>`;
    setTimeout(() => window.print(), 100);
  }

  // ---------- ダイアログ基盤 ----------
  function openDialog({ title, html, buttons = [], wide, anchor }) {
    const back = document.createElement('div');
    back.className = 'modal-back';
    const dlg = document.createElement('div');
    dlg.className = 'dialog' + (wide ? ' wide' : '');
    dlg.innerHTML = `<h3>${esc(title)}</h3><div class="dlg-body">${html}</div><div class="dlg-btns"></div>`;
    back.appendChild(dlg);
    $('#modal-root').appendChild(back);
    const close = () => back.remove();
    buttons.forEach((b) => {
      const btn = document.createElement('button');
      btn.textContent = b.label;
      if (b.cls) btn.className = b.cls;
      btn.onclick = async () => {
        if (b.onClick) { const r = await b.onClick(dlg); if (r === false) return; }
        close();
      };
      dlg.querySelector('.dlg-btns').appendChild(btn);
    });
    // なぞった位置の近くに表示(画面に収まるよう調整)
    if (anchor && anchor.clientX !== undefined && window.innerWidth > 700) {
      back.classList.add('anchored');
      const r = dlg.getBoundingClientRect();
      let x = anchor.clientX + 24, y = anchor.clientY - 40;
      if (x + r.width > window.innerWidth - 8) x = anchor.clientX - r.width - 24;
      x = Math.max(8, Math.min(x, window.innerWidth - r.width - 8));
      y = Math.max(8, Math.min(y, window.innerHeight - r.height - 8));
      dlg.style.position = 'absolute'; dlg.style.left = x + 'px'; dlg.style.top = y + 'px';
    }
    dlg.addEventListener('keydown', (ev) => {
      // 日本語変換中(未確定)の Enter/スペースは無視し、変換確定後の Enter でだけ OK にする
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Enter' && ev.target.tagName === 'INPUT') { ev.preventDefault(); const p = dlg.querySelector('.dlg-btns .primary'); if (p) p.click(); }
      if (ev.key === 'Escape') { const btns = dlg.querySelectorAll('.dlg-btns button'); [...btns].find((b) => b.textContent === 'キャンセル' || b.textContent === '閉じる')?.click(); }
    });
    return { dlg, close };
  }
  function focusFirst(d) {
    const i = d.querySelector('input.big, input');
    if (i) setTimeout(() => { i.focus(); i.select && i.select(); }, 50);
  }
  let toastTimer = null;
  function toast(msg, ms = 2600) {
    let t = $('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
    t.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.remove(), ms);
  }
  function busy(msg) {
    return openDialog({ title: '処理中', html: `<p><span class="spinner"></span>${esc(msg)}</p>` });
  }

  // ---------- 下図 ----------
  function loadImageFile(file) {
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        // 大きすぎる画像は縮小して保存
        const k = Math.min(1, 3000 / Math.max(img.naturalWidth, img.naturalHeight));
        let src = fr.result, w = img.naturalWidth, h = img.naturalHeight;
        if (k < 1) {
          const c = document.createElement('canvas');
          c.width = Math.round(w * k); c.height = Math.round(h * k);
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(img, 0, 0, c.width, c.height);
          src = c.toDataURL('image/jpeg', 0.88);
          w = c.width; h = c.height;
        }
        // 未校正時の仮縮尺: 画像幅 = 12m
        P().underlay = { src, w, h, x: 0, y: 0, mmPerPx: 12000 / w, opacity: 0.5, visible: true, calibrated: false };
        st.underSrc = src;
        renderUnderlay();
        commit();
        st.mode = 'draw';
        fitView();
        const guide = () => openDialog({
          title: '下図を読み込みました',
          html: `<p class="note">図面に横・縦の寸法が印字してあるときは、<b>「図面の寸法で合わせる」</b>で4つの角を指定すると、下図がその寸法にぴったり合います。<br>寸法が一部しか分からないときは「縮尺合せ」で長さの分かる所をなぞってください。<br>その後、メニューの「構造壁・柱を自動検出」${AI_ON ? 'または「AIで図面を解析」' : ''}を実行すると、構造壁・柱・水回りの位置を取り込めます。</p>`,
          buttons: [{ label: '閉じる' }, { label: '縮尺合せへ', onClick: () => setTool('calib') }, { label: '図面の寸法で合わせる', cls: 'primary', onClick: () => { setTimeout(cornerFitUnderlay, 0); } }],
        });
        deskewUnderlay(guide, true);
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  }
  const underImg = () => new Promise((res, rej) => {
    const u = P().underlay;
    if (!u || !u.src) return rej(new Error('下図がありません'));
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error('下図画像を読み込めません'));
    img.src = u.src;
  });

  // 下図の歪み(傾き・ななめ・台形)を直して、壁が直角になるようにする。
  // auto=読み込んだ直後: 歪みがはっきりあるときだけ確認の画面を出す。done は、そのあとに続ける処理
  async function deskewUnderlay(done = () => {}, auto = false) {
    const u = P().underlay;
    if (!u || !u.src) { toast('下図がありません。メニューから読み込んでください'); return; }
    const wait = busy('下図の歪みを調べています…');
    await new Promise((r) => setTimeout(r, 30)); // 表示を先に出す
    let img, est, fixed;
    try {
      img = await underImg();
      est = NZ.estimateDeskew(img);
      if (est && (est.strong || !auto)) fixed = NZ.applyDeskew(img, est.m);
    } catch (e) { fixed = null; }
    wait.close();
    if (!fixed) {
      if (!auto) toast(est ? '直すほどの歪みは見つかりませんでした' : '下図に、基準にできる縦・横の線が足りません', 4000);
      done();
      return;
    }
    const hasWalls = P().walls.some((w) => !w.detected);
    openDialog({
      title: '下図の歪みを直しますか', wide: true,
      html: `<div class="row deskew-cmp"><figure><img src="${u.src}" alt="元の下図"><figcaption>元のまま</figcaption></figure><figure><img src="${fixed.src}" alt="直した下図"><figcaption>直したあと</figcaption></figure></div>
        <div class="note">縦の線がまっすぐ縦に、横の線がまっすぐ横になるように直します。右の図で壁がまっすぐになっていないときは「元のまま」を選んでください。${hasWalls ? '<br>すでに描いた壁は動かないので、直したあとで位置がずれることがあります。' : ''}</div>`,
      buttons: [
        { label: '元のまま', onClick: () => { done(); } },
        {
          label: '直した下図を使う', cls: 'primary', onClick: () => {
            const my = u.mmPerPxY || u.mmPerPx;
            const cx = u.x + (u.w * u.mmPerPx) / 2, cy = u.y + (u.h * my) / 2;
            const mmX = u.mmPerPx / fixed.scale, mmY = my / fixed.scale;
            Object.assign(u, { src: fixed.src, w: fixed.w, h: fixed.h, mmPerPx: mmX, x: cx - (fixed.w * mmX) / 2, y: cy - (fixed.h * mmY) / 2 });
            if (u.mmPerPxY) u.mmPerPxY = mmY;
            delete u.fitAxes; delete u.manual; // 直したあとの図で、縦・横の縮尺を合わせ直す
            st.underSrc = u.src;
            renderUnderlay();
            commit();
            fitView();
            done();
          },
        },
      ],
    });
  }

  // 下図を、図面に印字してある横・縦の寸法にぴったり合わせる(4つの角を指定する)
  async function cornerFitUnderlay() {
    const u = P().underlay;
    if (!u || !u.src) { toast('下図がありません。メニューから読み込んでください'); return; }
    const img = await underImg();
    const my = u.mmPerPxY || u.mmPerPx;
    const walls = P().walls.filter((w) => !w.detected);
    let quad = null, anchor = null;
    if (walls.length > 1) { // 描いた壁の外まわりを、丸の最初の位置にする
      const xs = walls.flatMap((w) => [w.x1, w.x2]), ys = walls.flatMap((w) => [w.y1, w.y2]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      anchor = { x: x0, y: y0 };
      const q = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [(x - u.x) / u.mmPerPx, (y - u.y) / my]);
      if (q.every(([x, y]) => x > 0 && y > 0 && x < u.w && y < u.h)) quad = q;
    }
    NZ.openCornerFit({
      img, quad, root: $('#modal-root'), toast, num,
      onDone: (q, wmm, hmm) => {
        const r = NZ.warpToRect(img, q, wmm, hmm);
        if (!r) { toast('合わせられませんでした。4つの丸の位置を確かめてください'); return false; }
        // 壁を描いてあれば、左上の角を壁の左上に重ねる。まだなら、左上の丸があった場所のまま
        const at = anchor || { x: u.x + q[0][0] * u.mmPerPx, y: u.y + q[0][1] * my };
        Object.assign(u, { src: r.src, w: r.w, h: r.h, mmPerPx: r.mmPerPx, mmPerPxY: r.mmPerPx, x: at.x - r.left * r.mmPerPx, y: at.y - r.top * r.mmPerPx, visible: true, calibrated: true, manual: { x: true, y: true } });
        delete u.fitAxes;
        for (const w of P().walls) delete w.traced;
        st.underSrc = u.src;
        renderUnderlay();
        commit();
        fitView();
        toast(`下図を 横${Math.round(wmm)}×縦${Math.round(hmm)}mm に合わせました`, 4000);
        return true;
      },
    });
  }

  function underlayDialog() {
    const u = P().underlay;
    if (!u) { toast('下図がありません。メニューから読み込んでください'); return; }
    openDialog({
      title: '下図の表示設定',
      html: `<label class="chk"><input type="checkbox" name="vis" ${u.visible ? 'checked' : ''}>下図を表示する</label>
        <div class="row"><label class="f">濃さ<input type="range" name="op" min="0.1" max="1" step="0.05" value="${u.opacity}"></label></div>
        <div class="row"><label class="f">縮尺(1px あたり mm)<input name="mpp" inputmode="decimal" value="${r2(u.mmPerPx)}"></label></div>
        <div class="note">${u.calibrated ? '縮尺合せ済み' : '縮尺未設定(仮に画像幅=12m)。「縮尺合せ」ツールで合わせてください。'}</div>`,
      buttons: [
        { label: '図面の寸法で合わせる', cls: 'primary', onClick: () => { setTimeout(cornerFitUnderlay, 0); } },
        { label: '歪みを直す', onClick: () => { setTimeout(() => deskewUnderlay(), 0); } },
        { label: '下図を削除', cls: 'danger', onClick: () => { P().underlay = null; st.underSrc = null; renderUnderlay(); commit(); } },
        { label: 'キャンセル' },
        {
          label: 'OK', cls: 'primary', onClick: (d) => {
            u.visible = d.querySelector('[name=vis]').checked;
            u.opacity = +d.querySelector('[name=op]').value;
            const m = num(d.querySelector('[name=mpp]').value);
            if (m > 0 && Math.abs(m - u.mmPerPx) > 1e-6) { u.mmPerPx = m; u.calibrated = true; }
            renderUnderlay();
            commit();
          },
        },
      ],
    });
  }

  $('#fit4-btn').addEventListener('click', cornerFitUnderlay);

  // ---------- 検出結果の取り込み ----------
  const pxToMm = (u, x, y) => ({ x: u.x + x * u.mmPerPx, y: u.y + y * (u.mmPerPxY || u.mmPerPx) });
  const r5 = (v) => Math.max(50, Math.round(v / 5) * 5);

  // 検出した壁の端点を、交差する壁の中心線に合わせて角をつなぐ
  function joinWalls(walls) {
    for (const w of walls) {
      for (const which of [1, 2]) {
        const e = which === 1 ? { x: w.x1, y: w.y1 } : { x: w.x2, y: w.y2 };
        for (const o of walls) {
          if (o === w) continue;
          const fo = NZ.wallFrame(o), fw = NZ.wallFrame(w);
          if (Math.abs(fo.u.x * fw.u.x + fo.u.y * fw.u.y) > 0.2) continue;
          const t = (e.x - o.x1) * fo.u.x + (e.y - o.y1) * fo.u.y;
          const q = { x: o.x1 + fo.u.x * t, y: o.y1 + fo.u.y * t };
          const dist = Math.hypot(q.x - e.x, q.y - e.y);
          if (dist > o.thick * 0.75 + w.thick) continue;
          if (t < -w.thick * 1.5 || t > fo.L + w.thick * 1.5) continue;
          if (which === 1) { w.x1 = q.x; w.y1 = q.y; } else { w.x2 = q.x; w.y2 = q.y; }
          // 相手の端が足りなければ延ばす
          if (t < 0) { o.x1 = q.x; o.y1 = q.y; } else if (t > fo.L) { o.x2 = q.x; o.y2 = q.y; }
          break;
        }
      }
    }
    // 端点の微小なずれを統合
    const ends = [];
    for (const w of walls) for (const k of [1, 2]) ends.push({ w, k });
    for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) {
      const a = ends[i], b = ends[j];
      const ax = a.k === 1 ? a.w.x1 : a.w.x2, ay = a.k === 1 ? a.w.y1 : a.w.y2;
      const bx = b.k === 1 ? b.w.x1 : b.w.x2, by = b.k === 1 ? b.w.y1 : b.w.y2;
      if (a.w !== b.w && Math.hypot(ax - bx, ay - by) < Math.max(a.w.thick, b.w.thick) * 0.6) {
        if (b.k === 1) { b.w.x1 = ax; b.w.y1 = ay; } else { b.w.x2 = ax; b.w.y2 = ay; }
      }
    }
    return walls.filter((w) => NZ.wallFrame(w).L > w.thick);
  }
  function straighten(w) {
    const dx = Math.abs(w.x2 - w.x1), dy = Math.abs(w.y2 - w.y1);
    if (dy < dx * 0.08) { const y = (w.y1 + w.y2) / 2; w.y1 = w.y2 = y; }
    else if (dx < dy * 0.08) { const x = (w.x1 + w.x2) / 2; w.x1 = w.x2 = x; }
    return w;
  }
  function addDetected({ walls = [], columns = [], zones = [] }, replace) {
    const p = P();
    if (replace) for (const c of COLLS) p[c] = p[c].filter((e) => !e.detected);
    const ws = joinWalls(walls.map(straighten));
    p.walls.push(...ws);
    p.columns.push(...columns);
    p.zones.push(...zones);
    commit();
    fitView();
  }

  function detectDialog() {
    const u = P().underlay;
    if (!u) { toast('先に下図画像を読み込んでください'); return; }
    openDialog({
      title: '構造壁・柱の自動検出(オフライン)',
      html: `<p class="note">下図の中で、黒く太く塗られた(またはハッチングされた)壁・柱を検出します。検出結果はオレンジの破線で表示され、「確定」するまで未確定扱いです。${u.calibrated ? '' : '<br><b class="note warn">下図の縮尺が未設定です。先に縮尺合せをすると精度が上がります。</b>'}</p>
        <div class="row"><label class="f">構造壁の最小厚 (mm)<input name="tmin" inputmode="decimal" value="120"></label><label class="f">構造壁の最大厚 (mm)<input name="tmax" inputmode="decimal" value="450"></label></div>
        <div class="row"><label class="f">黒さのしきい値 (0-255)<input name="thr" inputmode="decimal" value="120"></label><label class="f">ハッチ埋め (px)<input name="close" inputmode="decimal" value="2"></label></div>
        <label class="chk"><input type="checkbox" name="replace" checked>前回の未確定の検出結果を置き換える</label>`,
      buttons: [
        { label: 'キャンセル' },
        {
          label: '検出する', cls: 'primary', onClick: async (d) => {
            const g = (n) => num(d.querySelector(`[name=${n}]`).value);
            const replace = d.querySelector('[name=replace]').checked;
            try {
              const img = await underImg();
              const res = NZ.detectStructure(img, { minThickPx: g('tmin') / u.mmPerPx, maxThickPx: g('tmax') / u.mmPerPx, threshold: g('thr') || 120, close: g('close') || 0 });
              const walls = res.walls.map((w) => {
                const a = pxToMm(u, w.x1, w.y1), b = pxToMm(u, w.x2, w.y2);
                return { id: NZ.uid(), x1: a.x, y1: a.y, x2: b.x, y2: b.y, thick: r5(w.thick * u.mmPerPx), kind: 'structure', just: 'center', dim: 'none', segments: [], detected: true };
              });
              const columns = res.columns.map((c) => { const a = pxToMm(u, c.x, c.y); return { id: NZ.uid(), x: a.x, y: a.y, w: r5(c.w * u.mmPerPx), d: r5(c.d * u.mmPerPx), kind: 'structure', detected: true }; });
              addDetected({ walls, columns }, replace);
              toast(`構造壁 ${walls.length} 本、柱 ${columns.length} 本を検出しました。確認して「確定」してください。`, 4000);
            } catch (err) { toast('検出に失敗しました: ' + err.message); }
          },
        },
      ],
    });
  }

  async function aiAnalyze() {
    const u = P().underlay;
    if (!AI_ON) { toast('この版ではAI機能は使えません'); return; }
    if (!u) { toast('先に下図画像を読み込んでください'); return; }
    if (!st.settings.apiKey) { toast('設定で Anthropic APIキーを入力してください'); settingsDialog(); return; }
    openDialog({
      title: 'AIで図面を解析',
      html: `<p class="note">下図画像を Claude(Anthropic)に送信し、構造壁・間仕切壁・柱・キッチン/トイレ/浴室などのおおよその位置を読み取ります。結果は未確定(オレンジ破線)として取り込みます。<br>画像は Anthropic のサーバーに送信されます。1回あたり数十円程度のAPI利用料がかかります。</p>
        <label class="chk"><input type="checkbox" name="replace" checked>前回の未確定の検出結果を置き換える</label>
        <label class="chk"><input type="checkbox" name="partition" checked>間仕切壁(撤去可能な壁)も取り込む</label>`,
      buttons: [
        { label: 'キャンセル' },
        {
          label: '解析する', cls: 'primary', onClick: async (d) => {
            const replace = d.querySelector('[name=replace]').checked, part = d.querySelector('[name=partition]').checked;
            const b = busy('AIが図面を解析しています(1〜2分かかることがあります)…');
            try {
              const img = await underImg();
              const j = await NZ.aiAnalyzePlan(img);
              b.close();
              if (j.scale_hint && j.scale_hint.mm > 0 && !u.calibrated) {
                const h = j.scale_hint, pxLen = Math.hypot(h.x2 - h.x1, h.y2 - h.y1);
                if (pxLen > 10) { u.mmPerPx = h.mm / pxLen; u.calibrated = true; renderUnderlay(); toast(`図中の寸法(${h.mm}mm)から下図の縮尺を設定しました`); }
              }
              const mkWall = (w, kind) => {
                const a = pxToMm(u, w.x1, w.y1), bb = pxToMm(u, w.x2, w.y2);
                return { id: NZ.uid(), x1: a.x, y1: a.y, x2: bb.x, y2: bb.y, thick: r5((w.thickness || 10) * u.mmPerPx), kind, just: 'center', dim: 'none', segments: [], detected: true };
              };
              const walls = (j.structural_walls || []).map((w) => mkWall(w, 'structure'));
              if (part) walls.push(...(j.partition_walls || []).map((w) => mkWall(w, 'existing')));
              const columns = (j.columns || []).map((c) => { const a = pxToMm(u, c.x, c.y); return { id: NZ.uid(), x: a.x, y: a.y, w: r5(c.w * u.mmPerPx), d: r5(c.d * u.mmPerPx), kind: 'structure', detected: true }; });
              const zones = (j.rooms || []).filter((r) => r.w > 0 && r.h > 0).map((r) => {
                const a = pxToMm(u, r.x, r.y);
                return { id: NZ.uid(), type: NZ.ZONE_TYPES[r.type] ? r.type : 'other', label: r.name || '', x: a.x, y: a.y, w: r.w * u.mmPerPx, h: r.h * u.mmPerPx, detected: true };
              });
              addDetected({ walls, columns, zones }, replace);
              toast(`壁 ${walls.length}、柱 ${columns.length}、範囲 ${zones.length} を取り込みました。実測しながら確定してください。`, 5000);
            } catch (err) {
              b.close();
              toast('解析に失敗しました: ' + (err.message || err), 5000);
            }
          },
        },
      ],
    });
  }

  // ---------- 通り芯 ----------
  function gridDialog() {
    const g = P().grid;
    const toSpec = (arr) => { const a = [...arr].sort((x, y) => x - y); return { o: a.length ? Math.round(a[0]) : '', s: a.slice(1).map((v, i) => Math.round(v - a[i])).join(', ') }; };
    const sx = toSpec(g.xs), sy = toSpec(g.ys);
    openDialog({
      title: '通り芯の設定', wide: true,
      html: `<p class="note">縦の通り芯に 1, 2, 3…、横の通り芯に A, B, C… の符号が付きます。間隔はカンマ区切りで入力(例: 3640, 2730, 3640)。</p>
        <label class="chk"><input type="checkbox" name="vis" ${g.visible ? 'checked' : ''}>通り芯を表示する</label>
        <div class="row"><label class="f">縦の通り芯(1,2,3…) 起点X (mm)<input name="ox" inputmode="decimal" value="${sx.o}"></label><label class="f">間隔 (mm)<input name="sx" value="${sx.s}"></label></div>
        <div class="row"><label class="f">横の通り芯(A,B,C…) 起点Y (mm)<input name="oy" inputmode="decimal" value="${sy.o}"></label><label class="f">間隔 (mm)<input name="sy" value="${sy.s}"></label></div>`,
      buttons: [
        { label: '構造体から自動生成', onClick: (d) => { autoGrid(); const n = toSpec(P().grid.xs), m = toSpec(P().grid.ys); d.querySelector('[name=ox]').value = n.o; d.querySelector('[name=sx]').value = n.s; d.querySelector('[name=oy]').value = m.o; d.querySelector('[name=sy]').value = m.s; return false; } },
        { label: 'キャンセル' },
        {
          label: 'OK', cls: 'primary', onClick: (d) => {
            const build = (o, s) => {
              const ov = num(o);
              if (!isFinite(ov)) return [];
              const out = [ov];
              for (const t of String(s).split(/[,、\s]+/).filter(Boolean)) { const v = num(t); if (v > 0) out.push(out[out.length - 1] + v); }
              return out;
            };
            g.xs = build(d.querySelector('[name=ox]').value, d.querySelector('[name=sx]').value);
            g.ys = build(d.querySelector('[name=oy]').value, d.querySelector('[name=sy]').value);
            g.visible = d.querySelector('[name=vis]').checked;
            commit();
          },
        },
      ],
    });
  }
  function autoGrid() {
    const xs = [], ys = [];
    for (const w of P().walls) {
      if (w.kind !== 'structure') continue;
      const fr = NZ.wallFrame(w), off = NZ.wallOffset(w);
      if (Math.abs(fr.u.y) > 0.99) xs.push(w.x1 + fr.n.x * off);
      if (Math.abs(fr.u.x) > 0.99) ys.push(w.y1 + fr.n.y * off);
    }
    for (const c of P().columns) { xs.push(c.x); ys.push(c.y); }
    const cluster = (arr) => {
      arr.sort((a, b) => a - b);
      const out = [];
      for (const v of arr) { if (out.length && v - out[out.length - 1].v < 300) { const o = out[out.length - 1]; o.v = (o.v * o.n + v) / (o.n + 1); o.n++; } else out.push({ v, n: 1 }); }
      return out.map((o) => Math.round(o.v / 5) * 5);
    };
    P().grid.xs = cluster(xs);
    P().grid.ys = cluster(ys);
    P().grid.visible = true;
    commit();
    if (!xs.length && !ys.length) toast('構造壁・柱がないため自動生成できませんでした');
  }

  // ---------- 図面情報・設定 ----------
  // 用紙・向き・縮尺だけを選ぶ小さな画面(下の「縮尺 1/100」をタップ)
  function paperDialog(anchor) {
    const m = P().meta;
    openDialog({
      title: '用紙・向き・縮尺', anchor,
      html: `<div class="row"><label class="f">用紙<select name="paper">${Object.keys(NZ.PAPERS).map((k) => `<option ${m.paper === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
        <label class="f">向き<select name="orient"><option value="landscape" ${m.orient !== 'portrait' ? 'selected' : ''}>横</option><option value="portrait" ${m.orient === 'portrait' ? 'selected' : ''}>縦</option></select></label></div>
        <div class="row"><label class="f">縮尺<select name="scale"><option value="auto" ${m.scale === 'auto' ? 'selected' : ''}>自動(用紙に収まる縮尺)</option>${NZ.SCALES.map((s) => `<option value="${s}" ${+m.scale === s ? 'selected' : ''}>1/${s}</option>`).join('')}</select></label></div>
        <div class="note">いまの自動の縮尺は 1/${NZ.sheetScale(P())} です。固定すると、図が用紙に収まらないことがあります。</div>`,
      buttons: [
        { label: 'キャンセル' },
        { label: 'OK', cls: 'primary', onClick: (d) => { for (const k of ['paper', 'orient', 'scale']) m[k] = d.querySelector(`[name=${k}]`).value; commit(); fitView(); } },
      ],
    });
  }
  $('#info').style.cursor = 'pointer';
  $('#info').addEventListener('click', (e) => paperDialog(e));
  function titleDialog() {
    const m = P().meta;
    const f = (name, label, val, attrs = '') => `<label class="f">${label}<input name="${name}" value="${esc(val ?? '')}" ${attrs}></label>`;
    openDialog({
      title: '図面情報(表題欄)', wide: true,
      html: `<div class="row">${f('name', '物件名', m.name)}</div>
        <div class="row">${f('title', '図面名', m.title)}${f('drawingNo', '図面番号', m.drawingNo)}</div>
        <div class="row"><label class="f">縮尺<select name="scale"><option value="auto" ${m.scale === 'auto' ? 'selected' : ''}>自動(用紙に収まる縮尺)</option>${NZ.SCALES.map((s) => `<option value="${s}" ${+m.scale === s ? 'selected' : ''}>1/${s}</option>`).join('')}</select></label>
          <label class="f">用紙<select name="paper">${Object.keys(NZ.PAPERS).map((k) => `<option ${m.paper === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
          <label class="f">用紙の向き<select name="orient"><option value="landscape" ${m.orient !== 'portrait' ? 'selected' : ''}>横</option><option value="portrait" ${m.orient === 'portrait' ? 'selected' : ''}>縦</option></select></label>
          ${f('date', '作成日', m.date, 'type="date"')}</div>
        <div class="row">${f('author', '図面作成者', m.author)}${f('license', '許認可番号(建築士登録・建設業許可など)', m.license)}</div>
        <div class="row">${f('company', '会社名', m.company)}${f('companySub', '会社住所・TEL など', m.companySub)}</div>
        <div class="row"><label class="f">備考(図面下部に記載)<textarea name="note" rows="3">${esc(m.note || '')}</textarea></label></div>
        <div class="row">${f('north', '方位(北の向き:上から時計回りの角度)', m.north, 'inputmode="decimal"')}<label class="chk"><input type="checkbox" name="printZones" ${m.printZones ? 'checked' : ''}>水回り範囲も印刷する</label></div>
        <label class="chk"><input type="checkbox" name="saveDefault">会社名・作成者・許認可番号を今後の既定値として保存</label>`,
      buttons: [
        { label: 'キャンセル' },
        {
          label: 'OK', cls: 'primary', onClick: (d) => {
            const g = (n) => d.querySelector(`[name=${n}]`);
            for (const k of ['name', 'title', 'drawingNo', 'scale', 'paper', 'orient', 'date', 'author', 'license', 'company', 'companySub', 'note']) m[k] = g(k).value;
            m.north = num(g('north').value) || 0;
            m.printZones = g('printZones').checked;
            if (g('saveDefault').checked) {
              Object.assign(st.settings, { company: m.company, companySub: m.companySub, author: m.author, license: m.license });
              NZ.saveSettings(st.settings);
            }
            commit();
            if (st.mode === 'sheet') fitView();
          },
        },
      ],
    });
  }
  function settingsDialog() {
    const s = st.settings;
    openDialog({
      title: '設定', wide: true,
      html: `<div class="seg-head">新規図面の既定値</div>
        <div class="row"><label class="f">会社名<input name="company" value="${esc(s.company)}"></label><label class="f">会社住所・TEL など<input name="companySub" value="${esc(s.companySub)}"></label></div>
        <div class="row"><label class="f">図面作成者<input name="author" value="${esc(s.author)}"></label><label class="f">許認可番号<input name="license" value="${esc(s.license)}" placeholder="例: 一級建築士 第000000号"></label></div>
        <div class="row"><label class="f">寸法の丸め (mm)<select name="round">${[1, 5, 10].map((v) => `<option ${+s.round === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
          <label class="f">寸法チェックの許容差 (mm)<select name="checkTol">${[3, 5, 10, 20, 30].map((v) => `<option ${+(s.checkTol || 10) === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>
        <div class="row"><label class="f">壁の寸法の入力方法(新しく描く壁)<select name="innerMode"><option value="1" ${s.innerMode !== false ? 'selected' : ''}>内法(実測値)… 接続する壁の厚み分を自動で加算</option><option value="0" ${s.innerMode === false ? 'selected' : ''}>壁芯(芯々)</option></select></label></div>
        <label class="chk"><input type="checkbox" name="applyCur">今開いている図面の表題欄にも反映する</label>
        ${AI_ON ? `<div class="seg-head">AI機能(図面解析・品番検索)</div>
        <div class="row"><label class="f">Anthropic APIキー<input name="apiKey" type="password" value="${esc(s.apiKey)}" placeholder="sk-ant-..." autocomplete="off"></label></div>
        <div class="row"><label class="f">モデル<select name="model">${['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5'].map((m) => `<option ${s.model === m ? 'selected' : ''}>${m}</option>`).join('')}</select></label></div>
        <p class="note">APIキーはこの端末のブラウザ内にのみ保存されます。共用端末では入力しないでください。キーは console.anthropic.com で発行できます。</p>` : ''}`,
      buttons: [
        { label: 'キャンセル' },
        {
          label: '保存', cls: 'primary', onClick: (d) => {
            const g = (n) => d.querySelector(`[name=${n}]`).value;
            Object.assign(s, { company: g('company'), companySub: g('companySub'), author: g('author'), license: g('license'), round: +g('round'), checkTol: +g('checkTol'), innerMode: g('innerMode') === '1' });
            if (AI_ON) Object.assign(s, { apiKey: g('apiKey').trim(), model: g('model') });
            NZ.saveSettings(s);
            if (d.querySelector('[name=applyCur]').checked) { Object.assign(P().meta, { company: s.company, companySub: s.companySub, author: s.author, license: s.license }); commit(); }
            renderAll();
            toast('設定を保存しました');
          },
        },
      ],
    });
  }

  // ---------- 図面一覧 ----------
  // ---------- 現場写真 ----------
  const PHOTO_DIRS = [[0, '上'], [45, '右上'], [90, '右'], [135, '右下'], [180, '下'], [225, '左下'], [270, '左'], [315, '左上']];
  const dirLabel = (rot) => { const r = (((+rot || 0) % 360) + 360) % 360; const d = PHOTO_DIRS.find(([v]) => v === r); return d ? d[1] : `${r}°`; };
  // 撮った写真を長辺 1600px の JPEG に縮小(端末の容量を節約)
  function shrinkPhoto(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
        const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        resolve({ data: c.toDataURL('image/jpeg', 0.8), w, h });
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('画像を読み込めませんでした')); };
      img.src = url;
    });
  }
  function photoDialog(ph, p) {
    const isNew = !ph;
    const nextNo = Math.max(0, ...(P().photos || []).map((x) => +x.no || 0)) + 1;
    const e = ph || { id: NZ.uid(), no: nextNo, x: p.x, y: p.y, rot: 0, note: '', img: null };
    let picked = null; // 新しく選んだ写真
    const dlg = openDialog({
      title: isNew ? '写真を追加' : `写真 No.${e.no}`, wide: true,
      html: `<label class="photo-pick"><input type="file" name="file" accept="image/*" hidden>📷 ${isNew ? '撮影する / 写真を選ぶ' : '写真を撮り直す / 選び直す'}</label>
        <img class="photo-prev ${isNew ? 'hidden' : ''}" alt="写真">
        <div class="row"><label class="f">番号<input name="no" inputmode="numeric" value="${esc(e.no)}"></label>
          <label class="f">撮影した向き(図面上)<select name="rot">${PHOTO_DIRS.map(([v, l]) => `<option value="${v}" ${+e.rot === v ? 'selected' : ''}>${l}</option>`).join('')}${PHOTO_DIRS.some(([v]) => v === +e.rot) ? '' : `<option value="${e.rot}" selected>${e.rot}°</option>`}</select></label></div>
        <div class="row"><label class="f">メモ(場所・内容)<input name="note" value="${esc(e.note || '')}" placeholder="例: 洋室1 北側の窓まわり"></label></div>
        <p class="note">写真はこの端末の中にだけ保存されます(縮小して保存)。別の端末へは「データ書き出し(.json)」で写真ごと移せます。</p>`,
      buttons: [
        ...(isNew ? [] : [{ label: '消す', cls: 'danger', onClick: () => { removeEl(e.id); st.sel = null; commit(); } }]),
        { label: 'キャンセル' },
        {
          label: 'OK', cls: 'primary', onClick: async (d) => {
            if (isNew && !picked) { toast('写真を撮影するか選んでください'); return false; }
            const no = d.querySelector('[name=no]').value.trim();
            if (!no) { toast('番号を入力してください'); return false; }
            if (picked) {
              const img = NZ.uid();
              try { await NZ.db.putPhoto({ id: img, projectId: P().id, data: picked.data, w: picked.w, h: picked.h, createdAt: Date.now() }); }
              catch (err) { toast('写真を保存できませんでした(端末の空き容量を確認してください)'); return false; }
              e.img = img;
            }
            Object.assign(e, { no, rot: +d.querySelector('[name=rot]').value || 0, note: d.querySelector('[name=note]').value.trim() });
            if (isNew) P().photos.push(e);
            st.sel = e.id;
            commit();
          },
        },
      ],
    });
    const d = dlg.dlg, prev = d.querySelector('.photo-prev');
    if (!isNew && e.img) NZ.db.getPhoto(e.img).then((r) => { if (r) prev.src = r.data; else prev.alt = '写真が見つかりません(この端末にありません)'; });
    prev.addEventListener('click', () => { if (prev.src) viewPhoto(e, prev.src); });
    d.querySelector('[name=file]').addEventListener('change', async (ev) => {
      const f = ev.target.files[0];
      if (!f) return;
      const b = busy('写真を読み込んでいます…');
      try { picked = await shrinkPhoto(f); prev.src = picked.data; prev.classList.remove('hidden'); }
      catch (err) { toast(err.message); }
      b.close();
      ev.target.value = '';
    });
  }
  async function viewPhoto(ph, src) {
    if (!src) { const r = ph.img && (await NZ.db.getPhoto(ph.img)); if (!r) { toast('写真が見つかりません(この端末にありません)'); return; } src = r.data; }
    const wrap = document.createElement('div');
    wrap.className = 'preview-wrap';
    wrap.innerHTML = `<div class="preview-bar"><span class="title">写真 No.${esc(ph.no)} 向き:${esc(dirLabel(ph.rot))}${ph.note ? ' ' + esc(ph.note) : ''}</span><button data-pv="close">閉じる</button></div><div class="preview-scroll"><img class="photo-view" alt="写真"></div>`;
    wrap.querySelector('img').src = src;
    document.body.appendChild(wrap);
    wrap.addEventListener('click', (ev) => { if (ev.target.dataset.pv === 'close') wrap.remove(); });
  }
  // 写真台帳: A4縦に3枚ずつ。番号・場所(室名)・向き・メモ
  async function printPhotoList() {
    const list = (P().photos || []).slice().sort((a, b) => (+a.no || 0) - (+b.no || 0) || String(a.no).localeCompare(String(b.no)));
    if (!list.length) { toast('写真がありません。左の「写真」ツールで追加してください'); return; }
    const m = P().meta, rows = [];
    for (const ph of list) {
      const r = ph.img && (await NZ.db.getPhoto(ph.img));
      const room = NZ.roomAt ? NZ.roomAt(P(), ph) : null;
      rows.push(`<div class="pr"><div class="pi">${r ? `<img src="${r.data}">` : '<span>写真なし(この端末にありません)</span>'}</div>
        <table><tr><th>No.</th><td>${esc(ph.no)}</td></tr><tr><th>場所</th><td>${esc(room ? room.name : '')}</td></tr><tr><th>向き</th><td>図面の${esc(dirLabel(ph.rot))}方向</td></tr><tr><th>メモ</th><td>${esc(ph.note || '')}</td></tr></table></div>`);
    }
    const pages = [];
    for (let i = 0; i < rows.length; i += 3) pages.push(rows.slice(i, i + 3).join(''));
    const head = (i) => `<div class="ph"><b>写真一覧</b><span>${esc(m.name || '')}</span><span>${esc((m.date || '').replace(/-/g, '.'))}</span><span>${esc(m.company || '')}</span><span>${i + 1}/${pages.length}</span></div>`;
    $('#print-area').innerHTML = `<style>@page{size:210mm 297mm;margin:0}
      .pp{width:210mm;height:297mm;box-sizing:border-box;padding:12mm;page-break-after:always;font-family:${NZ.FONT};font-size:10pt;color:#111}
      .ph{display:flex;gap:6mm;align-items:baseline;border-bottom:0.4mm solid #111;padding-bottom:2mm;margin-bottom:4mm}.ph b{font-size:13pt;margin-right:auto}
      .pr{display:flex;gap:4mm;height:83mm;margin-bottom:4mm}.pi{width:115mm;height:83mm;display:flex;align-items:center;justify-content:center;background:#f3f3f3}
      .pi img{max-width:115mm;max-height:83mm}.pr table{flex:1;border-collapse:collapse;align-self:flex-start}.pr th,.pr td{border:0.3mm solid #333;padding:1.6mm;text-align:left;vertical-align:top}.pr th{width:14mm;background:#eee;font-weight:400}</style>` +
      pages.map((pg, i) => `<div class="pp">${head(i)}${pg}</div>`).join('');
    setTimeout(() => window.print(), 300);
  }

  async function projectsDialog() {
    const list = await NZ.db.listProjects();
    const fmt = (t) => { const d = new Date(t); return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
    const dlg = openDialog({
      title: '図面一覧',
      html: `<div class="list">${list.map((p) => `<div class="item"><div class="grow"><b>${esc(p.name)}</b>${p.id === P().id ? '(編集中)' : ''}<small>${fmt(p.updatedAt)}</small></div><button data-open="${p.id}">開く</button><button class="danger" data-delp="${p.id}">削除</button></div>`).join('') || '<p class="note">保存された図面はありません</p>'}</div>`,
      buttons: [{ label: '閉じる' }, { label: '＋ 新規図面', cls: 'primary', onClick: async () => { await saveNow(); openProject(NZ.newProject(st.settings)); titleDialog(); } }],
    });
    dlg.dlg.addEventListener('click', async (ev) => {
      const o = ev.target.dataset.open, del = ev.target.dataset.delp;
      if (o) { await saveNow(); const p = await NZ.db.getProject(o); if (p) openProject(p); dlg.close(); }
      if (del) {
        if (!confirm('この図面を削除しますか?(元に戻せません)')) return;
        await NZ.db.deleteProject(del);
        await NZ.db.deletePhotosOf(del);
        ev.target.closest('.item').remove();
        if (del === P().id) openProject(NZ.newProject(st.settings));
      }
    });
  }
  // 架空のサンプルを新しい図面として開く(保存してある図面はそのまま)
  async function openSample() {
    await saveNow();
    openProject(NZ.makeSample(st.settings));
    setView('plan');
    toast('架空のサンプル図面を開きました。保存してある図面は「図面一覧」にあります');
  }

  function openProject(p) {
    // 古いデータとの互換
    const base = NZ.newProject(st.settings);
    for (const k of Object.keys(base)) if (p[k] === undefined) p[k] = base[k];
    p.meta = Object.assign({}, base.meta, p.meta);
    NZ.fixSample(p);
    st.project = p;
    st.sel = null;
    st.welcomeOff = false;
    st.temp = null;
    st.underSrc = p.underlay ? p.underlay.src : null;
    $('#lay-model').checked = true;
    NZ.solveWalls(p);
    resetHistory();
    // 元に戻す履歴はここで空になるので、図面から消した写真の画像を片付けてよい
    NZ.db.deletePhotosOf(p.id, new Set((p.photos || []).map((ph) => ph.img).filter(Boolean))).catch(() => {});
    renderUnderlay();
    renderAll();
    fitView();
    scheduleSave();
  }

  // ---------- 出力 ----------
  const fileBase = () => `${P().meta.name || '図面'}_${P().meta.drawingNo || ''}`.replace(/[\\/:*?"<>|]/g, '_');
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function exportSVG() {
    const sh = NZ.renderSheet(P());
    download(new Blob([sh.svg], { type: 'image/svg+xml' }), fileBase() + '.svg');
  }
  // DXF(JW-CAD・CAD用)。実寸mm、Shift_JIS、R12形式
  function exportDXF() {
    try {
      const r = NZ.planDxf(P());
      download(new Blob([r.bytes], { type: 'application/dxf' }), fileBase() + '_平面図.dxf');
      toast(`DXFを保存しました(線・文字 ${r.total} 個)。JW-CADでは縮尺を 1/${r.S} にすると用紙どおりの大きさになります`, 6000);
    } catch (e) { toast('DXFを作成できませんでした: ' + e.message, 5000); }
  }
  function exportPNG() {
    svgToPng(NZ.renderSheet(P()), fileBase() + '.png');
  }
  function svgToPng(sh, filename) {
    const pxPerMm = 8; // 約200dpi
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = Math.round(sh.W * pxPerMm); c.height = Math.round(sh.H * pxPerMm);
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((b) => download(b, filename), 'image/png');
    };
    img.onerror = () => toast('PNGの作成に失敗しました');
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sh.svg);
  }
  function printSheet() {
    const sh = NZ.renderSheet(P());
    const area = $('#print-area');
    area.innerHTML = `<style>@page{size:${sh.W}mm ${sh.H}mm;margin:0}</style>` + sh.svg;
    setTimeout(() => window.print(), 100);
  }
  // 印刷プレビュー(出力されるSVGそのものを表示)
  function previewDialog() {
    const sh = NZ.renderSheet(P());
    const wrap = document.createElement('div');
    wrap.className = 'preview-wrap';
    wrap.innerHTML = `<div class="preview-bar"><span class="title">印刷プレビュー ${esc(P().meta.paper)} 1/${sh.S}</span>
      <select class="pv-zoom"><option value="fit">全体</option><option value="1">実寸(100%)</option><option value="1.5">150%</option><option value="2">200%</option><option value="3">300%</option></select>
      <button data-pv="title">図面情報</button><button data-pv="png">PNG保存</button><button data-pv="print" class="primary">印刷 / PDF</button><button data-pv="close">閉じる</button></div>
      <div class="preview-scroll"><img alt="図面プレビュー"></div>`;
    document.body.appendChild(wrap);
    const img = wrap.querySelector('img'), sc = wrap.querySelector('.preview-scroll');
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sh.svg);
    const pxPerMm = 96 / 25.4;
    const zoom = () => {
      const v = wrap.querySelector('.pv-zoom').value;
      if (v === 'fit') {
        const k = Math.min((sc.clientWidth - 40) / sh.W, (sc.clientHeight - 40) / sh.H);
        img.style.width = sh.W * k + 'px';
      } else img.style.width = sh.W * pxPerMm * +v + 'px';
    };
    wrap.querySelector('.pv-zoom').addEventListener('change', zoom);
    zoom();
    wrap.addEventListener('click', (ev) => {
      const a = ev.target.dataset.pv;
      if (a === 'close') wrap.remove();
      if (a === 'print') printSheet();
      if (a === 'png') exportPNG();
      if (a === 'title') { wrap.remove(); titleDialog(); }
    });
  }

  async function exportJSON() {
    // 写真は別に保存しているので、書き出すファイルに含める(別の端末でも見られるように)
    const photoData = {};
    for (const ph of P().photos || []) {
      const rec = ph.img && (await NZ.db.getPhoto(ph.img));
      if (rec) photoData[ph.img] = { data: rec.data, w: rec.w, h: rec.h };
    }
    const out = Object.assign({}, P(), Object.keys(photoData).length ? { photoData } : {});
    download(new Blob([JSON.stringify(out)], { type: 'application/json' }), fileBase() + '.json');
  }
  // ---------- 展開図 ----------
  function elevSheet() {
    const rooms = NZ.elevRooms(P());
    const room = rooms.find((r) => r.ids.includes(st.elevRoom)) || rooms[0];
    if (!room) return null;
    st.elevRoom = room.id;
    return { rooms, room, sh: NZ.renderElevationSheet(P(), room) };
  }
  function renderElev() {
    const box = $('#elev-sheet'), selR = $('#elev-room');
    // 平面図で室名を選んでいれば、その部屋
    const sl = st.sel && findEl(st.sel);
    if (sl && sl.coll === 'labels') st.elevRoom = sl.el.id;
    const r = elevSheet();
    if (!r) {
      selR.innerHTML = ''; selR.disabled = true;
      $('#elev-info').textContent = '';
      box.innerHTML = `<div class="elev-empty"><b>展開図にする部屋がありません。</b><br>平面図で「室名」ツールを使い、部屋の中に室名(例: 洋室1)を置いてください。室名の位置から、部屋を囲む壁を探して A面(北)・B面(東)・C面(南)・D面(西)の展開図を作ります。</div>`;
      return;
    }
    selR.disabled = false;
    selR.innerHTML = r.rooms.map((x) => `<option value="${esc(x.id)}" ${x.id === r.room.id ? 'selected' : ''}>${esc(x.label)}${x.complete ? '' : '(壁が不足)'}</option>`).join('');
    const bd = r.sh.bounds, miss = r.sh.faces.filter((f) => f.missing).map((f) => f.key + '面');
    const size = bd.x0 !== null && bd.x1 !== null && bd.y0 !== null && bd.y1 !== null ? `内法 ${Math.round(bd.x1 - bd.x0)}×${Math.round(bd.y1 - bd.y0)}mm  ` : '';
    $('#elev-info').textContent = `${size}CH ${Math.round(r.sh.CH)}mm  縮尺 1/${r.sh.S}${miss.length ? `  ※${miss.join('・')}の壁が見つかりません` : ''}`;
    box.innerHTML = r.sh.svg.replace(/ width="\d+mm" height="\d+mm"/, '');
    if (elevShown !== r.room.id) { elevShown = r.room.id; elevZoom = 1; box.scrollTo(0, 0); }
    layoutElev();
  }
  // ---------- 展開図の拡大・縮小・移動(倍率1=用紙全体が画面に収まる) ----------
  let elevZoom = 1, elevShown = null;
  function layoutElev() {
    const box = $('#elev-sheet'), svg = box.querySelector('svg');
    if (!svg || !box.clientWidth) return;
    const vb = svg.viewBox.baseVal, cs = getComputedStyle(box);
    const w = box.offsetWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const h = box.offsetHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    svg.style.width = `${Math.max(100, Math.min(w, h * vb.width / vb.height) * elevZoom)}px`;
  }
  // 図面上の点(0〜1の割合)を、画面の指定の位置に合わせて倍率を変える
  function elevPoint(x, y) {
    const r = $('#elev-sheet svg')?.getBoundingClientRect();
    return r ? { fx: (x - r.left) / r.width, fy: (y - r.top) / r.height } : null;
  }
  function zoomElev(z, at, x, y) {
    const box = $('#elev-sheet'), svg = box.querySelector('svg');
    if (!svg || !at) return;
    elevZoom = Math.min(8, Math.max(1, z));
    layoutElev();
    const r = svg.getBoundingClientRect();
    box.scrollLeft += r.left + at.fx * r.width - x;
    box.scrollTop += r.top + at.fy * r.height - y;
  }
  (function bindElevGesture() {
    const box = $('#elev-sheet'), pts = new Map();
    let g = null, moved = false;
    const mid = () => {
      const [a, b] = [...pts.values()];
      return b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) } : { x: a.x, y: a.y, d: 0 };
    };
    const start = () => { const m = mid(); g = { ...m, zoom: elevZoom, at: elevPoint(m.x, m.y) }; };
    box.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.isPrimary) { pts.clear(); moved = false; }
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size > 1) moved = true;
      start();
    });
    window.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const m = mid();
      if (pts.size === 1 && !moved && Math.hypot(m.x - g.x, m.y - g.y) < 8) return;
      moved = true;
      zoomElev(pts.size > 1 && g.d > 0 ? g.zoom * (m.d / g.d) : elevZoom, g.at, m.x, m.y);
    });
    const end = (e) => { if (pts.delete(e.pointerId) && pts.size) start(); };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    // 動かしたあとの指を離した動きは、壁のタップにしない
    box.addEventListener('click', (e) => { if (moved) { moved = false; e.stopPropagation(); } }, true);
    // PC: Ctrl+ホイール、トラックパッドの2本指の開閉
    box.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomElev(elevZoom * Math.exp(-e.deltaY * 0.01), elevPoint(e.clientX, e.clientY), e.clientX, e.clientY);
    }, { passive: false });
    window.addEventListener('resize', () => { if (st.view === 'elev') layoutElev(); });
  })();
  function setView(v) {
    st.view = v;
    $$('#view-switch button').forEach((x) => x.classList.toggle('on', x.dataset.view === v));
    $('#mode-switch').classList.toggle('hidden', v !== 'plan');
    $('#tools').classList.toggle('disabled', v !== 'plan' || st.mode === 'sheet');
    $('#elev').classList.toggle('hidden', v !== 'elev');
    $('#est').classList.toggle('hidden', v !== 'est');
    $('#pers').classList.toggle('hidden', v !== 'pers');
    if (v === 'elev') { st.temp = null; elevShown = null; renderElev(); }
    else if (v === 'est') { st.temp = null; NZ.bindEstimate(); NZ.renderEstimate(); }
    else if (v === 'pers') { st.temp = null; openPers(); }
    else { renderAll(); fitView(); }
  }
  // ---------- パース(3Dの部品は、開いたときだけ読み込む) ----------
  let persLoading = null;
  function openPers() {
    const sl = st.sel && findEl(st.sel);
    if (sl && sl.coll === 'labels') st.persRoom = sl.el.id;
    if (!persLoading) {
      const load = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => { s.remove(); rej(new Error(src)); }; document.head.appendChild(s); });
      persLoading = load('js/pers-gl.js').then(() => load('js/pers.js'));
    }
    persLoading.then(() => { if (st.view === 'pers') NZ.renderPers(); })
      .catch(() => { persLoading = null; toast('パースの部品を読み込めませんでした。通信できる場所でもう一度開いてください', 5000); });
  }
  $$('#view-switch button').forEach((b) => (b.onclick = () => setView(b.dataset.view)));
  $('#elev-room').addEventListener('change', (ev) => { st.elevRoom = ev.target.value; st.sel = null; renderElev(); });
  $('#elev').addEventListener('click', (ev) => {
    const act = ev.target.closest('[data-ev]')?.dataset.ev;
    if (act && act[0] === 'z') {
      const r = $('#elev-sheet').getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      zoomElev(act === 'zfit' ? 1 : elevZoom * (act === 'zin' ? 1.4 : 1 / 1.4), elevPoint(x, y), x, y);
      return;
    }
    if (act) {
      const r = elevSheet();
      if (!r) { toast('展開図にする部屋がありません'); return; }
      const name = `${fileBase()}_展開図_${r.room.name}`;
      if (act === 'svg') download(new Blob([r.sh.svg], { type: 'image/svg+xml' }), name + '.svg');
      if (act === 'dxf') {
        try {
          const d = NZ.elevDxf(P(), r.room);
          download(new Blob([d.bytes], { type: 'application/dxf' }), name + '.dxf');
          toast(`DXFを保存しました。JW-CADでは縮尺を 1/${d.S} にすると用紙どおりの大きさになります`, 6000);
        } catch (e) { toast('DXFを作成できませんでした: ' + e.message, 5000); }
      }
      if (act === 'png') svgToPng(r.sh, name + '.png');
      if (act === 'print') {
        $('#print-area').innerHTML = `<style>@page{size:${r.sh.W}mm ${r.sh.H}mm;margin:0}</style>` + r.sh.svg;
        setTimeout(() => window.print(), 100);
      }
      return;
    }
    // 壁・建具をタップ → 平面図でその壁を編集
    const hit = ev.target.closest('[data-wall]');
    if (hit) {
      const id = hit.getAttribute('data-wall');
      setView('plan');
      if (st.mode !== 'draw') $('#mode-switch [data-mode=draw]').click();
      st.sel = id; renderAll(); editEl(id);
    }
  });

  // ---------- メニュー ----------
  const menu = $('#menu');
  $('#btn-menu').onclick = () => menu.classList.remove('hidden');
  menu.addEventListener('click', (ev) => {
    if (ev.target === menu) { menu.classList.add('hidden'); return; }
    const a = ev.target.dataset.act;
    if (!a) return;
    menu.classList.add('hidden');
    ({
      projects: projectsDialog,
      sample: openSample,
      title: titleDialog,
      'load-image': () => $('#file-img').click(),
      underlay: underlayDialog,
      detect: detectDialog,
      ai: aiAnalyze,
      'confirm-all': () => { for (const c of COLLS) P()[c].forEach((e) => delete e.detected); commit(); toast('検出結果を確定しました'); },
      'delete-detected': () => { for (const c of COLLS) P()[c] = P()[c].filter((e) => !e.detected); st.sel = null; commit(); },
      grid: gridDialog,
      print: printSheet,
      preview: previewDialog,
      png: exportPNG,
      svg: exportSVG,
      dxf: exportDXF,
      'json-save': exportJSON,
      'json-load': () => $('#file-json').click(),
      'photo-list': printPhotoList,
      elevation: () => setView('elev'),
      pers: () => setView('pers'),
      settings: settingsDialog,
      help: helpDialog,
    }[a] || (() => {}))();
  });
  $('#file-img').addEventListener('change', (ev) => { const f = ev.target.files[0]; if (f) loadImageFile(f); ev.target.value = ''; });
  $('#file-json').addEventListener('change', (ev) => {
    const f = ev.target.files[0];
    if (!f) return;
    const fr = new FileReader();
    fr.onload = async () => {
      try {
        const p = JSON.parse(fr.result);
        if (!p.meta || !p.walls) throw new Error('形式が違います');
        await saveNow();
        if (p.photoData) {
          for (const [id, r] of Object.entries(p.photoData)) await NZ.db.putPhoto({ id, projectId: p.id, data: r.data, w: r.w, h: r.h, createdAt: Date.now() });
          delete p.photoData;
        }
        openProject(p);
        toast('読み込みました');
      } catch (e) { toast('読み込めませんでした: ' + e.message); }
    };
    fr.readAsText(f);
    ev.target.value = '';
  });

  function helpDialog() {
    openDialog({
      title: '使い方', wide: true,
      html: `<div class="help">
        <h4>1. 準備</h4><p>メニュー →「設定」で会社名・作成者・許認可番号を登録します(表題欄の既定値)。</p>
        <h4>2. 下図を読み込む</h4><p>メニュー →「下図画像を読み込む」で間取り図の画像を読み込むか撮影します。「縮尺合せ」ツールで寸法の分かっている箇所をなぞり、実寸を入力します。横の寸法を1本、縦の寸法を1本合わせると正確です。図面に横・縦の寸法が印字してあるときは、「図面の寸法で合わせる」で4つの角を指定すると、ぴったり合います。</p>
        <p>写真が斜めで壁が直角にならないときは、読み込んだときの「直した下図を使う」か、メニュー →「下図の見え方」→「歪みを直す」で直せます。</p>
        <h4>3. 構造体・水回りを取り込む</h4><p>「構造壁・柱を自動検出」(端末内で処理)${AI_ON ? 'または「AIで図面を解析」(構造壁・柱・キッチン/トイレ/浴室の位置)' : ''}を実行します。オレンジ破線は未確定です。確認後「確定」してください。</p>
        <h4>4. 実測値を入力</h4><p>「壁をなぞる」の道具で、実測した壁をペンでなぞると寸法入力ウインドウが開きます。既存の壁をなぞると、その壁を実寸に修正します。壁の途中にドア・引き戸・折れ戸・窓を入れるときは「分割」に追加します(始点からの順)。吊元・開く方向も指定できます。</p>
        <h4>内法(実測値)の扱い</h4><p>入力する長さは壁の面から面までの内法です。図面上の壁の長さは「内法+両端でつながる壁の厚み分」で自動計算します。なぞった時点の位置は仮置きで、あとから端に壁をつないだり壁厚を変えたりすると自動で調整されます。一周して辻褄が合わない分は、寸法チェックで「ずれ」として表示されます。図面に印字してある寸法(壁の中心から中心)を入れる場合は、入力ウインドウで「芯々」を選びます。</p>
        <h4>5. 設備・家具・床</h4><p>「設備」ツールで位置をタップし、種類・サイズを選ぶか${AI_ON ? '、品番を入力して「ネット検索」で寸法を取得します' : '、寸法を入力します'}。「家具」ツールでテーブル・椅子などの置き家具や、棚・収納などの造作家具を置けます。「床」ツールで範囲を囲み、フローリング・カーペット・タイル・畳などを選びます。</p>
        <h4>6. 通り芯・寸法・室名</h4><p>メニュー →「通り芯の設定」で A,B,C / 1,2,3 の通り芯を作ります(構造体から自動生成も可)。「寸法」ツールで任意の寸法、「部屋名」で部屋の名前を入れます。壁で囲まれた部屋に部屋名を置くと、その部屋の内法(幅と奥行き)が自動で出ます(下の「表示」で消せます)。</p>
        <h4>7. 出力</h4><p>上部の「印刷・保存」で印刷される図面そのものを確認し、印刷/PDF・PNGで保存します(SVGはメニューから)。「用紙で見る」では用紙の上で図面を確認できます。</p>
        <p>寸法チェックが比べるのは、長さの欄に自分で数字を入れた壁だけです(なぞった長さのまま「OK」した壁や、ドラッグで長さが変わった壁は対象外)。</p>
        <h4>8. 辻褄の確認</h4><p>寸法を入れている間は判定しません。入力が終わったら上部の「辻褄確認」を押すと、一覧と件数が出ます。壁のずれ、向かい合う壁の長さの違い、建具・設備が収まらない、ドアの開閉が当たる、下図との大きな差(入力ミスの疑い)などを図面上の⚠番号で示します。一覧の「測り直す」でその場で修正でき、「要再測リストを印刷」で現場用のチェックシートを出せます。許容差は設定で変更できます。</p>
        <h4>下図だけを見る</h4><p>下の「表示」で「作成した図面」をオフにすると、下図(間取り図)だけになります。その間は移動と拡大だけできます。オンに戻すと元どおりです。</p>
        <h4>展開図</h4><p>部屋の中に「部屋名」を置き、画面上部の「展開図」を押すと、その部屋の A面(北)・B面(東)・C面(南)・D面(西)が1枚に並びます。指2本で拡大・縮小、指1本で移動できます(「−・全体・＋」のボタンもあります)。壁や建具をタップすると平面図に戻って編集できます。建具の高さ・窓の腰高は、壁の編集画面の分割欄で入力します(空欄は標準値で「*」付き)。</p>
        <h4>パース(仕上がりイメージ)</h4><p>部屋の中に「部屋名」を置き、画面上部の「パース」を押すと、その部屋が立体で表示されます。右の欄で床・壁・天井・巾木・建具の色、窓のカーテン、照明を選びます。指でドラッグすると向きが変わり、2本指で近づいたり離れたりできます。「画像を保存」「印刷・PDF」でお客様に渡せます。メーカーと品番は文字で記録され、仕上表・見積に載ります。色と柄はイメージで、実際の製品とは異なります。</p>
        <h4>現場写真</h4><p>「写真」ツールで撮影した位置をタップし、撮影または写真を選んで、撮影した向きとメモを入れます。図面に番号と撮影方向の記号が付き、記号から写真を開けます。メニューの「写真一覧(写真台帳)を印刷」でA4に印刷できます。写真はこの端末の中にだけ保存されます。</p>
        <h4>仕上表・概算見積</h4><p>画面上部の「見積」で、部屋ごとの床・壁・天井面積、巾木・廻り縁の長さ、建具・設備の個数が図面から自動で出ます。材料単価・工賃単価を入れると金額・消費税・合計を計算します。入れた単価はこの端末に記憶され、次の図面でも使われます。配管・解体・諸経費などは「＋行を追加」で入れます。</p>
        <h4>写真で建具を測る</h4><p>壁を選んで「写真で測る」を押し、四隅が写るように壁を撮ります。四隅に○を合わせて実測した壁の幅・高さを入れると、写真の歪みを補正します。補正した画像でドア・窓を囲むと、位置・幅・腰高・高さを計算して壁に反映します。値は目安なので、実測できる箇所は実測値に直してください。</p>
        <h4>消す・戻す</h4><p>左の「消す」を選んで、消したい物をタップします。なぞると、なぞった物をまとめて消せます。「選ぶ」でタップして、下に出る「消す」を押しても消せます。間違えたときは、右上の「戻す」で1つ前に戻ります。戻しすぎたら「進む」を押します。</p>
        <h4>操作</h4><ul><li>ペン・指1本: 作図 / 指2本: 画面の移動・拡大縮小(下の「表示」→「指1本で描く」をオフにすると、指1本で画面移動)</li><li>パソコン: トラックパッドは2本指でなぞると画面の移動、つまむと拡大・縮小。マウスはホイールで上下、Shift+ホイールで左右、Ctrl(⌘)+ホイールで拡大・縮小。「選ぶ」で何もない所をドラッグしても動きます。左下の＋−でも拡大・縮小できます</li><li>長さ欄は「1820+910」のような計算式も使えます</li><li>データは端末内に自動保存されます。別端末へは「データ書き出し(.json)」で移せます</li></ul>
      </div>`,
      buttons: [{ label: '閉じる', cls: 'primary' }],
    });
  }

  // ---------- その他UI ----------
  $$('#tools button').forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
  $$('#mode-switch button').forEach((b) => (b.onclick = () => {
    st.mode = b.dataset.mode;
    $$('#mode-switch button').forEach((x) => x.classList.toggle('on', x === b));
    $('#tools').classList.toggle('disabled', st.mode === 'sheet' || st.view !== 'plan');
    $('#hint').textContent = st.mode === 'sheet' ? '印刷したときの見え方です' : HINTS[st.tool];
    renderUnderlay();
    renderAll();
    fitView();
  }));
  $('#btn-undo').onclick = () => { if (st.hi > 0) restore(st.hi - 1); };
  $('#btn-redo').onclick = () => { if (st.hi < st.hist.length - 1) restore(st.hi + 1); };
  $('#btn-fit').onclick = fitView;
  $('#btn-preview').onclick = previewDialog;
  $('#proj-name').onclick = titleDialog;
  ['#lay-grid', '#lay-dims', '#lay-zones', '#lay-photos'].forEach((s) => $(s).addEventListener('change', renderAll));
  $('#lay-under').addEventListener('change', renderUnderlay);
  // 部屋の内法は図面ごとの設定(印刷にも反映する)
  for (const b of $$('#ts-row [data-ts]')) b.addEventListener('click', () => {
    const steps = [0.5, 0.6, 0.7, 0.85, 1, 1.25, 1.5];
    let i = steps.findIndex((v) => v >= NZ.textScale(P()) - 0.001);
    if (i < 0) i = steps.length - 1;
    P().meta.textScale = steps[Math.min(steps.length - 1, Math.max(0, i + +b.dataset.ts))];
    commit();
  });
  $('#lay-roomdims').addEventListener('change', () => { P().meta.roomDims = $('#lay-roomdims').checked; commit(); });
  $('#lay-model').addEventListener('change', () => {
    st.sel = null; st.multi = null; st.temp = null;
    if (!$('#lay-model').checked) {
      if (st.tool !== 'calib') setTool('select');
      toast(P().underlay ? '作成した図面を隠しました。下図の確認中は、移動と拡大だけできます' : '作成した図面を隠しました。この図面には下図がありません', 4000);
    }
    renderUnderlay();
    renderAll();
  });
  window.addEventListener('resize', updateView);
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input,textarea,select') || $('#modal-root').children.length) return;
    if (st.view !== 'plan' && !(e.metaKey || e.ctrlKey)) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? $('#btn-redo').click() : $('#btn-undo').click(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && st.sel) { removeEl(st.sel); st.sel = null; commit(); }
    else if (e.key === 'Escape' && !$('#issues').classList.contains('hidden')) { toggleIssues(false); }
    else if (e.key === 'Escape') { st.sel = null; st.temp = null; renderOverlay(); renderSelbar(); }
    else if (e.key === ' ') { spaceDown = true; }
    else if (e.key === 'e') editEl(st.sel);
  });
  document.addEventListener('keyup', (e) => { if (e.key === ' ') spaceDown = false; });

  // ---------- はじめての図面 ----------
  function updateWelcome() {
    const pr = P(), u = pr.underlay;
    const empty = !['walls', 'columns', 'fixtures', 'labels', 'dims', 'lines', 'shapes', 'floors', 'zones', 'photos'].some((c) => (pr[c] || []).length) && !(u && u.src);
    const show = empty && !st.welcomeOff && st.view === 'plan' && st.mode === 'draw';
    $('#welcome').classList.toggle('hidden', !show);
    $('#hint').style.visibility = show ? 'hidden' : '';
  }
  $('#welcome').addEventListener('click', (ev) => {
    const a = ev.target.closest('[data-wc]')?.dataset.wc;
    if (!a) return;
    if (a === 'wall') { st.welcomeOff = true; setTool('wall'); updateWelcome(); }
    if (a === 'image') $('#file-img').click();
    if (a === 'projects') projectsDialog();
    if (a === 'help') helpDialog();
  });
  // ---------- 表示の切り替え ----------
  const layers = $('#layers'), layBtn = $('#btn-layers');
  layBtn.onclick = (ev) => { ev.stopPropagation(); layers.classList.toggle('hidden'); layBtn.classList.toggle('on', !layers.classList.contains('hidden')); };
  document.addEventListener('pointerdown', (ev) => {
    if (layers.classList.contains('hidden') || ev.target.closest('#layers, #btn-layers')) return;
    layers.classList.add('hidden'); layBtn.classList.remove('on');
  });

  // ---------- 起動 ----------
  // 図面が1件もない人が初めて開いたときだけ、架空のサンプル図面(壁・室名・家具入り)を作る(一度きり)
  async function sampleProject() {
    const KEY = 'naiso-zumen.sampleShown';
    try {
      if (localStorage.getItem(KEY)) return null;
      const list = await NZ.db.listProjects();
      localStorage.setItem(KEY, '1');
      return list.length ? null : NZ.makeSample(st.settings);
    } catch (e) { return null; }
  }

  (async function init() {
    // 指で描く: スマホ・タブレットで指1本の操作が図面の移動にならないよう、最初からオン(移動・拡大縮小は2本指)。
    // 利用者がオフにした場合は、その設定を端末に覚えておく
    const fingerOpt = $('#opt-finger');
    // 前の版では下のバーにあり、押し間違えてオフになった端末があったため、新しいキーで覚え直す(最初はオン)
    try { const v = localStorage.getItem('naiso-zumen.finger2'); fingerOpt.checked = v === null ? true : v === '1'; } catch (e) { fingerOpt.checked = true; }
    fingerOpt.addEventListener('change', () => { try { localStorage.setItem('naiso-zumen.finger2', fingerOpt.checked ? '1' : '0'); } catch (e) { /* 保存できない環境 */ } });
    if (!AI_ON) document.querySelectorAll('[data-ai]').forEach((el) => el.remove());
    if (NZ.EDITION && NZ.EDITION.persEnabled === false) document.querySelectorAll('[data-pers]').forEach((el) => el.remove());
    const ver = $('#app-ver');
    if (ver && NZ.EDITION && NZ.EDITION.version) ver.textContent = `版 ${NZ.EDITION.version}`;
    const ed = $('#edition');
    if (ed && NZ.EDITION && NZ.EDITION.label) { ed.textContent = NZ.EDITION.label; ed.hidden = false; }
    let p = null;
    try {
      const last = localStorage.getItem('naiso-zumen.last');
      if (last) p = await NZ.db.getProject(last);
    } catch (e) { /* noop */ }
    const sample = p ? null : await sampleProject();
    openProject(p || sample || NZ.newProject(st.settings));
    setTool('select');
    if (sample) toast('架空のサンプル図面を開きました。「展開図」「パース」も試せます');
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  })();
  NZ.app = { st, commit, commitData, renderAll, fitView, openProject, toast, busy, editEl, num, download, fileBase };
})();
