import { MODULE_ID, RUTZ_MODULE_ID } from "../props/props-data.mjs";
import { isRutz3Compatible } from "./diorama-view-state.mjs";

const FEATURE_SETTINGS = Object.freeze({
  dioramaHitEffects: {
    name: "2.5D 受击特效",
    hint: "仅控制当前客户端的 2.5D Token 动作、染色和粒子；飘字及系统普通受击表现仍按原设置运行。",
    nameKey: "XJZL.DioramaProps.Settings.HitEffects.Name",
    hintKey: "XJZL.DioramaProps.Settings.HitEffects.Hint",
    parent: "enableHitEffects"
  },
  dioramaAuraParticles: {
    name: "2.5D 光环动态特效",
    hint: "关闭后使用静态贴地光环，保留覆盖格、名称与放置预览。",
    nameKey: "XJZL.DioramaProps.Settings.AuraParticles.Name",
    hintKey: "XJZL.DioramaProps.Settings.AuraParticles.Hint",
    parent: "auraParticles"
  },
  dioramaUltimateRecoil: {
    name: "2.5D 绝招镜头反冲",
    hint: "仅关闭 2.5D 战场与演出覆盖层的镜头反冲，不改变绝招演出内容与时序。",
    nameKey: "XJZL.DioramaProps.Settings.UltimateRecoil.Name",
    hintKey: "XJZL.DioramaProps.Settings.UltimateRecoil.Hint",
    parent: "enableUltimateEffects"
  },
  dioramaFxMasterBridge: {
    name: "2.5D FXMaster 兼容增强",
    hint: "增强 2.5D 视图中的 FXMaster / FXMaster+ 滤镜、粒子叠加和区域遮罩；关闭后恢复 Rutz 原有显示。",
    nameKey: "XJZL.DioramaProps.Settings.FxMaster.Name",
    hintKey: "XJZL.DioramaProps.Settings.FxMaster.Hint"
  },
  dioramaOriginalLightColor: {
    name: "增强 2.5D 场景光源效果",
    hint: "提高局部光源对地面、墙面亮度和颜色的影响；关闭后使用 Rutz 默认效果。光照范围和墙体遮挡仍按场景光源设置。",
    nameKey: "XJZL.DioramaProps.Settings.LightColor.Name",
    hintKey: "XJZL.DioramaProps.Settings.LightColor.Hint"
  },
  dioramaLightGain: {
    name: "2.5D 光照增益",
    hint: "仅在启用“增强 2.5D 场景光源效果”时生效。设为 0 会关闭地形局部光照、染色与光晕。",
    nameKey: "XJZL.DioramaProps.Settings.LightGain.Name",
    hintKey: "XJZL.DioramaProps.Settings.LightGain.Hint",
    type: Number,
    range: { min: 0, max: 3, step: 0.05 }
  },
  dioramaLightTint: {
    name: "2.5D 染色权重",
    hint: "仅在启用“增强 2.5D 场景光源效果”时生效。设为 0 会关闭地形光源染色，但保留局部亮度和光晕。",
    nameKey: "XJZL.DioramaProps.Settings.LightTint.Name",
    hintKey: "XJZL.DioramaProps.Settings.LightTint.Hint",
    type: Number,
    range: { min: 0, max: 1, step: 0.05 }
  },
  dioramaActionSprites: {
    name: "2.5D 战斗动作立牌",
    hint: "在斜视战术视图中播放 Token 配置的攻击、运功、受击和绝招动作。出招时可自动面向目标。",
    nameKey: "XJZL.DioramaProps.Settings.ActionSprites.Name",
    hintKey: "XJZL.DioramaProps.Settings.ActionSprites.Hint"
  },
  dioramaDefaultAttackLunge: {
    name: "2.5D 未配图攻击前冲微动画",
    hint: "当角色未配置攻击动作图时，在 2.5D 战术视图出招时播放轻量前冲微动画。",
    nameKey: "XJZL.DioramaProps.Settings.DefaultAttackLunge.Name",
    hintKey: "XJZL.DioramaProps.Settings.DefaultAttackLunge.Hint"
  }
});

const stateBySettings = new WeakMap();
let fxMasterCallback = null;

function stateFor(settings) {
  if (!settings || (typeof settings !== "object" && typeof settings !== "function")) return { overrides: new Map(), registered: new Set() };
  let state = stateBySettings.get(settings);
  if (!state) {
    state = { overrides: new Map(), registered: new Set() };
    stateBySettings.set(settings, state);
  }
  return state;
}

function fullKey(namespace, key) {
  return `${namespace}.${key}`;
}

