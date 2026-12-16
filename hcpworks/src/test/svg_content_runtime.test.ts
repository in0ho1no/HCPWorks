import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM, VirtualConsole, DOMWindow } from 'jsdom';
import { SvgContent } from '../svg_content';
import { TableData } from '../parse/file_parse';
import { SvgFigureLines } from '../render/svg_figure_line';
import { DiagramDefine } from '../render/render_define';
import { SVGRenderer } from '../render/render_main';
import { ParseInfo4Render } from '../parse/parse_info_4_render';
import { ProcessLineProcessor } from '../parse/line_info_list_process';
import { DataLineProcessor } from '../parse/line_info_list_data';
import { LineInfo } from '../parse/line_info';

/**
 * Webview の生成HTMLを jsdom 上で実行し、実際の挙動を検証するためのテスト
 *
 * svg_content.test.ts が「生成された文字列に何が含まれるか」を見るのに対し、
 * こちらは「スクリプトを動かした結果どうなるか」を見る。
 */

/** 検証用の表データ */
const SAMPLE_TABLE: TableData = {
  caption: 'サンプル表',
  rows: [{ cells: ['項目', '説明'], depth: 0 }],
};

/** Webview へ渡す SVG。寸法はテスト側で上書きするため見た目は問わない */
const SAMPLE_SVG = '<svg width="100" height="50"><rect width="10" height="10"/></svg>';

/** 検証用のプレビュー対象 */
const SAMPLE_SOURCE = '/work/sample.hcp';
const SAMPLE_MODULE = 'module';

/** jsdom の既定のウィンドウ高さ(ペイン高さのクランプ計算に使う) */
const WINDOW_HEIGHT = 768;

/**
 * 表示状態の保存キーを組み立てる
 *
 * 本体と同じ組み立てを使うことで、キーの書式を変えてもテストが追従する。
 */
function stateKeyOf(name = SAMPLE_MODULE, sourcePath = SAMPLE_SOURCE): string {
  return new SvgContent().setName(name).setSourcePath(sourcePath).getStateKey();
}

/** 保存済み状態を1件だけ持つ値を組み立てる */
function stateWith(entry: Record<string, unknown>, key = stateKeyOf()): unknown {
  return { entries: [{ key, ...entry }] };
}

/**
 * 読み込む Webview のスクリプトを差し替える環境変数
 *
 * 配布物(.vsix)から取り出したバンドルでテストを通すときに、そのファイルのパスを指定する。
 */
const WEBVIEW_BUNDLE_ENV = 'HCPWORKS_WEBVIEW_BUNDLE';

/** 読み込み済みの Webview のスクリプト(テストごとに読み直さないために覚えておく) */
let webviewScript: string | undefined;

/**
 * Webview のスクリプトを読む
 *
 * スクリプトは webpack がまとめたバンドル(dist/webview.js)で、tsc の出力(out/)には含まれない。
 * 拡張機能が Webview へ渡すものと同じファイルを読むことで、実際に動くスクリプトを検証する。
 */
function loadWebviewScript(): string {
  if (webviewScript === undefined) {
    const bundlePath = process.env[WEBVIEW_BUNDLE_ENV] || path.resolve(__dirname, '..', '..', 'dist', 'webview.js');
    if (!fs.existsSync(bundlePath)) {
      throw new Error(
        `The webview bundle was not found: ${bundlePath}\n`
        + 'Build it first with "npm run compile" (or "npx webpack --config-name webview").'
      );
    }
    webviewScript = fs.readFileSync(bundlePath, 'utf8');
  }
  return webviewScript;
}

interface WebviewHarness {
  window: DOMWindow;

  /** 拡張機能へ送られたメッセージ */
  posted: Record<string, unknown>[];

  /** vscode.setState に保存された値 */
  savedState(): unknown;

  /** 表示中のモジュールについて保存された表示状態 */
  savedEntry(): Record<string, unknown> | undefined;

  /** vscode.setState が呼ばれた回数(保存の間引きを見るために数える) */
  saveCount(): number;

  /** 間引かれた保存が実行されるまで待つ */
  waitForSave(): Promise<void>;

  /** 拡張機能からのメッセージを Webview へ届ける */
  send(message: Record<string, unknown>): void;

  /** 次のフレームまで待つ(復元処理が requestAnimationFrame を使うため) */
  nextFrame(): Promise<void>;

  /** マイクロタスク/タイマーの完了を待つ */
  settle(): Promise<void>;

  element(id: string): HTMLElement;

  /** #svgContainer 内のSVG要素 */
  svgElement(): Element;

  /**
   * ここまでにスクリプトが例外を投げていないことを確認する
   *
   * イベントハンドラ内の例外は握り潰されて表示上の変化が出ないことがあるため、
   * 操作の直後に呼べるようにしておく。teardown からも必ず呼ばれる。
   */
  assertNoErrors(): void;

  /**
   * スクリプトが画像の元として Image へ渡した内容を調べる
   *
   * 渡したSVGと(クラスを除いて)違っていたら、後始末のときに報告する。
   * ラスタライズの差し替え(stubRasterization)が、src を受け取るたびに呼ぶ。
   */
  checkImageSource(source: string): void;

  /**
   * 後始末する
   *
   * その前に、スクリプトが例外を投げていないことと、SVGへ書き込んだのがクラスだけであること、
   * 画像にしたSVGが渡したものと同じであることを確認する。
   */
  dispose(): void;
}

/**
 * クラスを除いたSVGの文字列を返す
 *
 * スクリプトがSVGへ書き込んでよいのはクラスだけなので、比べる前に除く。
 */
function svgMarkupWithoutClasses(svg: Element): string {
  const clone = svg.cloneNode(true) as Element;
  [clone, ...Array.from(clone.querySelectorAll('[class]'))].forEach((element) => element.removeAttribute('class'));
  return clone.outerHTML;
}

/**
 * プレビューの Webview を jsdom 上に構築する
 *
 * @param options.tables - 表データ(省略時は表なし)
 * @param options.previousState - 読み込み時に getState が返す値
 * @param options.svg - 表示するSVG(省略時は接続線を持たない最小のSVG)
 */
function createWebview(
  options: { tables?: TableData[]; previousState?: unknown; name?: string; svg?: string } = {}
): WebviewHarness {
  const svgSource = options.svg ?? SAMPLE_SVG;
  const content = new SvgContent()
    .setName(options.name ?? SAMPLE_MODULE)
    .setSourcePath(SAMPLE_SOURCE)
    .setSvgContent(svgSource);
  if (options.tables) {
    content.setTables(options.tables);
  }
  const html = content.getHtmlWrappedSvg(loadWebviewScript());
  const stateKey = content.getStateKey();

  const posted: Record<string, unknown>[] = [];
  let state: unknown = options.previousState;
  let saveCount = 0;

  // 未実装APIの警告は捨て、スクリプトの実行時エラーだけ拾う
  const virtualConsole = new VirtualConsole();
  const scriptErrors: string[] = [];
  virtualConsole.on('jsdomError', (error: Error) => scriptErrors.push(error.message));

  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    virtualConsole,
    beforeParse(window) {
      (window as unknown as Record<string, unknown>).acquireVsCodeApi = () => ({
        postMessage: (message: Record<string, unknown>) => posted.push(message),
        setState: (value: unknown) => { state = value; saveCount++; },
        getState: () => state,
      });
    },
  });

  const assertNoErrors = (): void => {
    assert.deepStrictEqual(scriptErrors, [], 'webview script should run without errors');
  };
  assertNoErrors();

  const window = dom.window;

  // スクリプトがSVGへ書き込んだ内容を、クラス以外すべて記録する。
  // エクスポートはSVGを直列化して画像化するため、属性やインラインスタイルを書き換えると
  // その見た目が出力画像へ写り込む。操作ごとにテストを書かなくても検査できるよう、ここで見張る
  const svgChanges: string[] = [];
  const collectSvgChanges = (records: MutationRecord[]): void => {
    for (const record of records) {
      if (record.type !== 'attributes') {
        svgChanges.push(record.type);
      } else if (record.attributeName !== 'class') {
        svgChanges.push(`attribute "${record.attributeName}"`);
      }
    }
  };
  const svgObserver = new window.MutationObserver(collectSvgChanges);
  const svg = window.document.querySelector('#svgContainer svg');

  /** 文字列のSVGを読み直して、クラスを除いた文字列にする。SVGとして読めなければ undefined */
  const markupOfSvgText = (svgText: string): string | undefined => {
    const holder = window.document.createElement('div');
    holder.innerHTML = svgText;
    const parsed = holder.querySelector('svg');
    return parsed ? svgMarkupWithoutClasses(parsed) : undefined;
  };

  // 渡したSVGの、クラスを除いた文字列。表示中のSVGと比べるために覚えておく
  let givenMarkup: string | undefined;

  // 渡したSVGを、スクリプトと同じ方法で文字列にしてから読み直したもの。画像にするSVGと比べるために覚えておく
  let givenImageMarkup: string | undefined;
  if (svg) {
    // 読み込み時の書き込みは、見張り始める前に済んでいる。渡したSVGと比べて確かめる
    const given = window.document.createElement('div');
    given.innerHTML = svgSource;
    const givenSvg = given.querySelector('svg');
    givenMarkup = givenSvg ? svgMarkupWithoutClasses(givenSvg) : undefined;
    givenImageMarkup = givenSvg
      ? markupOfSvgText(new window.XMLSerializer().serializeToString(givenSvg))
      : undefined;
    if (svgMarkupWithoutClasses(svg) !== givenMarkup) {
      svgChanges.push('changed while loading');
    }
    svgObserver.observe(svg, { attributes: true, childList: true, characterData: true, subtree: true });
  }

  // SVGを丸ごと差し替えると、見張っている要素の外で起きるので、書き込みの記録には残らない。
  // 後始末のときに表示中のSVGを渡したSVGと比べて、差し替えによる書き換えも拾う。
  // SVGが無くなっただけのときは拾わない(図が無い場合のテストは、SVGを取り除いて状況を作る)。
  // 差し替えた後に元へ戻す操作は、ここでは拾えない。下の checkImageSource が拾う
  const collectSvgReplacement = (): void => {
    const shown = window.document.querySelector('#svgContainer svg');
    if (svg && shown && shown !== svg && svgMarkupWithoutClasses(shown) !== givenMarkup) {
      svgChanges.push('replaced with a different svg');
    }
  };

  // 画像になるのは、スクリプトが Image へ渡したSVGである。表示中のSVGを見張るだけでは、
  // 差し替えて画像にしてから元へ戻す書き方や、画面に出さない複製を画像にする書き方を拾えない。
  // 渡された内容そのものを、渡したSVGと比べる
  const checkImageSource = (source: string): void => {
    const prefix = 'data:image/svg+xml;charset=utf-8,';
    if (!source.startsWith(prefix)) {
      // 読めない形式を黙って通すと、検査が外れたことに気付けない
      svgChanges.push('image source is not a readable svg');
      return;
    }
    const imageMarkup = markupOfSvgText(decodeURIComponent(source.slice(prefix.length)));
    if (imageMarkup === undefined || imageMarkup !== givenImageMarkup) {
      svgChanges.push('made an image from a different svg');
    }
  };

  return {
    window,
    posted,
    savedState: () => state,
    savedEntry: () => {
      const entries = (state as { entries?: Record<string, unknown>[] } | undefined)?.entries;
      return entries?.find((entry) => entry.key === stateKey);
    },
    saveCount: () => saveCount,
    waitForSave: () => new Promise<void>((resolve) => {
      window.setTimeout(resolve, SvgContent.SAVE_DEBOUNCE_MS + 20);
    }),
    send: (message) => {
      window.dispatchEvent(new window.MessageEvent('message', { data: message }));
    },
    nextFrame: () => new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve())),
    settle: () => new Promise<void>((resolve) => window.setTimeout(resolve, 0)),
    element: (id) => {
      const found = window.document.getElementById(id);
      assert.ok(found, `#${id} should exist`);
      return found as HTMLElement;
    },
    svgElement: () => {
      const found = window.document.querySelector('#svgContainer svg');
      assert.ok(found, 'svg element should exist');
      return found as Element;
    },
    assertNoErrors,
    checkImageSource,
    dispose: () => {
      // 例外を検出した場合でも requestAnimationFrame のループは止める
      try {
        assertNoErrors();
        collectSvgChanges(svgObserver.takeRecords());
        collectSvgReplacement();
        assert.deepStrictEqual(svgChanges, [], 'webview script should change the svg by class only');
      } finally {
        window.close();
      }
    },
  };
}

/**
 * jsdom 側で生成された値を Node 側のプレーンな値へ変換する
 *
 * jsdom は別の realm で動くため、オブジェクトのプロトタイプが Node 側と異なる。
 * そのまま deepStrictEqual へ渡すと、構造が同じでも不一致になる。
 */
function plain<T>(value: unknown): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** transform に設定された拡大率を取り出す */
function currentScale(container: HTMLElement): number {
  const matched = container.style.transform.match(/scale\(([\d.]+)\)/);
  assert.ok(matched, `transform should hold a scale: ${container.style.transform}`);
  return Number(matched[1]);
}

/** Ctrl+ホイールを指定回数発生させる */
function zoom(harness: WebviewHarness, times: number, direction: 'in' | 'out'): void {
  const svgPane = harness.element('svgPane');
  for (let i = 0; i < times; i++) {
    svgPane.dispatchEvent(new harness.window.WheelEvent('wheel', {
      deltaY: direction === 'in' ? -1 : 1,
      ctrlKey: true,
    }));
  }
}

