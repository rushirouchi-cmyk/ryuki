/**
 * 顧客管理（人材紹介）：ステージ別タブで候補者カードを並べ、開いたカードで進捗を更新してCA別シートに書き戻す。
 * 表示と入力だけ。書き込みの手順・確認は src/sync/write.ts、タブの振り分けは src/views/crm.ts。
 * 氏名と自由記入（次回アクション・メモ・次の一手）はこの画面だけで読む。同期・集計・外部提出には入れない（D-33・D-38）。
 */
import { useEffect, useMemo, useState } from 'react';
import { CHANNELS } from '../metrics/channel';
import { MEETING_RESULTS } from '../metrics/hr';
import type { Snapshot } from '../sync/events';
import { CANDIDATE_WRITABLE, SELECTION_WRITABLE, SOURCES, type SheetReader, type SheetSource, type SheetWriter } from '../sync/sources';
import { ACTIVITY, selectionKey, STAGES, type CleanRow } from '../sync/validate';
import { addCandidate, addSelection, applyEdit, changedColumns, checkFields, readPrivate, REASONS, WriteError, type Fields, type PrivateText } from '../sync/write';
import { CRM_TABS, crmCards, inTab, type CrmCard, type CrmTab } from '../views/crm';
import { Tag } from './parts';

/** ステージにしたとき自動で今日を入れる日付の欄（空のときだけ） */
const DATE_OF_STAGE: Record<string, string> = {
  '提案': '提案日', '推薦・書類選考中': '推薦日', '面接': '初回面接日', '内定': '内定日', '内定承諾': '承諾日', '入社': '入社日',
};
const CAND_FIELDS = Object.keys(CANDIDATE_WRITABLE);
const SEL_FIELDS = Object.keys(SELECTION_WRITABLE);
const SEL_DATE_FIELDS = ['提案日', '推薦日', '初回面接日', '次回面接日', '内定日', '承諾日', '入社予定日', '入社日'];
const SENSITIVE_NOTE = '健康・家族・信条などのセンシティブな内容や、他の候補者の情報は書かないでください。氏名と自由記入はこの画面とシートだけで使い、集計・外部提出には使いません。';

type Ctx = { src: SheetSource; reader: SheetReader; writer: SheetWriter | null; refresh: () => Promise<void>; today: string };

const pick = (r: Record<string, string | undefined>, ks: string[]): Fields => Object.fromEntries(ks.map(k => [k, r[k] ?? '']));
const errMsg = (e: unknown) => (e instanceof WriteError ? e.message : 'シートに書き込めませんでした。権限（自分のファイルか）と通信を確認してください');

function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return <label className={wide ? 'f wide' : 'f'}><span>{label}</span>{children}</label>;
}

