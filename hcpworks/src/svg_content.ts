import { TableData } from './parse/file_parse';
import { SvgFigureDefine } from './render/svg_figure_define';
import { SvgFigureText } from './render/svg_figure_text';
import { WebviewDefine } from './webview/webview_define';

/**
 * SVGコンテンツを管理する
 *
 * このクラスはSVG要素の名前、変換元のテキスト、変換後のSVGを管理します。
 */
export class SvgContent {
  // Webview のスクリプトと共有する定数。実体と説明は WebviewDefine にある。
  // Webview 側は WebviewDefine を直接読む(このファイルを読むと、拡張機能側のコードが Webview のバンドルに入る)
  public static readonly MAX_EXPORT_PIXELS = WebviewDefine.MAX_EXPORT_PIXELS;
  public static readonly MAX_STATE_ENTRIES = WebviewDefine.MAX_STATE_ENTRIES;
  public static readonly SAVE_DEBOUNCE_MS = WebviewDefine.SAVE_DEBOUNCE_MS;
  public static readonly WIRE_ACTIVE_CLASS = WebviewDefine.WIRE_ACTIVE_CLASS;
  public static readonly WIRE_HOVER_TOLERANCE_PX = WebviewDefine.WIRE_HOVER_TOLERANCE_PX;
  public static readonly WIRE_HOVER_MIN_TOLERANCE = WebviewDefine.WIRE_HOVER_MIN_TOLERANCE;
  public static readonly WIRE_HOVER_ON_LINE_PX = WebviewDefine.WIRE_HOVER_ON_LINE_PX;
  public static readonly WIRE_PINNED_CLASS = WebviewDefine.WIRE_PINNED_CLASS;
  public static readonly WIRE_PIN_RELEASE_DELAY_MS = WebviewDefine.WIRE_PIN_RELEASE_DELAY_MS;
  public static readonly WIRE_PIN_DRAG_DISTANCE_PX = WebviewDefine.WIRE_PIN_DRAG_DISTANCE_PX;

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
   * プレビューのスタイルシート(`<style>` の中身)を取得する
   *
   * 中身は固定で、モジュールによって変わらない。埋め込んでいる値は、接続線の強調のクラス名(ホバーと固定)と、
   * 表の装飾の背景色(図の装飾と同じ色)だけである。
   * 行頭の字下げは、埋め込み先(getHtmlWrappedSvg の `<style>`)に合わせてある。
   *
   * @returns スタイルシートの文字列
   */
  private getStyleSheet(): string {
    return `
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

          /* 接続線の強調(ホバーと、クリックでの固定)
             エクスポートは #svgContainer 内のSVGだけを直列化して画像化するため、
             ここのスタイルは出力画像へ反映されない。
             太さや端の形を変えるときは WIRE_HOVER_MIN_TOLERANCE も見直すこと。
             固定はホバーと同じ見た目にしている。クラスは別なので、見分けたくなったらここを分ければよい */
          .${SvgContent.WIRE_ACTIVE_CLASS} line,
          .${SvgContent.WIRE_ACTIVE_CLASS} path,
          .${SvgContent.WIRE_PINNED_CLASS} line,
          .${SvgContent.WIRE_PINNED_CLASS} path {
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
        `;
  }

  /**
   * HTMLコンテンツを取得する
   *
   * Webview のスクリプトは別のバンドル(dist/webview.js)になっている。
   * このクラスはファイルを読まず、呼び出し側が読んだ内容を受け取って `<script>` へ埋め込む。
   *
   * 組み立てるときの決まりが2つある。
   * - 設定のJSON(#previewConfig)は、スクリプトより前に置く。
   *   スクリプトはHTMLの解析と同時に動くため、後ろにあると読めない
   * - スクリプトは、テンプレート文字列へそのまま展開する。`String.prototype.replace` の置換先として渡すと、
   *   スクリプトの中の `$&` や `$'` が特別な意味で展開されて壊れる
   *
   * @param script - `<script>` の中へ埋め込む Webview のスクリプト
   * @returns HTMLコンテンツ
   */
  getHtmlWrappedSvg(script: string): string {
    const hasTables = this._tables.length > 0;
    const hiddenStyle = 'display:none';

    return `
      <!DOCTYPE html>
      <html lang="en">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>HCP Preview</title>
        <style>${this.getStyleSheet()}</style>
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

      <script type="application/json" id="previewConfig">${this.toScriptLiteral({ stateKey: this.getStateKey() })}</script>
      <script>
      ${script}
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
