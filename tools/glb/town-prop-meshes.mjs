import {
  WOOD,
  RED,
  GOLD,
  JADE,
  LIGHT,
  DARK,
  OAK,
  TRIM,
  steps,
  sides,
  color,
  innColor,
  loft,
  lathe,
  oval,
  lantern,
  roof,
  pillar,
  windowBay
} from "./scene-prop-meshes.mjs";

const { sin, cos, PI, abs } = Math;

/** 不同建筑沿用同一套色位，砖石与织物在图集内烘入接缝和纹样。 */
function palette(overrides = {}, base = innColor) {
  return (m, u, v) => {
    const rgb = overrides[m];
    if (!rgb) return base(m, u, v);
    const grain = 3 * sin(47 * u + 2 * sin(v * 11)) + 2 * cos(v * 83 + u * 5);
    const edge = Math.min(u, 1 - u, v, 1 - v);
    return rgb.map((c) => c + grain - 26 * Math.exp(-edge * 37));
  };
}

const granite = palette({ [JADE]: [129, 142, 147] });
function fortress(m, u, v) {
  if (m !== JADE) return granite(m, u, v);
  const row = Math.floor(v * 8),
    col = u * 5 + (row % 2) * 0.5;
  const seam = Math.min(col % 1, 1 - (col % 1), (8 * v) % 1, 1 - ((8 * v) % 1));
  const shade = 8 * cos(row * 73 + Math.floor(col) * 19) - 34 * Math.exp(-seam * 46);
  return granite(m, u, v).map((c) => c + shade);
}

/** 旗面随横向距离起伏，两面均有包边和无文字的日轮徽。 */
function banner(b, x, y, z, s, k, m = RED) {
  const p = (t, v, d = 0) => [x + s * k * t, y - k * (v + 0.08 * t - 0.07 * sin(6 * t)), z + k * t * 0.19 * sin(7 * t + v) + d];
  b.tube(
    WOOD,
    [
      [x, y - 1.93 * k, z],
      [x, y + 0.19 * k, z]
    ],
    0.031 * k,
    8
  );
  lathe(
    b,
    GOLD,
    x,
    z,
    [
      [y + 0.15 * k, 0.048 * k],
      [y + 0.24 * k, 0.081 * k],
      [y + 0.39 * k, 0.009 * k]
    ],
    8
  );
  for (let i = 0; i < 12; i++) {
    const a = i / 12,
      c = (i + 1) / 12;
    for (const side of sides) {
      for (const [v, h, mat] of [
        [0, 0.052, GOLD],
        [0.052, 0.69, m],
        [0.69, 0.74, GOLD]
      ]) {
        const d = side * 0.006;
        b.quad(mat, p(a, v, d), p(c, v, d), p(c, h, d), p(a, h, d), [0, 0, side]);
      }
    }
  }
  for (const side of sides) {
    const arc = (r) => steps(24, (t) => p(0.46 + r * cos(2 * PI * t), 0.37 + r * sin(2 * PI * t), side * 0.023));
    b.tube(GOLD, arc(0.215), 0.016 * k, 6, false);
    if (m === RED) b.tube(LIGHT, arc(0.124), 0.031 * k, 6, false);
    else
      for (let j = 0; j < 6; j++) {
        const a = (j * PI) / 3;
        b.tube(GOLD, [p(0.46, 0.37, side * 0.025), p(0.46 + 0.2 * cos(a), 0.37 + 0.2 * sin(a), side * 0.025)], 0.019 * k, 6);
      }
  }
  for (const h of [0.04, 0.7]) b.tube(m, [p(1, h), p(1.17, h - 0.08), p(1.37, h - 0.06)], 0.026 * k, 6);
}

