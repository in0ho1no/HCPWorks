import * as vscode from 'vscode';

import { ParseInfo4Render } from '../parse/parse_info_4_render';
import { BaseLineProcessor } from '../parse/line_info_list_base';
import { ProcessLineProcessor } from '../parse/line_info_list_process';
import { DataLineProcessor } from '../parse/line_info_list_data';

import { LineTypeDefine, LineTypeEnum } from '../parse/line_define';
import { LineInfo } from '../parse/line_info';
import { LineLevel } from '../parse/line_level';
import { Wire, Process2Data } from '../parse/wire';

import { DataInfo } from '../parse/data_info';
import { normalizeDataName } from '../parse/data_name';
import { ModuleMeta } from '../parse/file_parse';

import { HeaderDisplayOptions, DEFAULT_HEADER_DISPLAY_OPTIONS } from '../utils/header_display_options';
import { DiagramDefine } from './render_define';
import { DiagramElement } from './diagram_element';
import { SvgFigureDefine } from './svg_figure_define';
import { SvgOperator } from './svg_figure_if';
import { SvgFigureText } from './svg_figure_text';
import { SvgFigureLines } from './svg_figure_line';
import { SvgFigureParts } from './svg_figure_parts';
import { WireSpec, RoutedWire, JumpSpan, routeWires, computeJumpXs, mergeJumpXs } from './wire_router';



export class SVGRenderer {

  private _name: string;
  private _moduleMeta: ModuleMeta;
  private _processLines: ProcessLineProcessor;
  private _dataLines: DataLineProcessor;

  private _svgOperator: SvgOperator;
  private _svgText: string[];

  private _processElements: DiagramElement[];
  private _dataElements: DiagramElement[];

  private _svgWidth: number;
  private _svgHeight: number;
  private _svgBgColor: string;
  private _svgWireColorTable: string[];

  private _headerDisplay: HeaderDisplayOptions;

  constructor(name: string, parseInfo4Render: ParseInfo4Render) {
    this._name = name;
    this._moduleMeta = { kind: "", scope: "" };
    this._processLines = parseInfo4Render.getProcessLines();
    this._dataLines = parseInfo4Render.getDataLines();

    this._svgOperator = new SvgOperator();
    this._svgText = [];

    this._processElements = [];
    this._dataElements = [];

    this._svgWidth = 0;
    this._svgHeight = 0;
    this._svgBgColor = DiagramDefine.DEFAULT_BG_COLOR;
    this._svgWireColorTable = DiagramDefine.WIRE_COLOR_TABLE;

    this._headerDisplay = { ...DEFAULT_HEADER_DISPLAY_OPTIONS };
  }

  /**
   * パースされた要素をSVGとして描画する
   * 
   * @returns SVG文字列
   */
  render(): string {
    const startX = DiagramDefine.IMG_MARGIN;
    const startY = DiagramDefine.IMG_MARGIN;

    // タイトル部を描画
    const titleX = startX - SvgFigureDefine.CIRCLE_R;
    let titleEndX = startX;
    let titleEndY = startY + DiagramDefine.IMG_MARGIN;
    if (this._headerDisplay.showName) {
      const [tx, ty, titleSvgText] = this.setTitle(titleX, startY);
      this._svgText.push(titleSvgText);
      titleEndX = tx;
      titleEndY = ty;
    }

    // メタ情報部を描画(あれば)。表示した行数分だけ処理部の開始位置を下げる
    let contentStartY = titleEndY;
    let metaEndX = titleEndX;
    if (this._moduleMeta.kind || this._moduleMeta.scope) {
      // タイトル直下に、Name:より狭い行間(META_LINE_SHIFT)で並べる
      const metaFirstY = startY + DiagramDefine.META_LINE_SHIFT;
      const [drawnEndX, lineCount, metaSvgText] = this.drawModuleMeta(titleX, metaFirstY);
      this._svgText.push(metaSvgText);

      metaEndX = Math.max(metaEndX, drawnEndX + DiagramDefine.IMG_MARGIN);
      // メタ行数分だけ処理部を下げる(処理部以降の間隔は従来通り)
      contentStartY = titleEndY + DiagramDefine.META_LINE_SHIFT * lineCount;
    }

    // 処理部を描画
    this._processElements = this.setElements(startX, contentStartY, this._processLines);
    const [processEndX, processEndY] = this.renderProcess();

    // ワイヤーのレーン割り当てと座標決定(パス1)
    const [wireSpecs, wireDataInfos] = this.collectWireSpecs(contentStartY);
    const { wires, exitEndX } = routeWires(wireSpecs, processEndX, this._svgWireColorTable);

    // データ部を描画
    const dataStartX = Math.max(processEndX, exitEndX) + DiagramDefine.LEVEL_SHIFT;
    this._dataElements = this.setElements(dataStartX, contentStartY, this._dataLines);
    const [dataEndX, dataEndY] = this.renderData();

    // ワイヤーの終端を確定して交差ジャンプ付きで描画(パス2)
    this.finalizeWireGeometry(wires, wireDataInfos);
    this.renderDataInOutMarkers();
    this.emitWires(wires);

    // 描画終了
    this._svgWidth = Math.max(titleEndX, metaEndX, processEndX, dataEndX);
    this._svgHeight = Math.max(titleEndY, processEndY, dataEndY);
    return this.renderFinish();
  }

