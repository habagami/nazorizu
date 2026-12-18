// 種別・プリセット定義
(function () {
  const NZ = (window.NZ = window.NZ || {});

  NZ.WALL_KINDS = {
    structure: { label: '構造壁(変更不可)', fill: '#d4d4d4', hatch: true },
    existing: { label: '既存間仕切壁', fill: '#a9a9a9', hatch: false },
    new: { label: '新設壁', fill: '#ffffff', hatch: false },
    remove: { label: '撤去壁', fill: 'none', hatch: false, dashed: true },
  };

  // 壁の分割要素
  NZ.SEG_TYPES = {
    wall: { label: '壁', opts: [] },
    door: { label: '片開き戸', opts: ['hinge', 'side', 'sill'], def: 800, sillDef: true },
    door2: { label: '両開き戸', opts: ['side', 'sill'], def: 1600, sillDef: true },
    oyako: { label: '親子ドア', opts: ['hinge', 'side', 'sill'], def: 1200, sillDef: true },
    entrance: { label: '玄関ドア', opts: ['hinge', 'side'], def: 900 },
    sliding: { label: '片引き戸', opts: ['hinge', 'side', 'sill'], def: 800, sillDef: true, hingeLabel: ['引込み:始点側', '引込み:終点側'] },
    sliding2: { label: '引違い戸', opts: ['panels', 'sill'], def: 1600, panels: [2, 3, 4], sillDef: true },
    fusuma: { label: '襖(引違い)', opts: ['panels', 'sill'], def: 1690, panels: [2, 3, 4], sillDef: true },
    shoji: { label: '障子(引違い)', opts: ['panels', 'sill'], def: 1690, panels: [2, 3, 4], sillDef: true },
    pocket: { label: '引込み戸(戸袋)', opts: ['hinge', 'sill'], def: 800, sillDef: true, hingeLabel: ['戸袋:始点側', '戸袋:終点側'] },
    folding: { label: '折れ戸', opts: ['hinge', 'side', 'panels', 'sill'], def: 800, panels: [2, 3, 4, 6], sillDef: true },
    folding2: { label: '両折れ戸', opts: ['side', 'panels', 'sill'], def: 1600, panels: [4, 6, 8], sillDef: true },
    window: { label: 'ガラス窓(一般)', opts: ['sill'], def: 1690 },
    windowSliding: { label: 'ガラス窓(引違いサッシ)', opts: ['panels', 'sill'], def: 1690, panels: [2, 3, 4] },
    windowFixed: { label: 'ガラス窓(はめ殺し)', opts: ['sill'], def: 900 },
    windowSash: { label: 'ガラス小窓(開閉)', opts: ['hinge', 'side', 'sill'], def: 600, hingeLabel: ['開き:始点側', '開き:終点側'] },
    opening: { label: '開口(建具なし)', opts: ['sill'], def: 800 },
  };

  // 壁の高さ(mm)。既存図面は既定値を使用する。
  NZ.DEFAULT_WALL_HEIGHT = 2700;

  // 床仕上げ
  NZ.FLOOR_TYPES = {
    flooring: { label: 'フローリング', fill: '#f3e7cf', sizes: [[75, '幅75'], [150, '幅150'], [303, '幅303']], sizeLabel: '板幅', dir: true },
    carpet: { label: 'カーペット', fill: '#ebe7f0', sizes: [], dir: false },
    tile: { label: 'タイル', fill: '#f2f2ef', sizes: [[150, '150角'], [300, '300角'], [450, '450角'], [600, '600角']], sizeLabel: 'タイルサイズ', dir: false },
    tatami: { label: '畳', fill: '#e6ecc9', sizes: [[880, '江戸間(880×1760)'], [910, '中京間(910×1820)'], [955, '京間(955×1910)'], [850, '団地間(850×1700)']], sizeLabel: '畳の大きさ', dir: true },
    cf: { label: 'クッションフロア', fill: '#e9f1f5', sizes: [], dir: false },
    doma: { label: '土間・タイル(玄関)', fill: '#e4e2de', sizes: [[300, '300角'], [450, '450角']], sizeLabel: 'タイルサイズ', dir: false },
  };

  NZ.ZONE_TYPES = {
    kitchen: { label: 'キッチン', color: '#f2a65a' },
    toilet: { label: 'トイレ', color: '#6aa9e9' },
    bath: { label: '浴室', color: '#4fc1c9' },
    wash: { label: '洗面脱衣', color: '#8fd18f' },
    entrance: { label: '玄関', color: '#c9a37a' },
    storage: { label: '収納', color: '#b0a0d8' },
    other: { label: 'その他', color: '#aaaaaa' },
  };

  // 設備・住設  w:幅 d:奥行 h:高さ(mm)
  NZ.FIXTURE_TYPES = {
    kitchen: {
      label: 'システムキッチン',
      presets: [
        { name: 'I型 W2550', w: 2550, d: 650, h: 850 },
        { name: 'I型 W2400', w: 2400, d: 650, h: 850 },
        { name: 'I型 W2100', w: 2100, d: 650, h: 850 },
        { name: 'I型 W1800', w: 1800, d: 650, h: 850 },
        { name: 'ペニンシュラ W2550', w: 2550, d: 1000, h: 850 },
      ],
    },
    bath: {
      label: 'ユニットバス',
      presets: [
        { name: '1216 (内寸1200×1600)', w: 1200, d: 1600, h: 2000 },
        { name: '1317 (内寸1300×1700)', w: 1300, d: 1700, h: 2000 },
        { name: '1616 (内寸1600×1600)', w: 1600, d: 1600, h: 2000 },
        { name: '1618 (内寸1600×1800)', w: 1600, d: 1800, h: 2000 },
        { name: '1620 (内寸1600×2000)', w: 1600, d: 2000, h: 2000 },
      ],
    },
    toilet: {
      label: 'トイレ',
      presets: [
        { name: 'タンク付', w: 400, d: 750, h: 800 },
        { name: 'タンクレス', w: 400, d: 700, h: 550, opt: { tank: 'none' } },
      ],
      opts: [
        { key: 'tank', label: 'タンクの位置(図面の上・下・左・右で選ぶ)', def: 'back', choices: [['back', '便器の背面側(向きと同じ)'], ['up', '図面の上側'], ['down', '図面の下側'], ['left', '図面の左側'], ['right', '図面の右側'], ['ul', '図面の左上の角(直角三角形)'], ['ur', '図面の右上の角(直角三角形)'], ['dl', '図面の左下の角(直角三角形)'], ['dr', '図面の右下の角(直角三角形)'], ['none', 'なし(タンクレス)'], ['free', '自由(図面上で、つかんで動かす)']] },
        { key: 'tankLen', label: 'タンクの厚み(mm)', def: 220, num: true, when: { tank: ['back', 'up', 'down', 'left', 'right'] } },
        { key: 'triLeg', label: '三角の直角をはさむ辺の長さ(mm)', def: 330, num: true, when: { tank: ['ul', 'ur', 'dl', 'dr'] } },
        { key: 'tkShape', label: 'タンクの形', def: 'rect', choices: [['rect', '長方形'], ['tri', '直角三角形(直角の頂点が基準点)']], when: { tank: 'free' } },
        { key: 'tkW', fold: true, label: 'タンクの幅・三角の一辺(mm)', def: 380, num: true, when: { tank: 'free' } },
        { key: 'tkL', fold: true, label: 'タンクの厚み(mm・三角は不要)', def: 200, num: true, when: { tank: 'free' } },
        { key: 'tkX', fold: true, label: 'タンクの位置 左右(便器の枠の中心から・右が+)', def: 0, num: true, when: { tank: 'free' } },
        { key: 'tkY', fold: true, label: 'タンクの位置 上下(便器の枠の中心から・下が+)', def: -265, num: true, when: { tank: 'free' } },
        { key: 'tkAng', fold: true, label: 'タンクの角度(度・図面で右回り)', def: 0, num: true, when: { tank: 'free' } },
        { key: 'bwW', fold: true, label: '便器の幅(mm)', def: 360, num: true, when: { tank: 'free' } },
        { key: 'bwL', fold: true, label: '便器の長さ(mm)', def: 480, num: true, when: { tank: 'free' } },
        { key: 'bwX', fold: true, label: '便器の位置 左右(便器の枠の中心から・右が+)', def: 0, num: true, when: { tank: 'free' } },
        { key: 'bwY', fold: true, label: '便器の位置 上下(便器の枠の中心から・下が+)', def: 90, num: true, when: { tank: 'free' } },
        { key: 'bwAng', fold: true, label: '便器の角度(度・図面で右回り)', def: 0, num: true, when: { tank: 'free' } },
      ],
    },
    vanity: {
      label: '洗面化粧台',
      presets: [
        { name: 'W600', w: 600, d: 500, h: 1850 },
        { name: 'W750', w: 750, d: 500, h: 1850 },
        { name: 'W900', w: 900, d: 500, h: 1850 },
      ],
    },
    washpan: {
      label: '洗濯機パン',
      presets: [
        { name: '640×640', w: 640, d: 640, h: 100 },
        { name: '740×640', w: 740, d: 640, h: 100 },
        { name: '800×640', w: 800, d: 640, h: 100 },
      ],
    },
    // ---- 部品: 定番のユニットではなく、1つずつ寸法を入れて組み合わせる(旧式の台所・浴室・トイレなど) ----
    sink: {
      label: 'シンク(流し)', grp: 'part',
      presets: [
        { name: 'W1200 D550', w: 1200, d: 550, h: 850 }, { name: 'W900 D550', w: 900, d: 550, h: 850 },
        { name: 'W750 D550', w: 750, d: 550, h: 850 }, { name: 'W600 D500', w: 600, d: 500, h: 850 },
      ],
      opts: [
        { key: 'bowls', label: 'ボウルの数', def: 1, choices: [[1, '1つ'], [2, '2つ']] },
        { key: 'drain', label: '水切り(横の台)', def: 'none', choices: [['none', 'なし'], ['left', '左'], ['right', '右']] },
      ],
    },
    stove: {
      label: 'ガスコンロ', grp: 'part', onTop: true,
      presets: [
        { name: '2口 W560 D500', w: 560, d: 500, h: 100, opt: { burners: 2 } },
        { name: '2口 W600 D520', w: 600, d: 520, h: 100, opt: { burners: 2 } },
        { name: '1口 W300 D400', w: 300, d: 400, h: 100, opt: { burners: 1 } },
        { name: '3口 W750 D520', w: 750, d: 520, h: 100, opt: { burners: 3 } },
      ],
      opts: [{ key: 'burners', label: 'コンロの口数', def: 2, choices: [[1, '1口'], [2, '2口'], [3, '3口'], [4, '4口']] }],
    },
    worktop: {
      label: '調理台・作業台', grp: 'part',
      presets: [
        { name: 'W600 D550', w: 600, d: 550, h: 850 }, { name: 'W900 D550', w: 900, d: 550, h: 850 }, { name: 'W1200 D550', w: 1200, d: 550, h: 850 },
      ],
    },
    heater: {
      label: 'ガス湯沸かし器・給湯器', grp: 'part',
      presets: [
        { name: '小型湯沸かし器 W300 D200', w: 300, d: 200, h: 500 }, { name: '給湯器(壁掛) W400 D250', w: 400, d: 250, h: 700 },
      ],
    },
    bathtub: {
      label: '浴槽(単品)', grp: 'part',
      presets: [
        { name: '小型 W1000 D700', w: 1000, d: 700, h: 600 }, { name: 'W1200 D750', w: 1200, d: 750, h: 600 }, { name: 'W1400 D750', w: 1400, d: 750, h: 600 },
      ],
      opts: [{ key: 'tubShape', label: '形', def: 'rect', choices: [['rect', '角形'], ['round', '角が丸い'], ['oval', '楕円']] }],
    },
    fridge: { label: '冷蔵庫', presets: [{ name: '標準', w: 700, d: 700, h: 1800 }] },
    other: { label: 'その他設備', presets: [{ name: '任意', w: 600, d: 600, h: 0 }] },

    // 置き家具(参考表示:細線)
    table: {
      label: 'テーブル', cat: 'loose',
      presets: [
        { name: '2人掛 W800', w: 800, d: 750, h: 700 },
        { name: '4人掛 W1350', w: 1350, d: 800, h: 700 },
        { name: '6人掛 W1800', w: 1800, d: 900, h: 700 },
        { name: '丸 φ900', w: 900, d: 900, h: 700, shape: 'round' },
        { name: 'ローテーブル W1000', w: 1000, d: 500, h: 400 },
      ],
    },
    chair: { label: '椅子', cat: 'loose', presets: [{ name: 'ダイニングチェア', w: 450, d: 500, h: 800 }, { name: 'アームチェア', w: 600, d: 600, h: 800 }] },
    sofa: {
      label: 'ソファ', cat: 'loose',
      presets: [
        { name: '2人掛 W1500', w: 1500, d: 850, h: 800 },
        { name: '3人掛 W2000', w: 2000, d: 900, h: 800 },
        { name: '1人掛 W850', w: 850, d: 850, h: 800 },
      ],
    },
    bed: {
      label: 'ベッド', cat: 'loose',
      presets: [
        { name: 'シングル', w: 1000, d: 2050, h: 450 },
        { name: 'セミダブル', w: 1250, d: 2050, h: 450 },
        { name: 'ダブル', w: 1450, d: 2050, h: 450 },
        { name: 'クイーン', w: 1650, d: 2050, h: 450 },
      ],
    },
    desk: { label: 'デスク', cat: 'loose', presets: [{ name: 'W1000', w: 1000, d: 600, h: 720 }, { name: 'W1200', w: 1200, d: 700, h: 720 }] },
    tvboard: { label: 'テレビボード', cat: 'loose', presets: [{ name: 'W1500', w: 1500, d: 450, h: 450 }, { name: 'W1800', w: 1800, d: 450, h: 450 }] },
    loose: { label: 'その他置き家具', cat: 'loose', presets: [{ name: '任意', w: 900, d: 450, h: 0 }] },

    // 造作家具(作り付け)
    shelf: { label: '造作棚', cat: 'built', presets: [{ name: 'W900 D300', w: 900, d: 300, h: 1800 }, { name: 'W1800 D350', w: 1800, d: 350, h: 2100 }] },
    storage: { label: '造作収納', cat: 'built', presets: [{ name: 'W900 D600', w: 900, d: 600, h: 2000 }, { name: 'W1800 D600', w: 1800, d: 600, h: 2400 }] },
    counter: { label: '造作カウンター', cat: 'built', presets: [{ name: 'W1800 D450', w: 1800, d: 450, h: 700 }, { name: 'W2400 D600', w: 2400, d: 600, h: 850 }] },
    wallcab: { label: '吊戸棚', cat: 'built', presets: [{ name: 'W900 D350', w: 900, d: 350, h: 700 }, { name: 'W1800 D350', w: 1800, d: 350, h: 700 }] },
    shoebox: { label: '下駄箱', cat: 'built', presets: [{ name: 'W900 D350', w: 900, d: 350, h: 900 }, { name: 'トール W900', w: 900, d: 400, h: 2100 }] },
  };
  NZ.FIXTURE_CATS = { equip: '設備(ユニット)', part: '部品(1つずつ寸法を入れる)', loose: '置き家具', built: '造作家具' };
  NZ.fixtureGroup = (type) => (NZ.FIXTURE_TYPES[type] || {}).grp || NZ.fixtureCat(type);
  // 種類ごとの細かい設定(口数・タンクの位置など)の取り出し(未設定は既定値)
  NZ.fixtureOpt = (f, key) => {
    if (f.opt && f.opt[key] !== undefined) return f.opt[key];
    const o = ((NZ.FIXTURE_TYPES[f.type] || {}).opts || []).find((x) => x.key === key);
    return o ? o.def : undefined;
  };
  NZ.fixtureCat = (type) => (NZ.FIXTURE_TYPES[type] || {}).cat || 'equip';

  // ---------- パース(仕上げの選択肢)。色・柄は汎用のイメージで、メーカーの見本画像は使わない ----------
  NZ.PERS_MAKERS = ['サンゲツ', 'リリカラ', '東リ', 'マナトレーディング', 'パナソニック', 'その他'];
  NZ.PERS_MATERIALS = {
    floor: {
      wood: { label: 'フローリング', colors: [['#d9bd92', '明るい木'], ['#b98a58', '中間の木'], ['#8a5f3c', '濃い木'], ['#5a3d2b', 'こげ茶'], ['#c9c0b4', 'グレー木']] },
      tile: { label: 'タイル・石目', colors: [['#e4e0d8', '白'], ['#c9bfae', 'ベージュ'], ['#9a9a97', 'グレー'], ['#55565a', '黒']] },
      carpet: { label: 'カーペット', colors: [['#cfc6b8', 'ベージュ'], ['#a8a6a2', 'グレー'], ['#7d8a97', '青'], ['#8c6f64', '茶']] },
      tatami: { label: '畳', colors: [['#c9c78f', '若草'], ['#d6c394', 'い草'], ['#b7a07a', '灰桜']] },
      sheet: { label: 'クッションフロア・シート', colors: [['#e8e4dc', '白'], ['#cdbfa8', 'ベージュ'], ['#a9a7a3', 'グレー']] },
    },
    wall: {
      cloth: { label: 'クロス', colors: [['#f4f2ee', '白'], ['#efe8da', '生成り'], ['#e3d6c2', 'ベージュ'], ['#cfcdc8', '薄いグレー'], ['#aebbc4', '青グレー'], ['#b9c4ae', '薄緑'], ['#d9b8ac', '薄桃'], ['#4d5a6b', '紺'], ['#5c5a57', '濃いグレー']] },
      plaster: { label: '塗り壁風', colors: [['#f1ece1', '白'], ['#ddceb4', '砂色'], ['#c3a98a', '土色']] },
      woodwall: { label: '木目(板張り)', colors: [['#d9bd92', '明るい木'], ['#b98a58', '中間の木'], ['#8a5f3c', '濃い木']] },
      tilewall: { label: 'タイル', colors: [['#eceae4', '白'], ['#c9bfae', 'ベージュ'], ['#7f8486', 'グレー']] },
    },
    trim: [['#f4f2ee', '白'], ['#d9bd92', '明るい木'], ['#b98a58', '中間の木'], ['#6b4a32', '濃い木'], ['#77787a', 'グレー'], ['#2f3033', '黒']],
    fabric: [['#efe9dc', '生成り'], ['#cdbb9c', 'ベージュ'], ['#9b9a97', 'グレー'], ['#6f8196', '青'], ['#7f9078', '緑'], ['#b9705a', 'れんが'], ['#454a55', '紺']],
  };
  NZ.PERS_CURTAINS = { drape: 'カーテン(ドレープ+レース)', lace: 'レースのみ', roll: 'ロールスクリーン', blind: 'ブラインド' };
  NZ.PERS_LIGHTS = { down: { label: 'ダウンライト', unit: '台' }, ceiling: { label: 'シーリングライト', unit: '台' }, pendant: { label: 'ペンダントライト', unit: '台' }, indirect: { label: '間接照明', unit: '箇所' } };
  // 色を選べる作り付けの家具・設備
  NZ.PERS_BUILT = ['kitchen', 'vanity', 'shoebox', 'storage', 'shelf', 'counter', 'wallcab'];
  NZ.PERS_BUILT_COLORS = NZ.PERS_MATERIALS.trim.concat([['#e3d6c2', 'ベージュ'], ['#7f9078', '緑'], ['#3f4d66', '紺']]);
  NZ.PERS_SILL = '#6b4a32'; // 扉・戸の下の敷居(見切り)の既定の色
  NZ.persBuilt = function (p, room) {
    const b = NZ.elevFaces(p, room).bounds;
    return (p.fixtures || []).filter((f) => !f.detected && NZ.PERS_BUILT.includes(f.type) && f.x > b.x0 && f.x < b.x1 && f.y > b.y0 && f.y < b.y1);
  };
  // 照明の位置(図面の座標 mm)。動かした分は部屋の中の割合 [0〜1, 0〜1] で lights.pos に持ち、残りは自動配置
  NZ.persLightPos = function (p, room, lights) {
    const b = NZ.elevFaces(p, room).bounds, W = b.x1 - b.x0, D = b.y1 - b.y0, L = lights || {};
    const cx = b.x0 + W / 2, cy = b.y0 + D / 2;
    const down = [], nd = Math.min(24, +L.down || 0);
    if (nd) {
      // 部屋の縦横の比に合わせて、等間隔に並べる
      const cols = Math.min(nd, Math.max(1, Math.round(Math.sqrt((nd * W) / D)))), rows = Math.ceil(nd / cols);
      for (let i = 0; i < nd; i++) {
        const r = Math.floor(i / cols), inRow = r === rows - 1 ? nd - cols * (rows - 1) : cols;
        down.push([b.x0 + (W * (i - r * cols + 0.5)) / inRow, b.y0 + (D * (r + 0.5)) / rows]);
      }
    }
    // ペンダントは、テーブルがあればその上、なければ部屋の中央
    const pendant = [], np = Math.min(3, +L.pendant || 0);
    const t = (p.fixtures || []).find((f) => !f.detected && f.type === 'table' && f.x > b.x0 && f.x < b.x1 && f.y > b.y0 && f.y < b.y1);
    const alongX = t ? ((((+t.rot || 0) % 180) + 180) % 180 === 0 ? t.w >= t.d : t.d > t.w) : W >= D;
    for (let i = 0; i < np; i++) {
      const o = (i - (np - 1) / 2) * 450;
      pendant.push([(t ? t.x : cx) + (alongX ? o : 0), (t ? t.y : cy) + (alongX ? 0 : o)]);
    }
    const out = { down, ceiling: +L.ceiling ? [[cx, cy]] : [], pendant };
    for (const k of Object.keys(out)) {
      const saved = (L.pos || {})[k] || [];
      out[k] = out[k].map((q, i) => (saved[i] ? [b.x0 + W * saved[i][0], b.y0 + D * saved[i][1]] : q));
    }
    return out;
  };
  // 部屋の仕上げの指定。室名がまとめられた部屋は、どの室名の id でも引ける
  NZ.persOf = (p, room) => { const all = (p.pers && p.pers.rooms) || {}; for (const id of room.ids || [room.id]) if (all[id]) return all[id]; return null; };
  NZ.persProduct = (s) => (s ? [s.maker, s.code].filter(Boolean).join(' ') : '');
  // 窓の識別: 壁の id と、その壁の中で何番目の窓か
  NZ.persWindows = function (p, room) {
    const out = [];
    const ef = NZ.elevFaces(p, room);
    for (const f of ef.faces) {
      if (f.missing) continue;
      for (const it of f.items) {
        if (!/^window/.test(it.type)) continue;
        const w = p.walls.find((x) => x.id === it.wallId);
        const mids = NZ.resolveSegments(w).filter((g) => /^window/.test(g.type || ''));
        // 面の中の位置に対応する窓を、壁の分割の並びから探す
        const horiz = f.key === 'A' || f.key === 'C', fr = NZ.wallFrame(w), b = ef.bounds;
        const mid = (it.h0 + it.h1) / 2;
        const pos = f.key === 'A' ? b.x0 + mid : f.key === 'B' ? b.y0 + mid : f.key === 'C' ? b.x1 - mid : b.y1 - mid;
        let idx = 0, best = Infinity;
        mids.forEach((g, i) => {
          const s = (g.s0 + g.s1) / 2, c = horiz ? w.x1 + fr.u.x * s : w.y1 + fr.u.y * s;
          if (Math.abs(c - pos) < best) { best = Math.abs(c - pos); idx = i; }
        });
        out.push({ key: `${it.wallId}:${idx}`, face: f.key, item: it, width: it.h1 - it.h0 });
      }
    }
    return out;
  };

  NZ.PAPERS = { A4: [297, 210], A3: [420, 297], A2: [594, 420] };
  NZ.SCALES = [10, 20, 30, 50, 100, 150, 200];
  // 用紙の大きさ(向きを反映): meta.orient が 'portrait' なら縦長
  NZ.paperSize = function (m) {
    const [W, H] = NZ.PAPERS[m.paper] || NZ.PAPERS.A3;
    return m.orient === 'portrait' ? [H, W] : [W, H];
  };
})();
