import { WebviewDefine } from './webview_define';
import { createWireMarker } from './wire_marker';

const wirePinnedClass = WebviewDefine.WIRE_PINNED_CLASS;
const wirePinReleaseDelayMs = WebviewDefine.WIRE_PIN_RELEASE_DELAY_MS;
const wirePinDragDistancePx = WebviewDefine.WIRE_PIN_DRAG_DISTANCE_PX;

/** ボタンを押してから離すまでの動き */
interface Press {
  /** 押した位置(クライアント座標) */
  clientX: number;
  clientY: number;

  /** 押している間に、押した位置から、ドラッグとみなす距離を超えて離れたことがあるか */
  dragged: boolean;
}

/** 2つの一覧が、同じ線の組か */
const sameWires = (wireIds: string[], otherIds: string[]): boolean =>
  wireIds.length === otherIds.length && wireIds.every((wireId) => otherIds.includes(wireId));

/**
 * クリックした接続線の強調を固定できるようにする
 *
 * 動きは次のとおり。経緯と理由は docs/records.md の
 * 「2026-12-16 接続線の強調は、クリックで固定できるようにする」にある。
 * - 線をクリックすると、その線の強調を、ポインタが離れても続ける。
 *   「その線」は、クリックした時点でホバーが強調している線(重なっている線はまとめて)
 * - 別の線をクリックすると、固定をその線へ移す。線以外の場所をクリックすると、固定をやめる
 * - 固定中の線をもう一度クリックしても、固定のままにする
 * - ダブルクリック(ズームのリセット)では、固定を変えない
 * - ドラッグ(文字の範囲選択など)の終わりは、クリックとして扱わない
 *
 * 固定の状態は、この中だけで持つ。プレビューが描き直されてHTMLが差し替わると、状態ごと消える。
 * 線の番号は描画のたびに振り直されるので、描き直した後へ持ち越さない。
 *
 * ホバーの判定には影響させない。ホバーの結果を wiresAt で読むだけで、ホバーの状態には書き込まない。
 * クラスもホバーとは別のものを付ける。
 *
 * @param svgPane - チャートをスクロールさせる領域(#svgPane)。クリックはここで受ける
 * @param wireGroups - 線の番号 → その線に属するグループ要素の配列(collectWirePieces の戻り値)
 * @param wiresAt - ポインタがその位置にあるものとして、ホバーで強調している線の番号を返す関数
 */
