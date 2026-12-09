import assert from "node:assert/strict";
import test from "node:test";
import { createStandoffEffects, drawStandoffEffects } from "../scripts/shows/standoff/effects.mjs";
import { buildStandoffCue, installStandoffFraming, STANDOFF_COUNTER_AT, STANDOFF_CUT_AT, STANDOFF_ENTER_AT, STANDOFF_FINAL_AT, STANDOFF_ID, STANDOFF_RETURN_AT } from "../scripts/shows/standoff/show.mjs";

const map = { sceneId: "scene", levelId: null };
const renderer = { cols: 50, rows: 50, canvas: { clientWidth: 1200, clientHeight: 720 }, cam: { yaw: 45 } };
const makeStandee = (id, base) => ({ t: { id }, base, h: 1.75, w: 0.94 });

function projectStandeeHead(layout, camera) {
  const yaw = camera.yaw * Math.PI / 180;
  const pitch = camera.pitch * Math.PI / 180;
  const dx = layout.base[0] - camera.x;
  const dz = layout.base[2] - camera.z;
  const distance = dx * Math.sin(yaw) + dz * Math.cos(yaw);
  const width = camera.zoom * renderer.canvas.clientWidth / renderer.canvas.clientHeight;
  return {
    x: (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / width,
    y: ((layout.base[1] - camera.y) * Math.cos(pitch) + layout.h - distance * Math.sin(pitch)) / camera.zoom
  };
}

test("单人正反打沿用同一条视线轴，切镜时同步切换双方显隐", () => {
  const lead = makeStandee("lead", [12, 0, 14]);
  const rival = makeStandee("rival", [21, 0, 16]);
  const cue = buildStandoffCue(map, renderer, lead, rival);
  const takes = [
    [STANDOFF_ENTER_AT, lead, rival, -1], [STANDOFF_CUT_AT, rival, lead, 1],
    [STANDOFF_COUNTER_AT, lead, rival, -1], [STANDOFF_FINAL_AT, rival, lead, 1]
  ];
  for (const [when, subject, offCamera, screen] of takes) {
    const shot = cue.steps.find(({ at }) => at === when);
    const yaw = shot.camera.yaw * Math.PI / 180;
    const cameraSide = 9 * Math.cos(yaw) - 2 * Math.sin(yaw);
    const head = projectStandeeHead(subject, shot.camera);
    assert.ok(cameraSide > 0);
    assert.ok(head.x * screen > 0.23 && head.x * screen < 0.32);
    assert.equal(shot.dur ?? 0, 0);
    assert.equal(shot.tokens.find(({ tokenId }) => tokenId === subject.t.id).alpha, 1);
    assert.equal(shot.tokens.find(({ tokenId }) => tokenId === offCamera.t.id).alpha, 0);
  }
  assert.ok(cue.steps.at(-1).tokens.every(({ alpha }) => alpha === 1));
  assert.equal(cue.totalMs, STANDOFF_RETURN_AT);
  assert.ok(STANDOFF_CUT_AT - STANDOFF_ENTER_AT > STANDOFF_COUNTER_AT - STANDOFF_CUT_AT);
  assert.ok(STANDOFF_COUNTER_AT - STANDOFF_CUT_AT > STANDOFF_FINAL_AT - STANDOFF_COUNTER_AT);
  assert.ok(!cue.steps.some(({ at, camera }) => at > STANDOFF_FINAL_AT && camera));
  assert.ok(cue.steps.find(({ at }) => at === STANDOFF_FINAL_AT).camera.zoom
    < cue.steps.find(({ at }) => at === STANDOFF_CUT_AT + 1).camera.zoom);
});

test("单人紧镜头在地图边缘和地面高差处仍保留头顶留白", () => {
  const lead = makeStandee("lead", [0.4, 1, 0.4]);
  const rival = makeStandee("rival", [24, 6, 21]);
  const cue = buildStandoffCue(map, renderer, lead, rival);
  for (const [when, subject] of [[STANDOFF_ENTER_AT, lead], [STANDOFF_CUT_AT, rival]]) {
    const push = cue.steps.find(({ at }) => at === when + 1);
    const head = projectStandeeHead(subject, push.camera);
    assert.ok(head.y > 0.4 && head.y < 0.76);
    assert.ok(push.camera.zoom < cue.steps.find(({ at }) => at === when).camera.zoom);
  }
});

test("只从对峙镜头的立牌布局移除画外角色，并对同一渲染器只包装一次", () => {
  const lead = { id: "lead" };
  const rival = { id: "rival" };
  const tokens = [{ id: lead.id }, { id: rival.id }, { id: "bystander" }];
  const renderer = { tokens, _standeeLayout() { return this.tokens.map((t) => ({ t })); } };
  const view = { renderer, _historyKey: `${map.sceneId}|` };
  const cue = { ...map, id: STANDOFF_ID, participantIds: [lead.id, rival.id] };
  const state = { active: { cue }, tokenOverrides: new Map([[rival.id, { alpha: 0 }]]) };
  let layout;
  renderer._layoutOf = (id) => layout.find(({ t }) => t.id === id);
  layout = renderer._standeeLayout();
  const getState = () => state;
  installStandoffFraming(renderer, getState);
  const filteredLayout = renderer._standeeLayout;
  installStandoffFraming(renderer, getState);
  assert.equal(renderer._standeeLayout, filteredLayout);
  layout = renderer._standeeLayout();
  assert.deepEqual(layout.map(({ t }) => t.id), [lead.id, "bystander"]);
  assert.equal(renderer.tokens, tokens);
  state.tokenOverrides = new Map([[lead.id, { alpha: 0 }]]);
  assert.deepEqual(renderer._standeeLayout().map(({ t }) => t.id), [rival.id, "bystander"]);
  state.active = null;
  assert.deepEqual(renderer._standeeLayout().map(({ t }) => t.id), [lead.id, rival.id, "bystander"]);
});

test("粒子由时间轴驱动，减弱动态效果时保留尘点并关闭掠过的碎屑", () => {
  function capture(elapsed, reducedMotion) {
    const commands = [];
    const context = new Proxy({}, { get: (_, method) => (...args) => commands.push([method, ...args]) });
    drawStandoffEffects(context, 1200, 720, elapsed, reducedMotion);
    return commands;
  }
  const frame = capture(STANDOFF_CUT_AT, false);
  const reduced = capture(STANDOFF_CUT_AT, true);
  assert.deepEqual(frame, capture(STANDOFF_CUT_AT, false));
  assert.notDeepEqual(frame, capture(STANDOFF_CUT_AT + 10, false));
  assert.ok(frame.some(([name]) => name === "quadraticCurveTo"));
  assert.ok(reduced.some(([name]) => name === "ellipse"));
  assert.ok(reduced.every(([name]) => name !== "quadraticCurveTo"));
});

test("冷暖影调覆盖行内天气滤镜，暗角随反打切换并在回位时撤除", (t) => {
  const classes = new Set();
  const nodes = new Map();
  const attributes = new Map();
  const root = {
    classList: { toggle: (name, on) => on ? classes.add(name) : classes.delete(name) },
    setAttribute: (key, value) => attributes.set(key, value),
    removeAttribute: (key) => attributes.delete(key),
    append: (...children) => children.forEach((child) => nodes.set(child.tag, child)),
    querySelector: () => ({ prepend: (child) => nodes.set(child.tag, child) })
  };
  const renderer = { canvas: { clientWidth: 800, clientHeight: 600, style: { filter: "sepia(0.3)" } } };
  const grain = {};
  const filmPaints = [];
  const context = new Proxy({
    createPattern: () => grain,
    createImageData: (width, height) => ({ data: new Uint8ClampedArray(width * height * 4) }),
    fillRect() { if (this.fillStyle === grain) filmPaints.push(this.fillStyle); }
  }, { get: (target, key) => target[key] ?? (() => {}) });
  function makeNode(tag) {
    return {
      tag, style: {}, attrs: new Map(), children: [],
      setAttribute(key, value) { this.attrs.set(key, value); },
      appendChild(child) { this.children.push(child); },
      append(...children) { this.children.push(...children); },
      getContext: () => context,
      remove: () => nodes.delete(tag)
    };
  }
  globalThis.document = { createElement: makeNode, createElementNS: (_, tag) => makeNode(tag) };
  t.after(() => { delete globalThis.document; });

  const update = createStandoffEffects({ root, renderer });
  update(STANDOFF_CUT_AT);
  const [filter] = nodes.get("svg").children;
  const [saturation, curves] = filter.children;
  assert.ok(Number(saturation.attrs.get("values")) > 0);
  assert.ok(nodes.get("style").textContent.includes(`url(#${filter.attrs.get("id")}) !important`));
  assert.equal(attributes.get("data-xjzl-grade"), filter.attrs.get("id"));
  const [red, , blue] = curves.children.map(({ attrs }) => attrs.get("tableValues").split(" ").map(Number));
  assert.ok(blue[1] > red[1] && red[4] > blue[4]);
  assert.ok(classes.has("xjzl-standoff"));
  assert.ok(classes.has("xjzl-standoff-reverse"));
  assert.ok(!classes.has("xjzl-standoff-return"));
  assert.equal(filmPaints.length, 1);
  update(STANDOFF_COUNTER_AT);
  assert.ok(!classes.has("xjzl-standoff-reverse"));
  update(STANDOFF_FINAL_AT);
  assert.ok(classes.has("xjzl-standoff-reverse"));

  renderer.canvas.style.filter = "saturate(1.2)";
  update(STANDOFF_RETURN_AT + 120);
  assert.ok(classes.has("xjzl-standoff-return"));
  assert.equal(filmPaints.length, 3);
  update(null);
  assert.equal(classes.size, 0);
  assert.equal(nodes.size, 0);
  assert.equal(attributes.size, 0);
  assert.equal(renderer.canvas.style.filter, "saturate(1.2)");
});
