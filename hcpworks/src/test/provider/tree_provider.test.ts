import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { ModuleTreeProvider } from '../../provider/tree_provider';

const filePath = path.join(path.sep, 'work', 'charts', 'main.hcp');

suite('ModuleTreeProvider - Method - getTreeItem', () => {
  test('should open the preview of a module when it is clicked', () => {
    const provider = new ModuleTreeProvider();
    provider.updateRootElements(filePath, [{ name: 'sampleModule', content: ['\t\\mod 処理を実行する'] }]);
    const element = provider.getRootElements()[0];

    const treeItem = provider.getTreeItem(element) as vscode.TreeItem;

    assert.strictEqual(treeItem.command?.command, 'hcpworks.itemClicked');
    assert.strictEqual(treeItem.command?.arguments?.[0], element);
  });
});

suite('ModuleTreeProvider - Method - updateRootElements', () => {
  test('should give no notice for a file with modules', () => {
    const provider = new ModuleTreeProvider();

    provider.updateRootElements(filePath, [{ name: 'sampleModule', content: [] }]);

    assert.deepStrictEqual(provider.getRootElements().map((element) => element.name), ['sampleModule']);
    assert.strictEqual(provider.getNotice(), undefined);
  });

  test('should list no elements and give a notice for a file without modules', () => {
    const provider = new ModuleTreeProvider();

    provider.updateRootElements(filePath, []);

    // 案内を要素として並べると、クリックできる行になる。
    // 案内をクリックして空のプレビューが開いた不具合は、そこから出た
    assert.deepStrictEqual(provider.getRootElements(), []);
    assert.strictEqual(provider.getNotice(), 'モジュールが存在しません。');
  });

  test('should list no elements and give a notice for a file that could not be read', () => {
    const provider = new ModuleTreeProvider();

    provider.updateRootElements(filePath, undefined);

    assert.deepStrictEqual(provider.getRootElements(), []);
    assert.strictEqual(provider.getNotice(), 'ファイルを読み込めません。');
  });
});
