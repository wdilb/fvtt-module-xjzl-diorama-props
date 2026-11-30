import {
  DEFAULT_APPEARANCE,
  MODULE_ID,
  RUTZ_MODULE_ID,
  checkRutzCompatibility,
  disableTile,
  enableTile,
  normalizeAppearance,
  readAppearance
} from "./props-data.mjs";

export const CUSTOM_PRESETS_SETTING = "customPresets";

export const BUILTIN_PRESETS = Object.freeze([
  Object.freeze({
    id: "ironbound-crate",
    name: "包铁木箱（样例）",
    topView: "modules/xjzl-diorama-props/resource/presets/ironbound-crate-top.svg",
    appearance: Object.freeze({
      ...DEFAULT_APPEARANCE,
      height: 0.9,
      bevel: 0.08,
      topColor: "#b7834d",
      sideColor: "#68452f",
      topTexture: "modules/xjzl-diorama-props/resource/materials/crate-top.svg",
      sideTexture: "modules/xjzl-diorama-props/resource/materials/crate-side.svg"
    })
  })
]);

const PRESET_PREFIXES = Object.freeze({ builtin: "builtin:", custom: "custom:" });
let BrowserApplication;
let browserInstance = null;
let tilePickerApiState = null;
let placementState = null;

function customPresets() {
  if (!game.settings.settings.has(`${MODULE_ID}.${CUSTOM_PRESETS_SETTING}`)) return [];
  const value = game.settings.get(MODULE_ID, CUSTOM_PRESETS_SETTING);
  return Array.isArray(value) ? value.filter((preset) => preset?.id && preset?.name) : [];
}

function allPresets() {
  return [
    ...BUILTIN_PRESETS.map((preset) => ({ ...preset, key: `${PRESET_PREFIXES.builtin}${preset.id}`, kind: "builtin", isBuiltin: true })),
    ...customPresets().map((preset) => ({ ...preset, key: `${PRESET_PREFIXES.custom}${preset.id}`, kind: "custom", isBuiltin: false }))
  ];
}

function findPreset(key) {
  return allPresets().find((preset) => preset.key === key) ?? null;
}

function currentTileDocuments() {
  return (canvas?.tiles?.controlled ?? []).map((placeable) => placeable.document ?? placeable).filter((doc) => doc?.documentName === "Tile");
}

function sameTileTargets(left, right) {
  if (left.length !== right.length) return false;
  const targets = new Map(left.map((tile) => [tile.id, tile]));
  return right.every((tile) => targets.get(tile.id) === tile);
}

function escapeHtml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("'", "&#39;");
}

function notifyError(message, error) {
  ui.notifications.error(message);
  console.error(`${MODULE_ID} | ${message}`, error);
}

function flattenFlagObject(source, prefix = "", result = {}) {
  for (const [key, value] of Object.entries(source ?? {})) {
    if (value === undefined) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) flattenFlagObject(value, path, result);
    else result[path] = value;
  }
  return result;
}

/** 将原生 TileConfig 不显示的预览 flags 展开为 V14 表单可提交的键。 */
export function flattenNewPropFlags(tile) {
  if (!readAppearance(tile)) return {};
  return flattenFlagObject({
    [`flags.${MODULE_ID}`]: tile.flags[MODULE_ID],
    [`flags.${RUTZ_MODULE_ID}`]: tile.flags?.[RUTZ_MODULE_ID]
  });
}

/** 把道具 flags 加到创建表单，并保留 TileConfig 中 GM 对 Rutz 显示值的直接选择。 */
export function mergeNewPropSubmission(formObject, tile) {
  const flags = flattenNewPropFlags(tile);
  const modulePrefix = `flags.${MODULE_ID}.`;
  for (const [name, value] of Object.entries(flags)) {
    if (name.startsWith(modulePrefix)) formObject[name] = value;
  }
  const rutzShowKey = `flags.${RUTZ_MODULE_ID}.show`;
  if (!Object.hasOwn(formObject, rutzShowKey) && Object.hasOwn(flags, rutzShowKey)) {
    formObject[rutzShowKey] = flags[rutzShowKey];
  }
  return formObject;
}

/**
 * 按启动时捕获的参数批量写入 Tile 外观，避免异步更新期间面板改选目标影响后续图块。
 */