/** スタブしたCanvasの記録 */
interface RecordedCanvas {
  width: number;
  height: number;
  mime?: string;

  /** drawImage に渡された描画寸法 */
  drawn?: { width: number; height: number };

  getContext(): { drawImage(image: unknown, x: number, y: number, width: number, height: number): void };
  toDataURL(mime: string): string;
  toBlob(callback: (blob: unknown) => void, mime: string): void;
}

/** クリップボードへ書き込まれた内容の記録 */
interface RecordedClipboard {
  /** navigator.clipboard.write に渡された ClipboardItem の中身 */
  written: { mime: string; blobType: string }[];
}

/**
 * ラスタライズに必要なブラウザAPIを差し替える
 *
 * jsdom は SVG の寸法プロパティも Canvas も実装していないため、
 * エクスポート処理を動かすには最低限のスタブが要る。
 *
 * @returns 生成されたCanvasの記録
 */
function stubRasterization(
  harness: WebviewHarness,
  size: { width: number; height: number }
): RecordedCanvas[] {
  const svg = harness.svgElement();
  Object.defineProperty(svg, 'width', { value: { baseVal: { value: size.width } }, configurable: true });
  Object.defineProperty(svg, 'height', { value: { baseVal: { value: size.height } }, configurable: true });
  Object.defineProperty(svg, 'viewBox', {
    value: { baseVal: { width: size.width, height: size.height } },
    configurable: true,
  });

  const canvases: RecordedCanvas[] = [];
  const document = harness.window.document;
  const createElement = document.createElement.bind(document);
  document.createElement = ((tagName: string) => {
    if (tagName !== 'canvas') {
      return createElement(tagName);
    }
    const canvas: RecordedCanvas = {
      width: 0,
      height: 0,
      mime: undefined,
      drawn: undefined,
      getContext: () => ({
        // 描画に使われた寸法を記録する(Canvas寸法と食い違っていないかの検証用)
        drawImage: (_image: unknown, _x: number, _y: number, width: number, height: number) => {
          canvas.drawn = { width, height };
        },
      }),
      toDataURL: (mime: string) => {
        canvas.mime = mime;
        return `data:${mime};base64,AAAA`;
      },
      toBlob: (callback: (blob: unknown) => void, mime: string) => {
        canvas.mime = mime;
        callback(new harness.window.Blob(['AAAA'], { type: mime }));
      },
    };
    canvases.push(canvas);
    return canvas;
  }) as typeof document.createElement;

  // src を設定した時点で読み込み成功として扱う
  (harness.window as unknown as Record<string, unknown>).Image = class {
    public onload: (() => void) | null = null;
    public onerror: (() => void) | null = null;
    public set src(value: string) {
      harness.checkImageSource(value);
      harness.window.setTimeout(() => this.onload?.(), 0);
    }
  };

  return canvases;
}

/**
 * クリップボードAPIを差し替える
 *
 * jsdom は `navigator.clipboard` も `ClipboardItem` も実装していない。
 * 実際に画像が載ったかは検証できないため、
 * 「正しいMIMEタイプのBlobを渡して呼んだか」までを記録する。
 *
 * @param options.fail - true なら書き込みを失敗させる
 * @returns 書き込まれた内容の記録
 */
function stubClipboard(harness: WebviewHarness, options: { fail?: boolean } = {}): RecordedClipboard {
  const recorded: RecordedClipboard = { written: [] };
  const global = harness.window as unknown as Record<string, unknown>;

  // 「MIMEタイプ → Blob」の対応を保持するだけの最小実装
  global.ClipboardItem = class {
    public readonly items: Record<string, { type: string }>;
    constructor(items: Record<string, { type: string }>) {
      this.items = items;
    }
  };

  Object.defineProperty(harness.window.navigator, 'clipboard', {
    configurable: true,
    value: {
      write: (items: { items: Record<string, { type: string }> }[]) => {
        for (const item of items) {
          for (const [mime, blob] of Object.entries(item.items)) {
            recorded.written.push({ mime, blobType: blob.type });
          }
        }
        return options.fail ? Promise.reject(new Error('denied')) : Promise.resolve();
      },
    },
  });

  return recorded;
}

suite('SvgContent - Webview runtime - bundle', () => {
  test('should not contain a sequence that ends the script element early', () => {
    // バンドルは <script> の中へそのまま埋め込む。HTMLの解析はスクリプトの文法を見ないので、
    // コメントや文字列の中であっても、終了タグの並びがあればそこでスクリプトが終わる。
    // <!-- は、後ろに <script が続くと終わりの位置を狂わせる
    const script = loadWebviewScript();

    // HTMLのタグは大文字と小文字を区別しない
    const found = /<\/script|<!--/i.exec(script);
    assert.strictEqual(
      found && script.slice(Math.max(0, found.index - 40), found.index + 40),
      null,
      'the bundle must not contain "</script" or "<!--"'
    );
  });
});

suite('SvgContent - Webview runtime - harness', () => {
  test('should report a write to the svg other than class', () => {
    // dispose の検査が働いていることを確かめる。SVGを見つけられなくなるなどして検査が外れても、
    // ほかのテストは通ってしまう
    const harness = createWebview();
    harness.svgElement().setAttribute('data-written', '1');

    assert.throws(() => harness.dispose(), /should change the svg by class only/);
  });

  test('should report an svg replaced as a whole with a different one', () => {
    // 差し替えた後のSVGは、見張っている要素ではないので、書き込みの記録には残らない
    const harness = createWebview();
    const replacement = harness.svgElement().cloneNode(true) as Element;
    replacement.setAttribute('data-written', '1');
    harness.svgElement().replaceWith(replacement);

    assert.throws(() => harness.dispose(), /should change the svg by class only/);
  });

  test('should report an image made from a different svg even if the original is put back', async () => {
    // 差し替えて画像にしてから元へ戻すと、後始末のときには元のSVGが表示されている。
    // 表示中のSVGを見るだけでは分からないので、画像にしたSVGを比べる
    const harness = createWebview();
    const original = harness.svgElement();
    const replacement = original.cloneNode(true) as Element;
    replacement.setAttribute('data-written', '1');
    original.replaceWith(replacement);
    stubRasterization(harness, { width: 100, height: 50 });

    harness.send({ command: 'exportImage', format: 'png', requestId: 'r1' });
    await harness.settle();
    replacement.replaceWith(original);

    assert.throws(() => harness.dispose(), /should change the svg by class only/);
  });
});

suite('SvgContent - Webview runtime - scroll state', () => {
  let harness: WebviewHarness;

  teardown(() => harness?.dispose());

  test('should save the scroll position of both panes', async () => {
    harness = createWebview({ tables: [SAMPLE_TABLE] });

    const svgPane = harness.element('svgPane');
    svgPane.scrollTop = 120;
    svgPane.scrollLeft = 34;
    svgPane.dispatchEvent(new harness.window.Event('scroll'));
    await harness.waitForSave();

    assert.deepStrictEqual(plain(harness.savedEntry()), {
      key: stateKeyOf(),
      scale: 1,
      tablePaneHeight: null,
      scroll: {
        svgPane: { left: 34, top: 120 },
        tablePane: { left: 0, top: 0 },
      },
    });
  });

  test('should save the scroll position when only the table pane is scrolled', async () => {
    harness = createWebview({ tables: [SAMPLE_TABLE] });

    const tablePane = harness.element('tablePane');
    tablePane.scrollTop = 56;
    tablePane.dispatchEvent(new harness.window.Event('scroll'));
    await harness.waitForSave();

    assert.strictEqual(harness.saveCount(), 1, 'scrolling the table pane alone should trigger a save');
    const entry = harness.savedEntry() as { scroll: { tablePane: { top: number } } };
    assert.strictEqual(entry.scroll.tablePane.top, 56);
  });

  test('should restore the saved scroll position on load', async () => {
    harness = createWebview({
      tables: [SAMPLE_TABLE],
      previousState: stateWith({
        scroll: { svgPane: { left: 12, top: 340 }, tablePane: { left: 0, top: 56 } },
      }),
    });

    await harness.nextFrame();

    assert.strictEqual(harness.element('svgPane').scrollTop, 340);
    assert.strictEqual(harness.element('svgPane').scrollLeft, 12);
    assert.strictEqual(harness.element('tablePane').scrollTop, 56);
  });

  test('should save the scroll position before the webview is torn down', () => {
    harness = createWebview();

    harness.element('svgPane').scrollTop = 80;
    harness.window.dispatchEvent(new harness.window.Event('beforeunload'));

    // 破棄時は間引きの完了を待てないため、その場で保存されている必要がある
    const entry = harness.savedEntry() as { scroll: { svgPane: { top: number } } };
    assert.strictEqual(entry.scroll.svgPane.top, 80);
  });

  test('should flush a pending save when the webview is hidden', () => {
    harness = createWebview();

    harness.element('svgPane').scrollTop = 42;
    harness.element('svgPane').dispatchEvent(new harness.window.Event('scroll'));
    harness.window.dispatchEvent(new harness.window.Event('pagehide'));

    const entry = harness.savedEntry() as { scroll: { svgPane: { top: number } } };
    assert.strictEqual(entry.scroll.svgPane.top, 42);
  });

  test('should flush a pending save when the webview loses focus', () => {
    harness = createWebview();

    harness.element('svgPane').scrollTop = 64;
    harness.element('svgPane').dispatchEvent(new harness.window.Event('scroll'));
    // モジュールを切り替えるにはプレビュー外をクリックする必要があるため、
    // フォーカスが外れた時点で確定していないと、差し替え後のページに追い越される
    harness.window.dispatchEvent(new harness.window.Event('blur'));

    const entry = harness.savedEntry() as { scroll: { svgPane: { top: number } } };
    assert.strictEqual(entry.scroll.svgPane.top, 64);
  });

  test('should flush a pending save when the pointer leaves the preview', () => {
    harness = createWebview();

    // パネルは preserveFocus: true で開くため、ホイール操作だけではフォーカスが移らず
    // blur が発火しない。マウスでモジュールを切り替える経路はこちらで拾う
    zoom(harness, 3, 'in');
    harness.window.document.documentElement.dispatchEvent(new harness.window.Event('pointerleave'));

    const entry = harness.savedEntry() as { scale: number };
    assert.ok(entry.scale > 1, `the zoom should be saved without focus: ${entry.scale}`);
  });

  test('should not save the same state twice after a flush', async () => {
    harness = createWebview();

    harness.element('svgPane').scrollTop = 64;
    harness.element('svgPane').dispatchEvent(new harness.window.Event('scroll'));
    harness.window.dispatchEvent(new harness.window.Event('blur'));
    await harness.waitForSave();

    assert.strictEqual(harness.saveCount(), 1, 'the pending save should be cancelled by the flush');
  });

  test('should save at most once for a burst of scroll events', async () => {
    harness = createWebview();
    const svgPane = harness.element('svgPane');

    for (let i = 1; i <= 5; i++) {
      svgPane.scrollTop = i * 10;
      svgPane.dispatchEvent(new harness.window.Event('scroll'));
    }

    assert.strictEqual(harness.saveCount(), 0, 'should not save while the events keep coming');

    await harness.waitForSave();

    assert.strictEqual(harness.saveCount(), 1);
    const entry = harness.savedEntry() as { scroll: { svgPane: { top: number } } };
    assert.strictEqual(entry.scroll.svgPane.top, 50, 'the last position should win');
  });
});

