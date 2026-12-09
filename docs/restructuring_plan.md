# 構造整理の方針

- 状態: レビュー前の案（2026-12-09 作成）
- 基準: `develop` の `17524a7`（PR #247 のマージ直後）。この文書の行番号はすべてこの時点のもの
- 作業ブランチ: `構造整理`（`develop` から作成済み。コードはまだ何も変更していない）
- 書いた者: Claude Fable 5.2（Claude Code）

この文書は 2 通りに使う。

1. **方針のレビュー**（Astra に依頼する）。コードはまだ無いので、見てもらうのは方針そのものである。
   見てほしい点は [13 章](#13-レビューで見てほしい点) にまとめた
2. **作業の引き継ぎ**。レビューを反映したこの文書を元に、新しいセッションで作業する。
   これまでの会話を知らなくても着手できるように書く

「利用者が決めたこと」と「Fable の提案」を分けて書く。前者はレビューで覆す対象ではなく、後者がレビューの対象である。

---

## 1. 前提

### 1.1 HCPWorks とは

VS Code の拡張機能である。`.hcp` というテキストファイルに書いた HCP チャート
（処理を階層で書き、処理とデータを接続線で結ぶ図）を SVG に描き、エディタの横の Webview にプレビューする。

プレビューでできる操作は、ズーム、表示位置の保存と復元、画像の保存とコピー、表領域の高さ変更、
接続線のホバー強調（マウスを重ねた線を端から端まで太くする）である。

### 1.2 リポジトリの構成

```
/                        リポジトリのルート
├── .claude/CLAUDE.md    作業ルールとアーキテクチャメモ
├── .github/workflows/   CI
├── .vscode/             launch.json・tasks.json（F5 で拡張機能を起動する設定）
├── docs/records.md      設計判断の記録（なぜそうしたか・なぜ直さないか）
├── README.md / README.en.md
└── hcpworks/            拡張機能の本体。npm のコマンドはここで実行する
    ├── src/
    │   ├── extension.ts         起動処理
    │   ├── hcp_controller.ts    コマンドとイベントの登録、全体の調整
    │   ├── preview_manager.ts   Webview パネルの生成と更新
    │   ├── svg_content.ts       プレビューの HTML（CSS・スクリプト込み）の生成  ← 今回の対象
    │   ├── parse/               .hcp の解析
    │   ├── render/              SVG の描画
    │   ├── provider/ utils/
    │   └── test/                テスト（__mocks__ に vscode のモック）
    ├── webpack.config.js / tsconfig.json / eslint.config.mjs / package.json
    └── README.md / README.en.md / CHANGELOG.md
```

### 1.3 表示までの流れ

```
HCPファイル
  → HCPController（src/hcp_controller.ts）
      ├── extractTables() で表のデータを抽出
      └── SVGRenderer.render() で SVG を生成
  → SvgContent（src/svg_content.ts）に格納
  → PreviewManager.updatePreview()（src/preview_manager.ts）
      └── webview.html = svgContent.getHtmlWrappedSvg()
  → Webview に表示
```

プレビューを更新するたびに `webview.html` を丸ごと差し替える（ファイルを編集したときの自動再描画も同じ）。

### 1.4 ビルドとテスト

| コマンド | 内容 |
|---|---|
| `npm run compile` | webpack で `src/extension.ts` を `dist/extension.js` にまとめる。配布物はこれ |
| `npm run build:prod` | 同上の本番ビルド（`--mode production`）。`vsce package` の前に走る |
| `npm run watch` | `webpack --watch`。F5（Run Extension）の前処理に使われている |
| `npm run compile-tests` | `tsc -p . --outDir out`。`src/` 全体を `out/` へ出す |
| `npm run test:unit` | `compile-tests` の後、mocha で `out/test/**/*.test.js` を実行する。ヘッドレスで動く |
| `npm test` | vscode-test。VS Code の GUI が要る。実行前に `pretest` が走る |
| `npm run pretest` | `compile-tests` + `compile` + `lint` |
| `npm run lint` | `eslint src` |

押さえておく性質が 2 つある。

- **テストは `out/`（tsc の出力）を動かす。webpack のバンドルは動かさない。**
  `npm run test:unit` も `npm test` も同じ `out/test/**/*.test.js` を実行する
- **Webview の挙動は jsdom で検証している。** `src/test/svg_content_runtime.test.ts` が
  `getHtmlWrappedSvg()` の HTML を jsdom に読ませ、中のスクリプトを実際に動かす
  （経緯は `docs/records.md` の「Webview の挙動は jsdom 上で検証する」）

CI（`.github/workflows/`）は次のとおりで、`test:unit` は使っていない。

- `unittest.yml`: `npm run lint` → `npm run compile` → xvfb 上で `npm test`
- `ci.yml`: `npm run compile` → `npm run package-ext`
- ほかに `security.yml`（`npm audit signatures` など）、`codeql.yml`、Snyk、依存関係の検査

### 1.5 作業ルール（`.claude/CLAUDE.md` より）

- 大きな変更の前には、短い計画を示して利用者の確認を取る
- 次の変更は事前確認が必須: 依存パッケージの追加、破壊的変更、複数ファイルにまたがる大規模リファクタ、
  設定ファイルや開発フローの変更
- テストは基本的に追加する。冗長なもの、ほとんど意味をなさないものは不要
- 機能を追加したら README（4 ファイル。内容は同一に保つ）と `hcpworks/CHANGELOG.md` を更新する
- コミットと push は、利用者の指示があってから行う

### 1.6 指摘の扱い

このプロジェクトでは、レビューの指摘を次のように扱っている。レビューする側もこれを前提にしてほしい。

- 指摘には、利用者か開発者が体感できる影響を添える。再現しても体感できない差は「直さない」と判断することがある
- 得失のある修正は、直す前に利用者へ確認する
- 逆向きの指摘が続いたときや、直さないと決めたときは、判断を `docs/records.md` に残す

---

## 2. 経緯

- PR #247（マージ済み）で、接続線のホバー強調を追加した。線の選び方は規則 1〜9 として
  `docs/records.md` の「2026-12-08 接続線のホバー強調は最寄りの線を選ぶ方式とする」に記録してある。
  複数のレビューを経て調整した挙動で、**今回の整理では一切変えない**
- この機能は、既存の作りに合わせて `getHtmlWrappedSvg()` のテンプレート文字列へ約 400 行を足す形で入れた。
  分割は提案しなかった
- 次の機能として、クリックで強調を固定する機能を予定している（[12 章](#12-この後の予定)）。
  同じ場所に状態がもう 1 つ増えるので、その前に構造を整える

---

## 3. 現状

### 3.1 測定

テストを除く全 35 ファイル（5965 行）について、TypeScript のパーサで関数の長さを測った。

| 行数 | 場所 |
|---|---|
| 938 | `src/svg_content.ts:297` `getHtmlWrappedSvg` |
| 113 | `src/hcp_controller.ts:98` `registerCommands` |
| 91 | `src/render/render_main.ts:228` `renderProcess` |
| 77 | `src/render/render_main.ts:543` `emitWires` |
| 64 | `src/provider/webview_settings.ts:37` `_getHtmlForWebview` |
| 64 | `src/render/render_main.ts:328` `collectWireSpecs` |
| 63 | `src/render/render_main.ts:398` `renderData` |
| 60 | `src/hcp_controller.ts:227` `registerEvents` |

60 行以上の関数はこの 8 つで、1 位だけが桁違いである。

### 3.2 `getHtmlWrappedSvg()` の中身

1 つのテンプレート文字列で、HTML・CSS・スクリプトをすべて返している。

| 行 | 内容 | 行数 |
|---|---|---|
| 308〜471 | `<style>`（CSS） | 164 |
| 473〜491 | `<body>` の骨組み（ツールバー、通知、表領域、スプリッター、SVG 領域） | 19 |
| 493〜1230 | `<script>` | 738 |

スクリプトの内訳（おおよその行範囲）は次のとおり。

| 行 | 内容 |
|---|---|
| 494〜495 | `acquireVsCodeApi()` |
| 497〜551 | `rasterize`: SVG を Canvas に描く（画像の保存とコピーで共用） |
| 553〜589 | 拡張機能からの要求の受信（`resetView`、`exportImage`） |
| 591〜726 | 表示状態: 倍率・スクロール位置・表領域の高さの保存と復元。`scale` と各要素の取得もここ |
| 728〜1122 | 接続線のホバー強調（395 行） |
| 1124〜1133 | `resetView` |
| 1135〜1143 | 通知（トースト） |
| 1145〜1172 | `copyImageToClipboard` |
| 1174〜1175 | ツールバーのボタン |
| 1177〜1195 | ズーム（Ctrl+ホイール、ダブルクリックでリセット） |
| 1197〜1228 | スプリッター（表領域の高さ変更） |

ホバー強調の中は次のように並んでいる。

| 行 | 内容 |
|---|---|
| 733〜741 | 定数 |
| 743〜815 | 線分の一覧 `wirePieces` と `wireGroups` の構築（SVG の `data-wire`・`data-seg`・`data-jumps` 属性を読む） |
| 817〜822 | 状態: `primaryWire`、`activeWireIds`、`lastPointer` |
| 825〜902 | 最近点の計算: `closestPointOn`、`nearestPointsByWire`、`pointOf` ほか |
| 904〜1030 | 線の選択規則: `tracedDirection`、`handOverPrimaryWire`、`pickPrimaryWire` |
| 1033〜1107 | 反映と更新: `setActiveWires`、`clearWireHover`、`updateWireHover` |
| 1109〜1122 | イベントの登録（`mousemove`、`mouseleave`、`scroll`、`resize`） |

### 3.3 部分どうしのつながり

すべてが 1 つのスコープにあり、次のものを暗黙に共有している。

| 共有しているもの | 使っている部分 |
|---|---|
| `scale`（倍率） | 表示状態（定義と復元）、ホバー（座標の換算）、`resetView`、ズーム |
| `tablePaneHeight` | 表示状態、スプリッター |
| `savePreviewState` / `savePreviewStateNow` | 表示状態（定義）、`resetView`、ズーム、スプリッター |
| `updateWireHover` | ホバー（定義）、`resetView`、ズーム、スプリッター |
| `resetView` | 要求の受信、ツールバー |
| `rasterize` | 画像の保存、コピー |
| 要素（`container`、`svgPane`、`tablePane`） | 表示状態、ホバー、`resetView`、ズーム、スプリッター |

`rasterize` の中の `scale` は別の局所変数である（倍率の `scale` とは無関係）。

### 3.4 拡張機能側から埋め込んでいる値

スクリプトへの埋め込みは 9 か所ある。**描画のたびに変わるのは `stateKey` だけ**で、残りは定数である。

| 行 | 値 |
|---|---|
| 526 | `SvgContent.MAX_EXPORT_PIXELS` |
| 605 | `stateKey`（`this.toScriptLiteral(this.getStateKey())`。モジュール名とファイルパスから作る） |
| 606〜607 | `SvgContent.MAX_STATE_ENTRIES`、`SvgContent.SAVE_DEBOUNCE_MS` |
| 733 | `DiagramDefine.WIRE_CLASS`（`src/render/render_define.ts`） |
| 734〜737 | `SvgContent.WIRE_ACTIVE_CLASS`、`WIRE_HOVER_TOLERANCE_PX`、`WIRE_HOVER_MIN_TOLERANCE`、`WIRE_HOVER_ON_LINE_PX` |

`stateKey` は利用者が書いた文字列を含むので、`toScriptLiteral()` で `<`・`>`・`&` などを変換してから埋め込んでいる。
モジュール名に `</script>` を入れてもスクリプトを抜け出せないことを、
`svg_content_runtime.test.ts:559` 付近のテストが確かめている。

CSS への埋め込みは `SvgContent.WIRE_ACTIVE_CLASS` と `SvgFigureDefine` の色 3 つである。

### 3.5 困っていること

- **型検査と lint が効かない。** スクリプトは文字列なので、TypeScript も ESLint も中身を見ない。
  間違いは実行するまで分からない
- **部品単位でテストできない。** 距離の計算や線の選択だけを直接呼べないので、
  テストは毎回 Webview を組み立ててポインタを動かしている
- **依存が見えない。** 3.3 の共有は、読まないと分からない
- **テンプレート文字列の中なので、`` ` `` と `${` をエスケープして書く必要がある**

---

## 4. 今回の範囲

### 利用者が決めたこと

- 次のブランチ（`構造整理`）の対象は、**`getHtmlWrappedSvg()` の分割だけ**とする
- 進め方は「スクリプトを TypeScript にして別バンドルにする」でよい（比較は [6 章](#6-検討して採らなかった案)）。
  細部（[5 章](#5-方針fable-の提案)）は Fable の提案で、利用者はまだ個別には確認していない
- 依存パッケージの追加が必要になったら、入れる前に相談する（[9 章](#9-確かめたことと確かめていないこと)のとおり、追加なしでできる見込み）
- 作業はまだ始めない。この文書のレビューが先である

### 守ること

- **挙動を変えない。** プレビューの見た目と操作は、分割の前後で同じにする
- **既存のテストの中身を変えない。** 分割の前後で同じテストが通ることを根拠にする。
  変えてよいのは [5.6 節](#56-テスト) に挙げたものだけである
- 対象外の整理（[11 章](#11-今回は対象外とする点)）を混ぜない

---

## 5. 方針（Fable の提案）

### 5.1 全体像

```
src/webview/*.ts ──(webpack の webview 設定)──▶ dist/webview.js
                                                    │ 拡張機能が一度だけ読む
PreviewManager ──(スクリプトの文字列)──▶ SvgContent.getHtmlWrappedSvg(script)
                                                    │ <script> の中へ埋め込む
                                                    ▼
                                                 Webview
```

- Webview のスクリプトを `src/webview/` に普通の TypeScript モジュールとして書く
- `webpack.config.js` に Webview 用の設定（`target: 'web'`）を足し、`dist/webview.js` にまとめる
- 拡張機能が `dist/webview.js` を読み、**今と同じく HTML の `<script>` へ埋め込む**
- `SvgContent` はファイルを読まない。スクリプトは呼び出し側（`PreviewManager`）が渡す

### 5.2 外部ファイルにせず、埋め込む

`<script src="...">` で読ませる方法（`webview.asWebviewUri`）は採らない。理由は次のとおり。

- **表示が一瞬ずれる恐れがある。** プレビューは更新のたびに HTML を丸ごと差し替える。
  倍率とスクロール位置の復元はスクリプトが行うので、スクリプトの到着を待つ間、
  復元前の表示が見える可能性がある。埋め込みなら解析と同時に実行される。
  **これは未計測の懸念である**
- **読み込みの経路が今と変わらない。** VS Code の実機でしか確かめられない部分が増えない
- **テストが HTML をそのまま使える。** jsdom へ渡す HTML が、VS Code へ渡すものと同じになる

埋め込むときの注意が 2 つある。

- バンドルに `</script` という文字列が入ると、HTML の解析はそこでスクリプトを終わらせる。
  コメントに書いただけでも起きる。`<!--` も、後ろに `<script` が続くと終わりの位置を狂わせる。
  今のスクリプトにはどちらも無い。**実際のバンドルにこの 2 つが含まれないことをテストで確かめる**
- Webview 用の設定は `devtool: false` にする。ソースマップを指すコメントが付くと、
  埋め込んだ先では指す先が無い

### 5.3 値の渡し方

- **定数**（3.4 の `stateKey` 以外）は、Webview のモジュールが直接 import する。
  実体を `src/webview/` の下の、何も import しないファイルへ移し、
  `SvgContent` の static（`SvgContent.MAX_EXPORT_PIXELS` など）は同じ値を指す別名として残す。
  テストが `SvgContent.XXX` を参照しているので、テストを変えずに済む
- Webview のモジュールから `svg_content.ts` を import しない。import すると、
  拡張機能側のコード（解析や描画）が Webview のバンドルに入る
- `DiagramDefine.WIRE_CLASS` は `src/render/render_define.ts` から直接 import してよい
  （このファイルは何も import していない）
- **`stateKey`** は HTML に JSON として置き、スクリプトが読む
  （例: `<script type="application/json" id="previewConfig">`）。
  既存の `toScriptLiteral()` の変換を必ず通す。3.4 の `</script>` のテストが通り続けること

### 5.4 モジュールの分け方（案）

| ファイル（名前は仮） | 役割 | 元の行 |
|---|---|---|
| `main.ts` | エントリ。設定と要素を取り、下の部品を組み立てる。ツールバーと要求の受信もここ | 494〜495、553〜565、1174〜1175 |
| `export_image.ts` | `rasterize`、画像の保存への応答、クリップボードへのコピー | 497〜551、566〜589、1145〜1172 |
| `view_state.ts` | 倍率・スクロール位置・表領域の高さを持ち、保存と復元をする | 591〜726 |
| `zoom.ts` | 倍率の変更（ホイール、ダブルクリック、`resetView`） | 1124〜1133、1177〜1195 |
| `splitter.ts` | 表領域の高さ変更 | 1197〜1228 |
| `toast.ts` | 通知 | 1135〜1143 |
| `wire_geometry.ts` | 線分の一覧の構築と最近点の計算 | 743〜815、825〜902 |
| `wire_hover.ts` | ホバーの状態、線の選択規則、クラスの付け外し、イベントの登録 | 817〜822、904〜1122 |
| 定数のファイル | 5.3 の定数 | — |

分けるときの決まりは次のとおり。

- **エントリ以外は、読み込んだだけでは何も実行しない。** 関数を返すだけにし、`main.ts` が呼ぶ。
  こうしておくと、部品をテストから直接 import できる
- **暗黙の共有をやめ、受け渡しを書く。** 3.3 の `scale` は `view_state.ts` が持ち、
  ほかは引数や関数として受け取る。倍率が変わったらホバーを再判定して保存する、
  といった連携は `main.ts` の組み立てに書く
- **状態を持つのは `view_state.ts` と `wire_hover.ts` だけ**にする

組み立ての例（名前と形は仮。実装時に決める）:

```ts
const view = createViewState(vscode, elements, config);        // 倍率と表の高さを持つ
const hover = createWireHover(elements, () => view.getScale()); // ホバーの状態はこの中だけ
createZoom(elements, view, { onChange: hover.update });
createSplitter(elements, view, { onResize: hover.update });
```

**線の選択規則を純関数として切り出すこと（`wire_selection.ts` のような形）は、今回は必須としない。**
`tracedDirection` などは `primaryWire` と `activeWireIds` を直接読み書きしているので、
純関数にするには状態の受け渡しを書き換えることになる。挙動を変えない移動とは性質が違う。
やる場合は段階を分ける（[13 章](#13-レビューで見てほしい点) の 6）。

### 5.5 CSS

スクリプトを出した後も、`getHtmlWrappedSvg()` には CSS の 164 行が残る。
CSS は文字列のまま、同じファイルの別メソッドか別ファイルの定数へ出す。
これで `getHtmlWrappedSvg()` は骨組みだけ（数十行）になる。

### 5.6 テスト

既存のテストのうち、変えてよいのは次の 3 種類だけとする。

1. **テスト用 Webview の読み込み部分。** `svg_content_runtime.test.ts` の `createWebview()`（101 行付近）が、
   `dist/webview.js` を読んで `getHtmlWrappedSvg()` へ渡すようにする。
   バンドルが無いときは、先にビルドするよう伝えるエラーにする。
   これにより、Webview のスクリプトに限っては、テストが webpack のバンドルを動かすようになる（1.4 の性質が変わる）
2. **スクリプトの文字列だけを見ているテスト（10 件）。** `svg_content.test.ts` の
   180・187・194・203・210・218・226・272・534・543 行で始まるテストは、
   HTML に `'wheel'` や `'const resetView ='` といった文字列があることだけを確かめている。
   スクリプトが HTML の生成から外れるので成り立たなくなる。
   **消す前に、同じ挙動を確かめる実行時テストがあることを 1 件ずつ確認し、無ければ足す**
3. **`getHtmlWrappedSvg()` の呼び出し。** 引数が増えるので、HTML だけを見るテストは空文字を渡す形に書き換える

部品単位のテストは、今回は足さなくてよい。既存の実行時テストが同じ挙動を確かめているためである。
新しい機能で必要になったときに足す。

足すテストは次のものである。

- 実際のバンドルに `</script` と `<!--` が含まれないこと（5.2）
- `PreviewManager` がスクリプトを読んで `getHtmlWrappedSvg()` へ渡すこと。読めないときにエラーを表示すること

`PreviewManager` の既存のテストは、実在しないパス（`/ext`）を拡張機能のルートとして生成している。
スクリプトの読み込みは、テストで差し替えられる形にする。

### 5.7 型

- `tsconfig.json` の `lib` に `DOM` を足す
- `acquireVsCodeApi` の型は、数行の宣言を手で書く（型定義のパッケージは入れない）
- 移した直後は `// @ts-nocheck` で型検査を止め、最後に外す（[7 章](#7-進め方) の段階 3）

---

## 6. 検討して採らなかった案

| 案 | 採らない理由 |
|---|---|
| 文字列のままファイルを分ける | 型検査が効かない、部品をテストできない、という困りごとが残る。後で TypeScript にすると、ファイルをもう一度動かすことになる |
| 外部ファイルとして読ませる（`asWebviewUri`） | 5.2 のとおり。根拠の 1 つは未計測 |
| 関数を TypeScript で書き、`Function.prototype.toString()` で埋め込む | ビルド設定は変わらないが、関数が外の変数を参照していないことを誰も保証しない。本番ビルドの圧縮で初めて壊れる形があり得る |
| ビルドで `.ts` を生成し、文字列として import する | `fs` で読まずに済み、`getHtmlWrappedSvg()` の引数も増えない。ただし生成物を `tsc`・webpack・lint・`watch` より先に作る順序の管理が要る |
| 何もしない | 次の機能でさらに膨らむ |

---

## 7. 進め方

段階ごとに、単独でコミットできる状態にする。各段階の終わりで `npm run pretest` と `npm run test:unit` を通す。

### 段階 1: 読み込み方だけ変える

- スクリプトを**そのまま** `src/webview/main.ts` へ移す（`// @ts-nocheck`）。
  テンプレート文字列のためのエスケープを元へ戻し、埋め込みの 9 か所を 5.3 の方法に替える。
  それ以外は書き換えない。スクリプト内のバックスラッシュは、`` \` `` が 8 か所と `\${` が 4 か所の計 12 か所だけである
- `webpack.config.js`、`tsconfig.json`、`package.json` を [8 章](#8-変わる設定と開発フロー) のとおり変える
- `PreviewManager` と `getHtmlWrappedSvg()`、テストを 5.6 のとおり変える

完了の条件:

- `npm run pretest` が通る
- `npm run test:unit` が通る。基準は 758 件。そこから消した文字列テストを引き、足したテストを加えた数になる
- `npm run build:prod` の後、`dist/webview.js` がある（[9 章](#9-確かめたことと確かめていないこと) の消える問題への確認）
- `npm run package-ext` で作った `.vsix` に `dist/webview.js` が入っている
- **利用者が F5 でプレビューを開き、動くことを見る**（開発環境からは実機を確認できない）

### 段階 2: 役割ごとに分ける

5.4 の単位へ、1 モジュールずつ移す。式や条件は書き換えない。テストは触らない。

### 段階 3: 型を付ける

`// @ts-nocheck` を外し、型を付ける。**ロジックは変えない。**
型を付けて初めて見つかった不具合は、黙って直さずに報告する（挙動を変えないという約束と衝突するため）。

完了の条件: `src/webview/` に `@ts-nocheck` と不要な `any` が残っていない。

### 段階 4: CSS を出す

5.5 のとおり。

### 段階 5: 文書を直す

- `.claude/CLAUDE.md`: アーキテクチャメモの「Webview HTML の生成場所」と「テスト実行の注意」
- `docs/records.md`: この判断（採った案、採らなかった案、理由）を記録する
- この文書: 役目を終えたら消すか、記録へ畳む（利用者が決める）
- README と CHANGELOG は更新しない（利用者から見える変化が無い）

---

## 8. 変わる設定と開発フロー

どれも事前確認が要る種類の変更である（1.5）。利用者は進め方そのものには同意している。

| ファイル | 変更 | 理由 |
|---|---|---|
| `webpack.config.js` | Webview 用の設定を追加（`name: 'webview'`、`target: 'web'`、入口 `src/webview/main.ts`、出力 `dist/webview.js`、`devtool: false`、`optimization.minimize: false`） | 5.1。圧縮しないのは、テストしたものに近いものを配布するため |
| `webpack.config.js` | 拡張機能側の `output.clean: true` を `clean: { keep: /^webview\.js$/ }` に | 本番ビルドで `webview.js` が消えるため（9 章） |
| `tsconfig.json` | `lib` に `DOM` を追加 | 5.7 |
| `package.json` | `test:unit` で、mocha の前に Webview のバンドルを作る（`webpack --config-name webview`） | テストが `dist/webview.js` を読むため |
| `.github/workflows/` | 変更なし | `npm test` の前に `compile` が走る |
| `eslint.config.mjs` | 変更なし | `src/**/*.ts` が対象なので、Webview のコードも lint される |
| `.vscodeignore` | 変更なし | `dist/` は除外されていない |

依存パッケージは追加しない。使うのは導入済みの `webpack`・`webpack-cli`・`ts-loader`・`typescript`・`jsdom` と、Node 標準の `fs` である。

`build:prod` は `--devtool hidden-source-map` をコマンドラインで渡している。見本で同じ指定を試したところ、
`webview.js` にソースマップを指すコメントは付かず、`dist/` に `webview.js.map` は残らなかった
（出力されなかったのか `clean` で消えたのかは見ていない）。`.map` は `.vscodeignore` で配布物から除かれるので、どちらでも配布物には影響しない。

---

## 9. 確かめたことと確かめていないこと

### 確かめたこと

リポジトリの外に小さな見本（2 ファイルの TypeScript と、拡張機能側・Webview 側の 2 設定）を作り、
**このプロジェクトに入っているパッケージだけ**で試した。実際のスクリプトを移したわけではない。

| 確かめたこと | 結果 |
|---|---|
| 追加の依存なしで Webview 用の TypeScript をまとめ、jsdom の HTML に埋め込んで動かせるか | できた（通常ビルド・本番ビルドとも） |
| 2 設定が同じ `dist/` へ出すとき、拡張機能側の `clean: true` はどう働くか | **本番ビルドでは `webview.js` が消えた**（2 設定の並び順を変えても同じ）。通常ビルドと `watch` では残った。設定どうしの完了の順で結果が変わるとみられる |
| `clean: { keep: /^webview\.js$/ }` で防げるか | 防げた（通常・本番とも）。古い不要なファイルは引き続き消える |
| Webview 側に `dependencies: ['extension']` を付けて順序を決めても防げるか | 防げた（通常・本番とも） |
| `--mode production` でも `optimization.minimize: false` が効くか | 効いた |
| 通常ビルドと本番ビルドで、Webview のバンドルは同じになるか | **ならない**。モジュールの包み方が違う（コードの中身は同じ）。`moduleIds` などの最適化の指定を固定すると、差はコメント 1 行だけになった |
| `webpack --config-name webview` で Webview だけを組めるか | 組めた |
| `build:prod` と同じ `--devtool hidden-source-map` を付けたとき、埋め込むバンドルにソースマップを指すコメントが付くか | 付かなかった |
| 既存のテストがスクリプトの内部（変数など）を直接読んでいないか | 読んでいない。`window.Image` などの差し替えだけで、まとめた後も同じように効く |
| 基準のテスト件数 | `npm run test:unit` で 758 件が通る |

### 確かめていないこと

- **VS Code の実機での表示。** 開発環境に GUI が無いため、確認は利用者に頼る
- **外部ファイルにしたときの表示のずれ**（5.2 の根拠）。起きるかどうかを測っていない
- **実際の約 740 行を移したときの挙動。** 見本は小さい
- **`watch` の挙動。** 見本では拡張機能側だけを再ビルドしても `webview.js` は残ったが、実際の構成では試していない
- **`tsc -p .` が今も DOM の型を見ているか。** `@types/jsdom` が `/// <reference lib="dom" />` を持つので
  見えているはずだが、確認はしていない。`lib` への追加は、これを明示するためでもある

---

## 10. リスクと備え

| リスク | 備え |
|---|---|
| 配布物に `dist/webview.js` が入らず、プレビューが動かない | `clean` の対策。段階 1 の完了条件で、本番ビルドと `.vsix` の中身を見る |
| 移す途中で挙動が変わる | 段階 1 は書き換えずに移すだけにする。758 件のテストを各段階で通す |
| テストの前にバンドルを作り忘れる | `test:unit` に組み込む。テスト側は、無ければ分かるエラーを出す |
| テストしたバンドルと配布するバンドルが違う | 圧縮しない。包み方の差を残すか、最適化の指定を固定するかはレビューで決める（13 章の 4） |
| 実機で初めて分かる問題 | 段階 1 の直後に利用者が確認する。問題があれば段階 2 へ進まない |
| 型を付ける段階でロジックに手が入る | 段階 3 の決まり（変えない、見つけたら報告） |
| 読めないスクリプトを黙って無視し、操作できないプレビューが出る | 読めないときはエラーを表示する。テストで確かめる |

---

## 11. 今回は対象外とする点

測定のついでに気付いた点である。どれも今回は触らない。その箇所に手を入れる機会があれば一緒に直す程度のものである。

- **描画が VS Code に直接触っている。** `src/render/render_main.ts` は色設定の検証に失敗すると、
  自分で警告を表示する（653・681・692・745 行）。描画の処理が VS Code の API に依存している
- **コマンドの登録が長い。** `src/hcp_controller.ts` の `registerCommands`（113 行）のうち、約半分が画像保存の処理である
- **循環参照が 1 つある。** `hcp_controller.ts`（23 行）が定数 `TIMEOUT` を `extension.ts` から読み、
  `extension.ts` は `hcp_controller.ts` を読んでいる。動作に支障は無い
- **設定ビューも HTML を文字列で持つ。** `src/provider/webview_settings.ts` は同じ作りだが、64 行なので分ける利点が無い
- **`svg_content.ts` に残る役割。** 分割の後も、データの保持・HTML の生成・表の HTML の生成が同じクラスにある
- **テストのファイルが大きい。** `svg_content_runtime.test.ts` は 1916 行ある。
  今回は安全網として動かさない。分けるなら分割が済んだ後にする
- **プレビューの HTML に Content-Security-Policy が無い。** 今回は変えない。
  後で入れる場合、埋め込みの方式なら nonce で対応できる

---

## 12. この後の予定

分割が済んだら、クリックで強調を固定する機能を足す。新しいモジュールとして足す想定である。
この文書の対象ではないが、分け方を考えるときの材料として書いておく。

利用者の要望:

1. クリックした線は、強調を続ける
2. その状態でほかの線にマウスを重ねたら、その線も強調する
3. 別の線をクリックしたら、最初の線の強調をやめ、次の線を強調する
4. 線以外の場所をクリックしたら、強調をやめる

まだ決めていない点:

- 固定中の線をもう一度クリックしたときに、解除するか
- ダブルクリック（ズームのリセット）で、固定が外れてよいか。1 回目のクリックが先に届く
- プレビューが再描画されたときに、固定を保つか。線の番号は描画時の連番なので、編集の後は別の線を指す恐れがある
- 固定とホバーの見た目を区別するか

固定の状態は、ホバーの判定（規則 1〜9）に影響させない。

---

## 13. レビューで見てほしい点

1. **埋め込みか、外部ファイルか**（5.2）。根拠の 1 つが未計測である。外部ファイルの利点を見落としていないか
2. **実行時に `dist/webview.js` を `fs` で読む方式**の妥当性。`.ts` を生成する案（6 章）のほうが良い事情はあるか
3. **`clean` の対策**は `keep` でよいか。出力先を分ける、`dependencies` で順序を決める、などのほうが良いか
4. **テストしたバンドルと配布するバンドルの差**をどこまで埋めるか。
   差を受け入れるか（拡張機能側のコードは今も、テストは `out/`、配布は圧縮したバンドルである）、
   最適化の指定を固定して差をコメント 1 行にするか
5. **`tsconfig.json` を 1 つのまま `DOM` を足す**ことの是非。
   拡張機能側のコードが誤って `document` などを使っても、型エラーにならなくなる（今も実質そうである可能性がある。9 章）。
   Webview 用に `tsconfig` を分けるほどの価値があるか
6. **モジュールの分け方**（5.4）。特に、線の選択規則を純関数として切り出すところまで今回やるべきか
7. **文字列だけを見ているテスト 10 件を消す**判断（5.6）
8. **段階の切り方と完了の条件**（7 章）に漏れが無いか
9. **対象外とした点**（11 章）のうち、今回一緒にやらないと後で困るものがあるか
