# AGENTS.md

MIGIUDE のクライアントへ社長の空き日（◯/△/×）を共有し、希望日を受け付ける Google Apps Script（GAS）Webアプリ。

## 置き場

- 場所：`01_MIGIUDE/migiude-schedule/`（`../.company/placement.md` に沿った事業用の自社道具。親 Git からは除外）
- 鍵・個人情報・本物の顧客データはリポジトリに入れない。

## 構成

- `Code.gs`：GAS サーバー側（Google カレンダーの予定読み取り・空き日判定・仮登録・メール通知）
- `Index.html`：クライアント向け画面（空き日カレンダー＆希望日フォーム。ローカルで開くとモックデータでプレビュー可能）
- `appsscript.json`：GAS マニフェスト（`Asia/Tokyo`・Webアプリ公開設定）
- `tests/availability.test.mjs`：空き判定ロジックの単体テスト（`node --test`）

## 守ること

- クライアント画面に Google カレンダーの予定タイトル・詳細は絶対に返さない（返すのは日付と `full` / `morning` / `afternoon` / `busy` / `closed` / `past` の状態のみ）。
- 設定値（営業時間・バッファ・通知先など）は `Code.gs` 先頭の `CONFIG` に集約する。
