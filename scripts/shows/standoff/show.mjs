import { currentMap, visibleStandee } from "../participants.mjs";

export const STANDOFF_ID = "xjzl-standoff-show";
export const STANDOFF_ENTER_AT = 320;
export const STANDOFF_CUT_AT = 2230;
export const STANDOFF_COUNTER_AT = 3630;
export const STANDOFF_FINAL_AT = 4350;
export const STANDOFF_RETURN_AT = 5480;
const DEG_TO_RAD = Math.PI / 180;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

/** 计算正反打镜头，保留按画面宽度留出的横向空间。 */
function singleShot(renderer, subject, direction, side) {
  const [baseX, baseY, baseZ] = subject.base;
  const stretch = renderer.standeeStretch?.() || 1;
  const height = (subject.hDraw ?? subject.h) / stretch;
  const aspect = renderer.canvas.clientWidth / Math.max(renderer.canvas.clientHeight, 1) || 1;
  const zoom = Math.max(2, height * 0.73, subject.w / aspect);

  function camera(turn, factor, pitch, headPosition) {
    const yaw = direction - side * turn;
    const angle = yaw * DEG_TO_RAD;
    const halfHeight = Math.min(zoom * factor, Math.max(renderer.cols, renderer.rows) * 1.4 + 8);
    const offset = side * halfHeight * aspect * 0.28;
    const x = clamp(baseX + Math.cos(angle) * offset, 0, renderer.cols);
    const z = clamp(baseZ - Math.sin(angle) * offset, 0, renderer.rows);
    const depth = (baseX - x) * Math.sin(angle) + (baseZ - z) * Math.cos(angle);
    const y = baseY + (height - depth * Math.sin(pitch * DEG_TO_RAD) - halfHeight * headPosition) / Math.cos(pitch * DEG_TO_RAD);
    return { x, y, z, yaw, pitch, zoom: halfHeight };
  }

  return {
    start: camera(47, 1.25, 29, 0.43),
    end: camera(41, 1.09, 26, 0.52),
    close: camera(38, 1, 23, 0.58)
  };
}

/** 生成单人正反打时间轴，镜头切换与本地立牌显隐在同一帧。 */
export function buildStandoffCue(map, renderer, lead, rival) {
  const dx = rival.base[0] - lead.base[0];
  const dz = rival.base[2] - lead.base[2];
  const direction = dx || dz ? Math.atan2(dx, dz) / DEG_TO_RAD : renderer.cam.yaw + 46;
  const first = singleShot(renderer, lead, direction, 1);
  const reverse = singleShot(renderer, rival, direction + 180, -1);
  const participantIds = [lead.t.id, rival.t.id];
  const tokenVisibility = (offCamera) => [lead.t, rival.t].map(({ id, tint }) => ({
    tokenId: id, alpha: id === offCamera ? 0 : 1, ...(tint ? { tint: Array.from(tint) } : {})
  }));

  return {
    id: STANDOFF_ID,
    ...map,
    participantIds,
    lockCamera: true,
    lockInput: true,
    hideUi: true,
    letterbox: 0.12,
    restoreCamera: true,
    restoreMs: 730,
    totalMs: STANDOFF_RETURN_AT,
    steps: [
      { at: 0, dur: STANDOFF_ENTER_AT, post: { tilt: 0.48, focus: 0.64, vig: 0.65 } },
      // 先让两次凝视成立，再缩短切换间隔。最后一镜停住，保留出手前的空拍。
      { at: STANDOFF_ENTER_AT, camera: first.start, tokens: tokenVisibility(rival.t.id) },
      { at: STANDOFF_ENTER_AT + 1, dur: 1370, camera: { ...first.end, ease: "inOutSine" } },
      { at: STANDOFF_CUT_AT, camera: reverse.start, tokens: tokenVisibility(lead.t.id) },
      { at: STANDOFF_CUT_AT + 1, dur: 970, camera: { ...reverse.end, ease: "inOutSine" } },
      { at: STANDOFF_COUNTER_AT, camera: first.close, tokens: tokenVisibility(rival.t.id) },
      { at: STANDOFF_FINAL_AT, camera: reverse.close, tokens: tokenVisibility(lead.t.id) },
      { at: STANDOFF_RETURN_AT, tokens: tokenVisibility() }
    ]
  };
}

/** 仅在对峙取景时从立牌布局移除画外角色，避免零透明度的立牌仍写入深度并挡住画面。 */
export function installStandoffFraming(renderer, getState) {
  if (renderer._standoffFramingInstalled) return;
  const layout = renderer._standeeLayout;
  if (typeof layout !== "function") return;
  renderer._standoffFramingInstalled = true;
  renderer._standeeLayout = function (...args) {
    const cue = getState()?.active?.cue;
    const offCamera = cue?.id === STANDOFF_ID
      ? cue.participantIds.find((id) => getState()?.tokenOverrides.get(String(id))?.alpha === 0)
      : undefined;
    if (offCamera === undefined) return layout.apply(this, args);

    const tokens = this.tokens;
    this.tokens = tokens.filter(({ id }) => id !== offCamera);
    try {
      return layout.apply(this, args);
    } finally {
      this.tokens = tokens;
    }
  };
}

/** 以选中的角色和唯一被指定为目标的角色为主角，同步播放对峙。 */
export async function playStandoffShow(view) {
  const selected = canvas?.tokens?.controlled ?? [];
  const targets = [...(game.user.targets ?? [])];
  if (selected.length !== 1 || targets.length !== 1 || selected[0].id === targets[0].id) {
    ui.notifications.warn("请选中一个登场角色，并将另一名角色设为唯一目标。");
    return false;
  }

  const lead = selected[0];
  const rival = targets[0];
  const map = currentMap(view);
  const leadLayout = map && !lead.document.hidden && visibleStandee(view, lead.id);
  const rivalLayout = map && !rival.document.hidden && visibleStandee(view, rival.id);
  if (!leadLayout || !rivalLayout) {
    ui.notifications.warn("对峙双方须在当前楼层的战术视图中可见。");
    return false;
  }

  return game.rutzDirector.play(buildStandoffCue(map, view.renderer, leadLayout, rivalLayout), { sync: true });
}
