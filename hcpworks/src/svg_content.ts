import { TableData } from './parse/file_parse';
import { DiagramDefine } from './render/render_define';
import { SvgFigureDefine } from './render/svg_figure_define';
import { SvgFigureText } from './render/svg_figure_text';

/**
 * SVGコンテンツを管理する
 *
 * このクラスはSVG要素の名前、変換元のテキスト、変換後のSVGを管理します。
 */
export class SvgContent {
  /**
   * ラスタライズ後の画像の長辺の上限(ピクセル)
   *
   * Canvasには寸法の上限があり、超えると例外を投げないまま空の画像が出力される。
   * 上限値はブラウザ・GPUに依存するため、広く安全とされる値を採用する。
   */
  public static readonly MAX_EXPORT_PIXELS = 8192;

  /**
   * 表示状態を保持するモジュールの上限件数
   *
   * Webviewの状態はパネルが生きている間ずっと残るため、上限が無いと際限なく増える。
   * 超えた分は最後に見たものから遠い順に捨てる。
   */
  public static readonly MAX_STATE_ENTRIES = 20;

  /**
   * 表示状態の保存を間引く間隔(ミリ秒)
   *
   * スクロールとズームは1操作で何度もイベントが飛ぶため、そのたびに保存すると頻度が高すぎる。
   */
  public static readonly SAVE_DEBOUNCE_MS = 200;

  /**
   * ホバー強調中の接続線に付けるクラス名
   */
  public static readonly WIRE_ACTIVE_CLASS = 'hcp-wire-active';

  /**
   * 接続線をホバー対象とみなす距離(画面上のピクセル)
   *
   * 狙いやすさは画面上の距離で決まるため、拡大率に関わらず画面ピクセルで持つ。
   * 平行な接続線の最小間隔(10)の半分より小さくし、隣の線と取り合わないようにする。
   */
  public static readonly WIRE_HOVER_TOLERANCE_PX = 4;

  /**
   * 接続線をホバー対象とみなす距離の下限(SVG座標)
   *
   * 拡大すると画面ピクセル基準の距離はSVG座標では小さくなり、
   * 強調して太くなった線の上に居るのに対象から外れてしまう。
   *
   * 強調中の線は幅3で、端は角キャップ(square)にしている。
   * 線の脇は線から1.5までだが、角の外側の先端は端点から 1.5×√2 ≒ 2.12 まで塗られる。
   * これを覆い、ポインタの位置が整数ピクセルに丸められる分の余裕を足した値にしている。
   */
  public static readonly WIRE_HOVER_MIN_TOLERANCE = 2.5;

  /**
   * 接続線の上にポインタが乗っているとみなす距離(画面上のピクセル)
   *
   * なぞっている線の角を曲がったかどうかの判定に使う。
   * 線の真上と、そこから1ピクセルずれた位置までを「乗っている」とする。
   * ポインタの位置は整数ピクセルに丸められるため、その分を見込んで1.5にしている。
   */
  public static readonly WIRE_HOVER_ON_LINE_PX = 1.5;

  private _name: string;
  private _sourcePath: string;
  private _textContent: string[];
  private _svgContent: string;
  private _tables: TableData[];

  /**
   * SvgContentクラスの新しいインスタンスを作成する
   */
  constructor() {
    this._name = "";
    this._sourcePath = "";
    this._textContent = [];
    this._svgContent = "";
    this._tables = [];
  }

  /**
   * SVG要素の名前を設定する
   * 
   * @param name - 設定する名前
   * @returns このインスタンスへの参照（メソッドチェーン用）
   */
  setName(name: string): SvgContent {
    this._name = name;
    return this;
  }

  /**
   * SVG要素の名前を取得する
   *
   * @returns SVG要素の名前
   */
  getName(): string {
    return this._name;
  }

  /**
   * 変換元hcpファイルのパスを設定する
   *
   * @param sourcePath - 変換元ファイルのフルパス
   * @returns このインスタンスへの参照（メソッドチェーン用）
   */
  setSourcePath(sourcePath: string): SvgContent {
    this._sourcePath = sourcePath;
    return this;
  }

  /**
   * 変換元hcpファイルのパスを取得する
   *
   * @returns 変換元ファイルのフルパス。未設定なら空文字
   */
  getSourcePath(): string {
    return this._sourcePath;
  }

  /**
   * SVG要素の変換元となるテキストを設定する
   * 
   * @param sourceTexts - 設定するテキストコンテンツの配列
   * @returns このインスタンスへの参照（メソッドチェーン用）
   */
  setTextContent(sourceTexts: string[]): SvgContent {
    this._textContent = sourceTexts;
    return this;
  }

  /**
   * SVG要素の変換元となるテキストを取得する
   *
   * @returns テキストコンテンツの配列
   */
  getTextContent(): string[] {
    return this._textContent;
  }

  /**
   * 表データを設定する
   *
   * @param tables - 設定する表データの配列
   * @returns このインスタンスへの参照（メソッドチェーン用）
   */
  setTables(tables: TableData[]): SvgContent {
    this._tables = tables;
    return this;
  }

  /**
   * 表データを取得する
   *
   * @returns 表データの配列
   */
  getTables(): TableData[] {
    return this._tables;
  }

  /**
   * 表示状態を保存する際のキーを組み立てる
   *
   * Webviewの状態はパネル単位で保持されるが、パネルはモジュールを切り替えても使い回される。
   * パネル単位のまま保存すると、別のモジュールへ切り替えたときに
   * 前のモジュールの倍率やスクロール位置がそのまま適用されてしまう。
   *
   * @returns 元ファイルパスとモジュール名から作ったキー
   */
  getStateKey(): string {
    return `${this._sourcePath}\n${this._name}`;
  }