export async function applyAppearanceToTileTargets({ targets, appearance, enabled, reapplyRutz }) {
  const targetSnapshot = [...targets];
  const appearanceSnapshot = normalizeAppearance(appearance);
  const shouldEnable = enabled === true;
  const shouldReapplyRutz = reapplyRutz === true;
  let preservedRutzMode = false;

  for (const tile of targetSnapshot) {
    if (!shouldEnable) {
      await disableTile(tile);
      continue;
    }
    const moduleFlags = tile.flags?.[MODULE_ID] ?? {};
    const modeChanged = moduleFlags._managedRutzDisplay?.managedValue === "2d" && tile.flags?.[RUTZ_MODULE_ID]?.show !== "2d";
    if (modeChanged && !shouldReapplyRutz) {
      await tile.update({
        [`flags.${MODULE_ID}`]: {
          ...moduleFlags,
          ...appearanceSnapshot,
          _managedRutzDisplay: moduleFlags._managedRutzDisplay
        }
      });
      preservedRutzMode = true;
    } else await enableTile(tile, appearanceSnapshot);
  }
  return { targetCount: targetSnapshot.length, enabled: shouldEnable, preservedRutzMode };
}

/** 为新图块指定当前楼层，并沿用 Rutz 多楼层的有限底部标高基准。 */
export function placementLevelDefaults(level, scene) {
  if (typeof level?.id !== "string" || !level.id) return {};
  const isMultiLevel = sceneHasMultipleLevels(scene);
  const bottom = level.elevation?.bottom;
  return {
    // 与 Rutz 的 levelFloorFt 保持一致：单楼层场景始终以 0 为渲染基准。
    elevation: isMultiLevel && Number.isFinite(bottom) ? bottom : 0,
    levels: [level.id]
  };
}

function sceneHasMultipleLevels(scene) {
  const levels = scene?.levels;
  return (levels?.size ?? levels?.contents?.length ?? levels?.length ?? 0) > 1;
}

/** 按 Rutz 的单层/多层规则判断战术视图是否已加载当前场景地图。 */
export function placementMapIsReady(view, sceneId, levelId, scene) {
  if (!sceneId) return false;
  const mapLevelId = sceneHasMultipleLevels(scene) ? levelId : null;
  return view?._historyKey === `${sceneId}|${mapLevelId ?? ""}`;
}

/** 计算从起点到终点的包含式格子范围；单击结果为一个格子。 */
export function placementCellBounds(start, end) {
  if (![start?.col, start?.row, end?.col, end?.row].every(Number.isInteger)) return null;
  const left = Math.min(start.col, end.col);
  const top = Math.min(start.row, end.row);
  const width = Math.abs(end.col - start.col) + 1;
  const height = Math.abs(end.row - start.row) + 1;
  return { left, top, width, height, right: left + width, bottom: top + height };
}

function updatePlacementRangePreview(state) {
  const bounds = placementCellBounds(state.drag?.start, state.drag?.end);
  const { view, rangeElement } = state;
  const project = view?.renderer?.project;
  if (!bounds || typeof project !== "function" || !rangeElement) return;
  const canvasRect = view.canvas.getBoundingClientRect();
  const rootRect = view.root.getBoundingClientRect();
  const corners = [
    [bounds.left, bounds.top],
    [bounds.right, bounds.top],
    [bounds.right, bounds.bottom],
    [bounds.left, bounds.bottom]
  ];
  const points = corners.map(([x, z]) => {
    const ground = view.renderer.groundAt?.(x, z, 1) ?? 0;
    const point = project.call(view.renderer, [x, ground + 0.02, z]);
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
    return { x: point.x + canvasRect.left - rootRect.left, y: point.y + canvasRect.top - rootRect.top };
  });
  if (points.some((point) => !point)) return;

  const xs = points.map((point) => point.x), ys = points.map((point) => point.y);
  const left = Math.min(...xs), top = Math.min(...ys);
  const width = Math.max(1, Math.max(...xs) - left), height = Math.max(1, Math.max(...ys) - top);
  const polygon = points.map((point) => `${((point.x - left) / width) * 100}% ${((point.y - top) / height) * 100}%`).join(", ");
  Object.assign(rangeElement.style, {
    left: `${left}px`,
    top: `${top}px`,
    width: `${width}px`,
    height: `${height}px`,
    clipPath: `polygon(${polygon})`
  });
  rangeElement.hidden = false;
}

