// 図面の描画 (SVG文字列を生成)
// 座標はすべて実寸 mm、y は下向き。注記(文字・寸法・線幅)は縮尺 S を掛けて「印刷時の紙面mm」になるようにする。
(function () {
  const NZ = (window.NZ = window.NZ || {});
  const r2 = (n) => Math.round(n * 100) / 100;
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  NZ.esc = esc;
  const FONT = "'Noto Sans JP','Hiragino Kaku Gothic ProN','Hiragino Sans',Meiryo,sans-serif";
  NZ.FONT = FONT;

  // ---------- 幾何 ----------
  function frame(w) {
    const dx = w.x2 - w.x1, dy = w.y2 - w.y1;
    const L = Math.hypot(dx, dy) || 1;
    const u = { x: dx / L, y: dy / L };
    // n は進行方向の右手側(画面座標 y下向き)
    const n = { x: -u.y, y: u.x };
    return { L, u, n };
  }
  NZ.wallFrame = frame;
  const sideSign = (v) => (v === 'left' ? -1 : 1);
  NZ.sideSign = sideSign;

  function wallOffset(w) {
    const t = w.thick || 0;
    return w.just === 'right' ? t / 2 : w.just === 'left' ? -t / 2 : 0;
  }
  NZ.wallOffset = wallOffset;

  // 内法入力の壁で、両端の接続壁に隠れる長さ
  NZ.wallInset = (w) => (w.innerMode ? [w.ext0 || 0, w.ext1 || 0] : [0, 0]);

  // 分割要素を始点からの距離に展開。内法入力の壁は始点側の壁の面から数える。
  // 合計が足りなければ残りを壁として追加
  function resolveSegments(w) {
    const { L } = frame(w);
    const [e0, e1] = NZ.wallInset(w);
    const end = Math.max(e0, L - e1);
    const out = [];
    if (e0 > 0.5) out.push({ type: 'wall', s0: 0, s1: e0, len: e0, auto: true, hidden: true });
    let s = e0;
    for (const g of w.segments || []) {
      if (s >= end - 0.01) break;
      const len = Math.min(Math.max(0, +g.len || 0), end - s);
      if (len <= 0) continue;
      out.push(Object.assign({}, g, { s0: s, s1: s + len, len }));
      s += len;
    }
    if (end - s > 0.5) out.push({ type: 'wall', s0: s, s1: end, len: end - s, auto: true });
    if (L - end > 0.5) out.push({ type: 'wall', s0: end, s1: L, len: L - end, auto: true, hidden: true });
    return out;
  }
  NZ.resolveSegments = resolveSegments;

  function P(w, fr, s, k) {
    return { x: w.x1 + fr.u.x * s + fr.n.x * k, y: w.y1 + fr.u.y * s + fr.n.y * k };
  }
  const pt = (p) => `${r2(p.x)},${r2(p.y)}`;
  const quad = (w, fr, s0, s1, k0, k1) =>
    `M${pt(P(w, fr, s0, k0))}L${pt(P(w, fr, s1, k0))}L${pt(P(w, fr, s1, k1))}L${pt(P(w, fr, s0, k1))}Z`;
  const line = (a, b, cls, extra = '') => `<line x1="${r2(a.x)}" y1="${r2(a.y)}" x2="${r2(b.x)}" y2="${r2(b.y)}" class="${cls}" ${extra}/>`;
  const poly = (pts, cls) => `<polyline points="${pts.map(pt).join(' ')}" class="${cls}"/>`;

  // 壁端部の延長量(他の壁と接続している端点は相手の厚さ/2だけ伸ばして角を閉じる)
  function endExtensions(p) {
    const ext = new Map();
    for (const w of p.walls) {
      let e0 = 0, e1 = 0;
      for (const o of p.walls) {
        if (o === w) continue;
        for (const q of [{ x: o.x1, y: o.y1 }, { x: o.x2, y: o.y2 }]) {
          if (Math.hypot(q.x - w.x1, q.y - w.y1) < 2) e0 = Math.max(e0, o.thick / 2);
          if (Math.hypot(q.x - w.x2, q.y - w.y2) < 2) e1 = Math.max(e1, o.thick / 2);
        }
      }
      // 内法で入れた壁の、まだ何もつながっていない端は、あとで壁をつなぐ分(壁厚の半分)を長さに持っているが、
      // 描くのは入れた寸法の所まで(寸法のない余りを出さない)。壁がつながれば角まで伸びる
      if (w.innerMode && w.assumeCorner && NZ.wallEndExt) {
        const r = NZ.wallEndExt(p.walls, w);
        if (!r.c0 && !e0) e0 = -r.e0;
        if (!r.c1 && !e1) e1 = -r.e1;
      }
      ext.set(w.id, [e0, e1]);
    }
    trimOvershoot(p.walls, ext);
    return ext;
  }
  // 壁の端が、突き当たる壁の向こう側の面より先に出るとき(300mmまで)は、その面で止めて描く
  // (端の位置や入力した寸法は変えない。ext がマイナスなら、その分だけ短く描く)
  function trimOvershoot(walls, ext) {
    for (const w of walls) {
      const fr = frame(w), off = wallOffset(w);
      const e = ext.get(w.id);
      for (const k of [0, 1]) {
        const v = k ? fr.u : { x: -fr.u.x, y: -fr.u.y }; // この端から外へ向かう向き
        const end = k ? { x: w.x2, y: w.y2 } : { x: w.x1, y: w.y1 };
        let cut = null;
        for (const o of walls) {
          if (o === w) continue;
          const fo = frame(o);
          const den = v.x * fo.n.x + v.y * fo.n.y;
          if (Math.abs(den) < 0.5) continue; // 平行に近い壁は対象外
          const rel = { x: end.x + fr.n.x * off - o.x1, y: end.y + fr.n.y * off - o.y1 };
          const c0 = rel.x * fo.n.x + rel.y * fo.n.y, oo = wallOffset(o);
          const far = (oo + (den > 0 ? o.thick / 2 : -o.thick / 2) - c0) / den; // 端から向こう側の面まで(マイナス=はみ出し)
          const over = e[k] - far;
          if (over <= 0.5 || far < -300 || far > e[k]) continue;
          // はみ出した位置が、相手の壁の長さの範囲にある
          const along = rel.x * fo.u.x + rel.y * fo.u.y + far * (v.x * fo.u.x + v.y * fo.u.y);
          const oe = ext.get(o.id);
          if (along < -Math.max(oe[0], 0) - w.thick / 2 || along > fo.L + Math.max(oe[1], 0) + w.thick / 2) continue;
          if (fr.L + far < w.thick) continue; // 壁そのものが消えるような切り方はしない
          if (cut === null || far > cut) cut = far;
        }
        if (cut !== null) e[k] = cut;
      }
    }
  }

  // ---------- 寸法線 ----------
  function dimLine(p1, p2, d, text, S, cls = 'nz-dim') {
    const dx = p2.x - p1.x, dy = p2.y - p1.y;
    const L = Math.hypot(dx, dy);
    if (L < 1) return '';
    const u = { x: dx / L, y: dy / L };
    const nn = { x: -u.y, y: u.x };
    const sg = d >= 0 ? 1 : -1;
    const a = { x: p1.x + nn.x * d, y: p1.y + nn.y * d };
    const b = { x: p2.x + nn.x * d, y: p2.y + nn.y * d };
    const gap = 1 * S, over = 1.2 * S;
    let s = '';
    if (Math.abs(d) > gap) {
      const e1 = { x: p1.x + nn.x * sg * gap, y: p1.y + nn.y * sg * gap };
      const e2 = { x: p2.x + nn.x * sg * gap, y: p2.y + nn.y * sg * gap };
      s += line(e1, { x: a.x + nn.x * sg * over, y: a.y + nn.y * sg * over }, cls + '-ext');
      s += line(e2, { x: b.x + nn.x * sg * over, y: b.y + nn.y * sg * over }, cls + '-ext');
    }
    s += line(a, b, cls + '-line');
    const tk = { x: ((u.x + nn.x) / Math.SQRT2) * 1.1 * S, y: ((u.y + nn.y) / Math.SQRT2) * 1.1 * S };
    for (const c of [a, b]) s += line({ x: c.x - tk.x, y: c.y - tk.y }, { x: c.x + tk.x, y: c.y + tk.y }, cls + '-tick');
    let ang = (Math.atan2(u.y, u.x) * 180) / Math.PI;
    if (ang > 90.01 || ang <= -89.99) ang += 180;
    const rad = (ang * Math.PI) / 180;
    const up = { x: Math.sin(rad), y: -Math.cos(rad) };
    const m = { x: (a.x + b.x) / 2 + up.x * 0.7 * S, y: (a.y + b.y) / 2 + up.y * 0.7 * S };
    s += `<text x="${r2(m.x)}" y="${r2(m.y)}" transform="rotate(${r2(ang)} ${r2(m.x)} ${r2(m.y)})" class="${cls}-text" font-size="${r2(2.5 * S)}">${esc(text)}</text>`;
    return s;
  }
  NZ.dimLine = dimLine;
  // 図面の文字の大きさ(表示の「文字の大きさ」)。用紙で見る・印刷にも同じ倍率をかける
  NZ.textScale = (p) => Math.min(2, Math.max(0.4, +(p && p.meta && p.meta.textScale) || 1));
  NZ.fmtLen = (v) => String(Math.round(v));

  // ---------- 建具記号 ----------
  function openingSymbol(w, fr, g, off, S) {
    const t = w.thick, len = g.len, sg = sideSign(g.side);
    const atStart = g.hinge !== 'end';
    const hs = atStart ? g.s0 : g.s1;
    const a = atStart ? 1 : -1; // 吊元から反対側への向き(u方向の符号)
    const kf = off + sg * t / 2; // 開く側の壁面
    let s = '';
    const leaf = (hsx, ax, wlen) => {
      const H = P(w, fr, hsx, kf);
      const pos = (th) => P(w, fr, hsx + ax * wlen * Math.cos(th), kf + sg * wlen * Math.sin(th));
      const arc = [];
      for (let i = 0; i <= 16; i++) arc.push(pos((Math.PI / 2) * (i / 16)));
      return line(H, pos(Math.PI / 2), 'nz-leaf') + poly(arc, 'nz-swing');
    };
    const jambs = () => line(P(w, fr, g.s0, off - t / 2), P(w, fr, g.s0, off + t / 2), 'nz-jamb') + line(P(w, fr, g.s1, off - t / 2), P(w, fr, g.s1, off + t / 2), 'nz-jamb');
    const panel = (sa, sb, kc, pt2) => `<path d="${quad(w, fr, Math.min(sa, sb), Math.max(sa, sb), kc - pt2 / 2, kc + pt2 / 2)}" class="nz-panel"/>`;
    const arrow = (sa, sb, k) => {
      const A = P(w, fr, sa, k), B = P(w, fr, sb, k);
      const dir = Math.sign(sb - sa) || 1;
      const h1 = P(w, fr, sb - dir * 1.2 * S, k + 0.6 * S), h2 = P(w, fr, sb - dir * 1.2 * S, k - 0.6 * S);
      return line(A, B, 'nz-arrow') + poly([h1, B, h2], 'nz-arrow');
    };
    const ptk = Math.min(40, t * 0.3);
    // 敷居・沓摺(開口部の床の見切り材)
    const sill = () => `<path d="${quad(w, fr, g.s0, g.s1, off - t / 2, off + t / 2)}" class="nz-sill"/>`;
    // 敷居の有無(指定がなければ建具ごとの標準。扉・引き戸は「あり」)
    const hasSill = g.sill === undefined ? !!(NZ.SEG_TYPES[g.type] || {}).sillDef : g.sill;
    const rail = (sa, sb, k) => line(P(w, fr, sa, k), P(w, fr, sb, k), 'nz-rail');
    if (hasSill && ['door', 'door2', 'oyako', 'pocket', 'folding', 'folding2', 'sliding', 'sliding2', 'fusuma', 'shoji'].includes(g.type)) s += sill();
    switch (g.type) {
      case 'door':
        s += leaf(hs, a, len);
        break;
      case 'oyako': {
        const big = len * 2 / 3;
        s += leaf(hs, a, big) + leaf(atStart ? g.s1 : g.s0, -a, len - big);
        break;
      }
      case 'door2':
        s += leaf(g.s0, 1, len / 2) + leaf(g.s1, -1, len / 2);
        break;
      case 'entrance': {
        // 玄関ドア: 厚みのある扉+沓摺
        s += sill();
        const H = P(w, fr, hs, kf);
        const tip = P(w, fr, hs, kf + sg * len);
        const dt = 45;
        s += `<path d="${quad(w, fr, Math.min(hs, hs + a * dt), Math.max(hs, hs + a * dt), kf, kf + sg * len)}" class="nz-panel"/>`;
        const arc = [];
        for (let i = 0; i <= 16; i++) { const th = (Math.PI / 2) * (i / 16); arc.push(P(w, fr, hs + a * len * Math.cos(th), kf + sg * len * Math.sin(th))); }
        s += poly(arc, 'nz-swing') + line(H, tip, 'nz-leaf');
        break;
      }
      case 'sliding': {
        // 片引き: 戸は開口の前面、引込み側の壁に重なる
        const kc = off + sg * (t / 2 + ptk * 0.6);
        // レールは、閉じた位置から引き込んだ位置まで
        if (hasSill) s += rail(atStart ? g.s0 - len : g.s0, atStart ? g.s1 : g.s1 + len, kc);
        s += panel(g.s0 - 20, g.s1 + 20, kc, ptk);
        const toward = atStart ? -1 : 1;
        const mid = (g.s0 + g.s1) / 2;
        s += arrow(mid - toward * len * 0.2, mid + toward * len * 0.25, off - sg * (t / 2 + 1.6 * S));
        break;
      }
      case 'sliding2':
      case 'fusuma':
      case 'shoji': {
        // 引違い(2〜4枚)。4枚は外側2枚と内側2枚で別レール
        const n = Math.max(2, +g.panels || 2);
        const tracks = n === 4 ? [0, 1, 1, 0] : Array.from({ length: n }, (_, i) => i % 2);
        const thin = g.type !== 'sliding2';
        const pk = thin ? Math.min(30, t * 0.22) : ptk;
        const kt = t * (thin ? 0.13 : 0.17);
        if (hasSill) for (const k of [-kt, kt]) s += rail(g.s0, g.s1, off + k);
        const pw = len / n, ov = Math.min(40, pw * 0.08);
        for (let i = 0; i < n; i++) {
          const sa = Math.max(g.s0 - 15, g.s0 + i * pw - ov / 2), sb = Math.min(g.s1 + 15, g.s0 + (i + 1) * pw + ov / 2);
          const kc = off + (tracks[i] ? kt : -kt);
          s += panel(sa, sb, kc, pk);
          if (g.type === 'shoji') s += line(P(w, fr, sa, kc), P(w, fr, sb, kc), 'nz-glass');
        }
        break;
      }
      case 'pocket': {
        // 引込み戸: 開いた状態(戸袋内)を破線、閉じた位置を実線
        const toward = atStart ? -1 : 1;
        s += panel(g.s0, g.s1, off, ptk);
        const ps = toward < 0 ? g.s0 - len : g.s1, pe = toward < 0 ? g.s0 : g.s1 + len;
        s += `<path d="${quad(w, fr, ps, pe, off - ptk / 2, off + ptk / 2)}" class="nz-panel nz-dashed"/>`;
        s += arrow((g.s0 + g.s1) / 2, (g.s0 + g.s1) / 2 + toward * len * 0.35, off + 1.8 * S);
        break;
      }
      case 'folding':
      case 'folding2': {
        // 折れ戸: 枚数分の扉を60°に折った状態でジグザグに描く
        const n = Math.max(2, +g.panels || (g.type === 'folding' ? 2 : 4));
        const l = len / n;
        const fold = (hsx, ax, cnt) => {
          const pts = [];
          for (let i = 0; i <= cnt; i++) pts.push(P(w, fr, hsx + ax * i * l * 0.5, kf + (i % 2 ? sg * l * 0.866 : 0)));
          return poly(pts, 'nz-leaf');
        };
        s += g.type === 'folding' ? fold(hs, a, n) : fold(g.s0, 1, Math.ceil(n / 2)) + fold(g.s1, -1, Math.floor(n / 2));
        break;
      }
      case 'window':
      case 'windowFixed': {
        s += line(P(w, fr, g.s0, off - t / 2), P(w, fr, g.s1, off - t / 2), 'nz-win');
        s += line(P(w, fr, g.s0, off + t / 2), P(w, fr, g.s1, off + t / 2), 'nz-win');
        s += line(P(w, fr, g.s0, off - t * 0.08), P(w, fr, g.s1, off - t * 0.08), 'nz-glass');
        s += line(P(w, fr, g.s0, off + t * 0.08), P(w, fr, g.s1, off + t * 0.08), 'nz-glass');
        if (g.type === 'windowFixed') s += line(P(w, fr, g.s0, off), P(w, fr, g.s1, off), 'nz-glass');
        break;
      }
      case 'windowSliding': {
        // 引違いサッシ: 窓枠(両面の線)の中に、2本のレールでガラス戸を少し重ねて描く
        s += line(P(w, fr, g.s0, off - t / 2), P(w, fr, g.s1, off - t / 2), 'nz-win');
        s += line(P(w, fr, g.s0, off + t / 2), P(w, fr, g.s1, off + t / 2), 'nz-win');
        if (g.sill) s += sill();
        const n = Math.max(2, +g.panels || 2);
        const tracks = n === 4 ? [0, 1, 1, 0] : Array.from({ length: n }, (_, i) => i % 2);
        const kt = t * 0.14, pw = len / n, ov = Math.min(60, pw * 0.06);
        for (let i = 0; i < n; i++) {
          const sa = Math.max(g.s0, g.s0 + i * pw - ov / 2), sb = Math.min(g.s1, g.s0 + (i + 1) * pw + ov / 2);
          const kc = off + (tracks[i] ? kt : -kt);
          s += line(P(w, fr, sa, kc), P(w, fr, sb, kc), 'nz-win');
          s += line(P(w, fr, sa, kc - t * 0.04), P(w, fr, sb, kc - t * 0.04), 'nz-glass');
        }
        break;
      }
      case 'windowSash': {
        s += line(P(w, fr, g.s0, off - t / 2), P(w, fr, g.s1, off - t / 2), 'nz-win');
        s += line(P(w, fr, g.s0, off + t / 2), P(w, fr, g.s1, off + t / 2), 'nz-win');
        if (g.sill) s += sill();
        const hs = g.hinge !== 'end' ? g.s0 : g.s1;
        const a = g.hinge !== 'end' ? 1 : -1;
        const H = P(w, fr, hs, off + sg * t / 2);
        const pos = (th) => P(w, fr, hs + a * len * Math.cos(th), off + sg * t / 2 + len * Math.sin(th));
        const arc = [];
        for (let i = 0; i <= 16; i++) arc.push(pos((Math.PI / 2) * (i / 16)));
        s += line(H, pos(Math.PI / 2), 'nz-leaf') + poly(arc, 'nz-swing');
        break;
      }
      case 'opening':
        if (g.sill) s += sill();
        s += line(P(w, fr, g.s0, off - t / 2), P(w, fr, g.s1, off - t / 2), 'nz-open');
        s += line(P(w, fr, g.s0, off + t / 2), P(w, fr, g.s1, off + t / 2), 'nz-open');
        break;
    }
    return s + jambs();
  }

  // ---------- 設備 ----------
  function fixtureSymbol(f, S) {
    const w = f.w, d = f.d, x0 = -w / 2, y0 = -d / 2;
    const cat = NZ.fixtureCat(f.type);
    // 置き家具は細線、吊戸棚は破線
    const base = cat === 'loose' ? 'nz-fx-loose' : f.type === 'wallcab' ? 'nz-fx nz-fx-hidden' : 'nz-fx';
    const inner = cat === 'loose' ? 'nz-fx-loose-in' : f.type === 'wallcab' ? 'nz-fx-in nz-fx-hidden' : 'nz-fx-in';
    const rect = (x, y, ww, hh, cls, rx = 0) => `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(ww)}" height="${r2(hh)}" ${rx ? `rx="${r2(rx)}"` : ''} class="${cls}"/>`;
    let s = f.shape === 'round' ? `<ellipse cx="0" cy="0" rx="${r2(w / 2)}" ry="${r2(d / 2)}" class="${base}"/>` : rect(x0, y0, w, d, base);
    switch (f.type) {
      case 'chair':
        s = rect(x0, y0 + d * 0.15, w, d * 0.85, base, 30) + rect(x0, y0, w, d * 0.15, base, 20);
        break;
      case 'sofa': {
        const bk = Math.min(220, d * 0.25), arm = Math.min(200, w * 0.12);
        s += rect(x0, y0, w, bk, inner) + rect(x0, y0 + bk, arm, d - bk, inner) + rect(-x0 - arm, y0 + bk, arm, d - bk, inner);
        const seats = Math.max(1, Math.round((w - 2 * arm) / 650));
        for (let i = 1; i < seats; i++) { const x = x0 + arm + ((w - 2 * arm) * i) / seats; s += line({ x, y: y0 + bk }, { x, y: -y0 }, inner); }
        break;
      }
      case 'bed': {
        const pil = Math.min(350, d * 0.17);
        const np = w >= 1200 ? 2 : 1, pw = (w - 120) / np;
        for (let i = 0; i < np; i++) s += rect(x0 + 60 + i * pw + 20, y0 + 60, pw - 40, pil - 60, inner, 40);
        s += line({ x: x0, y: y0 + d * 0.3 }, { x: -x0, y: y0 + d * 0.3 }, inner);
        s += `<path d="M${r2(-x0)},${r2(y0 + d * 0.3)} L${r2(-x0 - w * 0.3)},${r2(y0 + d * 0.45)}" class="${inner}"/>`;
        break;
      }
      case 'desk':
        s += line({ x: x0, y: y0 + d * 0.12 }, { x: -x0, y: y0 + d * 0.12 }, inner);
        break;
      case 'tvboard':
        s += rect(-w * 0.35, y0 + d * 0.2, w * 0.7, d * 0.12, inner);
        break;
      case 'shelf': {
        // 造作棚: 棚板を示す斜線
        s += line({ x: x0, y: -y0 }, { x: -x0, y: y0 }, inner);
        break;
      }
      case 'counter':
        s += line({ x: x0, y: -y0 - 30 }, { x: -x0, y: -y0 - 30 }, inner);
        break;
      case 'wallcab':
      case 'shoebox':
        s += line({ x: x0, y: y0 }, { x: -x0, y: -y0 }, inner) + line({ x: -x0, y: y0 }, { x: x0, y: -y0 }, inner);
        break;
      case 'kitchen': {
        const sw = Math.min(800, w * 0.3), sd = d * 0.55;
        s += `<rect x="${r2(-w * 0.18 - sw / 2)}" y="${r2(y0 + d * 0.2)}" width="${r2(sw)}" height="${r2(sd)}" rx="40" class="nz-fx-in"/>`;
        const cx = w * 0.28, r = Math.min(110, d * 0.16);
        s += `<circle cx="${r2(cx - r * 1.3)}" cy="${r2(y0 + d * 0.62)}" r="${r2(r)}" class="nz-fx-in"/><circle cx="${r2(cx + r * 1.3)}" cy="${r2(y0 + d * 0.62)}" r="${r2(r)}" class="nz-fx-in"/><circle cx="${r2(cx)}" cy="${r2(y0 + d * 0.3)}" r="${r2(r * 0.8)}" class="nz-fx-in"/>`;
        break;
      }
      case 'bath': {
        const m = 50;
        const tubD = Math.min(d * 0.45, 800);
        s += `<rect x="${r2(x0 + m)}" y="${r2(y0 + m)}" width="${r2(w - 2 * m)}" height="${r2(tubD)}" rx="120" class="nz-fx-in"/>`;
        s += `<circle cx="0" cy="${r2(y0 + d * 0.78)}" r="40" class="nz-fx-in"/>`;
        break;
      }
      case 'toilet': {
        // タンクの位置(奥・左・右・手前・なし)で、便器の形を組み立てる
        let pos = NZ.fixtureOpt(f, 'tank');
        const tl0 = +NZ.fixtureOpt(f, 'tankLen') || 220;
        // 位置は「図面の上・下・左・右」で指定する。便器の向き(回転)を打ち消して、便器の中の向きに直す
        const rot = ((f.rot || 0) * Math.PI) / 180, co = Math.cos(rot), si = Math.sin(rot);
        const toLoc = (dx, dy) => ({ x: dx * co + dy * si, y: -dx * si + dy * co });
        const DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
        const CORN = { ul: [-1, -1], ur: [1, -1], dl: [-1, 1], dr: [1, 1] };
        let tri = null;
        if (DIRS[pos]) { const l = toLoc(...DIRS[pos]); pos = Math.abs(l.y) >= Math.abs(l.x) ? (l.y < 0 ? 'back' : 'front') : (l.x < 0 ? 'left' : 'right'); }
        else if (CORN[pos]) { const l = toLoc(...CORN[pos]); tri = [l.x < 0 ? -1 : 1, l.y < 0 ? -1 : 1]; }
        else if (pos === 'cornerR') tri = [1, -1];
        else if (pos === 'cornerL') tri = [-1, -1];
        if (pos === 'free') {
          const o = (k) => +NZ.fixtureOpt(f, k) || 0, deg = f.rot || 0;
          const ta = toLoc(o('tkX'), o('tkY')), tw = o('tkW'), tl = o('tkL');
          let tkS = '';
          if (tw > 0 && NZ.fixtureOpt(f, 'tkShape') === 'tri') tkS = `<polygon points="0,0 ${r2(tw)},0 0,${r2(tw)}" transform="translate(${r2(ta.x)} ${r2(ta.y)}) rotate(${r2(o('tkAng') - deg)})" class="nz-fx"/>`;
          else if (tw > 0 && tl > 0) tkS = `<rect x="${r2(-tw / 2)}" y="${r2(-tl / 2)}" width="${r2(tw)}" height="${r2(tl)}" rx="30" transform="translate(${r2(ta.x)} ${r2(ta.y)}) rotate(${r2(o('tkAng') - deg)})" class="nz-fx"/>`;
          const ba = toLoc(o('bwX'), o('bwY')), bW = Math.max(50, o('bwW')), bL = Math.max(50, o('bwL'));
          s = tkS + `<g transform="translate(${r2(ba.x)} ${r2(ba.y)}) rotate(${r2(o('bwAng') - deg)})"><ellipse cx="0" cy="0" rx="${r2(bW / 2)}" ry="${r2(bL / 2)}" class="nz-fx"/><ellipse cx="0" cy="${r2(bL * 0.04)}" rx="${r2(bW * 0.31)}" ry="${r2(bL * 0.33)}" class="nz-fx-in"/></g>`;
          break;
        }
        const side = pos === 'left' || pos === 'right', corner = !!tri;
        const tank = pos === 'none' || corner ? 0 : Math.min(tl0, (side ? w : d) * 0.45);
        // 便器を置く範囲(タンクを除いた残り)
        let bx0 = x0, by0 = y0, bw = w, bh = d, tk = '';
        if (pos === 'back') { by0 += tank; bh -= tank; tk = rect(x0, y0, w, tank, 'nz-fx', 30); }
        else if (pos === 'front') { bh -= tank; tk = rect(x0, y0 + d - tank, w, tank, 'nz-fx', 30); }
        else if (pos === 'left') { bx0 += tank; bw -= tank; tk = rect(x0, y0, tank, d, 'nz-fx', 30); }
        else if (pos === 'right') { bw -= tank; tk = rect(x0 + w - tank, y0, tank, d, 'nz-fx', 30); }
        if (corner) {
          // 部屋の角に置いたタンク: 直角二等辺三角形(直角の頂点が角)
          const L = +NZ.fixtureOpt(f, 'triLeg') || 330, vx = (tri[0] * w) / 2, vy = (tri[1] * d) / 2;
          tk = `<polygon points="${r2(vx)},${r2(vy)} ${r2(vx - tri[0] * L)},${r2(vy)} ${r2(vx)},${r2(vy - tri[1] * L)}" class="nz-fx"/>`;
          const sh0 = d * 0.14;
          if (tri[1] < 0) { by0 += sh0; bh -= sh0; } else bh -= sh0;
        }
        const bcx = bx0 + bw / 2, bcy = by0 + bh / 2;
        s = tk + `<ellipse cx="${r2(bcx)}" cy="${r2(bcy)}" rx="${r2(bw * 0.45)}" ry="${r2(bh * 0.5)}" class="nz-fx"/>`;
        s += `<ellipse cx="${r2(bcx)}" cy="${r2(bcy + (pos === 'front' ? -bh * 0.05 : bh * 0.05))}" rx="${r2(bw * 0.28)}" ry="${r2(bh * 0.32)}" class="nz-fx-in"/>`;
        break;
      }
      case 'sink': {
        // シンク: 天板の中にボウル(1つ・2つ)、水切りの台、水栓
        const dr = NZ.fixtureOpt(f, 'drain'), nb = +NZ.fixtureOpt(f, 'bowls') || 1, dw = dr === 'none' ? 0 : Math.min(w * 0.3, 450);
        const ix = x0 + (dr === 'left' ? dw : 0), iw = w - dw, m = Math.min(60, d * 0.1), bd = d * 0.62;
        if (dw) {
          const dx = dr === 'left' ? x0 : x0 + w - dw;
          s += line({ x: dr === 'left' ? x0 + dw : x0 + w - dw, y: y0 }, { x: dr === 'left' ? x0 + dw : x0 + w - dw, y: -y0 }, 'nz-fx-in');
          for (let k = 1; k < 5; k++) s += line({ x: dx + m, y: y0 + m + ((d - 2 * m) * k) / 5 }, { x: dx + dw - m, y: y0 + m + ((d - 2 * m) * k) / 5 }, 'nz-fx-in');
        }
        const bwid = (iw - m * (nb + 1)) / nb;
        for (let k = 0; k < nb; k++) s += rect(ix + m + k * (bwid + m), y0 + d - m - bd, bwid, bd, 'nz-fx-in', 60);
        s += `<circle cx="${r2(ix + iw / 2)}" cy="${r2(y0 + m + 25)}" r="22" class="nz-fx-in"/>`;
        break;
      }
      case 'stove': {
        // ガスコンロ: 口数ぶんの五徳
        const n = Math.max(1, Math.min(4, +NZ.fixtureOpt(f, 'burners') || 2));
        const pos = n === 1 ? [[0, 0]] : n === 2 ? [[-0.25, 0.05], [0.25, 0.05]] : n === 3 ? [[-0.25, 0.2], [0.25, 0.2], [0, -0.25]] : [[-0.25, -0.22], [0.25, -0.22], [-0.25, 0.22], [0.25, 0.22]];
        const r = Math.min(w * (n === 1 ? 0.3 : 0.17), d * (n >= 3 ? 0.17 : 0.28));
        for (const [px, py] of pos) s += `<circle cx="${r2(px * w)}" cy="${r2(py * d)}" r="${r2(r)}" class="nz-fx-in"/><circle cx="${r2(px * w)}" cy="${r2(py * d)}" r="${r2(r * 0.45)}" class="nz-fx-in"/>`;
        break;
      }
      case 'worktop':
        s += line({ x: x0, y: y0 + 50 }, { x: -x0, y: y0 + 50 }, 'nz-fx-in');
        break;
      case 'heater': {
        // 湯沸かし器: 本体と炎のしるし
        s += `<path d="M0,${r2(-d * 0.22)} C${r2(w * 0.16)},${r2(-d * 0.05)} ${r2(w * 0.12)},${r2(d * 0.2)} 0,${r2(d * 0.26)} C${r2(-w * 0.12)},${r2(d * 0.2)} ${r2(-w * 0.16)},${r2(-d * 0.05)} 0,${r2(-d * 0.22)}Z" class="nz-fx-in"/>`;
        break;
      }
      case 'bathtub': {
        const sh = NZ.fixtureOpt(f, 'tubShape'), m = Math.min(60, d * 0.1);
        if (sh === 'oval') s = `<ellipse cx="0" cy="0" rx="${r2(w / 2)}" ry="${r2(d / 2)}" class="nz-fx"/><ellipse cx="0" cy="0" rx="${r2(w / 2 - m)}" ry="${r2(d / 2 - m)}" class="nz-fx-in"/>`;
        else s = rect(x0, y0, w, d, 'nz-fx', sh === 'round' ? Math.min(d * 0.3, 200) : 0) + rect(x0 + m, y0 + m, w - 2 * m, d - 2 * m, 'nz-fx-in', sh === 'rect' ? 30 : Math.min(d * 0.28, 180));
        s += `<circle cx="${r2(x0 + m + 90)}" cy="0" r="28" class="nz-fx-in"/>`;
        break;
      }
      case 'vanity':
        s += `<ellipse cx="0" cy="${r2(d * 0.05)}" rx="${r2(w * 0.3)}" ry="${r2(d * 0.28)}" class="nz-fx-in"/>`;
        break;
      case 'washpan':
        s += `<rect x="${r2(x0 + 50)}" y="${r2(y0 + 50)}" width="${r2(w - 100)}" height="${r2(d - 100)}" rx="40" class="nz-fx-in"/><circle cx="${r2(w / 2 - 130)}" cy="${r2(d / 2 - 130)}" r="45" class="nz-fx-in"/>`;
        break;
      case 'storage':
        s += line({ x: x0, y: y0 }, { x: -x0, y: -y0 }, 'nz-fx-in') + line({ x: -x0, y: y0 }, { x: x0, y: -y0 }, 'nz-fx-in');
        break;
    }
    if (f.type === 'chair') return s;
    const lbl = f.label || (NZ.FIXTURE_TYPES[f.type] || {}).label || '';
    const sub = f.model ? f.model : `${Math.round(w)}×${Math.round(d)}`;
    const fs = Math.min(2.2 * S, d * 0.22, w * 0.18);
    s += `<g transform="rotate(${-(f.rot || 0)})"><text x="0" y="${r2(-fs * 0.1)}" class="nz-fx-text" font-size="${r2(fs)}">${esc(lbl)}</text>`;
    s += `<text x="0" y="${r2(fs * 1.05)}" class="nz-fx-text" font-size="${r2(fs * 0.75)}">${esc(sub)}</text></g>`;
    return s;
  }

  // ---------- 補助線(点線・破線・一点鎖線・実線、四角の枠) ----------
  NZ.LINE_STYLES = { dot: '点線', dash: '破線', chain: '一点鎖線', solid: '実線' };
  NZ.LINE_WEIGHTS = { 1: '細い', 2: '普通', 3: '太い' };
  function lineSymbol(l, S) {
    const wt = { 1: 0.18, 2: 0.3, 3: 0.55 }[l.weight] || 0.3;
    const dash = { dash: [2.4, 1.2], dot: [0.05, 0.9], chain: [4.5, 0.9, 0.5, 0.9] }[l.style];
    const a = `fill="none" stroke="#111" stroke-width="${r2(wt * S)}" stroke-linecap="${l.style === 'dot' ? 'round' : 'butt'}"` + (dash ? ` stroke-dasharray="${dash.map((v) => r2(v * S)).join(' ')}"` : '');
    const body = l.rect
      ? `<rect x="${r2(l.x)}" y="${r2(l.y)}" width="${r2(l.w)}" height="${r2(l.h)}" ${a}/>`
      : `<line x1="${r2(l.x1)}" y1="${r2(l.y1)}" x2="${r2(l.x2)}" y2="${r2(l.y2)}" ${a}/>`;
    return `<g data-id="${l.id}" class="nz-ln">${body}</g>`;
  }
  // 自由図形(折れ線・閉じた形・なめらかな曲線)
  function shapeSymbol(sh, S) {
    const q = sh.pts || [];
    if (q.length < 2) return '';
    const wt = { 1: 0.18, 2: 0.3, 3: 0.55 }[sh.weight] || 0.3;
    const dash = { dash: [2.4, 1.2], dot: [0.05, 0.9], chain: [4.5, 0.9, 0.5, 0.9] }[sh.style];
    const f = { white: '#fff', grey: '#e3e3df' }[sh.fill] || 'none';
    const a = `fill="${sh.closed ? f : 'none'}" stroke="#111" stroke-width="${r2(wt * S)}" stroke-linejoin="round" stroke-linecap="${sh.style === 'dot' ? 'round' : 'butt'}"` + (dash ? ` stroke-dasharray="${dash.map((v) => r2(v * S)).join(' ')}"` : '');
    const P = (i) => (sh.closed ? q[(i + q.length) % q.length] : q[Math.max(0, Math.min(q.length - 1, i))]);
    let d = `M${r2(q[0].x)},${r2(q[0].y)}`;
    const n = sh.closed ? q.length : q.length - 1;
    if (!(sh.smooth && q.length > 2) && q.some((v) => +v.r > 0)) {
      // 角ごとのR(丸み): 前後の辺の長さの半分まで
      const cn = q.map((v, i) => {
        if (!(+v.r > 0) || (!sh.closed && (i === 0 || i === q.length - 1))) return null;
        const pv = P(i - 1), nx = P(i + 1);
        const d1 = Math.hypot(pv.x - v.x, pv.y - v.y), d2 = Math.hypot(nx.x - v.x, nx.y - v.y);
        if (d1 < 1 || d2 < 1) return null;
        const v1 = { x: (pv.x - v.x) / d1, y: (pv.y - v.y) / d1 }, v2 = { x: (nx.x - v.x) / d2, y: (nx.y - v.y) / d2 };
        const th = Math.acos(Math.max(-1, Math.min(1, v1.x * v2.x + v1.y * v2.y)));
        if (th > Math.PI - 0.02 || th < 0.02) return null;
        const t = Math.min(v.r / Math.tan(th / 2), d1 / 2, d2 / 2), rr = t * Math.tan(th / 2);
        return { a: { x: v.x + v1.x * t, y: v.y + v1.y * t }, b: { x: v.x + v2.x * t, y: v.y + v2.y * t }, r: rr, sw: -(v1.x * v2.y - v1.y * v2.x) > 0 ? 1 : 0 };
      });
      const arc = (c) => `L${r2(c.a.x)},${r2(c.a.y)}A${r2(c.r)},${r2(c.r)} 0 0 ${c.sw} ${r2(c.b.x)},${r2(c.b.y)}`;
      d = cn[0] ? `M${r2(cn[0].b.x)},${r2(cn[0].b.y)}` : d;
      for (let i = 1; i < q.length; i++) d += cn[i] ? arc(cn[i]) : `L${r2(q[i].x)},${r2(q[i].y)}`;
      if (sh.closed) d += cn[0] ? arc(cn[0]) + 'Z' : 'Z';
      const nm0 = sh.name ? `<text x="${r2(q.reduce((s0, v) => s0 + v.x, 0) / q.length)}" y="${r2(q.reduce((s0, v) => s0 + v.y, 0) / q.length)}" text-anchor="middle" font-size="${r2(2.2 * S)}" fill="#111" font-family="${FONT}">${esc(sh.name)}</text>` : '';
      return `<g data-id="${sh.id}" class="nz-shape"><path d="${d}" ${a}/>${nm0}</g>`;
    }
    for (let i = 0; i < n; i++) {
      if (sh.smooth && q.length > 2) {
        const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
        d += `C${r2(p1.x + (p2.x - p0.x) / 6)},${r2(p1.y + (p2.y - p0.y) / 6)} ${r2(p2.x - (p3.x - p1.x) / 6)},${r2(p2.y - (p3.y - p1.y) / 6)} ${r2(p2.x)},${r2(p2.y)}`;
      } else { const p2 = P(i + 1); d += `L${r2(p2.x)},${r2(p2.y)}`; }
    }
    if (sh.closed) d += 'Z';
    const nm = sh.name ? `<text x="${r2(q.reduce((s0, v) => s0 + v.x, 0) / q.length)}" y="${r2(q.reduce((s0, v) => s0 + v.y, 0) / q.length)}" text-anchor="middle" font-size="${r2(2.2 * S)}" fill="#111" font-family="${FONT}">${esc(sh.name)}</text>` : '';
    return `<g data-id="${sh.id}" class="nz-shape"><path d="${d}" ${a}/>${nm}</g>`;
  }
  // バルコニーの手すりの厚さ(上・右・下・左)。未設定の辺は従来の厚さ
  NZ.balconyBand = (fl) => {
    const d = Math.min(100, fl.w / 8, fl.h / 8), b = fl.band || {};
    const v = (k) => (b[k] !== undefined && b[k] !== null && b[k] !== '' ? Math.max(0, +b[k] || 0) : d);
    return { t: v('t'), r: v('r'), b: v('b'), l: v('l') };
  };

  // ---------- 床仕上げのパターン ----------
  function floorPattern(fl, id, S) {
    const ft = NZ.FLOOR_TYPES[fl.type] || NZ.FLOOR_TYPES.flooring;
    const size = +fl.size || (ft.sizes[1] || ft.sizes[0] || [0])[0];
    const rot = ft.dir && fl.dir === 'v' ? 90 : 0;
    const lw = (mm) => r2(mm * S);
    const pat = (w, h, body) => `<pattern id="${id}" patternUnits="userSpaceOnUse" x="0" y="0" width="${r2(w)}" height="${r2(h)}" patternTransform="translate(${r2(fl.x)} ${r2(fl.y)}) rotate(${rot})"><rect width="${r2(w)}" height="${r2(h)}" fill="${ft.fill}"/>${body}</pattern>`;
    const ln = (x1, y1, x2, y2, c, wd) => `<line x1="${r2(x1)}" y1="${r2(y1)}" x2="${r2(x2)}" y2="${r2(y2)}" stroke="${c}" stroke-width="${lw(wd)}"/>`;
    switch (fl.type) {
      case 'carpet':
        return pat(80, 80, `<circle cx="20" cy="20" r="${lw(0.12)}" fill="#8a83a0"/><circle cx="60" cy="60" r="${lw(0.12)}" fill="#8a83a0"/>`);
      case 'tile':
      case 'doma':
        return pat(size, size, ln(0, 0, size, 0, '#8d8d86', 0.1) + ln(0, 0, 0, size, '#8d8d86', 0.1));
      case 'tatami': {
        const m = size, L = 2 * m, c = '#6d7a3c';
        const mat = (x, y, w, h) => `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" fill="none" stroke="${c}" stroke-width="${lw(0.18)}"/>`;
        return pat(2 * L, L, mat(0, 0, L, m) + mat(0, m, L, m) + mat(L, 0, m, L) + mat(L + m, 0, m, L));
      }
      case 'cf':
        return pat(200, 200, ln(0, 200, 200, 0, '#9fb4c0', 0.06));
      default: {
        // フローリング: 板幅ごとの線と、乱尺の継ぎ目
        const pw = size, L = 1820, c = '#a68b66';
        return pat(L, 2 * pw, ln(0, 0, L, 0, c, 0.08) + ln(0, pw, L, pw, c, 0.08) + ln(0, 0, 0, pw, c, 0.08) + ln(L / 2, pw, L / 2, 2 * pw, c, 0.08));
      }
    }
  }

  // ---------- 範囲 ----------
  NZ.modelBBox = function (p, includeZones = true) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const add = (x, y, m = 0) => {
      x0 = Math.min(x0, x - m); y0 = Math.min(y0, y - m);
      x1 = Math.max(x1, x + m); y1 = Math.max(y1, y + m);
    };
    for (const w of p.walls) { add(w.x1, w.y1, w.thick); add(w.x2, w.y2, w.thick); }
    for (const c of p.columns) { add(c.x - c.w / 2, c.y - c.d / 2); add(c.x + c.w / 2, c.y + c.d / 2); }
    for (const f of p.fixtures) { const r = Math.hypot(f.w, f.d) / 2; add(f.x, f.y, r); }
    for (const l of p.labels) add(l.x, l.y, 300);
    for (const ph of p.photos || []) add(ph.x, ph.y, 300);
    for (const d of p.dims) { add(d.x1, d.y1); add(d.x2, d.y2); }
    for (const sh of p.shapes || []) for (const q of sh.pts || []) add(q.x, q.y);
    for (const l of p.lines || []) { if (l.rect) { add(l.x, l.y); add(l.x + l.w, l.y + l.h); } else { add(l.x1, l.y1); add(l.x2, l.y2); } }
    if (includeZones) for (const z of p.zones) { add(z.x, z.y); add(z.x + z.w, z.y + z.h); }
    for (const z of p.floors || []) { add(z.x, z.y); add(z.x + z.w, z.y + z.h); }
    if (p.grid && p.grid.visible) { for (const x of p.grid.xs) add(x, isFinite(y0) ? y0 : 0); for (const y of p.grid.ys) add(isFinite(x0) ? x0 : 0, y); }
    if (!isFinite(x0)) {
      const u = p.underlay;
      if (u) return { x0: u.x, y0: u.y, x1: u.x + u.w * u.mmPerPx, y1: u.y + u.h * (u.mmPerPxY || u.mmPerPx) };
      return { x0: 0, y0: 0, x1: 10000, y1: 7000 };
    }
    return { x0, y0, x1, y1 };
  };

  // 通り芯・寸法などの注記まで含めた範囲
  NZ.annotatedBBox = function (p, S) {
    const b = NZ.modelBBox(p, false);
    const m = p.grid && p.grid.visible && (p.grid.xs.length || p.grid.ys.length) ? 34 * S : 16 * S;
    return { x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m };
  };

  // ---------- 通り芯 ----------
  NZ.gridLabelX = (i) => String(i + 1);
  NZ.gridLabelY = (i) => {
    let s = '', n = i;
    do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0);
    return s;
  };
  function renderGrid(p, S) {
    const g = p.grid;
    if (!g || !g.visible || (!g.xs.length && !g.ys.length)) return '';
    const b = NZ.modelBBox(p, false);
    const m = 16 * S, R = 3.5 * S;
    const xs = [...g.xs].sort((a, c) => a - c), ys = [...g.ys].sort((a, c) => a - c);
    const top = b.y0 - m, bot = b.y1 + m, left = b.x0 - m, right = b.x1 + m;
    let s = '<g class="nz-grid">';
    xs.forEach((x, i) => {
      s += line({ x, y: top }, { x, y: bot }, 'nz-gridline');
      for (const cy of [top - R, bot + R]) s += `<circle cx="${r2(x)}" cy="${r2(cy)}" r="${r2(R)}" class="nz-bubble"/><text x="${r2(x)}" y="${r2(cy + R * 0.38)}" class="nz-bubble-text" font-size="${r2(R * 1.05)}">${NZ.gridLabelX(i)}</text>`;
    });
    ys.forEach((y, i) => {
      s += line({ x: left, y }, { x: right, y }, 'nz-gridline');
      for (const cx of [left - R, right + R]) s += `<circle cx="${r2(cx)}" cy="${r2(y)}" r="${r2(R)}" class="nz-bubble"/><text x="${r2(cx)}" y="${r2(y + R * 0.38)}" class="nz-bubble-text" font-size="${r2(R * 1.05)}">${NZ.gridLabelY(i)}</text>`;
    });
    // 通り芯間寸法(上・左)と全体寸法
    for (let i = 0; i + 1 < xs.length; i++) s += dimLine({ x: xs[i], y: top }, { x: xs[i + 1], y: top }, -(2 * R + 4 * S), NZ.fmtLen(xs[i + 1] - xs[i]), S);
    if (xs.length > 2) s += dimLine({ x: xs[0], y: top }, { x: xs[xs.length - 1], y: top }, -(2 * R + 10 * S), NZ.fmtLen(xs[xs.length - 1] - xs[0]), S);
    for (let i = 0; i + 1 < ys.length; i++) s += dimLine({ x: left, y: ys[i + 1] }, { x: left, y: ys[i] }, -(2 * R + 4 * S), NZ.fmtLen(ys[i + 1] - ys[i]), S);
    if (ys.length > 2) s += dimLine({ x: left, y: ys[ys.length - 1] }, { x: left, y: ys[0] }, -(2 * R + 10 * S), NZ.fmtLen(ys[ys.length - 1] - ys[0]), S);
    return s + '</g>';
  }

  // ---------- 本体 ----------
  NZ.svgDefs = function (S, prefix) {
    const hs = 1.2 * S;
    return `<defs><pattern id="${prefix}-hatch" patternUnits="userSpaceOnUse" width="${r2(hs)}" height="${r2(hs)}" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="${r2(hs)}" stroke="#222" stroke-width="${r2(0.13 * S)}"/></pattern></defs>`;
  };

  NZ.styleBlock = function (S, prefix) {
    const lw = (mm) => r2(mm * S);
    const css = `
      .nz-wall-o{stroke:#111;stroke-width:${lw(0.7)};stroke-linejoin:miter}
      .nz-wall-f{stroke:none}
      .nz-wall-rm{fill:none;stroke:#c33;stroke-width:${lw(0.3)};stroke-dasharray:${lw(1.5)} ${lw(0.8)}}
      .nz-leaf{fill:none;stroke:#111;stroke-width:${lw(0.35)}}
      .nz-swing{fill:none;stroke:#111;stroke-width:${lw(0.18)}}
      .nz-jamb{stroke:#111;stroke-width:${lw(0.25)}}
      .nz-panel{fill:#fff;stroke:#111;stroke-width:${lw(0.25)}}
      .nz-dashed{stroke-dasharray:${lw(1)} ${lw(0.6)};fill:none}
      .nz-arrow{fill:none;stroke:#111;stroke-width:${lw(0.18)}}
      .nz-win{stroke:#111;stroke-width:${lw(0.3)}}
      .nz-glass{stroke:#111;stroke-width:${lw(0.15)}}
      .nz-open{stroke:#111;stroke-width:${lw(0.18)};stroke-dasharray:${lw(1.2)} ${lw(0.7)}}
      .nz-fx{fill:#fff;stroke:#111;stroke-width:${lw(0.3)}}
      .nz-fx-in{fill:none;stroke:#111;stroke-width:${lw(0.2)}}
      .nz-fx-loose{fill:#fff;fill-opacity:.85;stroke:#555;stroke-width:${lw(0.18)}}
      .nz-fx-loose-in{fill:none;stroke:#555;stroke-width:${lw(0.13)}}
      .nz-fx-hidden{stroke-dasharray:${lw(1.2)} ${lw(0.8)};fill:none}
      .nz-sill{fill:#e6cf9f;stroke:#111;stroke-width:${lw(0.18)}}
      .nz-rail{stroke:#111;stroke-width:${lw(0.13)}}
      .nz-floor-text{text-anchor:middle;fill:#666;font-family:${FONT}}
      .nz-fx-text{text-anchor:middle;fill:#111;font-family:${FONT}}
      .nz-dim-line,.nz-dim-ext,.nz-dim-tick{stroke:#1a1a1a;stroke-width:${lw(0.15)}}
      .nz-dim-tick{stroke-width:${lw(0.3)}}
      .nz-dim-text{text-anchor:middle;fill:#111;font-family:${FONT}}
      .nz-gridline{stroke:#555;stroke-width:${lw(0.15)};stroke-dasharray:${lw(6)} ${lw(1)} ${lw(1)} ${lw(1)}}
      .nz-bubble{fill:#fff;stroke:#333;stroke-width:${lw(0.2)}}
      .nz-bubble-text{text-anchor:middle;fill:#111;font-family:${FONT};font-weight:600}
      .nz-label{text-anchor:middle;fill:#111;font-family:${FONT}}
      .nz-zone{stroke-width:${lw(0.3)};stroke-dasharray:${lw(2)} ${lw(1)};fill-opacity:.18}
      .nz-zone-text{text-anchor:middle;font-family:${FONT};font-weight:600}
      .nz-det{fill:none;stroke:#ff8a00;stroke-width:${lw(0.5)};stroke-dasharray:${lw(1)} ${lw(0.7)}}`;
    // 同じページに複数の図(編集画面・プレビュー)があっても干渉しないようにスコープを付ける
    const scoped = css.replace(/([^{}]+)\{/g, (m0, sel) => sel.split(',').map((x) => `.${prefix}-root ${x.trim()}`).join(',') + '{');
    return `<style>${scoped}</style>`;
  };

  // 写真の記号: 番号入りの丸 + 撮影方向の扇形。大きさは紙面mm × S
  NZ.PHOTO_R = 3.2; // 丸の半径(紙面mm)
  function photoSymbol(ph, S) {
    const r = NZ.PHOTO_R * S, R = r * 3.2, half = (28 * Math.PI) / 180;
    const a = ((+ph.rot || 0) * Math.PI) / 180;
    const pt = (ang, rr) => `${r2(ph.x + Math.sin(ang) * rr)},${r2(ph.y - Math.cos(ang) * rr)}`;
    const fan = `M${pt(a - half, r * 0.9)}L${pt(a - half, R)}A${r2(R)},${r2(R)} 0 0 1 ${pt(a + half, R)}L${pt(a + half, r * 0.9)}Z`;
    const tip = `M${pt(a, R + r * 0.9)}L${pt(a - 0.16, R - r * 0.1)}L${pt(a + 0.16, R - r * 0.1)}Z`;
    return `<g data-id="${ph.id}" class="nz-photo">` +
      `<path d="${fan}" fill="rgba(30,111,217,.16)" stroke="#1e6fd9" stroke-width="${r2(0.18 * S)}"/>` +
      `<path d="${tip}" fill="#1e6fd9"/>` +
      `<circle cx="${r2(ph.x)}" cy="${r2(ph.y)}" r="${r2(r)}" fill="#1e6fd9" stroke="#fff" stroke-width="${r2(0.35 * S)}"/>` +
      `<text x="${r2(ph.x)}" y="${r2(ph.y + r * 0.36)}" font-size="${r2(r * 1.05)}" font-weight="700" text-anchor="middle" fill="#fff" font-family="${FONT}">${esc(ph.no)}</text></g>`;
  }
  NZ.photoSymbol = photoSymbol;

  NZ.renderModel = function (p, S, opts = {}) {
    const o = Object.assign({ zones: true, grid: true, dims: true, detected: true, prefix: 'nz' }, opts);
    const ext = endExtensions(p);
    let floors = '';
    for (const fl of p.floors || []) {
      if (fl.type === 'balcony') {
        // 手すり(壁)の厚さは辺ごとに違える。0の辺は手すりなし(建物の壁に接する辺など)
        const bd = NZ.balconyBand(fl), X0 = fl.x, Y0 = fl.y, X1 = fl.x + fl.w, Y1 = fl.y + fl.h;
        const ix0 = Math.min(X0 + bd.l, X1 - 1), ix1 = Math.max(X1 - bd.r, ix0), iy0 = Math.min(Y0 + bd.t, Y1 - 1), iy1 = Math.max(Y1 - bd.b, iy0);
        const sk = `fill="none" stroke="#222" stroke-width="${r2(0.25 * S)}"`;
        const band = `<path d="M${r2(X0)},${r2(Y0)}H${r2(X1)}V${r2(Y1)}H${r2(X0)}Z M${r2(ix0)},${r2(iy0)}V${r2(iy1)}H${r2(ix1)}V${r2(iy0)}Z" fill="#d9d9d3" fill-rule="evenodd"/>`;
        const iw = Math.round(ix1 - ix0), ih = Math.round(iy1 - iy0);
        floors += `<g data-id="${fl.id}"><rect x="${r2(X0)}" y="${r2(Y0)}" width="${r2(fl.w)}" height="${r2(fl.h)}" fill="#f4f4f1"/>${band}`
          + `<rect x="${r2(X0)}" y="${r2(Y0)}" width="${r2(fl.w)}" height="${r2(fl.h)}" ${sk}/><rect x="${r2(ix0)}" y="${r2(iy0)}" width="${r2(ix1 - ix0)}" height="${r2(iy1 - iy0)}" ${sk}/>`
          + `<text x="${r2((ix0 + ix1) / 2)}" y="${r2(iy0 + (iy1 - iy0) * 0.62)}" text-anchor="middle" font-size="${r2(2.6 * S)}" fill="#222">バルコニー</text>`
          + `<text x="${r2((ix0 + ix1) / 2)}" y="${r2(iy0 + (iy1 - iy0) * 0.62 + 3 * S)}" text-anchor="middle" font-size="${r2(2.2 * S)}" fill="#222">${Math.round(fl.w)}×${Math.round(fl.h)}</text>`
          + (fl.band ? `<text x="${r2((ix0 + ix1) / 2)}" y="${r2(iy0 + (iy1 - iy0) * 0.62 + 5.6 * S)}" text-anchor="middle" font-size="${r2(1.9 * S)}" fill="#555">有効 ${iw}×${ih}</text>` : '') + '</g>';
        continue;
      }
      const pid = `${o.prefix}-fl-${fl.id}`;
      floors += `<g data-id="${fl.id}"><defs>${floorPattern(fl, pid, S)}</defs><rect x="${r2(fl.x)}" y="${r2(fl.y)}" width="${r2(fl.w)}" height="${r2(fl.h)}" fill="url(#${pid})"/>`;
      if (fl.showName) floors += `<text x="${r2(fl.x + fl.w / 2)}" y="${r2(fl.y + fl.h - 2 * S)}" class="nz-floor-text" font-size="${r2(2.3 * S)}">${esc((NZ.FLOOR_TYPES[fl.type] || {}).label || '')}</text>`;
      floors += '</g>';
    }
    let zones = '', grid = '', outl = '', fill = '', hatch = '', sym = '', det = '', dims = '', fx = '', labels = '', lns = '';
    for (const l of p.lines || []) lns += lineSymbol(l, S);
    let shp = '';
    for (const sh of p.shapes || []) shp += shapeSymbol(sh, S);

    if (o.zones) for (const z of p.zones) {
      const zt = NZ.ZONE_TYPES[z.type] || NZ.ZONE_TYPES.other;
      zones += `<g data-id="${z.id}"><rect x="${r2(z.x)}" y="${r2(z.y)}" width="${r2(z.w)}" height="${r2(z.h)}" class="nz-zone" fill="${zt.color}" stroke="${zt.color}"/>`;
      zones += `<text x="${r2(z.x + z.w / 2)}" y="${r2(z.y + z.h / 2)}" class="nz-zone-text" fill="${zt.color}" font-size="${r2(3 * S)}">${esc(z.label || zt.label)}</text></g>`;
    }
    if (o.grid) grid = renderGrid(p, S);

    for (const w of p.walls) {
      const fr = frame(w), off = wallOffset(w), t = w.thick;
      const kind = NZ.WALL_KINDS[w.kind] || NZ.WALL_KINDS.existing;
      const [e0, e1] = ext.get(w.id) || [0, 0];
      const segs = resolveSegments(w);
      segs.forEach((g, i) => {
        if (g.type === 'wall') {
          // e0・e1 がマイナス(はみ出しを切る)のときは、どの分割もその範囲の外には描かない
          const s0 = i === 0 ? -e0 : Math.max(g.s0, -e0), s1 = i === segs.length - 1 ? fr.L + e1 : Math.min(g.s1, fr.L + e1);
          if (s1 - s0 < 0.5) return;
          const d = quad(w, fr, s0, s1, off - t / 2, off + t / 2);
          if (kind.dashed) { outl += `<path d="${d}" class="nz-wall-rm" data-id="${w.id}"/>`; return; }
          outl += `<path d="${d}" class="nz-wall-o" fill="#111" data-id="${w.id}"/>`;
          fill += `<path d="${d}" class="nz-wall-f" fill="${kind.fill}" data-id="${w.id}"/>`;
          if (kind.hatch) hatch += `<path d="${d}" fill="url(#${o.prefix}-hatch)" data-id="${w.id}"/>`;
        } else {
          sym += openingSymbol(w, fr, g, off, S);
        }
      });
      if (o.detected && w.detected) det += `<path d="${quad(w, fr, -e0, fr.L + e1, off - t / 2, off + t / 2)}" class="nz-det"/>`;
      if (o.dims && w.dim && w.dim !== 'none') {
        const sg = sideSign(w.dim);
        const face = sg > 0 ? off + t / 2 : -(off - t / 2);
        // 内法入力の壁は面から面(内法)、それ以外は端点間の寸法
        const [i0, i1] = NZ.wallInset(w);
        const a = P(w, fr, i0, 0), b = P(w, fr, fr.L - i1, 0);
        const span = fr.L - i0 - i1;
        const real = segs.filter((g) => !g.hidden && !(g.auto && g.len < 0.5));
        if (real.length > 1) {
          for (const g of real) if (g.type !== 'wall' || g.len >= 200) dims += dimLine(P(w, fr, g.s0, 0), P(w, fr, g.s1, 0), sg * (face + 5 * S), NZ.fmtLen(g.len), S);
          dims += dimLine(a, b, sg * (face + 10 * S), NZ.fmtLen(span), S);
        } else {
          // 自分で入れた実測値は、そのままの数字を出す(合わない分は「辻褄確認」で知らせる)
          if (w.entered || span >= 200) dims += dimLine(a, b, sg * (face + 5 * S), NZ.fmtLen(w.entered && w.innerMode && w.inner > 0 ? w.inner : span), S);
        }
      }
    }
    for (const c of p.columns) {
      const kind = NZ.WALL_KINDS[c.kind] || NZ.WALL_KINDS.structure;
      const r = `x="${r2(c.x - c.w / 2)}" y="${r2(c.y - c.d / 2)}" width="${r2(c.w)}" height="${r2(c.d)}"`;
      outl += `<rect ${r} class="nz-wall-o" fill="#111" data-id="${c.id}"/>`;
      fill += `<rect ${r} class="nz-wall-f" fill="${kind.fill}" data-id="${c.id}"/>`;
      if (kind.hatch) hatch += `<rect ${r} fill="url(#${o.prefix}-hatch)"/>`;
      // 柱は×印で区別
      sym += line({ x: c.x - c.w / 2, y: c.y - c.d / 2 }, { x: c.x + c.w / 2, y: c.y + c.d / 2 }, 'nz-jamb') + line({ x: c.x + c.w / 2, y: c.y - c.d / 2 }, { x: c.x - c.w / 2, y: c.y + c.d / 2 }, 'nz-jamb');
      if (o.detected && c.detected) det += `<rect ${r} class="nz-det"/>`;
    }
    for (const f of p.fixtures) {
      fx += `<g transform="translate(${r2(f.x)} ${r2(f.y)}) rotate(${r2(f.rot || 0)})" data-id="${f.id}">${fixtureSymbol(f, S)}</g>`;
      if (o.detected && f.detected) det += `<g transform="translate(${r2(f.x)} ${r2(f.y)}) rotate(${r2(f.rot || 0)})"><rect x="${r2(-f.w / 2)}" y="${r2(-f.d / 2)}" width="${r2(f.w)}" height="${r2(f.d)}" class="nz-det"/></g>`;
    }
    // 部屋の内法(部屋名を置いた部屋に自動で出す。「表示」で消せる)
    if (o.dims && p.meta && p.meta.roomDims === true && NZ.roomDimLines) for (const d of NZ.roomDimLines(p, S)) dims += `<g class="nz-room-dim">${dimLine(d.a, d.b, 0, NZ.fmtLen(d.len), S)}</g>`;
    if (o.dims) for (const d of p.dims) {
      const L = Math.hypot(d.x2 - d.x1, d.y2 - d.y1);
      dims += `<g data-id="${d.id}">${dimLine({ x: d.x1, y: d.y1 }, { x: d.x2, y: d.y2 }, (d.offset || 0) * S, d.text || NZ.fmtLen(L), S)}</g>`;
    }
    for (const l of p.labels) {
      const fs = (l.size || 3.5) * S;
      labels += `<g data-id="${l.id}"><text x="${r2(l.x)}" y="${r2(l.y)}" class="nz-label" font-size="${r2(fs)}">${esc(l.text)}</text>`;
      if (l.sub) labels += `<text x="${r2(l.x)}" y="${r2(l.y + fs * 1.15)}" class="nz-label" font-size="${r2(fs * 0.7)}">${esc(l.sub)}</text>`;
      labels += '</g>';
    }
    let photos = '';
    if (o.photos !== false) for (const ph of p.photos || []) photos += photoSymbol(ph, S);
    const ts = NZ.textScale(p);
    const sized = (svg) => (ts === 1 ? svg : svg.replace(/font-size="([\d.]+)"/g, (m, v) => `font-size="${r2(v * ts)}"`));
    return `<g class="${o.prefix}-root">` + NZ.styleBlock(S, o.prefix) + sized(floors + zones) + grid + `<g>${outl}</g><g>${fill}</g><g>${hatch}</g>` + sized(shp) + sym + sized(fx + dims + labels) + lns + photos + det + '</g>';
  };

  // ---------- 用紙(図面枠・表題欄・スケールバー) ----------
  function fitSize(text, maxW, size) {
    let units = 0;
    for (const ch of String(text || '')) units += ch.charCodeAt(0) > 255 ? 1 : 0.58;
    return units * size > maxW ? Math.max(1.2, maxW / units) : size;
  }

  NZ.sheetScale = function (p) {
    const [W, H] = NZ.paperSize(p.meta);
    if (p.meta.scale !== 'auto' && +p.meta.scale) return +p.meta.scale;
    const aw = W - 20 - 6, ah = H - 20 - 40 - 6;
    for (const S of NZ.SCALES) {
      const b = NZ.annotatedBBox(p, S);
      if ((b.x1 - b.x0) / S <= aw && (b.y1 - b.y0) / S <= ah) return S;
    }
    return NZ.SCALES[NZ.SCALES.length - 1];
  };

  // 用紙の枠・表題欄・スケールバー・方位・備考(平面図と展開図で共用)
  NZ.sheetFrame = function (m, W, H, S, opts = {}) {
    const TB = 40, TW = 190, M = 10;
    const T = (x, y, txt, size, anchor = 'start', weight = 400, maxW = 0) => {
      const fs = maxW ? fitSize(txt, maxW, size) : size;
      return `<text x="${r2(x)}" y="${r2(y)}" font-size="${r2(fs)}" text-anchor="${anchor}" font-weight="${weight}" font-family="${FONT}" fill="#111">${esc(txt)}</text>`;
    };
    m = Object.assign({}, m, opts.title !== undefined ? { title: opts.title } : {});
    let s = '<g class="nz-frame">';
    // 枠
    s += `<rect x="${M}" y="${M}" width="${W - 2 * M}" height="${H - 2 * M}" fill="none" stroke="#111" stroke-width="0.5"/>`;
    const sy = H - M - TB;
    s += `<rect x="${M}" y="${r2(sy)}" width="${W - 2 * M}" height="${TB}" fill="#fff" stroke="#111" stroke-width="0.35"/>`;
    // 表題欄
    const x0 = W - M - TW;
    const rows = [12, 7, 7, 7, 7];
    let y = sy;
    s += `<line x1="${x0}" y1="${sy}" x2="${x0}" y2="${H - M}" stroke="#111" stroke-width="0.35"/>`;
    const ln = (xa, ya, xb, yb) => `<line x1="${r2(xa)}" y1="${r2(ya)}" x2="${r2(xb)}" y2="${r2(yb)}" stroke="#111" stroke-width="0.2"/>`;
    // 1段目: 会社名
    s += T(x0 + 3, y + 6.3, m.company || '', 4.6, 'start', 700, TW - 6);
    if (m.companySub) s += T(x0 + 3, y + 10.4, m.companySub, 2.2, 'start', 400, TW - 6);
    y += rows[0];
    const L1 = 18, V1 = 62, L2 = 22, V2 = TW - L1 - V1 - L2;
    const cell = (label, value, xs, lw, vw, yy) => ln(xs + lw, yy, xs + lw, yy + 7) + T(xs + lw / 2, yy + 4.6, label, 2.2, 'middle') + T(xs + lw + 2, yy + 4.9, value, 3, 'start', 400, vw - 4);
    s += ln(x0, y, W - M, y) + cell('物件名', m.name, x0, L1, TW - L1, y);
    y += 7;
    const pair = (la, va, lb, vb) => {
      let r = ln(x0, y, W - M, y) + cell(la, va, x0, L1, V1, y) + ln(x0 + L1 + V1, y, x0 + L1 + V1, y + 7) + cell(lb, vb, x0 + L1 + V1, L2, V2, y);
      y += 7;
      return r;
    };
    s += pair('図面名', m.title, '図面番号', m.drawingNo);
    s += pair('縮尺', `1/${S} (${m.paper}${m.orient === 'portrait' ? '・縦' : ''})`, '作成日', (m.date || '').replace(/-/g, '.'));
    s += pair('作成者', m.author, '許認可番号', m.license);
    // スケールバー
    const leftW = x0 - M;
    const maxBar = Math.min(100, leftW - 50);
    const cands = [500, 1000, 2000, 3000, 5000, 10000, 20000];
    let Lm = cands[0];
    for (const c of cands) if (c / S <= maxBar) Lm = c;
    const bx = M + 6, by = sy + 18, bl = Lm / S, seg = bl / 5;
    s += T(bx, sy + 8, `SCALE 1/${S}`, 3, 'start', 600);
    for (let i = 0; i < 5; i++) s += `<rect x="${r2(bx + i * seg)}" y="${r2(by)}" width="${r2(seg)}" height="2.2" fill="${i % 2 ? '#fff' : '#111'}" stroke="#111" stroke-width="0.2"/>`;
    for (let i = 0; i <= 5; i++) {
      const v = (Lm / 5) * i;
      const lbl = i === 5 ? (Lm >= 1000 ? `${Lm / 1000}m` : `${Lm}mm`) : Lm >= 1000 ? String(+(v / 1000).toFixed(1)) : String(v);
      s += T(bx + i * seg, by + 6, lbl, 2.2, 'middle');
    }
    // 方位
    const nx = bx + bl + 18, ny = sy + 20;
    if (opts.north !== false && nx + 10 < x0) {
      s += `<g transform="translate(${r2(nx)} ${r2(ny)}) rotate(${+m.north || 0})"><circle r="7" fill="none" stroke="#111" stroke-width="0.25"/><path d="M0,-6.5 L2.6,4 L0,2.4 L-2.6,4Z" fill="#111"/>${T(0, -8.2, 'N', 3, 'middle', 700)}</g>`;
    }
    // 備考
    if (m.note) {
      const nxs = nx + 14;
      const avail = x0 - nxs - 3;
      if (avail > 20) {
        const per = Math.max(6, Math.floor(avail / 2.4));
        const lines = [];
        for (const para of String(m.note).split(/\n/)) for (let i = 0; i < para.length; i += per) lines.push(para.slice(i, i + per));
        lines.slice(0, 11).forEach((l, i) => (s += T(nxs, sy + 5 + i * 3.2, l, 2.3)));
      }
    }
    return s + '</g>';
  };

  NZ.renderSheet = function (p, opts = {}) {
    const m = p.meta;
    const [W, H] = NZ.paperSize(m);
    const S = NZ.sheetScale(p);
    const TB = 40, M = 10;
    const area = { x: M, y: M, w: W - 2 * M, h: H - 2 * M - TB };
    const b = NZ.annotatedBBox(p, S);
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    const tx = area.x + area.w / 2 - cx / S, ty = area.y + area.h / 2 - cy / S;
    let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}mm" height="${H}mm">`;
    s += `<rect x="0" y="0" width="${W}" height="${H}" fill="#fff"/>`;
    s += `<g transform="translate(${r2(tx)} ${r2(ty)}) scale(${1 / S})">${NZ.svgDefs(S, 'sh')}${NZ.renderModel(p, S, { zones: !!m.printZones, detected: false, prefix: 'sh' })}</g>`;
    s += NZ.sheetFrame(m, W, H, S);
    return { svg: s + '</svg>', S, W, H, tx, ty };
  };
})();
