import assert from "node:assert/strict";
import test from "node:test";
import { getDioramaNumberSetting, getDioramaSetting, registerDioramaSettings } from "../scripts/diorama/diorama-settings.mjs";

function withGame(settings, fn) {
  const previous = globalThis.game;
  globalThis.game = {
    system: { id: "xjzl-system" },
    modules: { get: id => ({ active: id === "rutz-diorama" || id === "fxmaster", version: id === "rutz-diorama" ? "3.0.1" : undefined }) },
    settings
  };
  try {
    return fn();
  } finally {
    if (previous === undefined) delete globalThis.game;
    else globalThis.game = previous;
  }
}

function createSettings({ nextValue, legacyValue, legacyRegistered = false, failWrite = false, parentOverrides = {}, v14Storage = false, savedValues = {} } = {}) {
  const client = new Map();
  const definitions = new Map();
  const values = new Map();
  const settingMap = new Map();
  const writes = [];
  const store = (key, value) => client.set(key, v14Storage ? JSON.stringify(value) : { value });
  if (nextValue !== undefined) store("xjzl-diorama-props.dioramaFxMasterBridge", nextValue);
  if (legacyValue !== undefined) store("xjzl-system.dioramaFxMasterBridge", legacyValue);
  for (const [key, value] of Object.entries(savedValues)) store(key, value);
  if (legacyRegistered) {
    settingMap.set("xjzl-system.dioramaFxMasterBridge", {});
    values.set("xjzl-system.dioramaFxMasterBridge", legacyValue);
  }
  for (const key of Object.keys(parentOverrides)) settingMap.set(`xjzl-system.${key}`, {});
  const settings = {
    settings: settingMap,
    storage: {
      get: scope => scope !== "client" ? null : v14Storage ? {
        getItem: key => client.get(key) ?? null,
        setItem: (key, value) => client.set(key, String(value))
      } : client
    },
    register(namespace, key, data) {
      const full = `${namespace}.${key}`;
      settingMap.set(full, data);
      definitions.set(full, data);
      if (!values.has(full)) {
        const stored = client.get(full);
        let storedValue;
        if (v14Storage && typeof stored === "string") {
          try { storedValue = JSON.parse(stored); } catch { storedValue = undefined; }
        } else storedValue = stored?.value;
        values.set(full, storedValue ?? data.default);
      }
    },
    get(namespace, key) {
      if (namespace === "xjzl-system" && key in parentOverrides) return parentOverrides[key];
      const full = `${namespace}.${key}`;
      if (!values.has(full)) throw new Error(`Setting ${full} is missing`);
      return values.get(full);
    },
    async set(namespace, key, value) {
      if (failWrite) throw new Error("storage write rejected");
      const full = `${namespace}.${key}`;
      writes.push(full);
      values.set(full, value);
      if (v14Storage) client.set(full, JSON.stringify(value));
      definitions.get(full)?.onChange?.(value);
      return value;
    }
  };
  return { settings, definitions, values, client, writes };
}

test("兼容设置使用默认值，系统战斗设置受系统开关显示条件约束", () => {
  const state = createSettings();
  withGame(state.settings, () => {
    registerDioramaSettings({ systemHandoff: true });
    for (const key of [
      "dioramaHitEffects",
      "dioramaAuraParticles",
      "dioramaUltimateRecoil",
      "dioramaFxMasterBridge",
      "dioramaOriginalLightColor",
      "dioramaActionSprites",
      "dioramaDefaultAttackLunge"
    ]) {
      assert.equal(getDioramaSetting(key), true, `${key} 默认开启`);
      assert.equal(state.definitions.get(`xjzl-diorama-props.${key}`).default, true);
    }
    assert.equal(getDioramaNumberSetting("dioramaLightGain"), 1.65);
    assert.equal(getDioramaNumberSetting("dioramaLightTint"), 0.65);
    assert.equal(state.definitions.get("xjzl-diorama-props.dioramaLightGain").default, 1.65);
    assert.equal(state.definitions.get("xjzl-diorama-props.dioramaLightTint").default, 0.65);
    assert.equal(state.definitions.size, 9);
  });

  const hidden = createSettings({ parentOverrides: { enableHitEffects: false } });
  withGame(hidden.settings, () => {
    registerDioramaSettings({ systemHandoff: true });
    assert.equal(hidden.definitions.get("xjzl-diorama-props.dioramaHitEffects").config, false);
    assert.equal(getDioramaSetting("dioramaHitEffects"), true, "父级开关临时关闭不改写个人偏好");
  });
});

