# CLAUDE.md

## 共通ルール

- 大きな変更の前には、短い計画を提示してユーザーの確認を取る
- 次の変更は事前確認を必須とする
  - 依存パッケージの追加
  - 破壊的変更
  - 複数ファイルにまたがる大規模リファクタ
  - 設定ファイルや開発フローの変更
- 修正は、直ればよいとしない。構造を無視した修正と、対症療法で終わる修正を避ける
  - 直す前に、その箇所が全体の構造の中で持つ役割を確かめる（どの部品が何を持ち、何を読み書きするか。過去の判断は `docs/records.md` にある）
  - 症状の出た箇所に条件や分岐を足して済ませない。原因が構造にあるなら、構造を整理・見直してから直す
  - 今の動きを変えないことや、差分を小さくすることを、構造より優先しない。構造に沿って直すと動きが変わるなら、変わる点を示して確認を取る
- 変更後は影響範囲に応じて必要最小限の検証を行う

## HCPWorksのルール

### テストについて

- 基本的にテストコードは追加する
- 冗長・ほとんど意味をなさないテストコードなら不要

### ドキュメントについて

- READMEは、READMEに書いてある動きが変わるときに更新する
  - 4ファイルある。`/README.md`・`/README.en.md`（GitHub表示用）と`/hcpworks/README.md`・`/hcpworks/README.en.md`（拡張機能パッケージ用）。内容は同一に保つこと
- `/hcpworks/CHANGELOG.md`は、利用者に見える変更（機能追加、不具合の修正）のときに簡潔に追記する。詳細はREADMEに記載しているため
- 利用者に見えない変更（テスト、リファクタ、CI、開発環境など）では、どちらも更新しない

## HCPWorksのアーキテクチャメモ

### レンダリングパイプライン

```
HCPファイル
  → HCPController（src/hcp_controller.ts）
      ├── extractTables() でテーブルデータを抽出
      └── SVGRenderer.render() でSVGを生成
  → SvgContent（src/svg_content.ts）に格納
  → PreviewManager.updatePreview()（src/preview_manager.ts）
  → Webview に表示
```

### プレビューを描き直すきっかけ

- 入力中の未保存の編集では、プレビューを描き直さない。エディタの中の内容は読まず、ディスク上のファイルだけを読む。`onDidChangeTextDocument` で描き直す仕組み（ライブプレビュー）は足さない
- 描き直すのは、ディスクへの書き込み（保存、Gitの操作など）と、設定の変更。モジュール一覧も、ディスクへの書き込みで作り直す
  - ディスク上の変化は `FileChangeWatcher`（`src/utils/file_change_watcher.ts`）が見張る
- 経緯と理由は `docs/records.md` の「2026-12-12 プレビューとモジュール一覧は、ディスク上のファイルの変化に追従させる」にある

### Webview HTMLの生成場所

Webviewへ渡すHTMLは `src/svg_content.ts` の `getHtmlWrappedSvg(script)` が組み立てる。中身は3か所に分かれている。独立したHTMLファイルやCSSファイルは存在しない。

- 骨組み（レイアウト）: `getHtmlWrappedSvg()` 内のテンプレート文字列
- CSS: 同じクラスの `getStyleSheet()` 内のテンプレート文字列
- スクリプト: `src/webview/*.ts`（入口は `main.ts`）。webpack の Webview 用の設定が `dist/webview.js` にまとめる。
  `PreviewManager` がこれを読んで `getHtmlWrappedSvg()` へ渡し、HTMLの `<script>` へ埋め込む（外部ファイルとしては読ませない）

Webviewのスクリプトを書くときの決まりは次のとおり。経緯と理由は `docs/records.md` の「2026-12-10 プレビューのスクリプトは TypeScript の別バンドルにして HTML へ埋め込む」にある。

- `main.ts` 以外のモジュールは、読み込んだだけでは何も実行しない。関数を用意するだけにし、`main.ts` が呼ぶ
- Webviewのモジュールから `svg_content.ts` を import しない（拡張機能側のコードがWebviewのバンドルに入る）。両方で使う定数は `src/webview/webview_define.ts` に置く
  - 例外は接続線のクラス名 `DiagramDefine.WIRE_CLASS`。`src/render/render_define.ts` に置いたまま、Webview側（`wire_geometry.ts`）が直接 import している。`render_define.ts` には import が無く、このファイル経由でほかのモジュールを取り込まない。移したり二重に定義したりしないこと

- プレビュー専用の強調を保存画像やコピー画像に写さないため、描いたSVGの見た目をスクリプトから変えるときは、要素にクラスを付けるだけにし、見た目は `getStyleSheet()` のCSSで付ける。SVGの属性やインラインのスタイルは書き換えない
  - 書き出しとコピーは、表示中のSVGだけを文字列にして画像にする。SVGに書き込んだ見た目は画像に写り、HTML側のCSSは写らない
  - 接続線の強調（`WebviewDefine.WIRE_ACTIVE_CLASS`）がこの付け方をしている
  - Webviewの実行時テストが、どのテストの後にも検査している（`createWebview()` が返す `dispose()`）。検査を受けるのは、テストが動かした操作だけなので、新しい操作を足したら、それを動かすテストを書く

### テスト実行の注意

- `npm run test:unit` はヘッドレス環境で実行できる（mocha + vscodeモック `src/test/__mocks__/setup.js`）。ユニットテストの実行はこれを使う
  - mocha の前に、Webviewのバンドル（`dist/webview.js`）を作る。Webviewの実行時テスト（`svg_content_runtime.test.ts`）は、このバンドルをjsdomで動かす
  - mocha を直接実行するときは、先に `npm run compile-tests` と `npx webpack --config-name webview` を実行する
  - 別のバンドルでテストするときは、環境変数 `HCPWORKS_WEBVIEW_BUNDLE` にそのパスを指定する（配布物から取り出した `webview.js` の確認に使う）。配布物の確認は、必ず `dist/` を消してからパッケージを作る。手順は、上で挙げた `docs/records.md` の記録の「テストの扱い」にある
- `npm test`（vscode-test）は VSCode の GUI（GTK3）を必要とし、ヘッドレス環境では実行できない
- コンパイル・lint の確認は `npm run pretest`（compile-tests + compile + lint）で行う