/** 以同一圆弧生成城门内壁、外墙与两侧券石，保持门洞贯通。 */
function cityGate(b) {
  const arc = (t, r, z) => [r * cos(PI * t), 1.27 + r * sin(PI * t), z];
  for (const s of sides) {
    b.box(JADE, 2.55 * s, 1.35, 0, 2.9, 2.7, 2.32);
    b.box(JADE, 2.57 * s, 0.134, 0, 2.87, 0.268, 2.48);
    for (const z of sides) {
      for (let j = 0; j < 5; j++) b.box(JADE, s * 1.201, 0.127 + j * 0.254, z * 1.192, 0.217, 0.244, 0.12);
      for (const x of [1.75, 3.63]) {
        b.box(JADE, s * x, 1.35, z * 1.18, 0.31, 2.69, 0.24);
        b.box(DARK, s * x, 0.18, z * 1.23, 0.44, 0.36, 0.32);
        b.box(DARK, s * x, 2.53, z * 1.215, 0.42, 0.177, 0.31);
      }
    }
  }
  for (let j = 0; j < 24; j++) {
    const a = j / 24,
      c = (j + 1) / 24;
    b.quad(JADE, arc(a, 1.1, -1.16), arc(c, 1.1, -1.16), arc(c, 1.1, 1.16), arc(a, 1.1, 1.16), [0, -1, 0]);
    for (const s of sides) {
      const z = 1.16 * s,
        p = arc(a, 1.1, z),
        q = arc(c, 1.1, z);
      b.quad(JADE, p, q, [q[0], 2.7, z], [p[0], 2.7, z], [0, 0, s]);
      b.beam(JADE, arc(a, 1.205, s * 1.196), arc(c, 1.205, s * 1.196), 0.222, 0.112);
      b.beam(DARK, arc(a, 1.327, s * 1.18), arc(c, 1.327, s * 1.18), 0.039, 0.065);
    }
  }
  b.box(DARK, 0, 2.727, 0, 8.07, 0.142, 2.72);
  for (const s of sides) {
    b.box(JADE, 0, 2.887, 1.238 * s, 8.04, 0.19, 0.24);
    for (let j = -8; j <= 8; j++) {
      b.box(JADE, j * 0.469, 3.07, s * 1.238, 0.296, 0.221, 0.235);
      b.box(DARK, j * 0.469, 3.187, s * 1.238, 0.33, 0.042, 0.26);
    }
    for (const d of sides) {
      const x = d * 2.687,
        z = s * 1.174;
      b.box(WOOD, x, 2.218, z, 0.081, 0.644, 0.074);
      b.box(GOLD, x, 2.115, z, 0.149, 0.063, 0.081);
      b.box(DARK, x, 2.014, z, 0.341, 0.092, 0.102);
      for (const j of [-1, 0, 1]) b.box(WOOD, x + j * 0.111, 2.204, z, 0.057, 0.314, 0.093);
      b.box(DARK, x, 2.388, z, 0.412, 0.069, 0.124);
    }
    banner(b, s * 2.82, 4.13, 0.06, s, 0.805);
    for (const x of [-1.68, -0.56, 0.56, 1.68]) {
      pillar(b, x, 2.79, s * 0.985, 1.394);
      b.box(RED, x, 3.51, s * 0.985, 0.155, 0.989, 0.155);
    }
    for (const x of [-1.12, 0, 1.12]) windowBay(b, x, 3.01, s * 0.735, 1.04, s);
    b.box(TRIM, 0, 4.072, s * 1.014, 3.93, 0.149, 0.23);
    for (const x of [-1.77, 1.77]) lantern(b, x, 4.01, s * 1.153, 0.97);
  }
  b.box(WOOD, 0, 3.503, 0, 3.38, 1.41, 1.434);
  roof(b, 0, 0, 4.184, 2.273, 1.391, 0.773, 1.362, 0.265);
}

const jadeGate = palette({ [JADE]: [183, 190, 177], [RED]: [145, 43, 27], [OAK]: [89, 54, 33] });
function templeColor(m, u, v) {
  if (m === DARK) return innColor(m, u, v).map((c, i) => c + [1, 31, 15][i]);
  return jadeGate(m, u, v);
}

/** 石灯有镂空灯室和四角攒尖小盖，沿山门两翼对称排布。 */
function stoneLamp(b, x, z) {
  lathe(
    b,
    JADE,
    x,
    z,
    [
      [0, 0.26],
      [0.13, 0.26],
      [0.204, 0.148],
      [0.51, 0.094],
      [0.632, 0.222]
    ],
    8
  );
  b.box(JADE, x, 0.67, z, 0.48, 0.093, 0.48);
  b.box(LIGHT, x, 0.853, z, 0.24, 0.286, 0.24);
  for (const i of sides) for (const j of sides) b.box(WOOD, x + i * 0.153, 0.85, z + j * 0.153, 0.047, 0.31, 0.047);
  b.box(DARK, x, 1.012, z, 0.612, 0.063, 0.612);
  lathe(
    b,
    JADE,
    x,
    z,
    [
      [1.03, 0.315],
      [1.152, 0.159],
      [1.278, 0.053],
      [1.325, 0.083],
      [1.433, 0.009]
    ],
    8
  );
}

