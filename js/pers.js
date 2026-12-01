// パースの画面: 部屋を選び、仕上げ・カーテン・照明を決める。画像の保存と印刷
// 指定は図面データの pers.rooms[室名のid] に保存し、仕上表・見積(estimate.js)も同じものを使う
(function () {
  const NZ = window.NZ;
  const $ = (s) => document.querySelector(s);
  const esc = NZ.esc;
  const M = NZ.PERS_MATERIALS;

  const view = { preset: 'corner', night: false, furniture: true, cam: null, roomKey: null, open: new Set(['floor', 'wall']) };
  let renderer = null, scene = null, raf = 0;

  const app = () => NZ.app;
  const P = () => app().st.project;
  const rooms = () => NZ.elevRooms(P()).filter((r) => r.complete);
  const current = () => { const list = rooms(); return list.find((r) => r.ids.includes(app().st.persRoom)) || list[0] || null; };

  // ---------- 指定と既定値 ----------
  // 図面の「床」で指定した種類のうち、部屋の中で一番広いものを、床の既定にする
  function planFloor(room) {
    const b = NZ.elevFaces(P(), room).bounds;
    let best = null, area = 0;
    for (const f of P().floors || []) {
      const a = Math.max(0, Math.min(f.x + f.w, b.x1) - Math.max(f.x, b.x0)) * Math.max(0, Math.min(f.y + f.h, b.y1) - Math.max(f.y, b.y0));
      if (a > area) { area = a; best = f.type; }
    }
    const key = { flooring: 'wood', carpet: 'carpet', tile: 'tile', tatami: 'tatami', cf: 'sheet', doma: 'tile' }[best] || 'wood';
    return { pattern: key, color: M.floor[key].colors[key === 'wood' ? 1 : 0][0] };
  }
  // 保存している指定(なければ空)に、既定値を補ったもの
  function specOf(room) {
    const s = NZ.persOf(P(), room) || {};
    return {
      floor: Object.assign(planFloor(room), s.floor),
      wall: Object.assign({ pattern: 'cloth', color: M.wall.cloth.colors[0][0] }, s.wall),
      faces: s.faces || {},
      ceil: Object.assign({ pattern: 'cloth', color: M.wall.cloth.colors[0][0] }, s.ceil),
      base: Object.assign({ color: M.trim[0][0] }, s.base),
      door: Object.assign({ color: M.trim[2][0] }, s.door),
      curtains: s.curtains || {},
      lights: s.lights || {},
    };
  }
  // 書き込み先(部屋の指定)。なければ作る
  function store(room) {
    const p = P();
    if (!p.pers) p.pers = { rooms: {} };
    if (!p.pers.rooms) p.pers.rooms = {};
    const id = room.ids.find((i) => p.pers.rooms[i]) || room.id;
    return (p.pers.rooms[id] = p.pers.rooms[id] || {});
  }

  // ---------- 視点 ----------
  function presetCam(sc, preset, aspect) {
    const deg = Math.PI / 180;
    const eye = Math.min(1.4, sc.CH * 0.55);
    if (preset === 'top') {
      const span = Math.max(sc.W, sc.D * aspect);
      return { yaw: 0, pitch: 58 * deg, dist: span * 0.95 + sc.CH, ty: 0.6, fov: 55 };
    }
    const fov = 78, t = Math.tan((fov * deg) / 2);
    const yaw = { A: 0, B: 90, C: 180, D: 270, corner: Math.atan2(sc.W, sc.D) / deg * 0.75 }[preset] * deg;
    const alongZ = preset === 'B' || preset === 'D';
    const depth = alongZ ? sc.W : sc.D, width = alongZ ? sc.D : sc.W;
    // 正面の壁が横いっぱい・天井と床も入る距離。手前の壁より外に出てもよい(その壁は描かない)
    const need = Math.max((width / 2) / t, (sc.CH / 2) / (t / aspect)) * 1.06;
    const dist = preset === 'corner' ? Math.max(sc.W, sc.D) * 0.5 + need * 0.62 : depth / 2 + need - depth * 0.04;
    return { yaw, pitch: 0, dist: Math.max(depth / 2 + 0.3, dist), ty: eye, fov };
  }

  function sizeCanvas() {
    const stage = $('#pers-stage'), cv = $('#pers-cv');
    const W = Math.max(200, stage.clientWidth - 20), H = Math.max(140, stage.clientHeight - 28);
    const w = Math.min(W, H * 1.5), h = w / 1.5;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.style.width = w + 'px'; cv.style.height = h + 'px';
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
  }
  function redraw() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => { if (scene && renderer) { sizeCanvas(); renderer.draw(view.cam); } });
  }

  function message(html) {
    const m = $('#pers-msg'), cv = $('#pers-cv');
    m.classList.toggle('hidden', !html);
    m.innerHTML = html || '';
    cv.style.visibility = html ? 'hidden' : '';
  }

  // 3Dを作り直して描く
  function rebuild() {
    const room = current();
    if (!room || !renderer) return;
    scene = NZ.persGL.build(P(), room, specOf(room), { night: view.night, furniture: view.furniture });
    renderer.setScene(scene);
    const key = [P().id, room.id, scene.W.toFixed(3), scene.D.toFixed(3), scene.CH.toFixed(3)].join('|');
    if (key !== view.roomKey || !view.cam) { view.roomKey = key; view.cam = presetCam(scene, view.preset, 1.5); }
    redraw();
  }

  // ---------- 仕上げの欄 ----------
  const swatches = (key, colors, value) => `<div class="pers-sw" data-k="${esc(key)}">${colors.map(([c, name]) => `<button type="button" data-color="${c}" style="background:${c}" title="${name}" aria-label="${name}" class="${c === value ? 'on' : ''}"></button>`).join('')}<input type="color" value="${esc(value)}" title="ほかの色" aria-label="ほかの色"></div>`;
  const product = (key, v) => `<div class="pers-prod" data-k="${esc(key)}"><select data-f="maker" aria-label="メーカー"><option value="">メーカー</option>${NZ.PERS_MAKERS.map((x) => `<option ${v && v.maker === x ? 'selected' : ''}>${x}</option>`).join('')}</select><input type="text" data-f="code" value="${esc((v && v.code) || '')}" placeholder="品番" aria-label="品番"></div>`;
  const patternSelect = (key, group, value, blank) => `<select data-k="${esc(key)}" data-f="pattern" aria-label="素材">${blank ? `<option value="">${blank}</option>` : ''}${Object.entries(M[group]).map(([k, v]) => `<option value="${k}" ${k === value ? 'selected' : ''}>${v.label}</option>`).join('')}</select>`;
  const section = (id, title, note, body) => `<details data-sec="${id}" ${view.open.has(id) ? 'open' : ''}><summary>${title}<small>${esc(note || '')}</small></summary><div class="pers-sec">${body}</div></details>`;
  const colorName = (colors, c) => (colors.find((x) => x[0] === c) || [c, '指定色'])[1];

  function surface(key, group, v) {
    const colors = M[group][v.pattern].colors;
    return patternSelect(key, group, v.pattern) + swatches(key, colors, v.color) + product(key, v);
  }

  function renderPanel() {
    const box = $('#pers-panel'), room = current();
    if (!room) { box.innerHTML = ''; return; }
    const s = specOf(room), top = box.scrollTop;
    const wallColors = M.wall[s.wall.pattern].colors;
    const faces = NZ.elevFaces(P(), room).faces.filter((f) => !f.missing);
    const faceRows = faces.map((f) => {
      const v = s.faces[f.key], key = 'faces.' + f.key;
      return `<b>${f.key}面(${f.dir})</b>${patternSelect(key, 'wall', v ? v.pattern : '', 'ほかの壁と同じ')}${v ? swatches(key, M.wall[v.pattern].colors, v.color) + product(key, v) : ''}`;
    }).join('');
    const wins = NZ.persWindows(P(), room);
    const curtainRows = wins.length ? wins.map((w) => {
      const v = s.curtains[w.key], key = 'curtains.' + w.key;
      return `<b>${w.face}面の窓(幅 ${Math.round(w.width)})</b>
        <select data-k="${esc(key)}" data-f="type" aria-label="カーテンの種類"><option value="">なし</option>${Object.entries(NZ.PERS_CURTAINS).map(([k, l]) => `<option value="${k}" ${v && v.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        ${v ? swatches(key, M.fabric, v.color || M.fabric[0][0]) + product(key, v) : ''}`;
    }).join('') : '<span class="note">この部屋には窓がありません。平面図の「窓・扉」で入れると選べます。</span>';
    const L = s.lights;
    const count = (k, list) => `<label class="pers-check">${NZ.PERS_LIGHTS[k].label}<select data-k="lights" data-f="${k}">${list.map((n) => `<option value="${n}" ${(+L[k] || 0) === n ? 'selected' : ''}>${n ? n + '台' : 'なし'}</option>`).join('')}</select></label>`;
    const check = (k) => `<label class="pers-check"><input type="checkbox" data-k="lights" data-f="${k}" ${+L[k] ? 'checked' : ''}>${NZ.PERS_LIGHTS[k].label}</label>`;
    const lightNote = Object.keys(NZ.PERS_LIGHTS).filter((k) => +L[k]).map((k) => NZ.PERS_LIGHTS[k].label).join('・');
    box.innerHTML =
      section('floor', '床', colorName(M.floor[s.floor.pattern].colors, s.floor.color), surface('floor', 'floor', s.floor)) +
      section('wall', '壁', colorName(wallColors, s.wall.color), surface('wall', 'wall', s.wall)) +
      section('faces', '面ごとに変える', Object.keys(s.faces).map((k) => k + '面').join('・'), faceRows) +
      section('ceil', '天井', colorName(M.wall[s.ceil.pattern].colors, s.ceil.color), surface('ceil', 'wall', s.ceil)) +
      section('trim', '巾木・建具の色', '', `<b>巾木</b>${swatches('base', M.trim, s.base.color)}${product('base', s.base)}<b>建具(戸・枠)</b>${swatches('door', M.trim, s.door.color)}${product('door', s.door)}`) +
      section('curtain', 'カーテン', wins.length ? `窓 ${wins.length}` : '窓なし', curtainRows) +
      section('light', '照明', lightNote || 'なし', `${count('down', [0, 1, 2, 3, 4, 6, 8, 9, 12, 16])}${check('ceiling')}${count('pendant', [0, 1, 2, 3])}${check('indirect')}
        <label class="pers-check">光の色<select data-k="lights" data-f="tone">${[['warm', '電球色'], ['neutral', '温白色'], ['day', '昼白色']].map(([v, l]) => `<option value="${v}" ${(L.tone || 'warm') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>${product('lights', L)}`) +
      `<label class="pers-check"><input type="checkbox" id="pers-furniture" ${view.furniture ? 'checked' : ''}>家具・設備を表示</label>` +
      (rooms().length > 1 ? '<button type="button" class="pers-wide" id="pers-apply">床・壁・天井・色を全部の部屋にも使う</button>' : '');
    box.scrollTop = top;
  }

  // key = 'floor' | 'wall' | 'faces.A' | 'curtains.<窓>' | 'lights' …
  function change(key, field, value) {
    const room = current();
    if (!room) return;
    const s = store(room), spec = specOf(room), [head, sub] = key.split(/\.(.+)/);
    if (head === 'faces') {
      s.faces = s.faces || {};
      if (field === 'pattern' && !value) delete s.faces[sub];
      else {
        const cur = s.faces[sub] || Object.assign({}, spec.wall, { maker: '', code: '' });
        s.faces[sub] = Object.assign(cur, { [field]: value });
        if (field === 'pattern') cur.color = M.wall[value].colors[0][0];
      }
    } else if (head === 'curtains') {
      s.curtains = s.curtains || {};
      if (field === 'type' && !value) delete s.curtains[sub];
      else s.curtains[sub] = Object.assign(s.curtains[sub] || { color: M.fabric[0][0] }, { [field]: value });
    } else if (head === 'lights') {
      s.lights = Object.assign(s.lights || {}, { [field]: value });
    } else {
      const cur = Object.assign(s[head] || {}, head === 'base' || head === 'door' ? {} : { pattern: spec[head].pattern, color: spec[head].color });
      cur[field] = value;
      if (field === 'pattern') cur.color = M[head === 'floor' ? 'floor' : 'wall'][value].colors[0][0];
      s[head] = cur;
    }
    app().commitData();
  }

  function applyAll() {
    const room = current(), spec = specOf(room), src = NZ.persOf(P(), room) || {};
    for (const r of rooms()) {
      if (r.id === room.id) continue;
      const s = store(r);
      for (const k of ['floor', 'wall', 'ceil', 'base', 'door']) s[k] = Object.assign({}, spec[k], src[k]);
    }
    app().commitData();
    app().toast('ほかの部屋にも、床・壁・天井・巾木・建具の色を入れました(「戻す」で元に戻せます)', 4000);
  }

  // ---------- 画面全体 ----------
  NZ.renderPers = function () {
    bind();
    const sel = $('#pers-room'), room = current(), list = rooms();
    if (!room) {
      sel.innerHTML = ''; sel.disabled = true; scene = null;
      $('#pers-panel').innerHTML = '';
      message('<b>パースにする部屋がありません。</b><br>平面図で部屋の四方に壁を描き、「室名」ツールで部屋の中に室名(例: 洋室1)を置いてください。対象は、まっすぐ縦・横の壁で囲まれた四角い部屋です。');
      return;
    }
    app().st.persRoom = room.id;
    sel.disabled = false;
    sel.innerHTML = list.map((r) => `<option value="${esc(r.id)}" ${r.id === room.id ? 'selected' : ''}>${esc(r.label)}</option>`).join('');
    if (!renderer) {
      try { renderer = NZ.persGL.createRenderer($('#pers-cv')); } catch (e) { console.error(e); renderer = null; }
    }
    renderPanel();
    if (!renderer) { message('<b>この端末・ブラウザでは3D表示が使えません。</b><br>別のブラウザか、新しい端末でお試しください。'); return; }
    message('');
    rebuild();
  };

  // ---------- 出力 ----------
  // 画面より大きいサイズ(横2400px)で描き直して、画像にする
  function snapshot(type, quality) {
    const cv = $('#pers-cv'), w = cv.width, h = cv.height;
    const big = Math.min(2400, renderer.maxSize);
    cv.width = big; cv.height = Math.round(big / 1.5);
    renderer.draw(view.cam);
    const url = cv.toDataURL(type, quality);
    cv.width = w; cv.height = h;
    renderer.draw(view.cam);
    return url;
  }
  async function savePNG() {
    const room = current();
    const blob = await (await fetch(snapshot('image/png'))).blob();
    app().download(blob, `${app().fileBase()}_パース_${room.name}${view.night ? '_夜' : ''}.png`);
  }
  // 印刷する仕上げの一覧
  function finishList(room) {
    const s = specOf(room), rows = [];
    const surf = (label, group, v) => rows.push([label, `${M[group][v.pattern].label}(${colorName(M[group][v.pattern].colors, v.color)})`, NZ.persProduct(v)]);
    surf('床', 'floor', s.floor);
    surf('壁', 'wall', s.wall);
    for (const [k, v] of Object.entries(s.faces)) surf(`壁 ${k}面`, 'wall', v);
    surf('天井', 'wall', s.ceil);
    rows.push(['巾木', colorName(M.trim, s.base.color), NZ.persProduct(s.base)]);
    rows.push(['建具', colorName(M.trim, s.door.color), NZ.persProduct(s.door)]);
    for (const w of NZ.persWindows(P(), room)) {
      const c = s.curtains[w.key];
      if (c) rows.push([`${w.face}面の窓`, `${NZ.PERS_CURTAINS[c.type]}(${colorName(M.fabric, c.color)})`, NZ.persProduct(c)]);
    }
    const lights = Object.entries(NZ.PERS_LIGHTS).filter(([k]) => +s.lights[k]).map(([k, v]) => `${v.label} ${+s.lights[k]}${v.unit}`);
    if (lights.length) rows.push(['照明', lights.join('、'), NZ.persProduct(s.lights)]);
    return rows;
  }
  function print() {
    const room = current(), mt = P().meta;
    const src = snapshot('image/jpeg', 0.92);
    const body = finishList(room).map((r) => `<tr><th>${esc(r[0])}</th><td>${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`).join('');
    const area = $('#print-area');
    area.innerHTML = `<style>@page{size:297mm 210mm;margin:0}
      .pp{width:297mm;height:209mm;box-sizing:border-box;padding:9mm 10mm;font-family:${NZ.FONT};color:#111;display:flex;flex-direction:column;overflow:hidden}
      .pp h1{font-size:14pt;margin:0 0 3mm;display:flex;justify-content:space-between;gap:6mm}.pp h1 small{font-size:9pt;font-weight:400}
      .pp .main{display:flex;gap:6mm;align-items:flex-start}.pp img{width:195mm;height:130mm;display:block}
      .pp table{border-collapse:collapse;flex:1;font-size:8pt}.pp th,.pp td{border:0.2mm solid #555;padding:1.2mm 1.4mm;text-align:left;vertical-align:top}.pp th{background:#eee;font-weight:400;white-space:nowrap}
      .pp p{font-size:8pt;color:#444;margin:3mm 0 0}</style>
      <div class="pp"><h1><span>${esc(mt.name || '')}　${esc(room.label || room.name)}　仕上がりイメージ</span><small>${esc((mt.date || '').replace(/-/g, '.'))}　${esc(mt.company || '')}</small></h1>
      <div class="main"><img src="${src}" alt=""><table><tbody>${body}</tbody></table></div>
      <p>このパースは完成の雰囲気をお伝えするためのイメージです。色・柄・質感・明るさ、家具や設備の形は、実際の製品や仕上がりとは異なります。仕上げ材は見本帳・サンプルでご確認ください。</p></div>`;
    const img = area.querySelector('img');
    img.decode().catch(() => {}).then(() => window.print());
  }

  // ---------- 操作 ----------
  let bound = false;
  function bind() {
    if (bound) return;
    bound = true;
    const root = $('#pers'), panel = $('#pers-panel'), cv = $('#pers-cv');
    const mark = (sel, attr, v) => root.querySelectorAll(`${sel} button`).forEach((b) => b.classList.toggle('on', b.dataset[attr] === v));

    $('#pers-room').addEventListener('change', (ev) => { app().st.persRoom = ev.target.value; app().st.sel = null; NZ.renderPers(); });
    root.addEventListener('click', (ev) => {
      const t = ev.target.closest('button');
      if (!t || !scene) return;
      if (t.dataset.pv) { view.preset = t.dataset.pv; view.cam = presetCam(scene, view.preset, 1.5); mark('#pers-views', 'pv', view.preset); redraw(); }
      else if (t.dataset.pt) {
        view.night = t.dataset.pt === 'night';
        mark('#pers-time', 'pt', t.dataset.pt);
        rebuild();
        if (view.night && !scene.fixtureLights) app().toast('右の「照明」で器具を選ぶと、明かりが入ります');
      } else if (t.dataset.pa === 'png') savePNG();
      else if (t.dataset.pa === 'print') print();
      else if (t.dataset.color) { const k = t.parentElement.dataset.k; change(k, 'color', t.dataset.color); renderPanel(); rebuild(); }
      else if (t.id === 'pers-apply') applyAll();
    });
    panel.addEventListener('change', (ev) => {
      const t = ev.target;
      if (t.id === 'pers-furniture') { view.furniture = t.checked; rebuild(); return; }
      if (t.type === 'color') { change(t.parentElement.dataset.k, 'color', t.value); renderPanel(); rebuild(); return; }
      const key = t.dataset.k || t.parentElement.dataset.k, f = t.dataset.f;
      if (!key || !f) return;
      const v = t.type === 'checkbox' ? (t.checked ? 1 : 0) : key === 'lights' && f !== 'tone' && f !== 'maker' && f !== 'code' ? +t.value : t.value.trim();
      change(key, f, v);
      // 品番の入力では欄を作り直さない(次の欄へのタップが消えないように)
      if (f !== 'maker' && f !== 'code') { renderPanel(); rebuild(); }
    });
    panel.addEventListener('toggle', (ev) => { const d = ev.target; if (d.dataset.sec) view.open[d.open ? 'add' : 'delete'](d.dataset.sec); }, true);

    // ドラッグで向き、2本指・ホイールで前後
    const pts = new Map();
    let pinch = 0;
    const zoom = (k) => { view.cam.dist = Math.max(0.4, Math.min(40, view.cam.dist * k)); redraw(); };
    cv.addEventListener('pointerdown', (ev) => { cv.setPointerCapture(ev.pointerId); pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY }); pinch = 0; });
    cv.addEventListener('pointermove', (ev) => {
      const p = pts.get(ev.pointerId);
      if (!p || !view.cam) return;
      const dx = ev.clientX - p.x, dy = ev.clientY - p.y;
      p.x = ev.clientX; p.y = ev.clientY;
      if (pts.size >= 2) {
        const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch && d) zoom(pinch / d);
        pinch = d;
        return;
      }
      view.cam.yaw -= dx * 0.006;
      view.cam.pitch = Math.max(-0.15, Math.min(1.45, view.cam.pitch + dy * 0.004));
      redraw();
    });
    const end = (ev) => { pts.delete(ev.pointerId); pinch = 0; };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('wheel', (ev) => { ev.preventDefault(); if (view.cam) zoom(Math.exp(ev.deltaY * 0.0015)); }, { passive: false });
    cv.addEventListener('webglcontextlost', (ev) => { ev.preventDefault(); renderer = null; });
    cv.addEventListener('webglcontextrestored', () => { if (app().st.view === 'pers') NZ.renderPers(); });
    window.addEventListener('resize', () => { if (app().st.view === 'pers') redraw(); });
  }
})();
