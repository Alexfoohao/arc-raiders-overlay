// 抓 arctracker /api/projects，产出 src/projects.json（活动项目 + 阶段材料）。
// 只取界面要用的字段，并转成国服官中名；物品名不在这里落 —— 由 item-library.json 提供，
// 避免同一名称两个来源（口子一开就对不上）。
const fs = require('fs');
const path = require('path');
const https = require('https');

const OUT = path.join(__dirname, 'src', 'projects.json');

function get(url){
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0', 'Accept': 'application/json' } }, (res) => {
      if (res.statusCode !== 200){
        reject(new Error('HTTP ' + res.statusCode));
        res.resume();
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    }).on('error', reject);
  });
}

(async () => {
  const raw = await get('https://arctracker.io/api/projects');
  const j = JSON.parse(raw);
  const list = j.projects || j;
  const ids = Object.keys(list);

  const now = Date.now() / 1000;
  const out = { builtAt: new Date().toISOString().slice(0, 19) + 'Z', source: 'https://arctracker.io/api/projects', projects: [] };

  let phases = 0, matRows = 0, catRows = 0, live = 0;
  for (const id of ids){
    const p = list[id];
    if (!p || !p.id) continue;
    const nm = (p.name && (p.name['zh-CN'] || p.name.en)) || id;
    const end = Number(p.endDate) || 0;
    const start = Number(p.startDate) || 0;
    // 「当前活动」判据：未禁用 + 有结束时间且未过 + 有开始时间且已开始
    const isLive = !p.disabled && end > now && (!start || start <= now);
    if (isLive) live++;

    const ph = [];
    for (const q of (p.phases || [])){
      if (!q) continue;
      phases++;
      const items = [];
      for (const r of (q.requirementItemIds || [])){
        if (!r || !r.itemId) continue;
        items.push({ id: String(r.itemId), need: Number(r.quantity) || 0 });
        matRows++;
      }
      // 行为/伤害类目标：requirementItemIds 为空但确有实质目标，不能显示成「0 项材料」
      const cats = [];
      for (const c of (q.requirementCategories || [])){
        if (!c) continue;
        cats.push({
          cat: String(c.category || ''),
          kind: String(c.kind || ''),
          need: Number(c.valueRequired) || 0,
          cn: (c.localizations && c.localizations['zh-CN']) || '',
        });
        catRows++;
      }
      ph.push({
        n: Number(q.phase) || (ph.length + 1),
        name: (q.name && (q.name['zh-CN'] || q.name.en)) || '',
        mats: items,
        cats,
      });
    }
    out.projects.push({
      id,
      n: nm,
      desc: (p.description && (p.description['zh-CN'] || p.description.en)) || '',
      disabled: !!p.disabled,
      start: start || 0,
      end: end || 0,
      live: isLive,
      phases: ph,
    });
  }
  out.projects.sort((a, b) => (b.live - a.live) || (a.end - b.end));

  fs.writeFileSync(OUT, JSON.stringify(out, null, 1), 'utf8');
  console.log('RESULT projects=' + out.projects.length
    + ' live=' + live
    + ' phases=' + phases
    + ' matRows=' + matRows
    + ' catRows=' + catRows
    + ' bytes=' + fs.statSync(OUT).size
    + ' OK');
})().catch((e) => { console.log('FAIL ' + e.message); process.exit(1); });
