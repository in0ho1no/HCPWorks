import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { FileChangeWatcher } from '../../utils/file_change_watcher';

/** VS Code へ依頼された監視の記録 */
interface RequestedWatcher {
  /** 見張るよう依頼されたフォルダ */
  folder: string;

  /** 依頼されたパターン */
  pattern: string;

  /** 解除されたか */
  disposed: boolean;

  /** 変更の通知を受け取る関数。変更を受け取らない依頼なら、登録されても空のままにする */
  changeListeners: ((uri: vscode.Uri) => void)[];

  /** 作成の通知を受け取る関数。作成を受け取らない依頼なら、登録されても空のままにする */
  createListeners: ((uri: vscode.Uri) => void)[];
}

suite('FileChangeWatcher', () => {
  // 実際のファイルは使わない。監視は VS Code へ依頼するだけで、ファイルには触れないためである
  const folder = path.join(path.sep, 'work', 'charts');
  const target = path.join(folder, 'main.hcp');

  let requested: RequestedWatcher[];
  let notified: string[];
  let watcher: FileChangeWatcher;
  let restoreApi: () => void;

  /** 解除されていない監視のすべてへ、ファイルが変更されたことを知らせる */
  const fireChange = (filePath: string): void => {
    for (const request of requested.filter((candidate) => !candidate.disposed)) {
      for (const listener of request.changeListeners) {
        listener(vscode.Uri.file(filePath));
      }
    }
  };

  /** 解除されていない監視のすべてへ、ファイルが作成されたことを知らせる */
  const fireCreate = (filePath: string): void => {
    for (const request of requested.filter((candidate) => !candidate.disposed)) {
      for (const listener of request.createListeners) {
        listener(vscode.Uri.file(filePath));
      }
    }
  };

  /** 変化をまとめて知らせ終わるまで待つ */
  const waitForNotification = (): Promise<void> => new Promise<void>((resolve) => {
    setTimeout(resolve, FileChangeWatcher.DELAY_MS + 20);
  });

  setup(() => {
    requested = [];
    notified = [];

    // 実VSCodeの workspace.createFileSystemWatcher は実際に監視を始めるため、依頼を記録するだけのものへ差し替える。
    // 変更と作成は別々に知らせる。受け取らないと依頼された種類は、実VSCodeと同じく届けない
    const original = Object.getOwnPropertyDescriptor(vscode.workspace, 'createFileSystemWatcher');
    Object.defineProperty(vscode.workspace, 'createFileSystemWatcher', {
      value: (pattern: vscode.RelativePattern, ignoreCreateEvents?: boolean, ignoreChangeEvents?: boolean) => {
        const request: RequestedWatcher = {
          folder: pattern.baseUri.fsPath,
          pattern: pattern.pattern,
          disposed: false,
          changeListeners: [],
          createListeners: [],
        };
        requested.push(request);
        const listenTo = (listeners: ((uri: vscode.Uri) => void)[], ignored: boolean | undefined) =>
          (listener: (uri: vscode.Uri) => void): vscode.Disposable => {
            if (!ignored) {
              listeners.push(listener);
            }
            return { dispose: () => undefined };
          };
        return {
          onDidChange: listenTo(request.changeListeners, ignoreChangeEvents),
          onDidCreate: listenTo(request.createListeners, ignoreCreateEvents),
          onDidDelete: () => ({ dispose: () => undefined }),
          dispose: () => { request.disposed = true; },
        };
      },
      writable: true,
      enumerable: true,
      configurable: true,
    });
    restoreApi = () => {
      if (original) {
        Object.defineProperty(vscode.workspace, 'createFileSystemWatcher', original);
      } else {
        delete (vscode.workspace as unknown as Record<string, unknown>).createFileSystemWatcher;
      }
    };

    watcher = new FileChangeWatcher((filePath) => notified.push(filePath));
  });

  teardown(() => {
    watcher.dispose();
    restoreApi();
  });

  test('should ask to watch the folder of the file, not the file itself', () => {
    watcher.watch(target);

    // ファイルそのものを見張ると、Gitのチェックアウトのようにファイルが置き換わったときに止まる
    assert.strictEqual(requested.length, 1);
    assert.strictEqual(requested[0].folder, vscode.Uri.file(folder).fsPath);
    assert.strictEqual(requested[0].pattern, '*');
  });

  test('should notify once, a delay after the last of a burst of changes', async () => {
    const waitHalfDelay = (): Promise<void> => new Promise<void>((resolve) => {
      setTimeout(resolve, FileChangeWatcher.DELAY_MS / 2);
    });
    watcher.watch(target);

    // 1回の書き換えでも、変化は続けて届くことがある
    fireChange(target);
    fireChange(target);
    await waitHalfDelay();
    assert.deepStrictEqual(notified, [], 'should wait before notifying');

    // 待っている間に次の変化が届いたら、そこから待ち直す
    fireChange(target);
    await waitHalfDelay();
    assert.deepStrictEqual(notified, [], 'should wait again from the last change');

    await waitForNotification();
    assert.deepStrictEqual(notified, [target]);
  });

  test('should notify when the file is created again', async () => {
    watcher.watch(target);

    // Gitのチェックアウトのようにファイルを置き換える操作は、変更ではなく作成として届くことがある
    fireCreate(target);
    await waitForNotification();

    assert.deepStrictEqual(notified, [target]);
  });

  test('should ignore a change to another file in the same folder', async () => {
    watcher.watch(target);

    fireChange(path.join(folder, 'other.hcp'));
    await waitForNotification();

    assert.deepStrictEqual(notified, []);
  });

  test('should notify for a change reported with a different letter case in the file name', async () => {
    watcher.watch(target);

    // 大小文字を区別しないファイルシステムでは、届くパスの大小文字が、指定したものと違うことがある
    fireChange(path.join(folder, 'MAIN.HCP'));
    await waitForNotification();

    // 知らせるパスは、届いたものではなく、見張るよう指定したものである
    assert.deepStrictEqual(notified, [target]);
  });

  test('should drop a pending notification and the watcher when disposed', async () => {
    watcher.watch(target);
    fireChange(target);

    watcher.dispose();
    await waitForNotification();

    // 破棄した後に知らせると、使い終わった相手を呼ぶことになる
    assert.deepStrictEqual(notified, []);
    assert.deepStrictEqual(requested.map((request) => request.disposed), [true]);
  });

  test('should drop a pending notification and the old watcher when the target moves', async () => {
    const next = path.join(folder, 'next.hcp');
    watcher.watch(target);
    fireChange(target);

    watcher.watch(next);
    await waitForNotification();

    assert.deepStrictEqual(notified, []);
    assert.deepStrictEqual(requested.map((request) => request.disposed), [true, false]);
  });

  test('should not ask again for the file it already watches', () => {
    watcher.watch(target);
    watcher.watch(target);

    assert.strictEqual(requested.length, 1);
  });

  test('should watch nothing for an empty path', () => {
    watcher.watch(target);
    watcher.watch('');

    // 空のパスをそのまま見張ると、フォルダの部分が「.」になり、作業フォルダを見張ってしまう
    assert.deepStrictEqual(requested.map((request) => request.disposed), [true]);
  });
});