suite('SvgContent - Webview runtime - preview state', () => {
  let harness: WebviewHarness;

  teardown(() => harness.dispose());

  /** テーブルペインの高さ指定を取り出す */
  function paneFlex(): string {
    return harness.element('tablePane').style.flex;
  }

  test('should ignore the state saved for another module', async () => {
    harness = createWebview({
      tables: [SAMPLE_TABLE],
      previousState: stateWith(
        { scale: 4, tablePaneHeight: 300, scroll: { svgPane: { left: 0, top: 250 } } },
        stateKeyOf('otherModule')
      ),
    });

    await harness.nextFrame();

    assert.strictEqual(harness.element('svgContainer').style.transform, '');
    assert.strictEqual(paneFlex(), '', 'the pane height of another module should not apply');
    assert.strictEqual(harness.element('svgPane').scrollTop, 0);
  });

  test('should restore the zoom of the matching module', () => {
    harness = createWebview({ previousState: stateWith({ scale: 2.5 }) });

    assert.strictEqual(currentScale(harness.element('svgContainer')), 2.5);
  });

  test('should clamp a restored zoom to the allowed range', () => {
    harness = createWebview({ previousState: stateWith({ scale: 50 }) });

    assert.strictEqual(currentScale(harness.element('svgContainer')), 10);
  });

  test('should fall back to 1x for a broken zoom value', () => {
    harness = createWebview({ previousState: stateWith({ scale: 'huge' }) });

    assert.strictEqual(harness.element('svgContainer').style.transform, '');
  });

  test('should restore the table pane height', () => {
    harness = createWebview({ tables: [SAMPLE_TABLE], previousState: stateWith({ tablePaneHeight: 300 }) });

    assert.strictEqual(paneFlex(), '0 0 300px');
  });

  test('should clamp a restored pane height to the current window', () => {
    // 保存時より小さいウィンドウで開いた場合、そのまま適用すると画面を占有する
    harness = createWebview({ tables: [SAMPLE_TABLE], previousState: stateWith({ tablePaneHeight: 5000 }) });

    assert.strictEqual(paneFlex(), `0 0 ${WINDOW_HEIGHT * 0.85}px`);
  });

  test('should keep the minimum height for a restored pane height', () => {
    harness = createWebview({ tables: [SAMPLE_TABLE], previousState: stateWith({ tablePaneHeight: -100 }) });

    assert.strictEqual(paneFlex(), '0 0 60px');
  });

  test('should keep the default pane height after a refresh when the height was never changed', () => {
    // 高さを変えていないときは null が保存される。これを数値として復元すると 0 になり、
    // 下限へ収められて、再描画しただけでテーブルペインが 60px に潰れる
    harness = createWebview({ tables: [SAMPLE_TABLE] });
    harness.window.dispatchEvent(new harness.window.Event('beforeunload'));
    const saved = plain<unknown>(harness.savedState());
    harness.dispose();

    harness = createWebview({ tables: [SAMPLE_TABLE], previousState: saved });

    assert.strictEqual(paneFlex(), '', 'the pane height should be left to the stylesheet');
  });

  test('should save the zoom and the pane height together', async () => {
    harness = createWebview({ tables: [SAMPLE_TABLE] });
    const window = harness.window;
    harness.element('tablePane').getBoundingClientRect = () => ({ height: 200 } as DOMRect);

    zoom(harness, 2, 'in');
    harness.element('splitter').dispatchEvent(new window.MouseEvent('mousedown', { clientY: 100, bubbles: true }));
    window.document.dispatchEvent(new window.MouseEvent('mousemove', { clientY: 150, bubbles: true }));
    window.document.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
    await harness.waitForSave();

    const entry = harness.savedEntry() as { scale: number; tablePaneHeight: number };
    assert.strictEqual(entry.tablePaneHeight, 250);
    assert.ok(entry.scale > 1, `the zoom should be saved as well: ${entry.scale}`);
  });

  test('should keep the newest entries up to the limit', async () => {
    // 上限ちょうどまで別モジュールの記録で埋めておく
    const entries = Array.from({ length: SvgContent.MAX_STATE_ENTRIES }, (_, index) => ({
      key: stateKeyOf(`module${index}`),
      scale: 1,
    }));
    harness = createWebview({ previousState: { entries } });

    harness.element('svgPane').scrollTop = 10;
    harness.window.dispatchEvent(new harness.window.Event('beforeunload'));

    const saved = harness.savedState() as { entries: { key: string }[] };
    assert.strictEqual(saved.entries.length, SvgContent.MAX_STATE_ENTRIES);
    assert.strictEqual(saved.entries[0].key, stateKeyOf(), 'the current module comes first');
    assert.ok(
      !saved.entries.some((entry) => entry.key === stateKeyOf(`module${SvgContent.MAX_STATE_ENTRIES - 1}`)),
      'the oldest entry should be dropped'
    );
  });

  test('should replace the entry of the same module instead of adding one', () => {
    harness = createWebview({ previousState: stateWith({ scale: 2 }) });

    harness.element('svgPane').scrollTop = 10;
    harness.window.dispatchEvent(new harness.window.Event('beforeunload'));

    const saved = harness.savedState() as { entries: unknown[] };
    assert.strictEqual(saved.entries.length, 1);
  });

  test('should not let a module name break out of the script tag', async () => {
    // .hcp の内容は利用者が書くとは限らないため、モジュール名は信用できない入力として扱う
    const attack = '</script><script>window.injected = true;</script>';
    harness = createWebview({ name: attack });

    await harness.nextFrame();

    assert.strictEqual(
      (harness.window as unknown as Record<string, unknown>).injected,
      undefined,
      'the injected script must not run'
    );
    // キーとしては元の文字列がそのまま使えること
    harness.element('svgPane').scrollTop = 10;
    harness.window.dispatchEvent(new harness.window.Event('beforeunload'));
    const saved = harness.savedState() as { entries: { key: string }[] };
    assert.strictEqual(saved.entries[0].key, stateKeyOf(attack));
  });

  test('should start from scratch when the saved state is broken', async () => {
    harness = createWebview({ previousState: { entries: 'not an array' } });

    await harness.nextFrame();

    assert.strictEqual(harness.element('svgContainer').style.transform, '');
    harness.assertNoErrors();
  });
});

suite('SvgContent - Webview runtime - zoom', () => {
  let harness: WebviewHarness;

  setup(() => {
    harness = createWebview();
  });

  teardown(() => harness.dispose());

  test('should zoom in and out with ctrl + wheel', () => {
    const container = harness.element('svgContainer');

    zoom(harness, 1, 'in');
    const enlarged = currentScale(container);
    assert.ok(enlarged > 1, `scale should grow: ${enlarged}`);

    zoom(harness, 2, 'out');
    assert.ok(currentScale(container) < enlarged, 'scale should shrink again');
  });

  test('should ignore wheel events without the ctrl key', () => {
    const svgPane = harness.element('svgPane');

    svgPane.dispatchEvent(new harness.window.WheelEvent('wheel', { deltaY: -1 }));

    assert.strictEqual(harness.element('svgContainer').style.transform, '');
  });

  test('should not zoom the chart with ctrl + wheel over the table pane', () => {
    harness.dispose();
    harness = createWebview({ tables: [SAMPLE_TABLE] });
    const cell = harness.element('tablePane').querySelector('th');
    assert.ok(cell, 'the table should have a cell');

    // 実際のホイール操作は親要素へ伝わる。bubbles を付けないと、document や親要素へ
    // リスナーが付いていてもイベントが届かず、このテストは常に通ってしまう
    cell.dispatchEvent(new harness.window.WheelEvent('wheel', { deltaY: -1, ctrlKey: true, bubbles: true }));

    assert.strictEqual(harness.element('svgContainer').style.transform, '');
  });

  test('should keep the zoom within the allowed range', () => {
    const container = harness.element('svgContainer');

    zoom(harness, 200, 'in');
    assert.ok(currentScale(container) <= 10, 'scale should not exceed the maximum');

    zoom(harness, 400, 'out');
    assert.ok(currentScale(container) >= 0.1, 'scale should not drop below the minimum');
  });

  test('should reset only the zoom on double click, keeping the scroll position', () => {
    const svgPane = harness.element('svgPane');
    svgPane.scrollTop = 200;
    zoom(harness, 3, 'in');

    harness.element('svgContainer').dispatchEvent(
      new harness.window.MouseEvent('dblclick', { bubbles: true })
    );

    assert.strictEqual(currentScale(harness.element('svgContainer')), 1);
    assert.strictEqual(svgPane.scrollTop, 200, 'double click should not move the scroll position');
  });
});

suite('SvgContent - Webview runtime - resetView', () => {
  let harness: WebviewHarness;

  teardown(() => harness.dispose());

  test('should reset both the zoom and the scroll position', () => {
    harness = createWebview({ tables: [SAMPLE_TABLE] });
    const svgPane = harness.element('svgPane');
    svgPane.scrollTop = 300;
    svgPane.scrollLeft = 40;
    harness.element('tablePane').scrollTop = 25;
    zoom(harness, 5, 'in');

    harness.send({ command: 'resetView' });

    assert.strictEqual(currentScale(harness.element('svgContainer')), 1);
    assert.strictEqual(svgPane.scrollTop, 0);
    assert.strictEqual(svgPane.scrollLeft, 0);
    assert.strictEqual(harness.element('tablePane').scrollTop, 0);
  });

  test('should persist the reset position so it survives the next refresh', () => {
    harness = createWebview({ previousState: stateWith({ scale: 3 }) });
    harness.element('svgPane').scrollTop = 300;

    // 単発の操作なので、間引きを待たずにその場で保存される
    harness.send({ command: 'resetView' });

    assert.deepStrictEqual(plain(harness.savedEntry()), {
      key: stateKeyOf(),
      scale: 1,
      tablePaneHeight: null,
      scroll: {
        svgPane: { left: 0, top: 0 },
        tablePane: { left: 0, top: 0 },
      },
    });
  });

  test('should ignore unknown commands', () => {
    harness = createWebview();
    harness.element('svgPane').scrollTop = 300;

    harness.send({ command: 'somethingElse' });

    assert.strictEqual(harness.element('svgPane').scrollTop, 300);
  });
});

suite('SvgContent - Webview runtime - toolbar', () => {
  let harness: WebviewHarness;

  teardown(() => harness.dispose());

  /** ツールバーのボタンを押す */
  function click(id: string): void {
    harness.element(id).dispatchEvent(new harness.window.MouseEvent('click', { bubbles: true }));
  }

  /**
   * コピーボタンを押し、処理が終わるまで待つ
   *
   * ラスタライズの完了(Image の onload)とクリップボード書き込みのPromiseを跨ぐため、
   * タイマーの解決を2回待つ必要がある。
   */
  async function clickCopy(): Promise<void> {
    click('copyImageButton');
    await harness.settle();
    await harness.settle();
  }

  /** トーストに表示されている文字列(非表示なら空文字) */
  function toastText(): string {
    const toast = harness.element('previewToast');
    return toast.hidden ? '' : (toast.textContent ?? '');
  }

  test('should place the toolbar outside of the exported container', () => {
    harness = createWebview();

    // エクスポートは #svgContainer 内のSVGを直列化するため、
    // ツールバーが内側にあると出力画像へ写り込む
    assert.ok(!harness.element('svgContainer').contains(harness.element('previewToolbar')));
    assert.ok(!harness.element('svgContainer').contains(harness.element('previewToast')));
  });

  test('should reset both the zoom and the scroll position from the toolbar', () => {
    harness = createWebview({ tables: [SAMPLE_TABLE] });
    const svgPane = harness.element('svgPane');
    svgPane.scrollTop = 300;
    svgPane.scrollLeft = 40;
    harness.element('tablePane').scrollTop = 25;
    zoom(harness, 5, 'in');

    click('resetViewButton');

    assert.strictEqual(currentScale(harness.element('svgContainer')), 1);
    assert.strictEqual(svgPane.scrollTop, 0);
    assert.strictEqual(svgPane.scrollLeft, 0);
    assert.strictEqual(harness.element('tablePane').scrollTop, 0);
  });

  test('should write the chart to the clipboard as a png', async () => {
    harness = createWebview();
    stubRasterization(harness, { width: 800, height: 600 });
    const clipboard = stubClipboard(harness);

    await clickCopy();

    assert.deepStrictEqual(clipboard.written, [{ mime: 'image/png', blobType: 'image/png' }]);
    assert.strictEqual(toastText(), 'Copied to clipboard');
    // コピーは拡張機能を経由せずWebview内で完結する
    assert.deepStrictEqual(harness.posted, []);
  });

  test('should share the size limit with the image export', async () => {
    harness = createWebview();
    const canvases = stubRasterization(harness, { width: 500, height: 20000 });
    stubClipboard(harness);

    await clickCopy();

    assert.strictEqual(canvases[0].height, SvgContent.MAX_EXPORT_PIXELS);
    assert.ok(canvases[0].width < 500, 'the shorter side should shrink as well');
  });

  test('should report a failed clipboard write', async () => {
    harness = createWebview();
    stubRasterization(harness, { width: 800, height: 600 });
    stubClipboard(harness, { fail: true });

    await clickCopy();

    assert.strictEqual(toastText(), 'Copy failed');
  });

  test('should report a failed rasterization', async () => {
    harness = createWebview();
    stubRasterization(harness, { width: 800, height: 600 });
    stubClipboard(harness);
    harness.svgElement().remove();

    await clickCopy();

    assert.strictEqual(toastText(), 'Copy failed');
  });

  test('should report when the clipboard api is unavailable', async () => {
    harness = createWebview();
    stubRasterization(harness, { width: 800, height: 600 });

    await clickCopy();

    assert.strictEqual(toastText(), 'Clipboard is not available');
  });
});

suite('SvgContent - Webview runtime - splitter', () => {
  let harness: WebviewHarness;

  setup(() => {
    harness = createWebview({ tables: [SAMPLE_TABLE] });
  });

  teardown(() => harness.dispose());

  /**
   * テーブルペインの現在の高さを固定する
   *
   * jsdom はレイアウトを持たず getBoundingClientRect() が常に0を返すため、
   * 「現在の高さ + 移動量」で計算していることを検証するには寸法の注入が要る。
   */
  function stubPaneHeight(height: number): void {
    const tablePane = harness.element('tablePane');
    tablePane.getBoundingClientRect = () => ({ height } as DOMRect);
  }

  /** スプリッタを掴んで移動させる */
  function drag(from: number, to: number): void {
    const splitter = harness.element('splitter');
    const window = harness.window;
    splitter.dispatchEvent(new window.MouseEvent('mousedown', { clientY: from, bubbles: true }));
    window.document.dispatchEvent(new window.MouseEvent('mousemove', { clientY: to, bubbles: true }));
    window.document.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));
  }

  test('should add the drag distance to the current height', () => {
    stubPaneHeight(300);

    drag(100, 150);

    assert.strictEqual(harness.element('tablePane').style.flex, '0 0 350px');
  });

  test('should shrink the pane when dragged upwards', () => {
    stubPaneHeight(300);

    drag(150, 100);

    assert.strictEqual(harness.element('tablePane').style.flex, '0 0 250px');
  });

  test('should keep a minimum height for the table pane', () => {
    stubPaneHeight(300);

    drag(100, -500);

    assert.strictEqual(harness.element('tablePane').style.flex, '0 0 60px');
  });

  test('should stop resizing after the button is released', () => {
    stubPaneHeight(300);
    drag(100, 150);

    const window = harness.window;
    window.document.dispatchEvent(new window.MouseEvent('mousemove', { clientY: 400, bubbles: true }));

    assert.strictEqual(harness.element('tablePane').style.flex, '0 0 350px');
  });
});