  /**
   * 値を `<script>` 内へ安全に埋め込めるJSONリテラルへ変換する
   *
   * `JSON.stringify()` は `<` をエスケープしないため、そのまま埋め込むと
   * モジュール名やファイルパスに `</script>` を含めるだけでスクリプトを抜け出せる。
   * `.hcp` ファイルの内容は利用者が書くとは限らないため、任意のコードが動く経路になる。
   *
   * @param value - 埋め込む値
   * @returns スクリプト内へそのまま置けるJSON文字列
   */
  private toScriptLiteral(value: unknown): string {
    return JSON.stringify(value)
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      // 行区切り文字。古いJavaScriptパーサでは文字列リテラル中に置けない
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  }

  /**
   * HTMLとして安全に埋め込めるよう文字列をエスケープする
   *
   * @param text - エスケープ対象の文字列
   * @returns エスケープ済みの文字列
   */
  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /**
   * セル内の文字列断片を装飾タグを反映したHTMLへ変換する
   *
   * @param part - `<br>`で分割済みのセル文字列
   * @returns 装飾とエスケープを反映したHTML文字列
   */
  private renderDecoratedCellPart(part: string): string {
    if (!SvgFigureText.hasDecorationTag(part)) {
      return this.escapeHtml(part);
    }

    const { segments, error } = SvgFigureText.parseDecorationSegments(part);
    if (error) {
      return `<span class="hcp-deco-error">${this.escapeHtml(part)}</span>`;
    }

    return segments.map((segment) => {
      const escapedText = this.escapeHtml(segment.text);
      if (segment.deco === 'del') {
        return `<del class="hcp-deco-del">${escapedText}</del>`;
      }
      if (segment.deco === 'ins') {
        return `<ins class="hcp-deco-ins">${escapedText}</ins>`;
      }
      return escapedText;
    }).join("");
  }

  /**
   * セルの文字列をHTMLへ変換する
   *
    * `<br>`(`<br/>` `<br />` 等)と装飾タグ(`<del>`/`<ins>`)を反映し、
    * それ以外はエスケープする。
   * セル内の改行はExcelへ「書式あり貼り付け」した際にセル内改行として扱われる。
   *
   * @param cell - セルの文字列
   * @returns 改行を反映したHTML文字列
   */
  private renderCellContent(cell: string): string {
    return cell
      .split(/<br\s*\/?>/i)
      .map(part => this.renderDecoratedCellPart(part))
      .join("<br>");
  }

  /**
   * 保持している表データをHTMLの表へ変換する
   *
   * 先頭行をヘッダー(th)、残りをデータ行(td)として描画する。
   *
   * @returns 表のHTML文字列(表が無ければ空文字)
   */
  private getTablesHtml(): string {
    const tablesHtml = this._tables.map(table => {
      const captionHtml = table.caption
        ? `<caption>${this.escapeHtml(table.caption)}</caption>`
        : "";

      const rowsHtml = table.rows.map((row, rowIndex) => {
        const tag = rowIndex === 0 ? "th" : "td";
        const cellsHtml = row.cells.map((cell, cellIndex) => {
          let content = this.renderCellContent(cell);

          // 先頭列のみ、階層(depth)に応じて全角スペースで字下げする
          // CSSではなく実文字にすることで、Excelへ書式あり貼り付けしても字下げが残る
          if (cellIndex === 0 && row.depth > 0) {
            content = "　".repeat(row.depth) + content;
          }
          return `<${tag}>${content}</${tag}>`;
        }).join("");
        return `<tr>${cellsHtml}</tr>`;
      }).join("");

      return `<table class="hcp-table">${captionHtml}${rowsHtml}</table>`;
    }).join("");

    return tablesHtml;
  }

