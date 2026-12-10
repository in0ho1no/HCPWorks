import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { PreviewManager } from '../preview_manager';
import { SvgContent } from '../svg_content';

/**
 * テスト用の拡張機能ルートURI
 *
 * プレビューを更新すると、ここから Webview のスクリプト(dist/webview.js)を読む。
 * 実在しないパスにすると読み込みに失敗してパネルが作られないため、実際のルートを指す。
 */
const extensionRoot = path.resolve(__dirname, '..', '..');
const extensionUri = vscode.Uri.file(extensionRoot);

/**
 * createWebviewPanelを差し替えて生成されるパネルのスタブを返す
 *
 * @returns 捕捉したパネルと表示オプションへの参照
 */
function stubCreateWebviewPanel(): {
  panel: { title: string; iconPath?: vscode.Uri; webview: { html: string } };
  showOptions: () => vscode.ViewColumn | { readonly viewColumn: vscode.ViewColumn; readonly preserveFocus?: boolean } | undefined;
  postedMessages: () => { command?: string }[];
} {
  let capturedShowOptions:
    | vscode.ViewColumn
    | { readonly viewColumn: vscode.ViewColumn; readonly preserveFocus?: boolean }
    | undefined;

  const postedMessages: { command?: string }[] = [];

  const panel = {
    title: '',
    iconPath: undefined as vscode.Uri | undefined,
    webview: {
      html: '',
      onDidReceiveMessage: () => ({ dispose: () => undefined }),
      postMessage: (message: { command?: string }) => {
        postedMessages.push(message);
        return Promise.resolve(true);
      },
    },
    onDidChangeViewState: () => ({ dispose: () => undefined }),
    onDidDispose: () => ({ dispose: () => undefined }),
    active: false,
  };

  (vscode.window as any).createWebviewPanel = (
    _viewType: string,
    title: string,
    showOptions: vscode.ViewColumn | { readonly viewColumn: vscode.ViewColumn; readonly preserveFocus?: boolean },
    _options?: vscode.WebviewPanelOptions & vscode.WebviewOptions
  ) => {
    capturedShowOptions = showOptions;
    panel.title = title;
    return panel as unknown as vscode.WebviewPanel;
  };

  return { panel, showOptions: () => capturedShowOptions, postedMessages: () => postedMessages };
}

/**
 * プレビュー対象のSvgContentスタブを作る
 *
 * @param name - モジュール名
 * @param sourcePath - 変換元ファイルのフルパス
 */
function makeContent(name: string, sourcePath: string): SvgContent {
  return {
    getName: () => name,
    getSourcePath: () => sourcePath,
    getHtmlWrappedSvg: () => '<svg></svg>',
  } as unknown as SvgContent;
}

suite('PreviewManager - focus behavior', () => {
  test('creates preview panel without stealing focus from the editor', () => {
    const { showOptions } = stubCreateWebviewPanel();

    const previewManager = new PreviewManager(extensionUri);
    previewManager.updatePreview(makeContent('module', '/work/sample.hcp'));

    const captured = showOptions();
    assert.ok(captured, 'webview show options should be captured');
    assert.strictEqual(
      typeof captured === 'object' ? captured.preserveFocus : false,
      true
    );
  });
});

suite('PreviewManager - Method - resetView', () => {
  test('should report failure when no preview panel exists yet', () => {
    stubCreateWebviewPanel();

    const previewManager = new PreviewManager(extensionUri);

    assert.strictEqual(previewManager.resetView(), false);
  });

  test('should ask the webview to reset the view', () => {
    const { postedMessages } = stubCreateWebviewPanel();

    const previewManager = new PreviewManager(extensionUri);
    previewManager.updatePreview(makeContent('module', '/work/sample.hcp'));

    assert.strictEqual(previewManager.resetView(), true);
    assert.deepStrictEqual(postedMessages(), [{ command: 'resetView' }]);
  });
});