function mountainGate(b) {
  for (let i = 0; i < 4; i++) b.box(JADE, 0, 0.047 * (i + 1), 0, 3.774 - 0.134 * i, 0.094 * (i + 1), 2.32 - 0.414 * i);
  for (const s of sides) {
    const x = s * 1.35;
    stoneLamp(b, 2.149 * s, -0.667);
    for (const z of [-0.362, 0.362]) {
      b.box(JADE, x, 0.517, z, 0.477, 0.289, 0.465);
      lathe(
        b,
        JADE,
        x,
        z,
        [
          [0.64, 0.273],
          [0.72, 0.274],
          [0.833, 0.166]
        ],
        8
      );
      lathe(
        b,
        RED,
        x,
        z,
        [
          [0.805, 0.146],
          [2.69, 0.118]
        ],
        12
      );
      for (const y of [0.848, 2.02, 2.244])
        lathe(
          b,
          GOLD,
          x,
          z,
          [
            [y, 0.153],
            [y + 0.041, 0.153]
          ],
          12
        );
      for (let j = 0; j < 3; j++) b.box(j === 1 ? TRIM : WOOD, x, 2.28 + j * 0.137, z, 0.51 + j * 0.301, 0.132, 0.418 + j * 0.16);
      for (const d of sides) b.beam(RED, [x, 1.841, z], [x + 0.579 * d, 2.304, z], 0.092, 0.133);
    }
    b.box(WOOD, 0, 2.309, s * 0.394, 4.563, 0.215, 0.226);
    b.box(TRIM, 0, 2.337, s * 0.515, 4.499, 0.129, 0.021);
    b.box(RED, 0, 2.584, s * 0.413, 4.69, 0.124, 0.282);
    for (let i = -9; i <= 9; i++) b.box(OAK, i * 0.243, 2.456, s * 0.406, 0.057, 0.161, 0.139);
    // 横枋下方的卷云雀替和圆形金徽。
    const front = 0.518 * s;
    for (const d of sides) {
      const scroll = steps(12, (t) => [d * (1.289 - 0.651 * t), 2.159 - 0.226 * (1 - t) ** 3 + 0.038 * sin(t * PI * 3), front]);
      b.tube(RED, scroll, 0.048, 7);
      b.tube(
        GOLD,
        steps(18, (t) => [d * (0.757 + 0.093 * cos(2 * PI * t)), 2.078 + 0.093 * sin(2 * PI * t), front]),
        0.015,
        6,
        false
      );
    }
    b.tube(
      TRIM,
      [
        [0, 2.29, s * 0.489],
        [0, 2.29, s * 0.594]
      ],
      0.276,
      24
    );
    b.tube(
      GOLD,
      steps(24, (t) => [0.255 * cos(2 * PI * t), 2.29 + 0.255 * sin(2 * PI * t), s * 0.598]),
      0.021,
      7,
      false
    );
    for (const d of sides) b.beam(GOLD, [d * 0.164, 2.218, s * 0.61], [0, 2.411, s * 0.61], 0.043, 0.027);
    // 檐下铜铃和流苏。
    for (const z of [-0.571, 0.571]) {
      const x = s * 2.118;
      lathe(
        b,
        GOLD,
        x,
        z,
        [
          [1.894, 0.125],
          [1.939, 0.123],
          [1.988, 0.086],
          [2.114, 0.082],
          [2.158, 0.026],
          [2.317, 0.018]
        ],
        10
      );
      lathe(
        b,
        RED,
        x,
        z,
        [
          [1.567, 0.049],
          [1.784, 0.016],
          [1.913, 0.019]
        ],
        8
      );
    }
  }
  b.box(WOOD, 0, 2.652, 0, 4.51, 0.143, 1.261);
  roof(b, 0, 0, 2.735, 2.61, 1.113, 0.623, 1.76, 0.389);
}

/** 开敞铺面留出纵深，背墙和山墙也有窗格，方便旋转摆放。 */
function shopFrame(b, w, y) {
  b.box(DARK, 0, 0.072, 0, w + 0.276, 0.144, 2.51);
  b.box(OAK, 0, 0.166, 0, w + 0.22, 0.061, 2.463);
  b.box(WOOD, 0, y / 2 + 0.09, 0.98, w, y - 0.15, 0.122);
  for (const x of [-0.32 * w, 0, 0.32 * w]) windowBay(b, x, 0.46, 1.034, w * 0.286, 1);
  for (const s of sides) {
    const x = (s * w) / 2;
    b.box(OAK, x, y / 2 + 0.085, 0.206, 0.103, y - 0.169, 1.574);
    b.box(WOOD, x, y * 0.49, 0.21, 0.115, 0.87, 1.01);
    b.box(LIGHT, x, y * 0.51, 0.21, 0.132, 0.677, 0.818);
    for (let i = -2; i <= 2; i++) b.box(WOOD, x, y * 0.51, 0.21 + 0.141 * i, 0.161, 0.697, 0.03);
    for (const h of [-0.212, 0.212]) b.box(WOOD, x, y * 0.51 + h, 0.21, 0.164, 0.028, 0.83);
    for (const z of [-0.981, 0.967]) pillar(b, x, 0.19, z, y - 0.213);
    b.box(TRIM, 0, y - 0.131, s * 0.993, w + 0.355, 0.211, 0.213);
    b.box(WOOD, x, y - 0.127, 0, 0.18, 0.24, 2.257);
    b.beam(OAK, [x, y - 0.598, -0.981], [x - s * 0.582, y - 0.131, -0.981], 0.098, 0.112);
  }
  b.box(WOOD, 0, y - 0.012, 0, w + 0.399, 0.092, 2.308);
}

/** 瓷罐、砂锅与幼苗共用矮腹器形。 */
function pot(b, x, y, z, r, m, herbs = false) {
  lathe(
    b,
    m,
    x,
    z,
    [
      [0, 0.634],
      [0.217, 0.879],
      [1.114, 1],
      [1.437, 0.668],
      [1.6, 0.621],
      [1.717, 0.777]
    ].map(([h, w]) => [y + h * r, w * r]),
    10
  );
  if (!herbs) {
    lathe(
      b,
      GOLD,
      x,
      z,
      [
        [y + 1.714 * r, 0.793 * r],
        [y + 1.87 * r, 0.692 * r],
        [y + 2.014 * r, 0.164 * r]
      ],
      10
    );
    return;
  }
  for (let i = 0; i < 11; i++) {
    const a = i * 2.4,
      len = 1.526 + (i % 4) * 0.51;
    const point = (t, side) => [
      x + r * (len * t * cos(a) + side * sin(a)),
      y + r * (1.6 + (3 + (i % 3)) * t - 2.7 * t * t),
      z + r * (len * t * sin(a) - side * cos(a))
    ];
    for (const s of sides) b.quad(JADE, point(0, 0), point(0.5, 0.38), point(1, 0), point(0.5, -0.38), [s * cos(a), s, s * sin(a)]);
  }
}

