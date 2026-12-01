// 壁と室名まで入った架空のサンプル図面(展開図・パース・見積の確認用)
// 実在の物件の図面・物件名・部屋番号・会社名は入れないこと。
(function () {
  const NZ = window.NZ;

  NZ.makeSample = function (settings) {
    const p = NZ.newProject(settings);
    p.meta.name = 'サンプル図面（架空の間取り・壁入り）';

    const W = (x1, y1, x2, y2, thick, kind, segments) => ({ id: NZ.uid(), x1, y1, x2, y2, thick, just: 'center', kind, height: 2400, segments: segments || [] });
    const gap = (len) => ({ type: 'wall', len });
    const open = (type, len, more) => Object.assign({ type, len }, more);

    p.walls = [
      // 外周(時計回り)
      W(75, 75, 6295, 75, 150, 'existing', [gap(5225), open('entrance', 800)]),
      W(6295, 75, 6295, 9025, 150, 'existing'),
      W(6295, 9025, 75, 9025, 150, 'existing', [gap(1495), open('windowSliding', 3400, { bot: 0, ht: 2000, panels: 4 })]),
      W(75, 9025, 75, 75, 150, 'existing', [gap(1625), open('windowSliding', 1800, { panels: 2 }), gap(2900), open('windowSliding', 1700, { panels: 2 })]),
      // 間仕切り
      W(75, 3640, 6295, 3640, 120, 'existing', [gap(1125), open('door', 800), gap(1850), open('door', 750)]),
      W(3640, 75, 3640, 3640, 120, 'existing'),
      W(5050, 75, 5050, 2050, 120, 'existing'),
      W(3640, 2050, 6295, 2050, 120, 'existing', [gap(510), open('door', 750)]),
    ];

    const L = (text, x, y) => ({ id: NZ.uid(), text, x, y });
    p.labels = [L('LDK', 3000, 8000), L('寝室', 1900, 2300), L('浴室', 4350, 500), L('玄関', 5600, 1100), L('廊下', 5100, 2900)];

    p.floors = [
      { id: NZ.uid(), type: 'flooring', x: 150, y: 3700, w: 6070, h: 5250 },
      { id: NZ.uid(), type: 'flooring', x: 150, y: 150, w: 3430, h: 3430 },
    ];

    // x, y は中心。rot は背面の向き(0=上 90=右 180=下 270=左)
    const F = (type, x, y, w, d, h, rot) => ({ id: NZ.uid(), type, x, y, w, d, h, rot, label: '', model: '' });
    p.fixtures = [
      F('kitchen', 5895, 5900, 2550, 650, 850, 90),
      F('fridge', 5870, 7600, 700, 700, 1800, 90),
      F('table', 4150, 5600, 1350, 800, 700, 90),
      F('chair', 3500, 5600, 450, 500, 800, 270),
      F('chair', 4800, 5600, 450, 500, 800, 90),
      F('sofa', 2350, 6500, 2000, 900, 800, 90),
      F('tvboard', 375, 6500, 1500, 450, 450, 270),
      F('bed', 1175, 800, 1250, 2050, 450, 270),
      F('storage', 3280, 1100, 1800, 600, 2000, 90),
      F('bath', 4345, 950, 1200, 1600, 2000, 0),
      F('vanity', 5970, 2850, 750, 500, 1850, 90),
      F('shoebox', 6045, 1500, 900, 350, 900, 90),
    ];
    return p;
  };
})();