suite('SvgContent - Webview runtime - exportImage', () => {
  let harness: WebviewHarness;

  teardown(() => harness.dispose());

  test('should rasterize at 2x for a chart within the size limit', async () => {
    harness = createWebview();
    const canvases = stubRasterization(harness, { width: 800, height: 600 });

    harness.send({ command: 'exportImage', format: 'png', requestId: 'r1' });
    await harness.settle();

    assert.strictEqual(canvases.length, 1);
    assert.strictEqual(canvases[0].width, 1600);
    assert.strictEqual(canvases[0].height, 1200);
    assert.deepStrictEqual(canvases[0].drawn, { width: 1600, height: 1200 });
    assert.deepStrictEqual(plain(harness.posted), [
      { command: 'exportImageResult', requestId: 'r1', dataUrl: 'data:image/png;base64,AAAA' },
    ]);
  });

  test('should clamp the longer side to MAX_EXPORT_PIXELS', async () => {
    harness = createWebview();
    const canvases = stubRasterization(harness, { width: 6000, height: 1000 });

    harness.send({ command: 'exportImage', format: 'png', requestId: 'r1' });
    await harness.settle();

    assert.strictEqual(canvases[0].width, SvgContent.MAX_EXPORT_PIXELS);
    assert.ok(canvases[0].height <= SvgContent.MAX_EXPORT_PIXELS);
    // 縦横比が保たれること(6000:1000 = 6:1)
    assert.strictEqual(canvases[0].height, Math.round(SvgContent.MAX_EXPORT_PIXELS / 6));

    // 倍率が小数になるため、Canvas寸法と描画寸法がずれやすいのはこのケース
    assert.deepStrictEqual(
      canvases[0].drawn,
      { width: canvases[0].width, height: canvases[0].height },
      'the drawn size must match the canvas size'
    );
  });

  test('should scale down a chart that exceeds the limit at 1x', async () => {
    harness = createWebview();
    const canvases = stubRasterization(harness, { width: 500, height: 20000 });

    harness.send({ command: 'exportImage', format: 'png', requestId: 'r1' });
    await harness.settle();

    assert.strictEqual(canvases[0].height, SvgContent.MAX_EXPORT_PIXELS);
    assert.ok(canvases[0].width < 500, 'the shorter side should shrink as well');
  });

  test('should honor the requested image format', async () => {
    harness = createWebview();
    const canvases = stubRasterization(harness, { width: 100, height: 100 });

    harness.send({ command: 'exportImage', format: 'webp', requestId: 'r1' });
    await harness.settle();

    assert.strictEqual(canvases[0].mime, 'image/webp');
  });

  test('should export as jpeg when the jpeg format is requested', async () => {
    harness = createWebview();
    const canvases = stubRasterization(harness, { width: 100, height: 100 });

    harness.send({ command: 'exportImage', format: 'jpeg', requestId: 'r1' });
    await harness.settle();

    assert.strictEqual(canvases[0].mime, 'image/jpeg');
  });

  test('should report an error when the chart is missing', async () => {
    harness = createWebview();
    harness.svgElement().remove();

    harness.send({ command: 'exportImage', format: 'png', requestId: 'r1' });
    await harness.settle();

    assert.deepStrictEqual(plain(harness.posted), [
      { command: 'exportImageResult', requestId: 'r1', error: 'SVG element not found.' },
    ]);
  });
});

/** 線分の両端座標 [開始X, 開始Y, 終了X, 終了Y](SVG座標) */
type WireSegment = [number, number, number, number];

/** 交差する線をジャンプアークで跨ぐ水平線分 */
interface JumpingSegment {
  segment: WireSegment;
  /** アークが占める区間 [開始X, 終了X] */
  jumps: [number, number][];
}

/** 線の番号 → その線を構成する線分。並びは本体の出力順(垂直線が先)に合わせて書く */
type WireChart = Record<number, (WireSegment | JumpingSegment)[]>;

/**
 * 接続線だけを持つチャートを組み立てる
 *
 * 本体と同じ組み立てを使うことで、線分グループの書式を変えてもテストが追従する。
 */
function wireChart(wires: WireChart): string {
  const groups = Object.entries(wires).map(([wireId, segments]) =>
    segments.map((entry) => {
      const [startX, startY, endX, endY] = Array.isArray(entry) ? entry : entry.segment;
      const jumps = (Array.isArray(entry) ? [] : entry.jumps)
        .map(([jumpStartX, jumpEndX]) => ({ startX: jumpStartX, endX: jumpEndX }));
      const drawn = jumps.length > 0
        ? SvgFigureLines.drawLineHWithJumps(startX, startY, endX - startX, jumps, '0072B2')
        : SvgFigureLines.svgLine(startX, startY, endX, endY, '0072B2');
      return SvgFigureLines.wireSegmentGroup(Number(wireId), startX, startY, endX, endY, drawn, jumps);
    }).join('')
  ).join('');
  return `<svg width="400" height="300">${groups}</svg>`;
}

/** ポインタを指定のクライアント座標へ動かす */
function movePointer(harness: WebviewHarness, clientX: number, clientY: number): void {
  harness.element('svgPane').dispatchEvent(
    new harness.window.MouseEvent('mousemove', { clientX, clientY, bubbles: true })
  );
}

/** 強調中の接続線の番号を昇順で返す */
function activeWires(harness: WebviewHarness): string[] {
  const wireIds = new Set<string>();
  harness.window.document
    .querySelectorAll(`.${SvgContent.WIRE_ACTIVE_CLASS}`)
    .forEach((group) => wireIds.add(group.getAttribute('data-wire') ?? ''));
  return [...wireIds].sort();
}

/** クリックで強調を固定している接続線の番号を昇順で返す */
function pinnedWires(harness: WebviewHarness): string[] {
  const wireIds = new Set<string>();
  harness.window.document
    .querySelectorAll(`.${SvgContent.WIRE_PINNED_CLASS}`)
    .forEach((group) => wireIds.add(group.getAttribute('data-wire') ?? ''));
  return [...wireIds].sort();
}

/**
 * 指定の要素の、指定のクライアント座標をクリックする(押して、同じ位置で離す)
 *
 * 実ブラウザと同じく、mousedown、click の順で届ける。
 *
 * @param count - 続けて押した回数。ダブルクリックの2回目なら 2(ブラウザが mousedown と click の detail へ入れる値)
 */
function clickOn(harness: WebviewHarness, element: HTMLElement, clientX: number, clientY: number, count = 1): void {
  for (const type of ['mousedown', 'click']) {
    element.dispatchEvent(new harness.window.MouseEvent(type, { clientX, clientY, detail: count, bubbles: true }));
  }
}

/** チャートの領域の、指定のクライアント座標をクリックする。count は clickOn と同じ */
function clickAt(harness: WebviewHarness, clientX: number, clientY: number, count = 1): void {
  clickOn(harness, harness.element('svgPane'), clientX, clientY, count);
}

/** 処理側の水平線・垂直線・データ側の水平線からなる1本の接続線 */
const SINGLE_WIRE: WireChart = {
  7: [[100, 50, 200, 50], [200, 50, 200, 150], [200, 150, 300, 150]],
};

/**
 * 同じ直線を共有したあと、片方だけが直角に曲がる2本の接続線
 *
 * 線0は x=160 で下へ曲がり、線1はそのまま x=200 まで進む
 */
const BRANCHING_WIRES: WireChart = {
  0: [[160, 50, 160, 120], [100, 50, 160, 50]],
  1: [[100, 50, 200, 50]],
};

/**
 * 同じ直線を共有したあと片方だけが下へ曲がり、その垂直線を別の線が弧で跨ぐチャート
 *
 * 共有区間は x=160..200。曲がる線は x=160 で下へ曲がり、真っ直ぐ進む線は x=100 まで続く。
 * 10下を通る線が、曲がる線の垂直線を弧で跨ぐ(弧は x=156..164、頂点は (160, 56))。
 * 重なっている線のどれを基準にするかは並び順で決まるので、どちらが先の並びでも確かめる。
 * 同じ距離の線からは並びが先のものを選ぶので、横切る線が曲がる線より先に来る並びも加える
 */
const CROSSED_BRANCH_CASES: { order: string; chart: WireChart; straight: string; turning: string }[] = [
  {
    order: 'the straight wire first',
    chart: {
      0: [[100, 50, 200, 50]],
      1: [[160, 50, 160, 120], [160, 50, 200, 50]],
      2: [{ segment: [100, 60, 200, 60], jumps: [[156, 164]] }],
    },
    straight: '0',
    turning: '1',
  },
  {
    order: 'the turning wire first',
    chart: {
      0: [[160, 50, 160, 120], [160, 50, 200, 50]],
      1: [[100, 50, 200, 50]],
      2: [{ segment: [100, 60, 200, 60], jumps: [[156, 164]] }],
    },
    straight: '1',
    turning: '0',
  },
  {
    order: 'the crossing wire before the turning wire',
    chart: {
      0: [[100, 50, 200, 50]],
      1: [{ segment: [100, 60, 200, 60], jumps: [[156, 164]] }],
      2: [[160, 50, 160, 120], [160, 50, 200, 50]],
    },
    straight: '0',
    turning: '2',
  },
];

/**
 * 垂直線(線0)を、水平線(線1)がジャンプアークで跨ぐチャート
 *
 * 交差は x=150。アークは x=146..154 を占め、頂点は直線から4離れた (150, 46)
 */
const JUMPING_WIRES: WireChart = {
  0: [[150, 20, 150, 120]],
  1: [{ segment: [100, 50, 200, 50], jumps: [[146, 154]] }],
};

/** JUMPING_WIRES と同じ形で、跨ぐ側の水平線を先に並べたもの(線0が水平線、線1が垂直線) */
const JUMPING_WIRE_FIRST: WireChart = {
  0: [{ segment: [100, 50, 200, 50], jumps: [[146, 154]] }],
  1: [[150, 20, 150, 120]],
};

/**
 * 交差部の、アークの下の位置に対する検証条件
 *
 * アークの下では水平線は描かれておらず、そこに見えているのは跨がれる垂直線だけである。
 * 線の並び順で結果が変わらないよう、両方の並びで確かめる
 */
const BELOW_ARC_CASES: { chart: WireChart; crossedWire: string }[] = [
  { chart: JUMPING_WIRES, crossedWire: '0' },
  { chart: JUMPING_WIRE_FIRST, crossedWire: '1' },
];

/** 楕円弧(中心 centerX, 直線の高さ y)の上で、指定の角度にある点を返す。90度が頂点 */
function pointOnArc(centerX: number, y: number, radiusX: number, height: number, degrees: number): [number, number] {
  const angle = degrees * Math.PI / 180;
  return [centerX + radiusX * Math.cos(angle), y - height * Math.sin(angle)];
}

/** 許容距離の外側になる、線からの距離 */
const OUT_OF_REACH = SvgContent.WIRE_HOVER_TOLERANCE_PX + 2;

