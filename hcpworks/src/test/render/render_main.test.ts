import * as assert from 'assert';
import { SVGRenderer } from '../../render/render_main';
import { ParseInfo4Render } from '../../parse/parse_info_4_render';
import { ProcessLineProcessor } from '../../parse/line_info_list_process';
import { DataLineProcessor } from '../../parse/line_info_list_data';
import { LineInfo } from '../../parse/line_info';
import { DiagramDefine } from '../../render/render_define';

function makeLineInfo(text: string): LineInfo {
  const li = new LineInfo();
  li.setTextOrg(text);
  li.updateLevel();
  li.updateType();
  li.updateLineIO();
  return li;
}

function makeRenderer(name: string = 'TestModule'): SVGRenderer {
  const processLines = ProcessLineProcessor.process([makeLineInfo('processA')], 10);
  const dataLines = DataLineProcessor.process([]);
  const parseInfo = new ParseInfo4Render(processLines, dataLines);
  return new SVGRenderer(name, parseInfo);
}

suite('SVGRenderer - Method - checkColorFormat', () => {
  test('should return uppercase color for #RRGGBB format', () => {
    const renderer = makeRenderer();
    assert.strictEqual(renderer.checkColorFormat('#ff8800'), 'FF8800');
  });

  test('should return uppercase color for RRGGBB format without hash', () => {
    const renderer = makeRenderer();
    assert.strictEqual(renderer.checkColorFormat('ff8800'), 'FF8800');
  });

  test('should return uppercase #RRGGBB', () => {
    const renderer = makeRenderer();
    assert.strictEqual(renderer.checkColorFormat('#AABBCC'), 'AABBCC');
  });

  test('should normalize lowercase to uppercase', () => {
    const renderer = makeRenderer();
    assert.strictEqual(renderer.checkColorFormat('aabbcc'), 'AABBCC');
  });

  test('should strip surrounding whitespace before check', () => {
    const renderer = makeRenderer();
    assert.strictEqual(renderer.checkColorFormat('  #FFFFFF  '), 'FFFFFF');
  });

  test('should return null for invalid string', () => {
    const renderer = makeRenderer();
    assert.strictEqual(renderer.checkColorFormat('invalid'), null);
  });

  test('should return null for 3-digit short hex', () => {
    const renderer = makeRenderer();
    assert.strictEqual(renderer.checkColorFormat('#FFF'), null);
  });

  test('should return null for empty string', () => {
    const renderer = makeRenderer();
    assert.strictEqual(renderer.checkColorFormat(''), null);
  });

  test('should return null for null input', () => {
    const renderer = makeRenderer();
    assert.strictEqual(renderer.checkColorFormat(null as unknown as string), null);
  });

  test('should return null for 7-digit hex (one too many)', () => {
    const renderer = makeRenderer();
    assert.strictEqual(renderer.checkColorFormat('#FFFFFFF'), null);
  });

  test('should return null for 5-digit hex', () => {
    const renderer = makeRenderer();
    assert.strictEqual(renderer.checkColorFormat('FFFFF'), null);
  });

  test('should return null for non-hex characters', () => {
    const renderer = makeRenderer();
    assert.strictEqual(renderer.checkColorFormat('#GGHHII'), null);
  });
});

suite('SVGRenderer - Method - getSvgBgColor / setSvgBgColor', () => {
  test('should return default background color initially', () => {
    const renderer = makeRenderer();
    const expected = DiagramDefine.DEFAULT_BG_COLOR.replace('#', '');
    assert.strictEqual(renderer.getSvgBgColor(), expected);
  });

  test('should return updated color after setting valid #RRGGBB color', () => {
    const renderer = makeRenderer();
    renderer.setSvgBgColor('#123456');
    assert.strictEqual(renderer.getSvgBgColor(), '123456');
  });

  test('should return updated color after setting valid RRGGBB color', () => {
    const renderer = makeRenderer();
    renderer.setSvgBgColor('ABCDEF');
    assert.strictEqual(renderer.getSvgBgColor(), 'ABCDEF');
  });

  test('should not change color after setting invalid color', () => {
    const renderer = makeRenderer();
    const before = renderer.getSvgBgColor();
    renderer.setSvgBgColor('notacolor');
    assert.strictEqual(renderer.getSvgBgColor(), before);
  });

  test('setSvgBgColor should return this for method chaining with valid color', () => {
    const renderer = makeRenderer();
    const result = renderer.setSvgBgColor('#FFFFFF');
    assert.strictEqual(result, renderer);
  });

  test('setSvgBgColor should return this for method chaining with invalid color', () => {
    const renderer = makeRenderer();
    const result = renderer.setSvgBgColor('bad');
    assert.strictEqual(result, renderer);
  });
});

