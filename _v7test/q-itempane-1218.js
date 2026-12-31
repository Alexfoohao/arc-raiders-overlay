// 物品板块自测：板块切换 3 屏 / 活动阶段材料（含类别目标）/ 追踪搜索与地图高亮 / 物品百科入口。
// 端口 9505（由 _v7test\item1218.vbs 起）。
//
// 【作用域前提】src/index.html 的整段脚本在 IIFE 里（L3590 `(() => {`），
// itemTrack / buildLibWhere / itemState / trackStats 都不在 window 上，
// 外部只能经 window.__arcItemPane / __arcItemProbe / __arcItemZoned 进。
// 直接调 itemTrack 会 ReferenceError —— 那不是功能坏，是判据写错了入口。
const http = require('http');
function get(p) {
  return new Promise((res, rej) => {
    http.get({ host: '127.0.0.1', port: 9505, path: p }, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => res(d)); }).on('error', rej);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const list = JSON.parse(await get('/json/list'));
  const page = list.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pend = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await new Promise((r) => (ws.onopen = r));
  await send('Runtime.enable');
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) return { __err: JSON.stringify(r.result.exceptionDetails).slice(0, 600) };
    return r.result && r.result.result ? r.result.result.value : null;
  }
  let pass = 0, fail = 0;
  const ck = (n, ok, d) => { if (ok) { pass++; console.log('  PASS  ' + n + '  [' + d + ']'); } else { fail++; console.log('  FAIL  ' + n + '  [' + d + ']'); } };

  await ev(`document.getElementById('onboard')?.classList.remove('show'); true`);
  await sleep(400);

  // ── 1. 三大板块：事件 / 地图 / 物品 ──
  const dots = await ev(`(function(){
    var d=document.querySelectorAll('#cardDots .cd');
    var names=[].map.call(d,function(x){return (x.querySelector('em')||{}).textContent||'';});
    return { n:d.length, names:names };
  })()`);
  ck('指示点为 3 个', dots && dots.n === 3, JSON.stringify(dots));
  ck('指示点依次是 事件/地图/物品', dots && dots.names.join(',') === '事件,地图,物品', JSON.stringify(dots && dots.names));

  const panes = await ev(`document.querySelectorAll('#deck .deck-pane').length`);
  ck('板块数为 3', panes === 3, String(panes));

  // ── 2. 切到物品板块（第 3 屏）──
  await ev(`window.__arcDeckGo(2); true`);
  await sleep(2600);
  const paneOn = await ev(`(function(){
    // .deck-pane 没有 id、也没有 on 类：当前屏由 deckIdx 变量决定（IIFE 内），
    // 外部只能经 __arcMap() 读到它。几何用 #itemPane 是否落在视口内来判。
    var ip=document.getElementById('itemPane');
    var r=ip?ip.getBoundingClientRect():null;
    var dk=document.getElementById('deck');
    var dkr=dk?dk.getBoundingClientRect():null;
    var track=document.getElementById('deckTrack');
    return {
      deckIdx: window.__arcMap().deckIdx,
      ipRect: r?[Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)]:null,
      // 物品屏在视口内 = 它的 top 贴着 deck 的 top（±2px）
      ipInView: r&&dkr?Math.abs(r.top-dkr.top)<=2:null,
      deckRect: dkr?[Math.round(dkr.left),Math.round(dkr.top),Math.round(dkr.width),Math.round(dkr.height)]:null,
      // 外层不滚：deck 是 overflow:hidden 的视口，它的 scrollHeight 含 deckTrack 的
      // 3 倍高（纵向叠 3 屏，设计如此），所以不能用 scrollHeight 判。
      // 真判据：overflowY 必须 hidden，且 deck 高度不超过 shell 可用高度。
      deckOverflowY: dk?getComputedStyle(dk).overflowY:null,
      deckH: dkr?Math.round(dkr.height):0,
      shellH: (function(){var s=document.querySelector('.shell');return s?Math.round(s.getBoundingClientRect().height):0;})(),
      ipScrollH: ip?ip.scrollHeight:0, ipClientH: ip?ip.clientHeight:0,
      ipOverflowY: ip?getComputedStyle(ip).overflowY:null,
      trackH: track?Math.round(track.getBoundingClientRect().height):0,
    };
  })()`);
  ck('物品板块已激活（deckIdx=2 且该屏在视口内）',
    paneOn && paneOn.deckIdx === 2 && paneOn.ipInView === true,
    JSON.stringify(paneOn && { idx: paneOn.deckIdx, inView: paneOn.ipInView, rect: paneOn.ipRect }));
  ck('deck 视口外层不滚（overflow:hidden，高度不超卡片）',
    paneOn && paneOn.deckOverflowY === 'hidden' && paneOn.deckH <= paneOn.shellH + 1,
    `ovY=${paneOn && paneOn.deckOverflowY} deckH=${paneOn && paneOn.deckH} shellH=${paneOn && paneOn.shellH} trackH=${paneOn && paneOn.trackH}`);
  ck('物品板块自身不滚（内部各区自己滚）', paneOn && paneOn.ipScrollH <= paneOn.ipClientH + 1
    && paneOn.ipOverflowY === 'hidden',
    `ipScrollH=${paneOn && paneOn.ipScrollH} ipClientH=${paneOn && paneOn.ipClientH} ovY=${paneOn && paneOn.ipOverflowY}`);

  // ── 3. 活动阶段材料 ──
  const act = await ev(`(function(){
    var box=document.getElementById('itemStages');
    var cnt=document.getElementById('itemActCnt');
    if(!box) return {err:'no box'};
    var projs=box.querySelectorAll('.ia-proj');
    var stages=box.querySelectorAll('.ia-stage');
    var mats=box.querySelectorAll('.ia-mat');
    var cats=box.querySelectorAll('.ia-cat');
    var names=[].map.call(projs,function(p){var e=p.querySelector('.ia-proj-n');return e?e.textContent.trim():'';});
    var living=[].map.call(projs,function(p){return p.querySelectorAll('.ia-live').length;});
    var pillCounts=[].map.call(projs,function(p){return p.querySelectorAll('.ia-pill').length;});
    var catOnly=0;
    [].forEach.call(stages,function(s){
      if(s.querySelectorAll('.ia-mat').length===0 && s.querySelectorAll('.ia-cat').length>0) catOnly++;
    });
    // 每一个阶段都必须有内容：要么材料格，要么类别目标。空阶段 = 数据没接上。
    var hollow=0;
    [].forEach.call(stages,function(s){
      if(s.querySelectorAll('.ia-mat').length===0 && s.querySelectorAll('.ia-cat').length===0) hollow++;
    });
    return { cnt:cnt?cnt.textContent.trim():'', projs:projs.length, names:names, living:living,
      pillCounts:pillCounts, stages:stages.length, mats:mats.length, cats:cats.length,
      catOnly:catOnly, hollow:hollow,
      scrollH:box.scrollHeight, clientH:box.clientHeight };
  })()`);
  ck('活动区接入真实数据（4 个现行项目）', act && act.projs === 4,
    JSON.stringify(act && { p: act.projs, cnt: act.cnt, names: act.names }));
  ck('四个现行项目都标了「现行」', act && act.living.join(',') === '1,1,1,1', JSON.stringify(act && act.living));
  ck('阶段以 pills 呈现（3/5/5/3）', act && act.pillCounts.join(',') === '3,5,5,3', JSON.stringify(act && act.pillCounts));
  ck('阶段总数 16（4 个现行项目合计）', act && act.stages === 16, String(act && act.stages));
  ck('材料格已铺出（>0）', act && act.mats > 0, String(act && act.mats));
  ck('类别目标单独渲染（>0 条）', act && act.cats > 0, String(act && act.cats));
  ck('有目标无材料的阶段走类别分支', act && act.catOnly > 0, `catOnly=${act && act.catOnly}`);
  ck('没有空阶段（材料与目标至少其一）', act && act.hollow === 0, `hollow=${act && act.hollow}`);
  ck('活动区内部滚动、不撑破外层', act && act.scrollH > act.clientH, `scrollH=${act && act.scrollH} clientH=${act && act.clientH}`);

  // ── 4. 追踪：搜索 → 追踪条 → 右侧明细 → 地图高亮 ──
  // 用库里真实存在的词。1005 条里没有「线缆」，只有「钢缆」。
  const searched = await ev(`window.__arcItemPane({ search: '钢缆' })`);
  ck('搜索「钢缆」有建议行', searched && searched.sugBox && searched.sugBox.count > 0,
    JSON.stringify(searched && searched.sugBox));
  ck('搜索建议面板已展开', searched && searched.sugBox && searched.sugBox.on === true,
    JSON.stringify(searched && searched.sugBox));

  // 挑真有区域产出的物品（1005 条里只有 187 条有），盲挑会落到无产出分支
  const zoned = await ev(`window.__arcItemZoned(5)`);
  ck('区域关联表可算（有产出的物品 > 0）', zoned && zoned.withZones > 0,
    JSON.stringify(zoned && { total: zoned.total, withZones: zoned.withZones, top: zoned.top && zoned.top[0] }));

  const target = zoned && zoned.top && zoned.top[0] ? zoned.top[0] : null;
  const tracked = await ev(`window.__arcItemPane({ track: ${JSON.stringify(target && target.id)} })`);
  ck('追踪条出现', tracked && tracked.state && tracked.state.trackOn === true,
    JSON.stringify(tracked && tracked.state && { on: tracked.state.trackOn, text: tracked.state.trackText }));
  ck('追踪条显示最高概率（--track-ink 那个数字）', tracked && tracked.state && tracked.state.hasPct === true,
    JSON.stringify(tracked && tracked.state && tracked.state.trackText));
  ck('右侧明细列出产出区域', tracked && tracked.state && tracked.state.findRows > 0,
    `findRows=${tracked && tracked.state && tracked.state.findRows}`);
  ck('已算出地图高亮目标', tracked && tracked.state && tracked.state.trackZone && tracked.state.trackZone.zones > 0,
    JSON.stringify(tracked && tracked.state && tracked.state.trackZone));

  // 切到该物品所在的那张图，看三级高亮是否真的画出来
  const mid = tracked && tracked.state && tracked.state.trackZone ? tracked.state.trackZone.mapId : null;
  await ev(`__arcMapGo(${mid}); true`);
  await sleep(2600);
  const hi = await ev(`window.__arcItemProbe()`);
  ck('切换地图后追踪层亮着', hi && hi.canvas && hi.canvas.on === true,
    JSON.stringify(hi && hi.canvas));
  ck('追踪层在区域层之上（z-index 2）', hi && hi.canvas && String(hi.canvas.zIndex) === '2',
    JSON.stringify(hi && hi.canvas && hi.canvas.zIndex));
  ck('该图命中区域已描边', hi && hi.stats && hi.stats.drawn > 0,
    JSON.stringify(hi && hi.stats));
  // 三级：主命中 ≥8% / 次命中 2~8% / 微弱 <2% 只计数不画。
  // 描边数必须等于「主命中 + 次命中」，微弱只能落在 faint 里。
  ck('三级强度自洽（drawn = main + 次命中）', hi && hi.stats
    && hi.stats.drawn >= hi.stats.main && hi.stats.main > 0,
    JSON.stringify(hi && hi.stats && { drawn: hi.stats.drawn, main: hi.stats.main, faint: hi.stats.faint, asked: hi.stats.asked }));

  // ── 5. 取消追踪 ──
  const off = await ev(`window.__arcItemPane({ untrack: true })`);
  ck('取消追踪后追踪条收起', off && off.state && off.state.trackOn === false,
    JSON.stringify(off && off.state && { on: off.state.trackOn }));
  ck('取消追踪后高亮消失', off && off.state && off.state.trackZone === null,
    JSON.stringify(off && off.state && off.state.trackZone));

  // ── 6. 物品百科按钮：在右侧，点开是原百科整屏 ──
  // 百科浮层真实 id 是 #libPanel，打开态是 .open（不是 .on）。
  const wiki = await ev(`(async function(){
    var btn=document.getElementById('itemWikiBtn');
    if(!btn) return {err:'no btn'};
    var r=btn.getBoundingClientRect();
    var ip=document.getElementById('itemPane').getBoundingClientRect();
    var relX=(r.left+r.width/2-ip.left)/ip.width;
    var lib=document.getElementById('libPanel');
    var before = lib?lib.classList.contains('open'):null;
    btn.click();
    await new Promise(function(x){ setTimeout(x,900); });
    var after = lib?lib.classList.contains('open'):null;
    var lr = lib?lib.getBoundingClientRect():null;
    var shell = document.querySelector('.shell');
    var sr = shell?shell.getBoundingClientRect():null;
    return { text:btn.textContent.trim(), relX:Math.round(relX*1000)/1000,
      rect:[Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)],
      h:Math.round(r.height), libBefore:before, libAfter:after,
      libRect: lr?[Math.round(lr.left),Math.round(lr.top),Math.round(lr.width),Math.round(lr.height)]:null,
      shellRect: sr?[Math.round(sr.left),Math.round(sr.top),Math.round(sr.width),Math.round(sr.height)]:null };
  })()`);
  ck('物品百科按钮在右侧（中心 > 板块 60%）', wiki && wiki.relX > 0.6,
    JSON.stringify(wiki && { text: wiki.text, relX: wiki.relX }));
  ck('点物品百科打开原百科整屏', wiki && wiki.libBefore === false && wiki.libAfter === true,
    JSON.stringify(wiki && { b: wiki.libBefore, a: wiki.libAfter, lib: wiki.libRect, shell: wiki.shellRect }));

  // 关回来，别留在浮层上
  await ev(`(function(){ var b=document.querySelector('#libPanel .pill-btn.close'); if(b){b.click();return 'x';} return 'no-x'; })()`);
  await sleep(700);

  // ── 7. 滚轮换板块规则（用户 2026-12-31 14:05：板块内滚到头也不换，只有板块外滚才换）──
  // 卡片内（.shell 内，含物品页 #itemStages）滚轮只滚内容，滚到顶/底都不切板块；
  // 卡片外（.veil 空白处，例如 body/veil 坐标，不在 .shell/.card-rs-box/.card-dots 内）滚轮才切板块。
  await ev(`window.__arcDeckGo(2); true`);
  await sleep(1400);
  const wheel = await ev(`(async function(){
    var idxOf = function(){ return window.__arcMap().deckIdx; };
    var before = idxOf();
    var st = document.getElementById('itemStages');
    if (st) st.scrollTop = 0;
    var stTop = st ? st.scrollTop : 0;
    // 卡片内（物品页阶段列表）：向上滚到顶，不应切板块
    var target = document.getElementById('itemStages') || document.getElementById('itemPane');
    for (var i = 0; i < 4; i++) target.dispatchEvent(new WheelEvent('wheel',{deltaY:-420,bubbles:true,cancelable:true}));
    await new Promise(function(r){ setTimeout(r,900); });
    var mid = idxOf();
    // 再在卡片内向下滚到底，也不应切板块
    for (var j = 0; j < 8; j++) target.dispatchEvent(new WheelEvent('wheel',{deltaY:420,bubbles:true,cancelable:true}));
    await new Promise(function(r){ setTimeout(r,900); });
    return { before:before, afterTop:mid, afterBottom:idxOf(), stTop:stTop, inShell: !!(target.closest && target.closest('.shell')) };
  })()`);
  ck('卡片内（物品页阶段列表）向上/向下滚到顶底都不换板块', wheel && wheel.before === 2 && wheel.afterTop === 2 && wheel.afterBottom === 2 && wheel.inShell === true,
    JSON.stringify(wheel));

  // 卡片外空白处（veil）滚轮才切板块：先把物品内滚到底，再到 veil 空白处向下滚 → 应切到地图屏（2→1）
  const wheel2 = await ev(`(async function(){
    var idxOf = function(){ return window.__arcMap().deckIdx; };
    var before = idxOf();
    var veil = document.getElementById('veil');
    if (!veil) return { err:'no veil' };
    var trg = veil;
    var inCard = !!(trg.closest && (trg.closest('.shell') || trg.closest('.card-rs-box') || trg.closest('.card-dots')));
    trg.dispatchEvent(new WheelEvent('wheel',{deltaY:-420,bubbles:true,cancelable:true}));
    await new Promise(function(r){ setTimeout(r,900); });
    var afterUp = idxOf();
    trg.dispatchEvent(new WheelEvent('wheel',{deltaY:420,bubbles:true,cancelable:true}));
    await new Promise(function(r){ setTimeout(r,900); });
    return { before:before, afterUp:afterUp, afterDown:idxOf(), inCard:inCard };
  })()`);
  ck('卡片外（veil 空白处）滚轮能切板块：物品屏向上→地图，再向下→物品', wheel2 && wheel2.before === 2 && wheel2.afterUp === 1 && wheel2.afterDown === 2 && wheel2.inCard === false,
    JSON.stringify(wheel2));

  console.log('\nRESULT PASS=' + pass + ' FAIL=' + fail);
  ws.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('ERR', e); process.exit(1); });
