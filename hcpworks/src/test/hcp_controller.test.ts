import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { HCPController } from '../hcp_controller';
import { ModuleTreeElement } from '../provider/tree_element';
import { ModuleTreeProvider } from '../provider/tree_provider';
import { ConfigManager } from '../utils/config_manager';
import { FileManager } from '../utils/file_manager';
import { FileChangeWatcher } from '../utils/file_change_watcher';

const MODULE_NAME = 'sampleModule';
const HCP_SOURCE = ['\\module ' + MODULE_NAME, '\t\\mod 処理を実行する', ''].join('\n');

/** 設定変更イベントのスタブ。指定セクションのみ影響ありとして扱う */
function makeConfigurationChangeEvent(affectedSection: string): vscode.ConfigurationChangeEvent {
  return {
    affectsConfiguration: (section: string) => section === affectedSection,
  };
}

/** 何もしないDisposableを返す */
function makeDisposableStub(): vscode.Disposable {
  return { dispose: () => undefined };
}

/**
 * vscode APIのプロパティを一時的に差し替え、元に戻す関数を返す
 *
 * 実VSCodeの window.activeTextEditor などはgetterのみで定義されているため、
 * 単純な代入はstrict modeでTypeErrorになる。ディスクリプタごと差し替える。
 */
function stubProperty(target: object, key: string, value: unknown): () => void {
  const original = Object.getOwnPropertyDescriptor(target, key);

  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });

  return () => {
    if (original) {
      Object.defineProperty(target, key, original);
    } else {
      delete (target as Record<string, unknown>)[key];
    }
  };
}

interface ControllerHarness {
  /** プレビュー中のモジュールの元ファイルのパス(VS Code が返す fsPath の形) */
  sourcePath: string;

  /** .hcp ファイルの保存イベントを発火する */
  fireSave(filePath: string): void;

  /** エディタを指定したファイルへ切り替え、モジュール一覧にそのファイルを表示させる */
  showInEditor(filePath: string): void;

  /** Webviewへ設定されている最新のHTML */
  previewHtml(): string;

  /**
   * ファイルがディスク上で変わったことを、監視へ知らせる
   *
   * 見張るフォルダの照合は VS Code の役目なので、ここでは解除されていない監視のすべてへ知らせる。
   * どのファイルの変化かを見分けるところからが、拡張機能の役目である。
   */
  fireFileChange(filePath: string): void;

  /** 監視が変化をまとめて知らせ終わるまで待つ */
  waitForFileChange(): Promise<void>;

  /** モジュール一覧に表示されているモジュール名 */
  listedModuleNames(): string[];

  /** モジュール一覧のビューに出ている案内。出ていなければ undefined */
  listNotice(): string | undefined;

  /** モジュール一覧の項目をクリックする(一覧が持っている要素を、そのまま渡す) */
  clickListedModule(name: string): void;

  /** 表示された警告メッセージ */
  warnings(): string[];

  /** モジュール一覧の表示を作り直した回数 */
  treeRefreshCount(): number;

  /** 設定変更イベントを発火する */
  fireConfigurationChange(affectedSection: string): void;

  /** 登録済みコマンドを実行する */
  runCommand(command: string, ...args: unknown[]): unknown;

  /** 登録されたコマンド名の一覧 */
  registeredCommands(): string[];

  /** Webviewへ送られたメッセージ */
  postedMessages(): { command?: string }[];

  /** Webviewへ設定されたHTMLの回数(=プレビュー更新回数) */
  htmlUpdateCount(): number;

  /** スタブを元に戻し一時ファイルを削除する */
  dispose(): void;
}

/**
 * HCPControllerを初期化し、プレビューを1件表示した状態のハーネスを作る
 *
 * 実ファイルを読ませてモジュールツリーを構築するため、一時ディレクトリに .hcp を書き出す。
 */
