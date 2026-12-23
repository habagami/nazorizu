// マニュアル小窓: 右側に出して、言葉(入力・声)で項目を探す。AIは使わない(端末の中だけで探す)
(function () {
  const M = window.NZ && NZ.MANUAL;
  const btn = document.getElementById('btn-manual'), box = document.getElementById('manual');
  if (!M || !btn || !box) { if (btn) btn.remove(); return; }
  const $ = (id) => document.getElementById(id);
  const items = M.items, byId = (id) => items.find((d) => d.id === id);
  const norm = (t) => (t || '').normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 96)).replace(/[\s、。「」()・:!?]/g, '');
  const FILL = /(教えて|ください|下さい|したい|するには|したいんだけど|どうやって|どうすれば|方法|やり方|について|ページ|説明して|知りたい|んですが|ですか|開いて|見せて)/g;
  const grams = (t) => { const g = new Set(); for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2)); return g; };
  const tmp = document.createElement('template');
  const docs = items.map((d) => {
    tmp.innerHTML = d.html;
    return { id: d.id, h: norm(d.title), s: norm(tmp.content.querySelector('.sum')?.textContent), b: norm(d.title + tmp.content.textContent) };
  });
  const df = (g) => docs.filter((d) => d.b.includes(g)).length;
  const SYN = [[/.*(ドア|扉|とびら|トビラ|窓|まど|引き戸|引戸)[^。]*?(付け|つけ|入れ|いれ|取付|とりつけ|取り付)[^。]*/g, '窓・扉を入れる'], [/ドア/g, '扉'], [/付けるには|付けたい|つけたい/g, ''], [/壁を(描|書|引)/g, '壁をなぞ'], [/消し(たい|方)/g, '消す'], [/印刷したい|プリント/g, '印刷 PDF']];
  const DOOR = /ドア|扉|とびら|トビラ|窓|まど|引き戸|引戸|建具/;
  const doorId = (n) => (!DOOR.test(n) ? null : /写真/.test(n) ? 'C-03' : /分割|順番|順に|敷居|高さ|腰高|引き戸|引戸|折れ戸|玄関/.test(n) ? 'O-02' : 'O-01');
  const dice = (a, b) => { let c = 0; for (const k of a) if (b.has(k)) c++; return (2 * c) / (a.size + b.size || 1); };
  function indexId(n) {
    const q = grams(norm(n.replace(FILL, ''))); let best = null, score = 0.5;
    for (const [phrase, id] of M.index) { const s = dice(q, grams(norm(phrase.replace(FILL, '')))); if (s > score) { score = s; best = id; } }
    return best;
  }
  // 設備・家具の名前が入った質問は、操作の言葉より名前を優先する
  const EQ=/ユニットバス|風呂|浴室|浴槽|バスタブ|キッチン|流し|台所|トイレ|便器|洗面|洗濯機|冷蔵庫|シンク|コンロ|調理台|給湯器|湯沸|テーブル|椅子|いす|ソファ|ベッド|デスク|机|テレビ|棚|下駄箱|靴箱|カウンター|収納|家具|設備|部品/;
  function eqIds(n){const out={};
    // 「サイズを変える」だけで「出力サイズ」のページに飛ばないようにする
    if(!/出力|印刷|用紙|紙|A3|A4|縮尺|表題/.test(n))out['P-01']=-3;
    if(!/写真|展開|パース|見積/.test(n)){if(/柱/.test(n)&&!/記号|通り/.test(n))out['W-04']=4;if(/ベランダ|バルコニー|手すり/.test(n))out['X-01']=4;if(/床/.test(n))out['F-05']=2;
      if(/ドア|扉|引き?戸|建具/.test(n)&&/向き|開く方向|開き方|開く側|吊元/.test(n))out['O-02']=4}
    if(!EQ.test(n)||/印刷|出力|見積|単価|金額|パース|展開|写真|CAD|DXF|下図|水回り|範囲|囲|区切|あたり|床|点線|トレース|室名|部屋|仕上|色/.test(n))return out;
    if(/タンク/.test(n))return Object.assign(out,{'F-03':4});
    if(/四隅|自由|変形|斜め/.test(n))return Object.assign(out,{'F-03b':4});
    if(/旧式|古い|昔|部品|一つずつ|1つずつ/.test(n))return Object.assign(out,{'F-02':4});
    if(/消|削除/.test(n))return Object.assign(out,{'B-03':4,'F-01':2});
    return Object.assign(out,{'F-01':4,'B-04':/サイズ|大きさ|寸法|幅|奥行|高さ|直|変え|動か|移動|ずら|向き|回/.test(n)?2:0})}
  function rank(q) {
    const n = q.normalize('NFKC');
    const c = norm(SYN.reduce((a, [re, w]) => a.replace(re, w), n).replace(FILL, '')) || norm(n), g = grams(c);
    const base = {}; let max = 0;
    for (const x of docs) {
      let v = 0;
      for (const k of g) { const w = Math.log((docs.length + 1) / (df(k) + 1)); v += w * ((x.h.includes(k) ? 5 : 0) + (x.s.includes(k) ? 3 : 0) + (x.b.includes(k) ? 1 : 0)); }
      base[x.id] = v; max = Math.max(max, v);
    }
    const eq = eqIds(n), dr = doorId(n), ix = indexId(n);
    return docs.map((d) => {
      let al = 0;
      for (const p of M.alias[d.id] || []) { const m = norm(p.replace(FILL, '')); let s = dice(g, grams(m)); if (m && c.includes(m)) s = Math.max(s, Math.min(1, 0.4 + m.length * 0.1)); al = Math.max(al, s); }
      return { id: d.id, n: (max ? base[d.id] / max : 0) + 2.5 * al + (d.id === dr ? 0.8 : 0) + (d.id === ix ? 0.6 : 0) + (eq[d.id] || 0) };
    }).filter((x) => x.n > 0).sort((a, b) => b.n - a.n).slice(0, 4).map((x) => byId(x.id));
  }

  const body = $('mn-body'), cand = $('mn-cand'), input = $('mn-q');
  function chip(d) { const b = document.createElement('button'); b.type = 'button'; b.textContent = `${d.id} ${d.title}`; b.onclick = () => { cand.innerHTML = ''; show(d); }; return b; }
  function show(d) {
    body.innerHTML = `<h3 class="mn-title"><small>${d.id}${d.page ? `・冊子${d.page}ページ` : ''}</small>${d.title}</h3>${d.html}`;
    body.scrollTop = 0;
  }
  function list() {
    body.innerHTML = '<p class="mn-lead">やりたいことを入力するか、🎤を押して話してください。下の目次からも選べます。</p><div class="mn-toc"></div>';
    for (const d of items) body.querySelector('.mn-toc').append(chip(d));
  }
  function ask(q) {
    q = q.trim(); cand.innerHTML = '';
    if (!q) return list();
    input.value = q;
    const id = q.normalize('NFKC').match(/^([a-z])[\s\-ー]*0?(\d{1,2})([a-z]?)$/i);
    const direct = id && byId(`${id[1].toUpperCase()}-${id[2].padStart(2, '0')}${id[3].toLowerCase()}`);
    const r = direct ? [direct] : rank(q);
    if (!r.length) { list(); body.querySelector('.mn-lead').textContent = `「${q}」に合う項目が見つかりませんでした。言い方を変えてください。`; return; }
    show(r[0]);
    if (r.length > 1) { const p = document.createElement('span'); p.textContent = 'ほかの候補'; cand.append(p); r.slice(1).forEach((d) => cand.append(chip(d))); }
  }
  $('mn-form').addEventListener('submit', (e) => { e.preventDefault(); input.blur(); ask(input.value); });
  body.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (a) { e.preventDefault(); const d = byId(a.getAttribute('href').slice(1)); if (d) show(d); }
  });

  // 声の入力(対応している端末だけボタンを出す)
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition, mic = $('mn-mic');
  let rec = null;
  if (!SR) mic.remove();
  else mic.onclick = () => {
    if (rec) return rec.stop();
    const r = new SR(); r.lang = 'ja-JP';
    r.onresult = (e) => ask(e.results[0][0].transcript);
    r.onerror = (e) => {
      if (e.error === 'aborted') return;
      const why = { 'not-allowed': 'マイクの使用が許可されていません', 'no-speech': '声が聞き取れませんでした', 'audio-capture': 'マイクが見つかりません', network: 'このブラウザでは声の入力が使えません' }[e.error] || '声の入力ができませんでした';
      cand.textContent = `${why}（${e.error}）。文字でも探せます。`;
    };
    r.onend = () => { rec = null; mic.classList.remove('on'); };
    rec = r; mic.classList.add('on'); cand.textContent = '聞いています…'; r.start();
    r.onaudioend = () => { if (cand.textContent === '聞いています…') cand.textContent = ''; };
  };

  // 現場で電波がなくても絵が出るように、初めて開いたときに画像を控えておく
  let cached = false;
  function keepImages() {
    if (cached || !navigator.serviceWorker?.controller) return;
    cached = true;
    M.images.forEach((n) => fetch('manual/img/' + n).catch(() => { cached = false; }));
  }
  function toggle(open) {
    box.classList.toggle('hidden', !open);
    document.getElementById('app').classList.toggle('with-manual', open);
    btn.classList.toggle('on', open);
    if (!open && rec) rec.abort();
    if (open) { if (!body.firstChild) list(); keepImages(); }
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }
  btn.onclick = () => toggle(box.classList.contains('hidden'));
  $('mn-close').onclick = () => toggle(false);
  $('mn-home').onclick = () => { input.value = ''; cand.innerHTML = ''; list(); };
})();
