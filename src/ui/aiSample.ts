/**
 * プレビュー（Claudeのアーティファクト）用：閲覧者の Claude で職種コードのAI推定を行う（sample 機能）。
 * 呼ぶたびに閲覧者の Claude の利用枠を使う。最初の呼び出しで許可を求められる。
 */
export type AskJson = (prompt: string) => Promise<unknown>;
interface SampleFn { json(input: string, opts?: { modelTier?: string; cache?: boolean }): Promise<unknown> }

/** 使えないときは null */
export async function claudeAskJson(): Promise<AskJson | null> {
  if (typeof window === 'undefined' || !window.claude?.use) return null;
  const s = (await window.claude.use('sample')) as SampleFn | null;
  if (!s) return null;
  return prompt => s.json(prompt, { modelTier: 'default', cache: false });
}

/** 失敗の理由（画面に出す文）。入力値は入れない */
export function askErrorText(e: unknown): string {
  const code = (e as { code?: string } | null)?.code ?? '';
  if (code === 'not_granted' || code === 'sampling_disabled' || code === 'not_declared' || code === 'capability_disabled') return 'このページから Claude を使う許可がありません。';
  if (code === 'rate_limited') return 'Claude の利用が混み合っているか、利用枠の上限です。時間をおいてもう一度押してください。';
  if (code === 'invalid_json') return 'Claude の返答を読み取れませんでした。もう一度押してください。';
  if (code === 'cancelled') return '止めました。';
  return 'Claude への問い合わせに失敗しました。時間をおいてもう一度押してください。';
}
