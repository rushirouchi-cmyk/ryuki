# 運用手順（採用KPI管理システム・定期処理）

仕様は docs/SPEC.md 10章。ここには動かし方と困ったときの見方だけを書く。

## 1. 毎日の流れ
1. 広告担当：Indeed・Airワークから落とした CSV（ZIPのままでも可）を Google Drive の「採用KPI_CSV取り込み」フォルダ（https://drive.google.com/drive/folders/1NuFNltDwZVbfPMA6ZRlXMkRoyfbwyx4b ）に置く。ファイルは消さなくてよい（同じ中身は二重に数えない）。
2. 平日 7:49（日本時間）：Claude の定期タスク「採用KPI 朝の通知」が、開発に使っている Claude Code の会話（コネクタがつながっている会話）を起こして動き、Gmail に下書きを作る。この会話を閉じる・アーカイブすると止まる。
   - 毎平日：各CA宛て（入力漏れ・期限切れがある人だけ）と管理者宛て（全員分）
   - 月曜：管理者宛ての週次サマリー
3. 後内さん：Gmail の下書きを確認して送る（宛先・本文を直してよい）。
4. ページを開くと、シートと Drive フォルダを自動で読む。

## 2. 定期タスクがすること
1. ブランチ `claude/funny-shannon-9feesp` を取り出し（未コミットの変更があればそのまま）`npm install`
2. `npm run job -- plan <作業フォルダ>` → plan.json
3. plan.json の各行について、Google Sheets の get_values をその範囲だけで呼び、結果をそのまま `sheets/NN.json` に保存（ほかの範囲は読まない）
4. Drive のフォルダを search_files（`parentId = '<フォルダID>' and trashed = false`）で一覧し、CSV・ZIP を download_file_content で落として `csv/<ファイル名>` に保存
5. `npm run job -- run <作業フォルダ>` → drafts.json と件数だけの結果
6. drafts.json の各通を Gmail の create_draft で下書きにする（送らない）
7. コミット・プッシュ・シートの変更はしない。候補者の情報は出力しない

手元で試す：架空のデータを `sheets/`・`csv/` に置いて `npm run job -- run <フォルダ> --today 2026-12-07`。

## 3. 変えたいとき
| したいこと | 直す場所 |
| --- | --- |
| 宛先・CAを足す | `src/jobs/config.ts`（`CA_EMAIL`・`ADMIN_EMAIL`）と `src/sync/sources.ts`（`SOURCES`） |
| フォルダを変える | `src/jobs/config.ts` の `DRIVE_FOLDER` |
| 時刻・曜日を変える | 定期タスクの設定（claude.ai のスケジュール） |
| 文面を変える | `src/jobs/mail.ts` |

## 4. 困ったとき
- 下書きが来ない：claude.ai の定期タスクの実行履歴と、起こされる会話が残っているか（アーカイブされていないか）を見る。新しい会話を毎回作る形にはしない（この組織では定期タスクにコネクタを付けられず、手順3で止まる。D-52）。
- 「○○さんのシートを読めませんでした」：そのCAのファイルを後内さんのアカウントで開けるか（共有・削除）を確認。
- 「取り込めなかったCSV」：列名で種類を判定できないファイル。Indeed・Airワークの出力をそのまま置く。
- 週次サマリーの Indeed が「データなし」：先週分の日次CSVがフォルダにない。
