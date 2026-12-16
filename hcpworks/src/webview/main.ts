/**
 * プレビューの Webview で動くスクリプトの入口
 *
 * 設定と要素を取り、部品を組み立てる。部品は読み込んだだけでは何も実行せず、ここから呼ばれて初めて動く。
 * 部品どうしの連携(倍率が変わったらホバーを判定し直す、など)は、ここの組み立てに書く。
 */
import { copyImageToClipboard, exportImage, ExportImageRequest } from './export_image';
import { setupSplitter } from './splitter';
import { createToast } from './toast';
import { createViewState } from './view_state';
import { PreviewElements, VsCodeApi } from './webview_types';
import { collectWirePieces } from './wire_geometry';
import { createWireHover } from './wire_hover';
import { createWirePin } from './wire_pin';
import { createZoom } from './zoom';

// VS Code が Webview に用意する関数。型定義のパッケージは入れず、使う分だけ宣言する
declare function acquireVsCodeApi(): VsCodeApi;

/** 拡張機能から届く要求。種類は command で見分ける */
interface PreviewRequest {
  command?: string;
}

// 拡張機能との通信用API
const vscode = acquireVsCodeApi();

// 拡張機能からの要求を受け付ける
// resetView は下で作る。要求が届くのはこのスクリプトを最後まで実行した後なので、先に登録してよい
window.addEventListener('message', (event) => {
  const message: PreviewRequest | undefined = event.data;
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

  exportImage(vscode, message as ExportImageRequest);
});

// 表示状態の保存キー。パネルは使い回されるためモジュール単位で分ける
const stateKey: string = JSON.parse(document.getElementById('previewConfig')!.textContent!).stateKey;

// 下の「!」は、その要素が必ずあることを表す。どれも拡張機能が生成するHTMLに必ず含まれる
const elements: PreviewElements = {
  container: document.getElementById('svgContainer')!,
  svgPane: document.getElementById('svgPane')!,
  tablePane: document.getElementById('tablePane'),
};

// 倍率とテーブルペインの高さは view が持つ。ほかの部品は view を通して読み書きする
const view = createViewState(vscode, elements, stateKey);

// 接続線は、ホバー強調とクリックでの固定の両方が使う。ここで1回だけ集めて、両方へ渡す
const wires = collectWirePieces(elements.container);

// ホバーの判定は倍率を使う。ポインタが動かないまま図が動く操作(ズーム・リセット・表領域の高さの変更)の
// 後は、hover.update で判定し直す
const hover = createWireHover(elements, () => view.getScale(), wires);

// クリックした線は、ホバーの判定の結果から決める。固定の側からホバーへは何も伝えない
createWirePin(elements.svgPane, wires.wireGroups, hover.wiresAt);

const showToast = createToast(document.getElementById('previewToast')!);
const { resetView } = createZoom(elements, view, { onChange: hover.update });

document.getElementById('resetViewButton')!.addEventListener('click', resetView);
document.getElementById('copyImageButton')!.addEventListener('click', () => copyImageToClipboard(showToast));

setupSplitter(document.getElementById('splitter'), elements.tablePane, view, { onResize: hover.update });
