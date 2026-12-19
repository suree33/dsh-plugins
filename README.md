# @suree33/dsh-plugins

DeepSeek Harness（DSH）向けのプラグインを1つのリポジトリで管理するモノレポです。プラグインごとに独立したnpmパッケージとして公開し、このリポジトリはそれらのソースコードと開発ツールをまとめます。

## プラグイン

| npmパッケージ | 内容 | ドキュメント |
|---|---|---|
| [`dsh-auto-achive`](packages/dsh-auto-achive/README.md) | 一定期間活動がない通常セッションを自動でアーカイブする | [README](packages/dsh-auto-achive/README.md) |

## リポジトリ構成

```text
.
├── package.json                  # @suree33/dsh-plugins（private、公開しない）
├── pnpm-workspace.yaml           # packages/* をワークスペースとして扱う
├── packages/
│   └── dsh-auto-achive/          # プラグインごとの独立したnpmパッケージ
│       ├── package.json
│       ├── cordis.patch.yml
│       ├── index.js
│       ├── client.js
│       ├── lib/
│       ├── locale/
│       ├── icon.svg
│       ├── README.md
│       ├── LICENSE
│       └── test/
└── test/
    └── workspace.test.js         # モノレポ構成の検証
```

リポジトリのルートはワークスペース用のprivateパッケージであり、DSHのバンドルではありません。DSHへインストールするときは、公開したnpmパッケージ名か `packages/<パッケージ名>` の絶対パスを指定します。

## 開発

Node.js 20以上と pnpm（12.9.0で確認）を使います。

```sh
pnpm install
pnpm check
```

- `pnpm check`: 各プラグインの構文チェックとテスト、およびモノレポ構成のテストを実行する。
- `pnpm test`: 各プラグインのテストとモノレポ構成のテストを実行する。
- `pnpm pack:check`: 各プラグインの `npm pack --dry-run` を実行し、公開ファイルを確認する。
- `pnpm --filter dsh-auto-achive check`: 特定のプラグインパッケージだけをチェックする。

ビルドは不要です。DSHが実行時に提供するパッケージは、各プラグインの `peerDependencies` にだけ宣言し、ワークスペースにはインストールしません（`pnpm-workspace.yaml` の `autoInstallPeers: false`）。

## プラグインの追加

1. `packages/<npmパッケージ名>/` に新しいディレクトリを作る。
2. そのディレクトリに独立した `package.json` を作り、一意な `name`、`version`、`dsh.bundle.patch`、`exports`、`files`、`peerDependencies`、`repository.directory` を設定する。DSHバンドルとして必要な `cordis.patch.yml`、`index.js`、`client.js`、`locale/*.json`、`icon.svg`、`README.md`、`LICENSE` もそのディレクトリに置く。
3. ルートの `README.md` のプラグインテーブルに追加する。
4. `pnpm check` と `pnpm pack:check` を実行する。

ルートの `package.json` にプラグインの実装や `dsh.bundle` を追加しないでください。`packages/` 配下の各ディレクトリが、それぞれ別のnpmパッケージとして公開・インストールされます。npmパッケージの `files` はパッケージディレクトリより上を参照できないため、`README.md` と `LICENSE` は各パッケージにも置きます。

## 公開

プラグインは個別にタグ付け・公開します。公開前に `pnpm check` と `pnpm --filter <パッケージ名> pack:check` で内容を確認し、対象パッケージだけを公開します。

```sh
pnpm --filter dsh-auto-achive publish
```

## ライセンス

MIT

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
