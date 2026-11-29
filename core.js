// 高一自學系統：共用的計算邏輯（App 和每天早上的報告工具都用這一份）
// 沒有任何連網功能；資料只存在這台電腦 Edge 的 localStorage（key：hs.data）
(function (G) {
  const KEY = 'hs.data';
  const SUBJ = ['國文', '英文', '數學', '物理', '化學', '生物', '地球科學', '歷史', '地理', '公民與社會'];
  const pad = n => String(n).padStart(2, '0');
  const dayOf = x => { const d = new Date(x); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const today = () => dayOf(new Date());
  const daysTo = (d, from) => Math.round((new Date(d + 'T12:00:00') - new Date((from || today()) + 'T12:00:00')) / 864e5);
  const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return dayOf(x); };
  const md = d => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  function blank() { return {courses: [], log: [], read: {}, study: {}, exam: {name: '', date: '', range: []}, tts: {rate: 1, auto: false}}; }
  function load(ls) {
    const D = blank();
    try { const raw = ls.getItem(KEY); if (raw) Object.assign(D, JSON.parse(raw)); } catch (e) {}
    return D;
  }

  // 課程：content.js（家長用 Claude 產生、核對過）＋孩子自己建立的；同一個 id 以孩子改過的為準
  function allCourses(D, content) {
    const m = new Map();
    ((content && content.courses) || []).forEach(c => m.set(c.id, c));
    (D.courses || []).forEach(c => m.set(c.id, c));
    return [...m.values()];
  }
  // 題目：每題的全域 id ＝ 課程id:題目id
  function questions(c) {
    const d = c.data || {};
    return [...(d.choice || []).map(q => ({...q, kind: 'choice'})), ...(d.fill || []).map(q => ({...q, kind: 'fill'}))]
      .map(q => ({...q, gid: c.id + ':' + q.id, cid: c.id, subj: c.subj}));
  }
  // 課程頁：每段重點一頁，最後一頁是名詞＋易錯＋記憶法
  function pages(c) {
    const d = c.data || {}, p = (d.steps || []).map(s => ({h: s.h, kind: 'step', s}));
    if ((d.terms || []).length || (d.mistakes || []).length || (d.memory || []).length) p.push({h: '名詞・易錯・記憶法（考前看這頁）', kind: 'sum'});
    return p;
  }

  // 全部計算：今天要做什麼、各科熟悉度、題目狀態
  function state(D, content, focus, T) {
    T = T || today();
    const courses = allCourses(D, content), cmap = Object.fromEntries(courses.map(c => [c.id, c]));
    const exam = D.exam || {};
    // 學測歷屆（kind: 'ceec'）含還沒教到的範圍：沒勾範圍時不自動算進來，要在「設定」勾選才會出題
    const range = courses.filter(c => (exam.range || []).length ? exam.range.includes(c.id) : c.kind !== 'ceec');
    const rangeSet = new Set(range.map(c => c.id));
    const Q = {}; courses.forEach(c => questions(c).forEach(q => { Q[q.gid] = q; }));
    // 作答紀錄：每題依時間排的對錯
    const hist = {}, hist0 = {}, wrongDay = {};
    for (const a of (D.log || [])) for (const x of (a.answers || [])) { if (!Q[x.id]) continue; (hist[x.id] = hist[x.id] || []).push(x.ok); if (a.at && dayOf(a.at) < T) (hist0[x.id] = hist0[x.id] || []).push(x.ok); if (!x.ok && a.at) wrongDay[x.id] = dayOf(a.at); }
    // m 穩了（第一次就對，或最近兩次都對）、s 不穩（錯過後只對一次）、w 錯、n 沒寫過
    const stOf = h => { if (!h) return 'n'; const k = h.length; return !h[k - 1] ? 'w' : k === 1 || h[k - 2] ? 'm' : 's'; };
    const st = id => stOf(hist[id]);
    // 學測題分到單元：ceec 題目標了 unit，就是那一課題庫的一部分（unitCeec）；沒有 unit 的照 grp 主題分組（ceecGrp）
    const unitCeec = {}, ceecGrp = {};
    courses.filter(c => c.kind === 'ceec').forEach(c => questions(c).forEach(q => {
      if (q.unit && cmap[q.unit]) (unitCeec[q.unit] = unitCeec[q.unit] || []).push(q.gid);
      else { const g = (ceecGrp[c.subj] = ceecGrp[c.subj] || {}), k = q.grp || '其他'; (g[k] = g[k] || []).push(q.gid); }
    }));
    // 設定 ceecUnit（預設開）：段考範圍內的單元，它的學測題也排進衝刺題
    const withCeec = D.ceecUnit !== false;
    const poolIds = c => { const own = questions(c).map(q => q.gid); return withCeec && c.kind !== 'ceec' ? own.concat(unitCeec[c.id] || []) : own; };
    const pool = {}, cnt = {}, seen = new Set();
    for (const c of range) for (const id of poolIds(c)) { if (seen.has(id)) continue; seen.add(id); (pool[c.subj] = pool[c.subj] || []).push(id); cnt[c.subj] = cnt[c.subj] || {m: 0, s: 0, w: 0, n: 0}; cnt[c.subj][st(id)]++; }
    const subs = SUBJ.filter(s => pool[s]).concat(Object.keys(pool).filter(s => !SUBJ.includes(s)));
    // 熟悉度（0～100）：一半看穩了多少（穩了 1、不穩 0.5），一半看寫過的答對程度（沒寫過算 50%）
    const sc = id => ({m: 1, s: .5})[st(id)] || 0;
    const famOf = ids => { if (!ids.length) return 0; const done = ids.filter(id => st(id) !== 'n'); const f = ids.reduce((n, id) => n + sc(id), 0) / ids.length; const acc = done.length ? done.reduce((n, id) => n + sc(id), 0) / done.length : .5; return Math.round((f + acc) / 2 * 100); };
    const fam = {}; subs.forEach(s => { fam[s] = famOf(pool[s]); });
    const cfam = {}; range.forEach(c => { const ids = questions(c).map(q => q.gid); cfam[c.id] = ids.length ? famOf(ids) : null; });
    const weakOrder = subs.slice().sort((a, b) => fam[a] - fam[b]);
    // 段考倒數：完成日＝段考前 3 天，完成日以前把所有沒穩的題目練完；之後只複習
    const hasExam = /^\d{4}-\d{2}-\d{2}$/.test(exam.date || '');
    const Dn = hasExam ? daysTo(exam.date, T) : 99;
    const finishBy = hasExam ? addDays(exam.date, -3) : '';
    const studyDays = Math.max(1, Dn - 2);
    const todo = subs.reduce((n, s) => n + cnt[s].w + cnt[s].s + cnt[s].n, 0);
    // 今天的題量用「今天開始前」的剩餘題數算，寫的過程中不會一直變少
    const todo0 = subs.reduce((n, s) => n + pool[s].filter(id => stOf(hist0[id]) !== 'm').length, 0);
    const goal = !todo0 ? 0 : Math.min(120, todo0, Math.max(20, Math.ceil(todo0 / studyDays / 10) * 10));
    const todayLog = (D.log || []).filter(a => a.at && dayOf(a.at) === T);
    const doneToday = todayLog.reduce((n, a) => n + (a.answers || []).filter(x => seen.has(x.id)).length, 0);
    const review = hasExam && Dn <= 2;
    const fresh = id => !review && st(id) === 'w' && wrongDay[id] === T;   // 今天剛錯的明天再出；考前兩天例外
    const uf = id => cfam[Q[id].cid] ?? 100;
    const pickFrom = (ids, n) => {
      let c = shuffle(ids.filter(id => st(id) !== 'm'));
      if (c.some(id => !fresh(id))) c = c.filter(id => !fresh(id));
      const prio = id => ({w: 0, s: 1, n: 2})[st(id)];
      const old = c.filter(id => st(id) !== 'n').sort((a, b) => prio(a) - prio(b) || uf(a) - uf(b)), neu = c.filter(id => st(id) === 'n').sort((a, b) => uf(a) - uf(b));
      const a = old.slice(0, review ? n : Math.ceil(n / 2)), b = neu.slice(0, n - a.length);
      return [...a, ...b, ...old.slice(a.length, a.length + n - a.length - b.length)];
    };
    // 衝刺題：越弱的科目分到越多題
    const sprintIds = (n = 20) => {
      const need = subs.filter(s => cnt[s].w + cnt[s].s + cnt[s].n).map(s => [s, Math.max(1, 100 - fam[s]) ** 2]);
      const tot = need.reduce((x, y) => x + y[1], 0);
      let ids = need.flatMap(([s, k]) => pickFrom(pool[s], Math.max(2, Math.round(n * k / tot))));
      if (ids.length < n) ids = ids.concat(pickFrom(subs.flatMap(s => pool[s]).filter(id => !ids.includes(id)), n - ids.length));
      return shuffle(ids).slice(0, n);
    };
    const wrongIds = subs.flatMap(s => pool[s]).filter(id => st(id) === 'w' && !fresh(id));
    // 今日補強（每天早上的排程寫的 daily_focus.js，只在當天有效）
    const F = focus && focus.date === T && Array.isArray(focus.ids) ? focus : null;
    const doneIds = new Set(todayLog.flatMap(a => (a.answers || []).map(x => x.id)));
    const focusLeft = F ? F.ids.filter(id => Q[id] && !doneIds.has(id)) : [];
    // 讀課：最不熟的課先讀；熟悉度 90 以上而且讀完的課跳過；今天讀 4 頁
    const readAll = D.read || {}, readT = readAll[T] || {};
    const seenPages = cid => { const s = new Set(); Object.values(readAll).forEach(r => (r[cid] || []).forEach(i => s.add(i))); return s; };
    const readGoal = 4, readToday = Object.values(readT).reduce((n, a) => n + a.length, 0);
    const fr = F && Array.isArray(F.read) ? F.read : [];
    const readOrder = range.filter(c => pages(c).length).map(c => { const seen = seenPages(c.id), P = pages(c); const next = P.findIndex((_, i) => !seen.has(i)); return {c, next, all: next < 0, f: cfam[c.id] ?? 0}; })
      .filter(x => !(x.all && x.f >= 90 && !fr.includes(x.c.id)))
      .sort((a, b) => (fr.includes(b.c.id) - fr.includes(a.c.id)) || (a.all - b.all) || a.f - b.f);
    const readNext = readOrder[0] ? {cid: readOrder[0].c.id, i: readOrder[0].all ? pages(readOrder[0].c).length - 1 : readOrder[0].next} : null;
    // 模擬卷：還沒寫過的科目先寫，之後在最弱的兩科輪流（90 分以上就換）
    const examLog = (D.log || []).filter(a => a.kind === 'exam');
    const lastExam = s => { for (let i = examLog.length - 1; i >= 0; i--) if (examLog[i].subj === s && (!hasExam || dayOf(examLog[i].at) >= addDays(exam.date, -60))) return examLog[i]; return null; };
    const mockOf = s => { const a = lastExam(s); return a ? {pct: a.pct, day: dayOf(a.at)} : null; };
    let examSubj = null;
    const unw = subs.filter(s => !mockOf(s)).sort((a, b) => fam[a] - fam[b]);
    if (unw.length) examSubj = unw[0];
    else { const two = weakOrder.slice(0, 2).filter(s => mockOf(s).pct < 90).sort((a, b) => mockOf(a).day.localeCompare(mockOf(b).day)); examSubj = two[0] || weakOrder.slice().sort((a, b) => mockOf(a).pct - mockOf(b).pct)[0] || null; }
    const examIds = s => { // 一科最多 25 題，各課輪流抽，盡量涵蓋整個範圍
      const by = range.filter(c => c.subj === s).map(c => shuffle(questions(c).map(q => q.gid))), out = [];
      while (out.length < 25 && by.some(x => x.length)) for (const x of by) if (x.length && out.length < 25) out.push(x.shift());
      return out;
    };
    const examToday = todayLog.some(a => a.kind === 'exam');
    return {T, courses, cmap, range, Q, hist, st, pool, cnt, unitCeec, ceecGrp, poolIds, famOf, subs, fam, cfam, weakOrder, hasExam, Dn, finishBy, studyDays, todo, goal, doneToday, review,
      pickFrom, sprintIds, wrongIds, focus: F, focusLeft, readNext, readGoal, readToday, examSubj, examIds, examToday, mockOf, pages};
  }

  // ---------- 卡點：每題對應到課程裡最相關的一段重點 ----------
  // 比對「題目＋正確答案＋解析」和「重點頁＋詳細講解」的雙字詞重疊；「從會考到高中」是導言，權重減半
  const gramsOf = t => { const s = String(t || '').toLowerCase().replace(/【[^】]*】/g, '').replace(/[\s，。、；：！？（）()「」『』〈〉《》…,.:;!?"'＝=＋+−\-×÷\/|<>≤≥]/g, ''); const g = new Set(); for (let i = 0; i < s.length - 1; i++) g.add(s.slice(i, i + 2)); return g; };
  const kpCache = new WeakMap();
  function kpOf(c, q, extra) {
    if (!c || !q) return null;
    let m = kpCache.get(c);
    if (!m) {
      const det = (((extra && extra.courses) || {})[c.id] || {}).detail || {};
      m = {q: {}, steps: ((c.data || {}).steps || []).map((s, i) => ({i, h: s.h, g: gramsOf([s.h, ...(s.points || []), ...(det[s.h] || [])].join(''))}))};
      kpCache.set(c, m);
    }
    if (m.q[q.id] !== undefined) return m.q[q.id];
    const g = gramsOf([q.q, q.kind === 'choice' ? (q.options || [])[0] : (q.answers || []).join(' '), q.explain].join(''));
    let best = null;
    for (const s of m.steps) { let n = 0; g.forEach(x => { if (s.g.has(x)) n++; }); const sc = n / Math.sqrt(s.g.size || 1) * (s.h === '從會考到高中' ? 0.5 : 1); if (n >= 2 && (!best || sc > best.sc)) best = {i: s.i, h: s.h, sc}; }
    return (m.q[q.id] = best ? {i: best.i, h: best.h} : null);
  }
  // 學測題（有 ans 欄位）：選項照原順序、可能 5 個選項、可能多選；ans 是正確選項的編號
  const LAB = q => q.lab || 'ABCDE';
  const labOpts = (q, idx) => idx.map(i => `(${LAB(q)[i]}) ${(q.options || [])[i]}`).join('；');
  const answerText = q => q.kind === 'choice' ? (q.ans ? labOpts(q, q.ans) : (q.options || [])[0]) : (q.answers || []).join('、');
  // 作答紀錄裡選錯的答案：一般選擇題存原選項編號 o（1～3），學測題存 p（選了哪些編號），填充題存文字 a
  const wrongText = (q, x) => x.p ? (x.p.length ? labOpts(q, x.p) : '（沒有選）') : x.o != null ? (q.options || [])[x.o] : x.a;
  // 學測題標了對應的高一單元（unit），卡點就對到那一課的重點
  const kpFor = (cmap, q, extra) => { const c = q.unit && cmap[q.unit] ? cmap[q.unit] : cmap[q.cid]; if (!c || c.kind === 'ceec') return null; const k = kpOf(c, q, extra); return k && {...k, cid: c.id}; };

  // ---------- 弱點與卡點分析 ----------
  function analyze(D, content, extra, T) {
    const S = state(D, content, null, T), inPool = new Set(Object.values(S.pool).flat());
    const per = {};   // 每題：寫幾次、錯幾次、選錯了什麼
    for (const a of (D.log || [])) for (const x of (a.answers || [])) {
      const q = S.Q[x.id]; if (!q) continue;
      const p = per[x.id] = per[x.id] || {n: 0, w: 0, ans: {}, last: null};
      p.n++; if (!x.ok) { p.w++; const t = wrongText(q, x); if (t != null && t !== '') { p.ans[t] = (p.ans[t] || 0) + 1; p.last = t; } }
    }
    const kps = {};
    for (const gid of inPool) {
      const q = S.Q[gid], k = kpFor(S.cmap, q, extra); if (!k) continue;
      const kc = S.cmap[k.cid], key = k.cid + '#' + k.i, st = S.st(q.gid), p = per[q.gid];
      const o = kps[key] = kps[key] || {key, cid: kc.id, subj: kc.subj, title: kc.data.title || kc.topic, i: k.i, h: k.h, ids: [], done: 0, w: 0, s: 0, wrongs: 0, tries: 0};
      o.ids.push(q.gid); if (st !== 'n') o.done++; if (st === 'w') o.w++; if (st === 's') o.s++; if (p) { o.wrongs += p.w; o.tries += p.n; }
    }
    const kpList = Object.values(kps).map(o => ({...o, acc: o.tries ? Math.round((o.tries - o.wrongs) / o.tries * 100) : null, score: o.w * 2 + o.s + o.wrongs * 0.3}))
      .filter(o => o.w + o.s > 0).sort((a, b) => b.score - a.score);
    // 反覆選同一個錯誤答案（2 次以上）＝ 很可能是觀念誤解
    const mis = Object.entries(per).filter(([id]) => inPool.has(id) && S.st(id) !== 'm')
      .flatMap(([id, p]) => Object.entries(p.ans).filter(([, n]) => n >= 2).map(([a, n]) => ({id, a, n}))).sort((x, y) => y.n - x.n);
    // 頑固錯題：錯 2 次以上、還沒練穩
    const stubborn = Object.keys(per).filter(id => inPool.has(id) && per[id].w >= 2 && S.st(id) !== 'm').sort((a, b) => per[b].w - per[a].w);
    const subj = {};
    for (const id in per) { const q = S.Q[id]; if (!inPool.has(id)) continue; const o = subj[q.subj] = subj[q.subj] || {tries: 0, wrongs: 0, qs: 0}; o.tries += per[id].n; o.wrongs += per[id].w; o.qs++; }
    // 卡點補強的題目：先放錯的、不穩的，再放這個卡點還沒寫過的
    const kpQuiz = (o, n = 15) => { const pr = id => ({w: 0, s: 1, n: 2, m: 3})[S.st(id)]; return shuffle(o.ids).sort((a, b) => pr(a) - pr(b)).slice(0, n); };
    return {S, per, kps: kpList, kpMap: kps, mis, stubborn, subj, kpQuiz, kpOfId: id => { const q = S.Q[id]; return q ? kpFor(S.cmap, q, extra) : null; }};
  }

  G.HSCore = {KEY, SUBJ, dayOf, today, daysTo, addDays, md, shuffle, blank, load, allCourses, questions, pages, state, kpOf, kpFor, wrongText, answerText, LAB, analyze};
})(typeof window !== 'undefined' ? window : globalThis);
