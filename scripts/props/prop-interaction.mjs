import { nearestPropHit } from "./diorama-adapter.mjs";
import { propRayLimit } from "./prop-picking.mjs";
import { propActions, setPropState } from "./prop-motion.mjs";
import { MODULE_ID, RUTZ_MODULE_ID } from "./props-data.mjs";
import { isPlacingProp } from "./prop-browser.mjs";
import { placementMapIsReady, visionMode } from "../diorama/diorama-view-state.mjs";

/** 普通战术视图只读检测。让角色、原生门、编辑工具和拖动路点优先。 */
export function interactionAt(view, x, y) {
  const r = view?.renderer;
  if (!game.user?.isGM || !r?.pickModel || r.opts?.models === "off" || view.paused ||
      view.editing || view.stamping || view.wallMode || view.regionMode || view._tileOn ||
      view._tokDrag || view._drag || view._ruler || view._pickOn || view._lightOn || view._inkOn ||
      view._tplOn || ["measure","ruler"].includes(game.activeTool)) return null;
  if (isPlacingProp(view)) return null;
  if (canvas.scene?.id && !placementMapIsReady(view, canvas.scene.id, canvas.level?.id, canvas.scene)) return null;
  const vision = visionMode(r);
  if (vision.waitForSource) return null;
  const hit = r.pickModel(x, y);
  if (!hit || (vision.active && !(r.visAt?.(hit.x, hit.z) >= .35))) return null;
  const tile = canvas.scene?.tiles?.get(hit.id);
  if (!tile || tile.hidden || tile.alpha === 0) return null;
  const actions = propActions(tile);
  if (!actions.length) return null;
  const front = r.pick(x,y,{walls:true});
  if (front && front.type !== "cell" && front.type !== "wall") return null;
  const ray = r._ray?.(x,y);
  if (front?.type === "wall" && !ray) return null;
  if (ray && nearestPropHit(view,ray,hit,vision,propRayLimit(r,ray,front))?.id !== hit.id) return null;
  return { tile, action: actions[0].current ? actions[1] : actions[0] };
}

/** 在鼠标停留后才求交，按键时复查，避免镜头移走或场景切换后操作上一个物件。 */
export function installPropInteraction(view) {
  const element = view.canvas;
  if (!game.user?.isGM || !element?.addEventListener || !view.root?.append || !view.renderer.pickModel) return;
  const controller = new AbortController();
  const options = { signal:controller.signal, capture:true };
  const hint = document.createElement("span");
  hint.className = "xjzl-prop-interact";
  hint.hidden = true;
  view.root.append(hint);
  let point, timer, pending = false;
  function clear() {
    clearTimeout(timer);
    hint.hidden = true;
    point = null;
  }
  function refresh() {
    clearTimeout(timer);
    hint.hidden = true;
    if (!point || !view.root.isConnected || document.elementFromPoint(point.x,point.y) !== element) return;
    const rect = element.getBoundingClientRect();
    const x = point.x-rect.left, y = point.y-rect.top;
    let hit;
    try { hit = interactionAt(view,x,y); }
    catch (error) {
      clear();
      console.warn(MODULE_ID+" | 无法拾取交互道具。", error);
      return;
    }
    if (!hit) return;
    hint.textContent = "F  ·  " + hit.action.name + (hit.tile.name || "道具");
    hint.style.left = Math.max(72,Math.min(rect.width-72,x))+"px";
    hint.style.top = (y<48 ? y+48 : y-16)+"px";
    hint.hidden = false;
    timer = setTimeout(refresh,250);
    return hit;
  }
  element.addEventListener("pointermove",event=>{
    clear();
    if (event.buttons || event.pointerType === "touch" || view._tileOn) return;
    point = { x:event.clientX, y:event.clientY };
    timer = setTimeout(refresh,130);
  },options);
  for (const name of ["pointerleave","pointerdown","wheel"]) element.addEventListener(name,clear,options);
  let held = false;
  window.addEventListener("blur",()=>{ held = false; clear(); },options);
  async function activate(hit) {
    pending = true;
    try { await setPropState(hit.tile, hit.action.id); }
    catch (error) {
      console.warn(MODULE_ID+" | 切换道具状态失败。",error);
      ui.notifications.error("切换道具状态失败。");
    } finally {
      pending = false;
      refresh();
    }
  }

  // Rutz 的 F 默认翻转朝向。claimKeys 只接受同步 true，不能把异步写入的 Promise 交给它。
  function handleKey(event) {
    if (event.code !== "KeyF") return false;
    if (event.type === "keyup") {
      const handled = held;
      held = false;
      return handled;
    }
    if (event.type === "keydown" && event.repeat) return held;
    if (event.type !== "keydown" || !point || event.defaultPrevented || event.isComposing ||
        event.ctrlKey || event.altKey || event.shiftKey || event.metaKey ||
        document.activeElement?.isContentEditable || document.activeElement?.matches("input,textarea,select")) return false;
    const hit = refresh();
    if (!hit) return false;
    held = true;
    if (!pending) void activate(hit);
    return true;
  }
  const api = game.modules?.get?.(RUTZ_MODULE_ID)?.api;
  const release = api?.claimKeys?.(handleKey);
  if (typeof release !== "function") {
    for (const keyEvent of ["keydown","keyup"]) window.addEventListener(keyEvent,event=>{
      if (!handleKey(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },options);
  }
  return () => {
    if (typeof release === "function") release();
    controller.abort();
    clear();
    hint.remove();
  };
}

/** 标记是固定像素大小的编辑辅助层，不参与深度、阴影和场景保存。 */
export function syncEmitterMarkers(state, markers) {
  const { view, renderer } = state;
  const pool = state.emitterMarkers ??= [];
  let index = 0;
  for (const marker of markers) {
    const point = renderer.project([marker.x,marker.baseY+.025,marker.z]);
    if (!point || !Number.isFinite(point.x+point.y)) continue;
    let item = pool[index++];
    if (!item) {
      const node = document.createElement("span");
      node.className = "xjzl-emitter-pin";
      node.textContent = "✦";
      view.root.append(node);
      item = {node};
      pool.push(item);
    }
    Object.assign(item,point,{id:marker.id});
    item.node.style.transform = "translate("+Math.round(point.x)+"px,"+Math.round(point.y)+"px) translate(-50%,-50%)";
  }
  while (pool.length>index) pool.pop().node.remove();
}
