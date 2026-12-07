/* コアロジック（取り込み・正規化・集計・HR KPI）。ブラウザとNodeで共用 */
const KPI = (function () {
  const num = v => { if (v == null) return 0; const n = parseFloat(String(v).replace(/[,，円¥\s]/g, '')); return isFinite(n) ? n : 0; };
  const norm = s => String(s == null ? '' : s).normalize('NFKC').replace(/\\/g, '').replace(/[|｜]/g, '｜').replace(/\s+/g, '');
  function hash(s) { let h = 0x811c9dc5; s = String(s); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); }
  function ymd(s) { // -> 'YYYY-MM-DD' or ''
    if (!s) return '';
    const m = String(s).match(/(\d{4})[\/\-年.](\d{1,2})[\/\-月.](\d{1,2})/);
    return m ? m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0') : '';
  }
  function weekStart(d) { // 月曜始まり
    const t = new Date(d + 'T00:00:00Z'); const w = (t.getUTCDay() + 6) % 7; t.setUTCDate(t.getUTCDate() - w);
    return t.toISOString().slice(0, 10);
  }
  const month = d => d ? d.slice(0, 7) : '';
  function rangeFromName(name) { const m = String(name).match(/(\d{8})[_-](\d{8})/); if (!m) return null; const f = x => x.slice(0, 4) + '-' + x.slice(4, 6) + '-' + x.slice(6); return { from: f(m[1]), to: f(m[2]) }; }
  function stripBom(t) { return t.charCodeAt(0) === 0xFEFF ? t.slice(1) : t; }
  function parseCSV(text, Papa) { const r = Papa.parse(stripBom(text), { header: true, skipEmptyLines: true }); return r.data; }

  function detect(headers, name) {
    const h = new Set(headers); const has = (...a) => a.every(x => h.has(x));
    const base = String(name).split('/').pop();
    const dist = /^organic_/.test(base) ? 'organic' : /^sponsor_/.test(base) ? 'sponsor' : 'all';
    if (has('応募ID', '応募求人ID')) return { kind: 'air_applicants', media: 'air' };
    if (has('広告番号', 'キャンペーン名')) return { kind: 'air_ads', media: 'air', dist };
    if (has('求人タイトル', '利用金額')) return { kind: 'air_jobs', media: 'air', dist };
    if (has('名前', 'メールアドレス', '職種名')) return { kind: 'indeed_applicants', media: 'indeed' };
    if (has('求人', '参照番号', '表示回数', '応募数')) return { kind: 'indeed_jobs', media: 'indeed' };
    if (has('日付', '表示回数', '応募開始数')) return { kind: 'indeed_daily', media: 'indeed' };
    return { kind: 'unknown' };
  }

  // 各種レコード化 ------------------------------------------------
  function indeedDaily(rows) {
    const out = {};
    rows.forEach(r => {
      const d = ymd(r['日付']); if (!d) return;
      const o = out[d] || (out[d] = { media: 'indeed', date: d, imp: 0, clk: 0, st: 0, app: 0, cost: 0 });
      o.imp += num(r['表示回数']); o.clk += num(r['クリック数']); o.st += num(r['応募開始数']); o.app += num(r['応募数']); o.cost += num(r['費用']);
    });
    return Object.values(out);
  }
  function aggJobs(rows, media, period, f) {
    const out = {};
    rows.forEach(r => {
      const client = (f.client(r) || '').trim(), title = (f.title(r) || '').replace(/\\/g, '').trim(); if (!title) return;
      const key = norm(client + '|' + title);
      const o = out[key] || (out[key] = { media, from: period.from, to: period.to, client, title, tkey: norm(title), imp: 0, clk: 0, st: 0, app: 0, cost: 0, locs: 0, prefs: {} });
      o.imp += num(r[f.imp]); o.clk += num(r[f.clk]); o.st += num(r[f.st]); o.app += num(r[f.app]); o.cost += num(r[f.cost]); o.locs++;
      const p = r['都道府県']; if (p) o.prefs[p] = (o.prefs[p] || 0) + 1;
    });
    return Object.values(out).map(o => { o.id = media + '-' + o.from.replace(/-/g, '') + '-' + o.to.replace(/-/g, '') + '-' + hash(norm(o.client + '|' + o.title)); return o; });
  }
  const indeedJobs = (rows, period) => aggJobs(rows, 'indeed', period, { client: r => r['企業名'], title: r => r['求人'], imp: '表示回数', clk: 'クリック数', st: '応募開始数', app: '応募数', cost: '費用' });
  const airJobs = (rows, period) => aggJobs(rows, 'air', period, { client: r => r['企業名'], title: r => r['求人タイトル'], imp: '表示回数', clk: 'クリック数', st: '応募開始数', app: '応募数', cost: '利用金額' });
  function airAds(rows, dist, period) {
    return rows.map(r => {
      const d = period ? period.from : ymd(r['抽出期間(抽出日）'] || r['抽出期間(抽出日)']); if (!d) return null; const to = period ? period.to : d;
      const no = r['広告番号'];
      return { id: 'air-' + d.replace(/-/g, '') + '-' + to.replace(/-/g, '') + '-' + no + '-' + dist, media: 'air', date: d, from: d, to, adNo: String(no), campaign: r['キャンペーン名'], dist, imp: num(r['表示回数']), clk: num(r['クリック数']), st: num(r['応募開始数']), app: num(r['応募数']), cost: num(r['費用']), jobs: num(r['配信実績あり求人数']) };
    }).filter(Boolean);
  }
  function indeedApplicants(rows) {
    return rows.map(r => {
      const mail = String(r['メールアドレス'] || ''); const local = mail.split('@')[0].replace(/_[^_]*$/, '');
      const ph = String(r['電話番号'] || '').replace(/\D/g, '');
      const pkey = hash(local || ph || r['名前']);
      const d = ymd(r['日付']);
      return { id: 'indeed-' + pkey + '-' + d.replace(/-/g, '') + '-' + hash(norm(r['職種名'])), media: 'indeed', pkey, personKey: hash(ph || r['名前']), name: String(r['名前'] || '').trim(), date: d, status: r['ステータス'] || '', title: r['職種名'] || '', tkey: norm(r['職種名']), place: r['勤務地'] || '', pref: ((r['勤務地'] || '').match(/^(.{2,3}[都道府県])/) || [])[1] || '', route: r['応募経路'] || '', resPref: r['応募者の居住地'] || '' };
    }).filter(a => a.date);
  }
  function airApplicants(rows) { // 氏名・連絡先は保存しない
    return rows.map(r => ({ id: 'air-' + r['応募ID'], media: 'air', date: ymd(r['応募日時']), status: r['対応状況'] || '', jobId: String(r['応募求人ID'] || ''), client: r['応募勤務地'] || '', title: r['職種名'] || '', tkey: norm(r['職種名']), via: r['応募媒体'] || '' })).filter(a => a.date);
  }

  // 求人タイトル×都道府県 での自動紐付け ----------------------------
  function matchApplicants(apps, jobs) {
    const idx = {}; jobs.forEach(j => { (idx[j.tkey] || (idx[j.tkey] = [])).push(j); });
    let hit = 0;
    const res = apps.map(a => {
      const c = idx[a.tkey]; if (!c) return { a, job: null };
      hit++;
      let best = c[0]; if (a.pref) { const m = c.find(j => j.prefs[a.pref]); if (m) best = m; }
      return { a, job: best };
    });
    return { res, hit, total: apps.length };
  }

  // 集計 ---------------------------------------------------------
  const zero = () => ({ imp: 0, clk: 0, st: 0, app: 0, cost: 0 });
  function add(t, r) { t.imp += r.imp || 0; t.clk += r.clk || 0; t.st += r.st || 0; t.app += r.app || 0; t.cost += r.cost || 0; return t; }
  const div = (a, b) => b ? a / b : null;
  function rates(t) { return { ctr: div(t.clk, t.imp), asr: div(t.st, t.clk), ar: div(t.app, t.clk), cpc: div(t.cost, t.clk), cpa: div(t.cost, t.app) }; }
  function groupBy(rows, keyFn) { const o = {}; rows.forEach(r => { const k = keyFn(r); add(o[k] || (o[k] = zero()), r); }); return o; }

  // HR（スプレッドシート）------------------------------------------
  function table(values) { const h = values[0] || []; return values.slice(1).map(r => { const o = {}; h.forEach((k, i) => o[k] = r[i] == null ? '' : r[i]); return o; }).filter(o => Object.values(o).some(v => String(v).trim() !== '')); }
  const hasDate = v => !!ymd(v);
  function hrMetrics(cands, sel, m, opt) {
    opt = opt || {}; const std = opt.stdRate == null ? 0.35 : opt.stdRate; const denom = opt.offerDenom || 'interview';
    const inM = d => ymd(d).slice(0, 7) === m;
    const meet = cands.filter(c => inM(c['初回面談日']));
    const recBy = {}; sel.forEach(s => { if (hasDate(s['推薦日'])) recBy[s['候補者ID']] = (recBy[s['候補者ID']] || 0) + 1; });
    const rec1 = meet.filter(c => (recBy[c['候補者ID']] || 0) >= 1).length;
    const rec3 = meet.filter(c => (recBy[c['候補者ID']] || 0) >= 3).length;
    const recs = sel.filter(s => inM(s['推薦日']));
    const passed = recs.filter(s => hasDate(s['初回面接日'])).length;
    const itv = sel.filter(s => inM(s['初回面接日']));
    const offers = sel.filter(s => inM(s['内定日']));
    const offerBase = denom === 'rec' ? sel.filter(s => inM(s['推薦日'])).length : itv.length;
    const offerNum = denom === 'rec' ? sel.filter(s => inM(s['推薦日']) && hasDate(s['内定日'])).length : itv.filter(s => hasDate(s['内定日'])).length;
    const accepted = offers.filter(s => hasDate(s['承諾日'])).length;
    const joins = sel.filter(s => inM(s['入社日']));
    let sales = 0, std_used = 0;
    joins.forEach(s => { const sal = num(s['提示年収(万円)']); let rt = num(String(s['手数料率(空欄は標準)']).replace('%', '')); if (rt > 1) rt /= 100; if (!rt) { rt = std; std_used++; } sales += sal * rt; });
    const hasMeetCols = cands.length && ('面談日程確定日' in cands[0]) && ('面談結果' in cands[0]);
    let meetRate = null;
    if (hasMeetCols) { const sched = cands.filter(c => inM(c['面談日程確定日'])); meetRate = div(sched.filter(c => String(c['面談結果']).includes('実施')).length, sched.length); }
    return { month: m, meet: meet.length, rec1, rec3, recRate: div(rec1, meet.length), rec3Rate: div(rec3, meet.length), recCount: recs.length, passed, passRate: div(passed, recs.length), itv: itv.length, offers: offers.length, offerRate: div(offerNum, offerBase), offerBase, accepted, acceptRate: div(accepted, offers.length), joins: joins.length, sales, stdUsed: std_used, hasMeetCols, meetRate };
  }

  const CHANNELS = ['Indeed', 'Airワーク', 'ビズリーチ', 'オープンワーク', 'リファラル'];
  function channelOf(v) {
    const s = String(v || '').normalize('NFKC').toLowerCase().trim(); if (!s) return '未設定';
    if (/indeed|インディード/.test(s)) return 'Indeed';
    if (/air|エアワーク|エアー/.test(s)) return 'Airワーク';
    if (/ビズ|biz/.test(s)) return 'ビズリーチ';
    if (/オープンワーク|openwork|^ow$/.test(s)) return 'オープンワーク';
    if (/リファラル|紹介|referral/.test(s)) return 'リファラル';
    return 'その他';
  }
  function splitByChannel(cands, sel, ch) {
    const ids = new Set(cands.filter(c => channelOf(c['流入元']) === ch).map(c => c['候補者ID']));
    return { c: cands.filter(c => ids.has(c['候補者ID'])), s: sel.filter(s => ids.has(s['候補者ID'])) };
  }
  function monthList(from, to) { const o = []; let [y, m] = from.split('-').map(Number); const [ty, tm] = to.split('-').map(Number); while (y < ty || (y === ty && m <= tm)) { o.push(y + '-' + String(m).padStart(2, '0')); m++; if (m > 12) { m = 1; y++; } } return o; }
  // 流入元別：当月と累計（from〜m）。costFn(ch, month) -> 円
  function channelRows(cands, sel, m, from, opt, costFn, rateFn) {
    const present = new Set(cands.map(c => channelOf(c['流入元'])));
    const chs = CHANNELS.concat(['その他', '未設定'].filter(x => present.has(x)));
    const ms = monthList(from, m);
    return chs.map(ch => {
      const sp = splitByChannel(cands, sel, ch);
      const one = mm => { const h = hrMetrics(sp.c, sp.s, mm, opt); const sy = h.sales * 10000; const rt = rateFn ? rateFn(ch, mm) : null; const cost = rt != null ? sy * (1 - rt) : (costFn(ch, mm) || 0); return { ...h, salesYen: sy, cost }; };
      const cur = one(m);
      const cum = ms.map(one).reduce((a, h) => ({ meet: a.meet + h.meet, rec1: a.rec1 + h.rec1, itv: a.itv + h.itv, offers: a.offers + h.offers, joins: a.joins + h.joins, salesYen: a.salesYen + h.salesYen, cost: a.cost + h.cost }), { meet: 0, rec1: 0, itv: 0, offers: 0, joins: 0, salesYen: 0, cost: 0 });
      const fin = o => { o.gross = o.salesYen - o.cost; o.grossRate = o.salesYen > 0 ? o.gross / o.salesYen : null; return o; };
      return { ch, cur: fin({ meet: cur.meet, rec1: cur.rec1, itv: cur.itv, offers: cur.offers, joins: cur.joins, salesYen: cur.salesYen, cost: cur.cost }), cum: fin(cum) };
    });
  }
  function byOwner(cands, sel, m, opt, owners) {
    owners = owners || [...new Set(cands.map(c => c['担当者']).filter(Boolean))];
    const ids = o => new Set(cands.filter(c => c['担当者'] === o).map(c => c['候補者ID']));
    const rows = owners.map(o => { const i = ids(o); return { owner: o, ...hrMetrics(cands.filter(c => i.has(c['候補者ID'])), sel.filter(s => i.has(s['候補者ID'])), m, opt) }; });
    const other = cands.filter(c => !owners.includes(c['担当者']));
    if (other.length) { const i = new Set(other.map(c => c['候補者ID'])); rows.push({ owner: '担当未設定・他', ...hrMetrics(other, sel.filter(s => i.has(s['候補者ID'])), m, opt) }); }
    return rows;
  }
  return { num, norm, hash, ymd, weekStart, month, rangeFromName, parseCSV, detect, indeedDaily, indeedJobs, airJobs, airAds, indeedApplicants, airApplicants, matchApplicants, zero, add, rates, groupBy, table, hrMetrics, byOwner, div, CHANNELS, channelOf, splitByChannel, monthList, channelRows };
})();
if (typeof module !== 'undefined') module.exports = KPI;