suite('SVGRenderer - Method - getWireColorTable / setWireColorTable', () => {
  test('should return default wire color table initially', () => {
    const renderer = makeRenderer();
    const expected = DiagramDefine.WIRE_COLOR_TABLE.map(c => c.replace('#', ''));
    assert.deepStrictEqual(renderer.getWireColorTable(), expected);
  });

  test('should return updated table after setting valid colors', () => {
    const renderer = makeRenderer();
    renderer.setWireColorTable(['#FF0000', '#00FF00']);
    assert.deepStrictEqual(renderer.getWireColorTable(), ['FF0000', '00FF00']);
  });

  test('should not change table after setting empty array', () => {
    const renderer = makeRenderer();
    const before = renderer.getWireColorTable();
    renderer.setWireColorTable([]);
    assert.deepStrictEqual(renderer.getWireColorTable(), before);
  });

  test('should filter out invalid colors from table', () => {
    const renderer = makeRenderer();
    renderer.setWireColorTable(['#FF0000', 'invalid', '#00FF00']);
    assert.deepStrictEqual(renderer.getWireColorTable(), ['FF0000', '00FF00']);
  });

  test('should not change table when all colors are invalid', () => {
    const renderer = makeRenderer();
    const before = renderer.getWireColorTable();
    renderer.setWireColorTable(['bad1', 'bad2']);
    assert.deepStrictEqual(renderer.getWireColorTable(), before);
  });

  test('setWireColorTable should return this for method chaining', () => {
    const renderer = makeRenderer();
    const result = renderer.setWireColorTable(['#FF0000']);
    assert.strictEqual(result, renderer);
  });

  test('should accept single color table', () => {
    const renderer = makeRenderer();
    renderer.setWireColorTable(['#AAAAAA']);
    assert.deepStrictEqual(renderer.getWireColorTable(), ['AAAAAA']);
  });
});

suite('SVGRenderer - Method - setTitle', () => {
  test('should include module name in returned SVG text', () => {
    const renderer = makeRenderer('MyModule');
    const [, , svgText] = renderer.setTitle(10, 10);
    assert.ok(svgText.includes('MyModule'), 'SVG title should contain module name');
  });

  test('should include "Name:" prefix in SVG text', () => {
    const renderer = makeRenderer('TestMod');
    const [, , svgText] = renderer.setTitle(10, 10);
    assert.ok(svgText.includes('Name:'), 'SVG title should contain "Name:" prefix');
  });

  test('should return positive endX', () => {
    const renderer = makeRenderer('Module');
    const [endX] = renderer.setTitle(10, 10);
    assert.ok(endX > 0, 'endX should be positive');
  });

  test('should return positive endY', () => {
    const renderer = makeRenderer('Module');
    const [, endY] = renderer.setTitle(10, 10);
    assert.ok(endY > 0, 'endY should be positive');
  });

  test('should return string as third element', () => {
    const renderer = makeRenderer('Module');
    const [, , svgText] = renderer.setTitle(0, 0);
    assert.ok(typeof svgText === 'string');
  });
});

suite('SVGRenderer - Method - setElements', () => {
  test('should return element count matching line count', () => {
    const processLines = ProcessLineProcessor.process([
      makeLineInfo('processA'),
      makeLineInfo('processB'),
    ], 10);
    const dataLines = DataLineProcessor.process([]);
    const parseInfo = new ParseInfo4Render(processLines, dataLines);
    const renderer = new SVGRenderer('Test', parseInfo);

    const elements = renderer.setElements(50, 50, processLines);
    assert.strictEqual(elements.length, 2);
  });

  test('should stack elements at increasing y positions', () => {
    const processLines = ProcessLineProcessor.process([
      makeLineInfo('processA'),
      makeLineInfo('processB'),
      makeLineInfo('processC'),
    ], 10);
    const dataLines = DataLineProcessor.process([]);
    const parseInfo = new ParseInfo4Render(processLines, dataLines);
    const renderer = new SVGRenderer('Test', parseInfo);

    const elements = renderer.setElements(50, 50, processLines);
    assert.ok(elements[0].getY() < elements[1].getY());
    assert.ok(elements[1].getY() < elements[2].getY());
  });

  test('should return empty array for empty processor', () => {
    const processLines = ProcessLineProcessor.process([], 10);
    const dataLines = DataLineProcessor.process([]);
    const parseInfo = new ParseInfo4Render(processLines, dataLines);
    const renderer = new SVGRenderer('Test', parseInfo);

    const elements = renderer.setElements(50, 50, processLines);
    assert.strictEqual(elements.length, 0);
  });

  test('should set x based on startX and level', () => {
    const processLines = ProcessLineProcessor.process([
      makeLineInfo('processA'),
    ], 10);
    const dataLines = DataLineProcessor.process([]);
    const parseInfo = new ParseInfo4Render(processLines, dataLines);
    const renderer = new SVGRenderer('Test', parseInfo);

    const elements = renderer.setElements(100, 50, processLines);
    assert.ok(elements[0].getX() >= 100, 'x should be at least startX');
  });
});

