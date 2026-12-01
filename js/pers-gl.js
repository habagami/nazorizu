// パースの3D描画: 部屋(室名の四方の壁)を立体にして WebGL で描く。外部の部品は使わない。
// 単位は m。X=図面の右、Z=図面の下、Y=高さ。面は A(北)・B(東)・C(南)・D(西)
(function () {
  const NZ = window.NZ;
  const MAXL = 16; // 同時に計算する光源の数

  // ---------- 色と柄(柄は画面上で作る汎用のもの) ----------
  const rgb = (hex) => { const n = parseInt(String(hex).slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
  const css = (c, k) => `rgb(${c.map((v) => Math.round(Math.max(0, Math.min(1, v * k)) * 255)).join(',')})`;

  // 柄: 大きさ(m)と描き方。乱数は固定(描き直しても同じ柄になる)
  function paint(pattern, color) {
    const N = 512, cv = document.createElement('canvas');
    cv.width = cv.height = N;
    const g = cv.getContext('2d'), c = rgb(color);
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    g.fillStyle = color;
    g.fillRect(0, 0, N, N);
    const speckle = (n, amp, size) => { for (let i = 0; i < n; i++) { g.fillStyle = css(c, 1 + (rnd() - 0.5) * amp); g.fillRect(rnd() * N, rnd() * N, size, size); } };
    let size = 1;
    if (pattern === 'wood' || pattern === 'woodwall') {
      // 6枚の板(1枚 150mm)。継ぎ目の位置は板ごとにずらす
      size = 0.9;
      const pw = N / 6;
      for (let i = 0; i < 6; i++) {
        const cut = rnd() * N;
        for (const [a, len] of [[cut, N - cut], [0, cut]]) {
          g.fillStyle = css(c, 0.9 + rnd() * 0.2);
          g.fillRect(i * pw, a, pw, len);
        }
        for (let k = 0; k < 26; k++) {
          const x = i * pw + 2 + rnd() * (pw - 4);
          g.strokeStyle = css(c, 0.72 + rnd() * 0.5);
          g.globalAlpha = 0.35;
          g.lineWidth = 0.6 + rnd() * 1.8;
          g.beginPath(); g.moveTo(x, 0);
          g.bezierCurveTo(x + (rnd() - 0.5) * 9, N * 0.33, x + (rnd() - 0.5) * 9, N * 0.66, x, N);
          g.stroke();
        }
        g.globalAlpha = 1;
        g.fillStyle = css(c, 0.62);
        g.fillRect(i * pw, 0, 1.6, N);
        g.fillRect(i * pw, cut, pw, 1.6);
      }
    } else if (pattern === 'tile' || pattern === 'tilewall') {
      size = pattern === 'tile' ? 1.2 : 0.6;
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { g.fillStyle = css(c, 0.96 + rnd() * 0.07); g.fillRect(i * N / 2, j * N / 2, N / 2, N / 2); }
      speckle(2600, 0.14, 3);
      g.fillStyle = css(c, 0.74);
      for (const v of [0, N / 2]) { g.fillRect(v, 0, 3, N); g.fillRect(0, v, N, 3); }
    } else if (pattern === 'tatami') {
      size = 1.76;
      for (let y = 0; y < N; y += 5) { g.fillStyle = css(c, 0.9 + rnd() * 0.18); g.fillRect(0, y, N, 3); }
      g.fillStyle = '#3f4a38';
      g.fillRect(0, 0, N, 8); g.fillRect(0, N / 2, N, 8);
      g.fillStyle = css(c, 0.7);
      g.fillRect(0, 0, 3, N / 2); g.fillRect(N / 2, N / 2, 3, N / 2);
    } else if (pattern === 'carpet') { size = 0.8; speckle(16000, 0.34, 3); }
    else if (pattern === 'sheet') { size = 1.0; speckle(2500, 0.1, 3); }
    else if (pattern === 'plaster') {
      size = 1.2;
      for (let i = 0; i < 900; i++) { g.fillStyle = css(c, 1 + (rnd() - 0.5) * 0.14); g.globalAlpha = 0.35; g.beginPath(); g.ellipse(rnd() * N, rnd() * N, 4 + rnd() * 22, 3 + rnd() * 8, rnd() * 3, 0, 7); g.fill(); }
      g.globalAlpha = 1;
    } else if (pattern === 'fabric') {
      size = 0.5;
      for (let x = 0; x < N; x += 4) { g.fillStyle = css(c, 0.95 + rnd() * 0.1); g.fillRect(x, 0, 2, N); }
      speckle(3000, 0.12, 3);
    } else { size = 0.6; speckle(5000, 0.07, 3); } // cloth
    return { canvas: cv, size };
  }

  // ---------- 形 ----------
  // mesh = { v:[x,y,z,nx,ny,nz,u,v ...], mat, group }
  function Scene() {
    const meshes = [];
    const add = (mat, group) => { const m = { v: [], mat, group }; meshes.push(m); return m; };
    const vert = (m, p, n, uv) => m.v.push(p[0], p[1], p[2], n[0], n[1], n[2], uv[0], uv[1]);
    const uvOf = (p, n) => (Math.abs(n[1]) > 0.7 ? [p[0], p[2]] : Math.abs(n[0]) > 0.7 ? [p[2], p[1]] : [p[0], p[1]]);
    function quad(m, a, b, c, d, n, uvs) {
      const pts = [a, b, c, d], t = uvs || pts.map((p) => uvOf(p, n));
      for (const i of [0, 1, 2, 0, 2, 3]) vert(m, pts[i], n, t[i]);
    }
    // 中心(cx,cz)まわりに rot(度)だけ回した直方体
    function box(mat, group, cx, y0, cz, sx, y1, sz, rot = 0) {
      if (sx <= 0 || sz <= 0 || y1 <= y0) return;
      const m = add(mat, group), a = (rot * Math.PI) / 180, cs = Math.cos(a), sn = Math.sin(a);
      const P = (x, y, z) => [cx + x * cs - z * sn, y, cz + x * sn + z * cs];
      const N = (x, y, z) => [x * cs - z * sn, y, x * sn + z * cs];
      const hx = sx / 2, hz = sz / 2;
      const f = (a1, b, c, d, n) => quad(m, a1, b, c, d, n);
      f(P(-hx, y0, hz), P(hx, y0, hz), P(hx, y1, hz), P(-hx, y1, hz), N(0, 0, 1));
      f(P(hx, y0, -hz), P(-hx, y0, -hz), P(-hx, y1, -hz), P(hx, y1, -hz), N(0, 0, -1));
      f(P(hx, y0, hz), P(hx, y0, -hz), P(hx, y1, -hz), P(hx, y1, hz), N(1, 0, 0));
      f(P(-hx, y0, -hz), P(-hx, y0, hz), P(-hx, y1, hz), P(-hx, y1, -hz), N(-1, 0, 0));
      f(P(-hx, y1, hz), P(hx, y1, hz), P(hx, y1, -hz), P(-hx, y1, -hz), N(0, 1, 0));
      f(P(-hx, y0, -hz), P(hx, y0, -hz), P(hx, y0, hz), P(-hx, y0, hz), N(0, -1, 0));
    }
    // 筒(上下で半径を変えられる)。cap=下面を張る
    function cyl(mat, group, cx, y0, cz, r0, y1, r1, cap = true, seg = 28) {
      const m = add(mat, group);
      for (let i = 0; i < seg; i++) {
        const a = (i / seg) * Math.PI * 2, b = ((i + 1) / seg) * Math.PI * 2;
        const p = (t, y, r) => [cx + Math.cos(t) * r, y, cz + Math.sin(t) * r];
        const n = [Math.cos((a + b) / 2), 0, Math.sin((a + b) / 2)];
        quad(m, p(a, y0, r0), p(b, y0, r0), p(b, y1, r1), p(a, y1, r1), n);
        if (cap) { quad(m, [cx, y0, cz], p(a, y0, r0), p(b, y0, r0), [cx, y0, cz], [0, -1, 0]); quad(m, [cx, y1, cz], p(a, y1, r1), p(b, y1, r1), [cx, y1, cz], [0, 1, 0]); }
      }
    }
    return { meshes, add, quad, box, cyl };
  }

  // ---------- 部屋を組み立てる ----------
  // spec: 仕上げ(pers.js が既定値を補ったもの)。opt: { night, furniture }
  function build(p, room, spec, opt) {
    const ef = NZ.elevFaces(p, room), b = ef.bounds;
    const x0 = b.x0 / 1000, x1 = b.x1 / 1000, z0 = b.y0 / 1000, z1 = b.y1 / 1000, CH = ef.CH / 1000;
    const S = Scene(), night = !!opt.night;
    const mat = (color, o = {}) => Object.assign({ color: rgb(color), alpha: 1, emissive: 0, ao: 0, pattern: null, hex: color }, o);
    const finish = (f, ao = 1) => mat(f.color, { pattern: f.pattern, ao });

    // 床・天井
    const floor = S.add(finish(spec.floor), null);
    S.quad(floor, [x0, 0, z1], [x1, 0, z1], [x1, 0, z0], [x0, 0, z0], [0, 1, 0]);
    const ceil = S.add(finish(spec.ceil), 'ceil');
    S.quad(ceil, [x0, CH, z0], [x1, CH, z0], [x1, CH, z1], [x0, CH, z1], [0, -1, 0]);

    const lights = [];
    const windows = NZ.persWindows(p, room);

    // 面の座標: h=面の左端から, y=高さ, d=壁の面から部屋の内側へ
    const FR = {
      A: { at: (h, y, d) => [x0 + h, y, z0 + d], n: [0, 0, 1] },
      B: { at: (h, y, d) => [x1 - d, y, z0 + h], n: [-1, 0, 0] },
      C: { at: (h, y, d) => [x1 - h, y, z1 - d], n: [0, 0, -1] },
      D: { at: (h, y, d) => [x0 + d, y, z1 - h], n: [1, 0, 0] },
    };
    for (const f of ef.faces) {
      if (f.missing) continue;
      const F = FR[f.key], g = f.key;
      const wallMat = finish((spec.faces && spec.faces[f.key]) || spec.wall);
      const trim = mat(spec.door.color), base = mat(spec.base.color);
      const rect = (m, h0, h1, y0, y1, d = 0) => {
        if (h1 - h0 < 0.002 || y1 - y0 < 0.002) return;
        S.quad(S.add(m, g), F.at(h0, y0, d), F.at(h1, y0, d), F.at(h1, y1, d), F.at(h0, y1, d), F.n, [[h0, y0], [h1, y0], [h1, y1], [h0, y1]]);
      };
      // 面に沿った直方体
      const fbox = (m, h0, h1, y0, y1, d0, d1) => {
        const a = F.at(h0, y0, d0), c = F.at(h1, y1, d1);
        S.box(m, g, (a[0] + c[0]) / 2, y0, (a[2] + c[2]) / 2, Math.abs(c[0] - a[0]), y1, Math.abs(c[2] - a[2]));
      };
      for (const it of f.items) {
        const h0 = it.h0 / 1000, h1 = it.h1 / 1000, H = it.H / 1000;
        if (it.type === 'wall') {
          rect(wallMat, h0, h1, 0, H);
          fbox(base, h0, h1, 0, 0.06, 0, 0.008);
          continue;
        }
        const ov = NZ.elevOpeningV(it);
        const top = Math.min(ov.top, it.H) / 1000, bot = Math.max(0, Math.min(ov.bot / 1000, top - 0.05));
        const w = h1 - h0;
        rect(wallMat, h0, h1, 0, bot);
        rect(wallMat, h0, h1, top, H);
        if (bot > 0.08) fbox(base, h0, h1, 0, 0.06, 0, 0.008);
        // 開口の奥行き(壁の中へ 90mm)
        const D = -0.09, reveal = S.add(wallMat, g);
        const side = (a0, a1, c1, c0, n) => S.quad(reveal, a0, a1, c1, c0, n);
        const along = f.key === 'A' ? [1, 0, 0] : f.key === 'B' ? [0, 0, 1] : f.key === 'C' ? [-1, 0, 0] : [0, 0, -1];
        side(F.at(h0, bot, 0), F.at(h0, bot, D), F.at(h0, top, D), F.at(h0, top, 0), along);
        side(F.at(h1, bot, 0), F.at(h1, bot, D), F.at(h1, top, D), F.at(h1, top, 0), along.map((v) => -v));
        side(F.at(h0, top, 0), F.at(h1, top, 0), F.at(h1, top, D), F.at(h0, top, D), [0, -1, 0]);
        side(F.at(h0, bot, 0), F.at(h1, bot, 0), F.at(h1, bot, D), F.at(h0, bot, D), [0, 1, 0]);

        const frame = (m, t = 0.035) => {
          fbox(m, h0, h0 + t, bot, top, D, 0.012);
          fbox(m, h1 - t, h1, bot, top, D, 0.012);
          fbox(m, h0, h1, top - t, top, D, 0.012);
          if (bot > 0) fbox(m, h0, h1, bot, bot + t, D, 0.012);
        };
        if (it.type === 'opening') {
          rect(mat('#8d8981'), h0, h1, bot, top, D);
        } else if (/^window/.test(it.type)) {
          rect(mat(night ? '#1d2940' : '#d6e9f7', { emissive: 1 }), h0, h1, bot, top, D);
          if (!night) rect(mat('#b9cbb0', { emissive: 1 }), h0, h1, bot, bot + (top - bot) * 0.22, D + 0.002);
          const sash = mat('#8f9498');
          frame(sash, 0.04);
          const n = it.type === 'windowFixed' || it.type === 'windowSash' ? 1 : Math.max(2, +it.panels || 2);
          for (let i = 1; i < n; i++) fbox(sash, h0 + (w * i) / n - 0.02, h0 + (w * i) / n + 0.02, bot, top, D, D + 0.04);
          if (!night) lights.push({ p: F.at((h0 + h1) / 2, (bot + top) / 2, 0.35), c: [0.20, 0.22, 0.25], k: 0.35, spot: 0 });
        } else if (it.type === 'shoji' || it.type === 'fusuma') {
          const n = Math.max(2, +it.panels || 2), pw = w / n;
          for (let i = 0; i < n; i++) {
            const a = h0 + pw * i, z = D + 0.03 + (i % 2) * 0.02;
            rect(it.type === 'shoji' ? mat('#f7f4ea', { emissive: night ? 0 : 0.45 }) : mat('#e6dfcd', { pattern: 'cloth' }), a, a + pw, bot, top, z);
            const bar = mat(it.type === 'shoji' ? '#b99a6b' : '#4a3a2c');
            fbox(bar, a, a + 0.025, bot, top, z, z + 0.008);
            fbox(bar, a + pw - 0.025, a + pw, bot, top, z, z + 0.008);
            if (it.type === 'shoji') {
              for (let k = 1; k < 3; k++) fbox(bar, a + (pw * k) / 3 - 0.005, a + (pw * k) / 3 + 0.005, bot, top, z, z + 0.006);
              for (let y = bot + 0.25; y < top - 0.1; y += 0.25) fbox(bar, a, a + pw, y, y + 0.01, z, z + 0.006);
            } else rect(mat('#3b3129'), a + (i % 2 ? 0.07 : pw - 0.1), a + (i % 2 ? 0.1 : pw - 0.07), 0.82, 0.9, z + 0.002);
          }
          frame(trim);
        } else {
          // 戸: 枚数で割り、すき間の線と取っ手を付ける
          const folding = it.type === 'folding' || it.type === 'folding2';
          const n = it.type === 'door2' || it.type === 'oyako' ? 2 : Math.max(1, +it.panels || (it.type === 'sliding2' || folding ? 2 : 1));
          const leaf = mat(spec.door.color, { pattern: /^#(d9bd92|b98a58|6b4a32)$/i.test(spec.door.color) ? 'woodwall' : null });
          const widths = it.type === 'oyako' ? [w * 0.66, w * 0.34] : Array(n).fill(w / n);
          let a = h0;
          widths.forEach((pw, i) => {
            rect(leaf, a + 0.004, a + pw - 0.004, bot, top, D + 0.045);
            const kx = n === 1 || i % 2 === 0 ? a + pw - 0.1 : a + 0.06;
            fbox(mat('#c8c9cb'), kx, kx + 0.04, 0.95, 1.07, D + 0.045, D + 0.08);
            a += pw;
          });
          rect(mat('#55504a'), h0, h1, bot, top, D + 0.01);
          frame(trim);
        }
        // 扉・戸の下の敷居(床の境目の木)。壁を透かして見るときも、床に残す
        if (!/^window/.test(it.type) && bot < 0.02) {
          const a = F.at(h0, 0, -0.09), c2 = F.at(h1, 0, 0.08);
          S.box(mat(spec.sill.color, { pattern: 'woodwall' }), null, (a[0] + c2[0]) / 2, 0, (a[2] + c2[2]) / 2, Math.abs(c2[0] - a[0]), 0.03, Math.abs(c2[2] - a[2]));
        }
        // カーテン
        const win = /^window/.test(it.type) && windows.find((x) => x.face === f.key && Math.abs(x.item.h0 - it.h0) < 1);
        const cur = win && (spec.curtains || {})[win.key];
        if (cur && NZ.PERS_CURTAINS[cur.type]) curtain(cur, h0, h1, bot, top);
      }

      function curtain(cur, h0, h1, bot, top) {
        const color = cur.color || '#efe9dc';
        const railY = Math.min(CH - 0.03, top + 0.1);
        const a = Math.max(0, h0 - 0.12), b2 = Math.min(f.total / 1000, h1 + 0.12);
        const low = bot < 0.4 ? 0.02 : bot - 0.2;
        // ひだのある布
        const cloth = (m, s0, s1, depth, amp, pitch) => {
          const mesh = S.add(m, g), n = Math.max(6, Math.round(((s1 - s0) / pitch) * 10));
          const D = (s) => depth + amp * Math.sin(((s - s0) / pitch) * Math.PI * 2);
          for (let i = 0; i < n; i++) {
            const u = s0 + ((s1 - s0) * i) / n, v = s0 + ((s1 - s0) * (i + 1)) / n;
            const slope = (D(v) - D(u)) / (v - u), len = Math.hypot(1, slope);
            const q = F.at(0, 0, 0), t = F.at(1, 0, 0), along = [t[0] - q[0], 0, t[2] - q[2]];
            const nr = [(F.n[0] - along[0] * slope) / len, 0, (F.n[2] - along[2] * slope) / len];
            S.quad(mesh, F.at(u, low, D(u)), F.at(v, low, D(v)), F.at(v, railY, D(v)), F.at(u, railY, D(u)), nr, [[u, low], [v, low], [v, railY], [u, railY]]);
          }
        };
        if (cur.type === 'drape' || cur.type === 'lace') {
          fbox(mat('#d9d9d6'), a, b2, railY, railY + 0.025, 0.04, 0.12);
          cloth(mat('#ffffff', { alpha: 0.42, emissive: night ? 0 : 0.25 }), a, b2, 0.055, 0.018, 0.14);
          if (cur.type === 'drape') {
            const dw = Math.min((b2 - a) * 0.22, 0.55);
            const m = mat(color, { pattern: 'fabric' });
            cloth(m, a, a + dw, 0.115, 0.035, 0.12);
            cloth(m, b2 - dw, b2, 0.115, 0.035, 0.12);
          }
        } else if (cur.type === 'roll') {
          const y = top - (top - bot) * 0.55;
          fbox(mat(color), h0, h1, top + 0.02, top + 0.1, 0.005, 0.08);
          rect(mat(color, { pattern: 'fabric' }), h0 + 0.01, h1 - 0.01, y, top + 0.03, 0.04);
          fbox(mat('#c8c9cb'), h0 + 0.01, h1 - 0.01, y - 0.02, y, 0.035, 0.05);
        } else if (cur.type === 'blind') {
          const m = mat(color);
          fbox(m, h0, h1, top + 0.02, top + 0.07, 0.005, 0.07);
          for (let y = bot + 0.03; y < top + 0.01; y += 0.05) fbox(m, h0 + 0.01, h1 - 0.01, y, y + 0.032, 0.03, 0.036);
        }
      }
    }

    const W = x1 - x0, Dp = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const inside = (x, y) => x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1;
    // 柱
    for (const c of p.columns || []) {
      if (c.detected || !inside(c.x, c.y)) continue;
      S.box(finish(spec.wall), null, c.x / 1000, 0, c.y / 1000, (+c.w || 105) / 1000, CH, (+c.h || +c.d || +c.w || 105) / 1000, +c.rot || 0);
    }

    // 家具・設備(大きさと向きは図面のまま、形は簡略化)
    const tables = [];
    for (const f of p.fixtures || []) {
      if (f.detected || !inside(f.x, f.y)) continue;
      if (f.type === 'table') tables.push(f);
      if (opt.furniture !== false) furniture(f);
    }
    function furniture(f) {
      const w = f.w / 1000, d = f.d / 1000, h = (+f.h || 850) / 1000, rot = +f.rot || 0;
      const a = (rot * Math.PI) / 180, cs = Math.cos(a), sn = Math.sin(a), X = f.x / 1000, Z = f.y / 1000;
      // 家具の中の座標: x=幅方向, z=手前(背面が -d/2)
      // 壁際の背の高い物は、その壁と一緒に隠す(手前をふさがないように)
      let grp = null;
      if (h >= 1.2 || f.type === 'wallcab') {
        const hx = (Math.abs(w * cs) + Math.abs(d * sn)) / 2, hz = (Math.abs(w * sn) + Math.abs(d * cs)) / 2;
        const gap = { A: Z - hz - z0, B: x1 - (X + hx), C: z1 - (Z + hz), D: X - hx - x0 };
        const near = Object.keys(gap).sort((i, j) => gap[i] - gap[j])[0];
        if (gap[near] < 0.25) grp = near;
      }
      const bx = (m, x, z, y0, sx, y1, sz) => S.box(m, grp, X + x * cs - z * sn, y0, Z + x * sn + z * cs, sx, y1, sz, rot);
      const cy = (m, x, z, y0, r0, y1, r1) => S.cyl(m, grp, X + x * cs - z * sn, y0, Z + x * sn + z * cs, r0, y1, r1);
      const wood = mat('#b08a62', { pattern: 'woodwall' }), white = mat('#f1f0ec'), cloth = mat('#8f938f', { pattern: 'fabric' }), dark = mat('#3c3d40'), metal = mat('#b9bcbf');
      // 足もとの影
      const sh = S.add(mat('#000000', { alpha: 0.16, emissive: 1 }), grp);
      const P = (x, z) => [X + x * cs - z * sn, 0.003, Z + x * sn + z * cs];
      if (f.type !== 'wallcab') S.quad(sh, P(-w / 2 - 0.03, d / 2 + 0.03), P(w / 2 + 0.03, d / 2 + 0.03), P(w / 2 + 0.03, -d / 2 - 0.03), P(-w / 2 - 0.03, -d / 2 - 0.03), [0, 1, 0]);
      // 作り付けの家具に色を指定したとき(木の色は木目にする)
      const chosen = NZ.PERS_BUILT.includes(f.type) && (spec.built || {})[f.id];
      const own = chosen && chosen.color ? mat(chosen.color, { pattern: /^#(d9bd92|b98a58|6b4a32)$/i.test(chosen.color) ? 'woodwall' : null }) : null;
      const body = own || (['kitchen', 'vanity', 'wallcab'].includes(f.type) ? white : wood);
      const legs = (m, y1, inset, t) => { for (const i of [-1, 1]) for (const j of [-1, 1]) bx(m, i * (w / 2 - inset), j * (d / 2 - inset), 0, t, y1, t); };
      const doors = (m, y0, y1, n) => { for (let i = 1; i < n; i++) bx(dark, -w / 2 + (w * i) / n, d / 2, y0, 0.006, y1, 0.004); };
      if (f.type === 'table' || f.type === 'desk') {
        if (f.shape === 'round') { cy(wood, 0, 0, h - 0.035, w / 2, h, w / 2); cy(dark, 0, 0, 0, 0.05, h - 0.035, 0.05); cy(dark, 0, 0, 0, w * 0.28, 0.02, w * 0.28); }
        else { bx(wood, 0, 0, h - 0.035, w, h, d); legs(wood, h - 0.035, 0.07, 0.055); }
      } else if (f.type === 'chair') {
        bx(wood, 0, 0.02, 0.39, w, 0.45, d - 0.04); legs(wood, 0.39, 0.04, 0.035); bx(wood, 0, -d / 2 + 0.025, 0.45, w, h, 0.05);
      } else if (f.type === 'sofa') {
        const arm = 0.14;
        bx(cloth, 0, 0, 0.08, w, 0.3, d); legs(dark, 0.08, 0.08, 0.05);
        bx(cloth, 0, -d / 2 + 0.11, 0.3, w, h, 0.22);
        for (const i of [-1, 1]) bx(cloth, i * (w / 2 - arm / 2), 0.08, 0.3, arm, 0.58, d - 0.16);
        const n = Math.max(1, Math.round((w - arm * 2) / 0.65)), cw = (w - arm * 2) / n;
        for (let i = 0; i < n; i++) bx(cloth, -w / 2 + arm + cw * (i + 0.5), 0.1, 0.3, cw - 0.015, 0.43, d - 0.24);
      } else if (f.type === 'bed') {
        bx(wood, 0, 0, 0.08, w, h * 0.6, d); bx(white, 0, 0.02, h * 0.6, w - 0.05, h, d - 0.08);
        bx(cloth, 0, d * 0.16, h, w - 0.04, h + 0.025, d * 0.62);
        bx(wood, 0, -d / 2 + 0.04, 0, w, h + 0.4, 0.08);
        const n = w > 1.2 ? 2 : 1;
        for (let i = 0; i < n; i++) bx(white, n === 1 ? 0 : (i - 0.5) * w * 0.48, -d / 2 + 0.34, h, Math.min(0.55, w / n - 0.1), h + 0.11, 0.36);
      } else if (f.type === 'tvboard') {
        bx(wood, 0, 0, 0.06, w, h, d); doors(wood, 0.08, h - 0.02, 3);
        bx(dark, 0, -d / 4, h, 0.3, h + 0.05, 0.2); bx(mat('#17181b'), 0, -d / 4, h + 0.05, Math.min(1.25, w * 0.8), h + 0.75, 0.04);
      } else if (f.type === 'kitchen' || f.type === 'counter') {
        bx(body, 0, 0, 0, w, h - 0.04, d - 0.02);
        bx(f.type === 'kitchen' ? metal : body, 0, 0, h - 0.04, w, h, d);
        if (f.type === 'kitchen') {
          doors(body, 0.1, h - 0.1, Math.max(2, Math.round(w / 0.6)));
          bx(mat('#8d9195'), -w * 0.25, 0.02, h, Math.min(0.7, w * 0.3), h + 0.002, d * 0.6);
          bx(dark, w * 0.27, 0.02, h, Math.min(0.6, w * 0.26), h + 0.008, d * 0.6);
          cy(metal, -w * 0.25, -d / 2 + 0.1, h, 0.018, h + 0.25, 0.018); bx(metal, -w * 0.25, -d / 2 + 0.19, h + 0.23, 0.03, h + 0.26, 0.18);
        }
      } else if (f.type === 'toilet') {
        bx(white, 0, -d / 2 + 0.1, 0.35, w, Math.max(0.55, h), 0.18);
        cy(white, 0, 0.08, 0, 0.13, 0.38, Math.min(0.19, w / 2)); cy(white, 0, 0.08, 0.38, Math.min(0.2, w / 2), 0.42, Math.min(0.2, w / 2));
      } else if (f.type === 'vanity') {
        bx(body, 0, 0, 0, w, 0.8, d); bx(metal, 0, 0, 0.8, w, 0.83, d); doors(body, 0.1, 0.75, 2);
        bx(mat('#b8cbd6', { emissive: 0.3 }), 0, -d / 2 + 0.02, 1.05, w - 0.04, h, 0.02);
      } else if (f.type === 'bath') {
        const bt = S.add(mat('#dfe6e8', { pattern: 'tile' }), grp);
        S.quad(bt, P(-w / 2, d / 2), P(w / 2, d / 2), P(w / 2, -d / 2), P(-w / 2, -d / 2), [0, 1, 0]);
        const tw = w - 0.04, td = Math.min(0.8, d * 0.5), z = -d / 2 + td / 2 + 0.02;
        for (const j of [-1, 1]) bx(white, 0, z + j * (td / 2 - 0.04), 0, tw, 0.5, 0.08);
        for (const i of [-1, 1]) bx(white, i * (tw / 2 - 0.04), z, 0, 0.08, 0.5, td);
        bx(mat('#a9d4df'), 0, z, 0, tw - 0.16, 0.36, td - 0.16);
      } else if (f.type === 'washpan') {
        bx(white, 0, 0, 0, w, 0.08, d);
      } else if (f.type === 'fridge') {
        bx(mat('#d5d7d8'), 0, 0, 0, w, h, d); bx(dark, 0, d / 2, h * 0.42, w, h * 0.42 + 0.008, 0.004); bx(metal, w * 0.36, d / 2 + 0.015, h * 0.5, 0.025, h * 0.75, 0.025);
      } else if (f.type === 'wallcab') {
        const y = Math.min(CH - h - 0.02, 1.6);
        bx(body, 0, 0, y, w, y + h, d); doors(body, y, y + h, Math.max(2, Math.round(w / 0.45)));
      } else {
        bx(f.type === 'other' || f.type === 'loose' ? mat('#c9c6c0') : body, 0, 0, 0, w, h, d);
        if (f.type === 'storage' || f.type === 'shoebox') doors(body, 0.04, h - 0.04, Math.max(2, Math.round(w / 0.45)));
      }
    }

    // ---------- 照明 ----------
    const L = spec.lights || {};
    const tone = { warm: ['#ffd9a0', [1.0, 0.78, 0.52]], neutral: ['#fff1d8', [1.0, 0.92, 0.78]], day: ['#f4f8ff', [0.92, 0.95, 1.0]] }[L.tone || 'warm'];
    const gain = night ? 1 : 0.22;
    const glow = mat(tone[0], { emissive: 1 });
    const col = (k) => tone[1].map((v) => v * k * gain);
    const pos = NZ.persLightPos(p, room, L);
    const nd = pos.down.length;
    for (const [mx, mz] of pos.down) {
      const x = mx / 1000, z = mz / 1000;
      S.cyl(mat('#e9e9e6'), 'ceil', x, CH - 0.012, z, 0.065, CH, 0.065);
      S.cyl(glow, 'ceil', x, CH - 0.014, z, 0.045, CH - 0.012, 0.045);
      lights.push({ p: [x, CH - 0.06, z], c: col(Math.min(0.62, 2.4 / nd + 0.12)), k: 0.38, spot: 1 });
    }
    for (const [mx, mz] of pos.ceiling) {
      S.cyl(glow, 'ceil', mx / 1000, CH - 0.09, mz / 1000, 0.28, CH - 0.01, 0.32);
      lights.push({ p: [mx / 1000, CH - 0.35, mz / 1000], c: col(0.8), k: 0.14, spot: 0 });
    }
    const np = pos.pendant.length;
    for (const [mx, mz] of pos.pendant) {
      const x = mx / 1000, z = mz / 1000, y = Math.min(1.55, CH - 0.5);
      S.cyl(mat('#2f3033'), null, x, y + 0.16, z, 0.006, CH, 0.006, false, 8);
      S.cyl(mat('#3a3b3f'), null, x, y, z, 0.17, y + 0.17, 0.05, false);
      S.cyl(glow, null, x, y + 0.02, z, 0.07, y + 0.07, 0.04);
      lights.push({ p: [x, y - 0.02, z], c: col(0.55 / Math.sqrt(np)), k: 0.5, spot: 1 });
    }
    if (+L.indirect) {
      // 選んだ面の天井ぎわに、幕板で隠した光
      const side = FR[L.side] ? L.side : 'A', F = FR[side], len = side === 'A' || side === 'C' ? W : Dp;
      const bar = (m, h0, h1, y0, y1, d0, d1) => {
        const a = F.at(h0, y0, d0), c = F.at(h1, y1, d1);
        S.box(m, side, (a[0] + c[0]) / 2, y0, (a[2] + c[2]) / 2, Math.abs(c[0] - a[0]), y1, Math.abs(c[2] - a[2]));
      };
      bar(finish(spec.ceil, 0), 0, len, CH - 0.16, CH - 0.07, 0.14, 0.16);
      bar(glow, 0.02, len - 0.02, CH - 0.15, CH - 0.13, 0.045, 0.095);
      for (const t of [0.2, 0.5, 0.8]) lights.push({ p: F.at(len * t, CH - 0.1, 0.12), c: col(0.3), k: 0.9, spot: 0 });
    }

    return { meshes: S.meshes, lights: lights.slice(0, MAXL), min: [x0, 0, z0], max: [x1, CH, z1], W, D: Dp, CH, center: [cx, CH / 2, cz], night, fixtureLights: nd + (+L.ceiling || 0) + np + (+L.indirect || 0) };
  }

  // ---------- WebGL ----------
  const VS = `attribute vec3 aP; attribute vec3 aN; attribute vec2 aT; uniform mat4 uVP; uniform float uScale;
    varying vec3 vP; varying vec3 vN; varying vec2 vT;
    void main(){ vP=aP; vN=aN; vT=aT/uScale; gl_Position=uVP*vec4(aP,1.0); }`;
  const FS = `precision mediump float;
    varying vec3 vP; varying vec3 vN; varying vec2 vT;
    uniform vec3 uColor; uniform sampler2D uTex; uniform float uUseTex, uAlpha, uEmissive, uAO, uNight;
    uniform vec3 uMin, uMax, uEye;
    uniform vec3 uLP[${MAXL}]; uniform vec3 uLC[${MAXL}]; uniform vec2 uLK[${MAXL}];
    float edge(float d){ return mix(0.74, 1.0, smoothstep(0.0, 0.42, d)); }
    void main(){
      vec3 base = uUseTex > 0.5 ? texture2D(uTex, vT).rgb : uColor;
      vec3 n = normalize(vN);
      if (dot(n, uEye - vP) < 0.0) n = -n;
      // 面の向きで少し明るさを変えて、角が分かるようにする
      float face = abs(n.y) > 0.5 ? (n.y > 0.0 ? 0.90 : 0.86) : (abs(n.x) > 0.5 ? 0.80 : 0.88);
      vec3 light = mix(vec3(face), vec3(face * 0.52), uNight);
      for (int i = 0; i < ${MAXL}; i++) {
        vec3 d = uLP[i] - vP;
        float r2 = dot(d, d);
        vec3 l = d / sqrt(r2 + 0.0001);
        float cone = mix(1.0, smoothstep(0.25, 0.85, l.y), uLK[i].y);
        light += uLC[i] * max(dot(n, l), 0.0) * cone / (1.0 + r2 * uLK[i].x);
      }
      // 部屋の隅の陰り
      if (uAO > 0.5) {
        float ax = min(vP.x - uMin.x, uMax.x - vP.x), ay = min(vP.y - uMin.y, uMax.y - vP.y), az = min(vP.z - uMin.z, uMax.z - vP.z);
        float ao = abs(n.y) > 0.5 ? edge(ax) * edge(az) : abs(n.x) > 0.5 ? edge(ay) * edge(az) : edge(ay) * edge(ax);
        light *= ao;
      }
      vec3 c = base * light;
      // 明るすぎる部分は、白く飛ばないようにやわらかく抑える
      c = mix(c, 0.86 + 0.14 * (1.0 - exp(-(c - 0.86) / 0.14)), step(0.86, c));
      c = mix(c, base, uEmissive);
      gl_FragColor = vec4(c, uAlpha);
    }`;

  function perspective(fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
  }
  function lookAt(e, t) {
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const z = norm(sub(e, t)), x = norm(cross([0, 1, 0], z)), y = cross(z, x);
    return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1];
  }
  const mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };

  // cam: { yaw, pitch, dist, ty(注視点の高さ), fov(横の画角・度) }。yaw=0 は北(A面)を向く
  function eyeOf(scene, cam) {
    const t = [scene.center[0], cam.ty, scene.center[2]], cp = Math.cos(cam.pitch);
    return { t, e: [t[0] - Math.sin(cam.yaw) * cp * cam.dist, t[1] + Math.sin(cam.pitch) * cam.dist, t[2] + Math.cos(cam.yaw) * cp * cam.dist] };
  }

  function createRenderer(canvas) {
    const gl = canvas.getContext('webgl', { antialias: true, preserveDrawingBuffer: true, alpha: false });
    if (!gl) return null;
    const shader = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    const U = {}, A = {};
    for (const k of ['uVP', 'uScale', 'uColor', 'uTex', 'uUseTex', 'uAlpha', 'uEmissive', 'uAO', 'uNight', 'uMin', 'uMax', 'uEye', 'uLP', 'uLC', 'uLK']) U[k] = gl.getUniformLocation(prog, k);
    for (const k of ['aP', 'aN', 'aT']) { A[k] = gl.getAttribLocation(prog, k); gl.enableVertexAttribArray(A[k]); }

    const textures = new Map();
    function texture(pattern, hex) {
      const key = pattern + hex;
      if (textures.has(key)) return textures.get(key);
      if (textures.size > 60) { for (const t of textures.values()) gl.deleteTexture(t.tex); textures.clear(); }
      const p = paint(pattern, hex), tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, p.canvas);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      const t = { tex, size: p.size };
      textures.set(key, t);
      return t;
    }

    let scene = null, buffers = [];
    function setScene(s) {
      for (const b of buffers) gl.deleteBuffer(b.buf);
      scene = s;
      buffers = s.meshes.filter((m) => m.v.length).map((m) => {
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.v), gl.STATIC_DRAW);
        return { buf, n: m.v.length / 8, mat: m.mat, group: m.group };
      });
    }

    function draw(cam) {
      if (!scene) return;
      const w = canvas.width, h = canvas.height, aspect = w / h;
      const { e, t } = eyeOf(scene, cam);
      const fovy = 2 * Math.atan(Math.tan((cam.fov * Math.PI) / 360) / aspect);
      const vp = mul(perspective(fovy, aspect, 0.05, 200), lookAt(e, t));
      gl.viewport(0, 0, w, h);
      gl.clearColor(0.914, 0.894, 0.855, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.uniformMatrix4fv(U.uVP, false, vp);
      gl.uniform3fv(U.uEye, e);
      gl.uniform3fv(U.uMin, scene.min);
      gl.uniform3fv(U.uMax, scene.max);
      gl.uniform1f(U.uNight, scene.night ? 1 : 0);
      const lp = new Float32Array(MAXL * 3), lc = new Float32Array(MAXL * 3), lk = new Float32Array(MAXL * 2);
      scene.lights.forEach((l, i) => { lp.set(l.p, i * 3); lc.set(l.c, i * 3); lk.set([l.k, l.spot], i * 2); });
      gl.uniform3fv(U.uLP, lp); gl.uniform3fv(U.uLC, lc); gl.uniform2fv(U.uLK, lk);
      gl.uniform1i(U.uTex, 0);
      // カメラが外側にある面(壁・天井)は描かない = 手前の壁を透かして部屋の中を見る
      const [x0, , z0] = scene.min, [x1, y1, z1] = scene.max;
      const hidden = { A: e[2] < z0, B: e[0] > x1, C: e[2] > z1, D: e[0] < x0, ceil: e[1] > y1 };
      const one = (b) => {
        const m = b.mat;
        gl.bindBuffer(gl.ARRAY_BUFFER, b.buf);
        gl.vertexAttribPointer(A.aP, 3, gl.FLOAT, false, 32, 0);
        gl.vertexAttribPointer(A.aN, 3, gl.FLOAT, false, 32, 12);
        gl.vertexAttribPointer(A.aT, 2, gl.FLOAT, false, 32, 24);
        const tx = m.pattern ? texture(m.pattern, m.hex) : null;
        if (tx) gl.bindTexture(gl.TEXTURE_2D, tx.tex);
        gl.uniform1f(U.uUseTex, tx ? 1 : 0);
        gl.uniform1f(U.uScale, tx ? tx.size : 1);
        gl.uniform3fv(U.uColor, m.color);
        gl.uniform1f(U.uAlpha, m.alpha);
        gl.uniform1f(U.uEmissive, m.emissive);
        gl.uniform1f(U.uAO, m.ao);
        gl.drawArrays(gl.TRIANGLES, 0, b.n);
      };
      const visible = buffers.filter((b) => !(b.group && hidden[b.group]));
      gl.disable(gl.BLEND); gl.depthMask(true);
      visible.filter((b) => b.mat.alpha >= 1).forEach(one);
      gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      visible.filter((b) => b.mat.alpha < 1).forEach(one);
      gl.depthMask(true);
    }
    return { gl, setScene, draw, maxSize: gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) };
  }

  NZ.persGL = { build, createRenderer };
})();