  /**
   * タイトル部を描画する
   * 
   * @param startX タイトル描画開始位置 X座標
   * @param startY タイトル描画開始位置 Y座標
   * @returns [終了位置のX座標, 終了位置のY座標, SVG文字列]
   */
  setTitle(startX: number, startY: number): [number, number, string] {
    // タイトル部を描画する
    const titleString = "Name: " + this._name;
    const [end_x, svgStringText] = SvgFigureText.drawString(startX, startY, titleString, 150);
    const end_y = startY + DiagramDefine.LEVEL_SHIFT;

    // 描画結果を返す
    const marginX = end_x + DiagramDefine.IMG_MARGIN;
    const marginY = end_y + DiagramDefine.IMG_MARGIN;
    return [marginX, marginY, svgStringText];
  }

  /**
   * モジュールのメタ情報部を描画する
   *
   * Name: と同様に `scope: 値` `kind: 値` のラベル付きで縦に並べて描画する。
   * 値が空の項目は描画しない。
   *
   * @param startX 描画開始位置 X座標
   * @param startY 描画開始位置 Y座標(1行目のY座標)
   * @returns [終了位置のX座標, 描画した行数, SVG文字列]
   */
  drawModuleMeta(startX: number, startY: number): [number, number, string] {
    const fontSizePercent = 100;

    // 表示順は scope, kind。値が空の項目・非表示設定の項目は除外する
    const labeledItems: [string, string][] = [
      ["scope", this._headerDisplay.showScope ? this._moduleMeta.scope : ""],
      ["kind", this._headerDisplay.showKind ? this._moduleMeta.kind : ""],
    ];

    const svgTextList: string[] = [];
    let endX = startX;
    let lineCount = 0;
    for (const [label, value] of labeledItems) {
      if (value.length === 0) {
        continue;
      }

      const lineY = startY + DiagramDefine.META_LINE_SHIFT * lineCount;
      const [lineEndX, svgText] = SvgFigureText.drawString(startX, lineY, `${label}: ${value}`, fontSizePercent);
      svgTextList.push(svgText);
      endX = Math.max(endX, lineEndX);
      lineCount++;
    }

    return [endX, lineCount, svgTextList.join(SvgFigureDefine.LINE_BREAK)];
  }

  /**
   * モジュールのメタ情報を設定する
   *
   * @param moduleMeta 設定するメタ情報
   * @returns 現在のインスタンス
   */
  setModuleMeta(moduleMeta: ModuleMeta): SVGRenderer {
    this._moduleMeta = moduleMeta;
    return this;
  }

  setDisplayOptions(options: HeaderDisplayOptions): SVGRenderer {
    this._headerDisplay = options;
    return this;
  }

  /**
   * 各要素の配置を計算して保持する
   * 
   * @param startX 描画開始位置 X座標
   * @param startY 描画開始位置 Y座標
   * @returns 配置を保持した各要素からなる配列
   */
  setElements(startX: number, startY: number, lineProcessor: BaseLineProcessor): DiagramElement[] {
    const elementList: DiagramElement[] = [];

    for (const lineInfo of lineProcessor.getLineInfoList()) {
      const element = new DiagramElement(lineInfo);

      const normalizeLevel = lineInfo.getLevel() - lineProcessor.getMinLevel();
      element.setX(startX + normalizeLevel * DiagramDefine.LEVEL_SHIFT);
      element.setY(startY + elementList.length * DiagramDefine.LEVEL_SHIFT);
      elementList.push(element);
    }

    return elementList;
  }

