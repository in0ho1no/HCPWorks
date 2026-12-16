import * as vscode from 'vscode';
import { Module } from '../parse/file_parse';
import { ModuleTreeElement } from './tree_element';

/**
 * VSCode拡張機能のTreeViewにモジュールツリーを提供する。
 * モジュールの階層構造をVSCodeのUIで表示するためのデータプロバイダーとして機能する。
 * @implements {vscode.TreeDataProvider<ModuleTreeElement>}
 */
export class ModuleTreeProvider implements vscode.TreeDataProvider<ModuleTreeElement> {
  /**
   * ツリーデータの変更を通知するためのイベントエミッター
   * (refreshを拾えるようにする)
   * @private
   */
  private _onDidChangeTreeData: vscode.EventEmitter<ModuleTreeElement | undefined | void> = new vscode.EventEmitter<ModuleTreeElement | undefined | void>();
  /**
   * ツリーデータの変更を検知するためのイベント
   * (外部のコードがサブスクライブできるようにするための公開プロパティ)
   * @readonly
   */
  readonly onDidChangeTreeData: vscode.Event<ModuleTreeElement | undefined | void> = this._onDidChangeTreeData.event;

  /**
   * ツリーのルート要素を格納する配列
   * @private
   */
  private rootElements: ModuleTreeElement[];

  /**
   * 一覧に表示しているファイルのフルパス。まだ何も表示していないときは undefined
   *
   * 要素のパスからは求めず、ここに持つ。モジュールの無いファイルを表示しているときも、
   * どのファイルを表示しているかが分かるようにするためである。
   * @private
   */
  private listedFilePath: string | undefined;

  /**
   * 一覧に項目が無いときに、一覧のビューに出す案内。項目があるときは undefined
   *
   * 案内は、要素として一覧に並べない。並べるとクリックできる行になり、モジュールと同じ扱いを受ける。
   * @private
   */
  private notice: string | undefined;

  /** モジュールの無いファイルを表示しているときの案内 */
  private static readonly NOTICE_NO_MODULES = 'モジュールが存在しません。';

  /** 読み込めないファイルを表示しているときの案内 */
  private static readonly NOTICE_UNREADABLE = 'ファイルを読み込めません。';

  /**
   * ModuleTreeProviderのインスタンスを作成する
   */
  constructor() {
    this.rootElements = [];
  }

  /**
   * 指定された要素に対応するVSCodeのTreeItemを返す(必須APIの1つ)
   * @param {ModuleTreeElement} element - ツリー要素
   * @returns {vscode.TreeItem | Thenable<vscode.TreeItem>} 対応するVSCodeのTreeItem
   */
  getTreeItem(element: ModuleTreeElement): vscode.TreeItem | Thenable<vscode.TreeItem> {
    const collapsibleState =
      element.children.length > 0
        ? vscode.TreeItemCollapsibleState.Collapsed
        : vscode.TreeItemCollapsibleState.None;
    const treeItem = new vscode.TreeItem(element.name, collapsibleState);

    // 要素は、すべてモジュールである。クリックでプレビューする
    treeItem.command = {
      command: 'hcpworks.itemClicked',
      title: 'HCPWorks: Item Clicked',
      arguments: [element]
    };
    return treeItem;
  }

  /**
   * 指定された要素の子要素を返す(必須APIの1つ)
   * 要素が指定されていない場合はルート要素を返す
   * @param {ModuleTreeElement} [element] - 親要素（省略可能）
   * @returns {vscode.ProviderResult<ModuleTreeElement[]>} 子要素の配列
   */
  getChildren(element?: ModuleTreeElement): vscode.ProviderResult<ModuleTreeElement[]> {
    return element
      ? element.children
      : this.rootElements;
  }

  /**
   * ツリーが変更されたことをVSCodeに通知する
   */
  // treeviewそのものの更新
  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  /**
   * 指定したファイルのモジュールで、ルート要素と案内を更新する
   *
   * ファイルの読み込みと解析は、呼び出し側が行う。ここでは解析しない。
   * モジュールの無いファイルと読み込めないファイルでは、ルート要素は空になり、案内が入る。
   * @param {string} filePath - 一覧に表示するファイルのフルパス
   * @param {Module[] | undefined} modules - そのファイルを解析して得たモジュールの配列。読み込めなかったときは undefined
   */
  updateRootElements(filePath: string, modules: Module[] | undefined): void {
    this.listedFilePath = filePath;
    this.rootElements = (modules ?? []).map((module) => new ModuleTreeElement(filePath, module.name));
    this.notice = ModuleTreeProvider.noticeFor(modules);
  }

  /**
   * 一覧に表示しているファイルのフルパスを返す
   * @returns {string | undefined} フルパス。まだ何も表示していないときは undefined
   */
  getListedFilePath(): string | undefined {
    return this.listedFilePath;
  }

  /**
   * 一覧のビューに出す案内を返す
   * @returns {string | undefined} 案内。一覧に項目があるときは undefined
   */
  getNotice(): string | undefined {
    return this.notice;
  }

  /**
   * いま表示している内容が、指定したファイルのモジュールと同じかを判定する
   *
   * 比べるのは、一覧に表示するものだけである(ファイル、案内、モジュールの名前と順)。モジュールの本文は比べない。
   * 読み込めないファイルとして表示しているときは、案内が違うので、同じにならない。
   * @param {string} filePath - 比べるファイルのフルパス
   * @param {Module[]} modules - そのファイルを解析して得たモジュールの配列
   * @returns {boolean} 同じなら true
   */
  isShowing(filePath: string, modules: Module[]): boolean {
    return filePath === this.listedFilePath
      && this.notice === ModuleTreeProvider.noticeFor(modules)
      && this.rootElements.length === modules.length
      && this.rootElements.every((element, index) => element.name === modules[index].name);
  }

  /**
   * モジュールの配列に合う案内を返す
   * @private
   */
  private static noticeFor(modules: Module[] | undefined): string | undefined {
    if (modules === undefined) {
      return ModuleTreeProvider.NOTICE_UNREADABLE;
    }
    return modules.length === 0 ? ModuleTreeProvider.NOTICE_NO_MODULES : undefined;
  }

  getRootElements(): ModuleTreeElement[] {
    return this.rootElements;
  }
}