  /**
   * HTMLコンテンツを取得する
   * 
   * @returns HTMLコンテンツ
   */
  getHtmlWrappedSvg(): string {
    const hasTables = this._tables.length > 0;
    const hiddenStyle = 'display:none';

    return `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>HCP Preview</title>
        <style>
          body {
            margin: 0;
            padding: 0;
            overflow: hidden;
            height: 100vh;
            display: flex;
            flex-direction: column;
          }

          /* ツールバーは #svgContainer の外に置くこと。
             エクスポートは #svgContainer 内のSVGを直列化する方式のため、
             外にある限り出力画像へ写り込まない */
          .preview-toolbar {
            flex: none;
            display: flex;
            align-items: center;
            gap: 4px;
            padding: 4px 6px;
            border-bottom: 1px solid var(--vscode-panel-border, rgba(128, 128, 128, 0.35));
          }

          .toolbar-button {
            font-family: inherit;
            font-size: 12px;
            line-height: 18px;
            padding: 1px 10px;
            border: none;
            border-radius: 2px;
            cursor: pointer;
            color: var(--vscode-button-secondaryForeground, var(--vscode-foreground, #ccc));
            background-color: var(--vscode-button-secondaryBackground, rgba(128, 128, 128, 0.25));
          }

          .toolbar-button:hover {
            background-color: var(--vscode-button-secondaryHoverBackground, rgba(128, 128, 128, 0.4));
          }

          .toolbar-button:focus-visible {
            outline: 1px solid var(--vscode-focusBorder, #0078d4);
            outline-offset: 1px;
          }

          /* 操作の成否を伝える一時表示。クリップボード書き込みは失敗しうるため、
             無反応に見えないよう Webview 内で完結して通知する */
          .preview-toast {
            position: fixed;
            left: 50%;
            bottom: 16px;
            transform: translateX(-50%);
            max-width: 90%;
            padding: 4px 12px;
            font-size: 12px;
            border-radius: 4px;
            pointer-events: none;
            z-index: 10;
            color: var(--vscode-notifications-foreground, var(--vscode-foreground, #ccc));
            background-color: var(--vscode-notifications-background, var(--vscode-editor-background, #252526));
            border: 1px solid var(--vscode-notifications-border, rgba(128, 128, 128, 0.35));
          }

          .preview-toast[hidden] {
            display: none;
          }

          .split-container {
            display: flex;
            flex-direction: column;
            flex: 1;
            min-height: 0;
            width: 100%;
          }

          .table-pane {
            flex: 0 0 40%;
            min-height: 60px;
            max-height: 85%;
            overflow: auto;
          }

          .splitter {
            flex: none;
            height: 5px;
            cursor: row-resize;
            background-color: var(--vscode-sash-hoverBorder, #888);
            opacity: 0.4;
            transition: opacity 0.15s;
          }

          .splitter:hover {
            opacity: 1;
          }

          .svg-pane {
            flex: 1;
            min-height: 60px;
            overflow: auto;
          }

          .svg-container {
            display: inline-block;
            min-width: min-content;
            transform-origin: 0 0;
          }

          svg {
            display: block;
          }

          /* 接続線のホバー強調
             エクスポートは #svgContainer 内のSVGだけを直列化して画像化するため、
             ここのスタイルは出力画像へ反映されない。
             太さや端の形を変えるときは WIRE_HOVER_MIN_TOLERANCE も見直すこと */
          .${SvgContent.WIRE_ACTIVE_CLASS} line,
          .${SvgContent.WIRE_ACTIVE_CLASS} path {
            stroke-width: 3;
            stroke-linecap: square;
          }

          .hcp-tables {
            padding: 8px;
          }

          .hcp-table {
            border-collapse: collapse;
            margin: 0 0 12px 0;
          }

          .hcp-table caption {
            text-align: left;
            font-weight: bold;
            padding: 4px 0;
          }

          .hcp-table th,
          .hcp-table td {
            border: 1px solid currentColor;
            padding: 4px 10px;
            text-align: left;
            white-space: nowrap;
          }

          .hcp-table th {
            font-weight: bold;
          }

          .hcp-table .hcp-deco-del {
            background-color: ${SvgFigureDefine.STRIKE_BG_COLOR};
            color: #1f1f1f;
            text-decoration: line-through;
            text-decoration-color: #1f1f1f;
          }

          .hcp-table .hcp-deco-ins {
            background-color: ${SvgFigureDefine.INSERT_BG_COLOR};
            color: #1f1f1f;
            text-decoration: none;
          }

          .hcp-table .hcp-deco-error {
            background-color: ${SvgFigureDefine.DECORATION_ERROR_BG_COLOR};
            color: #1f1f1f;
          }
        </style>
      </head>
      <body>
      <div class="preview-toolbar" id="previewToolbar">
        <button type="button" class="toolbar-button" id="resetViewButton" title="Reset the zoom and scroll position">Reset View</button>
        <button type="button" class="toolbar-button" id="copyImageButton" title="Copy the chart to the clipboard as a PNG image">Copy Image</button>
      </div>
      <div class="preview-toast" id="previewToast" role="status" aria-live="polite" hidden></div>
      <div class="split-container">
        <div class="table-pane" id="tablePane" style="${hasTables ? '' : hiddenStyle}">
          <div class="hcp-tables">
            ${this.getTablesHtml()}
          </div>
        </div>
        <div class="splitter" id="splitter" style="${hasTables ? '' : hiddenStyle}"></div>
        <div class="svg-pane" id="svgPane">
          <div class="svg-container" id="svgContainer">
            ${this._svgContent}
          </div>
        </div>
      </div>

      <script>
        // 拡張機能との通信用API
        const vscode = acquireVsCodeApi();

        /**
         * 表示中のチャートをCanvasへラスタライズする
         *
         * 画像保存とクリップボードへのコピーで同じ倍率計算を共有するため、
         * 「Canvasを作るところまで」を切り出してある。
         * 出力形式の違いは呼び出し側が描画済みCanvasから作る。
         *
         * @param onSuccess - 描画済みCanvasを受け取る関数
         * @param onError - 失敗理由(文字列)を受け取る関数
         */
        const rasterize = (onSuccess, onError) => {
          try {
            const svgElement = document.querySelector('#svgContainer svg');
            if (!svgElement) {
              onError('SVG element not found.');
              return;
            }

            // SVGを文字列化してdata URL化する
            const svgString = new XMLSerializer().serializeToString(svgElement);
            const svgDataUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgString);

            // SVGのwidth/heightを取得する
            const width = svgElement.width.baseVal.value || svgElement.viewBox.baseVal.width;
            const height = svgElement.height.baseVal.value || svgElement.viewBox.baseVal.height;

            // 粗さを抑えるため2倍解像度でラスタライズする
            // ただしCanvasには寸法の上限があり、超えると例外も出ないまま空の画像になる。
            // 長辺が上限を超える場合は倍率を下げ、等倍でも超えるなら縮小する
            const maxPixels = ${SvgContent.MAX_EXPORT_PIXELS};
            const longerSide = Math.max(width, height);
            const scale = longerSide > 0 ? Math.min(2, maxPixels / longerSide) : 2;

            const image = new Image();
            image.onload = () => {
              try {
                const canvas = document.createElement('canvas');
                // canvas.width は整数へ切り捨てられるため、描画側と食い違わないよう丸めた値を使う
                canvas.width = Math.max(1, Math.round(width * scale));
                canvas.height = Math.max(1, Math.round(height * scale));
                const ctx = canvas.getContext('2d');
                ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
                onSuccess(canvas);
              } catch (err) {
                onError(String(err));
              }
            };
            image.onerror = () => {
              onError('Failed to load SVG image.');
            };
            image.src = svgDataUrl;
          } catch (err) {
            onError(String(err));
          }
        };

        // 拡張機能からの要求を受け付ける
        window.addEventListener('message', (event) => {
          const message = event.data;
          if (!message) {
            return;
          }

          // 表示状態を初期化して全体を見渡せる状態へ戻す
          if (message.command === 'resetView') {
            resetView();
            return;
          }

          if (message.command !== 'exportImage') {
            return;
          }

          const requestId = message.requestId;

          // 形式に応じたMIMEタイプを決定する(未知の形式はPNG扱い)
          const mimeMap = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
          const mime = mimeMap[message.format] || 'image/png';

          rasterize(
            (canvas) => {
              try {
                const dataUrl = canvas.toDataURL(mime);
                vscode.postMessage({ command: 'exportImageResult', requestId, dataUrl });
              } catch (err) {
                vscode.postMessage({ command: 'exportImageResult', requestId, error: String(err) });
              }
            },
            (error) => {
              vscode.postMessage({ command: 'exportImageResult', requestId, error });
            }
          );
        });

        // 初期ズームレベル
        let scale = 1;
        // 最小・最大ズームレベル
        const minScale = 0.1;
        const maxScale = 10;
        // スケーリング速度
        const scaleSpeed = 0.1;

        // テーブルペインの高さの下限(ピクセル)と、ウィンドウ高さに対する上限の割合
        // CSSの min-height / max-height と揃えること
        const minPaneHeight = 60;
        const maxPaneHeightRatio = 0.85;

        // 表示状態の保存キー。パネルは使い回されるためモジュール単位で分ける
        const stateKey = ${this.toScriptLiteral(this.getStateKey())};
        const maxStateEntries = ${SvgContent.MAX_STATE_ENTRIES};
        const saveDebounceMs = ${SvgContent.SAVE_DEBOUNCE_MS};

        const container = document.getElementById('svgContainer');
        const svgPane = document.getElementById('svgPane');
        const tablePane = document.getElementById('tablePane');

        // ドラッグで指定されたテーブルペインの高さ(未指定ならCSSの既定に任せる)
        let tablePaneHeight = null;

        const restoreScrollPosition = (element, position) => {
          if (!element || !position) { return; }
          element.scrollLeft = position.left || 0;
          element.scrollTop = position.top || 0;
        };

        const getScrollPosition = (element) => ({
          left: element ? element.scrollLeft : 0,
          top: element ? element.scrollTop : 0,
        });

        /**
         * 数値として妥当なら範囲へ収めて返す
         *
         * 保存値はウィンドウの大きさが変わった後でも読み出されるため、
         * そのまま適用すると画面を占有したり、操作不能な倍率になったりする。
         *
         * @returns 範囲へ収めた数値。数値として解釈できなければ null
         */
        const clampNumber = (value, min, max) => {
          const number = Number(value);
          if (!Number.isFinite(number)) { return null; }
          return Math.min(max, Math.max(min, number));
        };

        /** 保存済みの表示状態を配列として取り出す(未保存や壊れていれば空配列) */
        const loadStateEntries = () => {
          const stored = vscode.getState();
          return stored && Array.isArray(stored.entries) ? stored.entries : [];
        };

        // 間引き待ちの保存を保持するタイマー
        let saveTimer = 0;

        /** 表示中のモジュールの表示状態を、間引かずにその場で保存する */
        const savePreviewStateNow = () => {
          // 間引き待ちが残っていると同じ内容をもう一度書くことになるため取り消す
          clearTimeout(saveTimer);
          saveTimer = 0;

          // 同じキーの記録を除いてから先頭へ入れ直し、上限を超えた古い分を捨てる
          const entries = loadStateEntries().filter((entry) => entry && entry.key !== stateKey);
          entries.unshift({
            key: stateKey,
            scale,
            tablePaneHeight,
            scroll: {
              svgPane: getScrollPosition(svgPane),
              tablePane: getScrollPosition(tablePane),
            },
          });
          vscode.setState({ entries: entries.slice(0, maxStateEntries) });
        };

        // スクロールとズームは1操作で何度もイベントが飛ぶため、保存を間引く
        // 単発の操作(リセット・ドラッグ完了・破棄前)は savePreviewStateNow を直接呼ぶこと
        const savePreviewState = () => {
          clearTimeout(saveTimer);
          saveTimer = setTimeout(savePreviewStateNow, saveDebounceMs);
        };

        const previousState = loadStateEntries().find((entry) => entry && entry.key === stateKey) || {};

        // 倍率は保存時と同じ範囲へ収める。解釈できない値は等倍として扱う
        scale = clampNumber(previousState.scale, minScale, maxScale) ?? 1;
        if (scale !== 1) {
          container.style.transform = \`scale(\${scale})\`;
        }

        // ペイン高さは絶対ピクセルで保存されるため、ウィンドウが当時より小さいと収まらない
        if (tablePane && previousState.tablePaneHeight != null) {
          const paneLimit = Math.max(minPaneHeight, window.innerHeight * maxPaneHeightRatio);
          tablePaneHeight = clampNumber(previousState.tablePaneHeight, minPaneHeight, paneLimit);
          if (tablePaneHeight !== null) {
            tablePane.style.flex = \`0 0 \${tablePaneHeight}px\`;
          }
        }

        requestAnimationFrame(() => {
          restoreScrollPosition(svgPane, previousState.scroll && previousState.scroll.svgPane);
          restoreScrollPosition(tablePane, previousState.scroll && previousState.scroll.tablePane);
        });

        svgPane.addEventListener('scroll', savePreviewState);
        if (tablePane) {
          tablePane.addEventListener('scroll', savePreviewState);
        }
        // 間引き待ちのまま破棄・非表示になると保存が実行されないため、その場で書き出す
        // プレビューの更新やモジュールの切り替えはHTMLごと差し替わるので、ここが最後の機会になる
        window.addEventListener('beforeunload', savePreviewStateNow);
        window.addEventListener('pagehide', savePreviewStateNow);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'hidden') {
            savePreviewStateNow();
          }
        });

        // フォーカスが外れた時点、ポインタがプレビューから出た時点でも書き出す
        //
        // getState()は「iframe生成時のスナップショット」を返すため、差し替え後のページは
        // 旧ページの遅れた保存を読み取れない。切り替えより前に確定させる機会を増やす。
        //
        // blurだけでは足りない。パネルは preserveFocus: true で開くため、
        // ホイール操作だけではフォーカスが移らず、blurが一度も発火しないことがある。
        // マウスでモジュールを切り替える経路は pointerleave で拾える。
        //
        // なお自動再描画のようにフォーカスもポインタも動かない経路は残る。
        // 追い越しを完全に無くすには状態の所有を拡張機能ホストへ移す必要があり、
        // ここまではあくまで競合を減らすための best-effort
        window.addEventListener('blur', savePreviewStateNow);
        document.documentElement.addEventListener('pointerleave', savePreviewStateNow);

        // 接続線のホバー強調
        //
        // 線に当たり判定用の要素を重ねる方式は採らない。線が多い図では水平線が垂直線を
        // 何度も横切るため、当たり判定を太くするほど交差部で別の線に奪われる。
        // 代わりにポインタ位置から各線分までの距離を計算し、最も近い線を選ぶ。
        const wireClass = '${DiagramDefine.WIRE_CLASS}';
        const wireActiveClass = '${SvgContent.WIRE_ACTIVE_CLASS}';
        const wireHoverTolerancePx = ${SvgContent.WIRE_HOVER_TOLERANCE_PX};
        const wireHoverMinTolerance = ${SvgContent.WIRE_HOVER_MIN_TOLERANCE};
        const wireHoverOnLinePx = ${SvgContent.WIRE_HOVER_ON_LINE_PX};

        // 交差部を跨ぐ弧を折れ線にするときの分割数
        // 弧と折れ線のずれは、許容距離の下限に対して十分小さい(半径4の弧で0.04未満)
        const wireJumpArcDivisions = 12;

        const chartSvg = container.querySelector('svg');

        // 接続線を形作る線分の一覧(SVG座標)。座標はレンダラが属性へ書き出している。
        // 水平線・垂直線のほか、交差部を跨ぐ弧を折れ線にしたものを含む。
        // 弧の折れ線は、それが属する水平線と同じ「水平」の向きとして扱う。
        //
        // drawn が false のものは、弧の下を通る直線である。水平線は弧で上を通るため
        // そこには描かれておらず、見えているのは跨がれる側の垂直線だけになる。
        // この直線は、その線をすでになぞっている間だけ使う(弧に沿わず真っ直ぐ通り抜けるため)。
        // 新しく線を選ぶときにも使うと、垂直線へ置いたポインタが水平線を選んでしまう。
        //
        // line は、その線分が載っている直線の位置(水平ならY、垂直ならX)。弧も元の直線の値を持つ。
        // arc は、弧を折れ線にしたものかどうか
        const wirePieces = [];
        // 線の番号 → その線に属するグループ要素の配列
        const wireGroups = new Map();
        const parseNumbers = (text) => text.split(',').map(Number);

        container.querySelectorAll('.' + wireClass).forEach((group) => {
          const wireId = group.getAttribute('data-wire');
          const numbers = parseNumbers(group.getAttribute('data-seg') || '');
          if (wireId === null || numbers.length !== 4 || !numbers.every(Number.isFinite)) {
            return;
          }

          const [startX, startY, endX, endY] = numbers;
          const horizontal = startY === endY;
          const line = horizontal ? startY : startX;
          const addPiece = (ax, ay, bx, by, drawn, arc = false) => {
            wirePieces.push({ wireId, horizontal, drawn, arc, line, ax, ay, bx, by });
          };

          const jumps = (group.getAttribute('data-jumps') || '').split(';')
            .map(parseNumbers)
            .filter((jump) => jump.length === 3 && jump.every(Number.isFinite))
            .sort((a, b) => a[0] - b[0]);
          if (jumps.length === 0) {
            addPiece(startX, startY, endX, endY, true);
          }

          // 弧を持つ水平線は、描かれている平らな区間・弧・弧の下の直線に分ける。
          // 弧は直線から離れて描かれるため、直線までの距離だけでは弧の上に居ても拾えない
          let flatStartX = Math.min(startX, endX);
          jumps.forEach(([jumpStartX, jumpEndX, height]) => {
            if (flatStartX < jumpStartX) {
              addPiece(flatStartX, startY, jumpStartX, startY, true);
            }
            addPiece(jumpStartX, startY, jumpEndX, startY, false);

            const centerX = (jumpStartX + jumpEndX) / 2;
            const radiusX = (jumpEndX - jumpStartX) / 2;
            let fromX = jumpStartX;
            let fromY = startY;
            for (let step = 1; step <= wireJumpArcDivisions; step++) {
              const angle = Math.PI * (1 - step / wireJumpArcDivisions);
              const toX = centerX + radiusX * Math.cos(angle);
              const toY = startY - height * Math.sin(angle);
              addPiece(fromX, fromY, toX, toY, true, true);
              fromX = toX;
              fromY = toY;
            }
            flatStartX = jumpEndX;
          });
          if (jumps.length > 0 && flatStartX < Math.max(startX, endX)) {
            addPiece(flatStartX, startY, Math.max(startX, endX), startY, true);
          }

          if (!wireGroups.has(wireId)) {
            wireGroups.set(wireId, []);
          }
          wireGroups.get(wireId).push(group);
        });

        // 強調の基準にしている線と、その線をなぞっている向き
        let primaryWire = null;
        // 強調中の線の番号
        let activeWireIds = [];
        // 直近のポインタ位置(クライアント座標)
        // スクロールやズームではポインタが動かないまま図だけが動くため、再判定に使う
        let lastPointer = null;

        /** 線分の上で、指定位置に最も近い点を求める */
        const closestPointOn = (piece, x, y) => {
          // 水平線と垂直線は、座標を線分の範囲へ収めるだけで求まる。
          // 計算誤差が入らないので、同じ直線上に重なる線同士で距離が厳密に一致する
          if (piece.ax === piece.bx || piece.ay === piece.by) {
            return {
              px: Math.min(Math.max(piece.ax, piece.bx), Math.max(Math.min(piece.ax, piece.bx), x)),
              py: Math.min(Math.max(piece.ay, piece.by), Math.max(Math.min(piece.ay, piece.by), y)),
            };
          }

          const dx = piece.bx - piece.ax;
          const dy = piece.by - piece.ay;
          const ratio = ((x - piece.ax) * dx + (y - piece.ay) * dy) / (dx * dx + dy * dy);
          const clamped = Math.min(1, Math.max(0, ratio));
          return { px: piece.ax + clamped * dx, py: piece.ay + clamped * dy };
        };

        /**
         * 線ごとに、ポインタから最も近い点を向き別に求める
         *
         * @returns 線の番号 → 次の最近点の組。該当する部分を持たない線では null
         *   - horizontal: 水平な部分(弧の下の直線を含む)
         *   - drawnHorizontal: 水平な部分のうち、描かれているもの(弧を含む)
         *   - straightHorizontal: 水平な部分のうち、直線として描かれているもの(弧を除く)
         *   - vertical: 垂直な部分
         */
        const nearestPointsByWire = (x, y) => {
          const nearest = new Map();
          for (const piece of wirePieces) {
            const { px, py } = closestPointOn(piece, x, y);
            const distance = Math.hypot(x - px, y - py);

            let points = nearest.get(piece.wireId);
            if (!points) {
              points = { horizontal: null, drawnHorizontal: null, straightHorizontal: null, vertical: null };
              nearest.set(piece.wireId, points);
            }
            let keys = ['vertical'];
            if (piece.horizontal) {
              keys = ['horizontal'];
              if (piece.drawn) { keys.push('drawnHorizontal'); }
              if (piece.drawn && !piece.arc) { keys.push('straightHorizontal'); }
            }
            for (const key of keys) {
              if (points[key] === null || distance < points[key].distance) {
                points[key] = {
                  wireId: piece.wireId, horizontal: piece.horizontal, distance, px, py, line: piece.line,
                };
              }
            }
          }
          return nearest;
        };

        /** 指定の向きの最近点を取り出す。なぞっている線に対して使う(弧の下の直線を含む) */
        const pointOf = (points, horizontal) => horizontal ? points.horizontal : points.vertical;

        /** 指定の向きの最近点を、描かれている部分だけから取り出す */
        const drawnPointOf = (points, horizontal) => horizontal ? points.drawnHorizontal : points.vertical;

        /** 指定の向きの最近点を、直線として描かれている部分だけから取り出す(弧を除く) */
        const straightPointOf = (points, horizontal) => horizontal ? points.straightHorizontal : points.vertical;

        /** 2つの最近点のうち近い方を返す。同じ距離なら preferred を採る */
        const nearerOf = (preferred, other) => {
          if (preferred === null) { return other; }
          return other === null || preferred.distance <= other.distance ? preferred : other;
        };

        /**
         * いま基準にしている線を、どの向きでなぞっているかを求める
         *
         * 覚えている向きの部分が範囲内にある間は、その向きのままとする。
         * 角の近くでは曲がった先の部分の方が近くなるが、そこで向きを変えると、
         * 角を通り過ぎて真っ直ぐ進む別の線が「交差する線」になってしまい、拾えなくなる。
         * 覚えている向きの部分が範囲から外れて初めて、曲がった先の向きへ切り替える。
         *
         * @returns 水平なら true、垂直なら false。基準の線が範囲内に無ければ null
         */
        const tracedDirection = (nearest, tolerance) => {
          const points = primaryWire ? nearest.get(primaryWire.wireId) : undefined;
          if (!points) { return null; }

          const inReach = (point) => point !== null && point.distance <= tolerance;
          if (inReach(pointOf(points, primaryWire.horizontal))) { return primaryWire.horizontal; }
          if (inReach(pointOf(points, !primaryWire.horizontal))) { return !primaryWire.horizontal; }
          return null;
        };

        /**
         * 基準の線が範囲から外れたとき、一緒に強調していた線が範囲内にあれば、基準をその線へ引き継ぐ
         *
         * 同じ直線に重なる線は、並びが先の線を基準にしている。重なりが角で別れるとき、
         * 基準が真っ直ぐ進む方の線だと、曲がる線を追うポインタは、角から許容距離だけ進んだところで
         * 基準の線の範囲から外れる。そこで「なぞっていない」扱いに戻ると最寄りの線を選び直すので、
         * 横切る線の弧のそばでは弧へ強調が移り、今度はその線を保ってしまう。
         * ポインタが1ピクセルずつ動く間は、範囲から外れた最初の位置で曲がる線の方が弧より近く、
         * そちらが選ばれる。数ピクセル飛ぶと、最初の位置が弧の頂点やその脇になる。
         *
         * 一緒に強調していた線は、ポインタから見れば同じ1本なので、なぞり続けているものとして扱う。
         * どの線が基準だったかで結果が変わらないようにするための処理で、基準の線が範囲内にある間は
         * 何もしない(範囲内でも近い方へ基準を移すと、分岐点を真っ直ぐ通り抜ける線が途切れる)。
         */
        const handOverPrimaryWire = (nearest, tolerance) => {
          if (!primaryWire || tracedDirection(nearest, tolerance) !== null) { return; }

          let follower = null;
          activeWireIds.forEach((wireId) => {
            const points = nearest.get(wireId);
            const point = nearerOf(pointOf(points, primaryWire.horizontal), pointOf(points, !primaryWire.horizontal));
            if (point !== null && point.distance <= tolerance
              && (follower === null || point.distance < follower.distance)) {
              follower = point;
            }
          });
          // 向きは、新しく線を選んだときと同じく、最も近い部分のものにする。
          // 覚えていた向きのままにすると、引き継いだ線が同じ向きの部分をもう1つ持つとき
          // (短い垂直線の両端から水平線が出ている形)、そちらをなぞっていることになってしまう
          if (follower !== null) {
            primaryWire = { wireId: follower.wireId, horizontal: follower.horizontal };
          }
        };

        /**
         * 強調の基準にする線を選ぶ
         *
         * 基本は最も近い線を選ぶ。ただし線をなぞっている間は、他の線については
         * なぞっている向きと同じ向きの部分だけを候補にする。
         * 交差する向きの部分を外すことで、横切る線へ強調が移ってちらつくのを防ぐ。
         * 平行な線は交互に現れないため、近い方へすぐ切り替える。
         *
         * 距離は描かれている部分まで測る。弧の下の直線を使うのは、なぞっている線だけ。
         *
         * なぞっている間、別の直線に載っている線は、直線部分だけで比べる。弧へは移らない。
         * 弧は跨ぐ相手のすぐ脇を通るので、線の上をなぞっていても弧の方が近くなる場所がある。
         * 同じ直線に重なる線が角で別れる場所がそれで、基準が真っ直ぐ進む方の線に残っていると、
         * 曲がる線を追っているつもりのポインタから見て、基準の線より横切る線の弧の方が近くなる。
         * 弧へ移ると、今度は規則どおりその線を保つので、弧を抜けるまで元の線へ戻れない。
         * 弧を持つ線へ移りたいときは、その線の直線部分へ寄せればよい。
         * 同じ直線に重なっている線(一緒に強調する線)は、これまでどおり弧でも比べる。
         *
         * 基準の線の角を曲がったあと(曲がった先の部分の方が近いとき)も、元の向きを
         * しばらく覚えている。同じ直線を真っ直ぐ進む線へ譲るためである。
         * その間、別の直線に載っている線は、曲がった先を横切る線かもしれない。
         * 縮小表示では許容距離が広く、直線部分でも横切る線へ強調が移るので、
         * 曲がった先の部分にポインタが乗っている間は、別の直線に載っている線を候補にしない。
         * 乗っていないときに直線部分を候補に残すのは、角の手前から隣の平行な線へ
         * 移った場合に、その線を選べるようにするため。
         *
         * この線引きは、縮小表示で「なぞっている線を保つ」と「指している線を選ぶ」が
         * ぶつかるときの優先順位として決めたものである。片方だけを見て変えると、もう片方が崩れる。
         * 変える前に docs/records.md の「縮小表示での優先順位と、指摘を受けたときの扱い」を読むこと。
         *
         * @param traced - なぞっている向き(tracedDirection の戻り値)
         * @param onLine - 線の上に乗っているとみなす距離(SVG座標)
         * @returns 基準にする線の最近点。範囲内に線が無ければ null
         */
        const pickPrimaryWire = (nearest, tolerance, traced, onLine) => {
          // 基準の線の最近点と、曲がる前の部分が載っている直線
          let own = null;
          let tracedLine = null;
          if (traced !== null) {
            const points = nearest.get(primaryWire.wireId);
            own = nearerOf(pointOf(points, traced), pointOf(points, !traced));
            tracedLine = pointOf(points, traced).line;
          }
          // 基準の線の最近点が、曲がった先の部分にあるか。さらに、その部分に乗っているか
          const turned = own !== null && own.horizontal !== traced;
          const onTurnedPart = turned && own.distance <= onLine;

          // 同じ距離のときの優先順(小さいほど優先)
          //   0: 基準の線の、なぞっている向きの部分。基準を変えない。
          //      弧の下の直線もここに含める。橋の下をなぞっていると、隣の線の弧の頂点と
          //      同じ距離になる点がある。そこで譲ると、弧の下の直線は基準の線でしか
          //      使えないため、橋を抜けるまで元の線へ戻れなくなる
          //   1: 他の線
          //   2: 基準の線の、曲がった先の部分。真っ直ぐ進む線があればそちらへ譲る
          const rankOf = (candidate) => {
            if (traced === null || candidate.wireId !== primaryWire.wireId) { return 1; }
            return candidate.horizontal === traced ? 0 : 2;
          };

          let best = null;
          nearest.forEach((points, wireId) => {
            let candidate;
            if (traced === null) {
              candidate = nearerOf(drawnPointOf(points, true), drawnPointOf(points, false));
            } else if (wireId === primaryWire.wireId) {
              candidate = own;
            } else {
              candidate = drawnPointOf(points, traced);
              // 別の直線に載っている線は、直線部分だけで比べる(弧へは移らない)
              if (candidate !== null && candidate.line !== tracedLine) {
                candidate = onTurnedPart ? null : straightPointOf(points, traced);
              }
            }
            if (candidate === null || candidate.distance > tolerance) { return; }

            if (best === null
              || candidate.distance < best.distance
              || (candidate.distance === best.distance && rankOf(candidate) < rankOf(best))) {
              best = candidate;
            }
          });
          return best;
        };

        /** 強調する線を入れ替える */
        const setActiveWires = (wireIds) => {
          const unchanged = wireIds.length === activeWireIds.length
            && wireIds.every((wireId, index) => wireId === activeWireIds[index]);
          if (unchanged) { return; }

          const toggle = (targetIds, active) => {
            targetIds.forEach((wireId) => {
              (wireGroups.get(wireId) || []).forEach((group) => {
                group.classList.toggle(wireActiveClass, active);
              });
            });
          };
          toggle(activeWireIds, false);
          toggle(wireIds, true);
          activeWireIds = wireIds;
        };

        const clearWireHover = () => {
          primaryWire = null;
          setActiveWires([]);
        };

        /** 直近のポインタ位置に基づいて、強調する接続線を更新する */
        const updateWireHover = () => {
          if (!chartSvg || wirePieces.length === 0) { return; }
          if (!lastPointer) {
            clearWireHover();
            return;
          }

          // クライアント座標をSVG座標へ変換する
          // 拡大縮小は #svgContainer の transform: scale() で行うため、SVG要素の表示矩形は
          // 倍率を掛けた後の位置になる。左上からの距離を倍率で割れば元の座標へ戻る。
          // スクロール量は表示矩形の位置に織り込まれている
          const rect = chartSvg.getBoundingClientRect();
          const x = (lastPointer.clientX - rect.left) / scale;
          const y = (lastPointer.clientY - rect.top) / scale;

          // 許容距離は画面ピクセルを基準にし、SVG座標へ換算する
          const tolerance = Math.max(wireHoverTolerancePx / scale, wireHoverMinTolerance);

          const nearest = nearestPointsByWire(x, y);
          handOverPrimaryWire(nearest, tolerance);
          const traced = tracedDirection(nearest, tolerance);
          const primary = pickPrimaryWire(nearest, tolerance, traced, wireHoverOnLinePx / scale);
          if (!primary) {
            clearWireHover();
            return;
          }

          // 同じ線をなぞり続けている間は向きを保つ。別の線へ移ったときは、拾った部分の向きにする
          const keepsWire = traced !== null && primary.wireId === primaryWire.wireId;
          primaryWire = { wireId: primary.wireId, horizontal: keepsWire ? traced : primary.horizontal };

          // 基準の線と同じ位置に重ねて描かれている線は見分けられないため、まとめて強調する。
          // 比べるのは、なぞっている向きの部分同士の最近点。重なっている線は弧も共有するので、
          // 弧の下の直線も含めて比べる(含めないと、弧の下を通る間だけ相手が外れる)。
          //
          // 「重なっている線は弧も共有する」はレンダラの描画結果に頼った前提である。
          // 線は1つのデータ行にしか繋がらないので、自分の垂直線を同じ直線上の線に跨がれる
          // ことがなく、重なる区間では跨ぐ垂直線が一致する(render_main のテストで確かめている)。
          // 弧の形が違う線同士が同じ直線に重なるようになったら、ここは描かれた形同士で比べること
          const anchor = pointOf(nearest.get(primaryWire.wireId), primaryWire.horizontal);
          const wireIds = [];
          nearest.forEach((points, wireId) => {
            const point = pointOf(points, primaryWire.horizontal);
            const overlapped = point !== null
              && Math.abs(point.px - anchor.px) < 0.01
              && Math.abs(point.py - anchor.py) < 0.01;
            if (overlapped) {
              wireIds.push(wireId);
            }
          });
          setActiveWires(wireIds);
        };

        if (chartSvg && wirePieces.length > 0) {
          svgPane.addEventListener('mousemove', (event) => {
            lastPointer = { clientX: event.clientX, clientY: event.clientY };
            updateWireHover();
          });
          svgPane.addEventListener('mouseleave', () => {
            lastPointer = null;
            updateWireHover();
          });
          svgPane.addEventListener('scroll', updateWireHover);
          // 表領域は既定でウィンドウの高さに対する割合で決まるため、
          // ウィンドウの大きさを変えると、その下にあるチャートの位置がずれる
          window.addEventListener('resize', updateWireHover);
        }

        // ズーム倍率とスクロール位置を初期状態へ戻す
        // 拡大したまま位置を見失った場合の復帰手段として用いる
        const resetView = () => {
          scale = 1;
          container.style.transform = 'scale(1)';
          restoreScrollPosition(svgPane, { left: 0, top: 0 });
          restoreScrollPosition(tablePane, { left: 0, top: 0 });
          updateWireHover();
          savePreviewStateNow();
        };

        // 操作の結果を一定時間だけ表示する
        const toast = document.getElementById('previewToast');
        let toastTimer = 0;
        const showToast = (text) => {
          toast.textContent = text;
          toast.hidden = false;
          clearTimeout(toastTimer);
          toastTimer = setTimeout(() => { toast.hidden = true; }, 2500);
        };

        /**
         * 表示中のチャートをPNGとしてクリップボードへ書き込む
         *
         * クリップボードへの書き込みは「文書がフォーカスされていること」と
         * 「ユーザー操作起点であること」を要求するため、タイトルバーのコマンドからではなく
         * Webview内のボタンから直接呼ぶ必要がある。
         */
        const copyImageToClipboard = () => {
          if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
            showToast('Clipboard is not available');
            return;
          }

          rasterize(
            (canvas) => {
              canvas.toBlob((blob) => {
                if (!blob) {
                  showToast('Copy failed');
                  return;
                }
                navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
                  .then(() => showToast('Copied to clipboard'))
                  .catch(() => showToast('Copy failed'));
              }, 'image/png');
            },
            () => showToast('Copy failed')
          );
        };

        document.getElementById('resetViewButton').addEventListener('click', resetView);
        document.getElementById('copyImageButton').addEventListener('click', copyImageToClipboard);

        // SVGペインのみCtrl+Wheelでズーム（テーブルペインのスクロールと干渉しない）
        svgPane.addEventListener('wheel', (event) => {
          if (event.ctrlKey) {
            event.preventDefault();
            const delta = event.deltaY > 0 ? -scaleSpeed : scaleSpeed;
            scale = Math.max(minScale, Math.min(maxScale, scale + delta));
            container.style.transform = \`scale(\${scale})\`;
            updateWireHover();
            savePreviewState();
          }
        }, { passive: false });

        // ダブルクリックでズームをリセット
        container.addEventListener('dblclick', () => {
          scale = 1;
          container.style.transform = 'scale(1)';
          updateWireHover();
          savePreviewStateNow();
        });

        // スプリッターのドラッグでテーブルペインの幅を変更する
        const splitter = document.getElementById('splitter');
        if (splitter && tablePane) {
          let isResizing = false;
          let startY = 0;
          let startHeight = 0;

          splitter.addEventListener('mousedown', (e) => {
            isResizing = true;
            startY = e.clientY;
            startHeight = tablePane.getBoundingClientRect().height;
            document.body.style.userSelect = 'none';
            document.body.style.cursor = 'row-resize';
          });

          document.addEventListener('mousemove', (e) => {
            if (!isResizing) { return; }
            tablePaneHeight = Math.max(minPaneHeight, startHeight + e.clientY - startY);
            tablePane.style.flex = \`0 0 \${tablePaneHeight}px\`;
            // 表領域の高さが変わると、その下にあるチャートの位置がずれる
            updateWireHover();
          });

          document.addEventListener('mouseup', () => {
            if (isResizing) {
              isResizing = false;
              document.body.style.userSelect = '';
              document.body.style.cursor = '';
              // ドラッグの終わりは単発の操作なので間引かずに保存する
              savePreviewStateNow();
            }
          });
        }
      </script>
      </body>
      </html>
    `;
  }

  /**
   * SVGコンテンツを設定する
   * 
   * @param svgContent - 設定するSVGコンテンツ
   * @returns このインスタンスへの参照（メソッドチェーン用）
   */
  setSvgContent(svgContent: string): SvgContent {
    this._svgContent = svgContent;
    return this;
  }

  /**
   * SVGコンテンツを取得する
   * 
   * @returns SVGコンテンツ
   */
  getSvgContent(): string {
    return this._svgContent;
  }
}
