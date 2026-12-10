import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  ACTION_DURATION_MAX,
  ACTION_DURATION_MIN,
  ACTION_PRIORITY,
  ACTION_RATE_MAX,
  ACTION_RATE_MIN,
  ACTION_SCALE_MAX,
  ACTION_SCALE_MIN,
  ACTION_SHEET_FPS_MAX,
  ACTION_SHEET_GRID_MAX,
  ACTION_TIME_MAX,
  DEFAULT_SHEET_FPS,
  applyActionSpritesToStandeeLayout,
  canOverrideAction,
  clampActionDuration,
  clampActionRate,
  clampActionScale,
  clampActionTime,
  clampSheetFps,
  clampSheetGrid,
  computeActionStandeeSize,
  computeClipEndLeadSec,
  computeFacingFlip,
  computeIdleSpriteSheetStandeeSize,
  computeSpriteSheetFrameUv,
  computeTargetWorldDirection,
  computeVideoClipTiming,
  computeVideoFallbackTimeoutMs,
  createDefaultIdlePlayback,
  createEmptyActionSprites,
  getActiveDioramaActionState,
  hasActiveDioramaActionSprites,
  hasActiveDioramaIdlePlayback,
  hasCustomIdlePlayback,
  holdCustomIdleStandeeTokens,
  isRendererFlatOrUnavailable,
  isSpriteSheetSlot,
  normalizeActionSlot,
  normalizeActionSprites,
  normalizeIdlePlayback,
  pauseDioramaIdleVideos,
  resolveActionSlot,
  resolveActionSpritesForDoc,
  resolveIdlePlaybackForDoc,
  resolveRutzStandingMedia,
  restoreCustomIdleStandeeTokens,
  resolveSpriteSheetMetrics,
  resolveStaticImageDurationMs,
  sampleAttackLunge,
  sampleCastHoverOffset,
  shouldSkipLayoutEntry,
  stopDioramaActionSprites,
  triggerDioramaAction,
  warmSceneActionSprites
} from "../scripts/diorama/diorama-action-sprites.mjs";
import {
  cancelDioramaUltimateTakeovers,
  handleDioramaActionEffect,
  handleDioramaUltimateEffect,
  installDioramaRendererFxPatch,
  playDioramaHitEffect,
  restoreDioramaRendererFxPatch,
  stopDioramaHitEffects
} from "../scripts/diorama/diorama-compat.mjs";
import {
  canAdjustUltimateCamera,
  isUltimateStageActive,
  startUltimateStage,
  stopUltimateStage
} from "../scripts/diorama/diorama-ultimate-stage.mjs";
import {
  formatActionSlotSummary,
  formatIdlePlaybackSummary,
  formatMediaBasename,
  installActionSpriteConfigTab,
  openActionSpriteConfigWindow,
  readActionSpritesForMode,
  resolveActionSpriteTargetContext,
  saveActionSpritesForMode
} from "../scripts/diorama/diorama-sprite-config.mjs";
import { MODULE_ID } from "../scripts/props/props-data.mjs";

const defaultIdle = () => ({
  start: 0,
  end: 0,
  rate: 1,
  cols: 1,
  rows: 1,
  frames: 0,
  fps: DEFAULT_SHEET_FPS
});

const defaultSlot = () => ({
  src: "",
  scale: 1,
  start: 0,
  end: 0,
  rate: 1,
  duration: 0,
  cols: 1,
  rows: 1,
  frames: 0,
  fps: DEFAULT_SHEET_FPS
});

test("actionSprites Flag 规范化与边界兜底", () => {
  assert.deepEqual(createEmptyActionSprites(), {
    version: 1,
    idle: defaultIdle(),
    slots: {
      attack: defaultSlot(),
      cast: defaultSlot(),
      hit: defaultSlot(),
      ultimate: defaultSlot()
    }
  });

  assert.equal(clampActionScale("abc"), 1);
  assert.equal(clampActionScale(0), 1);
  assert.equal(clampActionScale(0.1), ACTION_SCALE_MIN);
  assert.equal(clampActionScale(5), ACTION_SCALE_MAX);
  assert.equal(clampActionScale(1.356), 1.36);

  const normalized = normalizeActionSprites({
    slots: {
      attack: { src: "  modules/test/atk.webm  ", scale: 1.5 },
      hit: { src: null, scale: -2 },
      ultimate: { src: "ult.png", scale: 3.2 }
    }
  });
  assert.deepEqual(normalized, {
    version: 1,
    idle: defaultIdle(),
    slots: {
      attack: { ...defaultSlot(), src: "modules/test/atk.webm", scale: 1.5 },
      cast: defaultSlot(),
      hit: defaultSlot(),
      ultimate: { ...defaultSlot(), src: "ult.png", scale: ACTION_SCALE_MAX }
    }
  });
});

test("spriteOwn 与原型 Token 继承解析，且不读取/写入 rutz 纹理字段", () => {
  const protoToken = {
    documentName: "PrototypeToken",
    flags: {
      "rutz-diorama": { spriteShared: true },
      [MODULE_ID]: {
        actionSprites: {
          version: 1,
          slots: {
            attack: { src: "proto-atk.webm", scale: 1.2 },
            ultimate: { src: "proto-ult.webm", scale: 1.4 }
          }
        }
      }
    }
  };
  const actors = new Map([["actor-1", { prototypeToken: protoToken }]]);

  // 未设 spriteOwn 时继承原型
  const sharedTokenDoc = {
    documentName: "Token",
    actorId: "actor-1",
    flags: {
      "rutz-diorama": { spriteOwn: false },
      [MODULE_ID]: {
        actionSprites: {
          slots: { attack: { src: "token-atk.webm", scale: 1 } }
        }
      }
    }
  };
  assert.equal(resolveActionSlot(sharedTokenDoc, "attack", { gameActors: actors }).src, "proto-atk.webm");
  assert.equal(resolveActionSlot(sharedTokenDoc, "ultimate", { gameActors: actors }).scale, 1.4);

  // 设置 spriteOwn === true 时使用 Token 自身覆盖
  const ownTokenDoc = {
    documentName: "Token",
    actorId: "actor-1",
    flags: {
      "rutz-diorama": { spriteOwn: true },
      [MODULE_ID]: {
        actionSprites: {
          slots: { attack: { src: "token-atk.webm", scale: 0.9 } }
        }
      }
    }
  };
  const ownResolved = resolveActionSpritesForDoc(ownTokenDoc, { gameActors: actors });
  assert.equal(ownResolved.slots.attack.src, "token-atk.webm");
  assert.equal(ownResolved.slots.attack.scale, 0.9);
  assert.equal(ownResolved.slots.ultimate.src, "");

  // 原型未开 spriteShared 但明确保存过已清空的 actionSprites：仍继承空白结果，不复活历史单 Token 素材
  const clearedProtoActor = {
    prototypeToken: {
      documentName: "PrototypeToken",
      flags: {
        [MODULE_ID]: { actionSprites: createEmptyActionSprites() }
      }
    }
  };
  const clearedActors = new Map([["actor-cleared", clearedProtoActor]]);
  const legacyTokenDoc = {
    documentName: "Token",
    actorId: "actor-cleared",
    flags: {
      "rutz-diorama": { spriteOwn: false },
      [MODULE_ID]: {
        actionSprites: { version: 1, slots: { attack: { src: "old-token.webm", scale: 1 } } }
      }
    }
  };
  assert.equal(resolveActionSlot(legacyTokenDoc, "attack", { gameActors: clearedActors }).src, "");
});

test("四槽位优先级仲裁：同级覆盖、高级打断低级、低级不打断高级", () => {
  assert.ok(ACTION_PRIORITY.ultimate > ACTION_PRIORITY.attack);
  assert.equal(ACTION_PRIORITY.attack, ACTION_PRIORITY.cast);
  assert.ok(ACTION_PRIORITY.cast > ACTION_PRIORITY.hit);

  const now = 1000;
  const activeAttack = { slot: "attack", ended: false, deadlineAt: 2000 };
  assert.equal(canOverrideAction(activeAttack, "hit", now), false);
  assert.equal(canOverrideAction(activeAttack, "attack", now), true);
  assert.equal(canOverrideAction(activeAttack, "cast", now), true);
  assert.equal(canOverrideAction(activeAttack, "ultimate", now), true);

  const activeUltimate = { slot: "ultimate", ended: false, deadlineAt: 3000 };
  assert.equal(canOverrideAction(activeUltimate, "attack", now), false);
  assert.equal(canOverrideAction(activeUltimate, "hit", now), false);
  assert.equal(canOverrideAction(activeUltimate, "ultimate", now), true);
  assert.equal(canOverrideAction(activeUltimate, "hit", 3000), true);
});

test("世界方向投影到 cam.right 的左右翻转与无朝向立牌保留", () => {
  const caster = { id: "c1", document: { id: "c1" }, center: { x: 100, y: 100 } };
  const targetRight = { id: "t1", document: { id: "t1" }, center: { x: 300, y: 100 } };
  const targetLeft = { id: "t2", document: { id: "t2" }, center: { x: 0, y: 100 } };

  const dirR = computeTargetWorldDirection(caster, [caster, targetRight]);
  assert.equal(dirR.hasDir, true);
  assert.ok(dirR.dirX > 0.99);

  // 原图朝右(facing=1)，目标在右 -> flip=1；目标在左 -> flip=-1
  assert.equal(computeFacingFlip(1, 1, dirR.dirX, dirR.dirZ, [1, 0, 0]), 1);
  const dirL = computeTargetWorldDirection(caster, [targetLeft]);
  assert.equal(computeFacingFlip(1, 1, dirL.dirX, dirL.dirZ, [1, 0, 0]), -1);

  // 原图朝左(facing=-1)，目标在右 -> flip=-1（镜像成朝右）
  assert.equal(computeFacingFlip(1, -1, dirR.dirX, dirR.dirZ, [1, 0, 0]), -1);

  // 无朝向立牌(facing=0) 永远保留原 flip
  assert.equal(computeFacingFlip(-1, 0, dirR.dirX, dirR.dirZ, [1, 0, 0]), -1);
});

test("锁定待机基准身高与槽位缩放，防止宽幅特效压矮人物", () => {
  const baseH = 1.6;
  // 宽画幅 1024x512（宽高比 2:1），100% 缩放：h 仍保持 1.6，w 扩展到 3.2
  const normal = computeActionStandeeSize(baseH, 1024, 512, 1);
  assert.equal(normal.h, 1.6);
  assert.equal(normal.hDraw, 1.6);
  assert.equal(normal.w, 3.2);

  // 125% 缩放：h 变为 2.0，w 变为 4.0（受 baseH*4 = 6.4 上限约束内）
  const scaled = computeActionStandeeSize(baseH, 1024, 512, 1.25);
  assert.equal(scaled.h, 2.0);
  assert.equal(scaled.w, 4.0);
});

test("默认前冲曲线、光敏禁用、俯视与倒地跳过", () => {
  const peak = sampleAttackLunge(0.18);
  assert.ok(peak.offsetCells > 0.27);
  assert.ok(peak.tilt > 0 && peak.tilt <= 0.14);
  const end = sampleAttackLunge(1);
  assert.equal(end.offsetCells, 0);
  assert.equal(end.tilt, 0);

  assert.deepEqual(sampleAttackLunge(0.2, { photosafe: true }), { offsetCells: 0, tilt: 0 });
  assert.equal(sampleCastHoverOffset(0.5, { photosafe: true }), 0);
  assert.ok(sampleCastHoverOffset(0.5) > 0.07);

  assert.equal(isRendererFlatOrUnavailable({ cam: { pitch: 80 }, flatTokens: false }), true);
  assert.equal(isRendererFlatOrUnavailable({ cam: { pitch: 35 }, flatTokens: true }), true);
  assert.equal(isRendererFlatOrUnavailable({ cam: { pitch: 35 }, flatTokens: false }), false);

  assert.equal(shouldSkipLayoutEntry({ t: { id: "tok1", prop: true }, fall: 0 }), true);
  assert.equal(shouldSkipLayoutEntry({ t: { id: "tok1#ghost" }, fall: 0 }), true);
  assert.equal(shouldSkipLayoutEntry({ t: { id: "tok1" }, fall: 0.35 }), true);
  assert.equal(shouldSkipLayoutEntry({ t: { id: "tok1", fallen: "dead" }, fall: 0 }), true);
  assert.equal(shouldSkipLayoutEntry({ t: { id: "tok1" }, fall: 0.1 }), false);
});

test("未配图 attack 触发默认前冲并仅偏移 L.base，不触碰 L.ring", () => {
  try {
    const view = { renderer: { cam: { pitch: 34 }, flatTokens: false }, _wakeAt: 0 };
    const caster = {
      id: "c1",
      center: { x: 100, y: 100 },
      document: { id: "c1", flags: {} }
    };
    const target = {
      id: "t1",
      center: { x: 200, y: 100 },
      document: { id: "t1" }
    };

    const res = triggerDioramaAction({
      view,
      token: caster,
      targetTokens: [target],
      slot: "attack",
      now: 1000
    });
    assert.equal(res.started, true);
    assert.equal(res.hasMedia, false);
    assert.equal(res.lungeOnly, true);
    assert.ok(hasActiveDioramaActionSprites(1050));
    assert.ok(getActiveDioramaActionState("c1"));

    const layout = [
      {
        t: { id: "c1", facing: -1 },
        base: [5, 1, 5],
        ring: [5, 1, 5],
        w: 1,
        h: 1.5,
        hDraw: 1.5,
        fall: 0,
        fallDir: 1,
        flip: 1
      }
    ];
    applyActionSpritesToStandeeLayout(view.renderer, layout, { right: [1, 0, 0] }, 1070);
    assert.ok(layout[0].base[0] > 5);
    assert.deepEqual(layout[0].ring, [5, 1, 5]);
    assert.equal(layout[0].flip, -1);

    // 兜底视频时长计算
    assert.equal(computeVideoFallbackTimeoutMs(1.5, "attack"), 1750);
    assert.equal(computeVideoFallbackTimeoutMs(NaN, "ultimate"), 6000);
  } finally {
    stopDioramaActionSprites({ disposePool: true });
  }
});

function withMockEnv(overrides, fn) {
  const prev = new Map();
  for (const [k, v] of Object.entries(overrides)) {
    prev.set(k, Object.prototype.hasOwnProperty.call(globalThis, k) ? globalThis[k] : undefined);
    globalThis[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of prev) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
}

test("绝招接管判定、camLock 避让与用户交互不强拉回", () => {
  const scene = { id: "scene-ult-stage" };
  const renderer = {
    cam: { pitch: 34, yaw: 45, zoom: 8 },
    camTarget: { x: 10, z: 12, zoom: 8 },
    camLock: null,
    topDown: false,
    flatTokens: false,
    version: 1,
    _clampTarget() {},
    _layoutOf: id => id === "tok-ult" ? { t: { id: "tok-ult" }, base: [20, 1, 24] } : null
  };
  const listeners = new Map();
  const view = {
    sceneId: scene.id,
    _historyKey: `${scene.id}|`,
    paused: false,
    _wakeAt: 0,
    renderer,
    root: {
      querySelectorAll: () => [],
      appendChild() {}
    },
    canvas: {
      addEventListener(type, fn) { listeners.set(type, fn); },
      removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); }
    }
  };

  let actionSpritesEnabled = true;
  const settingsMap = new Map([[`${MODULE_ID}.dioramaActionSprites`, {}], [`${MODULE_ID}.dioramaDefaultAttackLunge`, {}]]);

  const unconfiguredToken = {
    id: "tok-no-ult",
    name: "杂兵",
    document: { id: "tok-no-ult", flags: {} }
  };
  const configuredToken = {
    id: "tok-ult",
    name: "大侠",
    center: { x: 2000, y: 2400 },
    document: {
      id: "tok-ult",
      flags: {
        [MODULE_ID]: {
          actionSprites: {
            version: 1,
            slots: { ultimate: { src: "ult.webm", scale: 1.2 } }
          }
        }
      }
    }
  };

  withMockEnv({
    canvas: { ready: true, scene, regions: [], dimensions: { size: 100, sceneX: 0, sceneY: 0 } },
    game: {
      user: { isGM: true },
      modules: { get: id => id === "rutz-diorama" ? { active: true, version: "3.0.0", api: { isOpen: true, view } } : null },
      settings: {
        settings: settingsMap,
        get: (_ns, k) => k === "dioramaActionSprites" ? actionSpritesEnabled : true
      }
    }
  }, () => {
    try {
      // 1. 未配绝招图 -> 返回 false
      assert.equal(handleDioramaUltimateEffect({ token: unconfiguredToken, moveName: "无招" }), false);

      // 2. 设置关闭 -> 返回 false
      actionSpritesEnabled = false;
      assert.equal(handleDioramaUltimateEffect({ token: configuredToken, moveName: "降龙" }), false);
      actionSpritesEnabled = true;

      // 3. camLock 锁定期间 -> 接管绝招图但不触碰相机 target
      renderer.camLock = { x: 5, z: 5, zoom: 9 };
      assert.equal(canAdjustUltimateCamera(renderer), false);
      assert.equal(handleDioramaUltimateEffect({ token: configuredToken, moveName: "降龙" }), true);
      assert.equal(renderer.camTarget.x, 10);
      assert.equal(renderer.camTarget.z, 12);
      assert.equal(renderer.camTarget.zoom, 8);
      stopUltimateStage({ restoreCamera: true });
      stopDioramaActionSprites({ disposePool: true });

      // 4. 非锁定下推近镜头，结束时未交互则恢复；交互后则保留玩家位置
      renderer.camLock = null;
      assert.equal(handleDioramaUltimateEffect({ token: configuredToken, moveName: "降龙十八掌" }), true);
      assert.equal(isUltimateStageActive(), true);
      assert.equal(renderer.camTarget.x, 20);
      assert.equal(renderer.camTarget.z, 24);
      assert.ok(renderer.camTarget.zoom < 8);
      stopUltimateStage({ restoreCamera: true });
      assert.equal(renderer.camTarget.x, 10);
      assert.equal(renderer.camTarget.z, 12);
      assert.equal(renderer.camTarget.zoom, 8);

      // 玩家期间操作视角 -> 结束时不拉回
      stopDioramaActionSprites({ disposePool: true });
      startUltimateStage(view, { token: configuredToken, moveName: "再打", durationMs: 1000 });
      listeners.get("pointerdown")?.();
      renderer.camTarget.x = 33;
      renderer.camTarget.z = 44;
      stopUltimateStage({ restoreCamera: true });
      assert.equal(renderer.camTarget.x, 33);
      assert.equal(renderer.camTarget.z, 44);
    } finally {
      stopUltimateStage({ restoreCamera: false });
      stopDioramaActionSprites({ disposePool: true });
    }
  });
});

test("Renderer 布局补丁与受击动作优先级兼容", () => {
  const scene = { id: "scene-compat-act" };
  const renderer = {
    cam: { pitch: 34, right: [1, 0, 0] },
    flatTokens: false,
    setEffects: () => {},
    needsFrame: () => false,
    _standeeLayout: () => [
      { t: { id: "hero", facing: 1 }, base: [4, 1, 4], ring: [4, 1, 4], w: 1, h: 1.5, hDraw: 1.5, fall: 0, flip: 1 }
    ]
  };
  const view = {
    sceneId: scene.id,
    _historyKey: `${scene.id}|`,
    paused: false,
    _wakeAt: 0,
    renderer
  };
  const hero = {
    id: "hero",
    center: { x: 400, y: 400 },
    document: {
      id: "hero",
      flags: {
        [MODULE_ID]: {
          actionSprites: {
            version: 1,
            slots: {
              hit: { src: "hero-hit.png", scale: 1.1 },
              ultimate: { src: "hero-ult.webm", scale: 1.3 }
            }
          }
        }
      }
    }
  };
  const foe = { id: "foe", center: { x: 600, y: 400 }, document: { id: "foe" } };
  const settingsMap = new Map([[`${MODULE_ID}.dioramaActionSprites`, {}], [`${MODULE_ID}.dioramaDefaultAttackLunge`, {}]]);

  withMockEnv({
    canvas: { ready: true, scene, regions: [] },
    game: {
      user: { isGM: true },
      modules: { get: id => id === "rutz-diorama" ? { active: true, version: "3.0.0", api: { isOpen: true, view } } : null },
      settings: { settings: settingsMap, get: () => true }
    }
  }, () => {
    try {
      installDioramaRendererFxPatch(renderer);
      // 触发未配图 attack 默认前冲
      assert.equal(handleDioramaActionEffect({ token: hero, targetTokens: [foe], kind: "attack" }), true);
      assert.equal(renderer.needsFrame(), true);
      const layout = renderer._standeeLayout(renderer.cam);
      assert.ok(layout[0].base[0] > 4);

      // 触发绝招，随后收到 hit：3D 受击效果正常挂载，但动作槽位仍保持 ultimate 不被 hit 覆盖
      assert.equal(handleDioramaUltimateEffect({ token: hero, targetTokens: [foe], moveName: "太极" }), true);
      assert.equal(getActiveDioramaActionState("hero")?.slot, "ultimate");
      assert.equal(playDioramaHitEffect({ token: hero, attackerToken: foe, kind: "impact", photosafe: true }), true);
      assert.equal(getActiveDioramaActionState("hero")?.slot, "ultimate");

      // 受击槽应保持原朝向，不向攻击者翻面
      stopUltimateStage({ restoreCamera: false });
      stopDioramaActionSprites({ disposePool: true });
      stopDioramaHitEffects();
      renderer._standeeLayout = () => [
        { t: { id: "hero", facing: 1 }, base: [4, 1, 4], ring: [4, 1, 4], w: 1, h: 1.5, hDraw: 1.5, fall: 0, flip: -1 }
      ];
      assert.equal(playDioramaHitEffect({ token: hero, attackerToken: foe, kind: "impact", photosafe: true }), true);
      const hitLayout = renderer._standeeLayout(renderer.cam);
      assert.equal(hitLayout[0].flip, -1);
    } finally {
      stopUltimateStage({ restoreCamera: false });
      stopDioramaActionSprites({ disposePool: true });
      stopDioramaHitEffects();
      restoreDioramaRendererFxPatch(renderer);
    }
  });
});

