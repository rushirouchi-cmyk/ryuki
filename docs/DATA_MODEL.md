# データベース構造（採用KPI管理システム）

正本は Postgres（Supabase）。M0 で作る。**今はDBがなく、同じ形のデータをブラウザのメモリに持っている**（3章）。テーブルを足す・変えるときはこのファイルを直す。DESIGN.md 5章はこのファイルの要約。

## 1. 方針
- 候補者のメモ・連絡先・現職会社名・自由記入（次回アクション・次の一手）は持たない。氏名も分析用には持たない（D-07）。氏名は顧客管理画面だけが扱う（D-38）。
- 権限は行レベルセキュリティ（RLS）で守る。ca ロールは `ca_id = 自分` の行だけ、ads ロールは広告の集計テーブルだけ、admin は全部。
- 取り込みは冪等。生ファイルは Storage に保存し、`ingest_files.hash` で重複を防ぐ。
- 出来事（stage_events）・設定の変更履歴・操作履歴は追記専用（UPDATE/DELETE しない）。
- 外部提出の数字は `report_snapshots` に固定保存し、定義を直しても過去の提出値は動かさない。

## 2. テーブル（予定）

### 人材紹介
| テーブル | 主な列 | 備考 |
| --- | --- | --- |
| `cas` | id, name, email, sheet_id, id_from | CA。同期元のシートとIDの範囲（今は `src/sync/sources.ts`） |
| `candidates` | id（候補者ID）, ca_id, first_touch_channel, converting_channel, source_application_id, first_meeting_date, activity_status, next_contact_date, meeting_scheduled_date, meeting_planned_date, meeting_result, current_salary_text, desired_salary_text, replied_client, replied_job, applied_job_code, synced_at | シートの候補者タブの許可リスト列。first_touch_channel は5択か NULL（未設定）。converting_channel・source_application_id は未実装（論点1） |
| `selections` | id, candidate_id, client_name, job_title, stage, proposed_date, recommended_date, first_interview_date, interview_count, next_interview_date, offer_date, accepted_date, planned_join_date, join_date, offer_salary（万円）, fee_rate, reason, next_action_due, synced_at | 今の鍵は (candidate_id, client_name, job_title)。シートに選考IDがないため（STATUS.md 課題4） |
| `stage_events` | key（一意）, candidate_id, selection_key, type, value, previous, occurred_at, entered_by, observed_at | 追記専用。type は first_meeting / meeting_scheduled / meeting_planned / meeting_result / proposed / recommended / first_interview / offer / accepted / joined / stage |
| `sync_runs` | id, at, ca_id, ok, candidates, selections, error | 同期の記録 |
| `sync_issues` | sync_run_id, ca_id, sheet, row, candidate_id, column, message, level | 取り込まなかった行・直してほしい入力。氏名は入れない |
| `clients` | id, name, fee_rate, refund_rule | 契約手数料率・返戻金（未決事項3） |

### 職種コード（M7）
| テーブル | 主な列 |
| --- | --- |
| `job_codes` | code, major, minor, focus_job, note, version |
| `job_code_assignments` | candidate_id, kind（provisional / ai / confirmed）, rank（主・副1・副2）, code, confidence, assigned_by, assigned_at |
| `focus_job_map` | code, focus_job（施工管理、生産技術、設備保全、プラントエンジニア、サービスエンジニア、営業、不動産、専門（重点外）、その他） |

今（M0前）：コード表は同期のたびに CA別ファイルの職種コードタブから読み、`CodeTable`（version, entries[code, major, minor, focus, note]）としてメモリに置く。版の履歴（`CodeTableVersion`＝CodeTable＋seenAt）はこのブラウザの localStorage（`saiyo-kpi-codetable-log-v1`）に追記する。仮コード・確定コードは候補者の行の列（仮コード（主）、確定コード（主）・（副1）・（副2））のまま。AI推定の結果（`AiRun`＝at, codeTableVersion, sent, estimates[id, code, confidence], invalid, blank, failedBatches）はこのブラウザの localStorage（`saiyo-kpi-ai-runs-v1`、直近20回）に追記する。M0 で `job_code_assignments`（kind=ai）に移す。外部提出のスナップショットに `codeTableVersion` を持つ。

