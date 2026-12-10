// @ts-nocheck
import { WebviewDefine } from './webview_define';

// 最小・最大ズームレベル
export const minScale = 0.1;
export const maxScale = 10;

// テーブルペインの高さの下限(ピクセル)と、ウィンドウ高さに対する上限の割合
// CSSの min-height / max-height と揃えること
export const minPaneHeight = 60;
const maxPaneHeightRatio = 0.85;

const maxStateEntries = WebviewDefine.MAX_STATE_ENTRIES;
const saveDebounceMs = WebviewDefine.SAVE_DEBOUNCE_MS;

export const restoreScrollPosition = (element, position) => {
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

/**
 * 表示状態(倍率・スクロール位置・テーブルペインの高さ)を復元し、変化を保存する
 *
 * 倍率とテーブルペインの高さは、ここが持ち主である。ほかの部品は、戻り値の関数を通して読み書きする。
 * 呼び出した時点で、保存済みの状態を画面へ反映し、保存のきっかけになるイベントを登録する。
 *
 * @param vscode - 拡張機能との通信用API(状態の保存先)
 * @param elements - プレビューの要素(container・svgPane・tablePane)
 * @param stateKey - 表示状態の保存キー
 */
export function createViewState(vscode, elements, stateKey) {
  const { container, svgPane, tablePane } = elements;

  // 初期ズームレベル
  let scale = 1;

  // ドラッグで指定されたテーブルペインの高さ(未指定ならCSSの既定に任せる)
  let tablePaneHeight = null;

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
    container.style.transform = `scale(${scale})`;
  }

  // ペイン高さは絶対ピクセルで保存されるため、ウィンドウが当時より小さいと収まらない
  if (tablePane && previousState.tablePaneHeight != null) {
    const paneLimit = Math.max(minPaneHeight, window.innerHeight * maxPaneHeightRatio);
    tablePaneHeight = clampNumber(previousState.tablePaneHeight, minPaneHeight, paneLimit);
    if (tablePaneHeight !== null) {
      tablePane.style.flex = `0 0 ${tablePaneHeight}px`;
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

  return {
    getScale: () => scale,
    setScale: (value) => { scale = value; },
    getTablePaneHeight: () => tablePaneHeight,
    setTablePaneHeight: (value) => { tablePaneHeight = value; },
    /** 表示状態を保存する(続けて起きる操作のために間引く) */
    save: savePreviewState,
    /** 表示状態を、間引かずにその場で保存する */
    saveNow: savePreviewStateNow,
  };
}