suite('SVGRenderer - Method - render', () => {
  test('should return string containing <svg tag', () => {
    const renderer = makeRenderer('SimpleModule');
    const svg = renderer.render();
    assert.ok(svg.includes('<svg'), 'Output should contain <svg tag');
  });

  test('should return string containing </svg>', () => {
    const renderer = makeRenderer('SimpleModule');
    const svg = renderer.render();
    assert.ok(svg.includes('</svg>'), 'Output should end with </svg>');
  });

  test('should update getSvgWidth to positive value after render', () => {
    const renderer = makeRenderer('SimpleModule');
    assert.strictEqual(renderer.getSvgWidth(), 0);
    renderer.render();
    assert.ok(renderer.getSvgWidth() > 0, 'svgWidth should be positive after render');
  });

  test('should update getSvgHeight to positive value after render', () => {
    const renderer = makeRenderer('SimpleModule');
    assert.strictEqual(renderer.getSvgHeight(), 0);
    renderer.render();
    assert.ok(renderer.getSvgHeight() > 0, 'svgHeight should be positive after render');
  });

  test('should include set background color in rendered svg', () => {
    const renderer = makeRenderer('Module');
    renderer.setSvgBgColor('#ABCDEF');
    const svg = renderer.render();
    assert.ok(svg.includes('ABCDEF'), 'SVG should include the background color');
  });

  test('should include module name in rendered svg', () => {
    const renderer = makeRenderer('UniqueModuleName');
    const svg = renderer.render();
    assert.ok(svg.includes('UniqueModuleName'), 'SVG should include module name');
  });

  test('should render with data lines', () => {
    const processLines = ProcessLineProcessor.process([
      makeLineInfo('    processA \\in dataX \\out dataY'),
    ], 10);
    const dataLines = DataLineProcessor.process([
      makeLineInfo('\\data dataX'),
      makeLineInfo('\\data dataY'),
    ]);
    const parseInfo = new ParseInfo4Render(processLines, dataLines);
    const renderer = new SVGRenderer('WithData', parseInfo);
    const svg = renderer.render();
    assert.ok(svg.includes('<svg'), 'Should produce valid SVG with data lines');
  });

  test('should connect decorated data name with plain io name', () => {
    // processModule (level 0) を追加して minLevel=0 にする。
    // これにより processA (level 1) が LEVEL_MIN 扱いにならず、
    // データへの接続線(<line>)が描画される。
    // DataInfo.connectLine はレンダリング時に変更されるため、
    // matchRenderer / mismatchRenderer には別インスタンスを渡す。
    function makeProcessLines() {
      return ProcessLineProcessor.process([
        makeLineInfo('processModule'),
        makeLineInfo('    processA \\out カウンタ'),
      ], 10);
    }

    const matchRenderer = new SVGRenderer(
      'DecoratedDataConnectionMatch',
      new ParseInfo4Render(
        makeProcessLines(),
        DataLineProcessor.process([makeLineInfo('\\data <ins>カウンタ</ins>')])
      )
    );
    const mismatchRenderer = new SVGRenderer(
      'DecoratedDataConnectionMismatch',
      new ParseInfo4Render(
        makeProcessLines(),
        DataLineProcessor.process([makeLineInfo('\\data 別データ')])
      )
    );

    const matchSvg = matchRenderer.render();
    const mismatchSvg = mismatchRenderer.render();
    const matchLineCount = (matchSvg.match(/<line /g) ?? []).length;
    const mismatchLineCount = (mismatchSvg.match(/<line /g) ?? []).length;

    assert.ok(matchLineCount > mismatchLineCount,
      'decorated/plain matching should produce additional connection lines');
  });
});