const herbColor = palette({ [JADE]: [67, 132, 86], [OAK]: [157, 89, 47], [RED]: [163, 53, 32] });
/** 药柜铜拉手、青瓷药罐、折褶布棚与晒药匾。 */
function herbShop(b) {
  shopFrame(b, 3.32, 1.978);
  roof(b, 0, 0.064, 2.034, 2.047, 1.373, 0.711, 1.174, 0.189);
  b.box(WOOD, 0, 1.015, 0.559, 3.18, 1.613, 0.677);
  for (let j = 0; j < 5; j++)
    for (let i = -5; i <= 5; i++) {
      const x = i * 0.279,
        y = 0.482 + 0.237 * j;
      b.box(OAK, x, y, 0.189, 0.257, 0.213, 0.127);
      b.box(GOLD, x, y - 0.036, 0.115, 0.085, 0.031, 0.033);
      b.box(LIGHT, x, y + 0.046, 0.123, 0.122, 0.036, 0.01);
    }
  b.box(WOOD, 0, 1.604, 0.071, 3.138, 0.077, 0.284);
  for (let i = -6; i <= 6; i++) pot(b, 0.227 * i, 1.646, 0.083, 0.083, i % 2 ? JADE : LIGHT);
  b.box(OAK, -0.31, 0.49, -0.827, 2.226, 0.588, 0.518);
  b.box(WOOD, -0.31, 0.805, -0.827, 2.339, 0.078, 0.599);
  for (const x of [-1.09, -0.31, 0.47]) {
    b.box(WOOD, x, 0.504, -1.093, 0.662, 0.437, 0.024);
    b.box(TRIM, x, 0.504, -1.11, 0.573, 0.342, 0.018);
  }
  for (const x of [-1.172, -0.918, 0.49]) pot(b, x, 0.842, -0.872, 0.11, x < 0 ? LIGHT : JADE);
  for (const x of [-0.519, -0.098]) {
    lathe(
      b,
      OAK,
      x,
      -0.882,
      [
        [0.847, 0.163],
        [0.906, 0.188]
      ],
      14
    );
    oval(b, x < -0.25 ? RED : JADE, x, 0.897, -0.882, 0.163, 0.054, 0.163, 10);
  }
  // 前缘做出连续弧形垂边，浅色压线标示布幅。
  for (let i = -4; i <= 4; i++) {
    const x = i * 0.348;
    const edge = (u, t) => [x + (u - 0.5) * 0.348, 1.936 - 0.298 * t - 0.053 * sin(PI * t) + 0.022 * sin(PI * u), -0.966 - 0.521 * t];
    for (let j = 0; j < 6; j++) {
      const u = j / 6,
        v = (j + 1) / 6;
      for (let k = 0; k < 3; k++) {
        const cloth = [edge(u, k / 3), edge(v, k / 3), edge(v, (k + 1) / 3), edge(u, (k + 1) / 3)];
        b.quad(JADE, ...cloth, [0, 1, -1]);
        b.quad(JADE, ...cloth.map(([x, y, z]) => [x, y - 0.012, z]), [0, -1, 1]);
      }
      const hem = (t) => [edge(t, 1)[0], 1.549 - 0.079 * sin(PI * t), -1.497];
      b.quad(JADE, edge(u, 1), edge(v, 1), hem(v), hem(u), [0, 0, -1]);
      b.beam(LIGHT, hem(u), hem(v), 0.019, 0.016);
    }
    b.tube(
      LIGHT,
      steps(4, (t) => edge(0, t)),
      0.009,
      5
    );
  }
  for (const s of sides) {
    b.tube(
      WOOD,
      [
        [1.59 * s, 1.205, -0.971],
        [1.59 * s, 1.649, -1.494]
      ],
      0.032,
      7
    );
    lantern(b, s * 1.58, 1.652, -1.321, 0.744);
    pot(b, 1.54 * s, 0, -1.262, 0.197, DARK, true);
  }
  b.box(DARK, 1.135, 0.065, -1.346, 0.647, 0.13, 0.34);
}