### 求人広告
| テーブル | 主な列 | 備考 |
| --- | --- | --- |
| `ad_daily` | media, date, imp, clk, st（応募開始）, app, cost | Indeed日次。主キー (media, date) |
| `ad_jobs` | id, media, period_from, period_to, client, title, tkey, imp, clk, st, app, cost, locs, prefs(jsonb) | id＝媒体-期間-ハッシュ(企業名｜タイトル) |
| `ad_air_ads` | id, period_from, period_to, ad_no, campaign, dist, imp, clk, st, app, cost, jobs | Airワーク広告。dist＝organic / sponsor / all |
| `ad_applicants` | id, media, key_hash, name（Indeedのみ）, applied_at, status, title, tkey, place, pref, route, job_id, via | Airワークは氏名なし |
| `ingest_files` | hash（一意）, name, kind, period_from, period_to, row_count, status, storage_path, uploaded_by, uploaded_at | |

### 粗利・設定
| テーブル | 主な列 | 備考 |
| --- | --- | --- |
| `settings` | key, value_before, value_after, changed_by, changed_at | 標準手数料率、内定率の分母など。追記専用。最新の行が有効 |
| `margin_rates` | channel, month（NULL＝標準）, rate（NULL可）, rate_before, changed_by, changed_at | 追記専用。同じ channel・month は最新の行が有効。rate=NULL は、月の行なら「上書きを外す」、標準の行なら「率を使わない（実費方式）」。標準の行がない流入元は既定値。対象はビズリーチ・オープンワーク・リファラル |
| `cost_inputs` | month, channel, amount（NULL＝取り消し）, amount_before, changed_by, changed_at | 実費方式の入力（円）。追記専用。率がない月だけ使う |

### 提出・監査
| テーブル | 主な列 |
| --- | --- |
| `report_snapshots` | id, period, dimension, definition_version, payload(jsonb：列・伏せた後の表・定義・設定), supersedes, created_by, created_at（追記専用） |
| `export_log` | at, user, snapshot_id, format（xlsx / pdf）, filename, result（追記専用。audit_log の export に入れてもよい） |
| `audit_log` | at, user, action（view / edit / export / sync）, target, detail |

## 3. 今のメモリ上の型との対応
| 予定のテーブル | 今の型・場所 |
| --- | --- |
| ad_daily | `AdDaily`（`src/ingest/parsers.ts`）、`IngestStore.indeedDaily` |
| ad_jobs | `AdJob`、`IngestStore.jobs` |
| ad_air_ads | `AirAd`、`IngestStore.airAds` |
| ad_applicants | `IndeedApplicant` / `AirApplicant`、`IngestStore.indeedApplicants` / `airApplicants` |
| ingest_files | `IngestFile`、`IngestStore.files`（キーは SHA-256） |
| candidates / selections | `CleanRow`（`src/sync/validate.ts`）。列名はシートの見出し（日本語）のまま、`_ca` に担当CA |
| stage_events | `StageEvent`、`EventLog`（`src/sync/events.ts`） |
| sync_issues | `Issue`（`src/sync/validate.ts`） |
| settings / margin_rates / cost_inputs | 3つをまとめた変更履歴 `ChangeEntry[]`（`src/ui/settings.ts`。item＝stdRate / offerDenom / marginRate / costInput、before・after）。localStorage のキー `saiyo-kpi-settings-log-v2`。今の値は `fromLog()` で組み立てる（`Settings`、率は `MarginRateEntry[]`、実費は `CostInputEntry[]`：`src/metrics/margin.ts`）。保存先は `SettingsStore` で差し替え式 |
| report_snapshots / export_log | `ReportSnapshot` / `ExportRecord`（`src/report/snapshot.ts`、localStorage。保存先は `ReportStore` で差し替え式） |
| （氏名・自由記入） | 持たない。顧客管理画面だけが `readPrivate`（`src/sync/write.ts`）でシートから読み、メモリに置く。M0 でDBに入れるなら分析用テーブルとは別のテーブル（例 `candidate_private`：candidate_id, name, next_action, memo）にし、閲覧権限を担当CAと管理者に限る（行レベルセキュリティ） |
