import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { ModuleTreeProvider } from '../../provider/tree_provider';

suite('ModuleTreeProvider - Method - getTreeItem', () => {
  const filePath = path.join(path.sep, 'work', 'charts', 'main.hcp');

  test('should open the preview of a module when it is clicked', () => {
    const provider = new ModuleTreeProvider();
    provider.updateRootElements(filePath, [{ name: 'sampleModule', content: ['\t\\mod 処理を実行する'] }]);
    const element = provider.getRootElements()[0];

    const treeItem = provider.getTreeItem(element) as vscode.TreeItem;

    assert.strictEqual(treeItem.command?.command, 'hcpworks.itemClicked');
    assert.strictEqual(treeItem.command?.arguments?.[0], element);
  });

  test('should not open a preview when the notice for a file without modules is clicked', () => {
    const provider = new ModuleTreeProvider();
    provider.updateRootElements(filePath, []);
    const element = provider.getRootElements()[0];

    const treeItem = provider.getTreeItem(element) as vscode.TreeItem;

    // 案内にコマンドを付けると、クリックで空のプレビューが開く。
    // 元ファイルのパスが空のまま選択中になり、画像の保存先も決まらなくなる
    assert.strictEqual(treeItem.label, 'モジュールが存在しません。');
    assert.strictEqual(treeItem.command, undefined);
  });
});
