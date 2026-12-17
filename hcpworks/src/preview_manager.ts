import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { SvgContent } from './svg_content';

/**
 * プレビュー表示を管理する
 */
export class PreviewManager {
  private previewPanel: vscode.WebviewPanel | undefined;

  /** パネルのタブアイコンと Webview のスクリプトの解決に使う拡張機能ルートURI */
  private readonly extensionUri: vscode.Uri;

  /**
   * 読み込みに成功した Webview のスクリプト
   *
   * 覚えておくのは成功した内容だけにする。失敗を覚えると、watch での起動直後のように
   * バンドルがまだ出来ていない瞬間に当たったとき、起動し直すまで立ち直れない。
   */
  private webviewScript: string | undefined;

  /** プレビュー対象が未確定の間に表示する既定タイトル */
  private static readonly DEFAULT_TITLE = 'HCP Preview';

  /**
   * PreviewManagerクラスの新しいインスタンスを作成する
   *
   * @param extensionUri - 拡張機能ルートのURI(アイコンと Webview のスクリプトのパスの解決に使用)
   */
  constructor(extensionUri: vscode.Uri) {
    this.extensionUri = extensionUri;
  }

  /** エクスポート要求に対する応答を待つPromiseの解決関数を保持する */
  private pendingExports = new Map<string, {
    resolve: (dataUrl: string) => void;
    reject: (reason: Error) => void;
  }>();

  /** エクスポート要求を一意に識別するための連番 */
  private exportRequestSeq = 0;

  /** エクスポート応答待ちのタイムアウト時間(ミリ秒) */
  private static readonly EXPORT_TIMEOUT_MS = 10000;

  /**
   * プレビューパネルを取得する
   */
  public getPreviewPanel(): vscode.WebviewPanel | undefined {
    return this.previewPanel;
  }

  /**
   * プレビューを画像としてエクスポートする
   *
   * Webviewへエクスポート要求を送り、ラスタライズ結果のdata URLを受け取る。
   * 応答を受け取る前に、要求を受け取ったページが無くなると(プレビューの差し替え、パネルを閉じる)、
   * その場で失敗にする。
   *
   * @param format - エクスポート形式
   * @returns 画像のdata URL文字列を解決するPromise
   */
  public exportImage(format: 'png' | 'jpeg' | 'webp'): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      if (!this.previewPanel) {
        reject(new Error('No preview panel available to export.'));
        return;
      }

      const requestId = `export-${this.exportRequestSeq++}`;

      // タイムアウトを設定し、応答が無い場合はrejectする
      const timeout = setTimeout(() => {
        if (this.pendingExports.delete(requestId)) {
          reject(new Error('Image export timed out.'));
        }
      }, PreviewManager.EXPORT_TIMEOUT_MS);

      this.pendingExports.set(requestId, {
        resolve: (dataUrl: string) => {
          clearTimeout(timeout);
          resolve(dataUrl);
        },
        reject: (reason: Error) => {
          clearTimeout(timeout);
          reject(reason);
        },
      });

