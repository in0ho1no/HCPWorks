[![License](https://img.shields.io/badge/license-MIT-green.svg)](https://github.com/in0ho1no/HCPWorks/blob/main/hcpworks/LICENSE)
[![VSCode Extension Test](https://github.com/in0ho1no/HCPWorks/actions/workflows/unittest.yml/badge.svg)](https://github.com/in0ho1no/HCPWorks/actions/workflows/unittest.yml)
[![Release](https://img.shields.io/github/v/release/in0ho1no/HCPWorks)](https://github.com/in0ho1no/HCPWorks/releases)
[![Known Vulnerabilities](https://snyk.io/test/github/in0ho1no/HCPWorks/badge.svg?targetFile=hcpworks/package.json)](https://snyk.io/test/github/in0ho1no/HCPWorks?targetFile=hcpworks/package.json)

# HCPWorks について

HCPWorks は、HCP チャート形式の .hcp ファイルを VS Code 上で扱いやすくする拡張機能です。
モジュール一覧からプレビューし、そのまま画像として保存できます。

## できること

- .hcp ファイル内の \module を一覧表示
- 選択したモジュールを横並びプレビュー
- プレビュー中のモジュールの元ファイルが書き換わると自動再描画（保存、Git の操作など）
- PNG / SVG / WebP / JPEG での画像保存
- チャートをクリップボードへコピー
- モジュールごとの表示状態（拡大率・スクロール位置・表領域の高さ）の記憶（プレビューを開いている間）
- マウスを重ねた接続線の強調表示（クリックで固定）
- 描画レベルの切り替え
- シンタックスハイライト、折り畳み、ファイルアイコン、括弧補完

## 使い方

1. .hcp ファイルを開きます。
1. エクスプローラーの HCP Module List からプレビューしたい \module を選びます。
1. プレビューはエディタ横に表示され、ファイルを保存すると自動更新されます。Git でブランチを切り替えたときなど、エディタの外でファイルが書き換わったときも、プレビューとモジュール一覧が更新されます。入力中の未保存の編集では更新されません。
1. 画像として保存したい場合は、プレビューパネルの保存ボタンを使います。
1. 表示レベルを変えたい場合は HCP Preview Level から数値を指定します。
1. プレビューは Ctrl + ホイールで拡大縮小できます。拡大したまま位置を見失った場合は、プレビュー上部のツールバーにある Reset View（またはチャート上のダブルクリック）で元の表示に戻せます。
1. 処理部とデータ部を結ぶ接続線にマウスを重ねると、その線が端から端まで太く表示されます。線が込み入っていても、どの処理とどのデータがつながっているかを追えます。同じ直線上に重なっている線はまとめて太くなります。保存・コピーする画像には反映されません。
1. 接続線をクリックすると、その線の強調が固定され、マウスを離しても太いまま残ります。別の線をクリックすると固定がその線へ移り、線の無い場所をクリックすると解除されます。固定している間も、マウスを重ねたほかの線は太くなります。ダブルクリック（ズームのリセット）では、固定は変わりません。ただし、固定した線以外の場所でダブルクリックすると、1 回目のクリックがいったん反映されるため、固定した線が一瞬細くなってから元に戻ります。拡大していないときも同じです。編集の保存やモジュールの切り替えでプレビューの内容が変わると、固定は解除されます。保存・コピーする画像には反映されません。
1. チャートを他のアプリケーションへ貼り付けたい場合は、ツールバーの Copy Image で PNG としてクリップボードへコピーできます。
1. 拡大率・スクロール位置・表領域の高さはモジュールごとに記憶されます。記憶が残るのは**プレビューパネルを開いている間**で、直近 20 モジュールまでが対象です。同じモジュールへ切り替え直すと復元されます。プレビューパネルを閉じると記憶は失われ、次に開いたときは初期状態から始まります。

![previewHCPCharts](https://raw.githubusercontent.com/in0ho1no/HCPWorks/main/hcpworks/resources/videos/previewHCPCharts.gif)
### 画像保存について

- PNG: 標準的な出力向け
- SVG: 拡大や再編集向け
- WebP: 軽量化向け
- JPEG: 写真向け。文字や細線はにじみやすい

PNG / WebP / JPEG は 2 倍解像度でラスタライズされます。ただし長辺が 8192 ピクセルを超える場合は、収まるように倍率を下げます。保存ファイル名は <fileName>_<moduleName>.<extension> です。
クリップボードへのコピーも同じ倍率で PNG を作ります。

## HCPチャートの記法

- インデント（タブまたは半角 4 文字）でレベルを表します
- 各表記は行頭のキーワード（\module など）で判別されます
- キーワードと後ろに続く文字列は半角スペースで区切ります。タブで区切ると記法として認識されません（タブはインデント専用です）
- `#` 以降は行末までコメントです。行頭に置けば行全体がコメントになります
- コメントにせず `#` を文字として使いたい場合は `\#` と記述します（`\` は出力されません）

```text
\module sampleModule
\kind 既存変更
\scope public
\data inputValue
\data result
\in inputValue
\mod 入力値を検証する
\out result
\return 正常終了
```

### レベル0に記載できる表記

| 表記 | 内容 | 注意点 |
| --- | --- | --- |
| \module | モジュールの開始 | モジュール名とセットで記載します |
| \kind | モジュールの変更種別 | \module から \table までの間に記載します。Name の下に kind: 値 として表示され、画像出力にも含まれます |
| \scope | モジュールの公開種別 | \module から \table までの間に記載します。Name の下に scope: 値 として表示され、画像出力にも含まれます |
| \table | 補足表 | \module から \data の間に記載します。CSV 形式で扱われ、\table タイトル でキャプションを付けられます。表自体は画像出力に含まれません |

### レベル0以上に記載できる表記

| 表記 | 内容 | 注意点 |
| --- | --- | --- |
| \data | データ定義 | 同名が重複した場合は最初に定義されたものを優先します。\data (補足) の形式で補足表示も可能です |
| \fork | 条件分岐 | - |
| \true | 分岐（真） | \fork 配下で使用します |
| \false | 分岐（偽） | \fork 配下で使用します |
| \branch | 真偽以外の分岐 | - |
| \repeat | 繰り返し | - |
| \mod | 処理内容 | 処理ステップの主記述です |
| \return | 処理の終了 | - |

### レベル0以上に追加できる表記

| 表記 | 内容 | 注意点 |
| --- | --- | --- |
| \in | 入力データ | 最小レベルではモジュール入力、それ以外は処理入力として扱います |
| \out | 出力データ | 最小レベルではモジュール出力、それ以外は処理出力として扱います |
| \drop | 読み捨てる出力 | \out と同様に記載しますが、データ部と接続せず描画もしません |

\data と \in / \out のデータ名照合では、<ins> / <del> の装飾タグ有無を区別しません。

### 補足情報の記法

行全体を (...) または （...） で囲むと、補足情報としてグレーの斜体で表示されます。

- 行内容をトリミングしたとき、先頭が ( または （、末尾が ) または ） である場合に適用されます
- 処理部では図形の代わりに通過垂直線として描画され、前後の流れ線を維持します
- データ部では \data (補足) の形式で補足テキストを表示できます

### 文字列装飾

行中の文字列は以下のタグで装飾できます。\mod 行や \table セル内でも使用できます。

| 記法 | 内容 | 注意点 |
| --- | --- | --- |
| \<del>...\</del> | 見え消し | 取り消し線 + ピンク系背景で表示します |
| \<ins>...\</ins> | 追加・変更 | 緑系背景で表示します |

タグは対で使います。入れ子・別タグ混入・不正な開閉は記法エラーとして扱われます。

## 設定

VS Code の設定で HCPWorks を検索すると、次の項目を変更できます。

| 設定キー | 説明 |
| --- | --- |
| hcpworks.SvgBgColor | プレビューと画像出力の背景色 |
| hcpworks.WireColorTable | ワイヤー色の一覧 |
| hcpworks.headerDisplay.showName | Name 表示の有無 |
| hcpworks.headerDisplay.showScope | scope 表示の有無 |
| hcpworks.headerDisplay.showKind | kind 表示の有無 |

## 補助機能

- .hcp 向けシンタックスハイライト
- \module と \table の折り畳み
- .hcp ファイル専用アイコン
- 括弧やクォートの自動補完

## リリース前の一括チェック

リポジトリのルートで、次のコマンドを実行します。

```bash
bash ./39_release_check.sh
```

[39_release_check.sh](https://github.com/in0ho1no/HCPWorks/blob/main/39_release_check.sh) は、既存のスクリプトを変更せずに次の順で実行します。

1. [20_check_vulnerabilities.sh](https://github.com/in0ho1no/HCPWorks/blob/main/20_check_vulnerabilities.sh)
1. [21_update.sh](https://github.com/in0ho1no/HCPWorks/blob/main/21_update.sh)
1. [22_check_overrides.sh](https://github.com/in0ho1no/HCPWorks/blob/main/22_check_overrides.sh)
1. [30_pre-test.sh](https://github.com/in0ho1no/HCPWorks/blob/main/30_pre-test.sh)
1. [31_test.sh](https://github.com/in0ho1no/HCPWorks/blob/main/31_test.sh)
1. [32_build.sh](https://github.com/in0ho1no/HCPWorks/blob/main/32_build.sh)

途中のスクリプトが失敗した場合は、その終了コードで停止します。脆弱性チェックの修正確認は従来どおり表示され、修正をスキップした場合の動作も既存スクリプトに従います。依存関係やロックファイルが更新される場合があるため、実行後に差分を確認してください。

## 既知の問題

既知の問題は、[GitHub の issue](https://github.com/in0ho1no/HCPWorks/issues) を参照してください。

## リリースノート

[CHANGELOG](https://github.com/in0ho1no/HCPWorks/blob/main/hcpworks/CHANGELOG.md) を参照してください。
