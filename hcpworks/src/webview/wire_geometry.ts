import { DiagramDefine } from '../render/render_define';

/** 接続線を形作る線分(SVG座標) */
export interface WirePiece {
  /** この線分が属する線の番号 */
  wireId: string;

  /** 水平な部分か。弧を折れ線にしたものは、それが属する水平線と同じ「水平」として扱う */
  horizontal: boolean;

  /** 描かれているか。false は、弧の下を通る直線(そこには描かれていない) */
  drawn: boolean;

  /** 弧を折れ線にしたものか */
  arc: boolean;

  /** この線分が載っている直線の位置(水平ならY、垂直ならX)。弧も元の直線の値を持つ */
  line: number;

  ax: number;
  ay: number;
  bx: number;
  by: number;
}

/** 線の上で、ポインタに最も近い点 */
export interface NearestPoint {
  wireId: string;

  /** 最近点が載っている部分の向き */
  horizontal: boolean;

  /** ポインタからの距離(SVG座標) */
  distance: number;

  px: number;
  py: number;

  /** 最近点が載っている直線の位置(WirePiece の line) */
  line: number;
}

/** 1本の線について、向き別に求めた最近点。該当する部分を持たなければ null */
export interface NearestPoints {
  /** 水平な部分(弧の下の直線を含む) */
  horizontal: NearestPoint | null;

  /** 水平な部分のうち、描かれているもの(弧を含む) */
  drawnHorizontal: NearestPoint | null;

  /** 水平な部分のうち、直線として描かれているもの(弧を除く) */
  straightHorizontal: NearestPoint | null;

  /** 垂直な部分 */
  vertical: NearestPoint | null;
}

/** チャートから集めた接続線(collectWirePieces の戻り値) */
export interface CollectedWires {
  /** 線分の一覧 */
  wirePieces: WirePiece[];

  /** 線の番号 → その線に属するグループ要素の配列 */
  wireGroups: Map<string, Element[]>;
}

const wireClass = DiagramDefine.WIRE_CLASS;

// 交差部を跨ぐ弧を折れ線にするときの分割数
// 弧と折れ線のずれは、許容距離の下限に対して十分小さい(半径4の弧で0.04未満)
const wireJumpArcDivisions = 12;

/**
 * 接続線を形作る線分の一覧を、レンダラがSVGの属性へ書き出した座標から作る
 *
 * @param container - チャートのSVGを含む要素
 * @returns wirePieces: 線分の一覧 / wireGroups: 線の番号 → その線に属するグループ要素の配列
 */
export function collectWirePieces(container: HTMLElement): CollectedWires {
  // 接続線を形作る線分の一覧(SVG座標)。座標はレンダラが属性へ書き出している。
  // 水平線・垂直線のほか、交差部を跨ぐ弧を折れ線にしたものを含む。
  // 弧の折れ線は、それが属する水平線と同じ「水平」の向きとして扱う。
  //
  // drawn が false のものは、弧の下を通る直線である。水平線は弧で上を通るため
  // そこには描かれておらず、見えているのは跨がれる側の垂直線だけになる。
  // この直線は、その線をすでになぞっている間だけ使う(弧に沿わず真っ直ぐ通り抜けるため)。
  // 新しく線を選ぶときにも使うと、垂直線へ置いたポインタが水平線を選んでしまう。
  //
  // line は、その線分が載っている直線の位置(水平ならY、垂直ならX)。弧も元の直線の値を持つ。
  // arc は、弧を折れ線にしたものかどうか
  const wirePieces: WirePiece[] = [];
  // 線の番号 → その線に属するグループ要素の配列
  const wireGroups = new Map<string, Element[]>();
  const parseNumbers = (text: string): number[] => text.split(',').map(Number);

  container.querySelectorAll('.' + wireClass).forEach((group) => {
    const wireId = group.getAttribute('data-wire');
    const numbers = parseNumbers(group.getAttribute('data-seg') || '');
    if (wireId === null || numbers.length !== 4 || !numbers.every(Number.isFinite)) {
      return;
    }

    const [startX, startY, endX, endY] = numbers;
    const horizontal = startY === endY;
    const line = horizontal ? startY : startX;
    const addPiece = (ax: number, ay: number, bx: number, by: number, drawn: boolean, arc = false): void => {
      wirePieces.push({ wireId, horizontal, drawn, arc, line, ax, ay, bx, by });
    };

    const jumps = (group.getAttribute('data-jumps') || '').split(';')
      .map(parseNumbers)
      .filter((jump) => jump.length === 3 && jump.every(Number.isFinite))
      .sort((a, b) => a[0] - b[0]);
    if (jumps.length === 0) {
      addPiece(startX, startY, endX, endY, true);
    }

    // 弧を持つ水平線は、描かれている平らな区間・弧・弧の下の直線に分ける。
    // 弧は直線から離れて描かれるため、直線までの距離だけでは弧の上に居ても拾えない
    let flatStartX = Math.min(startX, endX);
    jumps.forEach(([jumpStartX, jumpEndX, height]) => {
      if (flatStartX < jumpStartX) {
        addPiece(flatStartX, startY, jumpStartX, startY, true);
      }
      addPiece(jumpStartX, startY, jumpEndX, startY, false);

      const centerX = (jumpStartX + jumpEndX) / 2;
      const radiusX = (jumpEndX - jumpStartX) / 2;
      let fromX = jumpStartX;
      let fromY = startY;
      for (let step = 1; step <= wireJumpArcDivisions; step++) {
        const angle = Math.PI * (1 - step / wireJumpArcDivisions);
        const toX = centerX + radiusX * Math.cos(angle);
        const toY = startY - height * Math.sin(angle);
        addPiece(fromX, fromY, toX, toY, true, true);
        fromX = toX;
        fromY = toY;
      }
      flatStartX = jumpEndX;
    });
    if (jumps.length > 0 && flatStartX < Math.max(startX, endX)) {
      addPiece(flatStartX, startY, Math.max(startX, endX), startY, true);
    }

    if (!wireGroups.has(wireId)) {
      wireGroups.set(wireId, []);
    }
    // すぐ上で、無ければ入れている
    wireGroups.get(wireId)!.push(group);
  });

  return { wirePieces, wireGroups };
}