      this.previewPanel.webview.postMessage({ command: 'exportImage', format, requestId });
    });
  }

  /**
   * プレビューを更新する
   *
   * Webview のスクリプトを読めないときは、エラーを表示して何もしない。
   * スクリプトの無いプレビューは表示だけされて操作できないため、パネルも作らない。
   */
  public updatePreview(svgContent: SvgContent): void {
    // パネルを作る前に読む。読めなければ、空のパネルを残さずに終える
    const script = this.loadWebviewScript();
    if (script === undefined) {
      return;
    }

    // Webview パネルが存在しない場合は新規作成
    if (!this.previewPanel) {
      this.previewPanel = this.createWebviewPanel();
    }

    // タブタイトルをプレビュー対象に合わせて更新
    this.previewPanel.title = PreviewManager.buildTitle(svgContent);

    // HTMLコンテンツを更新
    const html = svgContent.getHtmlWrappedSvg(script);
    if (html !== this.previewPanel.webview.html) {
      // ページが差し替わる。応答待ちの要求は、破棄されるページ宛てなので、応答はもう返らない。
      // 同じHTMLの代入では失敗にしない。VS Code はページを読み込み直さず、応答が返るためである
      this.rejectPendingExports('Preview was redrawn before export completed. Please try again.');
    }
    this.previewPanel.webview.html = html;
  }

  /**
   * 応答待ちのエクスポート要求を、すべて失敗にする
   *
   * 要求を受け取ったページが無くなるときに呼ぶ。応答は返らないので、タイムアウトまで待たせない。
   *
   * @param reason - 失敗の理由(エラーメッセージ)
   */
  private rejectPendingExports(reason: string): void {
    for (const pending of this.pendingExports.values()) {
      pending.reject(new Error(reason));
    }
    this.pendingExports.clear();
  }

  /**
   * Webview のスクリプト(dist/webview.js)を読む
   *
   * コンストラクタでは読まない。プレビューを開かない使い方まで、読み込みの失敗に巻き込まないためである。
   *
   * @returns スクリプトの内容。読めなければ undefined(エラーは表示済み)
   */
  private loadWebviewScript(): string | undefined {
    if (this.webviewScript !== undefined) {
      return this.webviewScript;
    }

    const scriptPath = path.join(this.extensionUri.fsPath, 'dist', 'webview.js');
    try {
      this.webviewScript = fs.readFileSync(scriptPath, 'utf8');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`Failed to load the preview script: ${message}`);
    }
    return this.webviewScript;
  }

  /**
   * プレビューの表示状態(ズーム倍率とスクロール位置)を初期化する
   *
   * @returns 要求を送ったならtrue、プレビューが無ければfalse
   */
  public resetView(): boolean {
    if (!this.previewPanel) {
      return false;
    }

    this.previewPanel.webview.postMessage({ command: 'resetView' });
    return true;
  }

  /**
   * プレビュー対象からタブタイトルを組み立てる
   *
   * ファイルそのものではないため拡張子は付けず、
   * 「ファイル名(拡張子抜き) - モジュール名」とする。
   * 元ファイル不明時は既定タイトルへフォールバックする。
   *
   * @param svgContent - プレビュー対象のコンテンツ
   * @returns タブに表示するタイトル
   */
  private static buildTitle(svgContent: SvgContent): string {
    const fileName = path.parse(svgContent.getSourcePath()).name;
    const moduleName = svgContent.getName();

    if (fileName === '') {
      return moduleName !== '' ? moduleName : PreviewManager.DEFAULT_TITLE;
    }
    return moduleName !== '' ? `${fileName} - ${moduleName}` : fileName;
  }

  /**
   * Webviewパネルを作成する
   */
  private createWebviewPanel(): vscode.WebviewPanel {
    // Webviewパネルを作成
    const panel = vscode.window.createWebviewPanel(
      'hcpPreview',  // 識別子
      PreviewManager.DEFAULT_TITLE, // タイトル(updatePreviewで対象に応じて更新される)
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },  // 表示位置とフォーカス制御
      {
        enableScripts: true,  // スクリプトを有効化
        retainContextWhenHidden: true,  // 非表示時にコンテキストを保持
      }
    );

    // タブアイコンを設定する
    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'resources', 'icon', 'preview_icon.svg');

    // Webviewからのエクスポート応答を受け取る
    panel.webview.onDidReceiveMessage((message) => {
      if (message?.command !== 'exportImageResult') {
        return;
      }

      const pending = this.pendingExports.get(message.requestId);
      if (!pending) {
        return;
      }
      this.pendingExports.delete(message.requestId);

      if (message.error) {
        pending.reject(new Error(message.error));
      } else {
        pending.resolve(message.dataUrl);
      }
    });

    // パネルのアクティブ状態が変化するごとにコンテキストの状態更新
    panel.onDidChangeViewState(() => {
      const isActive = panel.active;
      vscode.commands.executeCommand('setContext', 'hcpworks.webviewActive', isActive);
    });

    // パネルが閉じられたときにコンテキストキーをリセット
    panel.onDidDispose(() => {
      vscode.commands.executeCommand('setContext', 'hcpworks.webviewActive', false);
      this.previewPanel = undefined;

      // 応答待ちのエクスポート要求があればすべてrejectする
      this.rejectPendingExports('Preview panel was closed before export completed.');
    });

    return panel;
  }
}
