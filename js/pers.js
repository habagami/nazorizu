// パースの画面: 部屋を選び、仕上げ・カーテン・照明を決める。画像の保存と印刷
// 指定は図面データの pers.rooms[室名のid] に保存し、仕上表・見積(estimate.js)も同じものを使う
(function () {
  const NZ = window.NZ;
  const $ = (s) => document.querySelector(s);
  const esc = NZ.esc;
  const M = NZ.PERS_MATERIALS;

  const view = { preset: 'corner', night: false, furniture: true, face: 'all', cam: null, roomKey: null, open: new Set(['floor', 'wall']) };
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
    for (const f of (P().floors || []).filter((x) => x.type !== 'balcony')) {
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
      sill: Object.assign({ color: NZ.PERS_SILL }, s.sill),
      built: s.built || {},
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
    // 壁: 全部まとめて、または面ごと
    if (view.face !== 'all' && !faces.some((f) => f.key === view.face)) view.face = 'all';
    const chips = `<div class="pers-faces" role="group" aria-label="色を変える壁">${[['all', '全部']].concat(faces.map((f) => [f.key, f.key + '面'])).map(([k, l]) => `<button type="button" data-face="${k}" class="${view.face === k ? 'on' : ''}">${l}${s.faces[k] ? ' ●' : ''}</button>`).join('')}</div>`;
    let wallBody;
    if (view.face === 'all') {
      wallBody = surface('wall', 'wall', s.wall) + (Object.keys(s.faces).length ? '<span class="note">●の面は、別に指定した色のままです。</span>' : '');
    } else {
      const own = s.faces[view.face], v = own || s.wall, key = 'faces.' + view.face, dir = faces.find((f) => f.key === view.face).dir;
      wallBody = `<b>${view.face}面(${dir})だけの色</b>${patternSelect(key, 'wall', v.pattern)}${swatches(key, M.wall[v.pattern].colors, v.color)}${product(key, own)}` +
        (own ? `<button type="button" class="pers-wide" data-reset="${view.face}">ほかの壁と同じに戻す</button>` : '<span class="note">今はほかの壁と同じです。色を選ぶと、この面だけ変わります。</span>');
    }
    // 作り付けの家具・設備
    const builtList = NZ.persBuilt(P(), room);
    const builtRows = builtList.length ? builtList.map((x) => {
      const v = s.built[x.id] || {}, key = 'built.' + x.id;
      const name = x.label || (NZ.FIXTURE_TYPES[x.type] || {}).label || x.type;
      return `<b>${esc(name)}(幅 ${Math.round(x.w)})</b>${swatches(key, NZ.PERS_BUILT_COLORS, v.color || (['kitchen', 'vanity', 'wallcab'].includes(x.type) ? '#f4f2ee' : '#b98a58'))}${product(key, v)}`;
    }).join('') : '<span class="note">この部屋には作り付けの家具・設備がありません。平面図の「家具」「設備」で置くと選べます。</span>';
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
      section('wall', '壁(面ごとに変えられます)', Object.keys(s.faces).length ? Object.keys(s.faces).sort().join('・') + '面は別の色' : colorName(wallColors, s.wall.color), chips + wallBody) +
      section('ceil', '天井', colorName(M.wall[s.ceil.pattern].colors, s.ceil.color), surface('ceil', 'wall', s.ceil)) +
      section('trim', '巾木・建具・敷居の色', '', `<b>巾木</b>${swatches('base', M.trim, s.base.color)}${product('base', s.base)}<b>建具(戸・枠)</b>${swatches('door', M.trim, s.door.color)}${product('door', s.door)}<b>扉・戸の下の敷居(床の境目)</b>${swatches('sill', M.trim, s.sill.color)}${product('sill', s.sill)}`) +
      section('built', '作り付け家具の色', builtList.length ? `${builtList.length}点` : 'なし', builtRows) +
      section('curtain', 'カーテン', wins.length ? `窓 ${wins.length}` : '窓なし', curtainRows) +
      section('light', '照明', lightNote || 'なし', `${count('down', [0, 1, 2, 3, 4, 6, 8, 9, 12, 16])}${check('ceiling')}${count('pendant', [0, 1, 2, 3])}${check('indirect')}
        <label class="pers-check">光の色<select data-k="lights" data-f="tone">${[['warm', '電球色'], ['neutral', '温白色'], ['day', '昼白色']].map(([v, l]) => `<option value="${v}" ${(L.tone || 'warm') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>${+L.indirect ? `<label class="pers-check">間接照明の位置<select data-k="lights" data-f="side">${faces.map((f) => `<option value="${f.key}" ${(L.side || 'A') === f.key ? 'selected' : ''}>${f.key}面の天井ぎわ</option>`).join('')}</select></label>` : ''}${lightPlan(room, L)}${product('lights', L)}`) +
      `<label class="pers-check"><input type="checkbox" id="pers-furniture" ${view.furniture ? 'checked' : ''}>家具・設備を表示</label>` +
      (rooms().length > 1 ? '<button type="button" class="pers-wide" id="pers-apply">床・壁・天井・色を全部の部屋にも使う</button>' : '');
    box.scrollTop = top;
  }

  // 照明の位置を決める見取り図(上が A面)。丸を指で動かす
  const LIGHT_MARK = { down: 'ダウンライト', ceiling: 'シーリング', pendant: 'ペンダント' };
  function lightPlan(room, L) {
    const pos = NZ.persLightPos(P(), room, L);
    if (!(pos.down.length + pos.ceiling.length + pos.pendant.length)) return '';
    const b = NZ.elevFaces(P(), room).bounds, W = b.x1 - b.x0, D = b.y1 - b.y0;
    const u = Math.max(W, D) / 100, m = u * 9;
    const inside = (P().fixtures || []).filter((f) => !f.detected && f.x > b.x0 && f.x < b.x1 && f.y > b.y0 && f.y < b.y1);
    const furn = inside.map((f) => `<rect class="f" x="${f.x - f.w / 2}" y="${f.y - f.d / 2}" width="${f.w}" height="${f.d}" transform="rotate(${+f.rot || 0} ${f.x} ${f.y})"/>`).join('');
    const names = [['A', b.x0 + W / 2, b.y0 - u * 3], ['B', b.x1 + u * 4.5, b.y0 + D / 2], ['C', b.x0 + W / 2, b.y1 + u * 7], ['D', b.x0 - u * 4.5, b.y0 + D / 2]]
      .map(([t, x, y]) => `<text x="${x}" y="${y}" font-size="${u * 6}">${t}</text>`).join('');
    const r = { ceiling: u * 5, down: u * 2.6, pendant: u * 3.4 };
    const dots = Object.keys(r).map((k) => pos[k].map((q, i) => `<g class="dot ${k}" data-t="${k}" data-i="${i}" transform="translate(${q[0]} ${q[1]})"><circle class="hit" r="${u * 6.5}"/><circle class="mk" r="${r[k]}" stroke-width="${u * 0.8}"/></g>`).join('')).join('');
    return `<div class="pers-lp"><b>照明の位置(丸を指で動かします)</b>
      <svg viewBox="${b.x0 - m} ${b.y0 - m} ${W + 2 * m} ${D + 2 * m}" data-b="${b.x0},${b.y0},${b.x1},${b.y1}"><rect class="room" x="${b.x0}" y="${b.y0}" width="${W}" height="${D}" stroke-width="${u}"/>${furn}${names}${dots}</svg>
      <div class="note pers-lp-info">${Object.keys(r).filter((k) => pos[k].length).map((k) => `<i class="${k}"></i>${LIGHT_MARK[k]}`).join('')}</div>
      ${L.pos ? '<button type="button" class="pers-wide" data-lauto="1">自動の配置に戻す</button>' : ''}</div>`;
  }

  function bindLightPlan(panel) {
    let drag = null;
    const toPlan = (svg, ev) => { const q = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(svg.getScreenCTM().inverse()); return [q.x, q.y]; };
    panel.addEventListener('pointerdown', (ev) => {
      const g = ev.target.closest('.pers-lp g.dot');
      if (!g) return;
      ev.preventDefault();
      const svg = g.ownerSVGElement;
      svg.setPointerCapture(ev.pointerId);
      drag = { g, svg, id: ev.pointerId, b: svg.dataset.b.split(',').map(Number), q: null };
    });
    panel.addEventListener('pointermove', (ev) => {
      if (!drag || ev.pointerId !== drag.id) return;
      const [x0, y0, x1, y1] = drag.b, q = toPlan(drag.svg, ev);
      // 壁の面から 100mm より内側、50mm きざみ
      const snap = (v, lo, hi) => Math.max(lo + 100, Math.min(hi - 100, lo + Math.round((v - lo) / 50) * 50));
      drag.q = [snap(q[0], x0, x1), snap(q[1], y0, y1)];
      drag.g.setAttribute('transform', `translate(${drag.q[0]} ${drag.q[1]})`);
      panel.querySelector('.pers-lp-info').textContent = `A面から ${Math.round(drag.q[1] - y0)} / D面から ${Math.round(drag.q[0] - x0)} mm`;
    });
    const up = (ev) => {
      if (!drag || ev.pointerId !== drag.id) return;
      const d = drag, room = current();
      drag = null;
      if (!d.q || !room) return;
      const s = store(room), [x0, y0, x1, y1] = d.b, k = d.g.dataset.t;
      const list = NZ.persLightPos(P(), room, specOf(room).lights)[k];
      list[+d.g.dataset.i] = d.q;
      s.lights = s.lights || {};
      s.lights.pos = Object.assign({}, s.lights.pos, { [k]: list.map(([x, y]) => [(x - x0) / (x1 - x0), (y - y0) / (y1 - y0)]) });
      app().commitData();
      renderPanel();
      rebuild();
    };
    panel.addEventListener('pointerup', up);
    panel.addEventListener('pointercancel', up);
  }

  // key = 'floor' | 'wall' | 'faces.A' | 'curtains.<窓>' | 'built.<家具>' | 'lights' …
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
    } else if (head === 'built') {
      s.built = s.built || {};
      s.built[sub] = Object.assign(s.built[sub] || {}, { [field]: value });
    } else if (head === 'lights') {
      s.lights = Object.assign(s.lights || {}, { [field]: value });
    } else {
      const cur = Object.assign(s[head] || {}, head === 'base' || head === 'door' || head === 'sill' ? {} : { pattern: spec[head].pattern, color: spec[head].color });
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
      for (const k of ['floor', 'wall', 'ceil', 'base', 'door', 'sill']) s[k] = Object.assign({}, spec[k], src[k]);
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
    rows.push(['敷居', colorName(M.trim, s.sill.color), NZ.persProduct(s.sill)]);
    for (const x of NZ.persBuilt(P(), room)) {
      const v = s.built[x.id];
      if (v) rows.push([x.label || (NZ.FIXTURE_TYPES[x.type] || {}).label || x.type, v.color ? colorName(NZ.PERS_BUILT_COLORS, v.color) : '標準', NZ.persProduct(v)]);
    }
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

    $('#pers-room').addEventListener('change', (ev) => { view.face = 'all'; app().st.persRoom = ev.target.value; app().st.sel = null; NZ.renderPers(); });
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
      else if (t.dataset.face) {
        view.face = t.dataset.face;
        // 選んだ面が正面に見える向きにする
        view.preset = view.face === 'all' ? 'corner' : view.face;
        view.cam = presetCam(scene, view.preset, 1.5);
        mark('#pers-views', 'pv', view.preset);
        renderPanel();
        redraw();
      } else if (t.dataset.reset) {
        const s = store(current());
        if (s.faces) delete s.faces[t.dataset.reset];
        app().commitData(); renderPanel(); rebuild();
      } else if (t.dataset.lauto) {
        const s = store(current());
        if (s.lights) delete s.lights.pos;
        app().commitData(); renderPanel(); rebuild();
      }
    });
    panel.addEventListener('change', (ev) => {
      const t = ev.target;
      if (t.id === 'pers-furniture') { view.furniture = t.checked; rebuild(); return; }
      if (t.type === 'color') { change(t.parentElement.dataset.k, 'color', t.value); renderPanel(); rebuild(); return; }
      const key = t.dataset.k || t.parentElement.dataset.k, f = t.dataset.f;
      if (!key || !f) return;
      const v = t.type === 'checkbox' ? (t.checked ? 1 : 0) : key === 'lights' && f !== 'tone' && f !== 'side' && f !== 'maker' && f !== 'code' ? +t.value : t.value.trim();
      change(key, f, v);
      // 品番の入力では欄を作り直さない(次の欄へのタップが消えないように)
      if (f !== 'maker' && f !== 'code') { renderPanel(); rebuild(); }
    });
    panel.addEventListener('toggle', (ev) => { const d = ev.target; if (d.dataset.sec) view.open[d.open ? 'add' : 'delete'](d.dataset.sec); }, true);

    bindLightPlan(panel);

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