/** 矮瓦坡棚与高烟囱错开，炉膛、砧台和炭筐组成临街作坊。 */
function smithy(b) {
  shopFrame(b, 3.318, 1.742);
  const ridge = (x, t, s) => [x, 2.282 - 0.571 * t + 0.054 * t ** 4, 0.21 + (s < 0 ? -1.635 : 1.166) * t];
  for (const s of sides) {
    for (let i = -16; i < 16; i++) {
      const x = i * 0.126;
      const tiles = [ridge(x, 0, s), ridge(x + 0.126, 0, s), ridge(x + 0.126, 1, s), ridge(x, 1, s)];
      b.quad(DARK, ...tiles, [0, 1, s]);
      b.quad(WOOD, ...tiles.map(([x, y, z]) => [x, y - 0.051, z]), [0, -1, -s]);
      b.tube(DARK, [ridge(x, 0, s), ridge(x, 1, s)], 0.022, 6, false);
    }
    b.box(WOOD, 0, 1.718, ridge(0, 1, s)[2], 4.098, 0.123, 0.101);
    for (const x of [-2.008, 2.008]) {
      b.tube(DARK, [ridge(x, 0, s), ridge(x, 1, s)], 0.057, 8);
      b.triangle(OAK, [ridge(x, 0, s), ridge(x, 1, s), [x, 1.747, 0.21]], [x, 0, 0]);
    }
  }
  b.box(DARK, 0, 2.291, 0.21, 4.158, 0.112, 0.124);
  const x = -0.927;
  b.box(JADE, x, 1.446, 0.124, 0.729, 2.886, 0.77);
  b.box(DARK, x, 2.789, 0.124, 0.865, 0.154, 0.877);
  b.box(JADE, x, 2.932, 0.124, 0.741, 0.194, 0.787);
  b.box(WOOD, x, 3.035, 0.124, 0.541, 0.014, 0.542);
  b.box(JADE, x, 0.43, -0.426, 1.296, 0.531, 1.263);
  b.box(DARK, x, 0.737, -0.431, 1.391, 0.112, 1.347);
  b.box(RED, x, 1.052, -0.334, 0.868, 0.628, 0.208);
  for (const s of sides) b.box(JADE, x + s * 0.523, 1.089, -0.509, 0.277, 0.758, 0.691);
  b.box(JADE, x, 1.482, -0.461, 1.348, 0.247, 0.89);
  for (let i = -3; i <= 3; i++) {
    const a = x + i * 0.097;
    const h = 0.217 + 0.251 * (1 - abs(i) / 4) + 0.043 * sin(i * 5);
    loft(
      b,
      i % 2 ? GOLD : RED,
      [
        [a, 0.786, -0.734, 0.084],
        [a, 0.903, -0.702, 0.075],
        [a + 0.047, 0.805 + h, -0.667, 0.008]
      ],
      8
    );
    loft(
      b,
      GOLD,
      [
        [a, 0.803, -0.829, 0.055],
        [a, 0.882, -0.824, 0.05],
        [a - 0.033, 0.814 + 0.52 * h, -0.822, 0.009]
      ],
      7
    );
    b.tube(
      WOOD,
      [
        [a, 0.825, -1.026],
        [a, 0.825, -0.856]
      ],
      0.039,
      7
    );
  }
  // 炉口上方的拱砖与炉基交错砌缝。
  for (let i = 0; i < 11; i++) {
    const point = (t) => [x + 0.493 * cos((PI * t) / 11), 1.128 + 0.347 * sin((PI * t) / 11), -0.911];
    b.beam(JADE, point(i + 0.02), point(i + 0.98), 0.167, 0.136);
  }
  for (let j = 0; j < 3; j++)
    for (let i = 0; i < 4; i++) {
      const n = j % 2 ? 3 : 4;
      if (i < n) b.box(JADE, x + ((i - (n - 1) / 2) * 1.28) / n, 0.284 + j * 0.165, -1.069, 1.28 / n - 0.013, 0.148, 0.056);
    }
  // 悬挂蹄铁，门楣压条。
  b.box(OAK, 0, 1.665, -1.429, 3.974, 0.056, 0.064);
  for (const x of [0.483, 0.868, 1.253]) {
    b.tube(
      WOOD,
      [
        [x, 1.65, -1.434],
        [x, 1.51, -1.434]
      ],
      0.018,
      6
    );
    b.tube(
      DARK,
      steps(12, (t) => [x + 0.103 * cos((0.738 + 1.523 * t) * PI), 1.431 + 0.114 * sin((0.738 + 1.523 * t) * PI), -1.429]),
      0.026,
      7
    );
    b.tube(
      OAK,
      [
        [x - 0.103, 1.492, -1.433],
        [x + 0.102, 1.492, -1.433]
      ],
      0.013,
      6
    );
  }
  b.box(WOOD, 0.782, 1.013, 0.72, 1.583, 1.577, 0.492);
  for (const y of [0.46, 0.978, 1.471]) {
    b.box(OAK, 0.76, y, -0.037, 1.537, 0.084, 0.52);
    for (let i = 0; i < 5; i++) b.box(DARK, 0.316 + 0.227 * i, y + 0.095, -0.096, 0.2, 0.096, 0.34);
  }
  lathe(
    b,
    OAK,
    0.562,
    -0.876,
    [
      [0.193, 0.33],
      [0.651, 0.273]
    ],
    12
  );
  for (const y of [0.274, 0.562])
    lathe(
      b,
      DARK,
      0.562,
      -0.876,
      [
        [y, 0.332],
        [y + 0.043, 0.332]
      ],
      12
    );
  b.box(DARK, 0.564, 0.68, -0.874, 0.561, 0.119, 0.402);
  b.box(DARK, 0.564, 0.79, -0.874, 0.334, 0.201, 0.309);
  b.box(DARK, 0.53, 0.926, -0.874, 0.695, 0.162, 0.342);
  const horn = [
    [0.834, 0.91, 0.091],
    [0.981, 0.946, 0.06],
    [1.156, 0.993, 0.012]
  ];
  for (let j = 0; j < 2; j++) {
    const p = (i, k) => [horn[i][0], horn[i][1] + horn[i][2] * sin((k * PI) / 5), -0.874 + 1.45 * horn[i][2] * cos((k * PI) / 5)];
    for (let k = 0; k < 10; k++)
      b.quad(DARK, p(j, k), p(j + 1, k), p(j + 1, k + 1), p(j, k + 1), [0, sin(((k + 0.5) * PI) / 5), cos(((k + 0.5) * PI) / 5)]);
  }
  b.tube(
    OAK,
    [
      [0.161, 1.046, -0.823],
      [0.66, 1.046, -0.941]
    ],
    0.029,
    8
  );
  b.box(DARK, 0.662, 1.088, -0.941, 0.149, 0.166, 0.247);
  for (const z of [-0.981, -0.673])
    for (let j = 0; j < 3; j++)
      b.tube(
        OAK,
        [
          [1.146, 0.284 + j * 0.183, z],
          [1.583, 0.284 + j * 0.183, z]
        ],
        0.089,
        8
      );
  b.box(TRIM, 0.259, 1.583, -1.046, 1.785, 0.12, 0.051);
}

