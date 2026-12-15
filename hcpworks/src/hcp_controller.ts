import * as vscode from 'vscode';

import { ModuleTreeProvider } from './provider/tree_provider';
import { ModuleTreeElement } from './provider/tree_element';
import { NumberInputViewProvider } from './provider/webview_settings';

import { SvgContent } from './svg_content';
import { PreviewManager } from './preview_manager';

import { ConfigManager } from './utils/config_manager';
import { FileManager } from './utils/file_manager';
import { FileChangeWatcher } from './utils/file_change_watcher';
import { buildSavePathBase } from './utils/save_path';

import { ParseInfo4Render } from './parse/parse_info_4_render';
import { ProcessLineProcessor } from './parse/line_info_list_process';
import { DataLineProcessor } from './parse/line_info_list_data';
import { LineInfo } from './parse/line_info';
import { cleanTextLines, extractTables, extractModuleMeta, parseModules, Module } from './parse/file_parse';
import { SVGRenderer } from './render/render_main';

import { HCPFoldingRangeProvider } from './provider/folding_provider';

import { TIMEOUT } from './extension';
import { HCP_ID, isHcpDocument } from './utils/hcp_document';

/** モジュールを見分ける情報。モジュールは、ファイルと名前で見分ける */
interface ModuleRef {
  /** モジュールのあるファイルのフルパス */
  readonly filePath: string;

  /** モジュール名 */
  readonly name: string;
}

/**
 * プレビューの対象にしているモジュール
 *
 * モジュール一覧の要素(ModuleTreeElement)とは別に持つ。一覧の要素は、どのモジュールかを指定するだけで、
 * 本文を持たない。本文は、プレビューするときに元ファイルから読む。
 */
interface PreviewTarget extends ModuleRef {
  /** モジュールの本文。元ファイルから読んだ行 */
  readonly content: string[];
}

/**
 * アプリケーション全体を制御するコントローラ
 */
export class HCPController {
  private context: vscode.ExtensionContext;

  private moduleTreeProvider: ModuleTreeProvider;
  private numberInputViewProvider: NumberInputViewProvider;

  private previewManager: PreviewManager;
  private configManager: ConfigManager;
  private fileManager: FileManager;

  /** プレビュー中のモジュールの元ファイルを見張る */
  private previewSourceWatcher: FileChangeWatcher;
  /** モジュール一覧に表示しているファイルを見張る */
  private listedFileWatcher: FileChangeWatcher;

  /** モジュール一覧のビュー。initialize() で作る */
  private moduleTreeView: vscode.TreeView<ModuleTreeElement> | undefined;

  /** プレビュー中のモジュール。まだ何もプレビューしていないときは undefined */
  private previewTarget: PreviewTarget | undefined;
  /** previewTarget を描いた結果。previewTarget と同時に入れ替える */
  private currentSvgContent: SvgContent | undefined;
  private configedLevelLimit: number = 0;

  constructor(
    context: vscode.ExtensionContext,
    configManager: ConfigManager,
    fileManager: FileManager
  ) {
    this.context = context;
    this.configManager = configManager;
    this.fileManager = fileManager;

    // 初期化
    this.moduleTreeProvider = new ModuleTreeProvider();
    this.numberInputViewProvider = new NumberInputViewProvider(context.extensionUri);
    this.previewManager = new PreviewManager(context.extensionUri);

    // 保存を通らないディスク上の変化(Gitの操作など)にも、プレビューと一覧を追従させる
    this.previewSourceWatcher = new FileChangeWatcher(() => this.followPreviewSource());
    this.listedFileWatcher = new FileChangeWatcher((filePath) => this.followListedFile(filePath));
    context.subscriptions.push(this.previewSourceWatcher, this.listedFileWatcher);
  }

  /**
   * 拡張機能の初期化
   */
  public initialize(): void {
    // ツリービューの初期化
    this.moduleTreeView = vscode.window.createTreeView('hcpworks-View', {
      treeDataProvider: this.moduleTreeProvider
    });
    this.context.subscriptions.push(this.moduleTreeView);

    // コマンド登録
    this.registerCommands();

    // プロバイダー登録
    this.registerProviders();

    // viewを登録
    this.registerWebview();

    // イベント登録
    this.registerEvents();

    // 起動時のチェック処理
    this.checkOnStartup();
  }

  /**
   * プロバイダーを登録する
   */
  private registerProviders(): void {
    this.context.subscriptions.push(
      vscode.languages.registerFoldingRangeProvider(
        { language: HCP_ID },
        new HCPFoldingRangeProvider()
      )
    );
  }