suite('PreviewManager - tab title and icon', () => {
  test('should set title to "fileName without extension - moduleName"', () => {
    const { panel } = stubCreateWebviewPanel();

    const previewManager = new PreviewManager(extensionUri);
    previewManager.updatePreview(makeContent('有効なデータをチェックする3', '/work/sample/header.hcp'));

    assert.strictEqual(panel.title, 'header - 有効なデータをチェックする3');
  });

  test('should update title when previewing another module', () => {
    const { panel } = stubCreateWebviewPanel();

    const previewManager = new PreviewManager(extensionUri);
    previewManager.updatePreview(makeContent('moduleA', '/work/a.hcp'));
    previewManager.updatePreview(makeContent('moduleB', '/work/b.hcp'));

    assert.strictEqual(panel.title, 'b - moduleB');
  });

  test('should fall back to module name when source path is unknown', () => {
    const { panel } = stubCreateWebviewPanel();

    const previewManager = new PreviewManager(extensionUri);
    previewManager.updatePreview(makeContent('moduleOnly', ''));

    assert.strictEqual(panel.title, 'moduleOnly');
  });

  test('should fall back to default title when both are unknown', () => {
    const { panel } = stubCreateWebviewPanel();

    const previewManager = new PreviewManager(extensionUri);
    previewManager.updatePreview(makeContent('', ''));

    assert.strictEqual(panel.title, 'HCP Preview');
  });

  test('should set the .hcp file icon as the tab icon', () => {
    const { panel } = stubCreateWebviewPanel();

    const previewManager = new PreviewManager(extensionUri);
    previewManager.updatePreview(makeContent('module', '/work/sample.hcp'));

    assert.ok(panel.iconPath, 'iconPath should be set');
    assert.ok(
      String(panel.iconPath.path).endsWith('resources/icon/preview_icon.svg'),
      `iconPath should point to preview_icon.svg: ${panel.iconPath.path}`
    );
  });
});

suite('PreviewManager - webview script', () => {
  /** 表示されたエラーメッセージ */
  let errors: string[];
  let restoreShowErrorMessage: () => void;

  setup(() => {
    errors = [];
    const original = vscode.window.showErrorMessage;
    (vscode.window as any).showErrorMessage = (message: string) => {
      errors.push(message);
      return Promise.resolve(undefined);
    };
    restoreShowErrorMessage = () => {
      (vscode.window as any).showErrorMessage = original;
    };
  });

  teardown(() => restoreShowErrorMessage());

  /**
   * 受け取ったスクリプトを記録するSvgContentスタブを作る
   *
   * @returns スタブと、getHtmlWrappedSvg へ渡されたスクリプトの記録
   */
  function makeRecordingContent(): { content: SvgContent; scripts: string[] } {
    const scripts: string[] = [];
    const content = {
      getName: () => 'module',
      getSourcePath: () => '/work/sample.hcp',
      getHtmlWrappedSvg: (script: string) => {
        scripts.push(script);
        return '<svg></svg>';
      },
    } as unknown as SvgContent;
    return { content, scripts };
  }

  test('should pass the bundled webview script to the content', () => {
    stubCreateWebviewPanel();
    const { content, scripts } = makeRecordingContent();

    new PreviewManager(extensionUri).updatePreview(content);

    const bundle = fs.readFileSync(path.join(extensionRoot, 'dist', 'webview.js'), 'utf8');
    assert.strictEqual(scripts.length, 1);
    // 不一致のときにバンドル全体が出力されないよう、真偽値で比べる
    assert.ok(scripts[0] === bundle, 'the script should be the content of dist/webview.js');
    assert.deepStrictEqual(errors, []);
  });

  test('should show an error instead of a preview when the script cannot be read', () => {
    stubCreateWebviewPanel();
    const { content, scripts } = makeRecordingContent();

    // スクリプトの無いプレビューは、表示だけされて操作できない。黙って出さないこと
    const previewManager = new PreviewManager(vscode.Uri.file(path.join(extensionRoot, 'no-such-directory')));
    previewManager.updatePreview(content);

    assert.strictEqual(errors.length, 1);
    assert.ok(errors[0].startsWith('Failed to load the preview script'), `unexpected message: ${errors[0]}`);
    assert.strictEqual(previewManager.getPreviewPanel(), undefined, 'the panel should not be created');
    assert.deepStrictEqual(scripts, []);
  });

  test('should show the preview once the script becomes readable', () => {
    stubCreateWebviewPanel();
    const { content, scripts } = makeRecordingContent();
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hcpworks-preview-'));

    try {
      // watch での起動直後は、バンドルがまだ出来ていないことがある。失敗を覚えていると立ち直れない
      const previewManager = new PreviewManager(vscode.Uri.file(root));
      previewManager.updatePreview(content);
      assert.strictEqual(previewManager.getPreviewPanel(), undefined);

      fs.mkdirSync(path.join(root, 'dist'));
      fs.writeFileSync(path.join(root, 'dist', 'webview.js'), 'window.loaded = true;', 'utf8');
      previewManager.updatePreview(content);

      assert.ok(previewManager.getPreviewPanel(), 'the panel should be created after the script is built');
      assert.deepStrictEqual(scripts, ['window.loaded = true;']);
      assert.strictEqual(errors.length, 1, 'no more errors should be shown after the recovery');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