  /**
   * 処理部を描画する
   * 
   * @param startX 処理部描画開始位置 X座標
   * @param startY 処理部描画開始位置 Y座標
   * @returns [終了位置のX座標, 終了位置のY座標]
   */
  renderProcess(): [number, number] {
    let processHeight = 0;
    let processWidth = 0;

    const supplementValue = LineTypeDefine.get_format_by_type(LineTypeEnum.SUPPLEMENT).type_value;

    for (const nowElement of this._processElements) {
      const isSupplement = nowElement.getLineInfo().getType().type_value === supplementValue;

      // 種別に応じた図形とテキストを描画
      let [endX, svgText] = this._svgOperator.drawFigureMethod(nowElement);
      nowElement.setEndX(endX);
      this._svgText.push(svgText);

      // ステップ間の垂直線の追加
      const nowElementBeforeLineNo = nowElement.getLineInfo().getBeforeLineNo();
      const isLevelStarting = (nowElementBeforeLineNo === LineInfo.DEFAULT_VALUE);

      // 直前の要素まで線を引く
      if (!isLevelStarting) {
        const beforeElement = this._processElements[nowElementBeforeLineNo];

        const beforeElementPosBottom = beforeElement.getY() + SvgFigureDefine.CIRCLE_R;
        const nowElementPosTop = nowElement.getY() - SvgFigureDefine.CIRCLE_R;
        const lineLength = nowElementPosTop - beforeElementPosBottom;
        svgText = SvgFigureLines.drawLineV(nowElement.getX(), beforeElementPosBottom, lineLength);
        this._svgText.push(svgText);
      }

      const normalizeNowLevel = nowElement.getLineInfo().getLevel() - this._processLines.getMinLevel();
      const isLevelMin = normalizeNowLevel === LineLevel.LEVEL_MIN;

      if (isSupplement) {
        // 円の代わりに通過垂直線を描画して前後の線を繋ぐ
        svgText = SvgFigureLines.drawLineV(
          nowElement.getX(),
          nowElement.getY() - SvgFigureDefine.CIRCLE_R,
          SvgFigureDefine.FIGURE_HEIGHT
        );
        this._svgText.push(svgText);

        // 始点・レベルステップは通常と同様に描画する
        if (isLevelStarting && isLevelMin) {
          svgText = SvgFigureLines.drawLevelStart(nowElement.getX(), nowElement.getY());
          this._svgText.push(svgText);
        }
        if (isLevelStarting && !isLevelMin) {
          svgText = SvgFigureLines.drawLevelStep(nowElement.getX(), nowElement.getY());
          this._svgText.push(svgText);
        }
        // 終点マーカーも通常と同様に描画する
        if (nowElement.getLineInfo().getNextLineNo() === LineInfo.DEFAULT_VALUE) {
          svgText = SvgFigureLines.drawLevelEnd(nowElement.getX(), nowElement.getY());
          this._svgText.push(svgText);
        }

        processWidth = Math.max(processWidth, nowElement.getEndX());
        processHeight = Math.max(processHeight, nowElement.getY());
        continue;
      }

      // 始点の追加
      if (isLevelStarting && isLevelMin) {
        svgText = SvgFigureLines.drawLevelStart(nowElement.getX(), nowElement.getY());
        this._svgText.push(svgText);
      }

      // 終点の追加
      if (nowElement.getLineInfo().getNextLineNo() === LineInfo.DEFAULT_VALUE) {
        if (nowElement.getLineInfo().getType().type_value === LineTypeDefine.get_format_by_type(LineTypeEnum.RETURN).type_value) {
          // \returnは図として終点を描画する
          // パス
        } else {
          svgText = SvgFigureLines.drawLevelEnd(nowElement.getX(), nowElement.getY());
          this._svgText.push(svgText);
        }
      }

      // レベル下げの追加
      if (isLevelStarting && !isLevelMin) {
        svgText = SvgFigureLines.drawLevelStep(nowElement.getX(), nowElement.getY());
        this._svgText.push(svgText);
      }

      // 処理部の高さと幅を更新する
      processWidth = Math.max(processWidth, nowElement.getEndX());
      processHeight = Math.max(processHeight, nowElement.getY());
    }

    return [processWidth, processHeight];
  }