/** 使用 Rutz 的屏幕坐标换算，并拾取 Token/门后方的地面格子。 */
function pickPlacementGround(view, clientX, clientY) {
  const point = view?._xy?.({ clientX, clientY });
  if (!Array.isArray(point) || point.length < 2 || !point.slice(0, 2).every(Number.isFinite)) return null;
  return view.renderer?.pick?.(point[0], point[1], { tokens: false, doors: false }) ?? null;
}

function preserveNewPropFlags(application, element) {
  if (application?.constructor?.name !== "TileConfig" || application.document?.documentName !== "Tile") return;
  const document = application.document;
  if (document.collection?.has(document.id) || !readAppearance(document)) return;
  const root = element instanceof HTMLElement ? element : element?.[0] ?? application.element;
  const form = root?.matches?.("form") ? root : root?.querySelector?.("form");
  if (!form || form.dataset.xjzlPropFlags === "true") return;
  form.dataset.xjzlPropFlags = "true";
  form.addEventListener("formdata", (event) => {
    const data = event.formData;
    const object = data.object;
    mergeNewPropSubmission(object, document);
    const names = new Set(Object.keys(object));
    for (const name of Array.from(data.keys())) if (!names.has(name)) data.delete(name);
    for (const [name, value] of Object.entries(object)) data.set(name, value);
  });
}