/** 下書き・保存・結果表示の共通部分 */
function useDraft(base: Fields) {
  const [d, setD] = useState<Fields>(base);
  const key = JSON.stringify(base);
  useEffect(() => setD(base), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return [d, setD] as const;
}

function SaveBar({ n, busy, ro, onSave, onReset, msg, warn }: { n: number; busy: boolean; ro: boolean; onSave: () => void; onReset: () => void; msg: string; warn: string[] }) {
  return (
    <>
      <div className="savebar">
        <button className="btn" disabled={ro || busy || n === 0} onClick={onSave}>{busy ? '書き込み中…' : `シートに保存（${n}か所）`}</button>
        <button className="btn g" disabled={busy || n === 0} onClick={onReset}>取り消す</button>
        {msg && <span className={msg.startsWith('保存') ? 'ok' : 'er'}>{msg}</span>}
      </div>
      {warn.length > 0 && <p className="note wn">{warn.join('／')}</p>}
    </>
  );
}

function CandidateEditor({ card, free, ctx }: { card: CrmCard; free: Fields | undefined; ctx: Ctx }) {
  const base = useMemo(() => ({ ...pick(card.candidate, CAND_FIELDS), '氏名': free?.['氏名'] ?? '', '次回アクション': free?.['次回アクション'] ?? '', 'メモ': free?.['メモ'] ?? '' }), [card, free]);
  const [d, setD] = useDraft(base);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const chk = checkFields('candidate', d);
  const n = changedColumns(base, d).length;
  const set = (k: string) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });
  const save = async () => {
    setBusy(true); setMsg('');
    try { const r = await applyEdit(ctx.reader, ctx.writer!, ctx.src, { kind: 'candidate', id: card.id }, base, d); setMsg(`保存しました（${r.written.join('・')}）`); await ctx.refresh(); }
    catch (e) { setMsg(errMsg(e)); } finally { setBusy(false); }
  };
  const date = (k: string) => <input type="date" value={d[k] ?? ''} onChange={set(k)} aria-invalid={!!chk.errors[k]} />;
  return (
    <section className="ed">
      <h4>候補者</h4>
      <div className="grid">
        <Field label="氏名"><input value={d['氏名']} onChange={set('氏名')} disabled={!free} placeholder={free ? '' : '読み込み中…'} aria-invalid={!!chk.errors['氏名']} autoComplete="off" /></Field>
        <Field label="流入元"><select value={d['流入元']} onChange={set('流入元')}><option value="">（空）</option>{CHANNELS.map(x => <option key={x}>{x}</option>)}</select></Field>
        <Field label="活動状況"><select value={d['活動状況']} onChange={set('活動状況')}><option value="">（空）</option>{ACTIVITY.map(x => <option key={x}>{x}</option>)}</select></Field>
        <Field label="次回接点日">{date('次回接点日')}</Field>
        <Field label="初回面談日">{date('初回面談日')}</Field>
        <Field label="面談日程確定日">{date('面談日程確定日')}</Field>
        <Field label="面談予定日">{date('面談予定日')}</Field>
        <Field label="面談結果"><select value={d['面談結果']} onChange={set('面談結果')}><option value="">（空）</option>{MEETING_RESULTS.map(x => <option key={x}>{x}</option>)}</select></Field>
        <Field label="次回アクション（自由記入）" wide><textarea rows={2} value={d['次回アクション']} onChange={set('次回アクション')} /></Field>
        <Field label="メモ（自由記入）" wide><textarea rows={3} value={d['メモ']} onChange={set('メモ')} /></Field>
      </div>
      <p className="note">{SENSITIVE_NOTE}</p>
      <SaveBar n={n} busy={busy} ro={!ctx.writer || Object.keys(chk.errors).length > 0} onSave={() => void save()} onReset={() => { setD(base); setMsg(''); }} msg={msg}
        warn={[...Object.entries(chk.errors).map(([k, v]) => `${k}：${v}`), ...(n ? chk.warnings : [])]} />
    </section>
  );
}