suite('SvgContent - Webview runtime - wire hover', () => {
  let harness: WebviewHarness;

  teardown(() => harness.dispose());

  test('should highlight every segment of the wire near the pointer', () => {
    harness = createWebview({ svg: wireChart(SINGLE_WIRE) });

    // 水平線から2ピクセル外れた位置。線の真上でなくても拾えること
    movePointer(harness, 150, 52);

    const active = harness.window.document.querySelectorAll(`.${SvgContent.WIRE_ACTIVE_CLASS}`);
    assert.strictEqual(active.length, 3, 'the vertical and both horizontal segments should be highlighted');
    assert.deepStrictEqual(activeWires(harness), ['7']);
  });

  test('should not highlight a wire beyond the tolerance', () => {
    harness = createWebview({ svg: wireChart(SINGLE_WIRE) });

    movePointer(harness, 150, 50 + OUT_OF_REACH);

    assert.deepStrictEqual(activeWires(harness), []);
  });

  test('should clear the highlight when the pointer leaves the chart pane', () => {
    harness = createWebview({ svg: wireChart(SINGLE_WIRE) });
    movePointer(harness, 150, 50);
    assert.deepStrictEqual(activeWires(harness), ['7']);

    harness.element('svgPane').dispatchEvent(new harness.window.MouseEvent('mouseleave'));

    assert.deepStrictEqual(activeWires(harness), []);
  });

  test('should mark the wire by class only so that the exported image keeps its look', () => {
    harness = createWebview({ svg: wireChart(SINGLE_WIRE) });
    const before = harness.svgElement().outerHTML;

    movePointer(harness, 150, 50);

    // エクスポートはSVGを直列化して画像化する。太さを属性やインラインスタイルで変えると
    // 強調した状態がそのまま出力画像へ写り込むため、クラス以外は触らないこと
    const after = harness.svgElement().outerHTML;
    assert.notStrictEqual(after, before, 'the wire should be marked');
    assert.strictEqual(after.split(` ${SvgContent.WIRE_ACTIVE_CLASS}`).join(''), before);
  });

  test('should pick the nearest wire when the pointer comes from outside', () => {
    // 水平線(0)を垂直線(1)が x=150 で横切る
    harness = createWebview({ svg: wireChart({ 0: [[100, 50, 200, 50]], 1: [[150, 20, 150, 120]] }) });

    // 水平線まで2、垂直線まで0
    movePointer(harness, 150, 52);

    assert.deepStrictEqual(activeWires(harness), ['1']);
  });

  test('should keep the traced wire while crossing another wire', () => {
    harness = createWebview({ svg: wireChart({ 0: [[100, 50, 200, 50]], 1: [[150, 20, 150, 120]] }) });

    // 水平線を少し外れたままなぞる。交差の前後では垂直線の方が近くなるが、移らないこと
    for (const clientX of [120, 140, 147, 149, 150, 151, 153, 160, 180]) {
      movePointer(harness, clientX, 52);
      assert.deepStrictEqual(activeWires(harness), ['0'], `at x=${clientX}`);
    }
  });

  test('should switch to the crossing wire after leaving the traced one', () => {
    harness = createWebview({ svg: wireChart({ 0: [[100, 50, 200, 50]], 1: [[150, 20, 150, 120]] }) });
    movePointer(harness, 120, 50);
    movePointer(harness, 150, 50);
    assert.deepStrictEqual(activeWires(harness), ['0']);

    // 垂直線に沿って水平線から離れる
    movePointer(harness, 150, 50 + OUT_OF_REACH);

    assert.deepStrictEqual(activeWires(harness), ['1']);
  });

  test('should switch to a nearer parallel wire immediately', () => {
    // 平行な線は交互に現れないので、なぞっている途中でも近い方へ移ってよい
    harness = createWebview({ svg: wireChart({ 0: [[100, 50, 200, 50]], 1: [[100, 56, 200, 56]] }) });
    movePointer(harness, 150, 51);
    assert.deepStrictEqual(activeWires(harness), ['0']);

    // 線0まで4(許容範囲内)、線1まで2
    movePointer(harness, 150, 54);

    assert.deepStrictEqual(activeWires(harness), ['1']);
  });

  test('should highlight all wires drawn on the same line', () => {
    // 線1の水平線は、線0の水平線の x=100..160 に重なって描かれる
    harness = createWebview({
      svg: wireChart({ 0: [[100, 50, 200, 50]], 1: [[100, 50, 160, 50], [160, 50, 160, 120]] }),
    });

    movePointer(harness, 130, 51);

    assert.deepStrictEqual(activeWires(harness), ['0', '1']);
  });

  test('should drop a wire once the pointer passes the end of the shared line', () => {
    harness = createWebview({
      svg: wireChart({ 0: [[100, 50, 200, 50]], 1: [[100, 50, 160, 50], [160, 50, 160, 120]] }),
    });
    movePointer(harness, 130, 51);

    movePointer(harness, 190, 51);

    assert.deepStrictEqual(activeWires(harness), ['0']);
  });

  test('should hand over to the wire that continues past a corner of the traced one', () => {
    harness = createWebview({
      svg: wireChart({ 0: [[100, 50, 200, 50]], 1: [[100, 50, 160, 50], [160, 50, 160, 120]] }),
    });
    // 線1の垂直線から入り、角を曲がって共有区間へ進む(基準は線1のまま)
    movePointer(harness, 160, 100);
    assert.deepStrictEqual(activeWires(harness), ['1']);
    movePointer(harness, 140, 51);
    assert.deepStrictEqual(activeWires(harness), ['0', '1']);

    // 角を通り過ぎた直後。線1の垂直線もまだ範囲内だが、なぞっていた向きに続く線0へ移ること
    movePointer(harness, 163, 51);

    assert.deepStrictEqual(activeWires(harness), ['0']);
  });

  test('should move on to the wire that goes straight when the other one turns away', () => {
    harness = createWebview({ svg: wireChart(BRANCHING_WIRES) });

    // 共有区間を、線の真上と、線0が曲がる側へ1ずれた位置の2通りでなぞる
    for (const clientY of [50, 51]) {
      for (const clientX of [140, 158, 159, 160]) {
        movePointer(harness, clientX, clientY);
        assert.deepStrictEqual(activeWires(harness), ['0', '1'], `at (${clientX}, ${clientY})`);
      }

      // 分岐点を過ぎたら直進する線1だけになること。
      // 線0の垂直線はまだ範囲内にあるが、なぞっていた向きは水平のままである
      for (const clientX of [161, 162, 164, 170]) {
        movePointer(harness, clientX, clientY);
        assert.deepStrictEqual(activeWires(harness), ['1'], `at (${clientX}, ${clientY})`);
      }

      harness.element('svgPane').dispatchEvent(new harness.window.MouseEvent('mouseleave'));
    }
  });

  test('should keep the traced wire while it is followed around its corner', () => {
    harness = createWebview({ svg: wireChart(BRANCHING_WIRES) });
    movePointer(harness, 140, 50);

    // 線0を角で曲がり、垂直線に沿って進む
    for (const [clientX, clientY] of [[160, 50], [160, 52], [160, 54], [160, 56], [160, 100]]) {
      movePointer(harness, clientX, clientY);
      assert.ok(activeWires(harness).includes('0'),
        `wire 0 should stay at (${clientX}, ${clientY}): ${activeWires(harness)}`);
    }

    // 共有区間から離れたので、線1は外れていること
    assert.deepStrictEqual(activeWires(harness), ['0']);
  });

  for (const { order, chart, straight, turning } of CROSSED_BRANCH_CASES) {
    const shared = [straight, turning].sort();

    test(`should follow the wire that turns away from a shared line (${order})`, () => {
      harness = createWebview({ svg: wireChart(chart) });

      // 共有区間を角までなぞる
      for (const clientX of [190, 170, 161, 160]) {
        movePointer(harness, clientX, 50);
        assert.deepStrictEqual(activeWires(harness), shared, `at x=${clientX}`);
      }

      // 角を曲がり、曲がる線の垂直線の真上を下る。共有していた直線が範囲内にある間は2本とも強調される。
      // y=54 では、垂直線を跨ぐ弧(頂点は y=56)の方が共有していた直線より近いが、弧の線へは移らないこと
      for (const clientY of [51, 52, 53, 54]) {
        movePointer(harness, 160, clientY);
        assert.deepStrictEqual(activeWires(harness), shared, `at y=${clientY}`);
      }

      // その先は曲がる線だけになること。弧を横切る間も、弧の線へは移らない
      for (const clientY of [55, 56, 58, 60, 62, 66, 100]) {
        movePointer(harness, 160, clientY);
        assert.deepStrictEqual(activeWires(harness), [turning], `at y=${clientY}`);
      }
    });

    test(`should follow the wire that turns away even when the pointer skips pixels (${order})`, () => {
      harness = createWebview({ svg: wireChart(chart) });
      movePointer(harness, 170, 50);

      // 共有区間から、曲がる線の垂直線の上へ一度に移る。弧の頂点まで2、共有していた直線まで4の位置
      movePointer(harness, 160, 54);

      assert.deepStrictEqual(activeWires(harness), shared);
    });

    // 垂直線の真上と、角の内側へ1ずれた位置の2通りで下る。
    // 共有していた直線まで4の位置から、6または7の位置へ一度に進む。
    // 組ごとに test を分けるのは、teardown の後始末と実行時エラーの確認を、すべての Webview に掛けるため
    for (const clientX of [160, 161]) {
      for (const landingY of [56, 57]) {
        const skip = `${order}, x=${clientX}, landing at y=${landingY}`;

        test(`should hand over to the turning wire when the pointer skips out of reach of the straight wire (${skip})`, () => {
          harness = createWebview({ svg: wireChart(chart) });
          movePointer(harness, 170, 50);
          movePointer(harness, clientX, 50);
          movePointer(harness, clientX, 54);
          assert.deepStrictEqual(activeWires(harness), shared, 'before the skip');

          // 着いた位置では真っ直ぐ進む線が範囲から外れ、弧(頂点は y=56)が曲がる線と同じか、より近い。
          // 基準が真っ直ぐ進む線だった並びでも、一緒に強調していた曲がる線を追い続けること
          for (const clientY of [landingY, 58, 60, 62, 66, 100]) {
            movePointer(harness, clientX, clientY);
            assert.deepStrictEqual(activeWires(harness), [turning], `at y=${clientY}`);
          }
        });
      }
    }

    test(`should keep the wire that goes straight past the branch (${order})`, () => {
      harness = createWebview({ svg: wireChart(chart) });

      // 線の真上と、垂直線がある側へ1ずれた位置の2通りでなぞる
      for (const clientY of [50, 51]) {
        for (const clientX of [190, 170, 161, 160]) {
          movePointer(harness, clientX, clientY);
          assert.deepStrictEqual(activeWires(harness), shared, `at (${clientX}, ${clientY})`);
        }

        // 分岐点を過ぎたら、真っ直ぐ進む線だけになること
        for (const clientX of [159, 158, 156, 150, 120]) {
          movePointer(harness, clientX, clientY);
          assert.deepStrictEqual(activeWires(harness), [straight], `at (${clientX}, ${clientY})`);
        }

        harness.element('svgPane').dispatchEvent(new harness.window.MouseEvent('mouseleave'));
      }
    });
  }

  test('should take the direction of the nearest part when handing over to the turning wire', () => {
    // 線0は y=50 を真っ直ぐ進む。線1は x=160 で下へ曲がり、10下の y=60 で左へ曲がる。
    // 線2は y=60 を真っ直ぐ進み、線1の2つ目の水平線と重なる
    harness = createWebview({
      svg: wireChart({
        0: [[100, 50, 200, 50]],
        1: [[160, 50, 160, 60], [160, 50, 200, 50], [100, 60, 160, 60]],
        2: [[100, 60, 200, 60]],
      }),
    });
    movePointer(harness, 170, 50);
    movePointer(harness, 161, 50);
    movePointer(harness, 161, 54);
    assert.deepStrictEqual(activeWires(harness), ['0', '1']);

    // 線0が範囲から外れる位置へ一度に進み、基準を線1へ引き継ぐ。
    // 線1の2つ目の水平線も範囲内にあるが、近いのは垂直線なので、垂直線をなぞっている扱いになること
    movePointer(harness, 161, 57);
    assert.deepStrictEqual(activeWires(harness), ['1']);

    // 垂直線の端まで進む。線2の真上に来るが、垂直線をなぞっている間は横切る線なので、線1を保つこと。
    // 水平線をなぞっている扱いだと、同じ直線に載っている線2の方が近いので、そちらへ移ってしまう
    movePointer(harness, 161, 60);
    assert.deepStrictEqual(activeWires(harness), ['1']);
  });

  test('should not move to the arc of the wire on the next line while tracing off the line', () => {
    // 線0の10下を線1が通り、x=156..164 で弧を描く(頂点は (160, 56))
    harness = createWebview({
      svg: wireChart({
        0: [[100, 50, 200, 50]],
        1: [{ segment: [100, 60, 200, 60], jumps: [[156, 164]] }],
      }),
    });

    // 線0から、許容距離いっぱいの4ずれた位置をなぞる。弧のそばでは線1の弧(頂点まで2)の方が近いが、
    // 弧へ移ると、弧を抜けるまで線0へ戻れなくなる。なぞっている間は弧へ移らないこと
    for (const clientX of [120, 150, 156, 158, 160, 162, 164, 170, 190]) {
      movePointer(harness, clientX, 54);
      assert.deepStrictEqual(activeWires(harness), ['0'], `at x=${clientX}`);
    }

    // 線0が範囲から外れれば、弧の線が選ばれること
    movePointer(harness, 160, 55);
    assert.deepStrictEqual(activeWires(harness), ['1']);
  });

  test('should take the new direction after the corner so that crossing wires are still ignored', () => {
    // 線0は x=160 で下へ曲がる。その垂直線を、線1の水平線が y=90 で横切る
    harness = createWebview({
      svg: wireChart({ 0: [[160, 50, 160, 120], [100, 50, 160, 50]], 1: [[100, 90, 200, 90]] }),
    });
    movePointer(harness, 140, 50);
    movePointer(harness, 160, 50);

    // 垂直線に沿って進み、線1との交差へ来る。そこでは線1の方が近いが、線0をなぞり続けていること
    for (const clientY of [90, 87, 89, 91, 93]) {
      movePointer(harness, 161, clientY);
      assert.deepStrictEqual(activeWires(harness), ['0'], `at y=${clientY}`);
    }
  });

  test('should pick the crossed wire when the pointer is put on it below the arc', () => {
    for (const { chart, crossedWire } of BELOW_ARC_CASES) {
      harness = createWebview({ svg: wireChart(chart) });

      // 交差のちょうど上と、そこから1ずれた位置。どちらも水平線の直線上だが、
      // 水平線はアークで上を通っていて、ここには描かれていない
      for (const clientX of [150, 151]) {
        harness.element('svgPane').dispatchEvent(new harness.window.MouseEvent('mouseleave'));
        movePointer(harness, clientX, 50);
        assert.deepStrictEqual(activeWires(harness), [crossedWire], `at x=${clientX}`);
      }

      harness.dispose();
    }
    harness = createWebview();
  });

  test('should keep wires that share a jump arc highlighted together below the arc', () => {
    // 線1と線2は同じ直線を共有し、線0の垂直線を同じアークで跨ぐ
    harness = createWebview({
      svg: wireChart({
        0: [[150, 20, 150, 120]],
        1: [{ segment: [100, 50, 200, 50], jumps: [[146, 154]] }],
        2: [[120, 50, 120, 120], { segment: [120, 50, 200, 50], jumps: [[146, 154]] }],
      }),
    });
    movePointer(harness, 130, 50);
    assert.deepStrictEqual(activeWires(harness), ['1', '2']);

    // アークに沿わず真っ直ぐ通り抜ける。重なっている2本とも強調されたままであること
    for (const clientX of [146, 148, 150, 152, 154, 170]) {
      movePointer(harness, clientX, 50);
      assert.deepStrictEqual(activeWires(harness), ['1', '2'], `at x=${clientX}`);
    }
  });

  test('should do nothing for a chart without wires', () => {
    harness = createWebview();

    movePointer(harness, 5, 5);

    harness.assertNoErrors();
    assert.deepStrictEqual(activeWires(harness), []);
  });
});

