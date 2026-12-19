# dsh-auto-achive

DeepSeek Harness（DSH）の `web` プロファイル向けプラグイン。一定期間活動がない通常セッションを自動でアーカイブする（既定3日、紐づくChange requestsがすべてマージ済みなら1日）。

DSHの **プラグイン** ページから `packages/dsh-auto-achive` の絶対パスを追加して有効にする（npmに公開されている場合は `dsh-auto-achive`）。リポジトリ直下やGitHubリポジトリのURLは指定できない。

## 設定

設定ページで変更できる。

| 設定                   | 既定値 |            範囲 |
| ---------------------- | -----: | --------------: |
| `inactivityDays`       |    3日 |  1〜365日の整数 |
| `mergedInactivityDays` |    1日 |  1〜365日の整数 |
| `scanIntervalMinutes`  |   60分 | 5〜1440分の整数 |