function SelectionEditor({ s, free, ctx }: { s: CleanRow; free: Fields | undefined; ctx: Ctx }) {
  const key = selectionKey(s);
  const base = useMemo(() => ({ ...pick(s, SEL_FIELDS), '次の一手': free?.['次の一手'] ?? '' }), [s, free]);
  const [d, setD] = useDraft(base);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState(!['入社', '辞退', '不採用'].includes(s['ステージ']));
  const chk = checkFields('selection', d);
  const n = changedColumns(base, d).length;
  const set = (k: string) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });
  const setStage = (v: string) => {
    const nd: Fields = { ...d, 'ステージ': v };
    const dk = DATE_OF_STAGE[v];
    if (dk && !nd[dk]) nd[dk] = ctx.today;
    setD(nd);
  };
  const save = async () => {
    setBusy(true); setMsg('');
    try { const r = await applyEdit(ctx.reader, ctx.writer!, ctx.src, { kind: 'selection', key }, base, d); setMsg(`保存しました（${r.written.join('・')}）`); await ctx.refresh(); }
    catch (e) { setMsg(errMsg(e)); } finally { setBusy(false); }
  };
  const closed = ['辞退', '不採用'].includes(d['ステージ']);
  return (
    <section className="ed sel">
      <button className="selhead" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>{s['企業名'] || '（企業名なし）'}{s['求人名'] ? `：${s['求人名']}` : ''}</span>
        <Tag level={closed ? '' : d['ステージ'] === '入社' ? 'ok' : 'wn'}>{s['ステージ'] || 'ステージ未設定'}</Tag>
        {s['次の一手の期限'] && <span className="mut sm">期限 {s['次の一手の期限']}</span>}
      </button>
      {open && (
        <>
          <div className="grid">
            <Field label="ステージ"><select value={d['ステージ']} onChange={e => setStage(e.target.value)}><option value="">（空）</option>{STAGES.map(x => <option key={x}>{x}</option>)}</select></Field>
            {(closed || d['辞退・不採用の理由']) && (
              <Field label="辞退・不採用の理由"><select value={d['辞退・不採用の理由']} onChange={set('辞退・不採用の理由')}><option value="">（空）</option>{REASONS.map(x => <option key={x}>{x}</option>)}</select></Field>
            )}
            <Field label="次の一手の期限"><input type="date" value={d['次の一手の期限']} onChange={set('次の一手の期限')} /></Field>
            <Field label="次の一手（自由記入）" wide><textarea rows={2} value={d['次の一手']} onChange={set('次の一手')} /></Field>
            {SEL_DATE_FIELDS.map(k => <Field key={k} label={k}><input type="date" value={d[k]} onChange={set(k)} /></Field>)}
            <Field label="面接回数"><input type="text" inputMode="numeric" value={d['面接回数']} onChange={set('面接回数')} aria-invalid={!!chk.errors['面接回数']} /></Field>
            <Field label="提示年収（万円）"><input type="text" inputMode="decimal" value={d['提示年収(万円)']} onChange={set('提示年収(万円)')} aria-invalid={!!chk.errors['提示年収(万円)']} /></Field>
            <Field label="手数料率（空欄は標準）"><input type="text" value={d['手数料率(空欄は標準)']} placeholder="35%" onChange={set('手数料率(空欄は標準)')} aria-invalid={!!chk.errors['手数料率(空欄は標準)']} /></Field>
          </div>
          <SaveBar n={n} busy={busy} ro={!ctx.writer || Object.keys(chk.errors).length > 0} onSave={() => void save()} onReset={() => { setD(base); setMsg(''); }} msg={msg}
            warn={[...Object.entries(chk.errors).map(([k, v]) => `${k}：${v}`), ...(n ? chk.warnings : [])]} />
        </>
      )}
    </section>
  );
}