  /**
   * 処理部の入出力からワイヤー仕様を収集する(描画なし)
   *
   * データ行のY座標はX座標に依存しないため、データ部の配置前に確定できる。
   *
   * @param contentStartY 本体描画開始位置 Y座標
   * @returns [ワイヤー仕様のリスト, ordinalに対応するDataInfoのリスト]
   */
  private collectWireSpecs(contentStartY: number): [WireSpec[], DataInfo[]] {
    const specs: WireSpec[] = [];
    const wireDataInfos: DataInfo[] = [];

    // データ行の正規化名とY座標を事前に算出する
    const dataRows = this._dataLines.getLineInfoList().map((lineInfo, index) => ({
      name: normalizeDataName(lineInfo.getTextLessTypeIO()),
      y: contentStartY + index * DiagramDefine.LEVEL_SHIFT,
    }));

    /**
     * 入出力情報のリストからワイヤー仕様を追加する
     *
     * @param element 処理部の要素
     * @param dataInfoList 入出力情報のリスト
     * @param isInData 入力値であるか否か
     */
    const addWireSpecs = (element: DiagramElement, dataInfoList: DataInfo[], isInData: boolean): void => {
      for (const dataInfo of dataInfoList) {
        // 同じデータ名の行を接続先として収集する
        const processDataName = normalizeDataName(dataInfo.name);
        const enterYList: number[] = [];
        const enterRowIndexes: number[] = [];
        dataRows.forEach((dataRow, rowIndex) => {
          if (dataRow.name !== processDataName) {
            return;
          }
          enterYList.push(dataRow.y + (isInData ? 5 : -5));
          enterRowIndexes.push(rowIndex);
        });

        specs.push({
          ordinal: specs.length,
          isInData: isInData,
          exitStartX: element.getEndX(),
          exitY: element.getY() + (isInData ? -5 : 5),
          enterYList: enterYList,
          enterRowIndexes: enterRowIndexes,
        });
        wireDataInfos.push(dataInfo);
      }
    };

    for (const processElement of this._processElements) {
      // 入出力がなければ何もしない
      const processLineInfo = processElement.getLineInfo();
      const processInOutData = processLineInfo.getInOutData();
      if (processInOutData.getInDataList().length === 0
        && processInOutData.getOutDataList().length === 0) {
        continue;
      }

      // 関数への入出力は接続線で表現しない
      const normalizeNowLevel = processLineInfo.getLevel() - this._processLines.getMinLevel();
      if (normalizeNowLevel === LineLevel.LEVEL_MIN) {
        continue;
      }

      addWireSpecs(processElement, processInOutData.getInDataList(), true);
      addWireSpecs(processElement, processInOutData.getOutDataList(), false);
    }

    return [specs, wireDataInfos];
  }

  /**
   * データ部を描画する
   * 
   * @returns [終了位置のX座標, 終了位置のY座標]
   */
  private renderData(): [number, number] {
    // データ部を描画する
    let dataHeight = 0;
    let dataWidth = 0;

    const dataSupplementValue = LineTypeDefine.get_format_by_type(LineTypeEnum.DATA_SUPPLEMENT).type_value;

    for (const dataElement of this._dataElements) {
      const isDataSupplement = dataElement.getLineInfo().getType().type_value === dataSupplementValue;

      // 種別に応じた図形とテキストを描画
      let [endX, svgText] = this._svgOperator.drawFigureMethod(dataElement);
      dataElement.setEndX(endX);
      this._svgText.push(svgText);

      // 最小レベルか否かの判定を保持する
      const dataLineInfo = dataElement.getLineInfo();
      const normalizeLevel = dataLineInfo.getLevel() - this._dataLines.getMinLevel();
      const isLevelMin = (normalizeLevel === LineLevel.LEVEL_MIN);

      // 直前の要素の有無を保持する
      const beforeLineNo = dataLineInfo.getBeforeLineNo();
      const isLevelStarting = (beforeLineNo === LineInfo.DEFAULT_VALUE);

      // 最小レベルでは垂直線による結合を行わない
      if (!isLevelMin) {

        // 始点でなければ直前の要素があるので結合する
        if (!isLevelStarting) {
          const beforeElement = this._dataElements[beforeLineNo];

          // 垂直線を描画する
          const beforeElementPosBottom = beforeElement.getY() + SvgFigureDefine.CIRCLE_R;
          const dataElementPosTop = dataElement.getY() - SvgFigureDefine.CIRCLE_R;
          const lineLength = dataElementPosTop - beforeElementPosBottom;
          svgText = SvgFigureLines.drawLineV(dataElement.getX(), beforeElementPosBottom, lineLength);
          this._svgText.push(svgText);
        }

        // DATA_SUPPLEMENT は四角の代わりに通過垂直線を描画して前後の線を繋ぐ
        if (isDataSupplement) {
          svgText = SvgFigureLines.drawLineV(
            dataElement.getX(),
            dataElement.getY() - SvgFigureDefine.CIRCLE_R,
            SvgFigureDefine.FIGURE_HEIGHT
          );
          this._svgText.push(svgText);
        }
      }

      // レベル下げの追加
      if (!isLevelMin && isLevelStarting) {
        svgText = SvgFigureLines.drawLevelStep(dataElement.getX(), dataElement.getY());
        this._svgText.push(svgText);
      }

      // データ部の高さと幅を更新する
      dataWidth = Math.max(dataWidth, endX);
      dataHeight = Math.max(dataHeight, dataElement.getY());
    }

    return [dataWidth, dataHeight];
  }

