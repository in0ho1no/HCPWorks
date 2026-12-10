// @ts-nocheck
/**
 * プレビューの Webview で動くスクリプトの入口
 *
 * 設定と要素を取り、部品を組み立てる。部品は読み込んだだけでは何も実行せず、ここから呼ばれて初めて動く。
 * 部品どうしの連携(倍率が変わったらホバーを判定し直す、など)は、ここの組み立てに書く。
 */
import { copyImageToClipboard, exportImage } from './export_image';
import { setupSplitter } from './splitter';
import { createToast } from './toast';
import { createViewState } from './view_state';
import { createWireHover } from './wire_hover';
import { createZoom } from './zoom';

// 拡張機能との通信用API
const vscode = acquireVsCodeApi();

// 拡張機能からの要求を受け付ける
// resetView は下で作る。要求が届くのはこのスクリプトを最後まで実行した後なので、先に登録してよい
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

  exportImage(vscode, message);
});

// 表示状態の保存キー。パネルは使い回されるためモジュール単位で分ける
const stateKey = JSON.parse(document.getElementById('previewConfig').textContent).stateKey;

const elements = {
  container: document.getElementById('svgContainer'),
  svgPane: document.getElementById('svgPane'),
  tablePane: document.getElementById('tablePane'),
};

// 倍率とテーブルペインの高さは view が持つ。ほかの部品は view を通して読み書きする
const view = createViewState(vscode, elements, stateKey);

// ホバーの判定は倍率を使う。ポインタが動かないまま図が動く操作(ズーム・リセット・表領域の高さの変更)の
// 後は、hover.update で判定し直す
const hover = createWireHover(elements, () => view.getScale());

const showToast = createToast(document.getElementById('previewToast'));
const { resetView } = createZoom(elements, view, { onChange: hover.update });

document.getElementById('resetViewButton').addEventListener('click', resetView);
document.getElementById('copyImageButton').addEventListener('click', () => copyImageToClipboard(showToast));

setupSplitter(document.getElementById('splitter'), elements.tablePane, view, { onResize: hover.update });
