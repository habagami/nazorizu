// 架空のサンプル図面(展開図・パース・見積の確認用)
// アプリで作った架空の図面を取り込んだもの。
// 直すときはアプリで図面を直し、そのデータから作り直す。
// 寸法は部屋名による自動の内法(壁の面から面)で出る。芯々や外寸は入れない。
// 実在の物件の図面・物件名・部屋番号・会社名は入れないこと。
(function () {
  const NZ = window.NZ;

  const DATA = {
    "walls": [
      {"id":"ivqxj7r8ff69","x1":75,"y1":75,"x2":6295,"y2":75,"thick":150,"just":"center","kind":"existing","height":2400,"segments":[{"type":"wall","len":5225},{"type":"entrance","len":800}],"ext0":75,"ext1":75},
      {"id":"xvfkr0frff69","x1":6295,"y1":75,"x2":6295,"y2":9025,"thick":150,"just":"center","kind":"existing","height":2400,"segments":[],"ext0":75,"ext1":75},
      {"id":"0nw1eb68ff69","x1":6295,"y1":9025,"x2":75,"y2":9025,"thick":150,"just":"center","kind":"existing","height":2400,"segments":[{"type":"wall","len":1495},{"type":"windowSliding","len":3400,"bot":0,"ht":2000,"panels":4}],"ext0":75,"ext1":75},
      {"id":"xrz64g1jff69","x1":75,"y1":9025,"x2":75,"y2":75,"thick":150,"just":"center","kind":"existing","height":2400,"segments":[{"type":"wall","len":1625},{"type":"windowSliding","len":1800,"panels":2},{"type":"wall","len":2900},{"type":"windowSliding","len":1700,"panels":2}],"ext0":75,"ext1":75},
      {"id":"sbwzumxeff69","x1":75,"y1":3640,"x2":5100.07,"y2":3640,"thick":90,"just":"center","kind":"existing","height":2400,"segments":[{"type":"wall","len":75},{"type":"door","len":800},{"type":"wall","len":2300},{"type":"door","len":750}],"ext0":75,"ext1":95.07,"innerMode":true,"inner":4855},
      {"id":"am0hvy2dff69","x1":3205.23,"y1":69.9,"x2":3205.23,"y2":3634.9,"thick":120,"just":"center","kind":"existing","height":2400,"segments":[],"ext0":80.1,"ext1":39.9},
      {"id":"m1ssaoqrff69","x1":5050,"y1":75,"x2":5050,"y2":1990,"thick":90,"just":"center","kind":"existing","height":2400,"segments":[],"ext0":75,"ext1":0,"innerMode":true,"inner":1840},
      {"id":"591r58r2hg4p","x1":5050,"y1":1990,"x2":5050,"y2":3580,"thick":90,"kind":"existing","just":"center","segments":[],"innerMode":true,"ext0":0,"ext1":0,"height":2700,"inner":1590,"anchor":"start","assumeCorner":true},
      {"id":"ehnuejjilnm9","x1":3205.23,"y1":1850.91,"x2":5072.28,"y2":1850.91,"thick":90,"kind":"existing","just":"center","segments":[{"type":"folding","len":963,"hinge":"start","side":"right","panels":2},{"type":"wall","len":776.77}],"innerMode":true,"ext0":60,"ext1":67.28,"height":2700,"inner":1739.77,"anchor":"start","assumeCorner":true},
      {"id":"g9zbodcp175z","x1":5100.07,"y1":3640,"x2":6295.07,"y2":3640,"thick":90,"kind":"existing","just":"center","segments":[{"type":"door","len":980,"hinge":"start","side":"right"},{"type":"wall","len":139.93}],"innerMode":true,"ext0":0,"ext1":75.07,"height":2700,"inner":1120,"anchor":"start","assumeCorner":true}
    ],
    "columns": [],
    "fixtures": [
      {"id":"klvs213jff69","type":"kitchen","x":5895,"y":6845.71,"w":2550,"d":650,"h":850,"rot":90,"label":"","model":""},
      {"id":"i7bcxbhkff69","type":"fridge","x":5870,"y":8600,"w":700,"d":700,"h":1800,"rot":90,"label":"","model":""},
      {"id":"t2scp9m7ff69","type":"table","x":2440.29,"y":5462.8,"w":1350,"d":800,"h":700,"rot":180,"label":"","model":""},
      {"id":"7o7qdoa8ff69","type":"chair","x":2134.27,"y":4746.8,"w":450,"d":500,"h":800,"rot":0,"label":"","model":""},
      {"id":"98vxebgiff69","type":"chair","x":2147.28,"y":6182.39,"w":450,"d":500,"h":800,"rot":180,"label":"","model":""},
      {"id":"wxtnwcpzff69","type":"sofa","x":2237.98,"y":7915.87,"w":2000,"d":900,"h":800,"rot":90,"label":"","model":""},
      {"id":"p7y04x73ff69","type":"tvboard","x":437.74,"y":7888.79,"w":1500,"d":450,"h":450,"rot":270,"label":"","model":""},
      {"id":"f797034lff69","type":"bed","x":1175,"y":800,"w":1250,"d":2050,"h":450,"rot":270,"label":"","model":""},
      {"id":"r5ychcgrff69","type":"storage","x":2772.82,"y":1050,"w":1800,"d":600,"h":2000,"rot":90,"label":"","model":""},
      {"id":"5g3slrtiff69","type":"bath","x":4135,"y":950,"w":1740,"d":1600,"h":2000,"rot":0,"label":"","model":""},
      {"id":"zutzpwz5ff69","type":"vanity","x":4755,"y":2410,"w":750,"d":500,"h":1850,"rot":270,"label":"","model":""},
      {"id":"2rv7abvkff69","type":"shoebox","x":6045,"y":1500,"w":900,"d":350,"h":900,"rot":90,"label":"","model":""},
      {"id":"40d44ud6m4u4","x":4685,"y":3260,"type":"washpan","w":640,"d":640,"h":100,"rot":0,"model":"","label":""},
      {"id":"3rklgyk33szx","type":"chair","x":2856.69,"y":4712.51,"w":450,"d":500,"h":800,"rot":0,"label":"","model":""},
      {"id":"b1zzq5ku3wmm","type":"chair","x":2839.56,"y":6177.54,"w":450,"d":500,"h":800,"rot":180,"label":"","model":""},
      {"id":"ozu2dul349kb","x":1166.35,"y":7835.33,"type":"table","w":1000,"d":500,"h":400,"rot":90,"model":"","label":""},
      {"id":"xku1qzl5cedt","x":4609.06,"y":6513.18,"type":"counter","w":1800,"d":450,"h":700,"rot":90,"model":"","label":""}
    ],
    "labels": [
      {"id":"wmd8qo0iff69","text":"LDK","x":3000,"y":8000},
      {"id":"rw0m34d1ff69","text":"寝室","x":1900,"y":2300},
      {"id":"rdn3cm25ff69","text":"浴室","x":4350,"y":500},
      {"id":"jjxhi8ahff69","text":"玄関","x":5600,"y":1100},
      {"id":"7d0xadqd0t9n","x":5736.41,"y":2939.63,"text":"廊下","sub":"","size":3.5},
      {"id":"ssenmen01","text":"洗面室","x":3850,"y":2650}
    ],
    "dims": [],
    "zones": [],
    "floors": [
      {"id":"s5uca2biff69","type":"flooring","x":150,"y":3700,"w":6070,"h":5250},
      {"id":"av2rp1r7ff69","type":"flooring","x":150,"y":150,"w":3002.89,"h":3430},
      {"id":"lh9d4qxyn8r4","type":"flooring","size":150,"dir":"h","showName":false,"x":5072.28,"y":1850.91,"w":1223,"h":1789},
      {"id":"lx3tvdh60lkm","type":"tile","size":300,"dir":"h","showName":false,"x":5050,"y":75,"w":1167,"h":1755}
    ],
    "est": {"items":{},"extra":[],"taxRate":10},
    "pers": {"rooms":{"rw0m34d1ff69":{"lights":{"ceiling":1},"floor":{"pattern":"wood","color":"#5a3d2b","maker":"サンゲツ"},"wall":{"pattern":"cloth","color":"#cfcdc8","maker":"サンゲツ"},"ceil":{"pattern":"cloth","color":"#f4f2ee"},"base":{"color":"#f4f2ee"},"door":{"color":"#b98a58"},"sill":{"color":"#6b4a32"}},"wmd8qo0iff69":{"lights":{"pendant":2,"ceiling":1,"maker":"パナソニック","pos":{"ceiling":[[0.4366,0.8072]],"down":[[0.9555,0.7502],[0.9555,0.5033],[0.7414,0.6268],[0.7414,0.4653]]},"down":4,"tone":"neutral"},"floor":{"pattern":"sheet","color":"#e8e4dc","maker":"サンゲツ"},"wall":{"pattern":"plaster","color":"#f1ece1","maker":"サンゲツ"},"base":{"color":"#6b4a32"},"door":{"color":"#6b4a32"},"built":{"klvs213jff69":{"color":"#6b4a32"},"xku1qzl5cedt":{"color":"#6b4a32"}},"faces":{"A":{"pattern":"cloth","color":"#e3d6c2","maker":"","code":""},"B":{"pattern":"plaster","color":"#ddceb4","maker":"","code":""},"C":{"pattern":"plaster","color":"#ddceb4","maker":"","code":""},"D":{"pattern":"plaster","color":"#ddceb4","maker":"","code":""}}},"rdn3cm25ff69":{"floor":{"pattern":"wood","color":"#5a3d2b","maker":"サンゲツ"},"wall":{"pattern":"cloth","color":"#cfcdc8","maker":"サンゲツ"},"ceil":{"pattern":"cloth","color":"#f4f2ee"},"base":{"color":"#f4f2ee"},"door":{"color":"#b98a58"},"sill":{"color":"#6b4a32"}},"jjxhi8ahff69":{"floor":{"pattern":"wood","color":"#5a3d2b","maker":"サンゲツ"},"wall":{"pattern":"cloth","color":"#cfcdc8","maker":"サンゲツ"},"ceil":{"pattern":"cloth","color":"#f4f2ee"},"base":{"color":"#f4f2ee"},"door":{"color":"#b98a58"},"sill":{"color":"#6b4a32"}}}},
    "grid": {"xs":[],"ys":[],"visible":true,"ext":1500},
    "ignoredIssues": [
      "segsum:6dnoq42mgdgo",
      "gap:6dnoq42mgdgo,am0hvy2dff69:2",
      "swing:5g3slrtiff69,6dnoq42mgdgo:45",
      "gap:591r58r2hg4p,sbwzumxeff69:2",
      "opposite:591r58r2hg4p,am0hvy2dff69,m1ssaoqrff69"
    ]
  };

  const NAME = 'サンプル図面（架空の間取り・壁入り）';
  // 同じ間取りの下図(「表示」で「作成した図面」をオフにすると見える)。画像の位置と大きさは図面に合わせてある
  const UNDER = { src: 'sample-plan.jpg', w: 1328, h: 1913, x: -1500, y: -2100, mmPerPx: 8900 / 1328, mmPerPxY: 12819 / 1913, opacity: 0.5, visible: true, calibrated: true };

  // 前の版で保存されたサンプルを直す: 手で置いた寸法(sd=芯々、sr=内法)をやめて自動の内法にし、洗面室の部屋名と下図を入れる
  NZ.fixSample = function (p) {
    if (!p.meta || p.meta.name !== NAME || !(p.walls || []).some((w) => w.id === DATA.walls[0].id)) return;
    if (p.meta.roomDims === undefined) p.meta.roomDims = true; // サンプルは部屋の内法(自動)で寸法を見せる
    const old = (d) => /^s[dr]\d+$/.test(d.id);
    if ((p.dims || []).some(old)) {
      p.dims = p.dims.filter((d) => !old(d));
      for (const w of p.walls) delete w.dim;
    }
    if (!(p.labels || []).some((l) => l.text === '洗面室')) (p.labels = p.labels || []).push(Object.assign({}, DATA.labels.find((l) => l.text === '洗面室')));
    if (!p.underlay) p.underlay = Object.assign({}, UNDER);
  };

  NZ.makeSample = function (settings) {
    // 会社名・作成者・許認可番号などは、使う人の設定から入る
    const p = NZ.newProject(settings);
    Object.assign(p, JSON.parse(JSON.stringify(DATA)));
    p.meta.name = NAME;
    p.underlay = Object.assign({}, UNDER);
    return p;
  };
})();