/** 線分の上で、指定位置に最も近い点を求める */
const closestPointOn = (piece: WirePiece, x: number, y: number): { px: number; py: number } => {
  // 水平線と垂直線は、座標を線分の範囲へ収めるだけで求まる。
  // 計算誤差が入らないので、同じ直線上に重なる線同士で距離が厳密に一致する
  if (piece.ax === piece.bx || piece.ay === piece.by) {
    return {
      px: Math.min(Math.max(piece.ax, piece.bx), Math.max(Math.min(piece.ax, piece.bx), x)),
      py: Math.min(Math.max(piece.ay, piece.by), Math.max(Math.min(piece.ay, piece.by), y)),
    };
  }

  const dx = piece.bx - piece.ax;
  const dy = piece.by - piece.ay;
  const ratio = ((x - piece.ax) * dx + (y - piece.ay) * dy) / (dx * dx + dy * dy);
  const clamped = Math.min(1, Math.max(0, ratio));
  return { px: piece.ax + clamped * dx, py: piece.ay + clamped * dy };
};

/**
 * 線ごとに、ポインタから最も近い点を向き別に求める
 *
 * @returns 線の番号 → 次の最近点の組。該当する部分を持たない線では null
 *   - horizontal: 水平な部分(弧の下の直線を含む)
 *   - drawnHorizontal: 水平な部分のうち、描かれているもの(弧を含む)
 *   - straightHorizontal: 水平な部分のうち、直線として描かれているもの(弧を除く)
 *   - vertical: 垂直な部分
 */
export const nearestPointsByWire = (wirePieces: WirePiece[], x: number, y: number): Map<string, NearestPoints> => {
  const nearest = new Map<string, NearestPoints>();
  for (const piece of wirePieces) {
    const { px, py } = closestPointOn(piece, x, y);
    const distance = Math.hypot(x - px, y - py);

    let points = nearest.get(piece.wireId);
    if (!points) {
      points = { horizontal: null, drawnHorizontal: null, straightHorizontal: null, vertical: null };
      nearest.set(piece.wireId, points);
    }
    let keys: (keyof NearestPoints)[] = ['vertical'];
    if (piece.horizontal) {
      keys = ['horizontal'];
      if (piece.drawn) { keys.push('drawnHorizontal'); }
      if (piece.drawn && !piece.arc) { keys.push('straightHorizontal'); }
    }
    for (const key of keys) {
      if (points[key] === null || distance < points[key].distance) {
        points[key] = {
          wireId: piece.wireId, horizontal: piece.horizontal, distance, px, py, line: piece.line,
        };
      }
    }
  }
  return nearest;
};

/** 指定の向きの最近点を取り出す。なぞっている線に対して使う(弧の下の直線を含む) */
export const pointOf = (points: NearestPoints, horizontal: boolean): NearestPoint | null => horizontal ? points.horizontal : points.vertical;

/** 指定の向きの最近点を、描かれている部分だけから取り出す */
export const drawnPointOf = (points: NearestPoints, horizontal: boolean): NearestPoint | null => horizontal ? points.drawnHorizontal : points.vertical;

/** 指定の向きの最近点を、直線として描かれている部分だけから取り出す(弧を除く) */
export const straightPointOf = (points: NearestPoints, horizontal: boolean): NearestPoint | null => horizontal ? points.straightHorizontal : points.vertical;

/** 2つの最近点のうち近い方を返す。同じ距離なら preferred を採る */
export const nearerOf = (preferred: NearestPoint | null, other: NearestPoint | null): NearestPoint | null => {
  if (preferred === null) { return other; }
  return other === null || preferred.distance <= other.distance ? preferred : other;
};
