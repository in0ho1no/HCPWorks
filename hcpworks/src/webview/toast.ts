// @ts-nocheck

/**
 * 操作の結果を一定時間だけ表示する通知を用意する
 *
 * @param toast - 通知を表示する要素
 * @returns 通知を表示する関数
 */
export function createToast(toast) {
  let toastTimer = 0;
  const showToast = (text) => {
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 2500);
  };
  return showToast;
}
