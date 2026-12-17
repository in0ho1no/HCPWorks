/** 接続線にクラスを付け外しする部品 */
export interface WireMarker {
  /** クラスを付ける線を、渡した番号の線に入れ替える */
  mark(wireIds: string[]): void;
}

/**
 * 接続線にクラスを付け外しする部品を用意する
 *
 * 強調の見た目は、クラスを付けるだけで変える。太さなどは拡張機能側のCSSが与える。
 * 書き出しとコピーは表示中のSVGを文字列にして画像にするので、SVGの属性やインラインのスタイルを
 * 書き換えると、その見た目が画像に写る。
 *
 * どの線にクラスを付けているかは、この中だけで持つ。呼び出し側(ホバー・固定)は、
 * 自分の判定の結果を別に持ち、ここへは「この線に付ける」と伝えるだけにする。
 *
 * @param wireGroups - 線の番号 → その線に属するグループ要素の配列(collectWirePieces の戻り値)
 * @param className - 付け外しするクラス名
 */
export function createWireMarker(wireGroups: Map<string, Element[]>, className: string): WireMarker {
  // クラスを付けている線の番号
  let markedWireIds: string[] = [];

  const toggle = (wireIds: string[], marked: boolean): void => {
    wireIds.forEach((wireId) => {
      (wireGroups.get(wireId) || []).forEach((group) => {
        group.classList.toggle(className, marked);
      });
    });
  };

  return {
    mark: (wireIds) => {
      const unchanged = wireIds.length === markedWireIds.length
        && wireIds.every((wireId, index) => wireId === markedWireIds[index]);
      if (unchanged) { return; }

      toggle(markedWireIds, false);
      toggle(wireIds, true);
      // 渡された配列を呼び出し側が後で書き換えても影響を受けないよう、写しを持つ
      markedWireIds = [...wireIds];
    },
  };
}