function storedClientValue(key) {
  const storage = globalThis.game?.settings?.storage?.get?.("client");
  if (typeof storage?.getItem === "function") {
    try {
      const raw = storage.getItem(key);
      if (raw === null || raw === undefined) return undefined;
      try {
        return JSON.parse(raw);
      } catch {
        return raw;
      }
    } catch (error) {
      console.debug(`${MODULE_ID} | 读取客户端存储 ${key} 失败。`, error);
      return undefined;
    }
  }
  let entry = storage?.get?.(key);
  if (entry === undefined && typeof storage?.values === "function") {
    entry = [...storage.values()].find(value => value?.key === key);
  }
  if (entry === undefined && Array.isArray(storage?.contents)) {
    entry = storage.contents.find(value => value?.key === key);
  }
  if (entry === undefined) return undefined;
  if (typeof entry === "boolean") return entry;
  if (typeof entry?.value === "boolean") return entry.value;
  if (typeof entry?.data?.value === "boolean") return entry.data.value;
  return entry?.value;
}

function registeredValue(namespace, key) {
  const settings = globalThis.game?.settings;
  if (!settings?.settings?.has?.(fullKey(namespace, key))) return undefined;
  try {
    const value = settings.get(namespace, key);
    return typeof value === "boolean" ? value : undefined;
  } catch (error) {
    console.debug(`${MODULE_ID} | 读取设置 ${namespace}.${key} 失败。`, error);
    return undefined;
  }
}

function resolveFxMasterPreference() {
  const nextKey = fullKey(MODULE_ID, "dioramaFxMasterBridge");
  const nextStored = storedClientValue(nextKey);
  if (typeof nextStored === "boolean") return { value: nextStored, shouldPersist: false };

  const legacyKey = fullKey("xjzl-system", "dioramaFxMasterBridge");
  const legacyStored = storedClientValue(legacyKey);
  if (typeof legacyStored === "boolean") return { value: legacyStored, shouldPersist: true };
  const legacyRegistered = registeredValue("xjzl-system", "dioramaFxMasterBridge");
  if (typeof legacyRegistered === "boolean") return { value: legacyRegistered, shouldPersist: true };
  return { value: true, shouldPersist: false };
}

function parentSettingEnabled(parentKey) {
  if (!parentKey) return true;
  const settings = globalThis.game?.settings;
  if (!settings?.settings?.has?.(fullKey("xjzl-system", parentKey))) return true;
  try {
    return settings.get("xjzl-system", parentKey) !== false;
  } catch (error) {
    console.debug(`${MODULE_ID} | 读取系统设置 ${parentKey} 失败，保留默认开启。`, error);
    return true;
  }
}

function settingChanged(key, value) {
  const numeric = FEATURE_SETTINGS[key]?.type === Number;
  let resolved = numeric ? Number(value) : value !== false;
  if (numeric && !Number.isFinite(resolved)) return;
  if (numeric) {
    const { min, max } = FEATURE_SETTINGS[key].range;
    resolved = Math.max(min, Math.min(max, resolved));
  }
  stateFor(globalThis.game?.settings).overrides.set(key, resolved);
  if (key === "dioramaFxMasterBridge") {
    try {
      fxMasterCallback?.(resolved);
    } catch (error) {
      console.error(`${MODULE_ID} | FXMaster 设置变更处理失败。`, error);
    }
  }
  globalThis.Hooks?.callAll?.("xjzlDioramaSettingChanged", key, resolved);
}

function registerSetting(key, descriptor, { show = true, config = true, defaultValue = true } = {}) {
  const settings = globalThis.game?.settings;
  const state = stateFor(settings);
  const full = fullKey(MODULE_ID, key);
  if (state.registered.has(key) || settings?.settings?.has?.(full)) {
    state.registered.add(key);
    return true;
  }
  if (!show || typeof settings?.register !== "function") return false;

  try {
    const existingValue = storedClientValue(full);
    const type = descriptor.type ?? Boolean;
    const hasExistingValue = typeof existingValue === "boolean";
    const initialValue = type === Number ? defaultValue : hasExistingValue ? existingValue : defaultValue;
    const localize = (name, fallback) => {
      const value = globalThis.game?.i18n?.localize?.(name);
      return value && value !== name ? value : fallback;
    };
    settings.register(MODULE_ID, key, {
      name: localize(descriptor.nameKey, descriptor.name),
      hint: localize(descriptor.hintKey, descriptor.hint),
      scope: "client",
      config,
      type,
      default: initialValue,
      ...(descriptor.range ? { range: descriptor.range } : {}),
      requiresReload: false,
      onChange: value => settingChanged(key, value)
    });
    state.registered.add(key);
    return true;
  } catch (error) {
    console.warn(`${MODULE_ID} | 注册设置 ${key} 失败。`, error);
    return false;
  }
}