  /**
   * 最小レベル処理の入出力マーカーをデータ部に描画する
   *
   * 関数への入出力は接続線ではなくデータ要素上の三角マーカーで表現する。
   */
  private renderDataInOutMarkers(): void {

    /**
     * データ部への入出力マーカーを描画する
     *
     * @param dataElement データ部の要素
     * @param processInfo 処理部の情報
     * @param dataInfoList 入出力情報のリスト
     * @param isInData 入力値であるか否か
     */
    const drawMarkers = (dataElement: DiagramElement, processInfo: LineInfo, dataInfoList: DataInfo[], isInData: boolean): void => {
      for (const dataInfo of dataInfoList) {
        // 同じデータ名のみ対象とする
        const dataElementName = normalizeDataName(dataElement.getLineInfo().getTextLessTypeIO());
        const processDataName = normalizeDataName(dataInfo.name);
        if (dataElementName !== processDataName) {
          continue;
        }

        // 最小レベルの処理のみ対象とする
        const normalizeLevel = processInfo.getLevel() - this._processLines.getMinLevel();
        if (normalizeLevel !== LineLevel.LEVEL_MIN) {
          continue;
        }

        const drawDataInOutMethod = isInData
          ? SvgFigureParts.drawFigureDataFuncIn
          : SvgFigureParts.drawFigureDataFuncOut;
        this._svgText.push(drawDataInOutMethod(dataElement.getX(), dataElement.getY()));
      }
    };

    // データ部のデータを順に描画する
    for (const dataElement of this._dataElements) {
      // 処理部へ存在する入出力を基準に描画する
      for (const processElement of this._processElements) {
        const processLineInfo = processElement.getLineInfo();
        const processInOutData = processLineInfo.getInOutData();
        drawMarkers(dataElement, processLineInfo, processInOutData.getInDataList(), true);
        drawMarkers(dataElement, processLineInfo, processInOutData.getOutDataList(), false);
      }
    }
  }

  /**
   * データ部の配置確定後にワイヤーの終端座標を確定し、DataInfoへ書き戻す
   *
   * @param wires ルーティング済みワイヤーのリスト
   * @param wireDataInfos ordinalに対応するDataInfoのリスト
   */
  private finalizeWireGeometry(wires: RoutedWire[], wireDataInfos: DataInfo[]): void {
    for (const wire of wires) {
      // データ側水平線の終端Xを接続先データ要素の左端に確定する
      wire.spec.enterRowIndexes.forEach((rowIndex, index) => {
        const dataElement = this._dataElements[rowIndex];
        wire.enters[index].end.x = dataElement.getX() - SvgFigureDefine.CIRCLE_R;
      });

      // 接続情報をDataInfoへ書き戻す
      const connectLine = new Process2Data();
      connectLine.exitFromProcess = wire.exit;
      connectLine.betweenProcessData = wire.vertical;
      connectLine.enterToData = wire.enters.length > 0 ? wire.enters[wire.enters.length - 1] : null;
      connectLine.color = wire.color;
      wireDataInfos[wire.spec.ordinal].connectLine = connectLine;
    }
  }

