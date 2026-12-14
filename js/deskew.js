// 下図の歪みを直す(端末内の画像処理)。
// 写真やスキャンの下図は、傾き・ななめのゆがみ・遠近(台形)で、壁が直角に交わらないことがある。
// 縦の線がいちばん縦に、横の線がいちばん横にそろう変形を探して、画像を作り直す。
(function () {
  const NZ = (window.NZ = window.NZ || {});

  // 変形: X = (x + a*y) / w, Y = (b*x + y) / w, w = 1 + g*x + h*y (x, y は画像の中心が 0、長辺の半分が 1)
  const warp = (m, x, y) => { const w = 1 + m.g * x + m.h * y; return [(x + m.a * y) / w, (m.b * x + y) / w]; };

  // 線の縁の点を、縦の線のもの(左右に明るさが変わる)と横の線のものに分けて拾う
  function edgePoints(img) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const k = Math.min(1, 1100 / Math.max(iw, ih));
    const W = Math.round(iw * k), H = Math.round(ih * k);
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.drawImage(img, 0, 0, W, H);
    const px = ctx.getImageData(0, 0, W, H).data;
    const g = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) g[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
    const V = [], Hs = [], half = Math.max(W, H) / 2;
    // 画像の外枠(紙の縁や余白の境目)は使わない
    const mx = Math.round(W * 0.02) + 1, my = Math.round(H * 0.02) + 1;
    for (let y = my; y < H - my; y++) for (let x = mx; x < W - mx; x++) {
      const i = y * W + x;
      const gx = g[i - W + 1] + 2 * g[i + 1] + g[i + W + 1] - g[i - W - 1] - 2 * g[i - 1] - g[i + W - 1];
      const gy = g[i + W - 1] + 2 * g[i + W] + g[i + W + 1] - g[i - W - 1] - 2 * g[i - W] - g[i - W + 1];
      const ax = Math.abs(gx), ay = Math.abs(gy);
      if (Math.max(ax, ay) < 90) continue;
      if (ax > ay * 1.7) V.push([(x - W / 2) / half, (y - H / 2) / half]);
      else if (ay > ax * 1.7) Hs.push([(x - W / 2) / half, (y - H / 2) / half]);
    }
    const thin = (a, n) => { if (a.length <= n) return a; const s = a.length / n, out = []; for (let i = 0; i < n; i++) out.push(a[Math.floor(i * s + ((i * 0.618) % 1) * s)]); return out; };
    return { V: thin(V, 7000), H: thin(Hs, 7000) };
  }

  // 点を1方向に投影した分布の「とがり具合」。線がそろうほど大きい
  const BINS = 700;
  const hist = new Float32Array(BINS + 2);
  function sharpness(pts, m, axis) {
    if (!pts.length) return 0;
    const vals = new Float32Array(pts.length);
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const v = warp(m, pts[i][0], pts[i][1])[axis];
      vals[i] = v; if (v < lo) lo = v; if (v > hi) hi = v;
    }
    hist.fill(0);
    const s = (BINS - 1) / (hi - lo || 1);
    for (let i = 0; i < vals.length; i++) {
      const t = (vals[i] - lo) * s, j = t | 0, f = t - j;
      hist[j] += 1 - f; hist[j + 1] += f;
    }
    let sum = 0;
    for (let j = 0; j < BINS + 1; j++) { const v = (hist[j] * 2 + hist[j - 1 < 0 ? 0 : j - 1] + hist[j + 1]) / 4; sum += v * v; }
    return sum / (pts.length * pts.length);
  }

  /** @returns { m, strong } strong=直す必要があり、直した効果もはっきりしている */
  NZ.estimateDeskew = function (img) {
    const e = edgePoints(img);
    if (e.V.length < 300 || e.H.length < 300) return null;
    const zero = { a: 0, b: 0, g: 0, h: 0 };
    const sv = (m) => sharpness(e.V, m, 0), sh = (m) => sharpness(e.H, m, 1);
    // まず粗く総当たり: 縦の線(傾き a と 上下の遠近 h)、横の線(傾き b と 左右の遠近 g)
    const search = (score, ka, kp) => {
      let best = { a: 0, p: 0, s: score(zero) };
      for (let a = -0.36; a <= 0.3601; a += 0.012) for (let p = -0.3; p <= 0.3001; p += 0.03) {
        const s = score(Object.assign({}, zero, { [ka]: a, [kp]: p }));
        if (s > best.s) best = { a, p, s };
      }
      return best;
    };
    const v = search(sv, 'a', 'h'), h = search(sh, 'b', 'g');
    const m = { a: v.a, b: h.a, g: h.p, h: v.p };
    // 4つをまとめて細かく追い込む
    let cur = sv(m) / (sv(zero) || 1) + sh(m) / (sh(zero) || 1);
    const s0v = sv(zero) || 1, s0h = sh(zero) || 1;
    for (let step = 0.012; step > 0.0008; step /= 2) {
      let moved = true;
      for (let n = 0; moved && n < 12; n++) {
        moved = false;
        for (const k of ['a', 'b', 'g', 'h']) for (const d of [step, -step]) {
          const t = Object.assign({}, m, { [k]: m[k] + d });
          const s = sv(t) / s0v + sh(t) / s0h;
          if (s > cur + 1e-6) { m[k] = t[k]; cur = s; moved = true; }
        }
      }
    }
    const size = Math.max(Math.abs(m.a), Math.abs(m.b), Math.abs(m.g), Math.abs(m.h));
    // 0.5度ほど未満のゆがみや、そろい方がほとんど良くならない場合は、直さない
    return { m, strong: size > 0.009 && cur / 2 > 1.08 };
  };

  // 変形した画像を作る。戻り値は dataURL と大きさ。中心の付近の大きさは変えない
  NZ.applyDeskew = function (img, m) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const half = Math.max(iw, ih) / 2;
    const corners = [[-iw / 2, -ih / 2], [iw / 2, -ih / 2], [iw / 2, ih / 2], [-iw / 2, ih / 2]].map(([x, y]) => warp(m, x / half, y / half).map((v) => v * half));
    const x0 = Math.min(...corners.map((c) => c[0])), x1 = Math.max(...corners.map((c) => c[0]));
    const y0 = Math.min(...corners.map((c) => c[1])), y1 = Math.max(...corners.map((c) => c[1]));
    const k = Math.min(1, 3000 / Math.max(x1 - x0, y1 - y0)); // 大きくなりすぎないように
    const W = Math.round((x1 - x0) * k), H = Math.round((y1 - y0) * k);
    const src = document.createElement('canvas');
    src.width = iw; src.height = ih;
    const sctx = src.getContext('2d', { willReadFrequently: true });
    sctx.fillStyle = '#fff'; sctx.fillRect(0, 0, iw, ih);
    sctx.drawImage(img, 0, 0);
    const s = sctx.getImageData(0, 0, iw, ih).data;
    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const octx = out.getContext('2d');
    const d = octx.createImageData(W, H), o = d.data;
    for (let py = 0; py < H; py++) {
      const Y = (py / k + y0) / half;
      for (let px = 0; px < W; px++) {
        const X = (px / k + x0) / half;
        // 出力の点 (X, Y) が元の画像のどこかを解く: x(1 - gX) + y(a - hX) = X, x(b - gY) + y(1 - hY) = Y
        const p = 1 - m.g * X, q = m.a - m.h * X, r = m.b - m.g * Y, t = 1 - m.h * Y;
        const det = p * t - q * r;
        const sx = ((X * t - q * Y) / det) * half + iw / 2 - 0.5, sy = ((p * Y - r * X) / det) * half + ih / 2 - 0.5;
        const j = (py * W + px) * 4;
        o[j + 3] = 255;
        if (sx < -0.5 || sy < -0.5 || sx > iw - 0.5 || sy > ih - 0.5) { o[j] = o[j + 1] = o[j + 2] = 255; continue; }
        const xa = Math.max(0, Math.floor(sx)), ya = Math.max(0, Math.floor(sy)), xb = Math.min(iw - 1, xa + 1), yb = Math.min(ih - 1, ya + 1);
        const fx = Math.max(0, sx - xa), fy = Math.max(0, sy - ya);
        const i00 = (ya * iw + xa) * 4, i10 = (ya * iw + xb) * 4, i01 = (yb * iw + xa) * 4, i11 = (yb * iw + xb) * 4;
        for (let c = 0; c < 3; c++) o[j + c] = (s[i00 + c] * (1 - fx) + s[i10 + c] * fx) * (1 - fy) + (s[i01 + c] * (1 - fx) + s[i11 + c] * fx) * fy;
      }
    }
    octx.putImageData(d, 0, 0);
    return { src: out.toDataURL('image/jpeg', 0.9), w: W, h: H, scale: k };
  };
})();
