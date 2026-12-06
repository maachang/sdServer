# sdServer プロジェクト固有の情報

このファイルは Claude Code や agy (Google Antigravity) がセッション開始時に自動的に読み込みます。ここにはプロジェクト固有の事実および maachang フレームワークの利用ルールを記載します。

# プロジェクト概要

このプロジェクトは [maachang](https://github.com/maachang/maachang)（オンプレミス向けの Bun.serve 実行による超最小・高速 Web アプリケーションフレームワーク）を使って構築された Stable Diffusion 画像生成・履歴管理・AIプロンプト最適化・複数サーバー連携 Web アプリケーション / API です。

ローカルやリモートの Stable Diffusion サーバー（`stable-diffusion.cpp` 等）と連携し、Web ブラウザからプロンプト入力、モデル系統別 AI プロンプト最適化、非同期生成ポーリング、画像永続保存、生成履歴管理、複数 SD サーバーの動的切り替えを行います。

# 設計思想: 「ファイル配置 ＝ URL」の直感的な PHP 的アプローチ

- **認知負荷ゼロ**: `public/` 配下のファイル構造がそのまま URL パスに対応するクラシカルな SSR / API 構造。SPA や複雑なルーティング設定、巨大な npm 依存による複雑さを排除しています。
- **AI Native**: 1〜2 ファイルでバックエンド処理と画面描画が完結するため、AI エージェントが迷わず、コンテキストを浪費せずに迅速な機能開発が可能です。
- **ゼロ外部依存 ＆ 爆速**: Bun 組み込み機能と SQLite3 (`bun:sqlite`) のみで動作し、ミリ秒起動と単一ファイル運用を実現しています。

# インフラ・HTTPS 運用仕様

- **Nginx リバースプロキシ構成**: オンプレミス本番環境では Nginx を前面に配置して運用します。
- **無料 SSL 証明書 (Let's Encrypt / Certbot)**:
  - HTTPS (443) 終端、および HTTP (80) での ACME チャレンジ (HTTP-01) はすべて Nginx 側で一元管理します。
  - 証明書自動更新時は `nginx -s reload` による無停止反映を行います。
  - maachang (Bun.serve) 側はローカルポート（HTTP: localhost:3010 が基本）でリクエストを受け付けます。
  - クライアント IP 等の取得は Nginx から渡される `X-Forwarded-For` / `X-Real-IP` を利用します。

# 作業領域（.claudeWork）

- プロジェクト直下の `.claudeWork/` は AI 専用の作業領域（Git には一切コミットしない、`.gitignore` 済み）。
- セッション再起動時の引き継ぎ用メモや、調査結果・設計方針のドラフト置き場として利用する。
- プロジェクト固有の永続的な仕様は本ファイル（`CLAUDE.md`）に記載する。

# コーディング規約 & AI 開発ルール

- **独断での仕様決定禁止**: 実装を任された際、詳細仕様（データフィルタリング手法、抽出ロジック、制限値、除外基準など）を独断で決定・補完することは禁止。必ずユーザーの承認を得ること。
- **車輪の再発明の禁止**: maachang が標準提供しているモジュール（`session.js`, `logger.js`, `validate.js` 等）や組み込みヘルパー（`$request`, `$response`, `$db` 等）を優先活用し、独自ライブラリを安易に自作しない。
- **テーブルスキーマ定義の出力・管理**: データベース（SQLite3 等）のテーブルを作成・変更した場合は、テーブルスキーマ定義（DDL、SQL、テーブル定義書等）を必ず `schema/` ディレクトリ配下に出力・更新して管理すること。実装やクエリ作成時には `schema/` 内の定義を参照すること。
- **バリデーション定義の出力・管理**: フォーム入力や API リクエストの検証スキーマは、必ず `validates/` ディレクトリ配下にモジュールとして定義・出力すること（例: `validates/image.js`）。ページや API 実装時はこれを `$loadLib` で読み込み、`validate.js` を用いて検証を行うこと。
- **既存コメントの維持**: 処理内容が変わって意味が通じなくなる場合を除き、既存コメントを削除しない。
- **言語ルール**: コメントおよびユーザーへの返答・要約・説明文は常に**日本語**で記述する。
- **バグ修正フロー**: バグやエラーの原因調査を依頼された場合、即座に修正せず、まず原因と修正方針を報告して承認を得てから修正に着手する。
- **実装状況と設計案の峻別**: 「現状のコードで既に実装されていること」と「改修すれば実現可能な設計上のアイデア」を絶対に混同して回答しない。未実装の機能をあたかも利用可能であるかのように説明してはならない。
- **エラー発生時の責任転嫁・安易な回答の禁止**: 動作不良やエラーが発生した際、コードの実態（未実装・考慮漏れ）を確認せずに安易に「〇〇をコピーしてください」「〇〇を再設定してください」などユーザー側の運用に責任を押し付ける回答をしない。まずフレームワークやサーバーコード側の実装状態を正確に検証し、何が足りていないのか（コード改修が必要なのか、運用操作が必要なのか）を客観的・正確に説明すること。
- **フロントエンド DOM 操作 & 画面スクリプトにおける `jhtml.browser.js` の利用義務**:
  HTML 内で動的 DOM 操作、イベント登録、API 通信、フォーム入出力、要素表示制御、進捗監視（ポーリング等）を行うクライアントサイドスクリプトを作成・改修する際は、生の `document.getElementById` や生 `fetch`、インライン `onclick`、独自 `escapeHtml` などをベタ書きせず、必ず `<script src="/jhtml.browser.js"></script>` を読み込み、`jhtml.html`, `jhtml.$`, `jhtml.refs`, `jhtml.on`, `jhtml.api`, `jhtml.form`, `jhtml.show/hide`, `jhtml.poll` などの提供ユーティリティを利用すること。
- **リファクタリング・共通化・全対応における網羅性の徹底（中途半端な対応・モグラ叩きの禁止）**:
  「全体を統一」「他にはあるか」「全部対応して」等の指示を受けた際、指摘された特定箇所や特定ファイルのみを局所的に修正して完了とみなすことは厳禁。必ず以下のフローを遵守すること:
  1. **着手時の全体検索**: 作業前に必ずプロジェクト全体（`public/`, `lib/` 等）に対して `grep` 検索等を実施し、対象ファイル・行・件数を網羅的に洗い出し、リスト化してから作業に着手する。
  2. **完了前の残存ゼロ検証**: 修正完了後、必ず再度全体検索コマンド（`git grep` 等）を実行し、対象の古いパターンや未対応箇所がプロジェクト内に残っていない（残存件数0、または意図的な除外のみ）ことを機械的に確認・検証する。
  3. **網羅性の報告**: 報告時にはどのファイルを対象にし、残存確認を実施して全件対応が完了したことを明確に示すこと。
- **CommonJS 形式**: モジュールやスクリプトは CommonJS 形式（`require` / `module.exports`）で統一する。

# maachang フレームワーク原則 & アーキテクチャ

本プロジェクトは maachang 環境（`${MAACHANG_HOME}`）上で動作します。

- **`${MAACHANG_HOME}/src/index.js`**: Bun.serve によるサーバー起動エントリ。
- **`${MAACHANG_HOME}/src/router.js`**: ルーティング・静的配信・動的 JS/JHTML 実行・フィルター処理。
- **`${MAACHANG_HOME}/modules/`**: 共通モジュール群（`session.js`, `logger.js` 等）。
  - `$loadLib("モジュール名.js")` でフラットにロード可能。
  - プロジェクト側の `lib/` に同名ファイルがある場合はプロジェクト側が優先される。
- **`${MAACHANG_HOME}/bin/`**: maachang コマンド群（`initMaachang`, `mkmc`, `maachang`, `mcbuild`）。

---

# グローバルオブジェクト & 組み込みヘルパー

maachang の `*.mt.js` / `*.mt.html` (JHTML) / `filter.mt.js` 内では以下のヘルパーが事前定義なしで利用できます（関数呼び出し `$request()` / `$response()` とオブジェクトアクセス `$request` / `$response` の両対応）。

| ヘルパー | 説明 | 主なメソッド / プロパティ |
|---|---|---|
| `$request` / `$request()` | リクエスト情報の取得 | `.path`, `.method`, `.query`, `.body`, `.cookies`, `.ip`<br>`.getHeader(key)`, `.getQuery(key, def)`, `.getCookie(key, def)` |
| `$response` / `$response()` | レスポンスの生成・返却 | `.status(code)`, `.contentType(type, charset)`, `.header(key, val)`, `.setCookie(name, val, opt)`, `.deleteCookie(name)`<br>`.json(data, status)`, `.html(str, status)`, `.text(str, status)`, `.redirect(url, status)`, `.body(val)` |
| `$include(path, params)` | 別テンプレート/HTMLのインクルード | `${$include("./parts/header.mt.html", { title: "..." })}`<br>（`${$include(...)}` は自動で await 補完） |
| `$params` | インクルードパラメータの参照 | テンプレートやパーツ内で `${$params.title}` や `${$params.user}` としてアクセス |
| `$loadLib("name.js")` | モジュールのロード | `lib/` → `validates/` → `${MAACHANG_HOME}/modules/` の順で検索してロード |
| `$loadConf("conf名")` | 設定 JSON の取得 | `conf/{conf名}.local.json`（ローカル優先）→ `conf/{conf名}.json` を取得 |
| `$db` | SQLite3 データベース操作 | `bun:sqlite` ラッパー。<br>`$db.get(sql, params)`, `$db.all(sql, params)`, `$db.run(sql, params)`, `$db.exec(sql)`, `$db.transaction(fn)` |
| `$require(mod)` | 標準ライブラリ require | `crypto`, `path`, `fs` 等の安全な呼び出し |

---

# 環境変数 & 設定ファイル定義 (`conf/*.json`, `process.env`, `$loadConf`)

- **JS コメント (JSONC) 対応**: すべての `conf/*.json`（`env.json`, `server.json`, `session.json`, `log.json`, カスタム設定）で **JavaScript コメント（`//` 単一行、`/* ... */` 複数行）** および末尾カンマが自由に使用可能です。
- **環境変数の自動展開**: `conf/env.json` にキー・バリュー形式で定義した設定は、サーバー起動時およびリクエスト実行時に自動的に `process.env` に直接展開されます。
- **プログラム内からの参照**: スクリプト内（`.mt.js`, `.jhtml`, `lib/` 等）から `process.env.APP_NAME` や `process.env.API_KEY` のように標準の環境変数としてそのまま参照できます。
- **ローカル環境の上書き (`conf/env.local.json`, `conf/*.local.json`)**:
  - `conf/{name}.local.json` が存在する場合はローカル値が最優先で上書き適用されます（`.gitignore` 済みのため機密情報や開発用キーの保存に利用）。
  - 例 (`conf/env.json`):
    ```json
    // アプリケーション全体設定
    {
      "APP_ENV": "development", // 開発環境
      /* 外部連携APIエンドポイント */
      "API_BASE_URL": "https://api.example.com",
      "DEBUG_MODE": "true",
    }
    ```

---

# 主要モジュール クイックリファレンス (`$loadLib`)

### 1. `session.js`（SQLite3 セッション管理）
- **`sessionMod.createSession($response, initialData)`**: セッション新規作成 ＆ Cookie 自動発行。
- **`sessionMod.getSession($request)`**: セッションデータ取得（有効期限切れ時は自動削除＆`null` 返却）。
- **`sessionMod.setSession(sid, data)`**: セッションデータ更新。
- **`sessionMod.deleteSession($request, $response)`**: セッション削除 ＆ Cookie 破棄。
- **`sessionMod.cleanExpiredSessions()`**: 期限切れセッションの一括クリーンアップ。

### 2. `logger.js` / `localLog.js`（日別ローテーションロガー）
- **`logger.info(...)`, `logger.warn(...)`, `logger.error(...)`, `logger.debug(...)`, `logger.trace(...)`**:
  - `[YYYY-MM-DD HH:mm:ss.SSS] [LEVEL] メッセージ` 形式で標準出力および `./log/{file}.YYYY-MM-DD.log` へ出力。
- **`logger.setting({ dir, file, level, stdout })`**: ログ設定変更（`conf/log.json` による自動設定にも対応）。

### 3. `dateEx.js`（日付操作・フォーマット・期間判定ユーティリティ）
- **`DateEx.create(...)` または `DateEx(...)`**: 日付インスタンス生成（文字列、数値、Date、DateEx から生成可能）。
- **`d.change(mode, val)`**: 日時加減算（`year`, `month`, `week`, `date`, `hours`, `minutes`, `seconds`, `milliseconds`）。
- **`d.clear(mode)`**: 日時リセット（`date`, `hours` 等）。
- **`d.toString(mode, format)` / `d.toFormatString(pattern)`**: 日時フォーマット出力（`{yyyy}/{MM}/{dd}({dj}) {hh}:{mm}:{ss}` 等）。
- **`DateEx.between(date, mode).isBetween(target)`**: 月始・月末などの期間取得および範囲内外判定。

### 4. `password.js` / `jwt.js` / `csrf.js` / `rbac.js`（セキュリティ・認証）
- **`password.hash(pwd)` / `password.verify(pwd, hashed)`**: PBKDF2-HMAC-SHA256 による安全なパスワードハッシュ化・照合。
- **`jwt.sign(payload, secret, opt)` / `jwt.verify(token, secret)`**: HS256 による JWT トークン署名・検証。
- **`csrf.generateToken(sid?)` / `csrf.verify(sid?, token?)`**: セッション連携 CSRF トークン生成・検証。
- **`rbac.hasRole(role, target)` / `rbac.hasPermission(role, perm)`**: ロール・権限の検証およびルート保護。

### 5. `csvReader.js` / `csvWriter.js`（CSV 操作）
- **`csvWriter.writeCsv(headers, rows)`**: 配列/オブジェクトデータから CSV 文字列を生成。
- **`csvReader.readCsv(csvString)`**: CSV 文字列をパースして `{ headers, rows }` オブジェクト配列を取得。

### 6. `validate.js`（バリデーション & `validates/` 定義）
- **`validate.check(data, schema)`**: スキーマ定義に従って JS オブジェクトを検証（戻り値: `{ valid, errors: [{field, rule, message}], data }`）。
- **スキーマ定義の作成方法 (`validates/{name}.js`)**:
  ```javascript
  // validates/image.js
  module.exports = {
      prompt:       { type: 'string', required: true, minLen: 1, messages: { required: 'プロンプトは必須です' } },
      width:        { type: 'int', range: [64, 4096], default: 512 },
      height:       { type: 'int', range: [64, 4096], default: 512 },
      steps:        { type: 'int', range: [1, 150], default: 20 },
      cfg_scale:    { type: 'float', range: [1.0, 30.0], default: 7.0 },
      sampler_name: { type: 'string', default: 'euler_a' }
  };
  ```
- **サポート属性・ルール一覧**:
  - `type`: `'string'` / `'int'` / `'float'` / `'boolean'` / `'date'`
  - `required`: `true` / `false`（必須チェック）
  - `minLen` / `maxLen`: 文字列の最小・最大長
  - `min` / `max`: 数値・日付の最小・最大値
  - `range`: 範囲検証 (`[min, max]` または `{ min, max }`)
  - `mail`: メールアドレス形式チェック (`true`)
  - `url`: URL (`http`/`https`) 形式チェック (`true`)
  - `zip`: 郵便番号形式チェック (`true`)
  - `tel`: 電話番号形式チェック (`true`)
  - `date`: 日付形式チェック (`true`)
  - `time`: 時刻形式チェック (`true`)
  - `alphaNum`: 半角英数字チェック (`true`)
  - `pattern`: 任意正規表現 (`RegExp`)
  - `enum`: 許可値の配列 (`['euler_a', 'euler']` 等)
  - `custom`: カスタム検証関数 `(val, allData) => boolean | string`
  - `default`: 未指定時の補完値または生成関数
  - `messages`: ルール別カスタムエラーメッセージ

### 7. `sendSlack.js` / `multipart.js`（通信・ファイルアップロード）
- **`sendSlack.send(webhookUrl, message)`**: Slack Webhook への通知送信。
- **`multipart.parse(req)`**: `multipart/form-data` によるファイルアップロードの解析。

### 8. `format.js` / `encrypt.js` / `http.js`（整形・暗号化・HTTPクライアント）
- **`format.money(val)` / `format.parseMoney(str)` / `format.toHalfWidth(str)` / `format.bytes(n)` / `format.mask(str)` / `format.truncate(str, len)`**: 日本語業務画面向けフォーマット。
- **`encrypt.encrypt(plain, key)` / `encrypt.decrypt(cipher, key)`**: AES-256-GCM 可逆暗号化・復号。
- **`encrypt.randomToken(len)` / `encrypt.sha256(str)` / `encrypt.hmac(str, key)`**: ランダムトークン・ハッシュ生成。
- **`http.get(url, opt)` / `http.postJson(url, data, opt)` / `http.getJson(url, opt)`**: タイムアウト・リトライ付き HTTP クライアント。

### 9. `fileUtil.js` / `file.js`（ファイル・JSON入出力支援）
- **`fileUtil.readJson(path, def)` / `fileUtil.writeJson(path, data)`**: JSON の安全な読み書き。
- **`fileUtil.readText(path)` / `fileUtil.writeText(path, text)`**: テキストファイルの読み書き。
- **`fileUtil.list(dir, { ext, recursive })`**: 拡張子フィルタ・再帰探索付きファイル一覧。
- **`fileUtil.safeFileName(origName, allowedExts, prefix)`**: アップロードファイル名の安全な生成。

### 10. `jhtml.browser.js`（フロントエンド・ブラウザ用 JHTML ランタイム）
- **役割**: ブラウザ側（クライアントサイド）での動的 DOM 構築やテンプレートレンダリング。外部依存ゼロ（Pure JS）。
- **配置・読み込み方針**:
  - HTML 側で `<script src="/jhtml.browser.js"></script>` を読み込むだけで即利用可能。
  - プロジェクト側の `public/` にファイルがなくても、サーバーがフレームワーク本体（`$MAACHANG_HOME/public/`）から自動フォールバック配信するため、コピーなしで動作する。
  - プロジェクト側でカスタマイズしたい場合は `public/jhtml.browser.js` を配置すれば優先される。
- **主な機能**:
  - `jhtml.html`...``: 自動エスケープ（XSS対策）付きタグ付きテンプレートリテラル。
  - `jhtml.raw(str)`: 生 HTML の混在出力。
  - `jhtml.render('template-id', data)`: `<script type="text/jhtml">` テンプレートのブラウザ側コンパイル＆実行。
  - `jhtml.renderTo('target-id', 'template-id', data)`: レンダリング結果を指定要素の innerHTML に直接反映。
  - `jhtml.$('id')` / `jhtml.$$('selector')`: 単一・複数 DOM 取得ショートカット。
  - `jhtml.refs('id1', 'id2', ...)`: 複数要素の一括取得（分割代入で大量の `getElementById` を 1行化）。
  - `jhtml.on(target, event, [selector], handler)`: 直接イベント登録および動的要素向けのイベント委任。
  - `jhtml.api`: 自動 JSON パース、Content-Type 付与、ローディング要素連動付き軽量 fetch クライアント (`api.get`, `api.post`, `api.put`, `api.del`)。
  - `jhtml.form(container)` / `jhtml.form.fill(container, data)`: フォーム入力値のオブジェクト一括取得および一括流し込み。
  - `jhtml.show` / `jhtml.hide` / `jhtml.toggle` / `jhtml.addClass` / `jhtml.removeClass`: 表示制御およびクラス操作糖衣構文。
  - `jhtml.state(init, onChange)`: プロパティ更新で画面が連動する極小リアクティブ状態オブジェクト。
  - `jhtml.format`: バイト数表記 (`format.bytes`)、金額 (`format.money`)、日付 (`format.date`)、省略 (`format.truncate`)。
  - `jhtml.poll(fn, opts)`: プログレス監視・完了判定付き定期ポーリング。
  - `jhtml.toast` / `jhtml.alert`: トースト通知およびアラート要素への自動消去メッセージ注入。
  - `jhtml.storage`: JSON 自動シリアライズ対応 localStorage / sessionStorage ラッパー。

---

# ローカル実行・デプロイ手順

`${MAACHANG_HOME}/bin` に PATH が通っているため、以下のコマンドがそのまま実行できます。

- `maachang`: カレントプロジェクトでローカル開発サーバー起動（このプロジェクトの基本起動ポートは `conf/server.json` の 3010 → `http://localhost:3010/`。フレームワーク自体のデフォルトは 3000）。
  - `-p <port>`: ポート番号指定（例: `maachang -p 8080`）
  - `-h <host>`: バインドホスト指定
  - `--prod`: 本番モード起動
- `mcbuild`: 本番デプロイ用にプロジェクト内の JHTML テンプレートを一括で `.jhtml.js` に事前コンパイル。
- `bun test`: 単体・結合テストの実行。

---

# sdServer 固有アーキテクチャ & システム仕様

## 1. 全体構造

```
┌─────────────────────────────────────────────────────────────┐
│                      Web Browser (UI)                       │
│  - /generate.html  : 画像生成・AIアシスト・進捗ポーリング・中断    │
│  - /sdServers.html : SDサーバー設定 (モデル系統/defaults/テスト)│
│  - /menu.html      : ギャラリー・履歴・再編集・削除           │
│  - /models.html    : ローカルLLM管理 (ダウンロード/メモリ常駐) │
└──────────────────────────────┬──────────────────────────────┘
                               │ HTTP / JSON
┌──────────────────────────────▼──────────────────────────────┐
│             maachang Backend (public/api/*.mt.js)           │
│  - /api/generate   : 非同期タスク作成・ポーリング・キャンセル     │
│  - /api/assist     : モデル系統別 AI プロンプト最適化         │
│  - /api/sdServers  : サーバー設定 CRUD & 疎通テスト          │
│  - /api/models     : LLM 切替・ダウンロード進捗・キャッシュ   │
│  - /api/images     : 画像一覧・詳細・検索・DB 管理           │
└──────────────┬──────────────────────────────┬───────────────┘
               │                              │
┌──────────────▼──────────────┐┌──────────────▼───────────────┐
│     lib/translator.js       ││       lib/sdClient.js        │
│  - Transformers.js 常駐     ││  - /sdcpp/v1/img_gen (Job)   │
│  - Qwen2.5 / Gemma3 ONNX    ││  - /sdcpp/v1/jobs/{id}/cancel│
│  - モデル系統別プロンプト生成││  - /sdapi/v1/txt2img (Sync)  │
└─────────────────────────────┘└──────────────┬───────────────┘
                                              │ HTTP
                               ┌──────────────▼───────────────┐
                               │  stable-diffusion.cpp サーバー │
                               │  - server-1 (192.168.0.233)  │
                               │  - server-2 (192.168.0.229)  │
                               └──────────────────────────────┘
```

## 2. 複数 SD サーバー管理とモデル系統 (Model Architecture)

- **設定ファイル**: `conf/sdServer.json`
- **モデル系統 (`modelType`)**: 定義は `lib/modelProfiles.js` が**唯一の定義元**（`conf/sdServer.json` には持たない。UI の選択肢・バッジは `/api/config` と `/api/sdServers` の `options.modelTypes` として配信）。系統を追加するときは `PROFILES` に 1 件足すだけでよい。
  - `family`（プロンプトの書き方）: `sd15`（タグ羅列）/ `sdxl`（score タグ＋短文）/ `natural`（英文の情景描写。品質タグ・ネガティブタグは排除）。
  - 系統一覧: `sd15` / `sdxl` / `natural`（汎用DiT・フォールバック）/ `flux` / `sd3` / `qwen-image` / `qwen-image-turbo` / `z-image-turbo` / `z-image-base`。旧名称 `qwen`・`dit`・`pony`・`animagine` は `modelProfiles.normalize()` で現行名に読み替える（表示時のみ。保存済み設定は書き換えない）。
  - **ネガティブ非対応の系統**（`negativeSupported=false`: `flux` / `qwen-image-turbo` / `z-image-turbo`）: AI アシストはネガティブを出力せず、テーマのネガティブも付与せず、`/api/generate` も入力値を無視し、生成画面はネガティブ欄を無効化する。
  - **出力言語の選択**（`promptLangs`。現状は `qwen-image` と `qwen-image-turbo` のみ `en` / `ja`）: AI アシストの出力を「英語に変換」または「日本語のまま」から選べる（生成画面に選択を表示。リクエストの `promptLang`）。日本語出力時、画像内に入れる文字は原文のまま引用符で囲むよう LLM に指示する。**日本語出力時はクリーン出力の環境描写の除外（`stripCleanEnvironmentText`）が英語パターンのため効かない**（LLM への指示のみ）。
  - 系統ごとの `note`（モデル別のプロンプト指針）はシステムプロンプトに追記される。内容は公式・主要ガイドの要点（Z-Image: 自然文・ネガティブは Turbo で無効、Qwen-Image: 詳細な自然文・文字は引用符）に基づく草案で、実機で調整する。
  - 自然言語型は文章が長いため、LLM の出力上限を 220 から 400 トークン（日本語出力は 640）に増やしている。
- **パラメータ継承優先度**:
  `リクエスト指定値` > `サーバー個別 defaults` > `系統 defaults`（`z-image-turbo` / `qwen-image-turbo`: 8 steps / CFG 1、`z-image-base`: 30 steps / CFG 4。他は未設定）> `共通 defaults` > `ハードコード規定値 (512x512, 20 steps, euler_a)`
- **サーバーのグループ化 (`groupId`)**:
  - サーバー設定に任意の `groupId` を付けると、同じ `groupId` のサーバー群が生成画面の選択肢に「📦 グループ: xxx（N台）」として現れる（`serverId` は `group:xxx` 形式）。
  - 生成時は `sdClient.pickServer()` が、処理中タスク数（`acquireServer` / `releaseServer` でプロセス内管理）が最小のサーバーへ振り分け、同数なら最後の割り当てが最も古いものを選ぶ（全台ふさがりなら最小のものへ投入し SD 側キューで待機）。
  - 同一グループは同一 `modelType` を推奨。異なる場合も保存はでき、`saveServer` が警告（`warnings`）を返して画面にトースト表示する。履歴の `server_id` には実際に生成したサーバーを記録。AI アシスト・defaults 参照はグループの先頭メンバーを代表として使う。

## 3. 非同期タスク & タイムアウト完全回避アーキテクチャ

- **課題**: `Bun.serve` のソケットアイドル制限（最大 255 秒）および Linux TCP アイドル制限（約 280 秒）により、単一の同期接続では長時間推論（qwen-image 等で 3〜5分以上）時に `The operation timed out.` が発生する。
- **2重の非同期化による解決**:
  1. **UI ⇔ 中間サーバー (`generate.mt.js`)**:
     - `POST /api/generate` でタスク開始後、即座に `taskId` を返却（数ms）。
     - UI は `GET /api/generate?taskId=xxx` を 1 秒間隔でポーリング。
  2. **中間サーバー ⇔ SD サーバー (`sdClient.js`)**:
     - まず SD サーバーの非同期ジョブ API (`POST /sdcpp/v1/img_gen`) を呼び出しジョブ ID を取得。
     - `GET /sdcpp/v1/jobs/{id}` を 1.5 秒間隔で軽量ポーリングし、完了時に画像を取得。
     - ソケットを長時間開いたまま放置しないため、長大生成でもタイムアウトが原理的に発生しない。

## 4. 画面遷移・中断処理と SD サーバー制御

- **UI 側の保護**:
  - 生成中のリンククリック時に確認ダイアログを表示。
  - ブラウザバック、タブクローズ、リロード時に `beforeunload` で警告。
  - 離脱時は `fetch(..., { keepalive: true })` と `navigator.sendBeacon` を併用して確実にキャンセル命令を送信。
- **SD サーバーの中断**:
  - 中間サーバーは `AbortController` でタスクを破棄し、対象サーバーへ `POST /sdcpp/v1/jobs/{id}/cancel` を送信。

## 5. ローカル LLM プロンプト最適化 & テーマ修飾 (`lib/translator.js`)

- Transformers.js により同一プロセス内で ONNX モデルを実行。
- `assistPrompt(text, currentNegative, modelType, themeId)`:
  - 渡された `modelType`（`sd15` / `sdxl` / `natural`）および `themeId`（`cute`, `anime`, `cyberpunk`, `photorealistic` 等）に応じてシステムプロンプトを切り替え、LLM に最適なプロンプト形式を出力させる。
- `applyThemeToPrompt(prompt, negativePrompt, themeId, modelType)`:
  - 直訳モードや標準生成時にも、指定テーマに沿ったプレフィックス・サフィックス・推奨ネガティブプロンプトを合成・修飾。

## 5.1 外部 LLM サーバー設定 (`conf/localLlm.json` の `external`)

- `endpoint` / `model` / `apiKey`: OpenAI 互換 API（llama.cpp server 等）への接続。画面は `/models.html` の「外部LLMサーバー」タブ。
- `disableThinking`（真偽。画面にチェックボックスあり）: `true` のとき、リクエストに `chat_template_kwargs: {"enable_thinking": false}` を付けて思考（thinking）モードを無効にする。**思考モードを持つモデル（Qwen3 系以降。実測: Qwen4-35B-A3B）は、思考が `max_tokens` を使い切って応答が空・途中切れになる**（実測で18件中7件が途切れ・2件が空）。思考を切ると正常（18/18）。思考が `max_tokens` を使い切って本文が空のときは、原因が分かるエラーにする（`runChatCompletion`）。
- `temperature`（数値。**設定ファイルのみ・画面に項目なし**）/ `seed`（整数。同上）: 指定すると、呼び出し側の温度（通常 0.1）より優先してリクエストに付ける。未指定なら従来どおり。画面から保存し直しても値は維持される。実測（9件×2回、被写体描写の語の一致率）: 温度0.1・seedなし 0.48 → 温度0＋seed固定 0.80（Qwen3.6）。ただし完全一致は2/9で、llama.cpp 側の揺れは残る。Qwen4 は 0.52 → 0.55 とほぼ改善しない。
- モデル替えによる出力差の実測（Qwen3.6-35B-A3B と Qwen4-35B-A3B-Uncensored、思考OFF、温度0＋seed固定）: 被写体描写の語の一致率は 0.27 で、同じモデルの再実行（0.5〜0.8）より低い。画像でも、被写体の解釈・衣装の色・構図・全身か否かが変わる。比較の試験環境は `.claudeWork/llmCompare/`（Git 管理外）。
- 注意: `192.168.0.233:8080` は、SD サーバー設定（z-image(233) など）と LLM（Qwen4）で同じアドレスを指す場合がある。同時には使えない。

## 6. 履歴管理とデータ整合性 (`lib/imageModel.js`)

- SQLite `images` テーブルに `server_id`, `server_name`, `theme` を保存。
- `images.server_select_id` に、生成画面で選んだサーバー選択肢（単体 ID または `group:xxx`）を保存する。再編集時はこれを優先して復元し（グループ指定が戻る）、選択肢に存在しない場合（グループ削除済み等）や過去データ（空）は `server_id`（実際に生成したサーバー）で復元する。履歴の表示（右ペイン・ギャラリー）は従来どおり実サーバー名。
- 過去データ（未設定）の取得時は `server-1` / `[低速]画像汎用` に自動フォールバック。
- ギャラリーの「✏️ 再編集」時は、生成当時のプロンプト・生成テーマ・サーバー設定が忠実に復元される。
- **編集モード時のサーバー変更制御**: 編集画面で画像生成サーバーを変更した場合は確認ダイアログを表示。「OK」を選択した場合、解像度（幅・高さ）およびプロンプトを維持したまま、対象サーバーの推奨パラメータ（ステップ数、CFGスケール、サンプラー等）のみを安全に置き換える。
- **上下デュアルページネーション**: 画像一覧画面（`/menu.html`）では上部・下部の両方にページングコントロールが同期表示され、スムーズなブラウジングが可能。

## 7. クリーン出力（白単色背景）と背景の透過

- **目的**: 画像生成 AI は背景透過ができないため、背景を白の単色に統一し、影や特殊効果を抑えて生成する（背景の透過自体は、下記のとおり、AI 切り抜きモデルで行う）。白は学習データに最も多い背景でモデルが確実に従いやすく、無彩色のため色被りも目立たない。
- **切替**: 生成画面の「🟪 クリーン出力」チェックボックス（`clean_output`）。`images.clean_output` 列に保存され、再編集時に復元される。
- **プロンプト側 (`lib/translator.js`)**:
  - `applyCleanOutput()` が固定語を付与（ポジティブ: 均一照明＋白背景指定、ネガティブ: 落ち影・接地影・モヤ・発光・ボケ・白以外の背景色など）。自然言語型は肯定文を追記。
  - 被写体自身の陰影・立体感（筋肉の凹凸等）は消さない方針のため、素の `shading` / `lighting` は除外対象にしない。落ち影・効果系の語のみ除外（`CLEAN_EFFECT_PATTERN`）。
  - テーマの `promptPrefix` / `promptSuffix` / `negativePrompt` から効果系タグを除外。AI アシスト出力からは効果系タグと `〜 background` 系タグも除外。
  - **自然言語型（z-image 等）の AI 出力**: ローカル LLM が書く環境・雰囲気の描写（"within a dark fantasy setting" / "the surrounding darkness" / "swirling dark waters" 等）を、生成モデルがそのまま描いてしまうため、`stripCleanEnvironmentText()` が文を節に分けて除外する（効果系の語を含む節は除外、環境系の語を含む節は前置詞以降の句だけ切り落とし、中途半端な断片も除去。被写体の特徴は残す）。白背景の指定は文章の先頭と末尾の両方に置く。AI アシストへ渡すテーマ注記には「被写体の外見にだけ適用し、環境・雰囲気・照明には適用しない」を付ける。いずれもクリーン出力がオンのときだけ。
  - 副作用: 「glowing eyes」のような被写体の発光表現も、効果系として除外される。
- **背景の透過（クリーン出力に限らず、すべての画像が対象）**:
  - 生成画面の「✂️ 背景を透過する」ボタンで、**生成直後の画像と、保存済みの画像（編集画面）のどちらでも**、背景色に関係なく背景を透過できる。
  - 流れ: 「背景を透過する」→ 透過結果をプレビュー（市松模様）→ **「✅ OK」で透過版を保存、「✖ キャンセル」で透過前に戻る**。保存済み画像の OK は既存の上書き保存（元画像は透過版に置き換わる。キャンセルすれば何も変わらない）。保存・ダウンロードされるのは画面に表示中の画像。
  - クリーン出力で生成した場合は、保存確認ダイアログを自動表示せず、透過確認後に OK で保存する。
- **透過処理（サーバー側 / AI 切り抜きモデル BiRefNet）**:
  - `POST /api/cutout`（`public/api/cutout.mt.js`）が、`lib/cutout.js` 経由で `scripts/rembg_cutout.py`（rembg の `birefnet-general-lite`）を実行して透過 PNG を作る。**保存はせずプレビュー用に返すだけ**（保存は OK ボタンの `/api/save`）。
  - 入力は `{ base64Data }`（未保存の生成画像）または `{ id }`（保存済み画像）。検証定義は `validates/cutout.js`。
  - **クリーン出力の画像は、四方に白い余白（`lib/cutout.js` の `CLEAN_PAD_RATIO` = 画像の短辺の20%。512px なら約100px）を足してから切り抜き、処理後に元の大きさへ戻す。** 被写体が画像の端まで続く（例: 画面全体を覆う木々）と、モデルが輪郭を捉えられず誤って透過するため。画像230（512px）での試験では 10px は不足、40px でも抜けが残り、100px でほぼ解消した。固定100pxだと128pxの画像383で余白が過大になり、端の白い形が被写体として残ったため、短辺比率にした（128pxなら26px）。`/api/cutout` は `clean_output`（`id` 指定時は DB の値）で判定する。クリーン出力以外は余白なしの従来処理。
  - **端に接する白い塊の除去（クリーン出力のみ）**: 切り抜き結果のうち、画像の端に接し、白に近い画素（各チャンネル最小値200以上）が9割以上の塊は、背景の誤検出として透明にする（`scripts/rembg_cutout.py` の `remove_edge_white_components`、`EDGE_WHITE_RATIO` = 0.9。画像424で左上の角に白い塊が残った）。当初は5割だったが、白い被写体（画像542: 雪の中の白い花、塊の白画素63%）が全部消えたため9割に変更。既存6枚（424・263・230・222・383・542）の実測で、端に接する塊の白割合は 0〜0.03 と 0.63(542) のみで、他の5枚は閾値変更の影響を受けない。
  - **端につながる白い背景の除去（クリーン出力のみ）**: 元画像で「ほぼ白（各チャンネル最小値235以上）」の画素のうち、画像の端から白だけでつながっている領域は、モデルの出力に関係なく透明にする（`scripts/rembg_cutout.py` の `remove_border_white_background`）。モデルが白い背景を被写体と誤検出することがあり（画像263で左上〜上辺・左辺の白が残った。余白102pxのときだけ失敗し、0/51/153pxでは成功＝モデルが余白の大きさで不安定）、上の「端に接する白い塊」の判定は誤検出領域が木とつながって1つの塊になると効かないため。白い領域を縮めてから端とのつながりを判定し、結果を元の大きさへ戻す（縮める幅 `BORDER_WHITE_ERODE_RATIO` = 短辺の 8/512。512px なら 8px）。縮めずに端からたどると、白い服（画像371・214・213・352）が背景と境目で白がつながり、服の白い部分（胴衣・エプロン・フリル）まで消えたため。**副作用**: 背景と広く接する被写体の白い部分（白い服・雪など）や輪郭の白いフチは、まだ消えることがある（縮める幅を超える広い接触のとき。上記4枚の消失は画像全体の1.3〜1.7%から0.2〜0.5%に減り、見た目で欠けは確認できなくなった）。
  - **白い被写体モード（クリーン出力のみ）**: モデルが被写体とした画素のうち、白に近い画素（各チャンネル最小値200以上）が10%以上なら、白い被写体（白い服・白い馬・白い花など）とみなし、上の2つの白除去（端に接する白い塊の除去・端につながる白い背景の除去）を**省略**してモデル出力を使う（`scripts/rembg_cutout.py` の `is_white_subject`、`WHITE_SUBJECT_MIN` = 200 / `WHITE_SUBJECT_RATIO` = 0.10）。白い被写体は色で背景と区別できず、後処理が被写体まで消すため（画像185・542・371・214・213・352。モデル出力自体は正しかった）。判定したら `rembg_cutout.py` が stderr に `WHITE_SUBJECT_MODE` を出し、`lib/cutout.js` → `/api/cutout`（`whiteSubject: true`）→ 画面のトーストで「白い被写体のため、白の自動除去を省略しました」と表示する。実測の分布: 白い被写体6枚は 18.8〜59.9%、正常な画像は 0〜2.2%（10%は暫定値）。**注意**: モデルが白い背景を被写体と誤検出した画像（旧263）も白の割合が高くなり、このモードで白背景が残る恐れがある（現在のモデル出力では263の誤検出は再現せず未検証）。手動切替は未実装。
  - **白い被写体は余白を広げて再実行**: 白い被写体と判定したときは、余白を1.5倍（短辺の約30%）にして切り抜きをやり直し、その結果を使う（`rembg_cutout.py` の `WHITE_SUBJECT_PAD_SCALE`）。白い被写体は白背景と溶け合い、モデルが欠けた出力を返しやすいため（画像668: 白目の眼球で、余白0・20%・10%相当では白目が欠けたり消え、30%で全体が残った）。処理時間は白い被写体のときだけ約2倍になる。実測は668（正常化）と352（変化なし）のみ。185・542・371・214・213・352のうち352以外は透過済みに上書き保存されており、再試験できていない。
  - **離れた小さな塊の除去**: 切り抜き結果のうち、最大の塊の面積の10%未満の離れた塊（背景のモヤ等の誤検出。画像222で左端に残った）は透明にする（`scripts/rembg_cutout.py` の `MIN_COMPONENT_RATIO`）。意図して複数の被写体が並ぶ画像では、小さい方が消える場合がある。
  - 被写体の形から切り抜くため、背景の色・種類に依存しない。処理後に透明部の RGB を近傍の不透明色で埋める（`scripts/bleed_transparent_rgb.py`）。
  - すでに透過済みの画像（透明画素が全体の0.5%以上）は、処理すると壊れるため拒否する。同時実行は直列化。
    - **画面側の事前判定**: 編集画面で保存済み画像を開いたとき、ブラウザの canvas でサーバーと同じ基準（アルファ128未満の画素が0.5%以上）を判定し、透過済みなら「背景を透過する」ボタンを無効化して「✂️ すでに透過済みです」と表示する（`generate.html` の `detectTransparentImage`）。判定できない場合は従来どおり押せて、サーバー側で拒否される。
    - **サーバー側の早期拒否**: `rembg_cutout.py` は、重いライブラリ（scipy / rembg / onnxruntime）を読み込む前に透過済みを判定して終了コード3で終わる（`load_heavy_modules`。透過済み画像の拒否が約0.7秒）。
  - **実行要件**: `scripts/setup_rembg.sh` を実行して、`scripts/rembg_venv`（Python 仮想環境: rembg + onnxruntime、約590MB）と `data/rembg`（モデル約224MB）を用意する。Bun のみで動く他の機能と異なる外部依存。
  - 処理時間の目安: CPU のみで 512×512 が約27秒（モデル読み込み約8秒＋推論約18秒）。
  - 試験結果: bokodun 版（マゼンタ背景専用の色判定ツール）は、背景に近い色のハイライトや細い部位が欠けたため、BiRefNet に置き換えた。軽量な `isnet-general-use`（約2秒）は、細い脚や半透明の膜がぼやけたため採用しなかった。
- **既知の制約**: 影の完全抑制はプロンプトだけでは保証できない。境界の半透明画素には背景の白が混ざるため、暗い背景に重ねると白いフチが見える可能性がある（必要なら境界の色補正を追加する）。マゼンタ背景は、モデルが彩度を守らず（くすんだ赤紫になる）、被写体へ色被りが入ったため採用しなかった。

---

# REST API エンドポイントリファレンス

| メソッド | パス | 説明 | 主なパラメータ / ボディ |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/generate` | 生成タスク作成 / キャンセル | `{ prompt, negative_prompt, width, height, steps, cfg_scale, sampler_name, seed, serverId, promptMode, theme }` または `{ action: "cancel", taskId }` |
| `GET` | `/api/generate` | タスクステータス確認 | `?taskId=task_xxx` |
| `POST` | `/api/assist` | モデル系統別・テーマ連動 AI プロンプト最適化 | `{ prompt, negative_prompt, serverId, modelType, theme }` |
| `POST` | `/api/translate` | プロンプト英語直訳 | `{ text }` |
| `GET` | `/api/sdServers` | SD サーバー全設定取得 | なし |
| `POST` | `/api/sdServers` | サーバー保存 / 削除 / 接続テスト | `{ action: "saveServer"|"deleteServer"|"setActive"|"testConnection", ... }` |
| `GET` | `/api/models` | LLM モデル一覧・進捗取得 | なし |
| `POST` | `/api/models` | LLM 切替・追加・キャッシュ削除 | `{ action: "load"|"add"|"delete"|"deleteCache", modelId }` |
| `GET` | `/api/images` | 画像履歴一覧・検索取得 | `?limit=20&offset=0&keyword=xxx` |
| `GET` | `/api/image` | 単一画像の詳細取得 | `?id=123` |
| `GET` | `/api/imageFile` | ID 指定で画像バイナリ（PNG）を取得。ID は上書き保存しても不変で、ファイル名（URL）が変わっても常に最新を返す（`Cache-Control: no-cache`） | `?id=123` |
| `POST` | `/api/save` | 一時生成画像の永続保存 | `{ base64Data, prompt, negative_prompt, theme, seed, ... }` |
| `POST` | `/api/delete` | 画像と DB レコードの完全削除 | `{ id }` |
| `POST` | `/api/cutout` | 背景の透過（AI 切り抜き。プレビュー用で保存しない） | `{ base64Data }` または `{ id }` |

> 画像を返す API（`/api/images` / `/api/image` / `/api/save`）の各レコードには `image_updated_at`（画像ファイル自体の最終更新時刻・ISO 8601 UTC。ファイルが無い場合は `null`）が付く。DB の `updated_at` はメタ情報の編集でも変わるため、画像の差し替え検知には `image_updated_at` を使う。

---

# ディレクトリ構成

| ディレクトリ・ファイル | 役割 |
|---|---|
| `public/` | Web コンテンツ・動的スクリプト (`*.mt.js` / `*.html`) の配置先 |
| `public/filter.mt.js` | 共通リクエストフィルター（認証・認可・共通前処理） |
| `lib/` | プロジェクト固有モジュール (`imageModel.js`, `sdClient.js`, `translator.js`, `modelProfiles.js`) |
| `conf/` | 設定 JSON (`sdServer.json`, `localLlm.json`, `server.json`, `env.json`) |
| `data/` | SQLite3 DB ファイル (`sdServer.db`, `session.db`) の配置先 |
| `schema/` | テーブルスキーマ定義 (`images.sql`) の保存・出力先 |
| `validates/` | バリデーション定義ファイル (`image.js`, `cutout.js`) の保存・配置先 |
| `scripts/` | 背景透過の Python スクリプト (`rembg_cutout.py`, `bleed_transparent_rgb.py`) とセットアップ (`setup_rembg.sh`)。`rembg_venv/` は Git 管理外 |
| `log/` | 日別ローテーションログファイルの出力先 |
| `package.json` | プロジェクト設定・npm scripts |
| `.claude/CLAUDE.md` | 本ファイル |

---

# あえてやってないこと

- **プロンプト入力値のブラウザ LocalStorage 一次保存**:
  - 複数サーバーやモデル系統、デフォルト値機能が拡張されたため、新規作成時は常にサーバーの defaults を適用し、誤ったプロンプトが予期せず引き継がれるのを防止。
- **同期型ソケット接続での長時間待機**:
  - タイムアウトの原因となるため、すべて非同期タスク・ポーリング方式で統一。

# 未対応・残課題(随時更新)

- stable-diffusion.cpp 側のサンプリング中（generating）の割り込み中断機能の公式対応待ち（現状はキュー待機中の中断に対応）。
  - 暫定対応（実装済み）: 中断すると UI とタスクは即座に解放し、結果は破棄する。SD 側でジョブが開始済みの場合は、`sdClient.waitJobEnd()` でジョブの終了を追跡し、**終了するまでそのサーバーを「処理中」扱いに保つ**（`releaseServer` を遅延。グループでは `pickServer` が他の空きサーバーを優先する）。UI には「SD サーバー側は完了まで処理を続けます」と表示する。追跡は最大 `timeoutMs`、連続5回接続できなければ打ち切る。プロセス再起動で追跡状態は失われる。