  /**
   * ルーティング済みワイヤーを描画する
   *
   * 水平線が他ワイヤーの垂直線を跨ぐ箇所にはジャンプアークを挿入する。
   * 垂直線は常に直線で描画する。
   * ジャンプアークが垂直線の上を跨いで見えるよう、全ワイヤーの垂直線を
   * 先に、水平線(アーク・矢頭含む)を後に描画する(SVGは後描画が上に重なる)。
   */
  private emitWires(wires: RoutedWire[]): void {
    // 交差判定の対象となる垂直線を集める
    const verticals = wires
      .filter(wire => wire.vertical !== null)
      .map(wire => ({
        ordinal: wire.spec.ordinal,
        x: wire.vertical!.start.x,
        y1: Math.min(wire.vertical!.start.y, wire.vertical!.end.y),
        y2: Math.max(wire.vertical!.start.y, wire.vertical!.end.y),
      }));

    /**
     * 線分のSVGを、所属するワイヤーの番号と座標を持つグループで包む
     *
     * 垂直線と水平線は別パスで出力するため、1本のワイヤーを1つの要素にまとめられない。
     * 線分ごとに同じ番号を持たせ、Webview側でまとめて扱えるようにする。
     *
     * @param wire 所属するワイヤー
     * @param segment 線分
     * @param svgText 線分のSVG文字列
     * @param jumps 線分が持つジャンプ区間
     * @returns グループで包んだSVG文字列
     */
    const wrapSegment = (wire: RoutedWire, segment: Wire, svgText: string, jumps: JumpSpan[] = []): string => {
      return SvgFigureLines.wireSegmentGroup(
        wire.spec.ordinal, segment.start.x, segment.start.y, segment.end.x, segment.end.y, svgText, jumps
      );
    };

    // 1パス目: 処理部とデータ部を結ぶ垂直線
    for (const wire of wires) {
      if (wire.vertical !== null) {
        this._svgText.push(wrapSegment(wire, wire.vertical, SvgFigureLines.drawLineV(
          wire.vertical.start.x, wire.vertical.start.y, wire.vertical.wireHeight(), wire.color
        )));
      }
    }

    // 2パス目: 水平線
    for (const wire of wires) {
      // 自ワイヤーの垂直線は跨がない
      const otherVerticals = verticals.filter(vertical => vertical.ordinal !== wire.spec.ordinal);

      /**
       * 水平セグメントが跨ぐジャンプ区間を求める
       *
       * @param segment 水平セグメント(左→右)
       * @returns ジャンプ区間のリスト
       */
      const horizontalJumps = (segment: Wire): JumpSpan[] => {
        const x1 = Math.min(segment.start.x, segment.end.x);
        const x2 = Math.max(segment.start.x, segment.end.x);
        const jumpXs = computeJumpXs({ y: segment.start.y, x1: x1, x2: x2 }, otherVerticals);
        return mergeJumpXs(jumpXs, DiagramDefine.JUMP_RADIUS, DiagramDefine.JUMP_MIN_FLAT, x1, x2);
      };

      // 処理部からの水平線(入力は処理側に矢頭)
      const drawExitMethod = wire.spec.isInData
        ? SvgFigureLines.drawArrowLWithJumps
        : SvgFigureLines.drawLineHWithJumps;
      const exitJumps = horizontalJumps(wire.exit);
      this._svgText.push(wrapSegment(wire, wire.exit, drawExitMethod(
        wire.exit.start.x, wire.exit.start.y, wire.exit.wireWidth(), exitJumps, wire.color
      ), exitJumps));

      // データ部への水平線(出力はデータ側に矢頭)
      const drawEnterMethod = wire.spec.isInData
        ? SvgFigureLines.drawLineHWithJumps
        : SvgFigureLines.drawArrowRWithJumps;
      for (const enter of wire.enters) {
        const enterJumps = horizontalJumps(enter);
        this._svgText.push(wrapSegment(wire, enter, drawEnterMethod(
          enter.start.x, enter.start.y, enter.wireWidth(), enterJumps, wire.color
        ), enterJumps));
      }
    }
  }