  /**
   * コマンドを登録する
   */
  private registerCommands(): void {
    // モジュール一覧表示コマンド
    this.context.subscriptions.push(
      vscode.commands.registerCommand('hcpworks.listingModule', () => {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
          vscode.window.showWarningMessage('No active editor found');
          return;
        }

        // HCPファイル判定
        if (!isHcpDocument(editor.document)) {
          vscode.window.showWarningMessage(`Current file is not ${HCP_ID.toUpperCase()} file`);
          return;
        }

        // モジュールツリーを更新する
        this.listFile(editor.document.uri.fsPath);
      }),

      vscode.commands.registerCommand('hcpworks.itemClicked', (item: ModuleTreeElement) => {
        this.previewListedModule(item);
      }),

      vscode.commands.registerCommand('hcpworks.refreshPreview', () => {
        this.refreshPreviewFromSource();
      }),

      vscode.commands.registerCommand('hcpworks.resetPreviewView', () => {
        if (!this.previewManager.resetView()) {
          vscode.window.showInformationMessage('No preview panel available to reset.');
        }
      }),

      vscode.commands.registerCommand('hcpworks.savePreview', async () => {
        if (!this.previewManager.getPreviewPanel()) {
          vscode.window.showInformationMessage('No preview panel available to save.');
          return;
        }
        if (!this.currentSvgContent) {
          vscode.window.showInformationMessage('No Svg Content to save.');
          return;
        }

        // 出力形式を選択する(ラベル右の description は薄い文字で表示される)
        interface FormatQuickPickItem extends vscode.QuickPickItem {
          format: 'svg' | 'png' | 'jpeg' | 'webp';
          ext: string;
        }
        const formatItems: FormatQuickPickItem[] = [
          { label: 'PNG', description: '標準。文字や線をきれいに出力したい場合に適している。', format: 'png', ext: '.png' },
          { label: 'SVG', description: '拡大・再編集向け。線や図形を劣化なく扱える。', format: 'svg', ext: '.svg' },
          { label: 'WebP', description: '軽量化向け。環境によっては表示できない場合がある。', format: 'webp', ext: '.webp' },
          { label: 'JPEG', description: '非可逆圧縮。文字や細線は滲みやすい。', format: 'jpeg', ext: '.jpg' },
        ];
        const picked = await vscode.window.showQuickPick(formatItems, {
          placeHolder: 'Select the format to save the preview as',
        });
        if (!picked) {
          // キャンセルされた場合は何もしない
          return;
        }

        // 拡張子を除いた共通の保存ベースパスを作成する
        const savePathBase = buildSavePathBase(
          this.currentSvgContent.getSourcePath(),
          this.currentSvgContent.getName()
        );

        if (picked.format === 'svg') {
          const svgContent = this.currentSvgContent.getSvgContent();
          this.fileManager.saveSvgToFile(savePathBase + picked.ext, svgContent);
        } else {
          // ラスタ形式はWebview側でラスタライズした結果を受け取って保存する
          try {
            const dataUrl = await this.previewManager.exportImage(picked.format);
            this.fileManager.saveImageToFile(savePathBase + picked.ext, dataUrl);
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            vscode.window.showErrorMessage(`Failed to export ${picked.label}: ${message}`);
          }
        }
      }),

      vscode.commands.registerCommand('hcpworks.configLevelLimit', () => {
        const levelLimit = this.numberInputViewProvider.getLevelLimit();
        if (levelLimit !== this.configedLevelLimit) {
          this.configedLevelLimit = this.numberInputViewProvider.getLevelLimit();
          console.log(`Level Limit: ${this.configedLevelLimit}`);
          this.redrawSelectedPreview();
        }
      }),
    );
  }

  /**
   * viewを登録する
   */
  private registerWebview(): void {
    this.context.subscriptions.push(
      vscode.window.registerWebviewViewProvider(
        'hcpworks-numberInputView',
        this.numberInputViewProvider
      )
    );
  }

  /**
   * イベントを登録する
   */
  private registerEvents(): void {
    // ファイル表示時のイベント登録
    this.context.subscriptions.push(
      vscode.workspace.onDidOpenTextDocument((e) => {
        setTimeout(() => {
          if (isHcpDocument(e)) {
            vscode.commands.executeCommand('hcpworks.listingModule');
          }
        }, TIMEOUT);    // イベント発生直後は状態が完全でないため、一定時間待機する
      })
    );

    // エディタ切り替え時のイベント登録
    this.context.subscriptions.push(
      vscode.window.onDidChangeActiveTextEditor((e) => {
        if (e && isHcpDocument(e.document)) {
          vscode.commands.executeCommand('hcpworks.listingModule');
        }
      })
    );

    // ファイル保存時のイベント登録
    this.context.subscriptions.push(
      vscode.workspace.onDidSaveTextDocument((document) => {
        // .hcp ファイルのみを対象とする
        if (isHcpDocument(document)) {
          const filePath = document.uri.fsPath;

          // 一覧にもプレビューにも関係の無いファイルは、読まない
          if (!this.isListedFile(filePath) && !this.isPreviewedFile(filePath)) {
            return;
          }

          // 読み込みと解析は1回だけ行い、結果を一覧とプレビューの両方へ渡す
          const modules = this.readModules(filePath);

          // モジュールツリーを更新する(保存されたのが、一覧に表示しているファイルのときだけ作り直す)
          this.relistFrom(filePath, modules);

          // プレビューを更新する(保存されたのが、プレビュー中のモジュールの元ファイルのときだけ描き直す)
          this.redrawPreviewFrom(filePath, modules);
        }
      })
    );

    // 設定変更を監視
    this.context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        let isUpdatePreview = false;

        if (event.affectsConfiguration('hcpworks.SvgBgColor')) {
          isUpdatePreview = true;
        }

        if (event.affectsConfiguration('hcpworks.WireColorTable')) {
          isUpdatePreview = true;
        }

        // 個別キーではなくセクション単位で監視し、表示項目が増えても追従不要にする
        if (event.affectsConfiguration('hcpworks.headerDisplay')) {
          isUpdatePreview = true;
        }

        if (isUpdatePreview) {
          this.redrawSelectedPreview();
        }
      })
    );
  }

  /**
   * 起動時の更新処理
   */
  private checkOnStartup(): void {
    // 初期値を取得
    this.configedLevelLimit = this.numberInputViewProvider.getLevelLimit();

    // 起動時にhcpファイルが開いている場合はモジュールツリーを更新
    const editor = vscode.window.activeTextEditor;
    if (editor && isHcpDocument(editor.document)) {
      vscode.commands.executeCommand('hcpworks.listingModule');
    }
  }

  /**
   * ファイルを読み、モジュールに分ける
   *
   * 読み込み・文字コードの変換・解析は、ここだけで行う。一覧もプレビューも、ここで得たモジュールを受け取る。
   *
   * @throws ファイルを読めないとき
   */
  private readModules(filePath: string): Module[] {
    return parseModules(this.fileManager.convertFileContent(filePath));
  }

  /**
   * 開いているエディタのファイルを、モジュール一覧に表示する
   *
   * 一覧に表示するファイルを切り替えるのは、ここだけである。
   * 読み込めないファイル(ディスクから消えたファイルのエディタなど)でも、一覧の対象はそのファイルへ移す。
   * 移さないと、一覧が前のファイルのまま残り、開いているエディタと食い違う。
   * 対象が移っていれば、ファイルが戻ったときに、保存や監視で一覧が作り直される。
   *
   * @param filePath - 開いているエディタのファイルのフルパス
   */
  private listFile(filePath: string): void {
    let modules: Module[] | undefined;
    try {
      modules = this.readModules(filePath);
    } catch {
      modules = undefined;
    }
    this.showModuleList(filePath, modules);
  }

  /**
   * モジュール一覧に、指定したファイルのモジュールを表示する
   *
   * 一覧の中身、ビューに出す案内、見張るファイルは、ここだけで入れ替える。
   * 別々に入れ替えると、モジュールを足した後に案内が残る、といった食い違いが起きる。
   *
   * @param filePath - 一覧に表示するファイルのフルパス
   * @param modules - そのファイルを読み込んだもの。読み込めなかったときは undefined
   */
  private showModuleList(filePath: string, modules: Module[] | undefined): void {
    this.moduleTreeProvider.updateRootElements(filePath, modules);
    this.moduleTreeProvider.refresh();
    if (this.moduleTreeView !== undefined) {
      this.moduleTreeView.message = this.moduleTreeProvider.getNotice();
    }
    this.listedFileWatcher.watch(filePath);
  }

  /**
   * 読み込んだファイルが一覧に表示しているファイルなら、その内容で一覧を作り直す
   *
   * 保存と、無くなったモジュールのクリックで使う。ほかのファイルを渡されたときは、何もしない。
   * 一覧に表示するファイルを切り替えるのは、エディタの切り替え(listFile)だけである。
   * 保存で切り替えると、開いているエディタと一覧が食い違う。すべて保存したときや、
   * 別のエディタへ移った後に前のファイルの自動保存が走ったときが当たる。
   *
   * @param filePath - 読み込んだファイルのフルパス
   * @param modules - そのファイルを読み込んだもの
   */
  private relistFrom(filePath: string, modules: Module[]): void {
    if (!this.isListedFile(filePath)) {
      return;
    }
    this.showModuleList(filePath, modules);
  }

  /** 指定したファイルを、モジュール一覧に表示しているかを判定する */
  private isListedFile(filePath: string): boolean {
    return filePath === this.moduleTreeProvider.getListedFilePath();
  }

  /**
   * 指定したファイルが、プレビュー中のモジュールの元ファイルかを判定する
   *
   * プレビューを閉じているときは、どのファイルでも false を返す。
   */
  private isPreviewedFile(filePath: string): boolean {
    return this.previewManager.getPreviewPanel() !== undefined && filePath === this.previewTarget?.filePath;
  }

  /**
   * 一覧に表示しているファイルがディスク上で変わったときに、一覧を作り直す
   */
  private followListedFile(filePath: string): void {
    let modules: Module[];
    try {
      modules = this.readModules(filePath);
    } catch {
      // ファイルが消えたときなど。読めなければ、前の一覧を残す
      return;
    }

    // 保存した直後は、保存のイベントですでに同じ内容を一覧している。一覧を入れ替えるのは、変わったときだけにする
    if (!this.moduleTreeProvider.isShowing(filePath, modules)) {
      this.showModuleList(filePath, modules);
    }
  }

  /**
   * プレビュー中のモジュールの元ファイルがディスク上で変わったときに、プレビューを描き直す
   *
   * 一覧は書き換えない。一覧が別のファイルを表示していても、プレビュー中のファイルだけを読む。
   */
  private followPreviewSource(): void {
    if (!this.previewManager.getPreviewPanel() || !this.previewTarget) {
      return;
    }

    let modules: Module[];
    try {
      modules = this.readModules(this.previewTarget.filePath);
    } catch {
      // ファイルが消えたときなど。読めなければ、前の表示を残す
      return;
    }

    const latest = HCPController.findLatestTarget(modules, this.previewTarget);
    if (latest === undefined) {
      // モジュールが無くなったときは、前の表示を残す
      return;
    }
    if (HCPController.hasSameLines(latest.content, this.previewTarget.content)) {
      // 保存した直後は、保存のイベントですでに描き直している。モジュールに関係の無い変更でも描き直さない
      return;
    }

    try {
      this.updatePreviewByTarget(latest);
    } catch {
      // 書き換え後の内容を描けないとき(インデントの誤りなど)は、前の表示を残す。
      // ここは監視の待ち時間の後に呼ばれるので、投げた例外を受け取る呼び出し元がいない
    }
  }

  /**
   * プレビュー中のモジュールを、元ファイルから読み直して描き直す(Refresh Preview)
   *
   * followPreviewSource を手で起こすもので、同じく一覧は読まず、書き換えもしない。
   * 違いは、内容が前と同じでも描き直すことである。
   */
  private refreshPreviewFromSource(): void {
    if (!this.previewManager.getPreviewPanel() || !this.previewTarget) {
      return;
    }

    let modules: Module[];
    try {
      modules = this.readModules(this.previewTarget.filePath);
    } catch {
      // 元ファイルを読めないときは、前の表示を残す
      return;
    }
    this.redrawPreviewFrom(this.previewTarget.filePath, modules);
  }

  /**
   * 読み込んだファイルがプレビュー中のモジュールの元ファイルなら、その最新の内容でプレビューを描き直す
   *
   * 保存と Refresh Preview で使う。ここではファイルを読まない。
   * 内容が前と同じでも描き直す。同じ名前のモジュールが無くなっていたら、前の表示を残す。
   *
   * ほかのファイルのモジュールを渡されたときは、何もしない。ここで確かめないと、
   * 別のファイルにある同じ名前のモジュールを、プレビュー中のモジュールとして描いてしまう。
   *
   * @param filePath - 読み込んだファイルのフルパス
   * @param modules - そのファイルを読み込んだもの
   */
  private redrawPreviewFrom(filePath: string, modules: Module[]): void {
    const current = this.previewTarget;
    if (current === undefined || !this.isPreviewedFile(filePath)) {
      return;
    }

    const latest = HCPController.findLatestTarget(modules, current);
    if (latest === undefined) {
      return;
    }

    // 描けない内容のときの例外は、コマンドやイベントの呼び出し元(VS Code)へそのまま渡す
    this.updatePreviewByTarget(latest);
  }

  /**
   * モジュール一覧でクリックされたモジュールをプレビューする
   *
   * 一覧の要素は、どのファイルのどの名前かを指定するためだけに使い、本文は元ファイルから読む。
   * 一覧は、ファイルより古いことがある。読めないときは、プレビューを変えずに知らせる。
   *
   * @param item - クリックされたモジュール
   */
  private previewListedModule(item: ModuleRef): void {
    let modules: Module[];
    try {
      modules = this.readModules(item.filePath);
    } catch {
      // 一覧は前のまま残す(監視での追従と同じ)
      vscode.window.showWarningMessage(`Failed to read the file: ${item.filePath}`);
      return;
    }

    const target = HCPController.findLatestTarget(modules, item);
    if (target === undefined) {
      // 一覧が古く、クリックされたモジュールはもうファイルに無い。
      // 読み込んだ内容で一覧を作り直して、無くなった項目を一覧から消す
      this.relistFrom(item.filePath, modules);
      vscode.window.showWarningMessage(`Module "${item.name}" no longer exists in ${item.filePath}`);
      return;
    }

    this.updatePreviewByTarget(target);
  }

  /**
   * 読み込み済みのモジュールの中から、同じ名前のモジュールを選び、プレビューの対象にする
   *
   * @param modules - ref のファイルを読み込んだもの
   * @param ref - 選ぶモジュール
   * @returns プレビューの対象。同じ名前のモジュールが無いときは undefined
   */
  private static findLatestTarget(modules: Module[], ref: ModuleRef): PreviewTarget | undefined {
    // 同じファイルに同じ名前のモジュールが複数あるときは、最後のものを使う。
    // 何番目かで見分ける案は採らない。理由は docs/records.md の
    // 「2026-12-15 同じファイルの同名モジュールは、何番目かで見分けない」にある
    let latest: PreviewTarget | undefined;
    for (const module of modules) {
      if (module.name === ref.name) {
        latest = { filePath: ref.filePath, name: module.name, content: module.content };
      }
    }
    return latest;
  }

  /** 2つの行の並びが同じか判定する */
  private static hasSameLines(a: string[], b: string[]): boolean {
    return a.length === b.length && a.every((line, index) => line === b[index]);
  }

  /**
   * SVGコンテンツを生成する
   */
  private createSvgContent(target: PreviewTarget): SvgContent {
    // モジュールのメタ情報を抽出する(\module 直下の \kind \scope)
    const { meta, remainingLines: afterMeta } = extractModuleMeta(target.content);

    // モジュール内の表ブロックを抽出する(空行を終端に用いるためcleanTextLinesより前に行う)
    const { tables, remainingLines } = extractTables(afterMeta);

    // コンテンツを新規作成
    const svgContent = new SvgContent()
      .setName(target.name)
      .setSourcePath(target.filePath)
      .setTextContent(cleanTextLines(remainingLines))
      .setTables(tables);

    // テキストファイルをパース
    const lineInfoList: LineInfo[] = [];
    for (const textContent of svgContent.getTextContent()) {
      const lineInfo = new LineInfo()
        .setTextOrg(textContent)
        .updateLevel()
        .updateType()
        .updateLineIO();
      lineInfoList.push(lineInfo);
    }

    // 処理部とデータ部の情報に分けて保持
    const processInfoList = ProcessLineProcessor.process(lineInfoList, this.configedLevelLimit);
    const dataInfoList = DataLineProcessor.process(lineInfoList);

    // レンダリング向けの情報を用意
    const parseInfo4Render = new ParseInfo4Render(processInfoList, dataInfoList);
    parseInfo4Render.mergeIoData();

    // レンダリング実行
    const renderer = new SVGRenderer(svgContent.getName(), parseInfo4Render)
      .setModuleMeta(meta)
      .setSvgBgColor(this.configManager.getConfigSvgBgColor())
      .setWireColorTable(this.configManager.getConfigWireColorTable())
      .setDisplayOptions(this.configManager.getConfigHeaderDisplayOptions());
    const svgText = renderer.render();

    return svgContent.setSvgContent(svgText);
  }

  /** 表示設定の変更を、現在プレビューしているモジュールに反映する */
  private redrawSelectedPreview(): void {
    if (this.previewManager.getPreviewPanel() && this.previewTarget) {
      this.updatePreviewByTarget(this.previewTarget);
    }
  }

  /**
   * 指定したモジュールを描いて、プレビューの対象にする
   */
  private updatePreviewByTarget(target: PreviewTarget): void {
    // SVG コンテンツを生成
    this.currentSvgContent = this.createSvgContent(target);
    this.previewTarget = target;
    this.previewSourceWatcher.watch(target.filePath);

    // プレビューパネルを取得または作成し、コンテンツを設定
    this.previewManager.updatePreview(this.currentSvgContent);
  }
}
