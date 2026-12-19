# @suree33/dsh-plugins

DeepSeek Harness（DSH）向けプラグインのモノレポ。

## プラグイン

- [`dsh-auto-achive`](packages/dsh-auto-achive/README.md) — 一定期間活動がない通常セッションを自動でアーカイブする
- [`dsh-model-provider`](packages/dsh-model-provider/README.md) — コンポーザーのモデルメニューに現在のプロバイダーを表示する
- [`dsh-project-branch`](packages/dsh-project-branch/README.md) — セッションの入力欄の下にプロジェクト名とGitブランチ名を表示する

## 開発

```sh
pnpm install
pnpm lint       # lint
pnpm fmt:check  # フォーマット検査
pnpm test       # テスト
pnpm fmt        # フォーマットを適用
```

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