function NewSelection({ id, ctx }: { id: string; ctx: Ctx }) {
  const empty = { '企業名': '', '求人名': '', 'ステージ': '提案', '提案日': ctx.today };
  const [f, setF] = useState(empty);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  if (!open) return <button className="btn g add" disabled={!ctx.writer} onClick={() => setOpen(true)}>＋ 選考を追加</button>;
  const save = async () => {
    setBusy(true); setMsg('');
    try { await addSelection(ctx.reader, ctx.writer!, ctx.src, id, f); setF(empty); setOpen(false); await ctx.refresh(); }
    catch (e) { setMsg(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <section className="ed sel">
      <h4>選考を追加</h4>
      <div className="grid">
        <Field label="企業名"><input value={f['企業名']} onChange={e => setF({ ...f, '企業名': e.target.value })} /></Field>
        <Field label="求人名"><input value={f['求人名']} onChange={e => setF({ ...f, '求人名': e.target.value })} /></Field>
        <Field label="ステージ"><select value={f['ステージ']} onChange={e => setF({ ...f, 'ステージ': e.target.value })}>{STAGES.slice(0, 3).map(x => <option key={x}>{x}</option>)}</select></Field>
        <Field label="提案日"><input type="date" value={f['提案日']} onChange={e => setF({ ...f, '提案日': e.target.value })} /></Field>
      </div>
      <div className="savebar">
        <button className="btn" disabled={busy || !f['企業名'].trim()} onClick={() => void save()}>{busy ? '書き込み中…' : 'シートに追加'}</button>
        <button className="btn g" disabled={busy} onClick={() => { setOpen(false); setMsg(''); }}>やめる</button>
        {msg && <span className="er">{msg}</span>}
      </div>
    </section>
  );
}

function NewCandidate({ ctx, onAdded }: { ctx: Ctx; onAdded: (id: string) => void }) {
  const empty = { '氏名': '', '流入元': '', '初回面談日': ctx.today, '活動状況': '活動中', '次回接点日': '' };
  const [f, setF] = useState(empty);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [same, setSame] = useState<string[]>([]);
  if (!open) return <button className="btn" disabled={!ctx.writer} onClick={() => setOpen(true)}>＋ 候補者を追加</button>;
  const chk = checkFields('candidate', f);
  const set = (k: keyof typeof empty) => (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setSame([]); };
  const save = async (sameNameOk = false) => {
    setBusy(true); setMsg('');
    try {
      const r = await addCandidate(ctx.reader, ctx.writer!, ctx.src, f, { sameNameOk });
      if (r.sameName) { setSame(r.sameName); return; }
      setF(empty); setSame([]); setOpen(false);
      await ctx.refresh();
      onAdded(r.id);
    } catch (e) { setMsg(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <section className="ed newcand">
      <h4>候補者を追加（{ctx.src.ca}さんのシート）</h4>
      <div className="grid">
        <Field label="氏名"><input value={f['氏名']} onChange={set('氏名')} autoComplete="off" aria-invalid={!!chk.errors['氏名'] && f['氏名'] !== ''} /></Field>
        <Field label="流入元"><select value={f['流入元']} onChange={set('流入元')}><option value="">（選ぶ）</option>{CHANNELS.map(x => <option key={x}>{x}</option>)}</select></Field>
        <Field label="初回面談日"><input type="date" value={f['初回面談日']} onChange={set('初回面談日')} /></Field>
        <Field label="活動状況"><select value={f['活動状況']} onChange={set('活動状況')}>{ACTIVITY.map(x => <option key={x}>{x}</option>)}</select></Field>
        <Field label="次回接点日"><input type="date" value={f['次回接点日']} onChange={set('次回接点日')} /></Field>
      </div>
      {same.length > 0 && <p className="note wn">同じ氏名の候補者がいます（候補者ID {same.join('・')}）。同じ人なら追加せずにそのカードを開いてください。</p>}
      {f['氏名'].trim() && chk.warnings.length > 0 && <p className="note wn">{chk.warnings.join('／')}</p>}
      <div className="savebar">
        {same.length > 0
          ? <button className="btn" disabled={busy} onClick={() => void save(true)}>別の人として追加</button>
          : <button className="btn" disabled={busy || !f['氏名'].trim() || Object.keys(chk.errors).length > 0} onClick={() => void save()}>{busy ? '書き込み中…' : 'シートに追加'}</button>}
        <button className="btn g" disabled={busy} onClick={() => { setOpen(false); setMsg(''); setSame([]); setF(empty); }}>やめる</button>
        {msg && <span className="er">{msg}</span>}
      </div>
      <p className="note">候補者IDは、シートに振ってある空きのIDを使います（なければ次の番号）。担当者は{ctx.src.ca}さんになります。</p>
    </section>
  );
}

function Card({ card, free, ctx, open, toggle }: { card: CrmCard; free: PrivateText | null; ctx: Ctx; open: boolean; toggle: () => void }) {
  const c = card.candidate;
  return (
    <article className={'crm-card' + (open ? ' open' : '')}>
      <button className="crm-head" onClick={toggle} aria-expanded={open}>
        <b>{card.id}</b>
        <b className="nm">{free?.cand.get(card.id)?.['氏名'] || ''}</b>
        <span>{card.channel}</span>
        {c['重点職種（確定）'] && <span className="mut">{c['重点職種（確定）']}</span>}
        <span className="sp" />
        {card.stage && <Tag level="wn">{card.stage}</Tag>}
        {c['活動状況'] && <Tag level={c['活動状況'] === '活動中' ? 'ok' : ''}>{c['活動状況']}</Tag>}
        <span className="mut sm">次回接点 {c['次回接点日'] || '未設定'}</span>
        <span className="mut sm">選考 {card.selections.length}件</span>
        {card.alerts.length > 0 && <Tag level="er">要対応 {card.alerts.length}</Tag>}
      </button>
      {open && (
        <div className="crm-body">
          {card.alerts.length > 0 && <ul className="alerts">{card.alerts.map((a, i) => <li key={i}>{a.kind}{a.date && `（${a.date}）`}</li>)}</ul>}
          <CandidateEditor card={card} free={free?.cand.get(card.id)} ctx={ctx} />
          <h4>選考（{card.selections.length}件）</h4>
          {card.selections.map(s => <SelectionEditor key={selectionKey(s)} s={s} free={free?.sel.get(selectionKey(s))} ctx={ctx} />)}
          <NewSelection id={card.id} ctx={ctx} />
        </div>
      )}
    </article>
  );
}

export default function CrmView({ snapshot, reader, writer, today, refresh }: {
  snapshot: Snapshot | null; reader: SheetReader | null | undefined; writer: SheetWriter | null; today: string; refresh: () => Promise<void>;
}) {
  const [ca, setCa] = useState(SOURCES[0].ca);
  const [tab, setTab] = useState<CrmTab>('要対応');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState('');
  const [free, setFree] = useState<PrivateText | null>(null);
  const [freeErr, setFreeErr] = useState('');
  const [rev, setRev] = useState(0);
  const src = SOURCES.find(s => s.ca === ca)!;

  // 自由記入はこの画面を開いたとき・CAを変えたとき・保存した後に読む（メモリだけ。保存しない）
  useEffect(() => {
    if (!reader) return;
    let live = true;
    setFree(null); setFreeErr('');
    readPrivate(reader, src).then(f => live && setFree(f)).catch(() => live && setFreeErr('自由記入の欄を読めませんでした（このファイルの閲覧権限を確認してください）'));
    return () => { live = false; };
  }, [reader, ca, rev]); // eslint-disable-line react-hooks/exhaustive-deps

  const cards = useMemo(() => (snapshot ? crmCards(snapshot, ca, today) : []), [snapshot, ca, today]);
  if (!snapshot || !reader) return <p className="note">人材紹介のデータがまだありません。「取り込み・同期」タブでCA別シートを読み込んでください（シートを読めるコネクタが必要です）。</p>;

  const ctx: Ctx = { src, reader, writer, today, refresh: async () => { await refresh(); setRev(r => r + 1); } };
  const qq = q.trim().normalize('NFKC').replace(/\s+/g, '');
  const shown = (qq ? cards : inTab(cards, tab)).filter(c => !qq || c.id.includes(qq) || (free?.cand.get(c.id)?.['氏名'] ?? '').normalize('NFKC').replace(/\s+/g, '').includes(qq));
  return (
    <>
      <div className="crm-top">
        <label className="mut">担当CA{' '}
          <select value={ca} onChange={e => { setCa(e.target.value); setOpenId(''); }}>{SOURCES.map(s => <option key={s.ca}>{s.ca}</option>)}</select>
        </label>
        <input type="search" placeholder="氏名・候補者IDで探す" value={q} onChange={e => setQ(e.target.value)} />
        <span className="sp" />
        <NewCandidate key={ca} ctx={ctx} onAdded={id => { setTab('面談前後'); setQ(''); setOpenId(id); }} />
      </div>
      {!writer && <div className="banner">このページではシートに書き込めません（Google Sheets コネクタの書き込みが許可されていません）。表示だけできます。</div>}
      {freeErr && <div className="banner er">{freeErr}</div>}
      <nav className="subtabs" role="tablist">
        {CRM_TABS.map(t => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}<span className="cnt">{inTab(cards, t).length}</span></button>
        ))}
      </nav>
      {qq && <p className="note">すべてのタブから「{q.trim()}」を探しています（{shown.length}人）。</p>}
      {shown.length === 0 ? <p className="note">{qq ? '見つかりません。' : 'このタブの候補者はいません。'}</p> : shown.map(card => (
        <Card key={card.id} card={card} free={free} ctx={ctx} open={openId === card.id} toggle={() => setOpenId(openId === card.id ? '' : card.id)} />
      ))}
      <p className="note">
        保存すると {ca} さんの「転職者管理シート_{ca}」の該当セルだけを書き換え、すぐに読み込み直します。書き込みはあなたの Google アカウントの権限で行うため、自分のファイル以外には書けません。
        書く直前にシートを読み直し、他の場所で同じ欄が変わっていたら書きません。流入元の5択：{CHANNELS.join('・')}。
      </p>
    </>
  );
}
