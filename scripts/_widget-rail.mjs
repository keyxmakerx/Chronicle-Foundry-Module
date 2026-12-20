/**
 * Chronicle Sync - where a widget's controls fan out
 *
 * Every widget on the table (calendar strip, Sky Clock, tracker ribbon, jot
 * tab) carries its lock, shrink and × as round buttons that fan out on a
 * short arc when the widget is pointed at, tabbed to or tapped (signed on
 * Sign-offs, card foundry-widget-controls, option C). The arc points into the
 * open table so no button runs off screen: off the end of a long widget, round
 * the side of a round one.
 */

/** A widget this many times wider than tall is "long": its fan comes off one end. */
export const LONG_RATIO = 1.6;
/** How far past the widget's edge the buttons' centres sit, in pixels. */
export const FAN_REACH = 22;
/** Degrees the arc covers. */
export const FAN_SWEEP = 90;
/** Least distance between neighbouring buttons' centres, in pixels: the 26px buttons never overlap. */
export const FAN_GAP = 27;
/** Room past a long widget's right end that its fan needs; with less, it fans off the left end. */
export const FAN_ROOM = 60;

/**
 * @param {{left:number, top:number, right:number, bottom:number, width:number, height:number}} box the widget
 * @param {{width:number, height:number}} view the viewport
 * @param {number} count buttons on the fan
 * @returns {{x:number, y:number, points: {dx:number, dy:number}[]}} the anchor, from the widget's
 *   top-left corner, and each button's centre from the anchor, first button first
 */
export function fanSpot(box, view, count) {
  const room = { left: box.left, right: view.width - box.right, top: box.top, bottom: view.height - box.bottom };
  const long = box.width >= box.height * LONG_RATIO;
  // A long widget prefers its right end: the strip grows rightward on hover, and
  // a fan that switched ends mid-hover would jump out from under the pointer.
  const across = long
    ? (room.right >= FAN_ROOM ? 'right' : 'left')
    : (room.right >= room.left ? 'right' : 'left');
  const down = room.bottom >= room.top;
  let x; let y; let rx; let ry;
  if (long) {
    // The end cap's centre on the side with more room.
    x = across === 'right' ? box.width - box.height / 2 : box.height / 2;
    y = box.height / 2;
    rx = ry = box.height / 2 + FAN_REACH;
  } else {
    // Round the widget's own shape: a circle for a round one, an oval hugging a tall one.
    x = box.width / 2;
    y = box.height / 2;
    rx = box.width / 2 + FAN_REACH;
    ry = box.height / 2 + FAN_REACH;
  }
  // Never so tight that neighbouring buttons touch: their centres stay FAN_GAP apart.
  if (count > 1) {
    const least = FAN_GAP / 2 / Math.sin((FAN_SWEEP / (count - 1)) * Math.PI / 360);
    rx = Math.max(rx, least); ry = Math.max(ry, least);
  }
  // Start pointing across, sweep toward the open vertical side.
  const start = across === 'right' ? 0 : 180;
  const turn = (across === 'right') === down ? FAN_SWEEP : -FAN_SWEEP;
  const points = [];
  for (let n = 0; n < count; n++) {
    const a = ((start + (count > 1 ? (turn * n) / (count - 1) : turn / 2)) * Math.PI) / 180;
    points.push({ dx: Math.round(Math.cos(a) * rx), dy: Math.round(Math.sin(a) * ry) });
  }
  return { x: Math.round(x), y: Math.round(y), points };
}
