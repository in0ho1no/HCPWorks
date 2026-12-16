import { WebviewDefine } from './webview_define';
import { PreviewElements } from './webview_types';
import {
  drawnPointOf, nearerOf, nearestPointsByWire, pointOf, straightPointOf, CollectedWires, NearestPoint, NearestPoints,
} from './wire_geometry';
import { createWireMarker } from './wire_marker';

// 接続線のホバー強調
//
// 線に当たり判定用の要素を重ねる方式は採らない。線が多い図では水平線が垂直線を
// 何度も横切るため、当たり判定を太くするほど交差部で別の線に奪われる。
// 代わりにポインタ位置から各線分までの距離を計算し、最も近い線を選ぶ。
const wireActiveClass = WebviewDefine.WIRE_ACTIVE_CLASS;
const wireHoverTolerancePx = WebviewDefine.WIRE_HOVER_TOLERANCE_PX;
const wireHoverMinTolerance = WebviewDefine.WIRE_HOVER_MIN_TOLERANCE;
const wireHoverOnLinePx = WebviewDefine.WIRE_HOVER_ON_LINE_PX;

/** 強調の基準にしている線と、その線をなぞっている向き */
interface PrimaryWire {
  wireId: string;

  /** なぞっている向き。水平なら true、垂直なら false */
  horizontal: boolean;
}

/** 線の番号 → その線の向き別の最近点(nearestPointsByWire の戻り値) */
type NearestByWire = Map<string, NearestPoints>;

/** ホバー強調が、ほかの部品へ渡す操作 */
export interface WireHover {
  /**
   * 直近のポインタ位置に基づいて強調をやり直す
   *
   * ポインタが動かないまま図が動いたとき(ズーム・表領域の高さの変更など)に呼ぶ。
   */
  update(): void;

  /**
   * ポインタがその位置にあるものとして、ホバーで強調している線の番号を返す
   *
   * クリックした位置の線を知るために使う。
   */
  wiresAt(clientX: number, clientY: number): string[];
}

/**
 * 接続線のホバー強調を用意する
 *
 * 強調の状態(基準の線・ホバーで強調している線・直近のポインタ位置)は、この中だけで持つ。
 * 倍率は表示状態が持つため、必要なときに getScale で受け取る。
 * クリックでの固定(wire_pin.ts)は、ここの判定の結果を wiresAt で読むだけで、ここの状態には書き込まない。
 *
 * @param elements - プレビューの要素(container・svgPane)
 * @param getScale - 現在の倍率を返す関数
 * @param wires - チャートから集めた接続線
 */