export function createWirePin(
  svgPane: HTMLElement,
  wireGroups: Map<string, Element[]>,
  wiresAt: (clientX: number, clientY: number) => string[]
): void {
  // 接続線が無いチャートでは、何も登録しない
  if (wireGroups.size === 0) { return; }

  const marker = createWireMarker(wireGroups, wirePinnedClass);

  // 固定している線の番号
  let pinnedWireIds: string[] = [];
  // 前に固定していた線のうち、外すのを待っている線の番号
  let releasingWireIds: string[] = [];
  // 外すのを待っているタイマー
  let releaseTimer = 0;
  // 続けて押したクリックの1回目で固定を変える前に、固定していた線の番号。2回目以降のクリックで、ここへ戻す。
  // 1回目が固定の操作にならなかったとき(チャートの領域に届かなかった、ドラッグの終わりだった)は null で、
  // 戻すものが無いことを表す
  let pinnedBeforeClicks: string[] | null = null;
  // 主ボタンをチャートの領域で押してから離すまでの動き。ドラッグの終わりを見分けるために覚えておく
  let press: Press | null = null;

  /** 固定している線と、外すのを待っている線に、クラスを付ける */
  const showPinnedWires = (): void => {
    marker.mark([...new Set([...pinnedWireIds, ...releasingWireIds])]);
  };

  /**
   * 固定を別の線へ移す(空の一覧なら、固定をやめる)
   *
   * 新しい線はすぐ固定し、前の線は待ち時間(WIRE_PIN_RELEASE_DELAY_MS)の後に外す。
   * 今の待ち時間は 0 で、前の線もすぐ外れる。待ち時間を延ばしたときに待つのは、前の線を外す方だけである。
   * 新しい線の方は待たなくてよい。クリックした時点でホバーが強調しているので、固定しても見た目が変わらない。
   */
  const movePinTo = (wireIds: string[]): void => {
    releasingWireIds = [...releasingWireIds, ...pinnedWireIds];
    pinnedWireIds = wireIds;
    showPinnedWires();

    window.clearTimeout(releaseTimer);
    releaseTimer = window.setTimeout(() => {
      releasingWireIds = [];
      showPinnedWires();
    }, wirePinReleaseDelayMs);
  };

  /** 待っている分を捨てて、固定を指定の線に戻す */
  const restorePin = (wireIds: string[]): void => {
    window.clearTimeout(releaseTimer);
    releasingWireIds = [];
    pinnedWireIds = wireIds;
    showPinnedWires();
  };

  /**
   * 押している間にポインタが来た位置を受け取り、押した位置から離れていたら、ドラッグとして覚える
   *
   * 押した位置と離した位置だけを比べると、往復するドラッグを見逃す。文字を範囲選択してから、
   * 押した位置の近くまで戻して離した場合がそれで、離した位置は近いのに、文字は選択されている。
   * 押している間に一度でも離れたら、ドラッグとして扱う。
   */
  const followPress = (clientX: number, clientY: number): void => {
    if (press !== null && Math.hypot(clientX - press.clientX, clientY - press.clientY) > wirePinDragDistancePx) {
      press.dragged = true;
    }
  };

  // ボタンを押したことは、文書全体で受ける。続けて押す並びは、チャートの領域の外から始まることがある
  document.addEventListener('mousedown', (event) => {
    // click を起こすのは主ボタンだけなので、ほかのボタンは見ない
    if (event.button !== 0) { return; }

    // 続けて押す並びの1回目(event.detail は、ブラウザが数えた、続けて押した回数)。
    // 前の並びで覚えた固定は、ここで捨てる。回数は位置と時間で数えられ、どの要素を押したかは関係しないはずなので
    // (実機では確かめていない)、1回目の click がチャートの領域に届かないまま(領域の外をクリックした、
    // 領域の中で押して外で離した)、2回目だけが領域に届くことがある。
    // 捨てずにおくと、そのときに、関係の無い昔の固定へ戻してしまう
    if (event.detail <= 1) {
      pinnedBeforeClicks = null;
    }

    // チャートの領域で押したときだけ、押した位置を覚える
    press = svgPane.contains(event.target as Node | null)
      ? { clientX: event.clientX, clientY: event.clientY, dragged: false }
      : null;
  });

  // 押している間の動きは、文書全体で受ける。ドラッグは、チャートの領域の外へ出てから戻ってくることがある
  document.addEventListener('mousemove', (event) => followPress(event.clientX, event.clientY));

  svgPane.addEventListener('click', (event) => {
    // 離した位置も、押している間に来た位置に含める
    followPress(event.clientX, event.clientY);
    // 押した位置が分からないクリック(mousedown を伴わないもの)は、ドラッグではないものとして扱う
    const dragged = press !== null && press.dragged;
    press = null;

    // 続けて押した2回目以降のクリック。ダブルクリックでは固定を変えないので、固定の操作としては扱わない。
    // 1回目のクリックで固定を変えていたら、その前の状態へ戻す。
    // 前の線が外れた後に届いた2回目でも戻す。そのときは、いったん細くなった線が太く戻る
    if (event.detail >= 2) {
      if (pinnedBeforeClicks !== null) {
        restorePin(pinnedBeforeClicks);
      }
      return;
    }

    // ドラッグの終わりは、クリックとして扱わない
    if (dragged) { return; }

    // ここからが固定の操作。2回目のクリックが続いたときに戻せるよう、変える前の固定を覚える
    pinnedBeforeClicks = pinnedWireIds;

    // 固定中の線をもう一度クリックしたときと、何も固定していないときに線以外の場所をクリックしたときは、
    // 同じ組になるので何もしない
    const wireIds = wiresAt(event.clientX, event.clientY);
    if (!sameWires(wireIds, pinnedWireIds)) {
      movePinTo(wireIds);
    }
  });
}