test("刷新后滑条默认值保持固定，已保存数值仍作为当前值读取", () => {
  const state = createSettings({
    savedValues: {
      "xjzl-diorama-props.dioramaLightGain": 2.2,
      "xjzl-diorama-props.dioramaLightTint": 0.4
    }
  });
  withGame(state.settings, () => {
    registerDioramaSettings({ systemHandoff: true });
    assert.equal(state.definitions.get("xjzl-diorama-props.dioramaLightGain").default, 1.65);
    assert.equal(state.definitions.get("xjzl-diorama-props.dioramaLightTint").default, 0.65);
    assert.equal(getDioramaNumberSetting("dioramaLightGain"), 2.2);
    assert.equal(getDioramaNumberSetting("dioramaLightTint"), 0.4);
  });
});

test("FXMaster 设置优先新键，只持久化真实旧值迁移", async () => {
  const cases = [
    { name: "新键优先", nextValue: false, legacyValue: true, expected: false },
    { name: "旧 false", legacyValue: false, expected: false },
    { name: "旧 true", legacyValue: true, expected: true },
    { name: "旧值缺失", expected: true },
    { name: "旧设置只有默认值", legacyRegistered: true, expected: true },
    { name: "旧值非法", legacyValue: "invalid", expected: true },
    { name: "旧注册值", legacyValue: false, legacyRegistered: true, expected: false }
  ];

  for (const scenario of cases) {
    const state = createSettings(scenario);
    withGame(state.settings, () => {
      registerDioramaSettings({ systemHandoff: true });
    });
    await new Promise(resolve => queueMicrotask(resolve));
    assert.equal(state.values.get("xjzl-diorama-props.dioramaFxMasterBridge"), scenario.expected, scenario.name);
    const shouldMigrate = scenario.nextValue === undefined && typeof scenario.legacyValue === "boolean";
    assert.equal(state.writes.length, shouldMigrate ? 1 : 0, `${scenario.name} 的持久化次数`);
    withGame(state.settings, () => assert.equal(getDioramaSetting("dioramaFxMasterBridge"), scenario.expected));
  }
});

test("Foundry V14 localStorage 接口按 JSON 布尔值读取新旧 FXMaster 键", async () => {
  for (const scenario of [
    { name: "旧 false", legacyValue: false, expected: false },
    { name: "旧 true", legacyValue: true, expected: true },
    { name: "新 false 优先", nextValue: false, legacyValue: true, expected: false },
    { name: "新 true 优先", nextValue: true, legacyValue: false, expected: true }
  ]) {
    const state = createSettings({ ...scenario, v14Storage: true });
    withGame(state.settings, () => registerDioramaSettings({ systemHandoff: true }));
    await new Promise(resolve => queueMicrotask(resolve));
    assert.equal(state.values.get("xjzl-diorama-props.dioramaFxMasterBridge"), scenario.expected, scenario.name);
    assert.equal(JSON.parse(state.client.get("xjzl-diorama-props.dioramaFxMasterBridge")), scenario.expected, `${scenario.name} 持久化值`);
  }
});

test("FXMaster 迁移写入失败时本次会话继续使用已解析偏好", async () => {
  const state = createSettings({ legacyValue: false, failWrite: true });
  const previousWarn = console.warn;
  console.warn = () => {};
  try {
    withGame(state.settings, () => registerDioramaSettings({ systemHandoff: true }));
    await new Promise(resolve => queueMicrotask(resolve));
    withGame(state.settings, () => assert.equal(getDioramaSetting("dioramaFxMasterBridge"), false));
  } finally {
    console.warn = previousWarn;
  }
});