suite('SVGRenderer - Method - drawModuleMeta', () => {
  test('should include kind and scope values with labels in rendered svg', () => {
    const renderer = makeRenderer('MetaModule')
      .setModuleMeta({ kind: '新規作成', scope: '公開関数' });
    const svg = renderer.render();
    assert.ok(svg.includes('scope: 公開関数'), 'SVG should include the labeled scope line');
    assert.ok(svg.includes('kind: 新規作成'), 'SVG should include the labeled kind line');
  });

  test('should not break rendering when meta is empty', () => {
    const renderer = makeRenderer('NoMeta').setModuleMeta({ kind: '', scope: '' });
    const svg = renderer.render();
    assert.ok(svg.includes('<svg'), 'Should still produce valid SVG without meta');
  });

  test('setModuleMeta should return the renderer for chaining', () => {
    const renderer = makeRenderer('Chain');
    assert.strictEqual(renderer.setModuleMeta({ kind: 'a', scope: 'b' }), renderer);
  });

  test('should render only the provided value when one is empty', () => {
    const renderer = makeRenderer('OneMeta').setModuleMeta({ kind: '既存変更', scope: '' });
    const svg = renderer.render();
    assert.ok(svg.includes('kind: 既存変更'), 'SVG should include the labeled kind line');
    assert.ok(!svg.includes('scope:'), 'SVG should not include an empty scope line');
  });
});

suite('SVGRenderer - Method - setDisplayOptions', () => {
  test('setDisplayOptions should return the renderer for chaining', () => {
    const renderer = makeRenderer('Chain');
    assert.strictEqual(renderer.setDisplayOptions({ showName: true, showScope: true, showKind: true }), renderer);
  });

  test('should omit Name when showName is false', () => {
    const renderer = makeRenderer('HideName').setDisplayOptions({ showName: false, showScope: true, showKind: true });
    const svg = renderer.render();
    assert.ok(!svg.includes('Name:'), 'SVG should not include Name when showName is false');
  });

  test('should omit scope when showScope is false', () => {
    const renderer = makeRenderer('HideScope')
      .setModuleMeta({ kind: 'new', scope: 'extern' })
      .setDisplayOptions({ showName: true, showScope: false, showKind: true });
    const svg = renderer.render();
    assert.ok(!svg.includes('scope:'), 'SVG should not include scope when showScope is false');
    assert.ok(svg.includes('kind: new'), 'SVG should still include kind');
  });

  test('should omit kind when showKind is false', () => {
    const renderer = makeRenderer('HideKind')
      .setModuleMeta({ kind: 'new', scope: 'extern' })
      .setDisplayOptions({ showName: true, showScope: true, showKind: false });
    const svg = renderer.render();
    assert.ok(!svg.includes('kind:'), 'SVG should not include kind when showKind is false');
    assert.ok(svg.includes('scope: extern'), 'SVG should still include scope');
  });

  test('should produce valid SVG when all display options are false', () => {
    const renderer = makeRenderer('HideAll')
      .setModuleMeta({ kind: 'new', scope: 'extern' })
      .setDisplayOptions({ showName: false, showScope: false, showKind: false });
    const svg = renderer.render();
    assert.ok(svg.includes('<svg'), 'Should still produce valid SVG');
    assert.ok(!svg.includes('Name:'), 'SVG should not include Name');
    assert.ok(!svg.includes('scope:'), 'SVG should not include scope');
    assert.ok(!svg.includes('kind:'), 'SVG should not include kind');
  });
});