suite('SvgContent - Webview runtime - wire hover with zoom and scroll', () => {
  let harness: WebviewHarness;

  /** チャート(SVG要素)の左上が置かれているクライアント座標 */
  let chartOrigin: { left: number; top: number };

  setup(() => {
    chartOrigin = { left: 30, top: 60 };
    openChart(wireChart(SINGLE_WIRE));
  });

  teardown(() => harness.dispose());

  /** チャートを開く。既に開いているものは閉じる */
  function openChart(svgText: string): void {
    harness?.dispose();
    harness = createWebview({ svg: svgText });

    // jsdom にはレイアウトが無く、表示矩形は常に 0 を返す。
    // 実ブラウザは transform: scale() を適用した後の矩形を返すので、その値を与える。
    // 拡大縮小の基点は左上(transform-origin: 0 0)のため、倍率を変えても左上は動かない
    const svg = harness.svgElement();
    svg.getBoundingClientRect = () => {
      const scale = scaleOf();
      return {
        left: chartOrigin.left, top: chartOrigin.top, x: chartOrigin.left, y: chartOrigin.top,
        width: 400 * scale, height: 300 * scale,
        right: chartOrigin.left + 400 * scale, bottom: chartOrigin.top + 300 * scale,
        toJSON: () => ({}),
      };
    };
  }

  /** 現在の拡大率(一度も拡大縮小していなければ等倍) */
  function scaleOf(): number {
    const container = harness.element('svgContainer');
    return container.style.transform === '' ? 1 : currentScale(container);
  }

  /** SVG座標の位置へポインタを動かす(実ブラウザでその位置が表示されるクライアント座標を使う) */
  function movePointerOnChart(x: number, y: number): void {
    const scale = scaleOf();
    movePointer(harness, chartOrigin.left + x * scale, chartOrigin.top + y * scale);
  }

  /**
   * チャートの左上から数えた画面上のピクセル位置へ、ポインタを動かす
   *
   * 実ブラウザは MouseEvent の座標を整数ピクセルで渡す。縮小表示では1ピクセルがSVG座標の2〜3にあたり、
   * その間の位置は指せない。小数の位置で確かめた挙動は実ブラウザで再現しないことがあるので、
   * 縮小表示で線までの距離が結果を左右するテストは、こちらで動かす。
   */
  function movePointerToPixel(pixelX: number, pixelY: number): void {
    assert.ok(Number.isInteger(pixelX) && Number.isInteger(pixelY), 'the pointer can only be on whole pixels');
    movePointer(harness, chartOrigin.left + pixelX, chartOrigin.top + pixelY);
  }

  test('should find the wire at its displayed position when zoomed in', () => {
    zoom(harness, 10, 'in');
    assert.ok(Math.abs(scaleOf() - 2) < 0.001, `the chart should be shown at 2x: ${scaleOf()}`);

    movePointerOnChart(150, 51);

    assert.deepStrictEqual(activeWires(harness), ['7']);
  });

  test('should not find the wire at its unscaled position when zoomed in', () => {
    zoom(harness, 10, 'in');

    // 等倍なら水平線の真上になるクライアント座標。2倍表示ではそこに線は無い
    movePointer(harness, chartOrigin.left + 150, chartOrigin.top + 50);

    assert.deepStrictEqual(activeWires(harness), []);
  });

  test('should find the wire at its displayed position when zoomed out', () => {
    zoom(harness, 5, 'out');
    assert.ok(Math.abs(scaleOf() - 0.5) < 0.001, `the chart should be shown at 0.5x: ${scaleOf()}`);

    movePointerOnChart(150, 51);

    assert.deepStrictEqual(activeWires(harness), ['7']);
  });

  test('should keep the reach in screen pixels when zoomed in', () => {
    // 線から3離れた位置。等倍では画面上も3ピクセルなので届く
    movePointerOnChart(150, 53);
    assert.deepStrictEqual(activeWires(harness), ['7']);

    // 2倍では画面上6ピクセル離れるので届かない
    zoom(harness, 10, 'in');
    movePointerOnChart(150, 53);

    assert.deepStrictEqual(activeWires(harness), []);
  });

  test('should keep the reach in screen pixels when zoomed out', () => {
    // 線から7離れた位置。等倍では届かない
    movePointerOnChart(150, 57);
    assert.deepStrictEqual(activeWires(harness), []);

    // 0.5倍では画面上3.5ピクセルなので届く
    zoom(harness, 5, 'out');
    movePointerOnChart(150, 57);

    assert.deepStrictEqual(activeWires(harness), ['7']);
  });

  test('should keep a minimum reach so that the thickened line itself stays in reach', () => {
    zoom(harness, 40, 'in');
    assert.ok(scaleOf() > 4, `the chart should be zoomed in far: ${scaleOf()}`);

    // 画面ピクセル基準だけだと 4/5 = 0.8 までしか届かず、強調で太くなった線の縁で外れる
    movePointerOnChart(150, 51.5);

    assert.deepStrictEqual(activeWires(harness), ['7']);
  });

  test('should keep the outer tip of the thickened corner in reach', () => {
    zoom(harness, 50, 'in');
    assert.strictEqual(scaleOf().toFixed(1), '6.0');

    // 角 (200, 50) をなぞっている
    movePointerToPixel(1200, 300);
    assert.deepStrictEqual(activeWires(harness), ['7']);

    // 強調中の線は幅3で端が角キャップなので、角の外側は右へ1.5・上へ1.5の位置まで塗られている。
    // 角からの距離は約2.12で、線の脇(1.5)より遠い。6倍では1.5が9ピクセルにあたる
    movePointerToPixel(1209, 291);

    assert.deepStrictEqual(activeWires(harness), ['7']);
  });

  test('should follow the chart when it is scrolled under a resting pointer', () => {
    movePointerOnChart(150, 50);
    assert.deepStrictEqual(activeWires(harness), ['7']);

    // スクロールするとチャートだけが動き、ポインタの下から線が居なくなる
    chartOrigin = { left: chartOrigin.left, top: chartOrigin.top - 100 };
    harness.element('svgPane').dispatchEvent(new harness.window.Event('scroll'));

    assert.deepStrictEqual(activeWires(harness), []);
  });

  test('should follow the zoom under a resting pointer', () => {
    movePointerOnChart(150, 50);
    assert.deepStrictEqual(activeWires(harness), ['7']);

    // ポインタを動かさずに拡大する。左上基点で広がるため線はポインタの下から離れる
    zoom(harness, 10, 'in');

    assert.deepStrictEqual(activeWires(harness), []);
  });

  test('should re-evaluate the highlight when the view is reset', () => {
    zoom(harness, 10, 'in');
    movePointerOnChart(150, 50);
    assert.deepStrictEqual(activeWires(harness), ['7']);

    harness.send({ command: 'resetView' });

    assert.deepStrictEqual(activeWires(harness), []);
  });

  test('should re-evaluate the highlight when the zoom is reset by double click', () => {
    zoom(harness, 10, 'in');
    movePointerOnChart(150, 50);
    assert.deepStrictEqual(activeWires(harness), ['7']);

    harness.element('svgContainer').dispatchEvent(
      new harness.window.MouseEvent('dblclick', { bubbles: true })
    );

    assert.deepStrictEqual(activeWires(harness), []);
  });

  test('should follow the jump arc of the traced wire when zoomed in', () => {
    openChart(wireChart(JUMPING_WIRES));
    zoom(harness, 10, 'in');
    movePointerOnChart(130, 50);
    assert.deepStrictEqual(activeWires(harness), ['1']);

    // アークの上をなぞる。頂点は直線から4離れており、2倍表示での許容距離(2.5)より遠い。
    // 頂点の真下には線0が通っているが、そちらへ移らないこと
    for (const degrees of [180, 135, 110, 90, 45, 0]) {
      movePointerOnChart(...pointOnArc(150, 50, 4, 4, degrees));
      assert.deepStrictEqual(activeWires(harness), ['1'], `at ${degrees} degrees`);
    }
  });

  test('should pick the wire of the jump arc when the pointer lands on the arc', () => {
    openChart(wireChart(JUMPING_WIRES));
    zoom(harness, 10, 'in');

    // なぞらずに、アークの上へ直接ポインタを置く。線0までは2、線1の直線までは約3.5
    movePointerOnChart(...pointOnArc(150, 50, 4, 4, 60));

    assert.deepStrictEqual(activeWires(harness), ['1']);
  });

  test('should follow a wide arc that jumps over several wires at once', () => {
    // 近接する2本の垂直線は1つの橋で跨ぐ。橋は幅18・高さ4の楕円弧になる
    openChart(wireChart({
      0: [[150, 20, 150, 120]],
      1: [[160, 20, 160, 120]],
      2: [{ segment: [100, 50, 200, 50], jumps: [[146, 164]] }],
    }));
    zoom(harness, 10, 'in');
    movePointerOnChart(130, 50);

    for (const degrees of [180, 140, 100, 90, 50, 0]) {
      movePointerOnChart(...pointOnArc(155, 50, 9, 4, degrees));
      assert.deepStrictEqual(activeWires(harness), ['2'], `at ${degrees} degrees`);
    }
  });

  test('should keep the traced wire when the pointer goes straight through below the arc', () => {
    openChart(wireChart(JUMPING_WIRES));
    zoom(harness, 10, 'in');
    movePointerOnChart(130, 50);

    // アークに沿わず、直線の高さのまま交差部を通り抜ける
    for (const x of [146, 148, 150, 152, 154, 170]) {
      movePointerOnChart(x, 50);
      assert.deepStrictEqual(activeWires(harness), ['1'], `at x=${x}`);
    }
  });

  test('should keep a vertical wire while it passes under the arc of another wire', () => {
    openChart(wireChart(JUMPING_WIRES));
    zoom(harness, 10, 'in');
    movePointerOnChart(150, 30);
    assert.deepStrictEqual(activeWires(harness), ['0']);

    // 垂直線をなぞってアークの頂点(y=46)と直線(y=50)を通り抜ける
    for (const y of [44, 46, 48, 50, 53]) {
      movePointerOnChart(150, y);
      assert.deepStrictEqual(activeWires(harness), ['0'], `at y=${y}`);
    }
  });

  test('should pick the crossed wire below the arc when zoomed in', () => {
    for (const { chart, crossedWire } of BELOW_ARC_CASES) {
      openChart(wireChart(chart));
      zoom(harness, 10, 'in');

      // 2倍表示では、アークはこの位置から画面上で8ピクセル離れている
      for (const x of [150, 151]) {
        harness.element('svgPane').dispatchEvent(new harness.window.MouseEvent('mouseleave'));
        movePointerOnChart(x, 50);
        assert.deepStrictEqual(activeWires(harness), [crossedWire], `at x=${x}`);
      }
    }
  });

  test('should not be pulled to the undrawn line below the arc of another wire', () => {
    // 線1(y=60)は、線0と線3の垂直線を1つのアークで跨ぐ。線2(y=70)はその下を平行に通る
    openChart(wireChart({
      0: [[150, 20, 150, 65]],
      3: [[160, 20, 160, 65]],
      1: [{ segment: [100, 60, 200, 60], jumps: [[146, 164]] }],
      2: [[100, 70, 200, 70]],
    }));
    zoom(harness, 5, 'out');
    // 0.5倍では1ピクセルがSVG座標の2にあたる。まず線2の上 (130, 70) へ置く
    movePointerToPixel(65, 35);
    assert.deepStrictEqual(activeWires(harness), ['2']);

    // 0.5倍では平行な2本がどちらも範囲に入る。(156, 64) から線2までは6、
    // 線1は描かれている部分(アーク)まで約8、描かれていない直線までなら4
    movePointerToPixel(78, 32);

    assert.deepStrictEqual(activeWires(harness), ['2']);
  });

  test('should keep following a wire around its corner past the arc of a crossing wire when zoomed out', () => {
    // 線0は (161, 50) で下へ曲がる。その垂直線を、10下を通る線1がアークで跨ぐ(頂点は (161, 56))。
    // 同じ処理が入力と出力の両方を持つと、この位置関係になる
    openChart(wireChart({
      0: [[161, 50, 161, 120], [100, 50, 161, 50]],
      1: [{ segment: [100, 60, 200, 60], jumps: [[157, 165]] }],
    }));
    zoom(harness, 5, 'out');
    // 0.5倍では1ピクセルがSVG座標の2にあたる。垂直部分は画面上で80.5の位置に来るので、
    // その真上に最も近いピクセル(80)は、垂直部分から半ピクセル(SVG座標で1)ずれている
    movePointerToPixel(65, 25);
    movePointerToPixel(80, 25);
    assert.deepStrictEqual(activeWires(harness), ['0']);

    // 0.5倍の許容距離は8(4ピクセル)なので、角を曲がったあとも水平部分がしばらく範囲に残る。
    // その間に線1のアークのすぐ脇を通る(ピクセル28では、垂直部分まで1、アークまで約0.1)。
    // 曲がった先の部分に乗っているので、移らないこと
    for (const pixelY of [26, 27, 28, 29, 30, 35]) {
      movePointerToPixel(80, pixelY);
      assert.deepStrictEqual(activeWires(harness), ['0'], `at pixel (80, ${pixelY})`);
    }
  });

  test('should keep following a wire around its corner one pixel off the line when zoomed out further', () => {
    // 上のテストと同じ位置関係を、0.3倍で、垂直部分から1ピクセル内側へずれてなぞる
    openChart(wireChart({
      0: [[160, 50, 160, 120], [100, 50, 160, 50]],
      1: [{ segment: [100, 60, 200, 60], jumps: [[156, 164]] }],
    }));
    zoom(harness, 7, 'out');
    assert.ok(Math.abs(scaleOf() - 0.3) < 0.001, `the chart should be shown at 0.3x: ${scaleOf()}`);
    // 0.3倍では1ピクセルがSVG座標の約3.3にあたる。角は画面上の (48, 15)、線1は18の高さに来る
    movePointerToPixel(39, 15);
    movePointerToPixel(47, 15);
    assert.deepStrictEqual(activeWires(harness), ['0']);

    // 垂直部分まで1ピクセル(SVG座標で約3.3)。線1のアークはそれより近くを通る(ピクセル17で約0.7)が、
    // 曲がった先の部分に乗っているので移らないこと
    for (const pixelY of [16, 17, 18, 19, 20, 24]) {
      movePointerToPixel(47, pixelY);
      assert.deepStrictEqual(activeWires(harness), ['0'], `at pixel (47, ${pixelY})`);
    }
  });

  test('should not move to the arc of a crossing wire even when off the turned part', () => {
    // 線0は (160, 51) で下へ曲がり、10下を通る線1がその垂直線をアークで跨ぐ
    openChart(wireChart({
      0: [[160, 51, 160, 121], [100, 51, 160, 51]],
      1: [{ segment: [100, 61, 200, 61], jumps: [[156, 164]] }],
    }));
    zoom(harness, 5, 'out');
    // 0.5倍では1ピクセルがSVG座標の2にあたる。垂直部分は画面上で80の位置に来る
    movePointerToPixel(65, 25);
    movePointerToPixel(78, 25);
    assert.deepStrictEqual(activeWires(harness), ['0']);

    // 垂直部分から2ピクセル(SVG座標で4)離れていて、乗っているとは扱わない位置を下る。
    // ピクセル28の (156, 56) では垂直部分(4)の方が水平部分(5)より近く、角を曲がったあとになる。
    // そこでは線1のアーク(約2.4)の方が垂直部分より近いが、アークには移らないこと。
    // 線1の直線部分(5)は垂直部分より遠いので、そちらへも移らない
    for (const pixelY of [26, 27, 28]) {
      movePointerToPixel(78, pixelY);
      assert.deepStrictEqual(activeWires(harness), ['0'], `at pixel (78, ${pixelY})`);
    }
  });

  test('should move to the parallel wire beside the corner of the traced wire when zoomed out', () => {
    // 線0は (160, 50) で下へ曲がり、10下を線1が平行に走る
    openChart(wireChart({
      0: [[160, 50, 160, 120], [100, 50, 160, 50]],
      1: [{ segment: [100, 60, 200, 60], jumps: [[156, 164]] }],
    }));
    zoom(harness, 7, 'out');
    // 0.3倍では1ピクセルがSVG座標の約3.3にあたる。角は画面上の (48, 15)、線1は18の高さに来る
    movePointerToPixel(39, 15);
    movePointerToPixel(46, 15);
    assert.deepStrictEqual(activeWires(harness), ['0']);

    // 角の2ピクセル手前から、真下にある線1の直線部分へ移る(ポインタは1回で2ピクセル進むこともある)。
    // 移った先では線0の垂直部分(SVG座標で約6.7)の方が水平部分(10)より近い。しかし垂直部分からは
    // 2ピクセル離れていて乗っていないので、角を曲がったとは扱わず、線1へ移ること
    movePointerToPixel(46, 16);
    movePointerToPixel(46, 18);

    assert.deepStrictEqual(activeWires(harness), ['1']);
  });

  test('should keep following a wire from its vertical part onto its horizontal part across the next lane', () => {
    // 線0は (150, 100) で右へ曲がり、10右のレーンを通る線1の垂直線をアークで跨ぐ
    openChart(wireChart({
      0: [[150, 20, 150, 100], { segment: [150, 100, 250, 100], jumps: [[156, 164]] }],
      1: [[160, 40, 160, 200]],
    }));
    zoom(harness, 7, 'out');
    // 0.3倍では、線0の垂直部分は画面上で45、角は (45, 30)、線1は48の位置に来る
    movePointerToPixel(45, 18);
    assert.deepStrictEqual(activeWires(harness), ['0']);

    // 0.3倍の許容距離は約13.3(4ピクセル)で、隣のレーン(3ピクセル右)を過ぎるまで垂直部分が範囲に残る。
    // その間に線1の垂直線を横切る。(48, 29) は線1の真上で、線0のアークからは約0.7離れているが、
    // 曲がった先の部分に乗っているので移らないこと
    for (const [pixelX, pixelY] of [[45, 30], [46, 30], [47, 30], [48, 30], [48, 29], [49, 30], [51, 30], [55, 30]]) {
      movePointerToPixel(pixelX, pixelY);
      assert.deepStrictEqual(activeWires(harness), ['0'], `at pixel (${pixelX}, ${pixelY})`);
    }
  });

  test('should move to the vertical wire on the next lane beside the corner of the traced wire', () => {
    // 線0は (150, 100) から下と右へ伸びる。弧は水平部分の上側に描かれるので、下側から近づく
    openChart(wireChart({
      0: [[150, 100, 150, 200], { segment: [150, 100, 250, 100], jumps: [[156, 164]] }],
      1: [[160, 40, 160, 200]],
    }));
    zoom(harness, 7, 'out');
    // 0.3倍では、線0の垂直部分は画面上で45、水平部分は30の高さ、線1は48の位置に来る
    movePointerToPixel(45, 32);
    assert.deepStrictEqual(activeWires(harness), ['0']);

    // 角の2ピクセル手前から、隣のレーンの線1へ移る。線0の水平部分(SVG座標で約6.7)の方が
    // 垂直部分(10)より近いが、2ピクセル離れていて乗っていないので、線1へ移ること
    movePointerToPixel(46, 32);
    movePointerToPixel(48, 32);

    assert.deepStrictEqual(activeWires(harness), ['1']);
  });

  test('should keep the traced wire under its bridge when the arc of a parallel wire is equally near', () => {
    // 線1と線2は10離れて平行に走り、どちらも線0の垂直線を同じ位置で跨ぐ。
    // 同じ処理の入力と出力の線は、この位置関係になる
    openChart(wireChart({
      0: [[150, 20, 150, 120]],
      1: [{ segment: [100, 50, 200, 50], jumps: [[146, 154]] }],
      2: [{ segment: [100, 60, 200, 60], jumps: [[146, 154]] }],
    }));
    movePointerOnChart(130, 53);
    assert.deepStrictEqual(activeWires(harness), ['1']);

    // 橋の真下では、線1は弧の下の直線まで3、線2は弧の頂点 (150, 56) まで3で、同じ距離になる。
    // ここで線2へ譲ると、弧の下の直線は基準の線でしか使えないため、橋を抜けるまで線1へ戻れない
    for (const x of [148, 150, 152, 156]) {
      movePointerOnChart(x, 53);
      assert.deepStrictEqual(activeWires(harness), ['1'], `at (${x}, 53)`);
    }
  });

  test('should re-evaluate the highlight when the window is resized', () => {
    movePointerOnChart(150, 50);
    assert.deepStrictEqual(activeWires(harness), ['7']);

    // 表領域は既定でウィンドウの高さの40%を占めるため、高さが変わるとチャートの位置がずれる。
    // このときポインタもスクロール位置も動かない
    chartOrigin = { left: chartOrigin.left, top: chartOrigin.top + 100 };
    harness.window.dispatchEvent(new harness.window.Event('resize'));

    assert.deepStrictEqual(activeWires(harness), []);
  });

  test('should re-evaluate the highlight while the table pane is resized by the splitter', () => {
    movePointerOnChart(150, 50);
    assert.deepStrictEqual(activeWires(harness), ['7']);

    // 表領域を広げると、その下にあるチャートが押し下げられる
    const window = harness.window;
    harness.element('splitter').dispatchEvent(new window.MouseEvent('mousedown', { clientY: 100, bubbles: true }));
    chartOrigin = { left: chartOrigin.left, top: chartOrigin.top + 100 };
    window.document.dispatchEvent(new window.MouseEvent('mousemove', { clientY: 200, bubbles: true }));
    window.document.dispatchEvent(new window.MouseEvent('mouseup', { bubbles: true }));

    assert.deepStrictEqual(activeWires(harness), []);
  });

  test('should follow the jump arc of a chart drawn by the renderer', () => {
    // procA の水平線が procB の垂直線をジャンプアークで跨ぐ配置
    const lineInfo = (text: string) =>
      new LineInfo().setTextOrg(text).updateLevel().updateType().updateLineIO();
    const processLines = ProcessLineProcessor.process([
      lineInfo('processModule'),
      lineInfo('    procA \\out dataLow'),
      lineInfo('    procB \\out dataHigh'),
    ], 10);
    const dataLines = DataLineProcessor.process([
      lineInfo('\\data dataHigh'),
      lineInfo('\\data dataLow'),
    ]);
    const rendered = new SVGRenderer('CrossingChart', new ParseInfo4Render(processLines, dataLines)).render();

    // アークの位置は属性ではなく、描かれたパスそのものから求める
    const matched = rendered.match(new RegExp(
      `<g class="${DiagramDefine.WIRE_CLASS}" data-wire="(\\d+)"[^>]*>\\s*<path d="[^"]*?` +
      '[ML] ([\\d.]+) ([\\d.]+) A ([\\d.]+) ([\\d.]+) 0 0 1 ([\\d.]+) '
    ));
    assert.ok(matched, 'the chart should contain a jump arc');
    const [wireId, arcStartX, arcY, radiusX, height, arcEndX] = [matched![1], ...matched!.slice(2).map(Number)];
    const centerX = (arcStartX + arcEndX) / 2;

    openChart(rendered);
    zoom(harness, 10, 'in');
    movePointerOnChart(arcStartX - 2, arcY);
    assert.deepStrictEqual(activeWires(harness), [wireId]);

    for (const degrees of [135, 90, 45]) {
      movePointerOnChart(...pointOnArc(centerX, arcY, radiusX, height, degrees));
      assert.deepStrictEqual(activeWires(harness), [wireId], `at ${degrees} degrees`);
    }

    // どの線もなぞっていない状態から、アークの下に見えている垂直線へ直接置く。
    // その位置に描かれているのは跨がれる側の線だけである
    const crossedWire = wireId === '0' ? '1' : '0';
    harness.element('svgPane').dispatchEvent(new harness.window.MouseEvent('mouseleave'));
    movePointerOnChart(centerX, arcY);
    assert.deepStrictEqual(activeWires(harness), [crossedWire]);
  });
});

