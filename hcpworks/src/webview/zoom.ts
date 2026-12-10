import { maxScale, minScale, restoreScrollPosition, ViewState } from './view_state';
import { PreviewElements } from './webview_types';

// スケーリング速度
const scaleSpeed = 0.1;

/**
 * 倍率を変える操作(Ctrl+ホイール・ダブルクリック・表示のリセット)を用意する
 *
 * 倍率そのものは表示状態(view)が持つ。ここは操作を受けて倍率を書き換え、保存を頼む。
 *
 * @param elements - プレビューの要素(container・svgPane・tablePane)
 * @param view - 表示状態(倍率の持ち主)
 * @param onChange - 倍率やスクロール位置を変えた直後に呼ぶ関数
 * @returns resetView: ズーム倍率とスクロール位置を初期状態へ戻す関数
 */
export function createZoom(
  elements: PreviewElements,
  view: ViewState,
  { onChange }: { onChange: () => void }
): { resetView: () => void } {
  const { container, svgPane, tablePane } = elements;

  // ズーム倍率とスクロール位置を初期状態へ戻す
  // 拡大したまま位置を見失った場合の復帰手段として用いる
  const resetView = (): void => {
    view.setScale(1);
    container.style.transform = 'scale(1)';
    restoreScrollPosition(svgPane, { left: 0, top: 0 });
    restoreScrollPosition(tablePane, { left: 0, top: 0 });
    onChange();
    view.saveNow();
  };

  // SVGペインのみCtrl+Wheelでズーム（テーブルペインのスクロールと干渉しない）
  svgPane.addEventListener('wheel', (event) => {
    if (event.ctrlKey) {
      event.preventDefault();
      const delta = event.deltaY > 0 ? -scaleSpeed : scaleSpeed;
      view.setScale(Math.max(minScale, Math.min(maxScale, view.getScale() + delta)));
      container.style.transform = `scale(${view.getScale()})`;
      onChange();
      view.save();
    }
  }, { passive: false });

  // ダブルクリックでズームをリセット
  container.addEventListener('dblclick', () => {
    view.setScale(1);
    container.style.transform = 'scale(1)';
    onChange();
    view.saveNow();
  });

  return { resetView };
}