suite('SVGRenderer - SUPPLEMENT rendering', () => {
  function countLines(svg: string): number {
    return (svg.match(/<line /g) ?? []).length;
  }

  test('should render SUPPLEMENT as last element and include supplement text', () => {
    const processLines = ProcessLineProcessor.process([
      makeLineInfo('processA'),
      makeLineInfo('\\supplement (note)'),
    ], 10);
    const dataLines = DataLineProcessor.process([]);
    const parseInfo = new ParseInfo4Render(processLines, dataLines);
    const svg = new SVGRenderer('SupplLast', parseInfo).render();
    assert.ok(svg.includes('<svg'), 'Should produce valid SVG');
    assert.ok(svg.includes('(note)'), 'SVG should contain supplement text');
  });

  test('should render SUPPLEMENT as non-last element and include supplement text', () => {
    const processLines = ProcessLineProcessor.process([
      makeLineInfo('processA'),
      makeLineInfo('\\supplement (note)'),
      makeLineInfo('processB'),
    ], 10);
    const dataLines = DataLineProcessor.process([]);
    const parseInfo = new ParseInfo4Render(processLines, dataLines);
    const svg = new SVGRenderer('SupplMiddle', parseInfo).render();
    assert.ok(svg.includes('<svg'), 'Should produce valid SVG');
    assert.ok(svg.includes('(note)'), 'SVG should contain supplement text');
  });

  test('should draw endpoint marker when SUPPLEMENT is last (passthrough + same markers as normal element)', () => {
    // SUPPLEMENT alone at level 0:
    //   passthrough(1) + drawLevelStart(2) + drawLevelEnd(2) = 5 lines
    const processLinesSuppl = ProcessLineProcessor.process([
      makeLineInfo('\\supplement (note)'),
    ], 10);
    const svgSuppl = new SVGRenderer('SupplOnly',
      new ParseInfo4Render(processLinesSuppl, DataLineProcessor.process([]))
    ).render();

    // Normal element alone at level 0:
    //   circle(not a line) + drawLevelStart(2) + drawLevelEnd(2) = 4 lines
    const processLinesNormal = ProcessLineProcessor.process([
      makeLineInfo('processA'),
    ], 10);
    const svgNormal = new SVGRenderer('NormalOnly',
      new ParseInfo4Render(processLinesNormal, DataLineProcessor.process([]))
    ).render();

    // SUPPLEMENT has exactly 1 extra line (passthrough) compared to normal element.
    // If the endpoint marker were missing, SUPPLEMENT would have only 3 lines.
    assert.strictEqual(countLines(svgSuppl), countLines(svgNormal) + 1,
      `SUPPLEMENT-as-last (${countLines(svgSuppl)}) should have exactly 1 more line than normal element (${countLines(svgNormal)})`);
  });
});

