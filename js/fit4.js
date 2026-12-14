// 下図を「4つの角 + 図面に印字してある横・縦の寸法」にぴったり合わせる
// 写真の台形・傾き・縦横の縮み方の違いがあっても、4点が指定の寸法の長方形になるように画像を作り直す
(function () {
  const NZ = (window.NZ = window.NZ || {});

  // from の4点を to の4点へ移す射影変換の係数(8個)
  function homography(from, to) {
    const A = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = from[i], [X, Y] = to[i];
      A.push([x, y, 1, 0, 0, 0, -x * X, -y * X, X]);
      A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y, Y]);
    }
    for (let c = 0; c < 8; c++) {
      let p = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      if (Math.abs(A[p][c]) < 1e-10) return null;
      [A[c], A[p]] = [A[p], A[c]];
      for (let r = 0; r < 8; r++) {
        if (r === c) continue;
        const k = A[r][c] / A[c][c];
        for (let j = c; j < 9; j++) A[r][j] -= k * A[c][j];
      }
    }
    return A.map((row, i) => row[8] / row[i]);
  }
  const apply = (h, x, y) => { const w = h[6] * x + h[7] * y + 1; return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w, w]; };

  // 左上→右上→右下→左下の順で、へこみのない四角形かどうか
  function convex(q) {
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
      if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) <= 0) return false;
    }
    return true;
  }

  // quad(画像のpx) が 横 widthMm × 縦 heightMm の長方形になる画像を作る
  // 返り値: { src, w, h, mmPerPx, left, top }  left/top は、できた画像の中の左上の角の位置(px)
  NZ.warpToRect = function (img, quad, widthMm, heightMm) {
    if (!convex(quad)) return null;
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const len = (a, b) => Math.hypot(quad[a][0] - quad[b][0], quad[a][1] - quad[b][1]);
    let s = ((len(0, 1) + len(3, 2)) / widthMm + (len(0, 3) + len(1, 2)) / heightMm) / 4; // 出力の 1mm あたりの px
    let bounds, W, H;
    const rectAt = () => [[0, 0], [widthMm * s, 0], [widthMm * s, heightMm * s], [0, heightMm * s]];
    for (let pass = 0; pass < 2; pass++) {
      const rect = rectAt(), fwd = homography(quad, rect);
      if (!fwd) return null;
      const rw = widthMm * s, rh = heightMm * s, m = Math.max(rw, rh);
      const cs = [[0, 0], [iw, 0], [iw, ih], [0, ih]].map(([x, y]) => apply(fwd, x, y));
      const ok = cs.every((c) => c[2] > 0.2);
      const xs = ok ? cs.map((c) => c[0]) : [-m, rw + m], ys = ok ? cs.map((c) => c[1]) : [-m, rh + m];
      bounds = { x0: Math.max(-m, Math.min(0, ...xs)), y0: Math.max(-m, Math.min(0, ...ys)), x1: Math.min(rw + m, Math.max(rw, ...xs)), y1: Math.min(rh + m, Math.max(rh, ...ys)) };
      W = bounds.x1 - bounds.x0; H = bounds.y1 - bounds.y0;
      if (Math.max(W, H) <= 3000) break;
      s *= 3000 / Math.max(W, H);
    }
    W = Math.round(W); H = Math.round(H);
    const inv = homography(rectAt(), quad);
    if (!inv) return null;
    const src = document.createElement('canvas');
    src.width = iw; src.height = ih;
    const sctx = src.getContext('2d', { willReadFrequently: true });
    sctx.fillStyle = '#fff'; sctx.fillRect(0, 0, iw, ih);
    sctx.drawImage(img, 0, 0);
    const sd = sctx.getImageData(0, 0, iw, ih).data;
    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const octx = out.getContext('2d');
    const od = octx.createImageData(W, H), o = od.data;
    for (let py = 0; py < H; py++) {
      for (let px = 0; px < W; px++) {
        const [x, y, w] = apply(inv, px + 0.5 + bounds.x0, py + 0.5 + bounds.y0);
        const j = (py * W + px) * 4, sx = x - 0.5, sy = y - 0.5;
        o[j + 3] = 255;
        if (w <= 0 || sx < -0.5 || sy < -0.5 || sx > iw - 0.5 || sy > ih - 0.5) { o[j] = o[j + 1] = o[j + 2] = 255; continue; }
        const xa = Math.max(0, Math.floor(sx)), ya = Math.max(0, Math.floor(sy)), xb = Math.min(iw - 1, xa + 1), yb = Math.min(ih - 1, ya + 1);
        const fx = Math.max(0, sx - xa), fy = Math.max(0, sy - ya);
        const i00 = (ya * iw + xa) * 4, i10 = (ya * iw + xb) * 4, i01 = (yb * iw + xa) * 4, i11 = (yb * iw + xb) * 4;
        for (let c = 0; c < 3; c++) o[j + c] = (sd[i00 + c] * (1 - fx) + sd[i10 + c] * fx) * (1 - fy) + (sd[i01 + c] * (1 - fx) + sd[i11 + c] * fx) * fy;
      }
    }
    octx.putImageData(od, 0, 0);
    return { src: out.toDataURL('image/jpeg', 0.92), w: W, h: H, mmPerPx: 1 / s, left: -bounds.x0, top: -bounds.y0 };
  };

  // 4つの角を合わせる画面。onDone(quad, 横mm, 縦mm) は、失敗したら false を返す
  NZ.openCornerFit = function ({ img, quad, root, toast, num, onDone }) {
    const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
    const q = (quad || [[iw * 0.25, ih * 0.2], [iw * 0.75, ih * 0.2], [iw * 0.75, ih * 0.8], [iw * 0.25, ih * 0.8]]).map((p) => [p[0], p[1]]);
    const el = document.createElement('div');
    el.className = 'fit4';
    el.innerHTML = `<div class="fit4-head"><b>図面の寸法で下図を合わせる</b>
        <span>4つの丸を、印字の寸法が測っている角(寸法線の端を伸ばした所)に合わせます。指2本かホイールで拡大すると正確に置けます。</span></div>
      <div class="fit4-stage"><canvas></canvas><div class="fit4-zoom"><button type="button" data-z="1.6">＋</button><button type="button" data-z="0.625">−</button></div></div>
      <div class="fit4-foot"><p class="fit4-msg" role="alert"></p><label>横の寸法 (mm)<input name="fw" inputmode="decimal" placeholder="例 4500"></label><label>縦の寸法 (mm)<input name="fh" inputmode="decimal" placeholder="例 8130"></label>
        <button type="button" data-act="cancel">キャンセル</button><button type="button" class="primary" data-act="ok">この寸法に合わせる</button></div>`;
    root.appendChild(el);
    const stage = el.querySelector('.fit4-stage'), cv = stage.querySelector('canvas'), g = cv.getContext('2d');
    let z = 1, ox = 0, oy = 0, cur = 0, W = 0, H = 0;
    const toScr = (p) => [p[0] * z + ox, p[1] * z + oy];

    function fit() {
      const r = stage.getBoundingClientRect(), d = window.devicePixelRatio || 1;
      W = r.width; H = r.height;
      cv.width = W * d; cv.height = H * d; cv.style.width = W + 'px'; cv.style.height = H + 'px';
      z = Math.min(W / iw, H / ih) * 0.96;
      ox = (W - iw * z) / 2; oy = (H - ih * z) / 2;
      draw();
    }
    function draw(loupe) {
      const d = window.devicePixelRatio || 1;
      g.setTransform(d, 0, 0, d, 0, 0);
      g.clearRect(0, 0, W, H);
      g.drawImage(img, ox, oy, iw * z, ih * z);
      const pts = q.map(toScr);
      // 辺を画面の端まで伸ばした線(寸法の引き出し線と合わせる目安)
      g.lineWidth = 1; g.strokeStyle = 'rgba(226,84,47,.45)'; g.setLineDash([6, 5]);
      for (let i = 0; i < 4; i++) {
        const a = pts[i], b = pts[(i + 1) % 4], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l;
        g.beginPath(); g.moveTo(a[0] - ux * 4000, a[1] - uy * 4000); g.lineTo(b[0] + ux * 4000, b[1] + uy * 4000); g.stroke();
      }
      g.setLineDash([]); g.lineWidth = 1.5; g.strokeStyle = '#e2542f';
      g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.stroke();
      pts.forEach((p, i) => {
        g.lineWidth = i === cur ? 3 : 2;
        g.beginPath(); g.arc(p[0], p[1], 13, 0, Math.PI * 2); g.stroke();
        g.lineWidth = 1; g.beginPath(); g.moveTo(p[0] - 5, p[1]); g.lineTo(p[0] + 5, p[1]); g.moveTo(p[0], p[1] - 5); g.lineTo(p[0], p[1] + 5); g.stroke();
      });
      if (loupe) { // 指で隠れる所を、上の隅に大きく見せる
        const R = 70, m = 4, p = q[cur], sp = pts[cur];
        const lx = sp[0] < W / 2 ? W - R - 12 : R + 12, ly = R + 12, k = z * m;
        g.save(); g.beginPath(); g.arc(lx, ly, R, 0, Math.PI * 2); g.clip();
        g.fillStyle = '#fff'; g.fill();
        g.drawImage(img, lx - p[0] * k, ly - p[1] * k, iw * k, ih * k);
        g.lineWidth = 1; g.strokeStyle = '#e2542f';
        g.beginPath(); g.moveTo(lx - R, ly); g.lineTo(lx + R, ly); g.moveTo(lx, ly - R); g.lineTo(lx, ly + R); g.stroke();
        g.restore();
        g.lineWidth = 2; g.strokeStyle = '#222'; g.beginPath(); g.arc(lx, ly, R, 0, Math.PI * 2); g.stroke();
      }
    }
    function zoomAt(f, x, y) {
      const nz = Math.max(Math.min(W / iw, H / ih) * 0.5, Math.min(12, z * f));
      ox = x - ((x - ox) * nz) / z; oy = y - ((y - oy) * nz) / z; z = nz;
      draw();
    }
    const local = (ev) => { const r = cv.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
    const ptrs = new Map();
    let drag = null;
    cv.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      try { cv.setPointerCapture(ev.pointerId); } catch (e) { /* 合成イベント */ }
      const p = local(ev);
      ptrs.set(ev.pointerId, p);
      if (ptrs.size > 1) { drag = null; return; }
      let best = -1, bd = 34;
      q.forEach((c, i) => { const s = toScr(c), d = Math.hypot(s[0] - p[0], s[1] - p[1]); if (d < bd) { bd = d; best = i; } });
      if (best >= 0) { cur = best; drag = { i: best, at: p, from: q[best].slice() }; draw(true); } else drag = { at: p, ox, oy };
    });
    cv.addEventListener('pointermove', (ev) => {
      if (!ptrs.has(ev.pointerId)) return;
      const p = local(ev), prev = ptrs.get(ev.pointerId);
      ptrs.set(ev.pointerId, p);
      if (ptrs.size === 2) {
        const o = [...ptrs.entries()].find(([id]) => id !== ev.pointerId)[1];
        const d0 = Math.hypot(prev[0] - o[0], prev[1] - o[1]) || 1, d1 = Math.hypot(p[0] - o[0], p[1] - o[1]);
        ox += (p[0] - prev[0]) / 2; oy += (p[1] - prev[1]) / 2;
        zoomAt(d1 / d0, (p[0] + o[0]) / 2, (p[1] + o[1]) / 2);
      } else if (drag && drag.i !== undefined) {
        q[drag.i] = [drag.from[0] + (p[0] - drag.at[0]) / z, drag.from[1] + (p[1] - drag.at[1]) / z];
        draw(true);
      } else if (drag) { ox = drag.ox + p[0] - drag.at[0]; oy = drag.oy + p[1] - drag.at[1]; draw(); }
    });
    const up = (ev) => { ptrs.delete(ev.pointerId); if (!ptrs.size) drag = null; draw(); };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const p = local(ev);
      if (ev.ctrlKey || ev.metaKey) zoomAt(Math.exp(-ev.deltaY * 0.01), p[0], p[1]);
      else if (ev.deltaMode === 0 && (ev.deltaX || Math.abs(ev.deltaY) < 50)) { ox -= ev.deltaX; oy -= ev.deltaY; draw(); }
      else zoomAt(ev.deltaY < 0 ? 1.25 : 0.8, p[0], p[1]);
    }, { passive: false });
    el.querySelectorAll('[data-z]').forEach((b) => b.addEventListener('click', () => { const s = toScr(q[cur]); ox += W / 2 - s[0]; oy += H / 2 - s[1]; zoomAt(+b.dataset.z, W / 2, H / 2); }));

    const onKey = (ev) => {
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
      if (ev.key === 'Escape') close();
      else if (step && ev.target.tagName !== 'INPUT') { q[cur] = [q[cur][0] + step[0] / z, q[cur][1] + step[1] / z]; draw(true); }
      else return;
      ev.preventDefault(); ev.stopPropagation();
    };
    const close = () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', fit); el.remove(); };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', fit);
    el.querySelector('[data-act=cancel]').addEventListener('click', close);
    const msg = el.querySelector('.fit4-msg'), okBtn = el.querySelector('[data-act=ok]');
    const fields = [el.querySelector('[name=fw]'), el.querySelector('[name=fh]')];
    const fail = (text) => { msg.textContent = text; okBtn.disabled = false; okBtn.textContent = 'この寸法に合わせる'; };
    fields.forEach((i) => i.addEventListener('input', () => { i.classList.remove('ng'); msg.textContent = ''; }));
    okBtn.addEventListener('click', () => {
      const v = fields.map((i) => num(i.value));
      fields.forEach((i, k) => i.classList.toggle('ng', !(v[k] > 100)));
      if (!v.every((n) => n > 100)) { fail('横と縦の寸法を入れてください(灰色の数字は例で、入力されていません)'); fields.find((i) => i.classList.contains('ng')).focus(); return; }
      if (!convex(q)) { fail('4つの丸は、左上・右上・右下・左下の順に四角くなるように置いてください'); return; }
      msg.textContent = ''; okBtn.disabled = true; okBtn.textContent = '合わせています…';
      setTimeout(() => { // ボタンの表示を先に変える
        try {
          if (onDone(q, v[0], v[1]) !== false) close();
          else fail('合わせられませんでした。4つの丸の位置を確かめてください');
        } catch (e) { fail('合わせられませんでした(' + (e && e.message || e) + ')'); }
      }, 30);
    });
    fit();
  };
})();
