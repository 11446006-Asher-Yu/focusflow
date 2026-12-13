// 搖桿範圍內只點一下：交給底下的按鈕／連結，否則對底下的元素送出一次點擊（地圖會當成點地面）
export function tapThrough(x, y) {
  const under = document.elementsFromPoint(x, y).find((node) => !node.closest('.world-joystick-zone'))
  if (!under) return
  const control = under.closest('a, button')
  if (control) { control.click(); return }
  under.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: x, clientY: y }))
}
