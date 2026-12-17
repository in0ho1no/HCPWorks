import * as path from 'path';
import * as vscode from 'vscode';

/**
 * 1つのファイルの、ディスク上の変化を見張る
 *
 * 反応するのはディスクへの書き込みである。保存のほか、Gitの操作や別のツールによる書き換えが当たる。
 * エディタの中だけにある未保存の編集には反応しない。
 */
export class FileChangeWatcher implements vscode.Disposable {
  /**
   * 変化を受けてから知らせるまでの待ち時間(ミリ秒)
   *
   * 1回の書き換えでも、変化は続けて何度か届く。最後に届いてから待つことで、
   * 書きかけの内容を読むのを避け、知らせるのを1回にまとめる。
   */
  public static readonly DELAY_MS = 200;

  private readonly onChange: (filePath: string) => void;

  private watcher: vscode.FileSystemWatcher | undefined;
  private filePath: string | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

  /**
   * @param onChange - 見張っているファイルが変わったときに呼ぶ関数。引数は、見張っているファイルのフルパス
   */
  constructor(onChange: (filePath: string) => void) {
    this.onChange = onChange;
  }

  /**
   * 見張るファイルを指定する
   *
   * 同じファイルを指定したときは何もしない。別のファイルを指定したときは、前のファイルを見張るのをやめる。
   *
   * @param filePath - 見張るファイルのフルパス。空文字なら、何も見張らない
   */
  public watch(filePath: string): void {
    if (filePath === this.filePath) {
      return;
    }

    this.stop();
    if (filePath === '') {
      return;
    }
    this.filePath = filePath;

    // 見張るのはファイルそのものではなく、ファイルのあるフォルダ(直下のみ)にする。
    // Gitのチェックアウトのようにファイルを置き換える操作では、ファイルが一度消えて作り直される。
    // ファイルそのものを見張ると、消えた時点で止まる。
    // パターンを '*' にするのは、ファイル名に含まれる記号([ や { など)をパターンとして読ませないため。
    // 消えたことは受け取らない。消えたファイルからは読み直せず、表示は前のまま残すためである
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(vscode.Uri.file(path.dirname(filePath)), '*'),
      false,
      false,
      true
    );
    watcher.onDidChange((uri) => this.schedule(uri));
    watcher.onDidCreate((uri) => this.schedule(uri));
    this.watcher = watcher;
  }

  /**
   * 見張るのをやめる
   *
   * 知らせる前の変化があっても、知らせない。
   */
  public dispose(): void {
    this.stop();
  }

  private stop(): void {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.watcher?.dispose();
    this.watcher = undefined;
    this.filePath = undefined;
  }

  /**
   * 変化を受け取り、待ち時間の後に知らせる
   */
  private schedule(uri: vscode.Uri): void {
    const filePath = this.filePath;
    if (filePath === undefined || !FileChangeWatcher.hasSameFileName(uri.fsPath, filePath)) {
      // 同じフォルダの、ほかのファイルの変化
      return;
    }

    if (this.timer !== undefined) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.onChange(filePath);
    }, FileChangeWatcher.DELAY_MS);
  }

  /**
   * 2つのパスのファイル名が同じか判定する
   *
   * 大小文字は区別しない。大小文字を区別しないファイルシステムでは、届くパスの大小文字が
   * 指定したものと違うことがある。区別するファイルシステムで、大小文字だけが違う別のファイルに
   * 当たった場合は、1回余分に知らせることになる。知らされた側は中身を比べるので、表示は変わらない。
   */
  private static hasSameFileName(a: string, b: string): boolean {
    return path.basename(a).toLowerCase() === path.basename(b).toLowerCase();
  }
}
