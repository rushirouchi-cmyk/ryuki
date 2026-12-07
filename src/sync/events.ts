/**
 * 列の値の変化を出来事（stage_events）に変換する（docs/DESIGN.md 論点6）。
 * 前回の同期で見た値と今回の値を比べ、変わった列ごとに1件のイベントを作る。追記専用。
 * 同じデータで何度同期してもイベントは増えない（鍵が同じになる）。
 */
import { hash } from '../ingest/util';
import { selectionKey, type CleanRow } from './validate';

export type EventType =
  | 'first_meeting' | 'meeting_scheduled' | 'meeting_planned' | 'meeting_result'
  | 'proposed' | 'recommended' | 'first_interview' | 'offer' | 'accepted' | 'joined' | 'stage';

const CAND_FIELDS: Record<string, EventType> = {
  '初回面談日': 'first_meeting', '面談日程確定日': 'meeting_scheduled', '面談予定日': 'meeting_planned', '面談結果': 'meeting_result',
};
const SEL_FIELDS: Record<string, EventType> = {
  '提案日': 'proposed', '推薦日': 'recommended', '初回面接日': 'first_interview',
  '内定日': 'offer', '承諾日': 'accepted', '入社日': 'joined', 'ステージ': 'stage',
};
/** 日付ではなく値そのものが出来事の列。発生日時は「入力を見つけた時刻」（面談結果は入力した時点のイベント） */
const VALUE_FIELDS = new Set(['面談結果', 'ステージ']);

export interface StageEvent {
  key: string;
  candidateId: string;
  /** 選考のイベントだけ。候補者ID|企業名|求人名 */
  selectionKey: string | null;
  type: EventType;
  /** 新しい値（日付は YYYY-MM-DD、空になった場合は ''） */
  value: string;
  previous: string;
  /** 発生日：日付の列はその日付、値の列は observedAt の日付 */
  occurredAt: string;
  enteredBy: string;
  observedAt: string;
}

export interface Snapshot { candidates: CleanRow[]; selections: CleanRow[] }

function diffRows(prev: CleanRow[], cur: CleanRow[], keyOf: (r: CleanRow) => string, fields: Record<string, EventType>,
  isSel: boolean, observedAt: string): StageEvent[] {
  const before = new Map(prev.map(r => [keyOf(r), r]));
  const out: StageEvent[] = [];
  for (const r of cur) {
    const k = keyOf(r);
    const p = before.get(k);
    for (const [col, type] of Object.entries(fields)) {
      const v = (r[col] ?? '').trim();
      const pv = (p?.[col] ?? '').trim();
      if (v === pv) continue;
      const candidateId = r['候補者ID'];
      const sk = isSel ? k : null;
      out.push({
        key: hash(`${candidateId}|${sk ?? ''}|${type}|${v}|${pv}`),
        candidateId, selectionKey: sk, type, value: v, previous: pv,
        occurredAt: VALUE_FIELDS.has(col) || !v ? observedAt.slice(0, 10) : v,
        enteredBy: r._ca, observedAt,
      });
    }
  }
  return out;
}

/** 前回と今回のスナップショットからイベントを作る */
export function toEvents(prev: Snapshot, cur: Snapshot, observedAt: string): StageEvent[] {
  return [
    ...diffRows(prev.candidates, cur.candidates, r => r['候補者ID'], CAND_FIELDS, false, observedAt),
    ...diffRows(prev.selections, cur.selections, selectionKey, SEL_FIELDS, true, observedAt),
  ];
}

/** 追記専用のイベントログ。同じ鍵は足さない */
export class EventLog {
  readonly events: StageEvent[] = [];
  private keys = new Set<string>();
  append(evs: StageEvent[]): StageEvent[] {
    const added = evs.filter(e => !this.keys.has(e.key));
    for (const e of added) { this.keys.add(e.key); this.events.push(e); }
    return added;
  }
}