/** 镖局的院墙、垂花正门、铜环和双面镖旗围出前院。 */
function escortHall(b) {
  b.box(DARK, 0, 0.133, 0.08, 4.97, 0.266, 2.792);
  b.box(OAK, 0, 0.289, 0.08, 4.917, 0.068, 2.696);
  b.box(WOOD, 0, 1.273, 0.555, 4.37, 1.938, 1.574);
  for (const s of sides) {
    for (const x of [-1.68, -0.831, 0, 0.831, 1.68]) windowBay(b, x, 0.786, 0.555 + s * 0.793, 0.795, s);
    b.box(WOOD, 0, 1.984, 0.555 + s * 0.964, 4.627, 0.237, 0.204);
    b.box(JADE, 1.762 * s, 0.956, -0.982, 1.231, 1.319, 0.276);
    b.box(DARK, 1.762 * s, 1.628, -0.982, 1.331, 0.101, 0.466);
    b.box(JADE, 2.344 * s, 0.963, 0.177, 0.144, 1.319, 2.429);
    b.box(DARK, 2.344 * s, 1.648, 0.177, 0.309, 0.102, 2.449);
    for (let i = 0; i < 9; i++)
      b.tube(
        DARK,
        [
          [s * (1.181 + i * 0.151), 1.676, -0.747],
          [s * (1.181 + i * 0.151), 1.627, -1.27]
        ],
        0.051,
        7
      );
    for (const x of [0.975, 2.14]) pillar(b, x * s, 0.31, -0.346, 1.882);
    pillar(b, 1.023 * s, 0.295, -1.201, 1.465);
    b.box(RED, s * 0.446, 1.007, -1.079, 0.865, 1.38, 0.125);
    for (const y of [0.413, 1.593]) b.box(WOOD, s * 0.446, y, -1.16, 0.888, 0.088, 0.065);
    for (const y of [0.509, 0.691, 1.384, 1.527])
      for (let j = 0; j < 4; j++)
        b.tube(
          GOLD,
          [
            [s * (0.131 + j * 0.192), y, -1.136],
            [s * (0.131 + j * 0.192), y, -1.199]
          ],
          0.031,
          7
        );
    b.tube(
      GOLD,
      steps(16, (t) => [s * 0.23 + 0.115 * cos(2 * PI * t), 1.042 + 0.115 * sin(2 * PI * t), -1.199]),
      0.024,
      7,
      false
    );
    b.box(GOLD, s * 0.231, 1.157, -1.171, 0.084, 0.104, 0.128);
    lantern(b, 1.137 * s, 1.767, -1.397, 0.922);
    lathe(
      b,
      DARK,
      s * 2.023,
      -1.409,
      [
        [0, 0.208],
        [0.394, 0.146],
        [0.581, 0.219],
        [0.673, 0.102]
      ],
      8
    );
    b.tube(
      WOOD,
      [
        [s * 2.023, 0.573, -1.409],
        [s * 2.023, 2.874, -1.409]
      ],
      0.033,
      8
    );
    banner(b, s * 2.023, 2.899, -1.409, s, 0.618, TRIM);
    const x = 1.624 * s;
    b.box(DARK, x, 0.399, -1.124, 1.018, 0.151, 0.074);
    b.tube(
      WOOD,
      [
        [x, 1.082, -1.105],
        [x, 1.082, -1.149]
      ],
      0.359,
      24
    );
    b.tube(
      GOLD,
      steps(24, (t) => [x + 0.291 * cos(t * PI * 2), 1.082 + 0.291 * sin(t * PI * 2), -1.159]),
      0.018,
      7,
      false
    );
    for (let j = 0; j < 6; j++) {
      const a = (j * PI) / 3;
      b.beam(OAK, [x, 1.082, -1.166], [x + 0.271 * cos(a), 1.082 + 0.271 * sin(a), -1.166], 0.054, 0.029);
    }
    b.tube(
      GOLD,
      [
        [x, 1.082, -1.162],
        [x, 1.082, -1.21]
      ],
      0.075,
      10
    );
    for (let j = 0; j < 6; j++) b.box(WOOD, 2.433 * s, 0.926, -0.832 + j * 0.408, 0.047, 1.267, 0.068);
  }
  for (let i = 0; i < 3; i++) b.box(DARK, 0, 0.052 * (i + 1), -1.677 + 0.116 * i, 1.83 - i * 0.132, 0.104 * (i + 1), 0.327);
  b.box(WOOD, 0, 1.701, -1.187, 2.502, 0.174, 0.351);
  roof(b, 0, 0.495, 2.245, 2.596, 1.381, 0.832, 1.613, 0.224);
  roof(b, 0, -1.063, 1.809, 1.363, 0.693, 0.439, 0.691, 0.172);
}