function setupController(): ControllerHarness {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hcpworks-ctrl-'));

  // 実VSCodeの Uri.fsPath は、Windows ではドライブ文字を小文字にして返す。
  // 選択した要素のパスと、保存のイベントが運ぶパスを比べるので、最初から fsPath の形にそろえる
  const filePath = vscode.Uri.file(path.join(tmpDir, 'sample.hcp')).fsPath;
  fs.writeFileSync(filePath, HCP_SOURCE, 'utf8');

  // Webviewへのhtml代入回数と送信メッセージを記録するパネルスタブ
  let htmlUpdateCount = 0;
  const postedMessages: { command?: string }[] = [];
  const panel = {
    title: '',
    iconPath: undefined as vscode.Uri | undefined,
    webview: {
      _html: '',
      get html(): string { return this._html; },
      set html(value: string) { this._html = value; htmlUpdateCount++; },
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

  // 登録されたコマンドと設定変更ハンドラを捕捉する
  const commandHandlers = new Map<string, (...args: unknown[]) => unknown>();
  const configHandlers: ((event: vscode.ConfigurationChangeEvent) => void)[] = [];
  let saveHandler: (document: vscode.TextDocument) => void;

  const restoreStubs: (() => void)[] = [];
  const stub = (target: object, key: string, value: unknown): void => {
    restoreStubs.push(stubProperty(target, key, value));
  };

  stub(vscode.window, 'createWebviewPanel', () => panel);
  stub(vscode.commands, 'registerCommand', (command: string, callback: (...args: unknown[]) => unknown) => {
    commandHandlers.set(command, callback);
    return makeDisposableStub();
  });
  stub(vscode.workspace, 'onDidChangeConfiguration', (listener: (event: vscode.ConfigurationChangeEvent) => void) => {
    configHandlers.push(listener);
    return makeDisposableStub();
  });
  stub(vscode.workspace, 'onDidSaveTextDocument', (listener: typeof saveHandler) => {
    saveHandler = listener;
    return makeDisposableStub();
  });
  stub(vscode.window, 'activeTextEditor', {
    document: { fileName: filePath, languageId: 'hcp', uri: { fsPath: filePath } },
  });

  // 警告の表示を記録する
  const warnings: string[] = [];
  stub(vscode.window, 'showWarningMessage', (message: string) => {
    warnings.push(message);
    return Promise.resolve(undefined);
  });

  // 作られた監視を捕捉する。実際のファイル監視は動かさず、変化はテストから知らせる。
  // ここで知らせるのは変更だけにする。作成の通知は、FileChangeWatcher のテストで確かめる
  const watchers: { changeListeners: ((uri: vscode.Uri) => void)[]; disposed: boolean }[] = [];
  stub(vscode.workspace, 'createFileSystemWatcher', () => {
    const watcher = { changeListeners: [] as ((uri: vscode.Uri) => void)[], disposed: false };
    watchers.push(watcher);
    return {
      onDidChange: (listener: (uri: vscode.Uri) => void): vscode.Disposable => {
        watcher.changeListeners.push(listener);
        return makeDisposableStub();
      },
      onDidCreate: makeDisposableStub,
      onDidDelete: makeDisposableStub,
      dispose: () => { watcher.disposed = true; },
    };
  });

  // 実VSCode上ではビューの二重登録が例外になるため、登録もスタブに差し替える。
  // 一覧の中身を確かめられるよう、渡されたプロバイダーを覚える
  let treeProvider: ModuleTreeProvider | undefined;
  let treeRefreshCount = 0;
  const treeView: { message?: string; dispose: () => void } = { dispose: () => undefined };
  stub(vscode.window, 'createTreeView', (_viewId: string, options: { treeDataProvider: ModuleTreeProvider }) => {
    treeProvider = options.treeDataProvider;
    treeProvider.onDidChangeTreeData(() => { treeRefreshCount++; });
    return treeView;
  });
  stub(vscode.window, 'registerWebviewViewProvider', makeDisposableStub);

  // 起動時チェックから実コマンドが動いて描画回数が変わらないようにする
  stub(vscode.commands, 'executeCommand', () => Promise.resolve(undefined));

  // プレビューを開くと、拡張機能のルートから Webview のスクリプト(dist/webview.js)を読む。
  // 実在しないパスを渡すと読み込みに失敗してプレビューが開かないため、実際のルートを渡す
  const subscriptions: vscode.Disposable[] = [];
  const extensionUri = vscode.Uri.file(path.resolve(__dirname, '..', '..'));
  const context = { subscriptions, extensionUri } as unknown as vscode.ExtensionContext;
  const controller = new HCPController(context, new ConfigManager(), new FileManager());
  controller.initialize();

  // モジュールツリーを構築し、プレビューを1件表示させる
  commandHandlers.get('hcpworks.listingModule')?.();
  commandHandlers.get('hcpworks.itemClicked')?.(
    new ModuleTreeElement(filePath, MODULE_NAME)
  );

  return {
    sourcePath: filePath,
    fireSave: savedPath => saveHandler({
      languageId: 'hcp', fileName: savedPath, uri: vscode.Uri.file(savedPath),
    } as vscode.TextDocument),
    showInEditor: (editorPath: string) => {
      // 実際の切り替えでは、onDidChangeActiveTextEditor が listingModule を実行する。
      // ここでは executeCommand を差し替えているので、開いているエディタを置き直して、コマンドを直接呼ぶ
      stub(vscode.window, 'activeTextEditor', {
        document: { fileName: editorPath, languageId: 'hcp', uri: { fsPath: editorPath } },
      });
      commandHandlers.get('hcpworks.listingModule')?.();
    },
    previewHtml: () => panel.webview.html,
    fireFileChange: (changedPath: string) => {
      for (const watcher of watchers.filter((candidate) => !candidate.disposed)) {
        for (const listener of watcher.changeListeners) {
          listener(vscode.Uri.file(changedPath));
        }
      }
    },
    waitForFileChange: () => new Promise<void>((resolve) => {
      setTimeout(resolve, FileChangeWatcher.DELAY_MS + 20);
    }),
    listedModuleNames: () => (treeProvider?.getRootElements() ?? []).map((element) => element.name),
    listNotice: () => treeView.message,
    clickListedModule: (name: string) => {
      const listed = (treeProvider?.getRootElements() ?? []).find((element) => element.name === name);
      assert.ok(listed, `${name} should be listed`);
      commandHandlers.get('hcpworks.itemClicked')?.(listed);
    },
    warnings: () => warnings,
    treeRefreshCount: () => treeRefreshCount,
    fireConfigurationChange: (affectedSection: string) => {
      for (const handler of configHandlers) {
        handler(makeConfigurationChangeEvent(affectedSection));
      }
    },
    runCommand: (command: string, ...args: unknown[]) => commandHandlers.get(command)?.(...args),
    registeredCommands: () => [...commandHandlers.keys()],
    postedMessages: () => postedMessages,
    htmlUpdateCount: () => htmlUpdateCount,
    dispose: () => {
      // 実VSCode上ではイベント購読などが実際に登録されるため、テストごとに破棄する
      for (const subscription of subscriptions) {
        subscription.dispose();
      }
      for (const restore of restoreStubs.reverse()) {
        restore();
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

suite('HCPController - Command - registration', () => {
  let harness: ControllerHarness;

  setup(() => {
    harness = setupController();
  });

  teardown(() => {
    harness.dispose();
  });

  test('should register every command contributed in package.json', () => {
    const packageJsonPath = path.join(__dirname, '..', '..', 'package.json');
    const contributed: string[] = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'))
      .contributes.commands.map((entry: { command: string }) => entry.command);

    assert.ok(contributed.length > 0, 'package.json should contribute commands');
    for (const command of contributed) {
      assert.ok(
        harness.registeredCommands().includes(command),
        `${command} is contributed in package.json but never registered`
      );
    }
  });

  test('should ask the webview to reset the view', () => {
    harness.runCommand('hcpworks.resetPreviewView');

    assert.deepStrictEqual(harness.postedMessages(), [{ command: 'resetView' }]);
  });
});

suite('HCPController - Command - listingModule', () => {
  let harness: ControllerHarness;

  /** 一覧に表示させる、プレビュー中のファイルとは別のファイル */
  let otherPath: string;

  setup(() => {
    harness = setupController();
    otherPath = path.join(path.dirname(harness.sourcePath), 'other.hcp');
  });

  teardown(() => {
    harness.dispose();
  });

  test('should show a notice in the module list view for a file without modules', () => {
    fs.writeFileSync(otherPath, '');

    harness.showInEditor(otherPath);

    assert.deepStrictEqual(harness.listedModuleNames(), []);
    assert.strictEqual(harness.listNotice(), 'モジュールが存在しません。');
  });

  test('should clear the notice once the listed file has a module', () => {
    fs.writeFileSync(otherPath, '');
    harness.showInEditor(otherPath);
    fs.writeFileSync(otherPath, '\\module firstModule\n\t\\mod FirstBody\n');

    harness.fireSave(otherPath);

    assert.strictEqual(harness.listNotice(), undefined);
  });

  test('should move the module list to the file in the editor even when the file cannot be read', () => {
    // ディスクから消えたファイルのエディタへ切り替えたときが当たる。
    // 一覧を前のファイルのまま残すと、開いているエディタと食い違う
    harness.showInEditor(otherPath);

    assert.deepStrictEqual(harness.listedModuleNames(), []);
    assert.strictEqual(harness.listNotice(), 'ファイルを読み込めません。');
  });

  test('should list the modules when the unreadable file in the editor is saved', () => {
    harness.showInEditor(otherPath);
    fs.writeFileSync(otherPath, '\\module restoredModule\n\t\\mod RestoredBody\n');

    harness.fireSave(otherPath);

    assert.deepStrictEqual(harness.listedModuleNames(), ['restoredModule']);
    assert.strictEqual(harness.listNotice(), undefined);
  });

  test('should update the notice when the unreadable file in the editor appears on disk without modules', async () => {
    // 項目が無いことは前と同じで、変わるのは案内だけである
    harness.showInEditor(otherPath);
    fs.writeFileSync(otherPath, '');

    harness.fireFileChange(otherPath);
    await harness.waitForFileChange();

    assert.strictEqual(harness.listNotice(), 'モジュールが存在しません。');
  });
});

suite('HCPController - Command - refreshPreview', () => {
  let harness: ControllerHarness;

  setup(() => {
    harness = setupController();
  });

  teardown(() => {
    harness.dispose();
  });

  test('should redraw the preview from the selected source when the module list shows another file', () => {
    // 一覧が別のファイルを表示している状態にする。そのファイルに、選択中のモジュールと同じ名前のモジュールは無い
    const otherPath = path.join(path.dirname(harness.sourcePath), 'other.hcp');
    fs.writeFileSync(otherPath, '\\module otherModule\n\t\\mod OtherBody\n');
    harness.showInEditor(otherPath);
    fs.writeFileSync(harness.sourcePath, `\\module ${MODULE_NAME}\n\t\\mod RefreshedBody\n`);

    harness.runCommand('hcpworks.refreshPreview');

    assert.ok(harness.previewHtml().includes('RefreshedBody'));
  });

  test('should not list the modules again', () => {
    // 一覧は、一覧の側の監視と Listing Modules で最新にする。プレビューの操作からは書き換えない。
    // 一覧が選択中のファイルを表示しているときも同じである
    fs.writeFileSync(harness.sourcePath, `\\module ${MODULE_NAME}\n\t\\mod RefreshedBody\n\\module addedModule\n\t\\mod AddedBody\n`);
    const before = harness.treeRefreshCount();

    harness.runCommand('hcpworks.refreshPreview');

    assert.deepStrictEqual(harness.listedModuleNames(), [MODULE_NAME]);
    assert.strictEqual(harness.treeRefreshCount(), before);
  });

  test('should redraw the preview once even when the selected source is unchanged', () => {
    // 監視からの追従は、内容が同じなら描き直さない。手で起こしたときは、必ず描き直す
    const before = harness.htmlUpdateCount();

    harness.runCommand('hcpworks.refreshPreview');

    assert.strictEqual(harness.htmlUpdateCount(), before + 1);
  });
});

suite('HCPController - Command - itemClicked', () => {
  let harness: ControllerHarness;

  /** 2つのモジュールを一覧に載せ、1つ目をプレビューした状態にする */
  const listTwoModules = (): void => {
    fs.writeFileSync(harness.sourcePath, `\\module ${MODULE_NAME}\n\t\\mod FirstBody\n\\module secondModule\n\t\\mod SecondBody\n`);
    harness.fireSave(harness.sourcePath);
  };

  /** 監視の通知が届かないまま、2つ目のモジュールがファイルから無くなった状態にする。一覧には残っている */
  const removeSecondModuleFromSource = (): void => {
    fs.writeFileSync(harness.sourcePath, `\\module ${MODULE_NAME}\n\t\\mod FirstBody\n`);
  };

  setup(() => {
    harness = setupController();
  });

  teardown(() => {
    harness.dispose();
  });

  test('should draw the clicked module from its source when the module list is out of date', () => {
    // 監視の通知が届かないまま、エディタの外でファイルが書き換わった状態にする。
    // 一覧は、書き換える前のファイルから作ったままである
    fs.writeFileSync(harness.sourcePath, `\\module ${MODULE_NAME}\n\t\\mod RewrittenBody\n`);

    harness.clickListedModule(MODULE_NAME);

    assert.ok(harness.previewHtml().includes('RewrittenBody'));
  });

  test('should keep the preview and warn when the clicked module is gone from its source', () => {
    listTwoModules();
    const shown = harness.previewHtml();
    removeSecondModuleFromSource();

    harness.clickListedModule('secondModule');

    assert.strictEqual(harness.previewHtml(), shown);
    assert.deepStrictEqual(harness.warnings(), [`Module "secondModule" no longer exists in ${harness.sourcePath}`]);
  });

  test('should remove the clicked module from the module list when it is gone from its source', () => {
    listTwoModules();
    removeSecondModuleFromSource();
    const before = harness.treeRefreshCount();

    harness.clickListedModule('secondModule');

    // 一覧の中身を入れ替えても、表示を作り直さないと、無くなった項目が一覧に残る
    assert.deepStrictEqual(harness.listedModuleNames(), [MODULE_NAME]);
    assert.strictEqual(harness.treeRefreshCount(), before + 1);
  });

  test('should keep the preview and warn when the source of the clicked module cannot be read', () => {
    listTwoModules();
    const shown = harness.previewHtml();
    fs.rmSync(harness.sourcePath);

    harness.clickListedModule('secondModule');

    assert.strictEqual(harness.previewHtml(), shown);
    assert.deepStrictEqual(harness.warnings(), [`Failed to read the file: ${harness.sourcePath}`]);
  });

  test('should keep the module list when the source of the clicked module cannot be read', () => {
    listTwoModules();
    fs.rmSync(harness.sourcePath);

    harness.clickListedModule('secondModule');

    assert.deepStrictEqual(harness.listedModuleNames(), [MODULE_NAME, 'secondModule']);
  });
});

suite('HCPController - Event - onDidSaveTextDocument', () => {
  let harness: ControllerHarness;
  let restoreStubs: (() => void)[];

  /** 選択中のモジュールと同じ名前のモジュールを持つ、別のファイル */
  let otherPath: string;

  setup(() => {
    harness = setupController();
    restoreStubs = [];
    otherPath = path.join(path.dirname(harness.sourcePath), 'other.hcp');
    fs.writeFileSync(otherPath, `\\module ${MODULE_NAME}\n\t\\mod OtherOnly\n`);
  });

  teardown(() => {
    for (const restore of restoreStubs.reverse()) {
      restore();
    }
    harness.dispose();
  });

  test('should keep the preview and SVG export on the selected source when a namesake in another file is saved', async () => {
    const selectedPreview = harness.previewHtml();

    // 同じ名前のモジュールを持つ別のファイルを、エディタで開いて保存する。
    // 一覧にも表示していないファイルの保存は、読む前に除かれるので、確かめにならない
    harness.showInEditor(otherPath);
    harness.fireSave(otherPath);

    assert.strictEqual(harness.previewHtml(), selectedPreview);

    // 形式の一覧から SVG を選ぶ。選べないと savePreview は何も知らせずに戻るので、ここで失敗させる
    restoreStubs.push(stubProperty(vscode.window, 'showQuickPick', (items: vscode.QuickPickItem[]) => {
      const svgItem = items.find(item => item.label === 'SVG');
      assert.ok(svgItem, 'the format list should offer SVG');
      return Promise.resolve(svgItem);
    }));

    // savePreview は非同期の書き込みを開始して戻るので、FileManager の完了通知まで待つ。
    // 保存に至らずに別のことを知らせてきたときは、その文言を理由にして失敗させる
    const written = new Promise<void>((resolve, reject) => {
      restoreStubs.push(stubProperty(vscode.window, 'showInformationMessage', (message: string) => {
        if (message.startsWith('Preview saved to')) {
          resolve();
        } else {
          reject(new Error(message));
        }
      }));
      restoreStubs.push(stubProperty(vscode.window, 'showErrorMessage', (message: string) => reject(new Error(message))));
    });
    await Promise.all([harness.runCommand('hcpworks.savePreview'), written]);

    const svg = fs.readFileSync(path.join(path.dirname(harness.sourcePath), `sample_${MODULE_NAME}.svg`), 'utf8');
    assert.ok(svg.includes('処理を実行する'));
    assert.ok(!svg.includes('OtherOnly'));
    assert.ok(selectedPreview.includes(svg));
  });

  test('should not redraw the preview when another file is saved', () => {
    // 描き直すと Webview の内容を丸ごと入れ替える。プレビューに関係の無い保存では、描き直さない。
    // 一覧に表示しているファイルの保存で確かめる(一覧にも表示していないファイルは、読む前に除かれる)
    harness.showInEditor(otherPath);
    const before = harness.htmlUpdateCount();

    harness.fireSave(otherPath);

    assert.strictEqual(harness.htmlUpdateCount(), before);
  });

  test('should redraw the preview when the selected source is saved', () => {
    // エディタを別のファイルへ切り替えて、一覧が別のファイルを表示している状態から始める。
    // 一覧が選択中のファイルを表示しているときしか描き直さない誤りを、ここで拾う
    harness.showInEditor(otherPath);
    fs.writeFileSync(harness.sourcePath, `\\module ${MODULE_NAME}\n\t\\mod UpdatedSelected\n`);

    harness.fireSave(harness.sourcePath);

    assert.ok(harness.previewHtml().includes('UpdatedSelected'));
  });

  test('should not switch the module list when a file other than the listed one is saved', () => {
    // 一覧は、開いているエディタのファイルを表示する。すべて保存したときや、別のエディタへ移った後に
    // 前のファイルの自動保存が走ったときは、開いていないファイルの保存が届く。
    // プレビュー中のファイルの保存で確かめる(プレビューにも関係の無いファイルは、読む前に除かれる)
    const listedPath = path.join(path.dirname(harness.sourcePath), 'listed.hcp');
    fs.writeFileSync(listedPath, '\\module listedModule\n\t\\mod ListedBody\n');
    harness.showInEditor(listedPath);
    const before = harness.treeRefreshCount();

    harness.fireSave(harness.sourcePath);

    assert.deepStrictEqual(harness.listedModuleNames(), ['listedModule']);
    assert.strictEqual(harness.treeRefreshCount(), before);
  });

  test('should not read a saved file that is neither listed nor previewed', () => {
    const unrelatedPath = path.join(path.dirname(harness.sourcePath), 'unrelated.hcp');
    fs.writeFileSync(unrelatedPath, '\\module unrelatedModule\n\t\\mod UnrelatedBody\n');

    // 読み込んだファイルを記録する。例外の有無で確かめると、読んでから例外を握りつぶす実装を見逃す
    const readPaths: string[] = [];
    const readFile = FileManager.prototype.convertFileContent;
    restoreStubs.push(stubProperty(
      FileManager.prototype,
      'convertFileContent',
      function (this: FileManager, filePath: string): string {
        readPaths.push(filePath);
        return readFile.call(this, filePath);
      }
    ));

    harness.fireSave(unrelatedPath);

    assert.deepStrictEqual(readPaths, []);
  });

  test('should list the modules again when the listed file is saved', () => {
    fs.writeFileSync(harness.sourcePath, `\\module ${MODULE_NAME}\n\t\\mod UpdatedSelected\n\\module addedModule\n\t\\mod AddedBody\n`);

    harness.fireSave(harness.sourcePath);

    assert.deepStrictEqual(harness.listedModuleNames(), [MODULE_NAME, 'addedModule']);
  });

  test('should list the first module added to a listed file that had no modules', () => {
    // モジュールの無いファイルを表示しているときも、一覧はどのファイルを表示しているかを覚えている
    const emptyPath = path.join(path.dirname(harness.sourcePath), 'empty.hcp');
    fs.writeFileSync(emptyPath, '');
    harness.showInEditor(emptyPath);
    fs.writeFileSync(emptyPath, '\\module firstModule\n\t\\mod FirstBody\n');

    harness.fireSave(emptyPath);

    assert.deepStrictEqual(harness.listedModuleNames(), ['firstModule']);
  });

  test('should redraw the selected module on a configuration change while the module list shows a namesake in another file', () => {
    // 選択中のファイルを保存して、書き換えた内容を選択中にする。
    // その後にエディタを別のファイルへ切り替えると、一覧は別のファイルの内容になる
    fs.writeFileSync(harness.sourcePath, `\\module ${MODULE_NAME}\n\t\\mod UpdatedSelected\n`);
    harness.fireSave(harness.sourcePath);
    harness.showInEditor(otherPath);
    const before = harness.htmlUpdateCount();

    harness.fireConfigurationChange('hcpworks.SvgBgColor');

    assert.strictEqual(harness.htmlUpdateCount(), before + 1);
    assert.ok(harness.previewHtml().includes('UpdatedSelected'));
  });
});

suite('HCPController - Event - file change on disk', () => {
  let harness: ControllerHarness;

  /** プレビュー中のモジュールの本文を、ディスク上で書き換える(保存のイベントは起こさない) */
  const rewriteSource = (body: string): void => {
    fs.writeFileSync(harness.sourcePath, `\\module ${MODULE_NAME}\n\t\\mod ${body}\n`);
  };

  setup(() => {
    harness = setupController();
  });

  teardown(() => {
    harness.dispose();
  });

  test('should redraw the preview when the selected source changes on disk', async () => {
    rewriteSource('ChangedOnDisk');
    const before = harness.htmlUpdateCount();

    harness.fireFileChange(harness.sourcePath);
    await harness.waitForFileChange();

    assert.strictEqual(harness.htmlUpdateCount(), before + 1);
    assert.ok(harness.previewHtml().includes('ChangedOnDisk'));
  });

  test('should not redraw when the selected module is unchanged on disk', async () => {
    // 保存した直後は、保存のイベントですでに描き直している。
    // 監視からも同じ変化が届くので、ここで描き直すと二重になる
    rewriteSource('SavedBody');
    harness.fireSave(harness.sourcePath);
    const before = harness.htmlUpdateCount();

    harness.fireFileChange(harness.sourcePath);
    await harness.waitForFileChange();

    assert.strictEqual(harness.htmlUpdateCount(), before);
  });

  test('should keep the preview when the selected module is gone from the changed file', async () => {
    const shown = harness.previewHtml();
    fs.writeFileSync(harness.sourcePath, '\\module anotherName\n\t\\mod AnotherBody\n');

    harness.fireFileChange(harness.sourcePath);
    await harness.waitForFileChange();

    assert.strictEqual(harness.previewHtml(), shown);
  });

  test('should keep the preview when the changed file can no longer be read', async () => {
    const shown = harness.previewHtml();
    fs.rmSync(harness.sourcePath);

    harness.fireFileChange(harness.sourcePath);
    await harness.waitForFileChange();

    assert.strictEqual(harness.previewHtml(), shown);
  });

  test('should keep the preview when the changed file cannot be drawn', async () => {
    const shown = harness.previewHtml();

    // 半角スペース2文字のインデントは、描くときに例外になる。
    // 監視の待ち時間の後に投げると、受け取る相手がおらず、テストは未捕捉の例外として失敗する
    fs.writeFileSync(harness.sourcePath, `\\module ${MODULE_NAME}\n  \\mod WrongIndent\n`);

    harness.fireFileChange(harness.sourcePath);
    await harness.waitForFileChange();

    assert.strictEqual(harness.previewHtml(), shown);
  });

  test('should keep the selected module when a namesake in another file changes', async () => {
    const shown = harness.previewHtml();
    const otherPath = path.join(path.dirname(harness.sourcePath), 'other.hcp');
    fs.writeFileSync(otherPath, `\\module ${MODULE_NAME}\n\t\\mod OtherOnly\n`);

    harness.fireFileChange(otherPath);
    await harness.waitForFileChange();

    assert.strictEqual(harness.previewHtml(), shown);
  });

  test('should follow the newly selected file after the selection moves to another file', async () => {
    const otherPath = path.join(path.dirname(harness.sourcePath), 'other.hcp');
    fs.writeFileSync(otherPath, '\\module otherModule\n\t\\mod OtherBody\n');
    harness.runCommand('hcpworks.itemClicked', new ModuleTreeElement(otherPath, 'otherModule'));

    // 前に選択していたファイルの変化では、描き直さない
    rewriteSource('ChangedOnDisk');
    const before = harness.htmlUpdateCount();
    harness.fireFileChange(harness.sourcePath);
    await harness.waitForFileChange();
    assert.strictEqual(harness.htmlUpdateCount(), before);

    fs.writeFileSync(otherPath, '\\module otherModule\n\t\\mod OtherChanged\n');
    harness.fireFileChange(otherPath);
    await harness.waitForFileChange();
    assert.ok(harness.previewHtml().includes('OtherChanged'));
  });

  test('should list the modules again when the listed file changes on disk', async () => {
    fs.writeFileSync(harness.sourcePath, '\\module firstModule\n\t\\mod A\n\\module secondModule\n\t\\mod B\n');
    const before = harness.treeRefreshCount();

    harness.fireFileChange(harness.sourcePath);
    await harness.waitForFileChange();

    assert.deepStrictEqual(harness.listedModuleNames(), ['firstModule', 'secondModule']);
    assert.strictEqual(harness.treeRefreshCount(), before + 1);
  });

  test('should refresh the module list when a module is renamed on disk', async () => {
    // モジュールの数は変わらない。表示を作り直さないと、一覧に前の名前が残る
    fs.writeFileSync(harness.sourcePath, '\\module renamedModule\n\t\\mod 処理を実行する\n');
    const before = harness.treeRefreshCount();

    harness.fireFileChange(harness.sourcePath);
    await harness.waitForFileChange();

    assert.strictEqual(harness.treeRefreshCount(), before + 1);
  });

  test('should not refresh the module list when only the body of a module changes on disk', async () => {
    // 一覧に表示するのは、モジュールの名前と順だけである。本文が変わっても、一覧の表示は変わらない
    rewriteSource('BodyOnlyChanged');
    const before = harness.treeRefreshCount();

    harness.fireFileChange(harness.sourcePath);
    await harness.waitForFileChange();

    assert.deepStrictEqual(harness.listedModuleNames(), [MODULE_NAME]);
    assert.strictEqual(harness.treeRefreshCount(), before);
  });
});

suite('HCPController - Event - onDidChangeConfiguration', () => {
  let harness: ControllerHarness;

  setup(() => {
    harness = setupController();
  });

  teardown(() => {
    harness.dispose();
  });

  test('should have rendered the preview once before any configuration change', () => {
    assert.strictEqual(harness.htmlUpdateCount(), 1);
  });

  test('should refresh the preview exactly once for each preview-affecting setting', () => {
    const sections = ['hcpworks.SvgBgColor', 'hcpworks.WireColorTable', 'hcpworks.headerDisplay'];

    for (const section of sections) {
      const before = harness.htmlUpdateCount();

      harness.fireConfigurationChange(section);

      // 2回描画されると、パースからSVG生成までが丸ごと二重に走る
      assert.strictEqual(
        harness.htmlUpdateCount(),
        before + 1,
        `changing ${section} should refresh the preview exactly once`
      );
    }
  });

  test('should not refresh the preview for an unrelated setting', () => {
    const before = harness.htmlUpdateCount();

    harness.fireConfigurationChange('editor.fontSize');

    assert.strictEqual(harness.htmlUpdateCount(), before);
  });
});