suite('SVGRenderer - Wire routing (lanes and jumps)', () => {
  const jumpArcPattern = new RegExp(`A [\\d.]+ ${DiagramDefine.JUMP_RADIUS} 0 0 1`);

  test('should draw a jump arc when a horizontal wire crosses another vertical wire', () => {
    // procA→dataLow と procB→dataHigh のY区間が交差する配置:
    // procB の垂直線(レーン0)を procA の水平線が跨ぐ
    const processLines = ProcessLineProcessor.process([
      makeLineInfo('processModule'),
      makeLineInfo('    procA \\out dataLow'),
      makeLineInfo('    procB \\out dataHigh'),
    ], 10);
    const dataLines = DataLineProcessor.process([
      makeLineInfo('\\data dataHigh'),
      makeLineInfo('\\data dataLow'),
    ]);
    const svg = new SVGRenderer('CrossingChart',
      new ParseInfo4Render(processLines, dataLines)).render();

    assert.ok(jumpArcPattern.test(svg), 'crossing chart should contain a jump arc path');
    assert.ok(svg.includes('fill="none"'), 'jump path should not be filled');
  });

  test('should draw jump arcs above vertical wires (verticals first, horizontals last)', () => {
    // ジャンプアーク付き水平線が跨ぎ先の垂直線より後(=上)に描画されること。
    // 逆順だと垂直線がアークの頂点を上塗りし、上下関係が逆転して見える
    const processLines = ProcessLineProcessor.process([
      makeLineInfo('processModule'),
      makeLineInfo('    procA \\out dataLow'),
      makeLineInfo('    procB \\out dataHigh'),
    ], 10);
    const dataLines = DataLineProcessor.process([
      makeLineInfo('\\data dataHigh'),
      makeLineInfo('\\data dataLow'),
    ]);
    const svg = new SVGRenderer('CrossingChart',
      new ParseInfo4Render(processLines, dataLines)).render();

    const arcIndex = svg.search(jumpArcPattern);
    assert.ok(arcIndex >= 0, 'crossing chart should contain a jump arc path');

    // 跨がれる側の垂直線(procBのワイヤー色 = テーブル2色目)がアークより先に出現すること
    const secondColor = DiagramDefine.WIRE_COLOR_TABLE[1];
    const crossedVertical = svg.search(new RegExp(`<line x1="(\\d+)" y1="\\d+" x2="\\1" y2="\\d+" stroke="#${secondColor}"\\/>`));
    assert.ok(crossedVertical >= 0, 'crossed vertical wire should exist');
    assert.ok(crossedVertical < arcIndex,
      `vertical (index ${crossedVertical}) should be drawn before the jump arc (index ${arcIndex})`);
  });

  test('should not emit jump arcs when wires do not cross', () => {
    const processLines = ProcessLineProcessor.process([
      makeLineInfo('processModule'),
      makeLineInfo('    procA \\out dataA'),
    ], 10);
    const dataLines = DataLineProcessor.process([
      makeLineInfo('\\data dataA'),
    ]);
    const svg = new SVGRenderer('NoCrossingChart',
      new ParseInfo4Render(processLines, dataLines)).render();

    assert.ok(!jumpArcPattern.test(svg), 'non-crossing chart should not contain jump arcs');
  });

  test('should compress width by sharing lanes for disjoint wire intervals', () => {
    // 同一テキスト長で、ワイヤーY区間が離れている(レーン共有)配置と
    // 交差する(レーン2本)配置の幅を比較する
    function makeProcessLines() {
      return ProcessLineProcessor.process([
        makeLineInfo('processModule'),
        makeLineInfo('    procA \\out dataA'),
        makeLineInfo('    fill1'),
        makeLineInfo('    fill2'),
        makeLineInfo('    procB \\out dataB'),
      ], 10);
    }

    const sharedRenderer = new SVGRenderer('SharedLanes',
      new ParseInfo4Render(makeProcessLines(), DataLineProcessor.process([
        makeLineInfo('\\data fill0'),
        makeLineInfo('\\data dataA'),
        makeLineInfo('\\data fill3'),
        makeLineInfo('\\data fill4'),
        makeLineInfo('\\data dataB'),
      ])));
    const separateRenderer = new SVGRenderer('SeparateLanes',
      new ParseInfo4Render(makeProcessLines(), DataLineProcessor.process([
        makeLineInfo('\\data fill0'),
        makeLineInfo('\\data dataB'),
        makeLineInfo('\\data fill3'),
        makeLineInfo('\\data fill4'),
        makeLineInfo('\\data dataA'),
      ])));

    sharedRenderer.render();
    separateRenderer.render();

    assert.ok(sharedRenderer.getSvgWidth() < separateRenderer.getSvgWidth(),
      `shared-lane width (${sharedRenderer.getSvgWidth()}) should be smaller than ` +
      `separate-lane width (${separateRenderer.getSvgWidth()})`);
  });

  /**
   * 描画結果から、ワイヤーの番号ごとの線分座標を取り出す
   *
   * @returns ワイヤーの番号 → [開始X, 開始Y, 終了X, 終了Y] の配列
   */
  function wireSegmentsOf(svg: string): Map<string, number[][]> {
    const pattern = new RegExp(
      `<g class="${DiagramDefine.WIRE_CLASS}" data-wire="(\\d+)" data-seg="([^"]+)"[^>]*>`, 'g'
    );
    const segments = new Map<string, number[][]>();
    for (const match of svg.matchAll(pattern)) {
      const list = segments.get(match[1]) ?? [];
      list.push(match[2].split(',').map(Number));
      segments.set(match[1], list);
    }
    return segments;
  }

  test('should tag every segment of a wire with the same wire id', () => {
    // 垂直線と水平線は別パスで出力されるため、1本のワイヤーの線分は離れた位置に現れる。
    // それでも同じ番号でまとめられること
    const processLines = ProcessLineProcessor.process([
      makeLineInfo('processModule'),
      makeLineInfo('    procA \\out dataLow'),
      makeLineInfo('    procB \\out dataHigh'),
    ], 10);
    const dataLines = DataLineProcessor.process([
      makeLineInfo('\\data dataHigh'),
      makeLineInfo('\\data dataLow'),
    ]);
    const svg = new SVGRenderer('TaggedWires',
      new ParseInfo4Render(processLines, dataLines)).render();

    const segments = wireSegmentsOf(svg);
    assert.deepStrictEqual([...segments.keys()].sort(), ['0', '1']);
    for (const [wireId, list] of segments) {
      const verticals = list.filter(([startX, , endX]) => startX === endX);
      const horizontals = list.filter(([, startY, , endY]) => startY === endY);
      assert.strictEqual(verticals.length, 1, `wire ${wireId} should have one vertical segment`);
      assert.strictEqual(horizontals.length, 2, `wire ${wireId} should have the exit and the enter segment`);
    }
  });

  test('should tag the segments with their final end points', () => {
    const processLines = ProcessLineProcessor.process([
      makeLineInfo('processModule'),
      makeLineInfo('    procA \\out dataX'),
    ], 10);
    const dataLines = DataLineProcessor.process([
      makeLineInfo('\\data filler'),
      makeLineInfo('\\data dataX'),
    ]);
    const svg = new SVGRenderer('SegmentEnds',
      new ParseInfo4Render(processLines, dataLines)).render();

    const list = wireSegmentsOf(svg).get('0');
    assert.ok(list, 'the wire should be tagged');
    const vertical = list!.find(([startX, , endX]) => startX === endX)!;
    const laneX = vertical[0];
    const exit = list!.find(([, startY, endX, endY]) => startY === endY && endX === laneX)!;
    const enter = list!.find(([startX, startY, , endY]) => startY === endY && startX === laneX)!;
    assert.ok(exit, 'the exit segment should end at the lane');
    assert.ok(enter, 'the enter segment should start at the lane');

    // データ側の水平線の終端はデータ部の配置後に確定する。仮置き(レーンX)のままだと
    // 長さ0の線分として記録され、Webview側でその線分に近づいても拾えなくなる
    assert.ok(enter[2] > laneX, `the enter segment should reach the data element: ${enter}`);

    // 記録した座標が実際に描いた線と一致すること
    const [startX, startY, endX, endY] = vertical;
    assert.ok(
      svg.includes(`<line x1="${startX}" y1="${startY}" x2="${endX}" y2="${endY}" `),
      'the tagged vertical segment should match the drawn line'
    );
  });

  test('should tag a jumping segment with the spans of the arcs it draws', () => {
    // procA の水平線が procB の垂直線をジャンプアークで跨ぐ配置
    const processLines = ProcessLineProcessor.process([
      makeLineInfo('processModule'),
      makeLineInfo('    procA \\out dataLow'),
      makeLineInfo('    procB \\out dataHigh'),
    ], 10);
    const dataLines = DataLineProcessor.process([
      makeLineInfo('\\data dataHigh'),
      makeLineInfo('\\data dataLow'),
    ]);
    const svg = new SVGRenderer('JumpTags',
      new ParseInfo4Render(processLines, dataLines)).render();

    // アークは直線から離れて描かれるため、Webview側は属性の値でアークまでの距離を求める。
    // 属性が実際に描いたアークと食い違うと、アークの上に居ても拾えなくなる
    const groups = [...svg.matchAll(new RegExp(
      `<g class="${DiagramDefine.WIRE_CLASS}"[^>]* data-seg="([^"]+)" data-jumps="([^"]+)">\\s*<path d="([^"]+)"`, 'g'
    ))];
    assert.ok(groups.length > 0, 'the jumping segment should carry data-jumps');

    let taggedArcs = 0;
    for (const [, seg, jumps, d] of groups) {
      const y = Number(seg.split(',')[1]);
      for (const jump of jumps.split(';')) {
        const [startX, endX, height] = jump.split(',').map(Number);
        assert.strictEqual(height, DiagramDefine.JUMP_RADIUS);
        assert.ok(
          d.includes(`${startX} ${y} A ${(endX - startX) / 2} ${height} 0 0 1 ${endX} ${y}`),
          `the path should draw the tagged arc ${jump}: ${d}`
        );
        taggedArcs++;
      }
    }
    assert.strictEqual(taggedArcs, [...svg.matchAll(new RegExp(jumpArcPattern, 'g'))].length,
      'every drawn arc should be tagged');
  });

  test('should not tag a segment without arcs', () => {
    const processLines = ProcessLineProcessor.process([
      makeLineInfo('processModule'),
      makeLineInfo('    procA \\out dataA'),
    ], 10);
    const dataLines = DataLineProcessor.process([
      makeLineInfo('\\data dataA'),
    ]);
    const svg = new SVGRenderer('NoJumpTags',
      new ParseInfo4Render(processLines, dataLines)).render();

    assert.ok(svg.includes(`class="${DiagramDefine.WIRE_CLASS}"`), 'the wire should be tagged');
    assert.ok(!svg.includes('data-jumps'), 'a segment without arcs should not carry data-jumps');
  });

  test('should give wires drawn on the same line the same jump arcs where they overlap', () => {
    // Webview側のホバー強調は、同じ直線に重なる線同士を「アークの下の直線」も含めて比べ、
    // まとめて強調する。これは、重なる区間ではアークの形が一致することを前提にしている。
    // ワイヤーは1つのデータ行にしか繋がらず、自分の垂直線を同じ直線上のワイヤーに
    // 跨がれないので成り立つ。配線の規則を変えてこのテストが失敗するようになったら、
    // Webview側の重なり判定(svg_content.ts)も、描かれた形同士で比べるように見直すこと
    let seed = 20261208;
    const random = (count: number): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return Math.floor(seed / 4294967296 * count);
    };
    const groupPattern = new RegExp(
      `<g class="${DiagramDefine.WIRE_CLASS}" data-wire="(\\d+)" data-seg="([^"]+)"(?: data-jumps="([^"]+)")?>`, 'g'
    );

    let sharedPairs = 0;
    let sharedPairsWithArcs = 0;
    for (let chart = 0; chart < 200; chart++) {
      // 入出力をランダムに持つ処理を並べる。同じ処理が複数の入力を持つと処理側の水平線が、
      // 複数の処理が同じデータを入力にするとデータ側の水平線が、同じ直線に重なる
      const names = Array.from({ length: 3 + random(8) }, (_, index) => `data${index}`);
      const processTexts = ['processModule'];
      for (let index = 4 + random(16); index > 0; index--) {
        let text = `    proc${index}`;
        for (let io = random(4); io > 0; io--) {
          text += ` ${random(2) === 0 ? '\\in' : '\\out'} ${names[random(names.length)]}`;
        }
        processTexts.push(text);
      }
      const svg = new SVGRenderer('SharedLines', new ParseInfo4Render(
        ProcessLineProcessor.process(processTexts.map(makeLineInfo), 10),
        DataLineProcessor.process(names.map(name => makeLineInfo(`\\data ${name}`)))
      )).render();

      const horizontals = [...svg.matchAll(groupPattern)]
        .map(([, wireId, seg, jumps]) => {
          const [startX, startY, endX, endY] = seg.split(',').map(Number);
          return {
            wireId, startY, endY, x1: Math.min(startX, endX), x2: Math.max(startX, endX),
            jumps: (jumps ?? '').split(';').filter(jump => jump !== '').map(jump => jump.split(',').map(Number)),
          };
        })
        .filter(segment => segment.startY === segment.endY);

      for (const [index, a] of horizontals.entries()) {
        for (const b of horizontals.slice(index + 1)) {
          const from = Math.max(a.x1, b.x1);
          const to = Math.min(a.x2, b.x2);
          if (a.wireId === b.wireId || a.startY !== b.startY || from >= to) {
            continue;
          }

          // 重なる区間に掛かるアークの一覧
          const arcsOf = (segment: typeof a): string => segment.jumps
            .filter(([startX, endX]) => startX < to && from < endX)
            .map(jump => jump.join(','))
            .join(';');
          sharedPairs++;
          if (arcsOf(a) !== '') {
            sharedPairsWithArcs++;
          }
          assert.strictEqual(arcsOf(a), arcsOf(b),
            `chart ${chart}: wires ${a.wireId} and ${b.wireId} overlap on y=${a.startY} (x=${from}..${to}) ` +
            `but draw different arcs: ${processTexts.join(' / ')}`);
        }
      }
    }

    // 重なる線と、その区間のアークが実際に現れていること(前提を確かめられていること)
    assert.ok(sharedPairs > 100, `overlapping wires should appear: ${sharedPairs}`);
    assert.ok(sharedPairsWithArcs > 100, `overlapping wires with arcs should appear: ${sharedPairsWithArcs}`);
  });

  test('should write back connectLine to DataInfo after render', () => {
    const processLines = ProcessLineProcessor.process([
      makeLineInfo('processModule'),
      makeLineInfo('    procA \\out dataX'),
    ], 10);
    const dataLines = DataLineProcessor.process([
      makeLineInfo('\\data dataX'),
    ]);
    new SVGRenderer('ConnectLineWriteBack',
      new ParseInfo4Render(processLines, dataLines)).render();

    const outData = processLines.getLineInfoList()[1].getInOutData().getOutDataList()[0];
    const connectLine = outData.connectLine;
    assert.ok(connectLine, 'connectLine should be set after render');
    assert.ok(connectLine!.exitFromProcess, 'exitFromProcess should be set');
    assert.ok(connectLine!.betweenProcessData, 'betweenProcessData should be set');
    assert.ok(connectLine!.enterToData, 'enterToData should be set');
    assert.ok(typeof connectLine!.color === 'string' && connectLine!.color.length > 0,
      'color should be set');
  });
});
