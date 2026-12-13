/** 射线进入局部包围盒的参数，供道具和原生墙共用。 */
export function rayBoxEntry(localOrigin, localDirection, lower, upper) {
  let near = 0, far = Infinity;
  for (let axis = 0; axis < 3; axis++) {
    const velocity = localDirection[axis], position = localOrigin[axis];
    if (Math.abs(velocity) < 1e-9) {
      if (position < lower[axis] || position > upper[axis]) return Infinity;
      continue;
    }
    let a = (lower[axis] - position) / velocity;
    let b = (upper[axis] - position) / velocity;
    if (a > b) [a, b] = [b, a];
    near = Math.max(near, a);
    far = Math.min(far, b);
    if (near > far) return Infinity;
  }
  return near;
}

/** 将原生模型命中点换算到与地形、包围盒相同的射线参数。 */
export function modelRayDistance({o,d}, hit) {
  return ((hit.x-o[0])*d[0] + (hit.y-o[1])*d[1] + (hit.z-o[2])*d[2]) /
    (d[0]**2 + d[1]**2 + d[2]**2);
}

/** 用实际交点比较距离，不沿用编辑工具点选时额外提前的 0.2 格。 */
function barrierEntry(renderer, {o,d}, box, door) {
  const { ax, az, ux, uz, len, y1 } = box;
  const local = (x,y,z) => [x*ux+z*uz, y, z*ux-x*uz];
  const top = y1 - Math.max(0, y1-(renderer._cut?.y ?? y1))*(renderer._cutBox?.(box) ?? 0);
  const half = door ? .3 : .22;
  return rayBoxEntry(local(o[0]-ax,o[1],o[2]-az),local(...d),
    [0,door ? box.y0 ?? 0 : -1,-half],[len,door ? top : top+.05,half]);
}

/** 墙按 Rutz 选中的 ID 求交。摆放时跳过门徽和打开的门洞，单独比较关闭门的距离。 */
export function propRayLimit(renderer, ray, front, checkDoors = false) {
  const {o,d} = ray;
  const terrain = renderer._pickCell?.(o, d, d.map(v => 1/v));
  let limit = terrain?.t ?? Infinity;
  if (front?.type === "wall") {
    const wall = renderer._wallBoxes?.find(b => b.id === front.id);
    if (wall) limit = Math.min(limit,barrierEntry(renderer,ray,wall,false));
  }
  if (checkDoors) {
    for (const door of renderer._doorBoxes ?? []) {
      if (!door.open) limit = Math.min(limit,barrierEntry(renderer,ray,door,true));
    }
  }
  return limit;
}