/** 台阶按实际踏面高度放样，开放梯底，栏杆与两侧斜梁同坡。 */
function stairs(b) {
  for (let i = 0; i < 10; i++) {
    const x = -1.35 + i * 0.3,
      y = 0.16 * (i + 1);
    b.box(OAK, x, y - 0.047, 0, 0.3, 0.094, 1.382);
    b.box(WOOD, x - 0.111, y - 0.12, 0, 0.044, 0.089, 1.337);
    b.box(GOLD, x - 0.139, y - 0.027, 0, 0.018, 0.015, 1.391);
  }
  for (const s of sides) {
    const z = 0.67 * s;
    b.beam(WOOD, [-1.367, 0.085, z], [1.428, 1.576, z], 0.17, 0.132);
    for (const d of [0.259, 0.497]) b.beam(d > 0.4 ? RED : WOOD, [-1.423, d + 0.111, z], [1.417, d + 1.626, z], 0.069, 0.091);
    for (let i = 0; i < 10; i++) {
      const x = -1.35 + i * 0.3,
        y = 0.16 * (i + 1);
      if (i % 3) {
        b.box(OAK, x, y + 0.25, z, 0.042, 0.538, 0.044);
        b.box(GOLD, x, y + 0.372, z, 0.077, 0.081, 0.076);
        continue;
      }
      b.box(RED, x, y + 0.221, z, 0.119, 0.691, 0.119);
      b.box(WOOD, x, y + 0.491, z, 0.166, 0.086, 0.154);
      b.box(GOLD, x, y + 0.524, z, 0.169, 0.024, 0.157);
      lathe(
        b,
        WOOD,
        x,
        z,
        [
          [y + 0.53, 0.077],
          [y + 0.55, 0.053]
        ],
        8
      );
    }
    b.box(WOOD, 1.347, 0.752, z, 0.167, 1.504, 0.158);
    b.box(DARK, 1.347, 0.101, z, 0.244, 0.202, 0.207);
    b.beam(OAK, [0.447, 0.965, z], [1.336, 0.144, z], 0.094, 0.105);
  }
}

/** 木框铁栅四面通透，顶面用疏栅留出俯视视线。 */
function cage(b) {
  for (let i = -4; i <= 4; i++) b.box(OAK, 0.163 * i, 0.129, 0, 0.159, 0.081, 1.286);
  for (const s of sides) {
    for (const y of [0.139, 1.458]) {
      b.box(WOOD, 0, y, s * 0.626, 1.576, 0.149, 0.138);
      b.box(WOOD, 0.722 * s, y, 0, 0.131, 0.142, 1.269);
      for (const x of [-0.696, 0.696]) {
        b.box(DARK, x, y, s * 0.634, 0.224, 0.16, 0.183);
        b.tube(
          GOLD,
          [
            [x, y, s * 0.713],
            [x, y, s * 0.741]
          ],
          0.03,
          8
        );
      }
    }
    for (const x of [-0.722, 0.722]) {
      b.box(WOOD, x, 0.792, s * 0.628, 0.119, 1.584, 0.121);
      for (const h of [0.271, 1.335]) b.box(DARK, x, h, s * 0.628, 0.149, 0.094, 0.152);
    }
    for (let j = -3; j <= 3; j++)
      b.tube(
        DARK,
        [
          [0.715 * s, 0.168, j * 0.152],
          [0.715 * s, 1.403, j * 0.152]
        ],
        0.024,
        8
      );
    for (let i = -4; i <= 4; i++) {
      const x = 0.141 * i;
      b.tube(
        DARK,
        [
          [x, 0.156, 0.622 * s],
          [x, 1.421, 0.622 * s]
        ],
        0.023,
        8
      );
    }
    b.box(DARK, 0, 0.704, s * 0.636, 1.358, 0.062, 0.061);
    b.box(DARK, s * 0.718, 0.704, 0, 0.061, 0.062, 1.229);
  }
  for (let i = -4; i <= 4; i++)
    b.tube(
      DARK,
      [
        [0.143 * i, 1.451, -0.63],
        [0.143 * i, 1.451, 0.63]
      ],
      0.023,
      8
    );
  for (const x of [-0.413, 0.413]) b.box(OAK, x, 0.846, -0.656, 0.074, 1.28, 0.073);
  for (const y of [0.251, 1.322]) b.box(OAK, 0, y, -0.656, 0.884, 0.077, 0.074);
  b.box(GOLD, 0.402, 0.773, -0.707, 0.207, 0.142, 0.053);
  b.tube(
    DARK,
    steps(14, (t) => [0.398 + 0.064 * cos(2 * PI * t), 0.686 + 0.086 * sin(2 * PI * t), -0.754]),
    0.017,
    6,
    false
  );
  b.box(GOLD, 0.395, 0.621, -0.756, 0.157, 0.115, 0.049);
  b.box(RED, 0.396, 0.619, -0.788, 0.039, 0.066, 0.017);
}

function silkColor(m, u, v) {
  if (m === JADE) {
    const x = ((u * 6) % 1) - 0.5,
      y = ((v * 4) % 1) - 0.5;
    const petal = 0.254 + 0.079 * cos(6 * Math.atan2(y, x));
    return abs(Math.hypot(x, y) - petal) < 0.028 || Math.min(u, v, 1 - u, 1 - v) < 0.038
      ? [225, 171, 88]
      : [36, 110 + 12 * sin(22 * u), 114];
  }
  if (m === RED) return [157 + 21 * sin(u * PI * 2), 38, 47];
  return color(m, u, v);
}

