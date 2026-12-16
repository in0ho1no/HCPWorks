import { minPaneHeight, ViewState } from './view_state';

/**
 * スプリッターのドラッグでテーブルペインの高さを変更できるようにする
 *
 * 高さそのものは表示状態(view)が持つ。ドラッグ中の開始位置は、この中だけで持つ。
 *
 * @param splitter - スプリッターの要素
 * @param tablePane - テーブルペインの要素
 * @param view - 表示状態(テーブルペインの高さの持ち主)
 * @param onResize - ドラッグで高さを変えた直後に呼ぶ関数
 */
export function setupSplitter(
  splitter: HTMLElement | null,
  tablePane: HTMLElement | null,
  view: ViewState,
  { onResize }: { onResize: () => void }
): void {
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
      view.setTablePaneHeight(Math.max(minPaneHeight, startHeight + e.clientY - startY));
      tablePane.style.flex = `0 0 ${view.getTablePaneHeight()}px`;
      // 表領域の高さが変わると、その下にあるチャートの位置がずれる
      onResize();
    });

    document.addEventListener('mouseup', () => {
      if (isResizing) {
        isResizing = false;
        document.body.style.userSelect = '';
        document.body.style.cursor = '';
        // ドラッグの終わりは単発の操作なので間引かずに保存する
        view.saveNow();
      }
    });
  }
}
