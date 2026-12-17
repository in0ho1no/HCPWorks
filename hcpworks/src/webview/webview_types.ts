/**
 * プレビューの Webview の部品が共有する型
 *
 * 型だけを置く。値を置くと、読み込んだだけで何かが実行される部品になってしまう。
 */

/**
 * Webview が拡張機能とやり取りするためのAPI
 *
 * VS Code が Webview に用意する `acquireVsCodeApi()` の戻り値のうち、使うものだけを宣言している。
 */
export interface VsCodeApi {
  /** 拡張機能へメッセージを送る */
  postMessage(message: unknown): void;

  /** 前回 setState で保存した値を返す。未保存なら undefined */
  getState(): unknown;

  /** 値を保存する。HTMLを差し替えても、パネルが生きている間は残る */
  setState(state: unknown): void;
}

/** 複数の部品が使うプレビューの要素 */
export interface PreviewElements {
  /** 拡大縮小の対象(#svgContainer)。中にチャートのSVGを持つ */
  container: HTMLElement;

  /** チャートをスクロールさせる領域(#svgPane) */
  svgPane: HTMLElement;

  /** 表を表示する領域(#tablePane)。無い場合に備えた判定がスクリプトの各所にあるため、null を許す */
  tablePane: HTMLElement | null;
}