/** 半卷罗帐配雕花围板，架顶留空，保留普通画布上的衾枕细节。 */
function bed(b) {
  b.box(WOOD, 0, 0.251, 0, 1.962, 0.157, 1.226);
  b.box(GOLD, 0, 0.302, 0, 1.978, 0.026, 1.244);
  b.box(LIGHT, 0, 0.394, 0, 1.852, 0.151, 1.111);
  b.box(JADE, 0.248, 0.483, 0, 1.295, 0.115, 1.123);
  b.box(RED, -0.351, 0.544, 0, 0.154, 0.048, 1.126);
  b.box(GOLD, -0.275, 0.568, 0, 0.018, 0.014, 1.127);
  b.tube(
    RED,
    [
      [-0.694, 0.556, -0.392],
      [-0.694, 0.556, 0.392]
    ],
    0.115,
    16
  );
  for (const s of sides) {
    b.tube(
      GOLD,
      [
        [-0.694, 0.556, s * 0.324],
        [-0.694, 0.556, s * 0.357]
      ],
      0.118,
      16
    );
    b.box(WOOD, 0.93 * s, 0.586, 0, 0.069, 0.42, 1.129);
    b.box(TRIM, 0.967 * s, 0.591, 0, 0.026, 0.264, 1.038);
    b.box(WOOD, 0, 1.431, 0.579 * s, 2, 0.13, 0.097);
    b.box(TRIM, 0, 1.421, 0.631 * s, 1.889, 0.074, 0.018);
    b.box(WOOD, 0.932 * s, 1.445, 0, 0.094, 0.11, 1.192);
    for (const z of [-0.574, 0.574]) {
      const x = s * 0.922;
      b.box(WOOD, x, 0.74, z, 0.078, 1.48, 0.078);
      for (const h of [0.063, 0.329, 1.35, 1.507]) b.box(GOLD, x, h, z, 0.116, 0.042, 0.116);
      b.box(WOOD, x, 0.119, z, 0.137, 0.194, 0.136);
      for (let j = 0; j < 6; j++) {
        const t = (j + 0.5) / 6;
        loft(
          b,
          RED,
          [
            [s * (0.891 - 0.224 * t), 0.338, z, 0.033, 0.051],
            [s * (0.91 - 0.145 * t), 0.641, z, 0.027, 0.047],
            [s * (0.926 - 0.166 * t), 0.883, z, 0.028, 0.042],
            [s * (0.916 - 0.479 * t), 1.407, z, 0.055, 0.066]
          ],
          6
        );
      }
      b.box(GOLD, s * 0.841, 0.858, z, 0.231, 0.036, 0.107);
    }
  }
  b.box(WOOD, 0, 0.572, 0.579, 1.885, 0.337, 0.055);
  for (let j = -4; j <= 4; j++) {
    const x = j * 0.19;
    for (const s of sides) {
      b.beam(OAK, [x, 0.748, 0.574], [x + 0.094 * s, 1.037, 0.574], 0.029, 0.036);
      b.beam(OAK, [x, 1.396, 0.574], [x + 0.094 * s, 1.037, 0.574], 0.029, 0.036);
    }
  }
}

/** 城镇模型只导出有几何的色位，预览视角不影响图块旋转。 */
export const townProps = [
  {
    id: "city-gate",
    build: cityGate,
    color: fortress,
    names: ["城楼", "旗帜", "金饰", "城砖", "窗纸", "青瓦", "木饰", "檐枋"],
    eyeDirection: [0.39, 0.35, -1]
  },
  {
    id: "mountain-gate",
    build: mountainGate,
    color: templeColor,
    names: ["木构", "朱柱", "铜铃", "白石", "灯芯", "碧瓦", "木饰", "彩枋"],
    eyeDirection: [0.4, 0.36, -1]
  },
  { id: "herb-shop", build: herbShop, color: herbColor, names: ["木架", "灯笼", "铜饰", "药草布棚", "瓷器", "青瓦", "药柜", "柜饰"] },
  {
    id: "smithy",
    build: smithy,
    color: palette({ [JADE]: [101, 90, 82], [RED]: [246, 67, 19], [GOLD]: [255, 178, 52] }),
    names: ["木构", "炉火", "炽炭", "炉砖", "窗纸", "铁瓦", "原木", "彩枋"]
  },
  {
    id: "escort-hall",
    build: escortHall,
    names: ["梁柱", "朱门", "铜饰", "墙石", "窗纸", "青瓦", "木饰", "镖旗"],
    color: palette({ [JADE]: [225, 211, 180], [TRIM]: [26, 81, 101] }),
    eyeDirection: [0.37, 0.39, -1]
  },
  {
    id: "iron-cage",
    build: cage,
    color: palette({ [DARK]: [65, 70, 74] }, color),
    names: ["木框", "朱印", "黄铜", null, null, "铁栅", "木板"]
  },
  {
    id: "silk-bed",
    build: bed,
    color: silkColor,
    names: ["床架", "罗帐", "金饰", "锦被", "床褥", null, "花格", "雕板"],
    eyeDirection: [0.416, 0.598, -1]
  },
  {
    id: "timber-stairs",
    build: stairs,
    color,
    names: ["梯梁", "漆栏", "铜边", null, null, "石座", "踏板"],
    eyeDirection: [-0.586, 0.52, -1]
  }
].map((spec) => ({ occlusion: true, tileSize: 128, ...spec }));