test("绝招回退（倒地/跨楼层/首次与历史加载失败）与连续绝招舞台隔离、长视频时长同步", async () => {
  const scene = { id: "scene-ult-safety" };
  const fakeVideos = [];
  const fakeGl = {
    TEXTURE_2D: 1, TEXTURE_WRAP_S: 2, TEXTURE_WRAP_T: 3, TEXTURE_MAG_FILTER: 4, TEXTURE_MIN_FILTER: 5,
    CLAMP_TO_EDGE: 6, NEAREST: 7, LINEAR: 8, LINEAR_MIPMAP_LINEAR: 9,
    UNPACK_FLIP_Y_WEBGL: 10, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 11, RGBA: 12, UNSIGNED_BYTE: 13,
    createTexture: () => ({ id: "tex" }),
    bindTexture() {},
    texParameteri() {},
    pixelStorei() {},
    texImage2D() {},
    generateMipmap() {},
    deleteTexture() {}
  };
  const layoutEntries = new Map();
  const renderer = {
    gl: fakeGl,
    cam: { pitch: 34, yaw: 45, zoom: 8 },
    camTarget: { x: 10, z: 10, zoom: 8 },
    camLock: null,
    topDown: false,
    flatTokens: false,
    version: 1,
    _clampTarget() {},
    _layout: [],
    _layoutOf: id => layoutEntries.get(id) ?? null
  };
  const view = {
    sceneId: scene.id,
    _historyKey: `${scene.id}|`,
    paused: false,
    _wakeAt: 0,
    renderer,
    root: { querySelectorAll: () => [], appendChild() {} },
    canvas: { addEventListener() {}, removeEventListener() {} }
  };

  const makeToken = (id, ultSrc) => ({
    id,
    name: id,
    renderable: true,
    visible: true,
    center: { x: 500, y: 500 },
    document: {
      id,
      flags: {
        [MODULE_ID]: { actionSprites: { version: 1, slots: { ultimate: { src: ultSrc, scale: 1 } } } }
      }
    }
  });
  const tokA = makeToken("tokA", "ult-a.webm");
  const tokB = makeToken("tokB", "ult-b.webm");
  const tokFailFirst = makeToken("tokFailFirst", "ult-broken.webm");
  const tokDown = makeToken("tokDown", "ult-down.webm");
  const tokOffFloor = makeToken("tokOffFloor", "ult-off.webm");

  layoutEntries.set("tokA", { t: { id: "tokA" }, base: [5, 1, 5], fall: 0 });
  layoutEntries.set("tokB", { t: { id: "tokB" }, base: [8, 1, 8], fall: 0 });
  layoutEntries.set("tokFailFirst", { t: { id: "tokFailFirst" }, base: [7, 1, 7], fall: 0 });
  layoutEntries.set("tokDown", { t: { id: "tokDown", fallen: "down" }, base: [6, 1, 6], fall: 1 });
  renderer._layout = [...layoutEntries.values()];

  const settingsMap = new Map([[`${MODULE_ID}.dioramaActionSprites`, {}]]);
  const fakeDoc = {
    createElement(tag) {
      if (tag === "video") {
        const listeners = new Map();
        const v = {
          videoWidth: 512,
          videoHeight: 512,
          duration: 9,
          currentTime: 0,
          readyState: 4,
          paused: false,
          addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
          },
          emit(type) {
            for (const fn of listeners.get(type) ?? []) fn();
          },
          pause() { this.paused = true; },
          play() { this.paused = false; return Promise.resolve(); },
          removeAttribute() {},
          load() {}
        };
        fakeVideos.push(v);
        return v;
      }
      return {
        className: "",
        style: {},
        classList: { add() {}, remove() {} },
        setAttribute() {},
        append() {},
        remove() {}
      };
    }
  };

  const prevState = {
    document: globalThis.document,
    canvas: globalThis.canvas,
    game: globalThis.game,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout
  };
  const createdTimers = new Set();
  const clearedTimers = new Set();
  const timerCallbacks = new Map();
  let timerSeq = 100;

  globalThis.document = fakeDoc;
  globalThis.canvas = { ready: true, scene, regions: [], tokens: { placeables: [tokA, tokB, tokFailFirst] } };
  globalThis.game = {
    user: { isGM: true },
    modules: { get: id => id === "rutz-diorama" ? { active: true, version: "3.0.0", api: { isOpen: true, view } } : null },
    settings: { settings: settingsMap, get: () => true }
  };
  globalThis.setTimeout = (fn, ms) => {
    const id = ++timerSeq;
    createdTimers.add(id);
    timerCallbacks.set(id, { fn, ms });
    return id;
  };
  globalThis.clearTimeout = id => {
    clearedTimers.add(id);
    createdTimers.delete(id);
    timerCallbacks.delete(id);
  };

  try {
    // 1. 倒地或不在当前楼层布局中的施法者不接管绝招（保留系统全屏）
    assert.equal(handleDioramaUltimateEffect({ token: tokDown, moveName: "倒地" }), false);
    assert.equal(handleDioramaUltimateEffect({ token: tokOffFloor, moveName: "跨楼层" }), false);

    // 2. 首次加载失败（error 早于首帧到达）不得吞掉本次全屏演出
    const failPromise = handleDioramaUltimateEffect({ token: tokFailFirst, moveName: "坏视频" });
    assert.equal(typeof failPromise?.then, "function");
    fakeVideos.at(-1).emit("error");
    assert.equal(await failPromise, false);
    assert.equal(isUltimateStageActive(), false);
    // 已失败素材的后续触发直接同步返回 false
    assert.equal(handleDioramaUltimateEffect({ token: tokFailFirst, moveName: "坏视频重试" }), false);

    // 2.5 等待首帧期间收到停止请求：迟到的首帧不得重新启动舞台
    const tokCancel = makeToken("tokCancel", "ult-cancel.webm");
    layoutEntries.set("tokCancel", { t: { id: "tokCancel" }, base: [6, 1, 6], fall: 0 });
    const cancelPromise = handleDioramaUltimateEffect({ token: tokCancel, moveName: "被中断" });
    assert.equal(typeof cancelPromise?.then, "function");
    cancelDioramaUltimateTakeovers({ restoreCamera: true });
    fakeVideos.at(-1).emit("loadeddata");
    assert.equal(await cancelPromise, false, "停止后迟到的首帧不得接管");
    assert.equal(isUltimateStageActive(), false, "停止后迟到的首帧不得开启舞台");

    // 2.6 等待首帧期间切换绝招素材：旧素材 A 就绪不得替未就绪的新素材 B 确认接管
    const tokSwap = makeToken("tokSwap", "ult-swap-a.webm");
    layoutEntries.set("tokSwap", { t: { id: "tokSwap" }, base: [6, 1, 6], fall: 0 });
    const swapPromise = handleDioramaUltimateEffect({ token: tokSwap, moveName: "换图" });
    const vidSwapA = fakeVideos.at(-1);
    tokSwap.document.flags[MODULE_ID].actionSprites.slots.ultimate.src = "ult-swap-b.webm";
    vidSwapA.emit("loadeddata");
    assert.equal(await swapPromise, false, "等待期间改配新素材时不得由旧素材确认接管");
    assert.equal(isUltimateStageActive(), false, "素材变更回退后不得开启舞台");
    assert.equal(getActiveDioramaActionState("tokSwap"), null, "未就绪的新素材不得进入活跃动作");

    // 2.7 首帧上传后 video.play() 拒绝：不得开启舞台、不得残留动作且应回退全屏
    const tokPlayReject = makeToken("tokPlayReject", "ult-play-reject.webm");
    layoutEntries.set("tokPlayReject", { t: { id: "tokPlayReject" }, base: [6, 1, 6], fall: 0 });
    const playRejectPromise = handleDioramaUltimateEffect({ token: tokPlayReject, moveName: "播放被拒" });
    const vidReject = fakeVideos.at(-1);
    vidReject.play = () => Promise.reject(new Error("autoplay blocked"));
    vidReject.emit("loadeddata");
    assert.equal(await playRejectPromise, false, "video.play() 拒绝时必须回退全屏");
    assert.equal(isUltimateStageActive(), false, "video.play() 拒绝时不得开启绝招舞台");
    assert.equal(getActiveDioramaActionState("tokPlayReject"), null, "video.play() 拒绝后不得残留冻结动作");
    // 已就绪视频再次触发时若 play() 拒绝同样回退全屏并清理定时器
    createdTimers.clear();
    assert.equal(await handleDioramaUltimateEffect({ token: tokPlayReject, moveName: "已就绪再拒" }), false);
    assert.equal(isUltimateStageActive(), false);
    assert.equal(createdTimers.size, 0);

    // 2.8 video.play() 长期未兑现时：短超时或动作结束必须结束等待并忽略迟到的开播，不阻塞队列
    const tokHang = makeToken("tokHang", "ult-hang.webm");
    layoutEntries.set("tokHang", { t: { id: "tokHang" }, base: [6, 1, 6], fall: 0 });
    let resolveHangPlay = null;
    const hangReadyPromise = handleDioramaUltimateEffect({ token: tokHang, moveName: "卡死" });
    const vidHang = fakeVideos.at(-1);
    vidHang.play = () => new Promise(resolve => { resolveHangPlay = resolve; });
    timerCallbacks.clear();
    vidHang.emit("loadeddata");
    await Promise.resolve();
    const playTimeoutEntry = [...timerCallbacks.values()].find(item => item.ms === 1200);
    assert.ok(playTimeoutEntry, "应创建开播确认短超时定时器");
    playTimeoutEntry.fn();
    assert.equal(await hangReadyPromise, false, "开播确认超时必须解除队列等待并回退全屏");
    assert.equal(getActiveDioramaActionState("tokHang"), null, "开播确认超时后应清理动作状态");
    resolveHangPlay?.();
    await Promise.resolve();
    assert.equal(isUltimateStageActive(), false, "超时后迟到的 play() 兑现不得再开启舞台");

    // 3. 首次加载 9 秒视频成功：同步更新 9250ms 且只保留单套定时（不泄露重复定时器）
    const okPromise = handleDioramaUltimateEffect({ token: tokA, moveName: "九秒绝招" });
    const vidA = fakeVideos.at(-1);
    vidA.emit("loadeddata");
    assert.equal(await okPromise, true);
    const stateA = getActiveDioramaActionState("tokA");
    assert.equal(stateA.duration, 9250);

    // 验证已预热视频再次触发时只创建一个结束定时器，停止时完全清理不残留
    stopUltimateStage({ restoreCamera: false });
    stopDioramaActionSprites({ disposePool: false });
    createdTimers.clear();
    assert.equal(await handleDioramaUltimateEffect({ token: tokA, moveName: "已预热再放" }), true);
    const activeActionTimersBeforeStop = createdTimers.size;
    stopUltimateStage({ restoreCamera: false });
    stopDioramaActionSprites({ disposePool: false });
    assert.equal(createdTimers.size, 0, `停止动作后不应残留定时器（创建过 ${activeActionTimersBeforeStop} 个）`);

    // 3.5 连续绝招：A 正在播放时，B 在等待 play() 期间失去资格，不得误停 A 的绝招与舞台
    const tokBWait = makeToken("tokBWait", "ult-b-wait.webm");
    layoutEntries.set("tokBWait", { t: { id: "tokBWait" }, base: [8, 1, 8], fall: 0 });
    const prewarmB = handleDioramaUltimateEffect({ token: tokBWait, moveName: "预热B" });
    const vidBWait = fakeVideos.at(-1);
    vidBWait.emit("loadeddata");
    assert.equal(await prewarmB, true);
    stopUltimateStage({ restoreCamera: false });
    stopDioramaActionSprites({ disposePool: false });

    assert.equal(await handleDioramaUltimateEffect({ token: tokA, moveName: "A先发" }), true);
    assert.equal(isUltimateStageActive(), true);
    assert.ok(getActiveDioramaActionState("tokA"), "A 应处于活跃绝招中");

    let resolvePlayB = null;
    vidBWait.play = () => new Promise(resolve => { resolvePlayB = resolve; });
    const bTakeoverPromise = handleDioramaUltimateEffect({ token: tokBWait, moveName: "B随后失去资格" });
    tokBWait.destroyed = true;
    resolvePlayB?.();
    assert.equal(await bTakeoverPromise, false, "失去资格的 B 不得接管");
    assert.equal(getActiveDioramaActionState("tokBWait"), null, "B 的动作应被单独清理");
    assert.ok(getActiveDioramaActionState("tokA"), "B 资格复核失败不得误停 A 的绝招动作");
    assert.equal(isUltimateStageActive(), true, "B 资格复核失败不得关闭 A 的绝招舞台");
    stopUltimateStage({ restoreCamera: false });
    stopDioramaActionSprites({ disposePool: false });

    // 4. 连续绝招：A 接管后 B 立即接管，随后 A 结束不能关闭 B 的舞台
    layoutEntries.set("tokA2", { t: { id: "tokA2" }, base: [5, 1, 5], fall: 0 });
    layoutEntries.set("tokB2", { t: { id: "tokB2" }, base: [8, 1, 8], fall: 0 });
    const tokA2 = makeToken("tokA2", "ult-a2.png");
    const tokB2 = makeToken("tokB2", "ult-b2.png");
    renderer.gl = null;
    assert.equal(handleDioramaUltimateEffect({ token: tokA2, moveName: "第一招" }), true);
    assert.equal(handleDioramaUltimateEffect({ token: tokB2, moveName: "第二招" }), true);
    assert.equal(isUltimateStageActive(), true);
    const stateA2 = getActiveDioramaActionState("tokA2");
    stateA2.onFinish?.();
    assert.equal(isUltimateStageActive(), true, "前一个角色收招不得关闭后一个角色的舞台");

    // 5. 同一 Token 连续出招：上一招 play() 迟到兑现不得暂停下一招正在播放的视频
    renderer.gl = fakeGl;
    const tokCombo = {
      id: "tokCombo",
      name: "tokCombo",
      renderable: true,
      visible: true,
      center: { x: 500, y: 500 },
      document: {
        id: "tokCombo",
        flags: { [MODULE_ID]: { actionSprites: { version: 1, slots: { attack: { src: "atk-combo.webm", scale: 1 } } } } }
      }
    };
    layoutEntries.set("tokCombo", { t: { id: "tokCombo" }, base: [5, 1, 5], fall: 0 });
    assert.equal(handleDioramaActionEffect({ token: tokCombo, kind: "attack", moveName: "预热" }), true);
    const vidCombo = fakeVideos.at(-1);
    vidCombo.emit("loadeddata");
    stopDioramaActionSprites({ disposePool: false });

    let resolvePlay1 = null;
    vidCombo.play = () => new Promise(resolve => { vidCombo.paused = false; resolvePlay1 = resolve; });
    assert.equal(handleDioramaActionEffect({ token: tokCombo, kind: "attack", moveName: "第一击" }), true);

    let pauseCallsAfterSecond = 0;
    vidCombo.play = () => { vidCombo.paused = false; return Promise.resolve(); };
    vidCombo.pause = () => { vidCombo.paused = true; pauseCallsAfterSecond++; };
    assert.equal(handleDioramaActionEffect({ token: tokCombo, kind: "attack", moveName: "第二击" }), true);
    pauseCallsAfterSecond = 0;
    resolvePlay1?.();
    await Promise.resolve();
    assert.equal(vidCombo.paused, false, "第一击迟到的 play() 回调不得暂停第二击视频");
    assert.equal(pauseCallsAfterSecond, 0);
  } finally {
    stopUltimateStage({ restoreCamera: false });
    stopDioramaActionSprites({ disposePool: true });
    for (const [k, v] of Object.entries(prevState)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test("预热按当前楼层与可见范围筛选，跳过迷雾外与其他楼层 Token", () => {
  const scene = { id: "scene-warm", levels: new Map([["lv1", {}], ["lv2", {}]]) };
  const createdSrcs = [];
  const fakeGl = {
    TEXTURE_2D: 1, TEXTURE_WRAP_S: 2, TEXTURE_WRAP_T: 3, TEXTURE_MAG_FILTER: 4, TEXTURE_MIN_FILTER: 5,
    CLAMP_TO_EDGE: 6, NEAREST: 7, LINEAR: 8, LINEAR_MIPMAP_LINEAR: 9,
    UNPACK_FLIP_Y_WEBGL: 10, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 11, RGBA: 12, UNSIGNED_BYTE: 13,
    createTexture: () => ({}),
    bindTexture() {},
    texParameteri() {},
    pixelStorei() {},
    texImage2D() {},
    generateMipmap() {},
    deleteTexture() {}
  };
  const view = { renderer: { gl: fakeGl } };
  const makeToken = (id, level, visible, src) => ({
    id,
    renderable: true,
    visible,
    document: {
      id,
      level,
      hidden: false,
      flags: { [MODULE_ID]: { actionSprites: { version: 1, slots: { attack: { src, scale: 1 } } } } }
    }
  });
  const tokens = [
    makeToken("t-vis", "lv1", true, "vis.png"),
    makeToken("t-fog", "lv1", false, "fog.png"),
    makeToken("t-lv2", "lv2", true, "lv2.png")
  ];

  withMockEnv({
    document: {
      createElement: () => ({})
    },
    Image: class FakeImage {
      set src(v) { createdSrcs.push(v); }
    },
    canvas: { scene, level: { id: "lv1" }, tokens: { placeables: tokens } },
    game: { user: { isGM: false } }
  }, () => {
    try {
      const warmed = warmSceneActionSprites(view, { enabled: true });
      assert.equal(warmed, 1);
      assert.deepEqual(createdSrcs, ["vis.png"]);
    } finally {
      stopDioramaActionSprites({ disposePool: true });
    }
  });
});

test("Token 配置紧凑入口切换归属更新摘要且不冒泡触发 Rutz 改动标记，独立窗口可预览并持久化保存", async () => {
  const hooks = new Map();
  let rutzClickTouches = 0;
  const actorUpdates = [];
  const tokenUpdates = [];

  class FakeElement {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.attributes = new Map();
      this.dataset = {};
      this.className = "";
      this.children = [];
      this.parentElement = null;
      this.listeners = new Map();
      this.value = "";
      this.textContent = "";
      this.checked = false;
      this.disabled = false;
      this.hidden = false;
      this.isConnected = true;
      this.style = {
        props: new Map(),
        setProperty: (k, v) => this.style.props.set(k, v)
      };
      this.classList = {
        toggle: (cls, force) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          const shouldAdd = force === undefined ? !set.has(cls) : Boolean(force);
          if (shouldAdd) set.add(cls);
          else set.delete(cls);
          this.className = [...set].join(" ");
        },
        contains: cls => this.className.split(/\s+/).includes(cls)
      };
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
    replaceChildren(...nodes) {
      this.children = [];
      for (const n of nodes) if (n) this.appendChild(n);
    }
    contains(node) {
      if (node === this) return true;
      return this.children.some(c => c.contains?.(node));
    }
    remove() {
      if (!this.parentElement) return;
      this.parentElement.children = this.parentElement.children.filter(c => c !== this);
      this.parentElement = null;
    }
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${capture ? "cap" : "bub"}`;
      if (!this.listeners.has(key)) this.listeners.set(key, []);
      this.listeners.get(key).push(fn);
    }
    dispatchEvent(event) {
      event.target ??= this;
      let stopped = false;
      event.stopPropagation = () => { stopped = true; };
      event.preventDefault = () => {};
      const path = [];
      for (let cur = this; cur; cur = cur.parentElement) path.push(cur);
      for (const node of [...path].reverse()) {
        for (const fn of node.listeners.get(`${event.type}:cap`) ?? []) fn(event);
      }
      if (!event.bubbles) return;
      for (const node of path) {
        for (const fn of node.listeners.get(`${event.type}:bub`) ?? []) fn(event);
        if (stopped) break;
      }
    }
    closest(selector) {
      for (let cur = this; cur; cur = cur.parentElement) {
        if (selector === "form" && cur.tagName === "FORM") return cur;
        if (selector === "[data-target]" && cur.dataset?.target) return cur;
        if (selector === "[data-action-open]" && cur.dataset?.actionOpen) return cur;
        if (selector === "[data-action-open-slot]" && cur.dataset?.actionOpenSlot) return cur;
        if (selector === "[data-slot-card]" && cur.dataset?.slotCard) return cur;
        if (selector === "[data-slot-clear]" && cur.dataset?.slotClear) return cur;
        if (selector === "[data-slot-scale-reset]" && cur.dataset?.slotScaleReset) return cur;
        if (selector === "[data-act]" && cur.dataset?.act) return cur;
        if (selector === "[data-win-mode]" && cur.dataset?.winMode) return cur;
      }
      return null;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
    querySelectorAll(selector) {
      const out = [];
      const match = el => {
        if (selector.includes('[data-xjzl-action-sprites="1"]')) return el.getAttribute("data-xjzl-action-sprites") === "1";
        if (selector.includes("rdio-sprite-tab")) return el.className.includes("rdio-sprite-tab") && el.dataset.tab === "rdioSprite";
        if (selector.includes('data-target="actor"')) return el.dataset.target === "actor";
        if (selector.includes("spriteOwn")) return el.name === "flags.rutz-diorama.spriteOwn";
        if (selector === "[data-slot-card]") return Boolean(el.dataset?.slotCard);
        if (selector === "[data-win-mode]") return Boolean(el.dataset?.winMode);
        if (selector === "input, button") return el.tagName === "INPUT" || el.tagName === "BUTTON";
        if (selector === ".xjzl-as-shell") return el.className.includes("xjzl-as-shell");
        if (selector === "[data-preview-media] video") return el.tagName === "VIDEO" && Boolean(el.parentElement?.dataset?.previewMedia);
        if (selector === "[data-preview-media] img") return el.tagName === "IMG" && Boolean(el.parentElement?.dataset?.previewMedia);
        const m = selector.match(/^\[(data-[a-z-]+)(?:="([^"]+)")?\]$/);
        if (m) {
          const camel = m[1].slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          return m[2] === undefined ? el.dataset?.[camel] !== undefined : el.dataset?.[camel] === m[2];
        }
        return false;
      };
      const walk = node => {
        for (const c of node.children) {
          if (match(c)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    set innerHTML(html) {
      this._rawHtml = html;
      this.children = [];
      const openBtnMatch = html.match(/data-action-open="1"/);
      if (openBtnMatch) {
        const openBtn = new FakeElement("button");
        openBtn.dataset.actionOpen = "1";
        this.appendChild(openBtn);
        for (const m of html.matchAll(/data-action-open-slot="([a-z]+)"[^>]*>[\s\S]*?<span class="xjzl-as-pill__file">([^<]*)<\/span>/g)) {
          const pill = new FakeElement("button");
          pill.dataset.actionOpenSlot = m[1];
          pill.textContent = m[2];
          this.appendChild(pill);
        }
        return;
      }

      if (html.includes("xjzl-as-shell")) {
        const stage = new FakeElement("div");
        stage.dataset.previewStage = "1";
        const media = new FakeElement("div");
        media.dataset.previewMedia = "1";
        const meta = new FakeElement("span");
        meta.dataset.previewMeta = "1";
        const scalePill = new FakeElement("span");
        scalePill.dataset.previewScalePill = "1";
        const dirtyHint = new FakeElement("span");
        dirtyHint.dataset.dirtyHint = "1";
        dirtyHint.hidden = true;
        stage.appendChild(media);
        this.appendChild(stage);
        this.appendChild(meta);
        this.appendChild(scalePill);
        this.appendChild(dirtyHint);

        for (const m of html.matchAll(/data-win-mode="(actor|token)"/g)) {
          const btn = new FakeElement("button");
          btn.dataset.winMode = m[1];
          this.appendChild(btn);
        }
        for (const key of ["attack", "cast", "hit", "ultimate"]) {
          const card = new FakeElement("div");
          card.dataset.slotCard = key;
          const srcMatch = html.match(new RegExp(`value="([^"]*)"[^>]*data-slot-src="${key}"`));
          const scaleMatch = html.match(new RegExp(`value="([^"]*)"[^>]*data-slot-scale="${key}"`));
          const srcEl = new FakeElement("input");
          srcEl.dataset.slotSrc = key;
          srcEl.value = srcMatch?.[1] ?? "";
          const scaleEl = new FakeElement("input");
          scaleEl.dataset.slotScale = key;
          scaleEl.value = scaleMatch?.[1] ?? "1";
          const outEl = new FakeElement("output");
          outEl.dataset.slotScaleOut = key;
          const tagEl = new FakeElement("span");
          tagEl.dataset.slotTag = key;
          const clearBtn = new FakeElement("button");
          clearBtn.dataset.slotClear = key;
          card.appendChild(srcEl);
          card.appendChild(scaleEl);
          card.appendChild(outEl);
          card.appendChild(tagEl);
          card.appendChild(clearBtn);
          this.appendChild(card);
        }
        const saveBtn = new FakeElement("button");
        saveBtn.dataset.act = "save";
        this.appendChild(saveBtn);
      }
    }
  }

  class FakeApplicationV2 {
    constructor(opts = {}) {
      this.options = opts;
      this.element = new FakeElement("div");
      this.rendered = false;
    }
    async render() {
      const html = await this._renderHTML();
      this._replaceHTML(html, this.element);
      if (!this._firstRendered) {
        this._firstRendered = true;
        this._onFirstRender?.({}, {});
      }
      this.rendered = true;
      return this;
    }
    async close() {
      this.rendered = false;
      this.element.isConnected = false;
      return this;
    }
    bringToFront() {}
  }

  const form = new FakeElement("form");
  const rutzPanel = new FakeElement("div");
  rutzPanel.className = "tab rdio-sprite-tab";
  rutzPanel.dataset.tab = "rdioSprite";
  rutzPanel.addEventListener("click", ev => {
    if (!ev.target.closest?.("[data-target]")) rutzClickTouches++;
  });

  const ownBox = new FakeElement("input");
  ownBox.name = "flags.rutz-diorama.spriteOwn";
  ownBox.checked = false;
  const actorBtn = new FakeElement("button");
  actorBtn.dataset.target = "actor";
  const tokenBtn = new FakeElement("button");
  tokenBtn.dataset.target = "token";
  rutzPanel.appendChild(ownBox);
  rutzPanel.appendChild(actorBtn);
  rutzPanel.appendChild(tokenBtn);
  form.appendChild(rutzPanel);

  rutzPanel.addEventListener("click", ev => {
    const btn = ev.target.closest("[data-target]");
    if (btn) ownBox.checked = btn.dataset.target === "token";
  });

  const baseActor = {
    id: "actor-ui-1",
    name: "程遗青",
    isOwner: true,
    prototypeToken: {
      flags: {
        "rutz-diorama": { spriteShared: true },
        [MODULE_ID]: { actionSprites: { version: 1, slots: { attack: { src: "assets/%E5%89%91%E6%B0%94.webm", scale: 1 } } } }
      }
    },
    update(data) {
      actorUpdates.push(data);
      const next = data?.[`prototypeToken.flags.${MODULE_ID}.actionSprites`];
      if (next) baseActor.prototypeToken.flags[MODULE_ID].actionSprites = next;
      return Promise.resolve();
    }
  };
  const doc = {
    id: "token-ui-1",
    uuid: "Scene.1.Token.token-ui-1",
    name: "程遗青",
    documentName: "Token",
    actorId: "actor-ui-1",
    flags: {
      "rutz-diorama": { spriteOwn: false },
      [MODULE_ID]: { actionSprites: { version: 1, slots: { attack: { src: "token-atk.webm", scale: 1.2 } } } }
    },
    update(data) {
      tokenUpdates.push(data);
      const next = data?.[`flags.${MODULE_ID}.actionSprites`];
      if (next) doc.flags[MODULE_ID].actionSprites = next;
      return Promise.resolve();
    }
  };

  assert.equal(formatMediaBasename("assets/%E5%89%91%E6%B0%94.webm?v=1"), "剑气.webm");

  globalThis.HTMLElement ??= FakeElement;
  const prev = {
    HTMLElement: globalThis.HTMLElement,
    document: globalThis.document,
    foundry: globalThis.foundry,
    Hooks: globalThis.Hooks,
    game: globalThis.game
  };
  globalThis.HTMLElement = FakeElement;
  globalThis.document = { createElement: tag => new FakeElement(tag) };
  globalThis.foundry = { applications: { api: { ApplicationV2: FakeApplicationV2 } } };
  globalThis.Hooks = { on: (name, fn) => { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(fn); } };
  globalThis.game = {
    user: { isGM: true },
    actors: new Map([["actor-ui-1", baseActor]]),
    modules: { get: id => id === "rutz-diorama" ? { active: true } : null }
  };

  let app = null;
  try {
    installActionSpriteConfigTab();
    const renderCbs = hooks.get("renderTokenConfig") ?? [];
    for (const cb of renderCbs) cb({ document: doc }, form);

    const section = rutzPanel.querySelector('[data-xjzl-action-sprites="1"]');
    assert.ok(section);
    // 摘要条展示解码后的文件名，且点击入口按钮不会冒泡触发 Rutz 点击监听
    const atkPill = section.querySelector('[data-action-open-slot="attack"]');
    assert.equal(atkPill.textContent, "剑气.webm");

    atkPill.dispatchEvent({ type: "click", bubbles: true });
    assert.equal(rutzClickTouches, 0, "点击动作入口不得冒泡触发 Rutz 容器事件");

    await Promise.resolve();
    const context = resolveActionSpriteTargetContext({ document: doc });
    app = openActionSpriteConfigWindow({ context, initialMode: "actor", initialSlot: "attack" });
    await app.render();
    assert.ok(app && app.rendered);

    // 在独立窗口中编辑攻击动作与缩放并预览，然后保存到角色原型
    const srcEl = app.element.querySelector('[data-slot-src="attack"]');
    const scaleEl = app.element.querySelector('[data-slot-scale="attack"]');
    const stage = app.element.querySelector('[data-preview-stage="1"]');
    srcEl.value = "assets/slash-new.webm";
    srcEl.dispatchEvent({ type: "change", bubbles: true });
    scaleEl.value = "1.6";
    scaleEl.dispatchEvent({ type: "input", bubbles: true });
    assert.equal(stage.style.props.get("--xjzl-preview-scale"), "1.6");
    assert.equal(stage.style.props.get("--xjzl-asset-pct"), "88.00%");
    assert.ok(Number(stage.style.props.get("--xjzl-ref-zoom")) < 1);
    assert.ok(app.element.querySelector("[data-preview-media] video"));

    const saveBtn = app.element.querySelector('[data-act="save"]');
    saveBtn.dispatchEvent({ type: "click", bubbles: true });
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(actorUpdates.length, 1);
    assert.equal(actorUpdates[0][`prototypeToken.flags.${MODULE_ID}.actionSprites`].slots.attack.src, "assets/slash-new.webm");
    assert.equal(actorUpdates[0][`prototypeToken.flags.${MODULE_ID}.actionSprites`].slots.attack.scale, 1.6);
    assert.equal(tokenUpdates.length, 0, "处于角色共享模式保存时不得误写单 Token 覆盖");
    assert.equal(section.querySelector('[data-action-open-slot="attack"]').textContent, "slash-new.webm");

    // 切到“仅此 Token”：摘要立即刷新为 Token 自身原配置
    tokenBtn.dispatchEvent({ type: "click", bubbles: true });
    await Promise.resolve();
    assert.equal(section.querySelector('[data-action-open-slot="attack"]').textContent, "token-atk.webm");
  } finally {
    await app?.close?.();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test("审阅回归：优先使用 app.document 实际文档、未修改不写入空配置、保存锁定、选择器绑定原归属及键盘切槽刷新预览", async () => {
  const actorUpdates = [];
  let pendingResolve = null;
  const pickerCalls = [];

  class FakeEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.attributes = new Map();
      this.dataset = {};
      this.className = "";
      this.children = [];
      this.parentElement = null;
      this.listeners = new Map();
      this.value = "";
      this.textContent = "";
      this.disabled = false;
      this.hidden = false;
      this.isConnected = true;
      this.style = { props: new Map(), setProperty: (k, v) => this.style.props.set(k, v) };
      this.classList = {
        toggle: (cls, force) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          const shouldAdd = force === undefined ? !set.has(cls) : Boolean(force);
          if (shouldAdd) set.add(cls);
          else set.delete(cls);
          this.className = [...set].join(" ");
        },
        contains: cls => this.className.split(/\s+/).includes(cls)
      };
    }
    appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
    replaceChildren(...nodes) {
      this.children = [];
      for (const n of nodes) if (n) this.appendChild(n);
    }
    contains(node) { return node === this || this.children.some(c => c.contains?.(node)); }
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${capture ? "cap" : "bub"}`;
      if (!this.listeners.has(key)) this.listeners.set(key, []);
      this.listeners.get(key).push(fn);
    }
    dispatchEvent(event) {
      event.target ??= this;
      let stopped = false;
      event.stopPropagation = () => { stopped = true; };
      event.preventDefault = () => {};
      const path = [];
      for (let cur = this; cur; cur = cur.parentElement) path.push(cur);
      for (const node of [...path].reverse()) {
        for (const fn of node.listeners.get(`${event.type}:cap`) ?? []) fn(event);
      }
      if (!event.bubbles) return;
      for (const node of path) {
        for (const fn of node.listeners.get(`${event.type}:bub`) ?? []) fn(event);
        if (stopped) break;
      }
    }
    closest(selector) {
      for (let cur = this; cur; cur = cur.parentElement) {
        if (selector === "[data-slot-pick]" && cur.dataset?.slotPick) return cur;
        if (selector === "[data-slot-clear]" && cur.dataset?.slotClear) return cur;
        if (selector === "[data-win-mode]" && cur.dataset?.winMode) return cur;
        if (selector === "[data-act]" && cur.dataset?.act) return cur;
      }
      return null;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
    querySelectorAll(selector) {
      const out = [];
      const match = el => {
        if (selector === "input, button") return el.tagName === "INPUT" || el.tagName === "BUTTON";
        if (selector === ".xjzl-as-shell") return el.className.includes("xjzl-as-shell");
        if (selector === "[data-slot-card]") return Boolean(el.dataset?.slotCard);
        if (selector === "[data-win-mode]") return Boolean(el.dataset?.winMode);
        if (selector === "[data-preview-media] img") return el.tagName === "IMG" && Boolean(el.parentElement?.dataset?.previewMedia);
        const m = selector.match(/^\[(data-[a-z-]+)(?:="([^"]+)")?\]$/);
        if (m) {
          const camel = m[1].slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          return m[2] === undefined ? el.dataset?.[camel] !== undefined : el.dataset?.[camel] === m[2];
        }
        return false;
      };
      const walk = node => {
        for (const c of node.children) {
          if (match(c)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    set innerHTML(html) {
      this.children = [];
      if (!html.includes("xjzl-as-shell")) return;
      const shell = new FakeEl("div");
      shell.className = "xjzl-as-shell";
      const stage = new FakeEl("div");
      stage.dataset.previewStage = "1";
      const media = new FakeEl("div");
      media.dataset.previewMedia = "1";
      stage.appendChild(media);
      shell.appendChild(stage);
      for (const m of html.matchAll(/data-win-mode="(actor|token)"/g)) {
        const btn = new FakeEl("button");
        btn.dataset.winMode = m[1];
        shell.appendChild(btn);
      }
      for (const key of ["attack", "cast", "hit", "ultimate"]) {
        const card = new FakeEl("div");
        card.dataset.slotCard = key;
        const srcMatch = html.match(new RegExp(`value="([^"]*)"[^>]*data-slot-src="${key}"`));
        const scaleMatch = html.match(new RegExp(`value="([^"]*)"[^>]*data-slot-scale="${key}"`));
        const srcEl = new FakeEl("input");
        srcEl.dataset.slotSrc = key;
        srcEl.value = srcMatch?.[1] ?? "";
        const pickBtn = new FakeEl("button");
        pickBtn.dataset.slotPick = key;
        const scaleEl = new FakeEl("input");
        scaleEl.dataset.slotScale = key;
        scaleEl.value = scaleMatch?.[1] ?? "1";
        const clearBtn = new FakeEl("button");
        clearBtn.dataset.slotClear = key;
        card.appendChild(srcEl);
        card.appendChild(pickBtn);
        card.appendChild(scaleEl);
        card.appendChild(clearBtn);
        shell.appendChild(card);
      }
      const clearAllBtn = new FakeEl("button");
      clearAllBtn.dataset.act = "clear-all";
      shell.appendChild(clearAllBtn);
      const saveBtn = new FakeEl("button");
      saveBtn.dataset.act = "save";
      shell.appendChild(saveBtn);
      this.appendChild(shell);
    }
  }

  class FakeAppV2 {
    constructor() {
      this.element = new FakeEl("div");
      this.rendered = false;
    }
    async render() {
      const html = await this._renderHTML();
      this._replaceHTML(html, this.element);
      if (!this._firstRendered) {
        this._firstRendered = true;
        this._onFirstRender?.({}, {});
      }
      this.rendered = true;
      return this;
    }
    async close() { this.rendered = false; return this; }
    bringToFront() {}
  }

  class FakeFilePicker {
    constructor(opts) {
      this.opts = opts;
      pickerCalls.push(opts);
    }
    render() {}
  }

  const prev = {
    HTMLElement: globalThis.HTMLElement,
    document: globalThis.document,
    foundry: globalThis.foundry,
    FilePicker: globalThis.FilePicker,
    game: globalThis.game,
    ui: globalThis.ui
  };
  const infoMsgs = [];
  const errorMsgs = [];
  globalThis.HTMLElement = FakeEl;
  globalThis.document = { createElement: tag => new FakeEl(tag) };
  globalThis.foundry = { applications: { api: { ApplicationV2: FakeAppV2 } } };
  globalThis.FilePicker = FakeFilePicker;
  globalThis.ui = {
    notifications: {
      info: msg => infoMsgs.push(msg),
      error: msg => errorMsgs.push(msg)
    }
  };

  const baseActor = {
    id: "actor-rev-1",
    isOwner: true,
    prototypeToken: { flags: {} },
    update(data) {
      actorUpdates.push(data);
      return new Promise(resolve => { pendingResolve = resolve; });
    }
  };
  const realTokenDoc = {
    id: "real-token-id",
    uuid: "Scene.1.Token.real-token-id",
    name: "实机文档",
    documentName: "Token",
    actorId: "actor-rev-1",
    flags: { [MODULE_ID]: { actionSprites: { version: 1, slots: { cast: { src: "cast-stance.png", scale: 1.1 } } } } }
  };
  const previewCloneDoc = {
    id: null,
    name: "预览副本",
    documentName: "Token",
    actorId: "actor-rev-1",
    flags: {}
  };
  globalThis.game = {
    user: { isGM: true },
    actors: new Map([["actor-rev-1", baseActor]])
  };

  let app1 = null;
  let app2 = null;
  try {
    // 1. 优先取 app.document（真实文档），不取 app.token（预览副本）
    const ctx = resolveActionSpriteTargetContext({ document: realTokenDoc, token: previewCloneDoc });
    assert.equal(ctx.doc, realTokenDoc);

    // 2. 未编辑任何槽位直接点击保存：不得向原型写入显式空配置（否则破坏回退到单 Token）
    app1 = openActionSpriteConfigWindow({ context: ctx, initialMode: "actor" });
    await app1.render();
    app1.element.querySelector('[data-act="save"]').dispatchEvent({ type: "click", bubbles: true });
    await Promise.resolve();
    assert.equal(actorUpdates.length, 0);
    assert.equal(resolveActionSpritesForDoc(realTokenDoc, { gameActors: globalThis.game.actors }).slots.cast.src, "cast-stance.png");

    // 3. 键盘调整另一槽位（cast）的缩放时，预览区同步切换到 cast 的素材（cast-stance.png）
    app2 = openActionSpriteConfigWindow({ context: ctx, initialMode: "token", initialSlot: "attack" });
    await app2.render();
    const castScale = app2.element.querySelector('[data-slot-scale="cast"]');
    castScale.value = "1.4";
    castScale.dispatchEvent({ type: "input", bubbles: true });
    const previewImg = app2.element.querySelector("[data-preview-media] img");
    assert.ok(previewImg && previewImg.src === "cast-stance.png", "切到另一槽位调缩放时必须刷新完整预览");

    // 4. 在 actor 模式打开文件选择器后切换到 token 模式再完成选图：路径仍写入打开时的 actor 模式
    app2.element.querySelector('[data-win-mode="actor"]').dispatchEvent({ type: "click", bubbles: true });
    app2.element.querySelector('[data-slot-pick="attack"]').dispatchEvent({ type: "click", bubbles: true });
    assert.equal(pickerCalls.length, 1);
    app2.element.querySelector('[data-win-mode="token"]').dispatchEvent({ type: "click", bubbles: true });
    pickerCalls[0].callback("assets/actor-picked.png");
    assert.equal(app2.drafts.actor.slots.attack.src, "assets/actor-picked.png");
    assert.equal(app2.drafts.token.slots.attack.src, "");

    // 5. 保存期间锁定编辑：异步保存未完成前新修改不得生效
    app2.element.querySelector('[data-act="save"]').dispatchEvent({ type: "click", bubbles: true });
    assert.equal(app2.saving, true);
    assert.equal(app2.element.querySelector('[data-slot-src="cast"]').disabled, true);
    app2.element.querySelector('[data-slot-src="cast"]').value = "should-ignore.png";
    app2.element.querySelector('[data-slot-src="cast"]').dispatchEvent({ type: "input", bubbles: true });
    assert.equal(app2.drafts.token.slots.cast.src, "cast-stance.png");

    pendingResolve?.();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(actorUpdates.length, 1);
    assert.equal(actorUpdates[0][`prototypeToken.flags.${MODULE_ID}.actionSprites`].slots.attack.src, "assets/actor-picked.png");

    // 6. 原型配置窗：保存后留在配置页重新打开动作窗口，应从 Actor 当前 prototypeToken 读出最新值而非旧快照
    const staleProtoSnapshot = {
      documentName: "PrototypeToken",
      name: "快照原型",
      parent: null,
      flags: {}
    };
    const protoUpdates = [];
    const liveProtoActor = {
      id: "actor-proto-live",
      name: "快照原型",
      isOwner: true,
      prototypeToken: {
        documentName: "PrototypeToken",
        flags: {}
      },
      update(data) {
        protoUpdates.push(data);
        const next = data?.[`prototypeToken.flags.${MODULE_ID}.actionSprites`];
        if (next) liveProtoActor.prototypeToken.flags[MODULE_ID] = { actionSprites: next };
        return Promise.resolve();
      }
    };
    staleProtoSnapshot.parent = liveProtoActor;
    const protoCtx = resolveActionSpriteTargetContext({ document: staleProtoSnapshot });

    // 未配置原型上主动点击「全部清空」再保存：应显式写入空配置，保留主动清空覆盖回退的能力
    const protoAppClear = openActionSpriteConfigWindow({ context: protoCtx, initialMode: "proto" });
    await protoAppClear.render();
    protoAppClear.element.querySelector('[data-act="clear-all"]').dispatchEvent({ type: "click", bubbles: true });
    protoAppClear.element.querySelector('[data-act="save"]').dispatchEvent({ type: "click", bubbles: true });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(protoUpdates.length, 1);
    assert.deepEqual(protoUpdates[0][`prototypeToken.flags.${MODULE_ID}.actionSprites`], createEmptyActionSprites());

    // 再次保存一条新攻击动作，然后留在原型配置页重新打开（同一 protoCtx，staleProtoSnapshot 仍为空）
    const protoAppEdit = openActionSpriteConfigWindow({ context: protoCtx, initialMode: "proto", initialSlot: "attack" });
    await protoAppEdit.render();
    protoAppEdit.element.querySelector('[data-slot-src="attack"]').value = "assets/proto-atk-v2.webm";
    protoAppEdit.element.querySelector('[data-slot-src="attack"]').dispatchEvent({ type: "change", bubbles: true });
    protoAppEdit.element.querySelector('[data-act="save"]').dispatchEvent({ type: "click", bubbles: true });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(readActionSpritesForMode(protoCtx, "proto").slots.attack.src, "assets/proto-atk-v2.webm");

    const protoAppReopen = openActionSpriteConfigWindow({ context: protoCtx, initialMode: "proto" });
    await protoAppReopen.render();
    assert.equal(protoAppReopen.element.querySelector('[data-slot-src="attack"]').value, "assets/proto-atk-v2.webm");

    // 7. 当 update 返回 undefined 且存储值与提交一致（Foundry 无 diff）：应正常保存完成并关闭
    infoMsgs.length = 0;
    errorMsgs.length = 0;
    liveProtoActor.update = () => Promise.resolve(undefined);
    protoAppReopen.element.querySelector('[data-slot-src="attack"]').value = "assets/proto-atk-v2.webm";
    protoAppReopen.element.querySelector('[data-slot-src="attack"]').dispatchEvent({ type: "change", bubbles: true });
    protoAppReopen.element.querySelector('[data-act="save"]').dispatchEvent({ type: "click", bubbles: true });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(protoAppReopen.rendered, false);
    assert.equal(infoMsgs.length, 1);
    assert.equal(errorMsgs.length, 0);

    // 8. 当 Foundry 钩子取消更新（update 返回 undefined 且实际存储未变）：应保留窗口与草稿并提示失败
    infoMsgs.length = 0;
    errorMsgs.length = 0;
    const blockedApp = openActionSpriteConfigWindow({ context: protoCtx, initialMode: "proto", initialSlot: "attack" });
    await blockedApp.render();
    blockedApp.element.querySelector('[data-slot-src="attack"]').value = "assets/blocked-change.webm";
    blockedApp.element.querySelector('[data-slot-src="attack"]').dispatchEvent({ type: "change", bubbles: true });
    blockedApp.element.querySelector('[data-act="save"]').dispatchEvent({ type: "click", bubbles: true });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(blockedApp.rendered, true, "取消更新时窗口不得关闭");
    assert.equal(blockedApp.saving, false, "取消更新后应解锁编辑");
    assert.equal(blockedApp.dirtyByMode.proto, true, "取消更新后应保留未保存标记");
    assert.equal(blockedApp.drafts.proto.slots.attack.src, "assets/blocked-change.webm");
    assert.equal(infoMsgs.length, 0);
    assert.equal(errorMsgs.length, 1);
    await blockedApp.close();
  } finally {
    pendingResolve?.();
    await app1?.close?.();
    await app2?.close?.();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test("模组先于 Rutz 收到 renderTokenConfig 时等待本轮钩子挂入标签页，且仅此 Token 初值不误填原型素材", async () => {
  const hooks = new Map();
  class FakeEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.attributes = new Map();
      this.dataset = {};
      this.className = "";
      this.children = [];
      this.parentElement = null;
      this.listeners = new Map();
      this.value = "";
      this.textContent = "";
      this.checked = false;
      this.disabled = false;
      this.isConnected = true;
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
    remove() {
      if (!this.parentElement) return;
      this.parentElement.children = this.parentElement.children.filter(c => c !== this);
      this.parentElement = null;
    }
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${capture ? "cap" : "bub"}`;
      if (!this.listeners.has(key)) this.listeners.set(key, []);
      this.listeners.get(key).push(fn);
    }
    dispatchEvent(event) {
      event.target ??= this;
      let stopped = false;
      event.stopPropagation = () => { stopped = true; };
      event.preventDefault = () => {};
      const path = [];
      for (let cur = this; cur; cur = cur.parentElement) path.push(cur);
      for (const node of [...path].reverse()) {
        for (const fn of node.listeners.get(`${event.type}:cap`) ?? []) fn(event);
      }
      if (!event.bubbles) return;
      for (const node of path) {
        for (const fn of node.listeners.get(`${event.type}:bub`) ?? []) fn(event);
        if (stopped) break;
      }
    }
    closest(selector) {
      for (let cur = this; cur; cur = cur.parentElement) {
        if (selector === "form" && cur.tagName === "FORM") return cur;
      }
      return null;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
    querySelectorAll(selector) {
      const out = [];
      const match = el => {
        if (selector.includes('[data-xjzl-action-sprites="1"]')) return el.getAttribute("data-xjzl-action-sprites") === "1";
        if (selector.includes("rdio-sprite-tab")) return el.className.includes("rdio-sprite-tab") && el.dataset.tab === "rdioSprite";
        if (selector.includes("spriteOwn")) return el.name === "flags.rutz-diorama.spriteOwn";
        const m = selector.match(/^\[(data-[a-z-]+)="([^"]+)"\]$/);
        if (m) {
          const camel = m[1].slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          return el.dataset?.[camel] === m[2];
        }
        return false;
      };
      const walk = node => {
        for (const c of node.children) {
          if (match(c)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    set innerHTML(html) {
      this.children = [];
      for (const m of html.matchAll(/data-action-open-slot="([a-z]+)"[^>]*>[\s\S]*?<span class="xjzl-as-pill__file">([^<]*)<\/span>/g)) {
        const pill = new FakeEl("button");
        pill.dataset.actionOpenSlot = m[1];
        pill.textContent = m[2];
        this.appendChild(pill);
      }
    }
  }

  const form = new FakeEl("form");
  const baseActor = {
    prototypeToken: {
      flags: {
        "rutz-diorama": { spriteShared: true },
        [MODULE_ID]: { actionSprites: { version: 1, slots: { attack: { src: "proto-only.webm", scale: 1.3 } } } }
      }
    }
  };
  const doc = {
    documentName: "Token",
    actorId: "actor-order-1",
    flags: {}
  };

  const prev = {
    HTMLElement: globalThis.HTMLElement,
    document: globalThis.document,
    Hooks: globalThis.Hooks,
    game: globalThis.game
  };
  globalThis.HTMLElement = FakeEl;
  globalThis.document = { createElement: tag => new FakeEl(tag) };
  globalThis.Hooks = { on: (name, fn) => { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(fn); } };
  globalThis.game = {
    actors: new Map([["actor-order-1", baseActor]]),
    modules: { get: id => id === "rutz-diorama" ? { active: true } : null }
  };

  try {
    // 模拟本模组先注册：第一次执行时 Rutz 尚未挂载 .rdio-sprite-tab
    const spriteCfg = await import(`../scripts/diorama/diorama-sprite-config.mjs?hook-order-test`);
    spriteCfg.installActionSpriteConfigTab();
    const cb = hooks.get("renderTokenConfig").at(-1);
    cb({ document: doc }, form);

    // 同步阶段未找到 Rutz 标签页，不应提前挂载到外部降级区
    assert.equal(form.querySelector('[data-xjzl-action-sprites="1"]'), null);

    // 模拟同轮后续 Rutz Hook 挂载 .rdio-sprite-tab，且默认归属为「仅此 Token」（spriteOwn.checked = true）
    const rutzPanel = new FakeEl("div");
    rutzPanel.className = "tab rdio-sprite-tab";
    rutzPanel.dataset.tab = "rdioSprite";
    const ownBox = new FakeEl("input");
    ownBox.name = "flags.rutz-diorama.spriteOwn";
    ownBox.checked = true;
    rutzPanel.appendChild(ownBox);
    form.appendChild(rutzPanel);

    // 等待本轮微任务执行挂载
    await Promise.resolve();
    const mounted = rutzPanel.querySelector('[data-xjzl-action-sprites="1"]');
    assert.ok(mounted, "Rutz 随后挂载标签页后，动作入口应直接挂入其内部");
    assert.equal(mounted.querySelector('[data-action-open-slot="attack"]').textContent, "未设置", "仅此 Token 初值不得误填原型共享素材");
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test("配置窗口关闭后才释放预览视频", async () => {
  const src = "assets/test-atk.webm";
  const video = {
    src,
    paused: false,
    reloaded: false,
    pause() { this.paused = true; },
    removeAttribute(name) {
      assert.equal(name, "src");
      this.src = "";
    },
    load() { this.reloaded = true; }
  };
  let finishClose;
  const closing = new Promise(resolve => { finishClose = resolve; });

  class AnimatedApplication {
    element = {
      querySelector: selector => selector === "[data-preview-media] video" ? video : null
    };

    render() {}

    async close() {
      await closing;
      this.element = null;
      return this;
    }
  }

  const previousFoundry = globalThis.foundry;
  globalThis.foundry = { applications: { api: { ApplicationV2: AnimatedApplication } } };
  try {
    const doc = { uuid: "Scene.1.Token.tok-close-anim", documentName: "Token" };
    const context = resolveActionSpriteTargetContext({ document: doc });
    const app = openActionSpriteConfigWindow({ context });

    const closePromise = app.close();
    assert.equal(video.paused, true);
    assert.equal(video.src, src);
    assert.equal(video.reloaded, false);

    finishClose();
    assert.equal(await closePromise, app);
    assert.equal(app.element, null);
    assert.equal(video.src, "");
    assert.equal(video.reloaded, true);
  } finally {
    finishClose();
    if (previousFoundry === undefined) delete globalThis.foundry;
    else globalThis.foundry = previousFoundry;
  }
});

test("动作配置窗口的尺寸上限允许 Foundry 通过行内样式覆盖", () => {
  const css = readFileSync(new URL("../styles/diorama-action-sprites.css", import.meta.url), "utf8");
  const rule = css.match(/\.application\.xjzl-action-sprites-window\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(rule, /max-width\s*:[^;!]+;/);
  assert.match(rule, /max-height\s*:[^;!]+;/);
});

test("新增字段规范化：裁剪起止倒挂归零、倍速/时长/雪碧图边界与 UV 计算", () => {
  assert.equal(clampActionTime(-1), 0);
  assert.equal(clampActionTime(120), ACTION_TIME_MAX);
  assert.equal(clampActionRate(0.05), ACTION_RATE_MIN);
  assert.equal(clampActionRate(10), ACTION_RATE_MAX);
  assert.equal(clampActionDuration(0), 0);
  assert.equal(clampActionDuration(50), ACTION_DURATION_MIN);
  assert.equal(clampActionDuration(50000), ACTION_DURATION_MAX);
  assert.equal(clampSheetGrid(0), 1);
  assert.equal(clampSheetGrid(99), ACTION_SHEET_GRID_MAX);
  assert.equal(clampSheetFps(0), DEFAULT_SHEET_FPS);
  assert.equal(clampSheetFps(120), ACTION_SHEET_FPS_MAX);

  // end <= start 归零；frames >= cols*rows 归零（代表全部格）
  const slotA = normalizeActionSlot({
    src: "atk.webm",
    start: 1.5,
    end: 1.2,
    rate: 2.5,
    duration: 350,
    cols: 4,
    rows: 2,
    frames: 8,
    fps: 15
  });
  assert.equal(slotA.start, 1.5);
  assert.equal(slotA.end, 0);
  assert.equal(slotA.rate, 2.5);
  assert.equal(slotA.duration, 350);
  assert.equal(slotA.frames, 0);
  assert.equal(isSpriteSheetSlot(slotA), false, "视频槽位即使配了 cols/rows 也不应被视为雪碧图");

  const sheetSlot = normalizeActionSlot({ src: "hit-sheet.webp", cols: 3, rows: 2, frames: 5, fps: 10 });
  assert.equal(isSpriteSheetSlot(sheetSlot), true);
  assert.deepEqual(resolveSpriteSheetMetrics(sheetSlot), {
    isSheet: true,
    cols: 3,
    rows: 2,
    totalCells: 6,
    frameCount: 5,
    fps: 10,
    durationMs: 500
  });
  assert.deepEqual(computeSpriteSheetFrameUv(0, 3, 2), [0, 0, 1 / 3, 0.5]);
  assert.deepEqual(computeSpriteSheetFrameUv(4, 3, 2), [1 / 3, 0.5, 2 / 3, 1]);
  // 真实纹理尺寸下带半像素防渗色内缩
  const insetUv = computeSpriteSheetFrameUv(1, 4, 2, 1024, 512);
  assert.ok(insetUv[0] > 0.25 && insetUv[2] < 0.5);
  assert.ok(insetUv[1] > 0 && insetUv[3] < 0.5);

  // 裁剪区间与倍速换算
  const timing = computeVideoClipTiming(4, { start: 0.2, end: 1.4, rate: 2 });
  assert.equal(timing.effectiveStart, 0.2);
  assert.equal(timing.effectiveEnd, 1.4);
  assert.equal(timing.hasCustomEnd, true);
  assert.ok(Math.abs(timing.wallSec - 0.6) < 1e-6);
  assert.equal(computeVideoFallbackTimeoutMs(4, "attack", { start: 0.2, end: 1.4, rate: 2 }), 850);
  assert.equal(computeVideoFallbackTimeoutMs(4, "attack"), 4250);

  // 静态图自定义时长
  assert.equal(resolveStaticImageDurationMs("hit", { duration: 350 }), 350);
  assert.equal(resolveStaticImageDurationMs("hit", { duration: 0 }), 480);
});

test("视频起止裁剪与倍速播放：预热停驻起点、到点截断切回待机、绝招时长同步与雪碧图帧切换", async () => {
  const createdVideos = [];
  const createdImgs = [];
  const texParams = [];
  const genMipmapCalls = [];
  const fakeGl = {
    TEXTURE_2D: 1, TEXTURE_WRAP_S: 2, TEXTURE_WRAP_T: 3, TEXTURE_MAG_FILTER: 4, TEXTURE_MIN_FILTER: 5,
    CLAMP_TO_EDGE: 6, NEAREST: 7, LINEAR: 8, LINEAR_MIPMAP_LINEAR: 9,
    UNPACK_FLIP_Y_WEBGL: 10, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 11, RGBA: 12, UNSIGNED_BYTE: 13,
    createTexture: () => ({ id: `tex-${texParams.length}` }),
    bindTexture() {},
    texParameteri(_t, pname, param) { texParams.push([pname, param]); },
    pixelStorei() {},
    texImage2D() {},
    generateMipmap() { genMipmapCalls.push(1); },
    deleteTexture() {}
  };
  const layoutEntries = new Map();
  const renderer = {
    gl: fakeGl,
    cam: { pitch: 34, yaw: 45, zoom: 8, right: [1, 0, 0] },
    camTarget: { x: 10, z: 10, zoom: 8 },
    camLock: null,
    topDown: false,
    flatTokens: false,
    version: 1,
    _clampTarget() {},
    _layout: [],
    _layoutOf: id => layoutEntries.get(id) ?? null
  };
  const view = {
    sceneId: "scene-clip-sheet",
    _historyKey: "scene-clip-sheet|",
    _wakeAt: 0,
    renderer,
    root: { querySelectorAll: () => [], appendChild() {} },
    canvas: { addEventListener() {}, removeEventListener() {} }
  };

  const atkToken = {
    id: "tok-trim",
    name: "裁切剑客",
    renderable: true,
    visible: true,
    center: { x: 200, y: 200 },
    document: {
      id: "tok-trim",
      flags: {
        [MODULE_ID]: {
          actionSprites: {
            version: 1,
            slots: {
              attack: { src: "atk-4s.webm", scale: 1, start: 0.4, end: 1.6, rate: 2 },
              hit: { src: "hit-static.png", scale: 1, duration: 320 },
              cast: { src: "cast-sheet.webp", scale: 1, cols: 4, rows: 2, frames: 6, fps: 12 },
              ultimate: { src: "ult-4s.webm", scale: 1, start: 0.5, end: 2.5, rate: 2 }
            }
          }
        }
      }
    }
  };
  const targetToken = { id: "tok-foe", center: { x: 400, y: 200 }, document: { id: "tok-foe" } };
  layoutEntries.set("tok-trim", { t: { id: "tok-trim", facing: 1 }, base: [2, 1, 2], w: 1, h: 1.6, hDraw: 1.6, fall: 0, flip: 1 });
  renderer._layout = [...layoutEntries.values()];

  const fakeDoc = {
    createElement(tag) {
      if (tag === "video") {
        const listeners = new Map();
        const v = {
          videoWidth: 512,
          videoHeight: 512,
          duration: 4,
          currentTime: 0,
          playbackRate: 1,
          readyState: 4,
          paused: true,
          addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
          },
          emit(type) {
            for (const fn of listeners.get(type) ?? []) fn();
          },
          pause() { this.paused = true; },
          play() { this.paused = false; return Promise.resolve(); },
          removeAttribute() {},
          load() {}
        };
        createdVideos.push(v);
        return v;
      }
      return { className: "", style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, append() {}, remove() {} };
    }
  };
  class FakeImg {
    set src(v) {
      this._src = v;
      createdImgs.push(this);
    }
    get src() { return this._src; }
  }

  const prev = {
    document: globalThis.document,
    Image: globalThis.Image,
    canvas: globalThis.canvas,
    game: globalThis.game
  };
  globalThis.document = fakeDoc;
  globalThis.Image = FakeImg;
  globalThis.canvas = { ready: true, scene: { id: "scene-clip-sheet" }, regions: [], tokens: { placeables: [atkToken] } };
  globalThis.game = {
    user: { isGM: true },
    modules: { get: id => id === "rutz-diorama" ? { active: true, version: "3.0.0", api: { isOpen: true, view } } : null },
    settings: { settings: new Map([[`${MODULE_ID}.dioramaActionSprites`, {}]]), get: () => true }
  };

  try {
    // 1. 预热阶段：视频加载完应停在 start=0.4；雪碧图应禁用 mipmap (LINEAR)；普通静态图保留 mipmap
    assert.equal(warmSceneActionSprites(view, { enabled: true }), 4);
    const atkVideo = createdVideos.find(v => String(v.src).includes("atk-4s"));
    const ultVideo = createdVideos.find(v => String(v.src).includes("ult-4s"));
    atkVideo.emit("loadeddata");
    assert.equal(atkVideo.currentTime, 0.4, "预热完攻击视频应停驻在 start 起点");

    const sheetImg = createdImgs.find(im => im.src === "cast-sheet.webp");
    sheetImg.naturalWidth = 1024;
    sheetImg.naturalHeight = 512;
    const mipBeforeSheet = genMipmapCalls.length;
    sheetImg.onload();
    assert.equal(genMipmapCalls.length, mipBeforeSheet, "雪碧图不得生成 mipmap");
    assert.ok(texParams.some(([k, v]) => k === fakeGl.TEXTURE_MIN_FILTER && v === fakeGl.LINEAR));

    const staticImg = createdImgs.find(im => im.src === "hit-static.png");
    staticImg.naturalWidth = 512;
    staticImg.naturalHeight = 512;
    const mipBeforeStatic = genMipmapCalls.length;
    staticImg.onload();
    assert.equal(genMipmapCalls.length, mipBeforeStatic + 1, "普通静态图应继续生成 mipmap");

    // 2. 触发裁剪+倍速攻击视频：应从 0.4 起播、rate=2，并在到达 1.6s 时立刻切回待机并复位回 0.4s
    const atkRes = triggerDioramaAction({
      view,
      token: atkToken,
      targetTokens: [targetToken],
      slot: "attack",
      now: 1000
    });
    assert.equal(atkRes.started, true);
    assert.equal(atkRes.duration, 850);
    assert.equal(atkVideo.playbackRate, 2);
    assert.equal(atkVideo.currentTime, 0.4);

    atkVideo.currentTime = 1.61;
    const layoutClipEnd = [{ t: { id: "tok-trim", facing: 1 }, base: [2, 1, 2], w: 1, h: 1.6, hDraw: 1.6, fall: 0, flip: 1 }];
    applyActionSpritesToStandeeLayout(renderer, layoutClipEnd, renderer.cam, 1605);
    assert.equal(getActiveDioramaActionState("tok-trim"), null, "到达裁剪终点时必须立刻终止动作");
    assert.equal(atkVideo.currentTime, 0.4, "动作结束后视频应复位到配置起点");

    // 3. 触发雪碧图：按帧推进 UV，用单帧宽高比计算立牌宽，且不叠加静态图前冲
    const castRes = triggerDioramaAction({
      view,
      token: atkToken,
      slot: "cast",
      now: 2000
    });
    assert.equal(castRes.started, true);
    assert.equal(castRes.duration, 500);
    const layoutF0 = [{ t: { id: "tok-trim", facing: 1 }, base: [2, 1, 2], w: 1, h: 1.6, hDraw: 1.6, fall: 0, flip: 1 }];
    applyActionSpritesToStandeeLayout(renderer, layoutF0, renderer.cam, 2000);
    // 单帧 256x256 (1:1)，锁身高 1.6 => w=1.6
    assert.equal(layoutF0[0].w, 1.6);
    assert.equal(layoutF0[0].base[1], 1, "雪碧图不得误叠加静态图悬浮位移");
    assert.ok(layoutF0[0].uv[0] > 0 && layoutF0[0].uv[2] < 0.25 && layoutF0[0].uv[3] < 0.5);

    const layoutF5 = [{ t: { id: "tok-trim", facing: 1 }, base: [2, 1, 2], w: 1, h: 1.6, hDraw: 1.6, fall: 0, flip: 1 }];
    applyActionSpritesToStandeeLayout(renderer, layoutF5, renderer.cam, 2450); // 第 5 帧 (idx=5 -> col=1, row=1)
    assert.ok(layoutF5[0].uv[0] > 0.25 && layoutF5[0].uv[2] < 0.5);
    assert.ok(layoutF5[0].uv[1] > 0.5 && layoutF5[0].uv[3] < 1);
    stopDioramaActionSprites({ disposePool: false });

    // 4. 静态受击图自定义时长 320ms
    const hitRes = triggerDioramaAction({ view, token: atkToken, slot: "hit", now: 3000 });
    assert.equal(hitRes.duration, 320);
    assert.equal(hasActiveDioramaActionSprites(3319), true);
    assert.equal(hasActiveDioramaActionSprites(3320), false);

    // 5. 绝招首次加载带裁剪与倍速（0.5~2.5s @ 2x => 1s+250ms=1250ms）：应同步缩短舞台时长
    const ultPromise = handleDioramaUltimateEffect({ token: atkToken, moveName: "疾风斩" });
    ultVideo.emit("loadeddata");
    assert.equal(await ultPromise, true);
    assert.equal(getActiveDioramaActionState("tok-trim")?.duration, 1250);
  } finally {
    stopUltimateStage({ restoreCamera: false });
    stopDioramaActionSprites({ disposePool: true });
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test("配置窗口新参数编辑与保存：视频裁剪倍速、雪碧图切换、静态图时长及关闭清理循环", async () => {
  const actorUpdates = [];
  let rafSeq = 0;
  const cancelledRafs = new Set();

  class ParamEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.dataset = {};
      this.className = "";
      this.children = [];
      this.parentElement = null;
      this.listeners = new Map();
      this.value = "";
      this.textContent = "";
      this.hidden = false;
      this.disabled = false;
      this.isConnected = true;
      this.style = { props: new Map(), setProperty: (k, v) => this.style.props.set(k, v) };
      this.classList = {
        toggle: (cls, force) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          const shouldAdd = force === undefined ? !set.has(cls) : Boolean(force);
          if (shouldAdd) set.add(cls);
          else set.delete(cls);
          this.className = [...set].join(" ");
        },
        contains: cls => this.className.split(/\s+/).includes(cls)
      };
    }
    appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
    replaceChildren(...nodes) {
      this.children = [];
      for (const n of nodes) if (n) this.appendChild(n);
    }
    contains(node) { return node === this || this.children.some(c => c.contains?.(node)); }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(event) {
      event.target ??= this;
      let stopped = false;
      event.stopPropagation = () => { stopped = true; };
      event.preventDefault = () => {};
      for (let cur = this; cur; cur = cur.parentElement) {
        for (const fn of cur.listeners.get(event.type) ?? []) fn(event);
        if (stopped || !event.bubbles) break;
      }
    }
    closest(selector) {
      for (let cur = this; cur; cur = cur.parentElement) {
        if (selector === "[data-param-act]" && cur.dataset?.paramAct) return cur;
        if (selector === "[data-slot-card]" && cur.dataset?.slotCard) return cur;
        if (selector === "[data-act]" && cur.dataset?.act) return cur;
        if (selector === "[data-preview-toggle-play]" && cur.dataset?.previewTogglePlay) return cur;
      }
      return null;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
    querySelectorAll(selector) {
      const out = [];
      const match = el => {
        if (selector === "input, button") return el.tagName === "INPUT" || el.tagName === "BUTTON";
        if (selector === ".xjzl-as-shell") return el.className.includes("xjzl-as-shell");
        if (selector === "[data-slot-card]") return Boolean(el.dataset?.slotCard);
        if (selector === "[data-preview-media] video") return el.tagName === "VIDEO" && Boolean(el.parentElement?.dataset?.previewMedia);
        const m = selector.match(/^\[(data-[a-z-]+)(?:="([^"]+)")?\]$/);
        if (m) {
          const camel = m[1].slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          return m[2] === undefined ? el.dataset?.[camel] !== undefined : el.dataset?.[camel] === m[2];
        }
        return false;
      };
      const walk = node => {
        for (const c of node.children) {
          if (match(c)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    set innerHTML(html) {
      this._rawHtml = html;
      this.children = [];
      if (html.includes("xjzl-as-shell")) {
        const shell = new ParamEl("div");
        shell.className = "xjzl-as-shell";
        const stage = new ParamEl("div");
        stage.dataset.previewStage = "1";
        const media = new ParamEl("div");
        media.dataset.previewMedia = "1";
        stage.appendChild(media);
        shell.appendChild(stage);
        const params = new ParamEl("div");
        params.dataset.previewParams = "1";
        shell.appendChild(params);
        for (const attr of ["previewTogglePlay", "previewReplay", "previewLoop", "previewTime", "previewScalePill", "dirtyHint"]) {
          const el = new ParamEl("span");
          el.dataset[attr] = "1";
          shell.appendChild(el);
        }
        for (const key of ["attack", "cast", "hit", "ultimate"]) {
          const card = new ParamEl("div");
          card.dataset.slotCard = key;
          const srcEl = new ParamEl("input");
          srcEl.dataset.slotSrc = key;
          const srcM = html.match(new RegExp(`value="([^"]*)"[^>]*data-slot-src="${key}"`));
          srcEl.value = srcM?.[1] ?? "";
          const tagEl = new ParamEl("span");
          tagEl.dataset.slotTag = key;
          const summaryEl = new ParamEl("span");
          summaryEl.dataset.slotSummary = key;
          card.appendChild(srcEl);
          card.appendChild(tagEl);
          card.appendChild(summaryEl);
          shell.appendChild(card);
        }
        const saveBtn = new ParamEl("button");
        saveBtn.dataset.act = "save";
        shell.appendChild(saveBtn);
        this.appendChild(shell);
        return;
      }
      if (html.includes("data-param=")) {
        for (const m of html.matchAll(/data-param="([a-z]+)"/g)) {
          const inp = new ParamEl("input");
          inp.dataset.param = m[1];
          const valM = html.match(new RegExp(`value="([^"]*)"[^>]*data-param="${m[1]}"`));
          inp.value = valM?.[1] ?? "";
          this.appendChild(inp);
        }
        for (const m of html.matchAll(/data-param-act="([a-z-]+)"/g)) {
          const btn = new ParamEl("button");
          btn.dataset.paramAct = m[1];
          this.appendChild(btn);
        }
        const badge = new ParamEl("span");
        badge.dataset.paramDurationBadge = "1";
        this.appendChild(badge);
        const rateOut = new ParamEl("output");
        rateOut.dataset.paramRateOut = "1";
        this.appendChild(rateOut);
      }
    }
  }

  class FakeApp {
    constructor() { this.element = new ParamEl("div"); this.rendered = false; }
    async render() {
      const html = await this._renderHTML();
      this._replaceHTML(html, this.element);
      if (!this._firstRendered) {
        this._firstRendered = true;
        this._onFirstRender?.({}, {});
      }
      this.rendered = true;
      return this;
    }
    async close() { this.rendered = false; return this; }
    bringToFront() {}
  }

  const prev = {
    HTMLElement: globalThis.HTMLElement,
    document: globalThis.document,
    foundry: globalThis.foundry,
    game: globalThis.game,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame
  };
  globalThis.HTMLElement = ParamEl;
  globalThis.document = {
    createElement(tag) {
      const el = new ParamEl(tag);
      if (tag === "video") {
        el.duration = 4;
        el.currentTime = 0;
        el.playbackRate = 1;
        el.paused = true;
        el.pause = () => { el.paused = true; };
        el.play = () => { el.paused = false; return Promise.resolve(); };
        el.removeAttribute = () => {};
        el.load = () => {};
      }
      return el;
    }
  };
  globalThis.foundry = { applications: { api: { ApplicationV2: FakeApp } } };
  globalThis.requestAnimationFrame = () => ++rafSeq;
  globalThis.cancelAnimationFrame = id => cancelledRafs.add(id);

  const actor = {
    id: "actor-param-1",
    isOwner: true,
    prototypeToken: {
      documentName: "PrototypeToken",
      flags: {
        "rutz-diorama": { spriteShared: true },
        [MODULE_ID]: {
          actionSprites: {
            version: 1,
            slots: {
              attack: { src: "atk-4s.webm", scale: 1 },
              hit: { src: "hit.png", scale: 1 }
            }
          }
        }
      }
    },
    update(data) {
      actorUpdates.push(data);
      const next = data?.[`prototypeToken.flags.${MODULE_ID}.actionSprites`];
      if (next) actor.prototypeToken.flags[MODULE_ID].actionSprites = next;
      return Promise.resolve();
    }
  };
  const doc = {
    id: "tok-param-1",
    uuid: "Scene.1.Token.tok-param-1",
    documentName: "Token",
    actorId: "actor-param-1",
    flags: {}
  };
  globalThis.game = {
    user: { isGM: true },
    actors: new Map([["actor-param-1", actor]])
  };

  assert.equal(formatActionSlotSummary({ src: "a.webm", start: 0.2, end: 1.4, rate: 2 }), "0.2–1.4s · 2x");
  assert.equal(formatActionSlotSummary({ src: "s.webp", cols: 4, rows: 2, frames: 6, fps: 12 }), "4×2(6f) · 12fps");
  assert.equal(formatActionSlotSummary({ src: "h.png", duration: 350 }), "350ms");

  let app = null;
  try {
    const ctx = resolveActionSpriteTargetContext({ document: doc });
    app = openActionSpriteConfigWindow({ context: ctx, initialMode: "actor", initialSlot: "attack" });
    await app.render();

    // 1. 视频起止裁剪与倍速同步到草稿和预览 <video>
    const startInp = app.element.querySelector('[data-param="start"]');
    const endInp = app.element.querySelector('[data-param="end"]');
    const rateInp = app.element.querySelector('[data-param="rate"]');
    startInp.value = "0.25";
    startInp.dispatchEvent({ type: "change", bubbles: true });
    endInp.value = "1.45";
    endInp.dispatchEvent({ type: "change", bubbles: true });
    rateInp.value = "2";
    rateInp.dispatchEvent({ type: "input", bubbles: true });

    const previewVideo = app.element.querySelector("[data-preview-media] video");
    assert.equal(previewVideo.playbackRate, 2);
    assert.equal(app.element.querySelector('[data-slot-summary="attack"]').textContent, "0.25–1.45s · 2x");

    // 2. 切到 hit 槽位并切换为雪碧图模式，改列数/有效帧/帧率
    app.element.querySelector('[data-slot-card="hit"]').dispatchEvent({ type: "click", bubbles: true });
    app.element.querySelector('[data-param-act="mode-sheet"]').dispatchEvent({ type: "click", bubbles: true });
    const colsInp = app.element.querySelector('[data-param="cols"]');
    const framesInp = app.element.querySelector('[data-param="frames"]');
    const fpsInp = app.element.querySelector('[data-param="fps"]');
    colsInp.value = "3";
    colsInp.dispatchEvent({ type: "change", bubbles: true });
    framesInp.value = "5";
    framesInp.dispatchEvent({ type: "change", bubbles: true });
    fpsInp.value = "15";
    fpsInp.dispatchEvent({ type: "change", bubbles: true });
    assert.equal(app.element.querySelector('[data-slot-tag="hit"]').textContent, "雪碧图");
    assert.equal(app.element.querySelector('[data-slot-summary="hit"]').textContent, "3×2(5f) · 15fps");

    // 3. 切回 attack 视频槽位重新启动 RAF，然后保存并验证关闭窗口时清理预览 RAF 循环
    app.element.querySelector('[data-slot-card="attack"]').dispatchEvent({ type: "click", bubbles: true });
    const activeRafBeforeClose = app._previewRaf;
    assert.ok(activeRafBeforeClose > 0, "视频预览应启动活跃的 RAF 循环");
    app.element.querySelector('[data-act="save"]').dispatchEvent({ type: "click", bubbles: true });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(actorUpdates.length, 1);
    const saved = actorUpdates[0][`prototypeToken.flags.${MODULE_ID}.actionSprites`];
    assert.equal(saved.slots.attack.start, 0.25);
    assert.equal(saved.slots.attack.end, 1.45);
    assert.equal(saved.slots.attack.rate, 2);
    assert.equal(saved.slots.hit.cols, 3);
    assert.equal(saved.slots.hit.rows, 2);
    assert.equal(saved.slots.hit.frames, 5);
    assert.equal(saved.slots.hit.fps, 15);
    assert.ok(cancelledRafs.has(activeRafBeforeClose), "关闭窗口时必须清理预览 RAF 循环");
  } finally {
    await app?.close?.();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test("原始动态待机立牌：规范化、继承解析与防双份解码裁剪循环播放", () => {
  assert.deepEqual(createDefaultIdlePlayback(), defaultIdle());
  assert.deepEqual(normalizeIdlePlayback({ start: 1.2, end: 0.8, rate: 8, cols: 4, rows: 2, frames: 9, fps: 120 }), {
    start: 1.2,
    end: 0,
    rate: ACTION_RATE_MAX,
    cols: 4,
    rows: 2,
    frames: 0,
    fps: ACTION_SHEET_FPS_MAX
  });
  assert.equal(hasCustomIdlePlayback({ start: 0.5, end: 2, rate: 1 }, "idle.png"), false, "静态图不因待机裁剪字段误判为自定义待机");
  assert.equal(hasCustomIdlePlayback({ start: 0.5, end: 2, rate: 1 }, "idle.webm"), true);
  assert.equal(hasCustomIdlePlayback({ cols: 4, rows: 2 }, "idle-sheet.webp"), true);

  const protoToken = {
    documentName: "PrototypeToken",
    flags: {
      "rutz-diorama": {
        spriteShared: true,
        sprite: { img: "idle-4s.webm", active: "active-sel.webm" }
      },
      [MODULE_ID]: {
        actionSprites: {
          version: 1,
          idle: { start: 0.3, end: 1.8, rate: 0.75 },
          slots: { attack: { src: "atk.png", scale: 1 } }
        }
      }
    }
  };
  const actorMap = new Map([["a-idle-1", { img: "actor.png", prototypeToken: protoToken }]]);
  const tokDoc = {
    id: "tok-idle-1",
    documentName: "Token",
    actorId: "a-idle-1",
    texture: { src: "token-fallback.png" },
    flags: { "rutz-diorama": { spriteOwn: false } }
  };

  assert.equal(resolveIdlePlaybackForDoc(tokDoc, { gameActors: actorMap }).rate, 0.75);
  assert.deepEqual(resolveRutzStandingMedia(tokDoc, { gameActors: actorMap }), {
    standingSrc: "idle-4s.webm",
    activeSrc: "active-sel.webm"
  });

  // 渲染器防双份解码 + 待机视频裁剪倍速循环 + Rutz active 立绘避让 + pauseVideos 暂停
  const fakeVideos = [];
  const fakeImgs = [];
  const fakeGl = {
    TEXTURE_2D: 1, TEXTURE_WRAP_S: 2, TEXTURE_WRAP_T: 3, TEXTURE_MAG_FILTER: 4, TEXTURE_MIN_FILTER: 5,
    CLAMP_TO_EDGE: 6, NEAREST: 7, LINEAR: 8, LINEAR_MIPMAP_LINEAR: 9,
    UNPACK_FLIP_Y_WEBGL: 10, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 11, RGBA: 12, UNSIGNED_BYTE: 13,
    createTexture: () => ({ id: `tex-${fakeVideos.length + fakeImgs.length}` }),
    bindTexture() {},
    texParameteri() {},
    pixelStorei() {},
    texImage2D() {},
    generateMipmap() {},
    deleteTexture() {}
  };

  const tokPlaceable = { id: "tok-idle-1", renderable: true, visible: true, center: { x: 100, y: 100 }, document: tokDoc };
  const tokHeldDoc = {
    id: "tok-idle-held",
    documentName: "Token",
    actorId: "a-idle-1",
    flags: { "rutz-diorama": { spriteOwn: false } }
  };
  const tokSheetDoc = {
    id: "tok-idle-sheet",
    documentName: "Token",
    flags: {
      "rutz-diorama": { sprite: { img: "idle-sheet.webp" } },
      [MODULE_ID]: { actionSprites: { version: 1, idle: { cols: 4, rows: 2, frames: 6, fps: 10 } } }
    }
  };
  const placeables = [
    tokPlaceable,
    { id: "tok-idle-held", renderable: true, visible: true, document: tokHeldDoc },
    { id: "tok-idle-sheet", renderable: true, visible: true, document: tokSheetDoc }
  ];

  const rutzCustomUv = [0.1, 0.05, 0.85, 0.95];
  let playSeenInsideOrig = null;
  let pausedCalled = false;
  const renderer = {
    gl: fakeGl,
    cam: { pitch: 34, right: [1, 0, 0] },
    flatTokens: false,
    tokens: [
      { id: "tok-idle-1", src: "idle-4s.webm", play: true, facing: 1 },
      { id: "tok-idle-held", src: "idle-4s.webm", play: false, facing: 1 },
      { id: "tok-idle-sheet", src: "idle-sheet.webp", play: true, facing: 1 }
    ],
    _standeeLayout() {
      playSeenInsideOrig = this.tokens[0].play;
      return [
        { t: this.tokens[0], rec: { tex: "rutz-orig", w: 1, h: 1, ready: true }, uv: [...rutzCustomUv], w: 0.9, h: 1.5, hDraw: 1.5, fall: 0, flip: 1, base: [1, 1, 1] },
        { t: this.tokens[1], rec: { tex: "rutz-orig", w: 1, h: 1, ready: true }, uv: [...rutzCustomUv], w: 0.9, h: 1.5, hDraw: 1.5, fall: 0, flip: -1, base: [2, 1, 2] },
        { t: this.tokens[2], rec: { tex: "rutz-orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 0.8, h: 1.6, hDraw: 1.6, fall: 0, flip: 1, base: [3, 1, 3] }
      ];
    },
    needsFrame() { return false; },
    pauseVideos() { pausedCalled = true; },
    setEffects(list) { return list; }
  };
  const view = { sceneId: "s-idle", _wakeAt: 0, renderer };

  const prev = {
    document: globalThis.document,
    Image: globalThis.Image,
    canvas: globalThis.canvas,
    game: globalThis.game
  };
  globalThis.document = {
    createElement(tag) {
      if (tag === "video") {
        const listeners = new Map();
        const v = {
          videoWidth: 512,
          videoHeight: 512,
          duration: 4,
          currentTime: 0,
          playbackRate: 1,
          readyState: 4,
          paused: true,
          ended: false,
          addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
          },
          emit(type) { for (const fn of listeners.get(type) ?? []) fn(); },
          pause() { this.paused = true; },
          play() { this.paused = false; return Promise.resolve(); },
          removeAttribute() {},
          load() {}
        };
        fakeVideos.push(v);
        return v;
      }
      return {};
    }
  };
  globalThis.Image = class FakeIdleImg {
    set src(v) {
      this._src = v;
      fakeImgs.push(this);
    }
    get src() { return this._src; }
  };
  globalThis.canvas = {
    ready: true,
    scene: { id: "s-idle" },
    regions: [],
    tokens: {
      placeables,
      get: id => placeables.find(p => p.id === id) ?? null
    }
  };
  globalThis.game = {
    user: { isGM: true },
    actors: actorMap,
    modules: { get: id => id === "rutz-diorama" ? { active: true, version: "3.0.0", api: { isOpen: true, view } } : null },
    settings: { settings: new Map([[`${MODULE_ID}.dioramaActionSprites`, {}]]), get: () => true }
  };

  try {
    installDioramaRendererFxPatch(renderer);
    // 首帧触发预建纹理池，且验证 origStandeeLayout 期间 t.play 被临时设为 false 防 Rutz 双份解码，调用后立即还原
    const layout1 = renderer._standeeLayout(renderer.cam);
    assert.equal(playSeenInsideOrig, false, "Rutz origStandeeLayout 期间视频待机 Token 的 play 应临时压成 false");
    assert.equal(renderer.tokens[0].play, true, "返回后必须还原原始 token.play");
    assert.equal(layout1.length, 3);

    // 完成视频与雪碧图首帧加载
    const playVid = fakeVideos.find(v => !v.paused) ?? fakeVideos[0];
    const heldVid = fakeVideos.find(v => v !== playVid);
    for (const v of fakeVideos) v.emit("loadeddata");
    const sheetImg = fakeImgs.find(im => im.src === "idle-sheet.webp");
    sheetImg.naturalWidth = 1024;
    sheetImg.naturalHeight = 512;
    sheetImg.onload();

    const layout2 = renderer._standeeLayout(renderer.cam);
    // 视频待机：替换 L.rec 但完整保留 Rutz L.uv / L.w / L.h / L.flip
    assert.notEqual(layout2[0].rec.tex, "rutz-orig");
    assert.deepEqual(layout2[0].uv, rutzCustomUv);
    assert.equal(layout2[0].w, 0.9);
    assert.equal(layout2[0].h, 1.5);
    assert.equal(playVid.playbackRate, 0.75);
    assert.equal(playVid.paused, false);
    assert.equal(heldVid.paused, true, "t.play === false 的待机 Token 应暂停停驻在 start");
    assert.equal(heldVid.currentTime, 0.3);
    assert.equal(renderer.needsFrame(), true, "活跃自定义待机动画期间 needsFrame 必须返回 true");

    // 到达裁剪终点 1.8s 时应自动回跳起点 0.3s 循环
    playVid.currentTime = 1.81;
    renderer._standeeLayout(renderer.cam);
    assert.equal(playVid.currentTime, 0.3);

    // 雪碧图待机：按单帧宽高比重算 L.w (1.6 * 256/256 = 1.6) 并推进 UV
    const sheetLayout = [{ t: renderer.tokens[2], rec: { tex: "rutz-orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 0.8, h: 1.6, hDraw: 1.6, fall: 0, flip: 1, base: [3, 1, 3] }];
    applyActionSpritesToStandeeLayout(renderer, sheetLayout, renderer.cam, 350); // t=0.35s * 10fps => 第3帧 (col=3, row=0)
    assert.equal(sheetLayout[0].w, 1.6);
    assert.ok(sheetLayout[0].uv[0] > 0.75 && sheetLayout[0].uv[2] < 1 && sheetLayout[0].uv[3] < 0.5);

    // Rutz 切换到独立 active 选中立绘时，不误套用主待机裁剪
    renderer.tokens[0].src = "active-sel.webm";
    const activeLayout = [{ t: renderer.tokens[0], rec: { tex: "rutz-active-tex", w: 1, h: 1, ready: true }, uv: [...rutzCustomUv], w: 0.9, h: 1.5, hDraw: 1.5, fall: 0, flip: 1, base: [1, 1, 1] }];
    applyActionSpritesToStandeeLayout(renderer, activeLayout, renderer.cam, 400);
    assert.equal(activeLayout[0].rec.tex, "rutz-active-tex");
    renderer.tokens[0].src = "idle-4s.webm";

    // pauseVideos 联动暂停待机视频
    renderer.pauseVideos();
    assert.equal(pausedCalled, true);
    assert.equal(playVid.paused, true);
    assert.equal(hasActiveDioramaIdlePlayback(renderer), false);

    // 额外校验直接调用 hold/restore 辅助函数
    const heldList = holdCustomIdleStandeeTokens(renderer, { enabled: true });
    assert.equal(renderer.tokens[0].play, false);
    restoreCustomIdleStandeeTokens(heldList);
    assert.equal(renderer.tokens[0].play, true);
  } finally {
    stopDioramaActionSprites({ disposePool: true });
    restoreDioramaRendererFxPatch(renderer);
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test("配置窗口待机立牌（原始）卡片编辑、保存与独立重置", async () => {
  const actorUpdates = [];
  class IdleConfigEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.dataset = {};
      this.className = "";
      this.children = [];
      this.parentElement = null;
      this.listeners = new Map();
      this.value = "";
      this.textContent = "";
      this.hidden = false;
      this.disabled = false;
      this.isConnected = true;
      this.style = { props: new Map(), setProperty: (k, v) => this.style.props.set(k, v) };
      this.classList = {
        toggle: (cls, force) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          const shouldAdd = force === undefined ? !set.has(cls) : Boolean(force);
          if (shouldAdd) set.add(cls);
          else set.delete(cls);
          this.className = [...set].join(" ");
        },
        contains: cls => this.className.split(/\s+/).includes(cls)
      };
    }
    appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
    replaceChildren(...nodes) {
      this.children = [];
      for (const n of nodes) if (n) this.appendChild(n);
    }
    contains(node) { return node === this || this.children.some(c => c.contains?.(node)); }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(event) {
      event.target ??= this;
      let stopped = false;
      event.stopPropagation = () => { stopped = true; };
      event.preventDefault = () => {};
      for (let cur = this; cur; cur = cur.parentElement) {
        for (const fn of cur.listeners.get(event.type) ?? []) fn(event);
        if (stopped || !event.bubbles) break;
      }
    }
    closest(selector) {
      for (let cur = this; cur; cur = cur.parentElement) {
        if (selector === "[data-slot-clear]" && cur.dataset?.slotClear) return cur;
        if (selector === "[data-slot-card]" && cur.dataset?.slotCard) return cur;
        if (selector === "[data-act]" && cur.dataset?.act) return cur;
      }
      return null;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
    querySelectorAll(selector) {
      const out = [];
      const match = el => {
        if (selector === "input, button") return el.tagName === "INPUT" || el.tagName === "BUTTON";
        if (selector === ".xjzl-as-shell") return el.className.includes("xjzl-as-shell");
        if (selector === "[data-slot-card]") return Boolean(el.dataset?.slotCard);
        if (selector === "[data-preview-media] video") return el.tagName === "VIDEO" && Boolean(el.parentElement?.dataset?.previewMedia);
        const m = selector.match(/^\[(data-[a-z-]+)(?:="([^"]+)")?\]$/);
        if (m) {
          const camel = m[1].slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          return m[2] === undefined ? el.dataset?.[camel] !== undefined : el.dataset?.[camel] === m[2];
        }
        return false;
      };
      const walk = node => {
        for (const c of node.children) {
          if (match(c)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    set innerHTML(html) {
      this._rawHtml = html;
      this.children = [];
      if (html.includes("xjzl-as-shell")) {
        const shell = new IdleConfigEl("div");
        shell.className = "xjzl-as-shell";
        const stage = new IdleConfigEl("div");
        stage.dataset.previewStage = "1";
        const media = new IdleConfigEl("div");
        media.dataset.previewMedia = "1";
        stage.appendChild(media);
        shell.appendChild(stage);
        const params = new IdleConfigEl("div");
        params.dataset.previewParams = "1";
        shell.appendChild(params);
        for (const attr of ["previewTogglePlay", "previewReplay", "previewLoop", "previewTime", "previewScalePill", "dirtyHint", "idleSrcName"]) {
          const el = new IdleConfigEl("span");
          el.dataset[attr] = "1";
          shell.appendChild(el);
        }
        for (const key of ["idle", "attack", "cast", "hit", "ultimate"]) {
          const card = new IdleConfigEl("div");
          card.dataset.slotCard = key;
          const tagEl = new IdleConfigEl("span");
          tagEl.dataset.slotTag = key;
          tagEl.textContent = html.match(new RegExp(`data-slot-tag="${key}">([^<]*)<`))?.[1] ?? "";
          const summaryEl = new IdleConfigEl("span");
          summaryEl.dataset.slotSummary = key;
          const clearBtn = new IdleConfigEl("button");
          clearBtn.dataset.slotClear = key;
          card.appendChild(tagEl);
          card.appendChild(summaryEl);
          card.appendChild(clearBtn);
          shell.appendChild(card);
        }
        const saveBtn = new IdleConfigEl("button");
        saveBtn.dataset.act = "save";
        shell.appendChild(saveBtn);
        this.appendChild(shell);
        return;
      }
      if (html.includes("data-param=")) {
        for (const m of html.matchAll(/data-param="([a-z]+)"/g)) {
          const inp = new IdleConfigEl("input");
          inp.dataset.param = m[1];
          const valM = html.match(new RegExp(`value="([^"]*)"[^>]*data-param="${m[1]}"`));
          inp.value = valM?.[1] ?? "";
          this.appendChild(inp);
        }
        const badge = new IdleConfigEl("span");
        badge.dataset.paramDurationBadge = "1";
        this.appendChild(badge);
        const rateOut = new IdleConfigEl("output");
        rateOut.dataset.paramRateOut = "1";
        this.appendChild(rateOut);
      }
    }
  }

  class FakeApp {
    constructor() { this.element = new IdleConfigEl("div"); this.rendered = false; }
    async render() {
      const html = await this._renderHTML();
      this._replaceHTML(html, this.element);
      if (!this._firstRendered) {
        this._firstRendered = true;
        this._onFirstRender?.({}, {});
      }
      this.rendered = true;
      return this;
    }
    async close() { this.rendered = false; return this; }
    bringToFront() {}
  }

  const prev = {
    HTMLElement: globalThis.HTMLElement,
    document: globalThis.document,
    foundry: globalThis.foundry,
    game: globalThis.game
  };
  globalThis.HTMLElement = IdleConfigEl;
  globalThis.document = {
    createElement(tag) {
      const el = new IdleConfigEl(tag);
      if (tag === "video") {
        el.duration = 4;
        el.currentTime = 0;
        el.playbackRate = 1;
        el.paused = true;
        el.pause = () => { el.paused = true; };
        el.play = () => { el.paused = false; return Promise.resolve(); };
        el.removeAttribute = () => {};
        el.load = () => {};
      }
      return el;
    }
  };
  globalThis.foundry = { applications: { api: { ApplicationV2: FakeApp } } };

  const actor = {
    id: "actor-idle-ui",
    isOwner: true,
    prototypeToken: {
      documentName: "PrototypeToken",
      flags: {
        "rutz-diorama": { spriteShared: true, sprite: { img: "idle-loop.webm" } },
        [MODULE_ID]: { actionSprites: { version: 1, slots: { attack: { src: "atk.png", scale: 1 } } } }
      }
    },
    update(data) {
      actorUpdates.push(data);
      const next = data?.[`prototypeToken.flags.${MODULE_ID}.actionSprites`];
      if (next) actor.prototypeToken.flags[MODULE_ID].actionSprites = next;
      return Promise.resolve();
    }
  };
  const doc = {
    id: "tok-idle-ui",
    uuid: "Scene.1.Token.tok-idle-ui",
    documentName: "Token",
    actorId: "actor-idle-ui",
    flags: {}
  };
  globalThis.game = {
    user: { isGM: true },
    actors: new Map([["actor-idle-ui", actor]])
  };

  assert.equal(formatIdlePlaybackSummary({ start: 0.4, end: 2.2, rate: 0.8 }, "idle-loop.webm"), "0.4–2.2s · 0.8x");

  let app = null;
  try {
    const ctx = resolveActionSpriteTargetContext({ document: doc });
    app = openActionSpriteConfigWindow({ context: ctx, initialMode: "actor", initialSlot: "idle" });
    await app.render();

    assert.equal(app.element.querySelector('[data-slot-tag="idle"]').textContent, "视频");
    assert.ok(app.element.querySelector("[data-preview-media] video"));

    const startInp = app.element.querySelector('[data-param="start"]');
    const endInp = app.element.querySelector('[data-param="end"]');
    const rateInp = app.element.querySelector('[data-param="rate"]');
    startInp.value = "0.4";
    startInp.dispatchEvent({ type: "change", bubbles: true });
    endInp.value = "2.2";
    endInp.dispatchEvent({ type: "change", bubbles: true });
    rateInp.value = "0.8";
    rateInp.dispatchEvent({ type: "input", bubbles: true });
    assert.equal(app.element.querySelector('[data-slot-summary="idle"]').textContent, "0.4–2.2s · 0.8x");

    app.element.querySelector('[data-act="save"]').dispatchEvent({ type: "click", bubbles: true });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(actorUpdates.length, 1);
    const saved = actorUpdates[0][`prototypeToken.flags.${MODULE_ID}.actionSprites`];
    assert.equal(saved.idle.start, 0.4);
    assert.equal(saved.idle.end, 2.2);
    assert.equal(saved.idle.rate, 0.8);
    assert.equal(saved.slots.attack.src, "atk.png", "保存待机参数不得丢弃已有战斗动作");

    // 重新打开后点击待机卡片重置按钮：仅重置 idle，不影响 attack 槽位
    const app2 = openActionSpriteConfigWindow({ context: ctx, initialMode: "actor", initialSlot: "idle" });
    await app2.render();
    app2.element.querySelector('[data-slot-clear="idle"]').dispatchEvent({ type: "click", bubbles: true });
    assert.deepEqual(app2.drafts.actor.idle, defaultIdle());
    assert.equal(app2.drafts.actor.slots.attack.src, "atk.png");
    await app2.close();
  } finally {
    await app?.close?.();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test("审阅回归：默认前冲/未就绪/到点结束保持待机裁切，预热与切回2D后不自行后台开播", async () => {
  const fakeVideos = [];
  const fakeImgs = [];
  const fakeGl = {
    TEXTURE_2D: 1, TEXTURE_WRAP_S: 2, TEXTURE_WRAP_T: 3, TEXTURE_MAG_FILTER: 4, TEXTURE_MIN_FILTER: 5,
    CLAMP_TO_EDGE: 6, NEAREST: 7, LINEAR: 8, LINEAR_MIPMAP_LINEAR: 9,
    UNPACK_FLIP_Y_WEBGL: 10, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 11, RGBA: 12, UNSIGNED_BYTE: 13,
    createTexture: () => ({ id: `tex-reg-${fakeVideos.length + fakeImgs.length}` }),
    bindTexture() {},
    texParameteri() {},
    pixelStorei() {},
    texImage2D() {},
    generateMipmap() {},
    deleteTexture() {}
  };

  const tokSheetLunge = {
    id: "tok-reg-lunge",
    name: "拳师",
    renderable: true,
    visible: true,
    center: { x: 100, y: 100 },
    document: {
      id: "tok-reg-lunge",
      flags: {
        "rutz-diorama": { sprite: { img: "idle-sheet-reg.webp" } },
        [MODULE_ID]: { actionSprites: { version: 1, idle: { cols: 4, rows: 2, frames: 6, fps: 10 }, slots: {} } }
      }
    }
  };
  const tokVidAction = {
    id: "tok-reg-vid-atk",
    name: "剑士",
    renderable: true,
    visible: true,
    center: { x: 200, y: 100 },
    document: {
      id: "tok-reg-vid-atk",
      flags: {
        "rutz-diorama": { sprite: { img: "idle-sheet-atk.webp" } },
        [MODULE_ID]: {
          actionSprites: {
            version: 1,
            idle: { cols: 4, rows: 2, frames: 6, fps: 10 },
            slots: { attack: { src: "atk-loading.webm", scale: 1, start: 0.2, end: 1.0, rate: 1 } }
          }
        }
      }
    }
  };
  const tokWarmIdle = {
    id: "tok-reg-warm-idle",
    name: "舞者",
    renderable: true,
    visible: true,
    center: { x: 300, y: 100 },
    document: {
      id: "tok-reg-warm-idle",
      flags: {
        "rutz-diorama": { sprite: { img: "idle-warm-reg.webm" } },
        [MODULE_ID]: { actionSprites: { version: 1, idle: { start: 0.5, end: 2.0, rate: 1 } } }
      }
    }
  };
  const tokPausedLoad = {
    id: "tok-reg-pause-load",
    name: "守卫",
    renderable: true,
    visible: true,
    center: { x: 400, y: 100 },
    document: {
      id: "tok-reg-pause-load",
      flags: {
        "rutz-diorama": { sprite: { img: "idle-pause-load.webm" } },
        [MODULE_ID]: { actionSprites: { version: 1, idle: { start: 0.2, end: 1.5, rate: 1 } } }
      }
    }
  };

  const placeables = [tokSheetLunge, tokVidAction, tokWarmIdle, tokPausedLoad];
  const rTokens = [
    { id: "tok-reg-lunge", src: "idle-sheet-reg.webp", play: true, facing: 1 },
    { id: "tok-reg-vid-atk", src: "idle-sheet-atk.webp", play: true, facing: 1 },
    { id: "tok-reg-warm-idle", src: "idle-warm-reg.webm", play: true, facing: 1 },
    { id: "tok-reg-pause-load", src: "idle-pause-load.webm", play: true, facing: 1 }
  ];
  const renderer = {
    gl: fakeGl,
    cam: { pitch: 34, right: [1, 0, 0] },
    flatTokens: false,
    version: 1,
    tokens: rTokens,
    _standeeLayout() {
      return [
        { t: rTokens[0], rec: { tex: "rutz-orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 0.8, h: 1.6, hDraw: 1.6, fall: 0, flip: 1, base: [1, 1, 1] },
        { t: rTokens[1], rec: { tex: "rutz-orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 0.8, h: 1.6, hDraw: 1.6, fall: 0, flip: 1, base: [2, 1, 1] },
        { t: rTokens[3], rec: { tex: "rutz-orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 0.8, h: 1.6, hDraw: 1.6, fall: 0, flip: 1, base: [4, 1, 1] }
      ];
    },
    needsFrame() { return false; },
    pauseVideos() {},
    setEffects(list) { return list; }
  };
  const view = { sceneId: "s-reg", _wakeAt: 0, renderer };

  const prev = {
    document: globalThis.document,
    Image: globalThis.Image,
    canvas: globalThis.canvas,
    game: globalThis.game
  };
  globalThis.document = {
    createElement(tag) {
      if (tag === "video") {
        const listeners = new Map();
        const v = {
          videoWidth: 512,
          videoHeight: 512,
          duration: 4,
          currentTime: 0,
          playbackRate: 1,
          readyState: 4,
          paused: true,
          ended: false,
          _src: "",
          set src(val) { this._src = val; },
          get src() { return this._src; },
          addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
          },
          emit(type) { for (const fn of listeners.get(type) ?? []) fn(); },
          pause() { this.paused = true; },
          play() { this.paused = false; return Promise.resolve(); },
          removeAttribute() {},
          load() {}
        };
        fakeVideos.push(v);
        return v;
      }
      return {};
    }
  };
  globalThis.Image = class FakeRegImg {
    set src(v) { this._src = v; fakeImgs.push(this); }
    get src() { return this._src; }
  };
  globalThis.canvas = {
    ready: true,
    scene: { id: "s-reg" },
    regions: [],
    tokens: {
      placeables,
      get: id => placeables.find(p => p.id === id) ?? null
    }
  };
  globalThis.game = {
    user: { isGM: true },
    modules: { get: id => id === "rutz-diorama" ? { active: true, version: "3.0.0", api: { isOpen: true, view } } : null },
    settings: { settings: new Map([[`${MODULE_ID}.dioramaActionSprites`, {}]]), get: () => true }
  };

  try {
    assert.equal(installDioramaRendererFxPatch(renderer), true);

    // 1. 预热只准备首帧与起点，不因 loadeddata 自行后台开播
    warmSceneActionSprites(view, { enabled: true });
    const warmVid = fakeVideos.find(v => v.src === "idle-warm-reg.webm");
    assert.ok(warmVid);
    warmVid.emit("loadeddata");
    assert.equal(warmVid.paused, true, "预热待机视频加载完成时不应自行开播");
    assert.equal(warmVid.currentTime, 0.5);

    // 加载待机雪碧图纹理
    for (const im of fakeImgs) {
      im.naturalWidth = 1024;
      im.naturalHeight = 512;
      im.onload();
    }

    // 2. 触发默认前冲（无攻击图）+ 动作视频未加载就绪，随后在 loadeddata 前模拟切回 2D 暂停
    const baseNow = performance.now() - 80;
    const lungeRes = triggerDioramaAction({ view, token: tokSheetLunge, slot: "attack", now: baseNow });
    assert.equal(lungeRes.started, true);
    assert.equal(lungeRes.lungeOnly, true);

    const atkRes = triggerDioramaAction({ view, token: tokVidAction, slot: "attack", now: baseNow });
    assert.equal(atkRes.started, true);
    const atkVid = fakeVideos.find(v => v.src === "atk-loading.webm");
    assert.ok(atkVid);

    const layoutDuringWait = renderer._standeeLayout(renderer.cam);
    // 默认前冲保留待机雪碧图单帧宽高（1.6）与单帧 UV，同时叠加前冲位移
    assert.equal(layoutDuringWait[0].w, 1.6);
    assert.ok((layoutDuringWait[0].uv[2] - layoutDuringWait[0].uv[0]) <= 0.25 && (layoutDuringWait[0].uv[3] - layoutDuringWait[0].uv[1]) <= 0.5);
    assert.notEqual(layoutDuringWait[0].base[0], 1);
    // 动作视频加载期间也保持待机雪碧图裁切，不露出整张雪碧图
    assert.equal(layoutDuringWait[1].w, 1.6);
    assert.ok((layoutDuringWait[1].uv[2] - layoutDuringWait[1].uv[0]) <= 0.25 && (layoutDuringWait[1].uv[3] - layoutDuringWait[1].uv[1]) <= 0.5);

    // 2.5 切回 2D（pauseVideos）后，此前加载中的待机视频即便随后触发 loadeddata 也不得开播
    const pauseLoadVid = fakeVideos.find(v => v.src === "idle-pause-load.webm");
    assert.ok(pauseLoadVid);
    renderer.pauseVideos();
    pauseLoadVid.emit("loadeddata");
    assert.equal(pauseLoadVid.paused, true, "切回 2D 后仍在加载的待机视频不得自行开播");

    // 3. 动作视频就绪并到达 clipEffectiveEnd 当帧结束时，立刻还原待机雪碧图裁切
    atkVid.emit("loadeddata");
    atkVid.currentTime = 1.01;
    const layoutClipEnd = [
      { t: rTokens[1], rec: { tex: "rutz-orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 0.8, h: 1.6, hDraw: 1.6, fall: 0, flip: 1, base: [2, 1, 1] }
    ];
    applyActionSpritesToStandeeLayout(renderer, layoutClipEnd, renderer.cam, baseNow + 200);
    assert.equal(getActiveDioramaActionState("tok-reg-vid-atk"), null);
    assert.equal(layoutClipEnd[0].w, 1.6);
    assert.ok((layoutClipEnd[0].uv[2] - layoutClipEnd[0].uv[0]) <= 0.25 && (layoutClipEnd[0].uv[3] - layoutClipEnd[0].uv[1]) <= 0.5);
  } finally {
    stopDioramaActionSprites({ disposePool: true });
    restoreDioramaRendererFxPatch(renderer);
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test("审阅回归：慢速片段时长不被截断、Rutz待机回退对齐、修改起点后从区间起点续播", async () => {
  // 1. 已知时长/显式区间的慢速片段不再被 15s 截断；未知时长保留 15s 兜底
  assert.equal(computeVideoFallbackTimeoutMs(5, "attack", { start: 0, end: 5, rate: 0.25 }), 20250);
  assert.equal(computeVideoFallbackTimeoutMs(NaN, "ultimate", { rate: 0.25 }), 15000);

  // 2. Rutz 无 sprite.img 时，依次对齐旧版 standee Flag 与 Item Piles 图片规则
  const legacyActorMap = new Map([["a-leg", { img: "actor-portrait.png", prototypeToken: {} }]]);
  const legacyToken = {
    documentName: "Token",
    actorId: "a-leg",
    texture: { src: "token-tex.png" },
    flags: { "rutz-diorama": { standee: "legacy-standee.webm" } }
  };
  assert.equal(resolveRutzStandingMedia(legacyToken, { gameActors: legacyActorMap }).standingSrc, "legacy-standee.webm");

  const lootToken = {
    documentName: "Token",
    actorId: "a-leg",
    texture: { src: "chest-open.webm" },
    flags: { "item-piles": { data: { enabled: true, type: "container" } } }
  };
  assert.equal(resolveRutzStandingMedia(lootToken, { gameActors: legacyActorMap }).standingSrc, "chest-open.webm");

  // 3. 配置窗口修改裁剪起点后，从区间外点「继续」必须先跳回新起点再播放
  class PreviewRegEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.dataset = {};
      this.className = "";
      this.children = [];
      this.parentElement = null;
      this.listeners = new Map();
      this.value = "";
      this.textContent = "";
      this.hidden = false;
      this.disabled = false;
      this.isConnected = true;
      this.style = { props: new Map(), setProperty: (k, v) => this.style.props.set(k, v) };
      this.classList = {
        toggle: (cls, force) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          if (force === undefined ? !set.has(cls) : Boolean(force)) set.add(cls);
          else set.delete(cls);
          this.className = [...set].join(" ");
        },
        contains: cls => this.className.split(/\s+/).includes(cls)
      };
    }
    appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
    replaceChildren(...nodes) { this.children = []; for (const n of nodes) if (n) this.appendChild(n); }
    contains(node) { return node === this || this.children.some(c => c.contains?.(node)); }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(event) {
      event.target ??= this;
      let stopped = false;
      event.stopPropagation = () => { stopped = true; };
      event.preventDefault = () => {};
      for (let cur = this; cur; cur = cur.parentElement) {
        for (const fn of cur.listeners.get(event.type) ?? []) fn(event);
        if (stopped || !event.bubbles) break;
      }
    }
    closest(selector) {
      for (let cur = this; cur; cur = cur.parentElement) {
        if (selector === "[data-preview-toggle-play]" && cur.dataset?.previewTogglePlay) return cur;
      }
      return null;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
    querySelectorAll(selector) {
      const out = [];
      const match = el => {
        if (selector === "input, button") return el.tagName === "INPUT" || el.tagName === "BUTTON";
        if (selector === ".xjzl-as-shell") return el.className.includes("xjzl-as-shell");
        if (selector === "[data-preview-media] video") return el.tagName === "VIDEO" && Boolean(el.parentElement?.dataset?.previewMedia);
        const m = selector.match(/^\[(data-[a-z-]+)(?:="([^"]+)")?\]$/);
        if (m) {
          const camel = m[1].slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          return m[2] === undefined ? el.dataset?.[camel] !== undefined : el.dataset?.[camel] === m[2];
        }
        return false;
      };
      const walk = node => {
        for (const c of node.children) {
          if (match(c)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    set innerHTML(html) {
      this._rawHtml = html;
      this.children = [];
      if (html.includes("xjzl-as-shell")) {
        const shell = new PreviewRegEl("div");
        shell.className = "xjzl-as-shell";
        const stage = new PreviewRegEl("div");
        stage.dataset.previewStage = "1";
        const media = new PreviewRegEl("div");
        media.dataset.previewMedia = "1";
        stage.appendChild(media);
        shell.appendChild(stage);
        const params = new PreviewRegEl("div");
        params.dataset.previewParams = "1";
        shell.appendChild(params);
        for (const attr of ["previewTogglePlay", "previewReplay", "previewLoop", "previewTime", "previewScalePill", "dirtyHint", "idleSrcName"]) {
          const el = new PreviewRegEl("button");
          el.dataset[attr] = "1";
          shell.appendChild(el);
        }
        const saveBtn = new PreviewRegEl("button");
        saveBtn.dataset.act = "save";
        shell.appendChild(saveBtn);
        this.appendChild(shell);
        return;
      }
      if (html.includes("data-param=")) {
        for (const m of html.matchAll(/data-param="([a-z]+)"/g)) {
          const inp = new PreviewRegEl("input");
          inp.dataset.param = m[1];
          const valM = html.match(new RegExp(`value="([^"]*)"[^>]*data-param="${m[1]}"`));
          inp.value = valM?.[1] ?? "";
          this.appendChild(inp);
        }
      }
    }
  }
  class FakeApp {
    constructor() { this.element = new PreviewRegEl("div"); }
    async render() {
      const html = await this._renderHTML();
      this._replaceHTML(html, this.element);
      if (!this._firstRendered) {
        this._firstRendered = true;
        this._onFirstRender?.({}, {});
      }
      return this;
    }
    async close() { return this; }
    bringToFront() {}
  }

  const prev = {
    HTMLElement: globalThis.HTMLElement,
    document: globalThis.document,
    foundry: globalThis.foundry,
    game: globalThis.game
  };
  globalThis.HTMLElement = PreviewRegEl;
  globalThis.document = {
    createElement(tag) {
      const el = new PreviewRegEl(tag);
      if (tag === "video") {
        el.duration = 6;
        el.currentTime = 0;
        el.playbackRate = 1;
        el.paused = true;
        el.ended = false;
        el.playOrder = [];
        el.pause = () => { el.paused = true; };
        el.play = () => { el.playOrder.push(el.currentTime); el.paused = false; return Promise.resolve(); };
        el.removeAttribute = () => {};
        el.load = () => {};
      }
      return el;
    }
  };
  globalThis.foundry = { applications: { api: { ApplicationV2: FakeApp } } };
  const actor = {
    id: "actor-seek-reg",
    isOwner: true,
    prototypeToken: {
      documentName: "PrototypeToken",
      flags: {
        [MODULE_ID]: { actionSprites: { version: 1, slots: { attack: { src: "atk-6s.webm", scale: 1 } } } }
      }
    }
  };
  const doc = { id: "tok-seek-reg", uuid: "Scene.1.Token.tok-seek-reg", documentName: "Token", actorId: "actor-seek-reg", flags: {} };
  globalThis.game = { user: { isGM: true }, actors: new Map([["actor-seek-reg", actor]]) };

  let app = null;
  try {
    const ctx = resolveActionSpriteTargetContext({ document: doc });
    app = openActionSpriteConfigWindow({ context: ctx, initialMode: "actor", initialSlot: "attack" });
    await app.render();

    const video = app.element.querySelector("[data-preview-media] video");
    video.pause();
    video.currentTime = 1;
    video.playOrder = [];

    const startInp = app.element.querySelector('[data-param="start"]');
    startInp.value = "4";
    startInp.dispatchEvent({ type: "change", bubbles: true });

    app.element.querySelector("[data-preview-toggle-play]").dispatchEvent({ type: "click", bubbles: true });
    assert.equal(video.currentTime, 4, "修改起点后从区间外续播应先跳到新起点 4s");
    assert.deepEqual(video.playOrder, [4], "应先更新 currentTime 到 4s 再调用 play()");
    assert.equal(video.paused, false);
  } finally {
    await app?.close?.();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test("复审回归：仅保存角色待机不覆盖Token动作、俯视/空布局暂停回收、倒地仍裁切待机帧、极短片段首帧与默认视频15s上限", () => {
  // 1. 仅保存角色待机参数时不写入 slots，未共享 Rutz 立绘的原 Token 保留自己动作槽且继承待机参数
  const protoIdleOnly = {
    documentName: "PrototypeToken",
    flags: {
      "rutz-diorama": { spriteShared: false },
      [MODULE_ID]: {
        actionSprites: {
          version: 1,
          idle: { rate: 0.75 }
        }
      }
    }
  };
  const actors = new Map([["a-split", { prototypeToken: protoIdleOnly }]]);
  const tokFollowIdle = {
    id: "tok-a",
    documentName: "Token",
    actorId: "a-split",
    flags: {
      [MODULE_ID]: {
        actionSprites: { version: 1, slots: { attack: { src: "token-atk.webm", scale: 1 } } }
      }
    }
  };
  const tokOwnRutzImg = {
    id: "tok-b",
    documentName: "Token",
    actorId: "a-split",
    flags: {
      "rutz-diorama": { sprite: { img: "token-own.webm" } },
      [MODULE_ID]: {
        actionSprites: { version: 1, slots: { attack: { src: "token-atk.webm", scale: 1 } } }
      }
    }
  };
  const resolvedA = resolveActionSpritesForDoc(tokFollowIdle, { gameActors: actors });
  assert.equal(resolvedA.slots.attack.src, "token-atk.webm");
  assert.equal(resolvedA.idle.rate, 0.75);

  const resolvedB = resolveActionSpritesForDoc(tokOwnRutzImg, { gameActors: actors });
  assert.equal(resolvedB.slots.attack.src, "token-atk.webm");
  assert.equal(resolvedB.idle.rate, 1, "已有独立 Rutz 立绘的 Token 不得误套原型待机参数");

  // 2. 60s 未配置裁剪/倍速的视频保留 15s 兜底上限；显式裁剪/倍速仍按实播时长放宽
  assert.equal(computeVideoFallbackTimeoutMs(60, "ultimate"), 15000);
  assert.equal(computeVideoFallbackTimeoutMs(5, "attack", { start: 0, end: 5, rate: 0.25 }), 20250);

  // 3/4/5. 俯视与空布局暂停并回收待机视频 + 倒地 Token 仍裁切待机雪碧图 + 2.00-2.01s 短片段绘制首帧
  const deletedTexs = [];
  const fakeVideos = [];
  const fakeImgs = [];
  const fakeGl = {
    TEXTURE_2D: 1, TEXTURE_WRAP_S: 2, TEXTURE_WRAP_T: 3, TEXTURE_MAG_FILTER: 4, TEXTURE_MIN_FILTER: 5,
    CLAMP_TO_EDGE: 6, NEAREST: 7, LINEAR: 8, LINEAR_MIPMAP_LINEAR: 9,
    UNPACK_FLIP_Y_WEBGL: 10, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 11, RGBA: 12, UNSIGNED_BYTE: 13,
    createTexture: () => ({ id: `tex-r2-${deletedTexs.length}-${fakeVideos.length}-${fakeImgs.length}` }),
    bindTexture() {},
    texParameteri() {},
    pixelStorei() {},
    texImage2D() {},
    generateMipmap() {},
    deleteTexture(tex) { deletedTexs.push(tex); }
  };

  const docVidIdle = {
    id: "tok-r2-vid",
    documentName: "Token",
    flags: {
      "rutz-diorama": { sprite: { img: "idle-r2.webm" } },
      [MODULE_ID]: { actionSprites: { version: 1, idle: { start: 0.2, end: 2.0, rate: 1 } } }
    }
  };
  const docFallenSheet = {
    id: "tok-r2-fallen",
    documentName: "Token",
    flags: {
      "rutz-diorama": { sprite: { img: "idle-fallen-sheet.webp" } },
      [MODULE_ID]: {
        actionSprites: {
          version: 1,
          idle: { cols: 4, rows: 2, frames: 6, fps: 10 },
          slots: { attack: { src: "should-not-run.png", scale: 1 } }
        }
      }
    }
  };
  const docShortClip = {
    id: "tok-r2-short",
    documentName: "Token",
    flags: {
      [MODULE_ID]: {
        actionSprites: {
          version: 1,
          slots: { attack: { src: "short-clip.webm", scale: 1, start: 2.0, end: 2.01, rate: 1 } }
        }
      }
    }
  };
  const placeables = [
    { id: "tok-r2-vid", renderable: true, visible: true, document: docVidIdle },
    { id: "tok-r2-fallen", renderable: true, visible: true, document: docFallenSheet },
    { id: "tok-r2-short", renderable: true, visible: true, document: docShortClip }
  ];
  const renderer = {
    gl: fakeGl,
    cam: { pitch: 34, right: [1, 0, 0] },
    topDown: false,
    flatTokens: false
  };
  const view = { sceneId: "s-r2", _wakeAt: 0, renderer };

  const prev = {
    document: globalThis.document,
    Image: globalThis.Image,
    canvas: globalThis.canvas,
    game: globalThis.game
  };
  globalThis.document = {
    createElement(tag) {
      if (tag === "video") {
        const listeners = new Map();
        const v = {
          videoWidth: 512,
          videoHeight: 512,
          duration: 5,
          currentTime: 0,
          playbackRate: 1,
          readyState: 4,
          paused: true,
          ended: false,
          _src: "",
          set src(val) { this._src = val; },
          get src() { return this._src; },
          addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
          },
          emit(type) { for (const fn of listeners.get(type) ?? []) fn(); },
          pause() { this.paused = true; },
          play() { this.paused = false; return Promise.resolve(); },
          removeAttribute() {},
          load() {}
        };
        fakeVideos.push(v);
        return v;
      }
      return {};
    }
  };
  globalThis.Image = class FakeR2Img {
    set src(v) { this._src = v; fakeImgs.push(this); }
    get src() { return this._src; }
  };
  globalThis.canvas = {
    ready: true,
    scene: { id: "s-r2" },
    regions: [],
    tokens: {
      placeables,
      get: id => placeables.find(p => p.id === id) ?? null
    }
  };
  globalThis.game = { user: { isGM: true }, actors: new Map() };

  try {
    const t0 = Math.max(2000, performance.now());
    const tVid = { id: "tok-r2-vid", src: "idle-r2.webm", play: true, facing: 1 };
    const tFallen = { id: "tok-r2-fallen", src: "idle-fallen-sheet.webp", play: false, fallen: "dead", facing: 1 };
    const tShort = { id: "tok-r2-short", src: "idle-normal.png", play: false, facing: 1 };

    // 启动待机视频播放并加载雪碧图
    applyActionSpritesToStandeeLayout(renderer, [
      { t: tVid, rec: { tex: "orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 0.9, h: 1.5, hDraw: 1.5, fall: 0, flip: 1, base: [1, 1, 1] },
      { t: tFallen, rec: { tex: "orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 0.8, h: 1.6, hDraw: 1.6, fall: 1, flip: 1, base: [2, 1, 1] }
    ], renderer.cam, t0);

    const idleVid = fakeVideos.find(v => v.src === "idle-r2.webm");
    assert.ok(idleVid);
    idleVid.emit("loadeddata");
    const sheetImg = fakeImgs.find(im => im.src === "idle-fallen-sheet.webp");
    sheetImg.naturalWidth = 1024;
    sheetImg.naturalHeight = 512;
    sheetImg.onload();

    const fallenEntry = { t: tFallen, rec: { tex: "orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 0.8, h: 1.6, hDraw: 1.6, fall: 1, flip: 1, base: [2, 1, 1] };
    applyActionSpritesToStandeeLayout(renderer, [
      { t: tVid, rec: { tex: "orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 0.9, h: 1.5, hDraw: 1.5, fall: 0, flip: 1, base: [1, 1, 1] },
      fallenEntry
    ], renderer.cam, t0 + 100);
    assert.equal(idleVid.paused, false);
    assert.equal(fallenEntry.fall, 1, "倒地状态不得被修改");
    assert.equal(fallenEntry.w, 1.6, "倒地时仍应按待机雪碧图单帧宽高比例裁切");
    assert.ok((fallenEntry.uv[2] - fallenEntry.uv[0]) <= 0.25 && (fallenEntry.uv[3] - fallenEntry.uv[1]) <= 0.5);

    // 传入空布局：立刻暂停且 20s 后回收纹理
    applyActionSpritesToStandeeLayout(renderer, [], renderer.cam, t0 + 200);
    assert.equal(idleVid.paused, true);
    applyActionSpritesToStandeeLayout(renderer, [], renderer.cam, t0 + 20500);
    assert.equal(deletedTexs.length, 2, "空布局持续 20s 后应回收待机视频与雪碧图纹理");

    // 恢复播放后进入俯视：立刻暂停且 20s 后回收纹理
    applyActionSpritesToStandeeLayout(renderer, [
      { t: tVid, rec: { tex: "orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 0.9, h: 1.5, hDraw: 1.5, fall: 0, flip: 1, base: [1, 1, 1] }
    ], renderer.cam, t0 + 21000);
    const idleVid2 = fakeVideos.at(-1);
    idleVid2.emit("loadeddata");
    applyActionSpritesToStandeeLayout(renderer, [
      { t: tVid, rec: { tex: "orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 0.9, h: 1.5, hDraw: 1.5, fall: 0, flip: 1, base: [1, 1, 1] }
    ], renderer.cam, t0 + 21100);
    assert.equal(idleVid2.paused, false);

    renderer.flatTokens = true;
    applyActionSpritesToStandeeLayout(renderer, [
      { t: tVid, rec: { tex: "orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 0.9, h: 1.5, hDraw: 1.5, fall: 0, flip: 1, base: [1, 1, 1] }
    ], renderer.cam, t0 + 21200);
    assert.equal(idleVid2.paused, true);
    applyActionSpritesToStandeeLayout(renderer, [
      { t: tVid, rec: { tex: "orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 0.9, h: 1.5, hDraw: 1.5, fall: 0, flip: 1, base: [1, 1, 1] }
    ], renderer.cam, t0 + 42000);
    assert.equal(deletedTexs.length, 3, "俯视模式持续 20s 后应回收待机视频纹理");
    renderer.flatTokens = false;

    // 极短片段 2.00-2.01s：起点 2.00 必须至少绘制一帧，到达结尾容差内才结束
    const tShort0 = performance.now();
    const shortRes = triggerDioramaAction({ view, token: placeables[2], slot: "attack", now: tShort0 });
    assert.equal(shortRes.started, true);
    const shortVid = fakeVideos.find(v => v.src === "short-clip.webm");
    assert.ok(shortVid);
    shortVid.emit("loadeddata");
    assert.equal(shortVid.currentTime, 2.0);

    const shortLayout = [{ t: tShort, rec: { tex: "rutz-orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 1, h: 1.5, hDraw: 1.5, fall: 0, flip: 1, base: [3, 1, 3] }];
    applyActionSpritesToStandeeLayout(renderer, shortLayout, renderer.cam, tShort0 + 10);
    assert.ok(getActiveDioramaActionState("tok-r2-short"), "位于起点 2.00s 时不得在首帧前提前结束");
    assert.notEqual(shortLayout[0].rec.tex, "rutz-orig", "首帧应实际替换为短片段纹理");

    shortVid.currentTime = 2.008;
    applyActionSpritesToStandeeLayout(renderer, shortLayout, renderer.cam, tShort0 + 20);
    assert.equal(getActiveDioramaActionState("tok-r2-short"), null, "播放进入终点容差后应正常结束");
  } finally {
    stopDioramaActionSprites({ disposePool: true });
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test("二轮复审回归：清空共享动作/重置待机归属稳定、8x1横排雪碧图身高恢复与极短待机不提前回跳", async () => {
  // 1. 仅保存待机省略 slots；原型曾设共享攻击 -> 清空最后一个共享攻击 -> 重置待机，始终保持原型清空语义
  const protoActor = {
    id: "actor-r3-own",
    isOwner: true,
    prototypeToken: {
      documentName: "PrototypeToken",
      flags: { "rutz-diorama": { spriteShared: false } }
    },
    update(data) {
      const next = data?.[`prototypeToken.flags.${MODULE_ID}.actionSprites`];
      if (next !== undefined) {
        this.prototypeToken.flags[MODULE_ID] = { actionSprites: next };
      }
      return Promise.resolve(true);
    }
  };
  const tokenWithLegacyAtk = {
    id: "tok-r3-own",
    documentName: "Token",
    actorId: "actor-r3-own",
    flags: {
      [MODULE_ID]: {
        actionSprites: { version: 1, slots: { attack: { src: "token-legacy-atk.webm", scale: 1 } } }
      }
    }
  };
  const actors = new Map([["actor-r3-own", protoActor]]);
  const protoCtx = { placed: false, baseActor: protoActor, doc: protoActor.prototypeToken };

  // 1a. 对空白原型仅保存待机倍速（includeSlots: false）：不写入 slots，不覆盖 Token 旧攻击
  await saveActionSpritesForMode(protoCtx, "proto", {
    ...createEmptyActionSprites(),
    idle: { ...createDefaultIdlePlayback(), rate: 0.75 }
  }, { includeSlots: false });
  assert.equal("slots" in protoActor.prototypeToken.flags[MODULE_ID].actionSprites, false);
  const afterIdleOnly = resolveActionSpritesForDoc(tokenWithLegacyAtk, { gameActors: actors });
  assert.equal(afterIdleOnly.slots.attack.src, "token-legacy-atk.webm");
  assert.equal(afterIdleOnly.idle.rate, 0.75);

  // 1b. 原型配置待机 + 共享攻击 -> 清空最后一个共享攻击 -> 再重置待机：旧 Token 攻击不得复活
  await saveActionSpritesForMode(protoCtx, "proto", {
    version: 1,
    idle: { ...createDefaultIdlePlayback(), rate: 0.75 },
    slots: { ...createEmptyActionSprites().slots, attack: { src: "proto-atk.webm", scale: 1 } }
  }, { includeSlots: true });
  assert.equal(resolveActionSpritesForDoc(tokenWithLegacyAtk, { gameActors: actors }).slots.attack.src, "proto-atk.webm");

  await saveActionSpritesForMode(protoCtx, "proto", {
    version: 1,
    idle: { ...createDefaultIdlePlayback(), rate: 0.75 },
    slots: createEmptyActionSprites().slots
  }, { includeSlots: true });
  assert.equal(
    resolveActionSpritesForDoc(tokenWithLegacyAtk, { gameActors: actors }).slots.attack.src,
    "",
    "清空最后一个共享攻击时旧 Token 攻击不得复活"
  );

  await saveActionSpritesForMode(protoCtx, "proto", {
    version: 1,
    idle: createDefaultIdlePlayback(),
    slots: createEmptyActionSprites().slots
  }, { includeSlots: false });
  assert.equal(
    resolveActionSpritesForDoc(tokenWithLegacyAtk, { gameActors: actors }).slots.attack.src,
    "",
    "已有清空动作语义后，仅重置待机不得回退覆盖成旧 Token 攻击"
  );

  // 2. 8x1 横排待机雪碧图（1024x256，单帧 128x256）：按单帧恢复立牌高 1.2 / 宽 0.6 / 绘制高 1.2，并供动作槽锁身高
  assert.ok(Math.abs(computeClipEndLeadSec(2.0, 2.01, 0.015) - 0.0025) < 1e-12);

  const fakeImgs = [];
  const fakeVideos = [];
  const fakeGl = {
    TEXTURE_2D: 1, TEXTURE_WRAP_S: 2, TEXTURE_WRAP_T: 3, TEXTURE_MAG_FILTER: 4, TEXTURE_MIN_FILTER: 5,
    CLAMP_TO_EDGE: 6, NEAREST: 7, LINEAR: 8, LINEAR_MIPMAP_LINEAR: 9,
    UNPACK_FLIP_Y_WEBGL: 10, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 11, RGBA: 12, UNSIGNED_BYTE: 13,
    createTexture: () => ({ id: `tex-r3-${fakeImgs.length}-${fakeVideos.length}` }),
    bindTexture() {},
    texParameteri() {},
    pixelStorei() {},
    texImage2D() {},
    generateMipmap() {},
    deleteTexture() {}
  };
  const tok8x1Doc = {
    id: "tok-8x1",
    documentName: "Token",
    flags: {
      "rutz-diorama": { sprite: { img: "idle-8x1.webp" } },
      [MODULE_ID]: {
        actionSprites: {
          version: 1,
          idle: { cols: 8, rows: 1, frames: 8, fps: 12 },
          slots: { attack: { src: "atk-256.png", scale: 1 } }
        }
      }
    }
  };
  const tokShortVidDoc = {
    id: "tok-r3-vid",
    documentName: "Token",
    flags: {
      "rutz-diorama": { sprite: { img: "idle-r3-short.webm" } },
      [MODULE_ID]: { actionSprites: { version: 1, idle: { start: 2.0, end: 2.01, rate: 1 } } }
    }
  };
  const placeables = [
    { id: "tok-8x1", renderable: true, visible: true, document: tok8x1Doc },
    { id: "tok-r3-vid", renderable: true, visible: true, document: tokShortVidDoc }
  ];
  const renderer = {
    gl: fakeGl,
    opts: { standeeScale: 1 },
    standeeStretch: () => 1,
    cam: { pitch: 34, right: [1, 0, 0] },
    topDown: false,
    flatTokens: false
  };
  const view = { sceneId: "s-r3", _wakeAt: 0, renderer };

  const prev = {
    document: globalThis.document,
    Image: globalThis.Image,
    canvas: globalThis.canvas,
    game: globalThis.game
  };
  globalThis.document = {
    createElement(tag) {
      if (tag === "video") {
        const listeners = new Map();
        const v = {
          videoWidth: 512,
          videoHeight: 512,
          duration: 5,
          currentTime: 0,
          playbackRate: 1,
          readyState: 4,
          paused: true,
          ended: false,
          _src: "",
          set src(val) { this._src = val; },
          get src() { return this._src; },
          addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
          },
          emit(type) { for (const fn of listeners.get(type) ?? []) fn(); },
          pause() { this.paused = true; },
          play() { this.paused = false; return Promise.resolve(); },
          removeAttribute() {},
          load() {}
        };
        fakeVideos.push(v);
        return v;
      }
      return {};
    }
  };
  globalThis.Image = class FakeR3Img {
    set src(v) { this._src = v; fakeImgs.push(this); }
    get src() { return this._src; }
  };
  globalThis.canvas = {
    ready: true,
    scene: { id: "s-r3" },
    regions: [],
    tokens: { placeables, get: id => placeables.find(p => p.id === id) ?? null }
  };
  globalThis.game = { user: { isGM: true }, actors: new Map() };

  try {
    const t8 = { id: "tok-8x1", src: "idle-8x1.webp", play: true, w: 1, facing: 1 };
    const tVid = { id: "tok-r3-vid", src: "idle-r3-short.webm", play: true, facing: 1 };
    // 模拟 Rutz 已被 8x1 整图压矮的输出 L.h = 0.3125, L.hDraw = 0.3125, L.w = 1.25
    const initEntry = { t: t8, rec: { tex: "orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 1.25, h: 0.3125, hDraw: 0.3125, fall: 0, flip: 1, base: [1, 1, 1] };
    applyActionSpritesToStandeeLayout(renderer, [
      initEntry,
      { t: tVid, rec: { tex: "orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 0.9, h: 1.5, hDraw: 1.5, fall: 0, flip: 1, base: [2, 1, 2] }
    ], renderer.cam, performance.now());

    const sheetIm = fakeImgs.find(im => im.src === "idle-8x1.webp");
    assert.ok(sheetIm);
    sheetIm.naturalWidth = 1024;
    sheetIm.naturalHeight = 256;
    sheetIm.onload();

    const idleVid = fakeVideos.find(v => v.src === "idle-r3-short.webm");
    assert.ok(idleVid);
    idleVid.emit("loadeddata");
    idleVid.currentTime = 2.0;

    const layoutIdle = [
      { t: t8, rec: { tex: "orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 1.25, h: 0.3125, hDraw: 0.3125, fall: 0, flip: 1, base: [1, 1, 1] },
      { t: tVid, rec: { tex: "orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 0.9, h: 1.5, hDraw: 1.5, fall: 0, flip: 1, base: [2, 1, 2] }
    ];
    applyActionSpritesToStandeeLayout(renderer, layoutIdle, renderer.cam, performance.now());
    assert.equal(layoutIdle[0].h, 1.2, "8x1 横排雪碧图单帧身高必须恢复为 1.2");
    assert.equal(layoutIdle[0].w, 0.6, "8x1 横排雪碧图单帧宽度应为 0.6");
    assert.equal(layoutIdle[0].hDraw, 1.2);
    assert.equal(idleVid.currentTime, 2.0, "2.00-2.01s 短待机位于起点 2.00s 时不得误回跳");

    // 同角色触发动作图：基准身高必须用单帧恢复后的 1.2，而非 Rutz 压扁的 0.3125
    const nowAtk = performance.now();
    const atkRes = triggerDioramaAction({ view, token: placeables[0], slot: "attack", now: nowAtk });
    assert.equal(atkRes.started, true);
    const atkIm = fakeImgs.find(im => im.src === "atk-256.png");
    assert.ok(atkIm);
    atkIm.naturalWidth = 256;
    atkIm.naturalHeight = 256;
    atkIm.onload();

    const layoutAtk = [
      { t: t8, rec: { tex: "orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 1.25, h: 0.3125, hDraw: 0.3125, fall: 0, flip: 1, base: [1, 1, 1] }
    ];
    applyActionSpritesToStandeeLayout(renderer, layoutAtk, renderer.cam, nowAtk + 20);
    assert.equal(layoutAtk[0].h, 1.2);
    assert.equal(layoutAtk[0].w, 1.2);

    // 验证纯尺寸辅助对倒地（stretch > 1）时 hDraw 的压缩同步
    const stretchRenderer = { opts: { standeeScale: 1 }, standeeStretch: () => 1.2 };
    const stretchedFall = computeIdleSpriteSheetStandeeSize(
      stretchRenderer,
      { t: { w: 1 }, fall: 1 },
      128,
      256
    );
    assert.ok(Math.abs(stretchedFall.h - 1.44) < 1e-6);
    assert.ok(Math.abs(stretchedFall.hDraw - 1.2) < 1e-6);
  } finally {
    stopDioramaActionSprites({ disposePool: true });
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test("三轮复审回归：仅待机无变更保存不报错且区分省略/清空slots，横排雪碧图修正尺寸后同步重算前景淡化", async () => {
  // 1. 仅待机无变更保存（update() 返回 undefined）：不抛 TypeError，且区分省略 slots 与显式清空 slots
  const protoActor = {
    id: "actor-r4-noop",
    isOwner: true,
    prototypeToken: {
      documentName: "PrototypeToken",
      flags: {
        [MODULE_ID]: {
          actionSprites: {
            version: 1,
            idle: { ...createDefaultIdlePlayback(), rate: 0.75 }
          }
        }
      }
    },
    update() {
      return Promise.resolve(undefined);
    }
  };
  const protoCtx = { placed: false, baseActor: protoActor, doc: protoActor.prototypeToken };
  const sameIdleOk = await saveActionSpritesForMode(protoCtx, "proto", {
    ...createEmptyActionSprites(),
    idle: { ...createDefaultIdlePlayback(), rate: 0.75 }
  }, { includeSlots: false });
  assert.equal(sameIdleOk, true, "已存储仅待机且无变更时，update 返回 undefined 应成功核对且不抛错");

  const explicitSlotsNotStored = await saveActionSpritesForMode(protoCtx, "proto", {
    ...createEmptyActionSprites(),
    idle: { ...createDefaultIdlePlayback(), rate: 0.75 }
  }, { includeSlots: true });
  assert.equal(explicitSlotsNotStored, false, "显式要求写入空 slots 但文档未存储 slots 时必须判为不一致");

  // 2. 横排雪碧图修正单帧尺寸后，同步重算 rect 与前景淡化，消除旁边 Token 误淡化并保留真遮挡淡化
  const fakeImgs = [];
  const fakeGl = {
    TEXTURE_2D: 1, TEXTURE_WRAP_S: 2, TEXTURE_WRAP_T: 3, TEXTURE_MAG_FILTER: 4, TEXTURE_MIN_FILTER: 5,
    CLAMP_TO_EDGE: 6, NEAREST: 7, LINEAR: 8, LINEAR_MIPMAP_LINEAR: 9,
    UNPACK_FLIP_Y_WEBGL: 10, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 11, RGBA: 12, UNSIGNED_BYTE: 13,
    createTexture: () => ({ id: `tex-r4-${fakeImgs.length}` }),
    bindTexture() {},
    texParameteri() {},
    pixelStorei() {},
    texImage2D() {},
    generateMipmap() {},
    deleteTexture() {}
  };
  const docFocus = {
    id: "tok-r4-focus",
    documentName: "Token",
    flags: {
      "rutz-diorama": { sprite: { img: "idle-r4-8x1.webp" } },
      [MODULE_ID]: { actionSprites: { version: 1, idle: { cols: 8, rows: 1, frames: 8, fps: 12 } } }
    }
  };
  const placeables = [{ id: "tok-r4-focus", renderable: true, visible: true, document: docFocus }];
  const renderer = {
    gl: fakeGl,
    opts: { standeeScale: 1 },
    standeeStretch: () => 1,
    cam: { pitch: 34, right: [1, 0, 0], up: [0, 1, 0] },
    topDown: false,
    flatTokens: false
  };

  const prev = { document: globalThis.document, Image: globalThis.Image, canvas: globalThis.canvas };
  globalThis.document = { createElement: () => ({}) };
  globalThis.Image = class FakeR4Img {
    set src(v) { this._src = v; fakeImgs.push(this); }
    get src() { return this._src; }
  };
  globalThis.canvas = {
    ready: true,
    scene: { id: "s-r4" },
    regions: [],
    tokens: { placeables, get: id => placeables.find(p => p.id === id) ?? null }
  };

  try {
    const tFocus = { id: "tok-r4-focus", src: "idle-r4-8x1.webp", play: true, controlled: true, w: 1, facing: 1 };
    const tSide = { id: "tok-r4-side", src: "side.png", play: false, w: 1, facing: 1 };
    const tCover = { id: "tok-r4-cover", src: "cover.png", play: false, w: 1, facing: 1 };

    // 预触发雪碧图加载
    applyActionSpritesToStandeeLayout(renderer, [
      { t: tFocus, rec: { tex: "orig", w: 1, h: 1, ready: true }, uv: [0, 0, 1, 1], w: 1.25, h: 0.3125, hDraw: 0.3125, fall: 0, flip: 1, base: [0, 0, 0], depth: 0 }
    ], renderer.cam, 100);
    const im = fakeImgs.find(i => i.src === "idle-r4-8x1.webp");
    assert.ok(im);
    im.naturalWidth = 1024;
    im.naturalHeight = 256;
    im.onload();

    const focusEntry = {
      t: tFocus,
      rec: { tex: "orig", w: 1, h: 1, ready: true },
      uv: [0, 0, 1, 1],
      w: 1.25,
      h: 0.3125,
      hDraw: 0.3125,
      fall: 0,
      flip: 1,
      base: [0, 0, 0],
      depth: 0,
      rect: [-0.525, 0, 0.525, 0.3125],
      fade: 1
    };
    const sideFrontEntry = {
      t: tSide,
      rec: { tex: "side-tex", w: 1, h: 1, ready: true },
      uv: [0, 0, 1, 1],
      w: 0.6,
      h: 1.2,
      hDraw: 1.2,
      fall: 0,
      flip: 1,
      base: [0.65, 0, 0],
      depth: 1,
      rect: [0.398, 0, 0.902, 1.2],
      fade: 0.38 // Rutz 按旧 1.25 宽误判的淡化值
    };
    const realFrontEntry = {
      t: tCover,
      rec: { tex: "cover-tex", w: 1, h: 1, ready: true },
      uv: [0, 0, 1, 1],
      w: 0.6,
      h: 1.2,
      hDraw: 1.2,
      fall: 0,
      flip: 1,
      base: [0.1, 0, 0],
      depth: 1,
      rect: [-0.152, 0, 0.352, 1.2],
      fade: 1
    };
    renderer._focus = [focusEntry];

    applyActionSpritesToStandeeLayout(renderer, [focusEntry, sideFrontEntry, realFrontEntry], renderer.cam, 200);
    assert.equal(focusEntry.w, 0.6);
    assert.equal(focusEntry.h, 1.2);
    assert.equal(sideFrontEntry.fade, 1, "单帧宽度修正后，旁边不重叠的前景 Token 不得继续误淡化");
    assert.equal(realFrontEntry.fade, 0.38, "实际挡在单帧前方的前景 Token 仍应正确淡化");
  } finally {
    stopDioramaActionSprites({ disposePool: true });
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});

test("配置窗口将 2x1 雪碧图网格改为 1x1 并提交后，预览切回静态图模式并隐藏播放按钮", async () => {
  class GridEl {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.dataset = {};
      this.className = "";
      this.children = [];
      this.parentElement = null;
      this.listeners = new Map();
      this.value = "";
      this.textContent = "";
      this.hidden = false;
      this.disabled = false;
      this.isConnected = true;
      this.style = { props: new Map(), setProperty: (k, v) => this.style.props.set(k, v) };
      this.classList = {
        toggle: (cls, force) => {
          const set = new Set(this.className.split(/\s+/).filter(Boolean));
          if (force === undefined ? !set.has(cls) : Boolean(force)) set.add(cls);
          else set.delete(cls);
          this.className = [...set].join(" ");
        },
        contains: cls => this.className.split(/\s+/).includes(cls)
      };
    }
    appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
    replaceChildren(...nodes) { this.children = []; for (const n of nodes) if (n) this.appendChild(n); }
    contains(node) { return node === this || this.children.some(c => c.contains?.(node)); }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(event) {
      event.target ??= this;
      let stopped = false;
      event.stopPropagation = () => { stopped = true; };
      event.preventDefault = () => {};
      for (let cur = this; cur; cur = cur.parentElement) {
        for (const fn of cur.listeners.get(event.type) ?? []) fn(event);
        if (stopped || !event.bubbles) break;
      }
    }
    closest() { return null; }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
    querySelectorAll(selector) {
      const out = [];
      const match = el => {
        if (selector === "input, button") return el.tagName === "INPUT" || el.tagName === "BUTTON";
        if (selector === ".xjzl-as-shell") return el.className.includes("xjzl-as-shell");
        if (selector === "[data-preview-media] canvas") return el.tagName === "CANVAS" && Boolean(el.parentElement?.dataset?.previewMedia);
        if (selector === "[data-preview-media] img") return el.tagName === "IMG" && Boolean(el.parentElement?.dataset?.previewMedia);
        const m = selector.match(/^\[(data-[a-z-]+)(?:="([^"]+)")?\]$/);
        if (m) {
          const camel = m[1].slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
          return m[2] === undefined ? el.dataset?.[camel] !== undefined : el.dataset?.[camel] === m[2];
        }
        return false;
      };
      const walk = node => {
        for (const c of node.children) {
          if (match(c)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    set innerHTML(html) {
      this._rawHtml = html;
      this.children = [];
      if (html.includes("xjzl-as-shell")) {
        const shell = new GridEl("div");
        shell.className = "xjzl-as-shell";
        const stage = new GridEl("div");
        stage.dataset.previewStage = "1";
        const media = new GridEl("div");
        media.dataset.previewMedia = "1";
        stage.appendChild(media);
        shell.appendChild(stage);
        const params = new GridEl("div");
        params.dataset.previewParams = "1";
        shell.appendChild(params);
        for (const attr of ["previewTogglePlay", "previewReplay", "previewLoop", "previewTime", "previewScalePill", "dirtyHint", "idleSrcName"]) {
          const el = new GridEl("button");
          el.dataset[attr] = "1";
          shell.appendChild(el);
        }
        for (const key of ["idle", "attack", "cast", "hit", "ultimate"]) {
          const card = new GridEl("div");
          card.dataset.slotCard = key;
          const tagEl = new GridEl("span");
          tagEl.dataset.slotTag = key;
          card.appendChild(tagEl);
          const sumEl = new GridEl("span");
          sumEl.dataset.slotSummary = key;
          card.appendChild(sumEl);
          shell.appendChild(card);
        }
        this.appendChild(shell);
        return;
      }
      if (html.includes("data-param=")) {
        for (const m of html.matchAll(/data-param="([a-z]+)"/g)) {
          const inp = new GridEl("input");
          inp.dataset.param = m[1];
          const valM = html.match(new RegExp(`value="([^"]*)"[^>]*data-param="${m[1]}"`));
          inp.value = valM?.[1] ?? "";
          this.appendChild(inp);
        }
      }
    }
  }
  class FakeApp {
    constructor() { this.element = new GridEl("div"); }
    async render() {
      const html = await this._renderHTML();
      this._replaceHTML(html, this.element);
      if (!this._firstRendered) {
        this._firstRendered = true;
        this._onFirstRender?.({}, {});
      }
      return this;
    }
    async close() { return this; }
    bringToFront() {}
  }

  const prev = {
    HTMLElement: globalThis.HTMLElement,
    document: globalThis.document,
    foundry: globalThis.foundry,
    game: globalThis.game
  };
  globalThis.HTMLElement = GridEl;
  globalThis.document = {
    createElement(tag) {
      const el = new GridEl(tag);
      if (tag === "canvas") {
        el.getContext = () => ({ clearRect() {}, drawImage() {} });
      }
      return el;
    }
  };
  globalThis.foundry = { applications: { api: { ApplicationV2: FakeApp } } };

  const actor = {
    id: "actor-grid-switch",
    isOwner: true,
    prototypeToken: {
      documentName: "PrototypeToken",
      flags: {
        [MODULE_ID]: {
          actionSprites: {
            version: 1,
            slots: { hit: { src: "hit-2x1.webp", scale: 1, cols: 2, rows: 1, frames: 2, fps: 12 } }
          }
        }
      }
    }
  };
  const doc = { id: "tok-grid-switch", uuid: "Scene.1.Token.tok-grid-switch", documentName: "Token", actorId: "actor-grid-switch", flags: {} };
  globalThis.game = { user: { isGM: true }, actors: new Map([["actor-grid-switch", actor]]) };

  let app = null;
  try {
    const ctx = resolveActionSpriteTargetContext({ document: doc });
    app = openActionSpriteConfigWindow({ context: ctx, initialMode: "actor", initialSlot: "hit" });
    await app.render();

    assert.equal(app._lastRenderedParamsMode, "sheet:hit");
    assert.ok(app.element.querySelector("[data-preview-media] canvas"));
    assert.equal(app.element.querySelector("[data-preview-toggle-play]").hidden, false);

    // 先输入 1（input）：尚未提交时不提前销毁雪碧图画布；提交 change 后切回静态图模式并隐藏播放按钮
    const colsInp = app.element.querySelector('[data-param="cols"]');
    colsInp.value = "1";
    colsInp.dispatchEvent({ type: "input", bubbles: true });
    assert.equal(app._lastRenderedParamsMode, "sheet:hit");
    assert.ok(app.element.querySelector("[data-preview-media] canvas"));

    colsInp.dispatchEvent({ type: "change", bubbles: true });
    assert.equal(app._lastRenderedParamsMode, "static:hit");
    assert.equal(app.element.querySelector("[data-preview-media] canvas"), null);
    assert.ok(app.element.querySelector("[data-preview-media] img"));
    assert.equal(app.element.querySelector("[data-preview-toggle-play]").hidden, true);
  } finally {
    await app?.close?.();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});
