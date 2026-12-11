import { getDioramaSetting } from "./diorama-settings.mjs";

const SYSTEM_API_VERSION = 1;

/** 读取系统提供的通用客户端视图接口；旧系统组合下保持未接管状态。 */
export function getSystemViewApi() {
  const api = globalThis.game?.xjzl?.api?.viewAdapter;
  return api?.version === SYSTEM_API_VERSION && typeof api.registerProvider === "function" ? api : null;
}

/** 调用当前视图提供者的能力；缺少接管或能力时返回 undefined。 */
export function callSystemView(capability, ...args) {
  const api = getSystemViewApi();
  if (!api || typeof api.invoke !== "function") return undefined;
  const result = api.invoke(capability, ...args);
  return result?.status === "handled" ? result.value : undefined;
}

/** 判断新版侠界之旅是否已开放兼容交接接口。 */
export function hasSystemViewHandoff() {
  return Boolean(getSystemViewApi());
}

/** 读取系统光环静态数据，保留系统对 Region 行为和旧 flags 的解析语义。 */
export function readSystemAuraVisual(region) {
  const resolver = getSystemViewApi()?.data?.getAuraVisual;
  if (typeof resolver !== "function") return null;
  try {
    return resolver(region) ?? null;
  } catch (error) {
    console.warn("xjzl-diorama-props | 读取客户端视图光环数据失败。", error);
    return null;
  }
}

/** 在 RGB 空间混合颜色，用于保持系统光环的原色。 */
export function mixColor(from, to, ratio) {
  const mix = shift => Math.round(((from >> shift) & 255) * (1 - ratio) + ((to >> shift) & 255) * ratio);
  return (mix(16) << 16) | (mix(8) << 8) | mix(0);
}

/** 判断 2.5D 光环动态表现是否同时受系统开关和模组开关允许。 */
export function areDioramaAuraEffectsEnabled() {
  let systemEnabled = true;
  try {
    systemEnabled = globalThis.game?.settings?.get?.("xjzl-system", "auraParticles") !== false;
  } catch (error) {
    console.warn("xjzl-diorama-props | 无法读取系统光环动态效果设置，按关闭处理。", error);
    systemEnabled = false;
  }
  return systemEnabled && getDioramaSetting("dioramaAuraParticles");
}

/** 判断 2.5D 受击表现是否同时受系统总开关与模组开关允许（未注册系统设置或测试桩缺省时视作允许）。 */
export function areDioramaHitEffectsEnabled() {
  if (!getDioramaSetting("dioramaHitEffects")) return false;
  const settings = globalThis.game?.settings;
  if (!settings || typeof settings.get !== "function") return true;
  if (settings.settings && typeof settings.settings.has === "function"
    && !settings.settings.has("xjzl-system.enableHitEffects")) {
    return true;
  }
  try {
    return settings.get("xjzl-system", "enableHitEffects") !== false;
  } catch {
    return true;
  }
}

/** 在模组设置变化后通知当前 2.5D 提供者刷新表现。 */
export function notifyDioramaSettingChanged(name, value) {
  callSystemView("settingChanged", name, value);
  globalThis.Hooks?.callAll?.("xjzlDioramaSettingChanged", name, value);
}