function appClass() {
  if (BrowserApplication) return BrowserApplication;
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

  BrowserApplication = class PropBrowserApplication extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: "xjzl-diorama-props-browser",
      classes: ["xjzl-prop-browser"],
      window: { title: "立体道具", icon: "fa-solid fa-cube", resizable: true },
      position: { width: 900, height: 650 },
      actions: {
        choosePreset: function (_event, target) { this.choosePreset(target.dataset.presetKey); },
        apply: function () { this.apply().catch((error) => notifyError("应用立体外观失败。", error)); },
        place: function () { this.place().catch((error) => notifyError("启动立体道具摆放失败。", error)); },
        savePreset: function () { this.savePreset().catch((error) => notifyError("保存世界预设失败。", error)); },
        deletePreset: function () { this.deletePreset().catch((error) => notifyError("删除世界预设失败。", error)); }
      }
    };

    static PARTS = {
      browser: {
        // 保留模板的网格根节点；root:true 会将它展开到 .window-content 并丢掉布局容器。
        template: "modules/xjzl-diorama-props/templates/prop-browser.hbs",
        scrollable: [".xjzl-prop-controls"]
      }
    };

    constructor(view) {
      super();
      this.applying = false;
      this.refreshTargets(view);
    }

    refreshTargets(view, selectedTiles = currentTileDocuments(), sceneId = canvas.scene.id) {
      this.view = view;
      this.sceneId = sceneId;
      this.selectedTiles = selectedTiles;
      this.selectedPresetKey = this.selectedTiles.length ? "" : `builtin:${BUILTIN_PRESETS[0].id}`;
      this.draft = this.selectedTiles.length
        ? normalizeAppearance(readAppearance(this.selectedTiles[0]) ?? DEFAULT_APPEARANCE)
        : normalizeAppearance(BUILTIN_PRESETS[0].appearance);
      this.enabled = this.selectedTiles.length ? this.selectedTiles.some((tile) => readAppearance(tile)) : true;
      this.reapplyRutz = false;
      this.status = "";
    }

    async _prepareContext(options) {
      const context = await super._prepareContext(options);
      const presets = allPresets();
      const preset = findPreset(this.selectedPresetKey);
      const selectedTile = this.selectedTiles[0];
      const rutzModeChanged = this.selectedTiles.some((tile) => {
        const moduleFlags = tile.flags?.[MODULE_ID];
        return moduleFlags?._managedRutzDisplay?.managedValue === "2d" && tile.flags?.[RUTZ_MODULE_ID]?.show !== "2d";
      });
      const previewTopView = preset?.topView || selectedTile?.texture?.src || "";
      const compatibility = checkRutzCompatibility();
      return {
        presets: presets.map((entry) => ({ ...entry, selected: entry.key === this.selectedPresetKey, appearance: normalizeAppearance(entry.appearance) })),
        appearance: normalizeAppearance(this.draft),
        enabled: this.enabled,
        rutzModeChanged,
        reapplyRutz: this.reapplyRutz,
        previewTopView,
        previewName: preset?.name || selectedTile?.name || "当前图块外观",
        hasSelection: this.selectedTiles.length > 0,
        selectedCount: this.selectedTiles.length,
        canPlace: preset?.kind === "builtin" && Boolean(preset.topView) && compatibility.compatible,
        canApply: this.selectedTiles.length > 0 && !this.applying && compatibility.compatible,
        canDeletePreset: preset?.kind === "custom",
        compatible: compatibility.compatible,
        compatibilityMessage: compatibility.message,
        status: this.status
      };
    }

    async _onRender(context, options) {
      await super._onRender(context, options);
      this.element.classList.add("xjzl-prop-browser");
      if (this._refreshPreview) {
        this.element.removeEventListener("input", this._refreshPreview);
        this.element.removeEventListener("change", this._refreshPreview);
      }
      this._refreshPreview = () => {
        const appearance = this.readDraft();
        const model = this.element.querySelector(".xjzl-prop-model");
        model?.style.setProperty("--top-color", appearance.topColor);
        model?.style.setProperty("--side-color", appearance.sideColor);
      };
      this.element.addEventListener("input", this._refreshPreview);
      this.element.addEventListener("change", this._refreshPreview);
    }

    async _preClose(options) {
      await super._preClose(options);
      // V14 默认会等待窗口收缩动画；这个独立选择器直接移除即可。
      options.animate = false;
      if (browserInstance === this) browserInstance = null;
    }

    readDraft() {
      const root = this.element;
      const read = (name) => root.querySelector(`[name="${name}"]`)?.value ?? "";
      this.enabled = root.querySelector('[name="enabled"]')?.checked === true;
      this.reapplyRutz = root.querySelector('[name="reapplyRutz"]')?.checked === true;
      this.draft = normalizeAppearance({
        enabled: true,
        height: read("height"),
        bevel: read("bevel"),
        topColor: read("topColor"),
        sideColor: read("sideColor"),
        topTexture: read("topTexture"),
        sideTexture: read("sideTexture")
      });
      return this.draft;
    }

    choosePreset(key) {
      const preset = findPreset(key);
      if (!preset) return;
      this.selectedPresetKey = key;
      this.draft = normalizeAppearance(preset.appearance);
      this.enabled = true;
      this.status = `已选择“${preset.name}”。`;
      this.render({ force: true });
    }

    async apply() {
      if (this.applying) return;
      const selectedTiles = currentTileDocuments();
      if (this.sceneId !== canvas?.scene?.id || !sameTileTargets(this.selectedTiles, selectedTiles)) {
        this.refreshTargets(this.view, selectedTiles, canvas?.scene?.id ?? null);
        this.status = "场景或图块选区已变化，目标已同步；请确认目标后再次应用。";
        this.render({ force: true });
        return;
      }
      if (!this.selectedTiles.length) {
        ui.notifications.warn("请先在战术视图中选择一个或多个图块。");
        return;
      }
      const targets = [...this.selectedTiles];
      const appearance = this.readDraft();
      const enabled = this.enabled;
      const reapplyRutz = this.reapplyRutz;
      const operationSceneId = this.sceneId;
      if (enabled && !checkRutzCompatibility().compatible) {
        ui.notifications.error(`${checkRutzCompatibility().message} 未修改图块。`);
        return;
      }
      this.applying = true;
      const applyButton = this.element?.querySelector('[data-action="apply"]');
      if (applyButton) {
        applyButton.disabled = true;
        applyButton.setAttribute("aria-busy", "true");
      }
      try {
        const { targetCount, enabled: appliedEnabled, preservedRutzMode } = await applyAppearanceToTileTargets({
          targets,
          appearance,
          enabled,
          reapplyRutz
        });
        // 操作期间若面板已切换到其他场景/选区，完成时不要覆盖新目标的界面状态。
        if (this.sceneId === operationSceneId && sameTileTargets(this.selectedTiles, targets)) {
          this.status = appliedEnabled
            ? `已将立体外观写入 ${targetCount} 个图块。原有 2D 图片和摆放数据已保留。${preservedRutzMode ? " Rutz 显示模式按当前选择保留；如需恢复箱体绘制，请勾选重新接管后再应用。" : ""}`
            : `已停用 ${targetCount} 个图块的立体外观。`;
        }
      } finally {
        this.applying = false;
        const button = this.element?.querySelector('[data-action="apply"]');
        if (button) {
          button.removeAttribute("aria-busy");
          button.disabled = !this.selectedTiles.length || !checkRutzCompatibility().compatible;
        }
        if (this.rendered && this.element?.isConnected) this.render({ force: true });
      }
    }

    async place() {
      if (!checkRutzCompatibility().compatible) {
        ui.notifications.error(checkRutzCompatibility().message);
        return;
      }
      const preset = findPreset(this.selectedPresetKey);
      if (preset?.kind !== "builtin" || !preset.topView) {
        ui.notifications.warn("新建图块需要带配套 2D 顶视图的内置预设。");
        return;
      }
      const appearance = this.readDraft();
      if (!this.enabled) {
        ui.notifications.warn("新建立体图块需要启用立体外观。");
        return;
      }
      const view = this.view;
      await this.close();
      armTilePlacement(view, preset, appearance);
    }

    async savePreset() {
      const appearance = this.readDraft();
      const result = await foundry.applications.api.DialogV2.input({
        window: { title: "保存世界内立体外观预设" },
        content: '<form><div class="form-group"><label for="xjzl-preset-name">预设名称</label><input id="xjzl-preset-name" name="name" type="text" maxlength="48" required autofocus></div></form>',
        ok: { label: "保存预设" }
      });
      const name = String(result?.name ?? "").trim().slice(0, 48);
      if (!name) return;
      const presets = customPresets();
      const existing = presets.find((preset) => preset.name === name);
      const saved = { id: existing?.id ?? foundry.utils.randomID(), name, appearance };
      const updated = existing ? presets.map((preset) => preset.id === existing.id ? saved : preset) : [...presets, saved];
      await game.settings.set(MODULE_ID, CUSTOM_PRESETS_SETTING, updated);
      this.selectedPresetKey = `custom:${saved.id}`;
      this.draft = appearance;
      this.enabled = true;
      this.status = `已保存“${name}”到当前世界。`;
      this.render({ force: true });
    }

    async deletePreset() {
      const preset = findPreset(this.selectedPresetKey);
      if (!preset || preset.kind !== "custom") return;
      const confirmed = await foundry.applications.api.DialogV2.confirm({
        window: { title: "删除自定义外观预设" },
        content: `<p>删除世界预设“${escapeHtml(preset.name)}”？已应用到图块的外观不会改变。</p>`,
        yes: { label: "删除预设" }
      });
      if (!confirmed) return;
      await game.settings.set(MODULE_ID, CUSTOM_PRESETS_SETTING, customPresets().filter((entry) => entry.id !== preset.id));
      this.selectedPresetKey = "";
      this.status = `已删除“${preset.name}”。`;
      this.render({ force: true });
    }
  };
  return BrowserApplication;
}