export function createWireHover(
  elements: Pick<PreviewElements, 'container' | 'svgPane'>,
  getScale: () => number,
  wires: CollectedWires
): WireHover {
  const { container, svgPane } = elements;

  const chartSvg = container.querySelector('svg');

  const { wirePieces, wireGroups } = wires;

  // ホバー強調のクラスの付け外し。どの線にクラスを付けているかは marker が持つ
  const marker = createWireMarker(wireGroups, wireActiveClass);

  // 強調の基準にしている線と、その線をなぞっている向き
  //
  // この下の関数にある「!」は、型では表せない次の前提を表している。
  // - なぞっている向き(tracedDirection の戻り値)が null でないとき、基準の線は必ずある
  // - 基準の線とホバーで強調している線は、線分を持つ線なので、nearestPointsByWire の結果に必ず入っている
  let primaryWire: PrimaryWire | null = null;
  // ホバーで強調している線の番号(判定の結果)
  //
  // 基準の線が範囲から外れたときに、基準を引き継ぐ相手の候補でもある(handOverPrimaryWire)。
  // ホバー以外の理由で強調する線(クリックで固定した線)を、ここへ混ぜないこと。
  // 混ぜると、ポインタがなぞっていない線へ基準が移る
  let hoveredWireIds: string[] = [];
  // 直近のポインタ位置(クライアント座標)
  // スクロールやズームではポインタが動かないまま図だけが動くため、再判定に使う
  let lastPointer: { clientX: number; clientY: number } | null = null;

  /**
   * いま基準にしている線を、どの向きでなぞっているかを求める
   *
   * 覚えている向きの部分が範囲内にある間は、その向きのままとする。
   * 角の近くでは曲がった先の部分の方が近くなるが、そこで向きを変えると、
   * 角を通り過ぎて真っ直ぐ進む別の線が「交差する線」になってしまい、拾えなくなる。
   * 覚えている向きの部分が範囲から外れて初めて、曲がった先の向きへ切り替える。
   *
   * @returns 水平なら true、垂直なら false。基準の線が範囲内に無ければ null
   */
  const tracedDirection = (nearest: NearestByWire, tolerance: number): boolean | null => {
    const points = primaryWire ? nearest.get(primaryWire.wireId) : undefined;
    if (!points) { return null; }

    const inReach = (point: NearestPoint | null): boolean => point !== null && point.distance <= tolerance;
    if (inReach(pointOf(points, primaryWire!.horizontal))) { return primaryWire!.horizontal; }
    if (inReach(pointOf(points, !primaryWire!.horizontal))) { return !primaryWire!.horizontal; }
    return null;
  };

  /**
   * 基準の線が範囲から外れたとき、一緒に強調していた線が範囲内にあれば、基準をその線へ引き継ぐ
   *
   * 同じ直線に重なる線は、並びが先の線を基準にしている。重なりが角で別れるとき、
   * 基準が真っ直ぐ進む方の線だと、曲がる線を追うポインタは、角から許容距離だけ進んだところで
   * 基準の線の範囲から外れる。そこで「なぞっていない」扱いに戻ると最寄りの線を選び直すので、
   * 横切る線の弧のそばでは弧へ強調が移り、今度はその線を保ってしまう。
   * ポインタが1ピクセルずつ動く間は、範囲から外れた最初の位置で曲がる線の方が弧より近く、
   * そちらが選ばれる。数ピクセル飛ぶと、最初の位置が弧の頂点やその脇になる。
   *
   * 一緒に強調していた線は、ポインタから見れば同じ1本なので、なぞり続けているものとして扱う。
   * どの線が基準だったかで結果が変わらないようにするための処理で、基準の線が範囲内にある間は
   * 何もしない(範囲内でも近い方へ基準を移すと、分岐点を真っ直ぐ通り抜ける線が途切れる)。
   */
  const handOverPrimaryWire = (nearest: NearestByWire, tolerance: number): void => {
    if (!primaryWire || tracedDirection(nearest, tolerance) !== null) { return; }

    // 型は注釈ではなく as で与えている。注釈にすると、下の forEach の中での代入をコンパイラが追えず、
    // forEach の後では「null のまま」と見なされて、follower の中身を読む行がエラーになる
    let follower = null as NearestPoint | null;
    hoveredWireIds.forEach((wireId) => {
      const points = nearest.get(wireId)!;
      const point = nearerOf(pointOf(points, primaryWire!.horizontal), pointOf(points, !primaryWire!.horizontal));
      if (point !== null && point.distance <= tolerance
        && (follower === null || point.distance < follower.distance)) {
        follower = point;
      }
    });
    // 向きは、新しく線を選んだときと同じく、最も近い部分のものにする。
    // 覚えていた向きのままにすると、引き継いだ線が同じ向きの部分をもう1つ持つとき
    // (短い垂直線の両端から水平線が出ている形)、そちらをなぞっていることになってしまう
    if (follower !== null) {
      primaryWire = { wireId: follower.wireId, horizontal: follower.horizontal };
    }
  };

  /**
   * 強調の基準にする線を選ぶ
   *
   * 基本は最も近い線を選ぶ。ただし線をなぞっている間は、他の線については
   * なぞっている向きと同じ向きの部分だけを候補にする。
   * 交差する向きの部分を外すことで、横切る線へ強調が移ってちらつくのを防ぐ。
   * 平行な線は交互に現れないため、近い方へすぐ切り替える。
   *
   * 距離は描かれている部分まで測る。弧の下の直線を使うのは、なぞっている線だけ。
   *
   * なぞっている間、別の直線に載っている線は、直線部分だけで比べる。弧へは移らない。
   * 弧は跨ぐ相手のすぐ脇を通るので、線の上をなぞっていても弧の方が近くなる場所がある。
   * 同じ直線に重なる線が角で別れる場所がそれで、基準が真っ直ぐ進む方の線に残っていると、
   * 曲がる線を追っているつもりのポインタから見て、基準の線より横切る線の弧の方が近くなる。
   * 弧へ移ると、今度は規則どおりその線を保つので、弧を抜けるまで元の線へ戻れない。
   * 弧を持つ線へ移りたいときは、その線の直線部分へ寄せればよい。
   * 同じ直線に重なっている線(一緒に強調する線)は、これまでどおり弧でも比べる。
   *
   * 基準の線の角を曲がったあと(曲がった先の部分の方が近いとき)も、元の向きを
   * しばらく覚えている。同じ直線を真っ直ぐ進む線へ譲るためである。
   * その間、別の直線に載っている線は、曲がった先を横切る線かもしれない。
   * 縮小表示では許容距離が広く、直線部分でも横切る線へ強調が移るので、
   * 曲がった先の部分にポインタが乗っている間は、別の直線に載っている線を候補にしない。
   * 乗っていないときに直線部分を候補に残すのは、角の手前から隣の平行な線へ
   * 移った場合に、その線を選べるようにするため。
   *
   * この線引きは、縮小表示で「なぞっている線を保つ」と「指している線を選ぶ」が
   * ぶつかるときの優先順位として決めたものである。片方だけを見て変えると、もう片方が崩れる。
   * 変える前に docs/records.md の「縮小表示での優先順位と、指摘を受けたときの扱い」を読むこと。
   *
   * @param traced - なぞっている向き(tracedDirection の戻り値)
   * @param onLine - 線の上に乗っているとみなす距離(SVG座標)
   * @returns 基準にする線の最近点。範囲内に線が無ければ null
   */
  const pickPrimaryWire = (
    nearest: NearestByWire,
    tolerance: number,
    traced: boolean | null,
    onLine: number
  ): NearestPoint | null => {
    // 基準の線の最近点と、曲がる前の部分が載っている直線
    let own: NearestPoint | null = null;
    let tracedLine: number | null = null;
    if (traced !== null) {
      const points = nearest.get(primaryWire!.wireId)!;
      own = nearerOf(pointOf(points, traced), pointOf(points, !traced));
      tracedLine = pointOf(points, traced)!.line;
    }
    // 基準の線の最近点が、曲がった先の部分にあるか。さらに、その部分に乗っているか
    const turned = own !== null && own.horizontal !== traced;
    const onTurnedPart = turned && own!.distance <= onLine;

    // 同じ距離のときの優先順(小さいほど優先)
    //   0: 基準の線の、なぞっている向きの部分。基準を変えない。
    //      弧の下の直線もここに含める。橋の下をなぞっていると、隣の線の弧の頂点と
    //      同じ距離になる点がある。そこで譲ると、弧の下の直線は基準の線でしか
    //      使えないため、橋を抜けるまで元の線へ戻れなくなる
    //   1: 他の線
    //   2: 基準の線の、曲がった先の部分。真っ直ぐ進む線があればそちらへ譲る
    const rankOf = (candidate: NearestPoint): number => {
      if (traced === null || candidate.wireId !== primaryWire!.wireId) { return 1; }
      return candidate.horizontal === traced ? 0 : 2;
    };

    let best: NearestPoint | null = null;
    nearest.forEach((points, wireId) => {
      let candidate: NearestPoint | null;
      if (traced === null) {
        candidate = nearerOf(drawnPointOf(points, true), drawnPointOf(points, false));
      } else if (wireId === primaryWire!.wireId) {
        candidate = own;
      } else {
        candidate = drawnPointOf(points, traced);
        // 別の直線に載っている線は、直線部分だけで比べる(弧へは移らない)
        if (candidate !== null && candidate.line !== tracedLine) {
          candidate = onTurnedPart ? null : straightPointOf(points, traced);
        }
      }
      if (candidate === null || candidate.distance > tolerance) { return; }

      if (best === null
        || candidate.distance < best.distance
        || (candidate.distance === best.distance && rankOf(candidate) < rankOf(best))) {
        best = candidate;
      }
    });
    return best;
  };

  /** ホバーで強調する線を入れ替える */
  const setHoveredWires = (wireIds: string[]): void => {
    hoveredWireIds = wireIds;
    marker.mark(wireIds);
  };

  const clearWireHover = (): void => {
    primaryWire = null;
    setHoveredWires([]);
  };

  /** 直近のポインタ位置に基づいて、強調する接続線を更新する */
  const updateWireHover = (): void => {
    if (!chartSvg || wirePieces.length === 0) { return; }
    if (!lastPointer) {
      clearWireHover();
      return;
    }

    // クライアント座標をSVG座標へ変換する
    // 拡大縮小は #svgContainer の transform: scale() で行うため、SVG要素の表示矩形は
    // 倍率を掛けた後の位置になる。左上からの距離を倍率で割れば元の座標へ戻る。
    // スクロール量は表示矩形の位置に織り込まれている
    const scale = getScale();
    const rect = chartSvg.getBoundingClientRect();
    const x = (lastPointer.clientX - rect.left) / scale;
    const y = (lastPointer.clientY - rect.top) / scale;

    // 許容距離は画面ピクセルを基準にし、SVG座標へ換算する
    const tolerance = Math.max(wireHoverTolerancePx / scale, wireHoverMinTolerance);

    const nearest = nearestPointsByWire(wirePieces, x, y);
    handOverPrimaryWire(nearest, tolerance);
    const traced = tracedDirection(nearest, tolerance);
    const primary = pickPrimaryWire(nearest, tolerance, traced, wireHoverOnLinePx / scale);
    if (!primary) {
      clearWireHover();
      return;
    }

    // 同じ線をなぞり続けている間は向きを保つ。別の線へ移ったときは、拾った部分の向きにする
    const keepsWire = traced !== null && primary.wireId === primaryWire!.wireId;
    primaryWire = { wireId: primary.wireId, horizontal: keepsWire ? traced : primary.horizontal };

    // 基準の線と同じ位置に重ねて描かれている線は見分けられないため、まとめて強調する。
    // 比べるのは、なぞっている向きの部分同士の最近点。重なっている線は弧も共有するので、
    // 弧の下の直線も含めて比べる(含めないと、弧の下を通る間だけ相手が外れる)。
    //
    // 「重なっている線は弧も共有する」はレンダラの描画結果に頼った前提である。
    // 線は1つのデータ行にしか繋がらないので、自分の垂直線を同じ直線上の線に跨がれる
    // ことがなく、重なる区間では跨ぐ垂直線が一致する(render_main のテストで確かめている)。
    // 弧の形が違う線同士が同じ直線に重なるようになったら、ここは描かれた形同士で比べること
    const anchor = pointOf(nearest.get(primaryWire.wireId)!, primaryWire.horizontal)!;
    const wireIds: string[] = [];
    nearest.forEach((points, wireId) => {
      const point = pointOf(points, primaryWire!.horizontal);
      const overlapped = point !== null
        && Math.abs(point.px - anchor.px) < 0.01
        && Math.abs(point.py - anchor.py) < 0.01;
      if (overlapped) {
        wireIds.push(wireId);
      }
    });
    setHoveredWires(wireIds);
  };

  /**
   * ポインタがその位置にあるものとして、ホバーで強調している線の番号を返す
   *
   * 位置が直近のポインタ位置と同じなら、判定し直さない。クリックの前には同じ位置の mousemove が
   * 届いているので、ふつうは判定の結果を読むだけになり、クリックがホバーの判定を増やすことはない。
   * 判定し直すのは、ポインタの位置がまだ届いていないとき(再描画の直後に、マウスを動かさずに
   * クリックしたときなど)で、そのときは mousemove が届いたのと同じ扱いにする。
   */
  const wiresAt = (clientX: number, clientY: number): string[] => {
    if (!lastPointer || lastPointer.clientX !== clientX || lastPointer.clientY !== clientY) {
      lastPointer = { clientX, clientY };
      updateWireHover();
    }
    return [...hoveredWireIds];
  };

  if (chartSvg && wirePieces.length > 0) {
    svgPane.addEventListener('mousemove', (event) => {
      lastPointer = { clientX: event.clientX, clientY: event.clientY };
      updateWireHover();
    });
    svgPane.addEventListener('mouseleave', () => {
      lastPointer = null;
      updateWireHover();
    });
    svgPane.addEventListener('scroll', updateWireHover);
    // 表領域は既定でウィンドウの高さに対する割合で決まるため、
    // ウィンドウの大きさを変えると、その下にあるチャートの位置がずれる
    window.addEventListener('resize', updateWireHover);
  }

  return { update: updateWireHover, wiresAt };
}