/**
 * 離れた位置を通る2本の接続線
 *
 * 線0は y=50、線1は y=150 を通る。その間(y=100)には、どの線も届かない
 */
const SEPARATE_WIRES: WireChart = {
  0: [[100, 50, 200, 50]],
  1: [[100, 150, 200, 150]],
};

suite('SvgContent - Webview runtime - wire pin', () => {
  let harness: WebviewHarness;

  teardown(() => harness.dispose());

  /** ポインタを動かしてから、その位置をクリックする(実ブラウザでは、クリックの前に同じ位置の mousemove が届く) */
  function moveAndClick(clientX: number, clientY: number, count = 1): void {
    movePointer(harness, clientX, clientY);
    clickAt(harness, clientX, clientY, count);
  }

  /** 指定のクライアント座標でボタンを押す。離すのは releaseAt で行う */
  function pressAt(clientX: number, clientY: number): void {
    harness.element('svgPane').dispatchEvent(
      new harness.window.MouseEvent('mousedown', { clientX, clientY, detail: 1, bubbles: true })
    );
  }

  /**
   * 押していたボタンを、指定のクライアント座標まで動かして離す
   *
   * ブラウザは、押した位置から動かして離したときも、離した位置に click を届ける。
   */
  function releaseAt(clientX: number, clientY: number): void {
    movePointer(harness, clientX, clientY);
    harness.element('svgPane').dispatchEvent(
      new harness.window.MouseEvent('click', { clientX, clientY, detail: 1, bubbles: true })
    );
  }

  /** ポインタをチャートの領域の外へ出す */
  function leaveChart(): void {
    harness.element('svgPane').dispatchEvent(new harness.window.MouseEvent('mouseleave'));
  }

  /** ダブルクリックの最後に届く dblclick を発生させる(ズームがリセットされる) */
  function finishDoubleClick(): void {
    harness.element('svgContainer').dispatchEvent(new harness.window.MouseEvent('dblclick', { bubbles: true }));
  }

  /**
   * 前の固定が外れるまで待つ
   *
   * 外すまでの待ち時間は定数で変えられる。今は 0 だが、外すのはタイマーを通すので、0 でも待つ必要がある。
   */
  function waitForRelease(): Promise<void> {
    return new Promise<void>((resolve) => {
      harness.window.setTimeout(resolve, SvgContent.WIRE_PIN_RELEASE_DELAY_MS + 20);
    });
  }

  test('should keep the clicked wire marked after the pointer leaves', () => {
    harness = createWebview({ svg: wireChart(SINGLE_WIRE) });

    // 水平線から1ピクセル外れた位置。ホバーと同じく、線の真上でなくても拾えること
    moveAndClick(150, 51);
    leaveChart();

    assert.deepStrictEqual(activeWires(harness), [], 'the hover highlight should be gone');
    const pinned = harness.window.document.querySelectorAll(`.${SvgContent.WIRE_PINNED_CLASS}`);
    assert.strictEqual(pinned.length, 3, 'the vertical and both horizontal segments should stay marked');
    assert.deepStrictEqual(pinnedWires(harness), ['7']);
  });

  test('should pin all the wires that are highlighted together', () => {
    // 線1の水平線は、線0の水平線の x=100..160 に重なって描かれる
    harness = createWebview({
      svg: wireChart({ 0: [[100, 50, 200, 50]], 1: [[100, 50, 160, 50], [160, 50, 160, 120]] }),
    });

    moveAndClick(130, 51);
    leaveChart();

    assert.deepStrictEqual(pinnedWires(harness), ['0', '1']);
  });

  test('should pin the wire that the hover is highlighting rather than the nearest one', () => {
    // 水平線(0)を垂直線(1)が x=150 で横切る
    harness = createWebview({ svg: wireChart({ 0: [[100, 50, 200, 50]], 1: [[150, 20, 150, 120]] }) });

    // 水平線を少し外れたままなぞり、交差の位置でクリックする。そこでは垂直線の方が近いが、
    // 強調されているのは、なぞってきた水平線である。見えている強調と同じ線が固定されること
    movePointer(harness, 120, 52);
    moveAndClick(150, 52);

    assert.deepStrictEqual(activeWires(harness), ['0']);
    assert.deepStrictEqual(pinnedWires(harness), ['0']);
  });

  test('should pin the wire at the clicked position even if the pointer has not been moved there', () => {
    harness = createWebview({ svg: wireChart(SEPARATE_WIRES) });

    // 描き直された直後に、マウスを動かさずにクリックした場合。ポインタの位置は、まだ届いていない
    clickAt(harness, 150, 51);

    assert.deepStrictEqual(activeWires(harness), ['0'], 'the click should tell where the pointer is');
    assert.deepStrictEqual(pinnedWires(harness), ['0']);
  });

  test('should highlight another wire under the pointer while a wire is pinned', () => {
    harness = createWebview({ svg: wireChart(SEPARATE_WIRES) });
    moveAndClick(150, 50);

    movePointer(harness, 150, 150);

    assert.deepStrictEqual(activeWires(harness), ['1']);
    assert.deepStrictEqual(pinnedWires(harness), ['0']);
  });

  test('should move the pin to another wire clicked', async () => {
    harness = createWebview({ svg: wireChart(SEPARATE_WIRES) });
    moveAndClick(150, 50);

    moveAndClick(150, 150);

    // 新しい線は、前の線が外れるのを待たずに固定される
    assert.ok(pinnedWires(harness).includes('1'), `the clicked wire should be pinned at once: ${pinnedWires(harness)}`);
    await waitForRelease();
    assert.deepStrictEqual(pinnedWires(harness), ['1']);
  });

  test('should release the pin when a place without wires is clicked', async () => {
    harness = createWebview({ svg: wireChart(SEPARATE_WIRES) });
    moveAndClick(150, 50);

    moveAndClick(150, 100);
    await waitForRelease();

    assert.deepStrictEqual(pinnedWires(harness), []);
  });

  test('should keep the pin when the pinned wire is clicked again', async () => {
    harness = createWebview({ svg: wireChart(SEPARATE_WIRES) });
    moveAndClick(150, 50);

    moveAndClick(160, 50);
    await waitForRelease();

    assert.deepStrictEqual(pinnedWires(harness), ['0']);
  });

  // ダブルクリック(ズームのリセット)では固定を変えない。
  // 1回目のクリックは、線以外の場所なら「固定をやめる」、別の線の上なら「固定を移す」として、いったん反映される。
  // 2回目のクリックで、1回目の前の状態へ戻ること。
  // 組ごとに test を分けるのは、teardown の後始末と実行時エラーの確認を、すべての Webview に掛けるため
  for (const { place, clientY, afterFirstClick } of [
    { place: 'a place without wires', clientY: 100, afterFirstClick: [] },
    { place: 'another wire', clientY: 150, afterFirstClick: ['1'] },
  ]) {
    test(`should not change the pin by a double click on ${place}`, async () => {
      harness = createWebview({ svg: wireChart(SEPARATE_WIRES) });
      moveAndClick(150, 50);

      moveAndClick(150, clientY);
      await waitForRelease();
      assert.deepStrictEqual(pinnedWires(harness), afterFirstClick, 'the first click should take effect');
      clickAt(harness, 150, clientY, 2);
      finishDoubleClick();
      assert.deepStrictEqual(pinnedWires(harness), ['0']);

      // さらに続けて押しても、変わらないこと
      clickAt(harness, 150, clientY, 3);
      await waitForRelease();
      assert.deepStrictEqual(pinnedWires(harness), ['0']);
    });

    test(`should not change the pin by a double click on ${place} that ends before the previous pin is released`, async () => {
      harness = createWebview({ svg: wireChart(SEPARATE_WIRES) });
      moveAndClick(150, 50);

      // 2回目のクリックが、前の固定が外れるのを待たずに届いた場合。
      // 外すまでの待ち時間を延ばしたときは、この順になる
      moveAndClick(150, clientY);
      clickAt(harness, 150, clientY, 2);
      finishDoubleClick();
      assert.deepStrictEqual(pinnedWires(harness), ['0']);

      await waitForRelease();
      assert.deepStrictEqual(pinnedWires(harness), ['0']);
    });
  }

  test('should not pin a wire by a double click on it', async () => {
    harness = createWebview({ svg: wireChart(SEPARATE_WIRES) });

    moveAndClick(150, 50);
    clickAt(harness, 150, 50, 2);
    finishDoubleClick();
    await waitForRelease();

    assert.deepStrictEqual(pinnedWires(harness), []);
  });

  // 続けて押した回数は、ブラウザが位置と時間で数える。どの要素を押したかは関係しない。
  // そのため、1回目がチャートの領域に届かないまま、2回目(回数 2)だけが領域に届くことがある。
  // そのときに、関係の無い昔の固定へ戻さないこと。
  // 固定を線0から線1へ移してから確かめる。昔の固定(線0)へ戻ると、結果が変わる
  for (const { start, firstClick } of [
    {
      start: 'clicked outside of the chart pane',
      firstClick: () => clickOn(harness, harness.element('previewToolbar'), 150, 100),
    },
    {
      start: 'pressed in the chart pane and released outside of it',
      firstClick: () => {
        // 押した要素と離した要素が違うとき、ブラウザは、両方を含む要素へ click を届ける。チャートの領域には届かない
        pressAt(150, 100);
        harness.window.document.body.dispatchEvent(
          new harness.window.MouseEvent('click', { clientX: 150, clientY: 100, detail: 1, bubbles: true })
        );
      },
    },
  ]) {
    test(`should not go back to an old pin by the second click of a double click that is ${start}`, async () => {
      harness = createWebview({ svg: wireChart(SEPARATE_WIRES) });
      moveAndClick(150, 50);
      moveAndClick(150, 150);
      await waitForRelease();
      assert.deepStrictEqual(pinnedWires(harness), ['1']);

      firstClick();
      clickAt(harness, 150, 100, 2);
      await waitForRelease();

      assert.deepStrictEqual(pinnedWires(harness), ['1']);
    });
  }

  test('should take a press and a release within the drag distance as a click', () => {
    harness = createWebview({ svg: wireChart(SEPARATE_WIRES) });

    // 押してから離すまでに、手ぶれで少し動いた場合
    pressAt(150, 50);
    releaseAt(150 + SvgContent.WIRE_PIN_DRAG_DISTANCE_PX, 50);

    assert.deepStrictEqual(pinnedWires(harness), ['0']);
  });

  test('should not pin a wire when a drag ends on it', () => {
    harness = createWebview({ svg: wireChart(SEPARATE_WIRES) });

    // 文字の範囲選択など。ブラウザは、ドラッグを終えて離した位置にも click を届ける
    pressAt(150, 50);
    releaseAt(150 + SvgContent.WIRE_PIN_DRAG_DISTANCE_PX + 1, 50);

    assert.deepStrictEqual(activeWires(harness), ['0']);
    assert.deepStrictEqual(pinnedWires(harness), []);
  });

  test('should keep the pin when a drag ends on a place without wires', async () => {
    harness = createWebview({ svg: wireChart(SEPARATE_WIRES) });
    moveAndClick(150, 50);

    pressAt(120, 100);
    releaseAt(180, 100);
    await waitForRelease();

    assert.deepStrictEqual(pinnedWires(harness), ['0']);
  });

  test('should not take a drag that comes back near where it started as a click', async () => {
    harness = createWebview({ svg: wireChart(SEPARATE_WIRES) });
    moveAndClick(150, 50);

    // 文字を範囲選択してから、押した位置の近くまで戻して離した場合。
    // 押した位置と離した位置は近いが、その間に大きく動いている
    pressAt(120, 100);
    movePointer(harness, 180, 100);
    releaseAt(121, 100);
    await waitForRelease();

    assert.deepStrictEqual(pinnedWires(harness), ['0']);
  });

  test('should keep the pin while the view is zoomed, scrolled and reset', () => {
    harness = createWebview({ svg: wireChart(SEPARATE_WIRES) });
    moveAndClick(150, 50);
    leaveChart();

    // 固定を変えるのはクリックだけ。表示を動かす操作では変わらないこと
    zoom(harness, 3, 'in');
    harness.element('svgPane').dispatchEvent(new harness.window.Event('scroll'));
    assert.deepStrictEqual(pinnedWires(harness), ['0']);

    harness.element('resetViewButton').dispatchEvent(new harness.window.MouseEvent('click', { bubbles: true }));
    harness.send({ command: 'resetView' });
    assert.deepStrictEqual(pinnedWires(harness), ['0']);
  });

  test('should export the chart as given while a wire is pinned', async () => {
    harness = createWebview({ svg: wireChart(SEPARATE_WIRES) });
    stubRasterization(harness, { width: 400, height: 300 });
    moveAndClick(150, 50);
    leaveChart();

    // 画像にしたSVGが渡したものと同じであること(固定の見た目が写らないこと)は、後始末が確かめる
    harness.send({ command: 'exportImage', format: 'png', requestId: 'r1' });
    await harness.settle();

    assert.deepStrictEqual(pinnedWires(harness), ['0']);
    assert.deepStrictEqual(plain(harness.posted), [
      { command: 'exportImageResult', requestId: 'r1', dataUrl: 'data:image/png;base64,AAAA' },
    ]);
  });

  // 固定した線は、ホバーの判定に影響しない。
  //
  // ホバーの判定は、基準の線が範囲から外れると、一緒に強調していた線へ基準を引き継ぐ。
  // 固定した線がその相手に混ざると、ポインタがなぞっていない線へ基準が移る。
  // 横切る線を固定してから、wire hover の「should hand over to the turning wire when the pointer skips
  // out of reach of the straight wire」と同じ経路をなぞり、固定が無いときと同じ結果になることを確かめる。
  // 着く位置 (161, 56) では、固定した線の弧(頂点は (160, 56))の方が、曲がる線の垂直線(1離れている)より近い。
  // 引き継ぎが起きるのは、基準が真っ直ぐ進む線になる並びである。曲がる線が基準になる並びでは起きないが、
  // 並びによらず同じ結果になることを確かめるために含める
  for (const { order, chart, straight, turning } of CROSSED_BRANCH_CASES) {
    test(`should not hand over the traced wire to a pinned wire (${order})`, () => {
      const shared = [straight, turning].sort();
      const crossing = Object.keys(chart).find((wireId) => wireId !== straight && wireId !== turning);
      harness = createWebview({ svg: wireChart(chart) });

      // 横切る線を、ほかの線から離れた直線部分で固定する
      moveAndClick(120, 60);
      leaveChart();
      assert.deepStrictEqual(pinnedWires(harness), [crossing]);

      movePointer(harness, 170, 50);
      movePointer(harness, 161, 50);
      movePointer(harness, 161, 54);
      assert.deepStrictEqual(activeWires(harness), shared, 'before the skip');

      for (const clientY of [56, 58, 60, 62, 66, 100]) {
        movePointer(harness, 161, clientY);
        assert.deepStrictEqual(activeWires(harness), [turning], `at y=${clientY}`);
      }
      assert.deepStrictEqual(pinnedWires(harness), [crossing]);
    });
  }

  test('should do nothing for a chart without wires', () => {
    harness = createWebview();

    clickAt(harness, 5, 5);

    harness.assertNoErrors();
    assert.deepStrictEqual(pinnedWires(harness), []);
  });
});