/** 从 Rutz 战术视图打开外观选择器；当前选中的原生 Tile 会作为编辑目标。 */
export function openPropBrowser(view) {
  if (!game.user?.isGM) {
    ui.notifications.warn("只有 GM 可以管理立体道具。");
    return false;
  }
  if (!view?.root?.isConnected || !checkRutzCompatibility().compatible) {
    ui.notifications.warn("立体道具选择器需要已打开的兼容版 Rutz 战术视图。");
    return false;
  }
  if (browserInstance?.rendered) {
    const selectedTiles = currentTileDocuments();
    const sceneId = canvas.scene.id;
    if (browserInstance.view !== view || browserInstance.sceneId !== sceneId || !sameTileTargets(browserInstance.selectedTiles, selectedTiles)) {
      browserInstance.refreshTargets(view, selectedTiles, sceneId);
      browserInstance.render({ force: true });
      return true;
    }
    browserInstance.bringToFront();
    return true;
  }
  browserInstance = new (appClass())(view);
  browserInstance.render({ force: true });
  return true;
}

function armTilePlacement(view, preset, appearance) {
  cancelPropPlacement();
  const sceneId = canvas?.scene?.id ?? null;
  const levelId = canvas?.level?.id ?? null;
  if (!view?.canvas?.isConnected || !sceneId) {
    ui.notifications.warn("战术视图已关闭或场景已切换，请重新打开立体道具面板。");
    return;
  }
  const state = { view, sceneId, levelId, cleanup: null, mapWaitNotified: false, drag: null, rangeElement: null };
  const banner = document.createElement("div");
  banner.className = "xjzl-prop-placement";
  const message = document.createElement("span");
  message.textContent = placementMapIsReady(view, sceneId, levelId, canvas.scene)
    ? `摆放「${preset.name}」：按住左键拖动选择占地范围；直接单击为 1 × 1 格，松开后打开原生图块配置。`
    : `等待 Rutz 加载当前楼层地图；地图就绪后再点击或拖动地面范围。`;
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.textContent = "取消";
  const rangeElement = document.createElement("div");
  rangeElement.className = "xjzl-prop-placement-range";
  rangeElement.hidden = true;
  state.rangeElement = rangeElement;
  view.root.append(rangeElement);
  banner.append(message, cancel);
  view.root.append(banner);

  const documentContextIsCurrent = () => view.root?.isConnected
    && view.canvas?.isConnected
    && canvas?.scene?.id === state.sceneId
    && (canvas?.level?.id ?? null) === state.levelId;
  const cleanup = () => {
    const pointerId = state.drag?.pointerId;
    if (pointerId != null && view.canvas.hasPointerCapture?.(pointerId)) {
      try {
        view.canvas.releasePointerCapture(pointerId);
      } catch (error) {
        console.warn(`${MODULE_ID} | 无法释放范围拖动指针捕获。`, error);
      }
    }
    window.removeEventListener("pointerdown", onPointerDown, true);
    window.removeEventListener("pointermove", onPointerMove, true);
    window.removeEventListener("pointerup", onPointerUp, true);
    window.removeEventListener("pointercancel", onPointerCancel, true);
    window.removeEventListener("keydown", onKeyDown, true);
    cancel.removeEventListener("click", cleanup);
    rangeElement.remove();
    banner.remove();
    if (placementState === state) placementState = null;
  };
  state.cleanup = cleanup;
  const onKeyDown = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    cleanup();
  };
  const onPointerDown = (event) => {
    const target = event.target;
    const targetCanvas = view.canvas;
    if (event.button !== 0 || !targetCanvas || !(target === targetCanvas || targetCanvas.contains(target)) || target.closest?.(".rdio-panel")) return;
    if (!documentContextIsCurrent()) {
      cleanup();
      ui.notifications.warn("场景或楼层已切换，已取消旧场景的摆放操作。");
      return;
    }
    if (!placementMapIsReady(view, state.sceneId, state.levelId, canvas.scene)) {
      message.textContent = `等待 Rutz 加载当前楼层地图；地图就绪后再点击或拖动地面范围。`;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!state.mapWaitNotified) {
        ui.notifications.warn("Rutz 当前楼层地图尚未就绪，已忽略这次点击；加载完成后请再次点击。");
        state.mapWaitNotified = true;
      }
      return;
    }
    // 摆放期间的画布指针手势均由本监听消费，避免无效命中继续触发 XJZL/Rutz 原生手势。
    event.preventDefault();
    event.stopImmediatePropagation();
    const hit = view.pickAt?.(event.clientX, event.clientY);
    if (hit?.type !== "cell") {
      ui.notifications.warn("请在地面格子上开始摆放；按住左键拖动可设置占地，按 Escape 可取消。");
      return;
    }
    state.drag = {
      pointerId: event.pointerId,
      start: hit,
      end: hit,
      startX: event.clientX,
      startY: event.clientY,
      moved: false
    };
    try {
      targetCanvas.setPointerCapture?.(event.pointerId);
    } catch (error) {
      console.warn(`${MODULE_ID} | 无法捕获范围拖动指针，将继续监听窗口事件。`, error);
    }
    message.textContent = `拖动选择「${preset.name}」的占地范围；直接单击为 1 × 1 格，松开后打开原生图块配置。`;
    updatePlacementRangePreview(state);
    window.addEventListener("pointermove", onPointerMove, true);
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("pointercancel", onPointerCancel, true);
  };
  const onPointerMove = (event) => {
    if (!state.drag || event.pointerId !== state.drag.pointerId) return;
    if (!documentContextIsCurrent()) {
      cleanup();
      ui.notifications.warn("场景或楼层已切换，已取消旧场景的摆放操作。");
      return;
    }
    if (!placementMapIsReady(view, state.sceneId, state.levelId, canvas.scene)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!state.drag.moved && Math.hypot(event.clientX - state.drag.startX, event.clientY - state.drag.startY) <= 6) return;
    state.drag.moved = true;
    const hit = pickPlacementGround(view, event.clientX, event.clientY);
    if (hit?.type !== "cell") return;
    state.drag.end = hit;
    const bounds = placementCellBounds(state.drag.start, hit);
    message.textContent = `占地范围：${bounds.width} × ${bounds.height} 格；松开鼠标打开原生图块配置。`;
    updatePlacementRangePreview(state);
  };
  const onPointerUp = async (event) => {
    if (!state.drag || event.pointerId !== state.drag.pointerId) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!documentContextIsCurrent()) {
      cleanup();
      ui.notifications.warn("场景或楼层已切换，已取消旧场景的摆放操作。");
      return;
    }
    if (!placementMapIsReady(view, state.sceneId, state.levelId, canvas.scene)) {
      state.drag = null;
      rangeElement.hidden = true;
      message.textContent = "等待 Rutz 加载当前楼层地图；地图就绪后再点击或拖动地面范围。";
      ui.notifications.warn("Rutz 当前楼层地图尚未就绪，已取消这次范围选择；加载完成后请重新操作。");
      return;
    }
    const moved = state.drag.moved || Math.hypot(event.clientX - state.drag.startX, event.clientY - state.drag.startY) > 6;
    const end = moved ? pickPlacementGround(view, event.clientX, event.clientY) : state.drag.start;
    if (end?.type !== "cell") {
      state.drag = null;
      rangeElement.hidden = true;
      message.textContent = `拖动选择「${preset.name}」的占地范围；直接单击为 1 × 1 格，松开后打开原生图块配置。`;
      ui.notifications.warn("请在地面格子上松开鼠标以完成摆放范围选择。");
      return;
    }
    state.drag.end = end;
    const bounds = placementCellBounds(state.drag.start, end);
    cleanup();
    try {
      const dimensions = canvas.dimensions;
      const size = Number(dimensions?.size);
      if (!(Number.isFinite(size) && size > 0)) throw new Error("Foundry 场景网格尺寸不可用。");
      const originX = Math.floor(Number(dimensions.sceneX) / size + 1e-6) * size;
      const originY = Math.floor(Number(dimensions.sceneY) / size + 1e-6) * size;
      const x = Math.round(originX + (bounds.left + bounds.width / 2) * size);
      const y = Math.round(originY + (bounds.top + bounds.height / 2) * size);
      const createData = {
        name: preset.name,
        texture: { src: preset.topView, anchorX: 0.5, anchorY: 0.5 },
        x,
        y,
        width: Math.round(size * bounds.width),
        height: Math.round(size * bounds.height),
        flags: {
          [MODULE_ID]: {
            ...normalizeAppearance(appearance),
            _managedRutzDisplay: { wasSet: false, value: null, managedValue: "2d" }
          },
          [RUTZ_MODULE_ID]: { show: "2d" }
        }
      };
      Object.assign(createData, placementLevelDefaults(canvas.level, canvas.scene));
      if (typeof canvas.tiles?._createPreview !== "function") {
        throw new Error("本机 Foundry TilesLayer._createPreview 接口不可用，未创建图块。");
      }
      await canvas.tiles._createPreview(createData, {
        renderSheet: true,
        top: 72,
        left: Math.max(8, Math.min(window.innerWidth - 500, Math.round(window.innerWidth * 0.55)))
      });
    } catch (error) {
      notifyError("原生图块预览未能打开，未提交新图块。", error);
    }
  };
  const onPointerCancel = (event) => {
    if (!state.drag || event.pointerId !== state.drag.pointerId) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    state.drag = null;
    rangeElement.hidden = true;
    message.textContent = `拖动选择「${preset.name}」的占地范围；直接单击为 1 × 1 格，松开后打开原生图块配置。`;
  };
  cancel.addEventListener("click", cleanup);
  // 在 window 捕获阶段先于 XJZL/Rutz 的画布放置监听接管该次点击。
  window.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("keydown", onKeyDown, true);
  placementState = state;
}

/** Rutz 关闭视图时清理一次性摆放监听。 */
export function cancelPropPlacement(view = null) {
  if (!placementState || (view && placementState.view !== view)) return;
  placementState.cleanup();
}

/** 注册保存在当前世界的自定义外观预设。 */
export function installPropBrowser() {
  Hooks.on("renderTileConfig", preserveNewPropFlags);
  Hooks.on("canvasTearDown", () => cancelPropPlacement());
  Hooks.once("init", () => {
    if (!game.settings.settings.has(`${MODULE_ID}.${CUSTOM_PRESETS_SETTING}`)) {
      game.settings.register(MODULE_ID, CUSTOM_PRESETS_SETTING, {
        name: "立体道具自定义预设",
        scope: "world",
        config: false,
        type: Array,
        default: []
      });
    }
  });
}