  /**
   * SVGの描画を終える
   * 
   * @returns SVG文字列
   */
  private renderFinish(): string {
    // SVGの描画を終える
    const margin = 50;
    const width = this._svgWidth;
    const height = this._svgHeight + margin;
    const color = this._svgBgColor;

    this._svgText.unshift(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" style="background-color: #${color}">`);
    this._svgText.splice(1, 0, `<rect x="0" y="0" width="${width}" height="${height}" fill="#${color}" stroke="#${color}"/>`);
    this._svgText.push("</svg>");
    return this._svgText.join(SvgFigureDefine.LINE_BREAK);
  }

  getSvgWidth(): number { return this._svgWidth; }
  getSvgHeight(): number { return this._svgHeight; }

  /**
   * Previewの背景色を設定する
   * 
   * @param bgColor 設定する背景色 (#RRGGBBまたはRRGGBB形式)
   * @returns 現在のインスタンス
   */
  setSvgBgColor(bgColor: string): SVGRenderer {
    const validatedColor = this.checkColorFormat(bgColor);
    if (validatedColor) {
      this._svgBgColor = validatedColor;
    } else {
      vscode.window.showWarningMessage(`無効な色形式です。設定は変更されませんでした。`);
    }
    return this;
  }

  /**
   * 現在設定されている背景色を取得する
   * 
   * @returns 背景色の16進数表現(RRGGBB形式)
   */
  getSvgBgColor(): string {
    let bgColor;
    if (!this._svgBgColor) {
      bgColor = DiagramDefine.DEFAULT_BG_COLOR;
    } else {
      bgColor = this._svgBgColor;
    }
    return bgColor.replace('#', '');
  }

  /**
   * 線の色のテーブルを設定する
   * 
   * @param wireColorTable 設定する線の色のテーブル (#RRGGBBまたはRRGGBB形式)
   * @returns 現在のインスタンス
   */
  setWireColorTable(wireColorTable: string[]): SVGRenderer {
    if (wireColorTable.length === 0) {
      vscode.window.showWarningMessage(`有効な色テーブルが指定されていません。設定は変更されませんでした。`);
      return this;
    }

    // 各色を検証・正規化する (無効な色はnullになる)
    const validatedColors = wireColorTable.map(color => this.checkColorFormat(color));

    // 無効な色を除外する
    const validColorTable = validatedColors.filter(color => color !== null);

    if (validColorTable.length === 0) {
      vscode.window.showWarningMessage(`有効な色が指定されていません。設定は変更されませんでした。`);
    } else {
      this._svgWireColorTable = validColorTable;
    }

    return this;
  }

  /**
   * 現在設定されている線の色テーブルを取得する
   * 
   * @returns 線の色テーブル(RRGGBB形式)
   */
  getWireColorTable(): string[] {
    let wireColorTable;
    if (!this._svgWireColorTable || this._svgWireColorTable.length === 0) {
      wireColorTable = DiagramDefine.WIRE_COLOR_TABLE;
    } else {
      wireColorTable = this._svgWireColorTable;
    }
    return wireColorTable.map(color => color.replace('#', ''));
  }

  /**
   * 色指定のフォーマットをチェックする
   * 
   * @param color チェックする色指定 (#RRGGBBまたはRRGGBB形式)
   * @returns 問題なければ色指定の16進数表現(RRGGBB形式)、問題があればnull
   */
  checkColorFormat(color: string): string | null {
    // nullまたはundefinedのチェック
    if (color === null) {
      return null;
    }

    // 色文字列の正規化(前後の空白を削除)
    const normalizedColor = color.trim();

    // 正規表現による入力のパターンチェック: #で始まる場合、#の後に6桁の16進数が続く
    let validFormat = /^#([0-9A-Fa-f]{6})$/;  // #RRGGBB
    let match = normalizedColor.match(validFormat);
    if (match) {
      return match[1].toUpperCase();
    }

    // 正規表現による入力のパターンチェック: #がない場合、6桁の16進数のみ
    validFormat = /^([0-9A-Fa-f]{6})$/;   // RRGGBB
    match = normalizedColor.match(validFormat);
    if (match) {
      return match[1].toUpperCase();
    }

    // どちらの形式にも合致しない場合
    vscode.window.showErrorMessage(
      `6桁の16進数形式の色を指定してください。例: #RRGGBB または RRGGBB。現在の値: ${normalizedColor}`
    );
    return null;
  }
}
