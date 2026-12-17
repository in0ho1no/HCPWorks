import { WebviewDefine } from './webview_define';
import { VsCodeApi } from './webview_types';

/** 拡張機能から届く、画像保存の要求 */
export interface ExportImageRequest {
  command: 'exportImage';

  /** 応答を要求と対応付けるための識別子。応答へそのまま載せて返す */
  requestId: string;

  /** 画像の形式(png・jpeg・webp)。知らない形式はPNGとして扱う */
  format: string;
}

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
const rasterize = (onSuccess: (canvas: HTMLCanvasElement) => void, onError: (reason: string) => void): void => {
  try {
    const svgElement = document.querySelector<SVGSVGElement>('#svgContainer svg');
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
    const maxPixels = WebviewDefine.MAX_EXPORT_PIXELS;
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
        // コンテキストを取れなければ null になる。その場合はここで例外になり、下の catch が失敗として返す
        ctx!.drawImage(image, 0, 0, canvas.width, canvas.height);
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

/**
 * 拡張機能からの画像保存の要求に応える
 *
 * 表示中のチャートを要求された形式の画像にして、結果を拡張機能へ返す。
 *
 * @param vscode - 拡張機能との通信用API
 * @param message - 拡張機能から届いた要求(exportImage)
 */
export const exportImage = (vscode: VsCodeApi, message: ExportImageRequest): void => {
  const requestId = message.requestId;

  // 形式に応じたMIMEタイプを決定する(未知の形式はPNG扱い)
  const mimeMap: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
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
};

/**
 * 表示中のチャートをPNGとしてクリップボードへ書き込む
 *
 * クリップボードへの書き込みは「文書がフォーカスされていること」と
 * 「ユーザー操作起点であること」を要求するため、タイトルバーのコマンドからではなく
 * Webview内のボタンから直接呼ぶ必要がある。
 */
export const copyImageToClipboard = (showToast: (text: string) => void): void => {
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