/** 注册兼容交接后的客户端设置；光色设置独立于 FXMaster 旧键交接。 */
export function registerDioramaSettings({ systemHandoff = false, onFxMasterChange = null, registerFxMaster = true } = {}) {
  fxMasterCallback = onFxMasterChange;
  const game = globalThis.game;
  const rutz3Active = isRutz3Compatible(game?.modules?.get?.(RUTZ_MODULE_ID));
  const fxMasterActive = Boolean(game?.modules?.get?.("fxmaster")?.active);
  const newSystem = systemHandoff && game?.system?.id === "xjzl-system";

  for (const key of ["dioramaHitEffects", "dioramaAuraParticles", "dioramaUltimateRecoil"]) {
    const descriptor = FEATURE_SETTINGS[key];
    const parentEnabled = newSystem && rutz3Active && parentSettingEnabled(descriptor.parent);
    registerSetting(key, descriptor, { show: newSystem && rutz3Active, config: parentEnabled, defaultValue: true });
  }

  registerSetting("dioramaOriginalLightColor", FEATURE_SETTINGS.dioramaOriginalLightColor, {
    show: rutz3Active,
    defaultValue: true
  });
  registerSetting("dioramaLightGain", FEATURE_SETTINGS.dioramaLightGain, { show: rutz3Active, defaultValue: 1.65 });
  registerSetting("dioramaLightTint", FEATURE_SETTINGS.dioramaLightTint, { show: rutz3Active, defaultValue: 0.65 });
  registerSetting("dioramaActionSprites", FEATURE_SETTINGS.dioramaActionSprites, {
    show: rutz3Active && newSystem,
    defaultValue: true
  });
  registerSetting("dioramaDefaultAttackLunge", FEATURE_SETTINGS.dioramaDefaultAttackLunge, {
    show: rutz3Active && newSystem,
    defaultValue: true
  });

  if (!registerFxMaster || !rutz3Active || !fxMasterActive) return false;
  const key = "dioramaFxMasterBridge";
  const hadStoredValue = typeof storedClientValue(fullKey(MODULE_ID, key)) === "boolean";
  const preference = hadStoredValue
    ? { value: storedClientValue(fullKey(MODULE_ID, key)), shouldPersist: false }
    : resolveFxMasterPreference();
  registerSetting(key, FEATURE_SETTINGS[key], { show: true, defaultValue: preference.value });
  if (!hadStoredValue && preference.shouldPersist) {
    Promise.resolve().then(() => game.settings.set(MODULE_ID, key, preference.value)).catch(error => {
      stateFor(game.settings).overrides.set(key, preference.value);
      console.warn(`${MODULE_ID} | 持久化 FXMaster 设置迁移失败；本次会话仍使用已解析值，下次启动会重试。`, error);
    });
  }
  return true;
}

/** 查询 2.5D 表现设置；遇到读取错误时使用本次会话的已解析值。 */
export function getDioramaSetting(key) {
  const settings = globalThis.game?.settings;
  const cached = stateFor(settings).overrides.get(key);
  if (typeof cached === "boolean") return cached;
  if (!FEATURE_SETTINGS[key] || !settings?.settings?.has?.(fullKey(MODULE_ID, key))) return true;
  try {
    const value = settings.get(MODULE_ID, key);
    if (typeof value === "boolean") {
      return value;
    }
  } catch (error) {
    console.warn(`${MODULE_ID} | 读取设置 ${key} 失败，按默认开启处理。`, error);
  }
  return true;
}

/** 查询客户端数值设置；无效值回退到设置定义的默认值。 */
export function getDioramaNumberSetting(key) {
  const descriptor = FEATURE_SETTINGS[key];
  if (descriptor?.type !== Number) return 0;
  const fallback = key === "dioramaLightGain" ? 1.65 : key === "dioramaLightTint" ? 0.65 : 0;
  const value = stateFor(globalThis.game?.settings).overrides.get(key);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const settings = globalThis.game?.settings;
  if (settings?.settings?.has?.(fullKey(MODULE_ID, key))) {
    try {
      const stored = settings.get(MODULE_ID, key);
      if (typeof stored === "number" && Number.isFinite(stored)) return stored;
    } catch (error) {
      console.warn(`${MODULE_ID} | 读取设置 ${key} 失败，使用默认值。`, error);
    }
  }
  return fallback;
}

/** 记录 FXMaster 设置的变更回调，供桥接层热启停。 */
export function setFxMasterSettingCallback(callback) {
  fxMasterCallback = typeof callback === "function" ? callback : null;
}

/** 读取本模块登记的兼容设置名称，供专项测试和 UI 显示条件核对。 */
export function getDioramaSettingDescriptors() {
  return FEATURE_SETTINGS;
}
