import test from "node:test";
import assert from "node:assert/strict";

import {
  ACTION_PRIORITY,
  ACTION_SCALE_MAX,
  ACTION_SCALE_MIN,
  applyActionSpritesToStandeeLayout,
  canOverrideAction,
  clampActionScale,
  computeActionStandeeSize,
  computeFacingFlip,
  computeTargetWorldDirection,
  computeVideoFallbackTimeoutMs,
  createEmptyActionSprites,
  getActiveDioramaActionState,
  hasActiveDioramaActionSprites,
  isRendererFlatOrUnavailable,
  normalizeActionSprites,
  resolveActionSlot,
  resolveActionSpritesForDoc,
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
import { installActionSpriteConfigTab } from "../scripts/diorama/diorama-sprite-config.mjs";
import { MODULE_ID } from "../scripts/props/props-data.mjs";

test("actionSprites Flag 规范化与边界兜底", () => {
  assert.deepEqual(createEmptyActionSprites(), {
    version: 1,
    slots: {
      attack: { src: "", scale: 1 },
      cast: { src: "", scale: 1 },
      hit: { src: "", scale: 1 },
      ultimate: { src: "", scale: 1 }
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
    slots: {
      attack: { src: "modules/test/atk.webm", scale: 1.5 },
      cast: { src: "", scale: 1 },
      hit: { src: "", scale: 1 },
      ultimate: { src: "ult.png", scale: ACTION_SCALE_MAX }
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

test("Token 配置 UI 切换归属保留独立草稿且不冒泡触发 Rutz 改动标记", () => {
  const hooks = new Map();
  let rutzInputTouches = 0;
  let rutzChangeTouches = 0;
  const actorUpdates = [];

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
        if (selector.startsWith(`[name^="flags.${MODULE_ID}.actionSprites."]`)) return String(el.name ?? "").startsWith(`flags.${MODULE_ID}.actionSprites.`);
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
      // 解析出关键字段节点，便于验证读写、禁用和事件冒泡隔离
      this.children = [];
      const slotKeys = ["attack", "cast", "hit", "ultimate"];
      for (const key of slotKeys) {
        const srcMatch = html.match(new RegExp(`name="flags\\.${MODULE_ID}\\.actionSprites\\.slots\\.${key}\\.src"\\s+value="([^"]*)"`));
        const scaleMatch = html.match(new RegExp(`name="flags\\.${MODULE_ID}\\.actionSprites\\.slots\\.${key}\\.scale"[\\s\\S]*?value="([^"]*)"`));
        const srcEl = new FakeElement("input");
        srcEl.name = `flags.${MODULE_ID}.actionSprites.slots.${key}.src`;
        srcEl.dataset.actionSrc = key;
        srcEl.value = srcMatch?.[1] ?? "";
        const scaleEl = new FakeElement("input");
        scaleEl.name = `flags.${MODULE_ID}.actionSprites.slots.${key}.scale`;
        scaleEl.dataset.actionScale = key;
        scaleEl.value = scaleMatch?.[1] ?? "1";
        const outEl = new FakeElement("output");
        outEl.dataset.actionScaleOut = key;
        this.appendChild(srcEl);
        this.appendChild(scaleEl);
        this.appendChild(outEl);
      }
    }
  }

  const form = new FakeElement("form");
  const rutzPanel = new FakeElement("div");
  rutzPanel.className = "tab rdio-sprite-tab";
  rutzPanel.dataset.tab = "rdioSprite";
  rutzPanel.addEventListener("input", () => { rutzInputTouches++; });
  rutzPanel.addEventListener("change", () => { rutzChangeTouches++; });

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

  // 模拟 Rutz 按钮点击同步 spriteOwn
  rutzPanel.addEventListener("click", ev => {
    const btn = ev.target.closest("[data-target]");
    if (btn) ownBox.checked = btn.dataset.target === "token";
  });

  const baseActor = {
    prototypeToken: {
      flags: {
        "rutz-diorama": { spriteShared: true },
        [MODULE_ID]: { actionSprites: { version: 1, slots: { attack: { src: "actor-atk.webm", scale: 1 } } } }
      }
    },
    update(data) {
      actorUpdates.push(data);
      return Promise.resolve();
    }
  };
  const doc = {
    documentName: "Token",
    actorId: "actor-ui-1",
    flags: {
      "rutz-diorama": { spriteOwn: false },
      [MODULE_ID]: { actionSprites: { version: 1, slots: { attack: { src: "token-atk.webm", scale: 1.2 } } } }
    }
  };

  globalThis.HTMLElement ??= FakeElement;
  withMockEnv({
    HTMLElement: FakeElement,
    document: { createElement: tag => new FakeElement(tag) },
    Hooks: { on: (name, fn) => { if (!hooks.has(name)) hooks.set(name, []); hooks.get(name).push(fn); } },
    game: {
      actors: new Map([["actor-ui-1", baseActor]]),
      modules: { get: id => id === "rutz-diorama" ? { active: true } : null }
    }
  }, () => {
    installActionSpriteConfigTab();
    const renderCbs = hooks.get("renderTokenConfig") ?? [];
    for (const cb of renderCbs) cb({ document: doc }, form);

    const section = rutzPanel.querySelector('[data-xjzl-action-sprites="1"]');
    assert.ok(section);
    const atkInput = section.querySelector('[data-action-src="attack"]');
    assert.equal(atkInput.value, "actor-atk.webm");

    // 1. 在“角色共享”模式下修改 attack 槽位：不得冒泡触发 Rutz 的 input/change
    atkInput.value = "actor-edited.webm";
    atkInput.dispatchEvent({ type: "input", bubbles: true });
    atkInput.dispatchEvent({ type: "change", bubbles: true });
    assert.equal(rutzInputTouches, 0);
    assert.equal(rutzChangeTouches, 0);

    // 2. 切到“仅此 Token”：立即回显 Token 自身原配置（不被 actor 草稿污染），且提交时写入表单的是 token 原值
    tokenBtn.dispatchEvent({ type: "click", bubbles: true });
    return Promise.resolve().then(() => {
      assert.equal(atkInput.value, "token-atk.webm");
      form.dispatchEvent({ type: "submit", bubbles: true });
      assert.equal(actorUpdates.length, 0, "处于仅此 Token 模式提交时不得覆盖角色共享配置");
      assert.equal(atkInput.disabled, false);
    });
  });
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
        if (selector.startsWith(`[name^="flags.${MODULE_ID}.actionSprites."]`)) return String(el.name ?? "").startsWith(`flags.${MODULE_ID}.actionSprites.`);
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
      for (const key of ["attack", "cast", "hit", "ultimate"]) {
        const srcMatch = html.match(new RegExp(`name="flags\\.${MODULE_ID}\\.actionSprites\\.slots\\.${key}\\.src"\\s+value="([^"]*)"`));
        const srcEl = new FakeEl("input");
        srcEl.name = `flags.${MODULE_ID}.actionSprites.slots.${key}.src`;
        srcEl.dataset.actionSrc = key;
        srcEl.value = srcMatch?.[1] ?? "";
        this.appendChild(srcEl);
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
    assert.ok(mounted, "Rutz 随后挂载标签页后，动作区应直接挂入其内部");
    assert.equal(mounted.querySelector('[data-action-src="attack"]').value, "", "仅此 Token 初值不得误填原型共享素材");

    // 原型 Token 配置窗：未修改动作槽提交时应禁用动作控件，避免写入空配置盖住已有单 Token 素材
    const protoForm = new FakeEl("form");
    const protoRutzPanel = new FakeEl("div");
    protoRutzPanel.className = "tab rdio-sprite-tab";
    protoRutzPanel.dataset.tab = "rdioSprite";
    protoForm.appendChild(protoRutzPanel);
    const protoDoc = { documentName: "PrototypeToken", flags: {} };
    cb({ document: protoDoc }, protoForm);
    const protoMounted = protoRutzPanel.querySelector('[data-xjzl-action-sprites="1"]');
    assert.ok(protoMounted);
    const protoAtk = protoMounted.querySelector('[data-action-src="attack"]');
    protoForm.dispatchEvent({ type: "submit", bubbles: true });
    assert.equal(protoAtk.disabled, true, "未编辑原型动作槽时提交应临时禁用控件，不写入空配置");

    // 恢复后若用户真的编辑了原型动作槽，提交时不得再被禁用（允许主动保存/清空）
    protoAtk.disabled = false;
    protoAtk.value = "";
    protoAtk.dispatchEvent({ type: "change", bubbles: true });
    protoForm.dispatchEvent({ type: "submit", bubbles: true });
    assert.equal(protoAtk.disabled, false, "明确编辑/清空原型动作槽后应正常随表单保存");
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  }
});
