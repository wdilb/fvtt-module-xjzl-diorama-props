const [WOOD, RED, GOLD, JADE, LIGHT, DARK, OAK, TRIM] = [0, 1, 2, 3, 4, 5, 6, 7];
const sides = [-1, 1];
const steps = (n, fn) => Array.from({ length: n + 1 }, (_, i) => fn(i / n));
const { sin, cos, PI, abs } = Math;

/** 小图集以颜色区分轮廓，近看保留木纹、织纹和金线回边。 */
function color(m, u, v) {
  const base = [
    [76, 39, 26],
    [182, 49, 32],
    [228, 168, 74],
    [35, 103, 98],
    [248, 217, 157],
    [44, 58, 70],
    [164, 95, 47],
    [28, 77, 81]
  ][m];
  const edge = Math.min(v, 1 - v);
  if (m === TRIM && (edge < 0.065 || abs(abs(((u * 5) % 1) - 0.5) + abs(v - 0.5) - 0.34) < 0.045)) return [225, 175, 85];
  const grain = m === WOOD || m === OAK ? sin(v * 97 + 2 * sin(u * 8)) * 7 : sin(u * 45) * 3;
  return base.map((c) => c + grain - 18 * Math.exp(-edge * 32));
}

/** 水平椭圆截面逐层放样。相邻圈共享环向法线，折角沿高度保留明确转折。 */
function loft(b, m, rows, segments = 12) {
  const rings = rows.map(([x, y, z, rx, rz = rx]) => steps(segments, (t) => [x + rx * cos(2 * PI * t), y, z + rz * sin(2 * PI * t)]));
  const bands = [];
  for (let j = 1; j < rings.length; j++) {
    const a = rings[j - 1],
      c = rings[j];
    const normals = steps(segments, (t) => {
      const i = Math.round(t * segments),
        k = t * 2 * PI;
      const nx = cos(k) / (rows[j][3] + rows[j - 1][3]);
      const nz = sin(k) / ((rows[j][4] ?? rows[j][3]) + (rows[j - 1][4] ?? rows[j - 1][3]));
      const ny = ((a[i][0] - c[i][0]) * nx + (a[i][2] - c[i][2]) * nz) / (c[i][1] - a[i][1]);
      return [nx, ny, nz].map((v) => v / Math.hypot(nx, ny, nz));
    });
    bands.push(normals);
  }
  // 只跨平缓的截面做法线插值，蹄缘、坛口等折角仍保留硬边。
  function blend(a, c) {
    if (!c || a.reduce((sum, v, k) => sum + v * c[k], 0) < 0.54) return a;
    const n = a.map((v, k) => v + c[k]);
    return n.map((v) => v / Math.hypot(...n));
  }
  for (let j = 0; j < bands.length; j++) {
    const a = rings[j],
      c = rings[j + 1],
      normals = bands[j];
    const lower = normals.map((n, i) => blend(n, bands[j - 1]?.[i]));
    const upper = normals.map((n, i) => blend(n, bands[j + 1]?.[i]));
    for (let i = 0; i < segments; i++) {
      const u = i / segments,
        v = (i + 1) / segments,
        y = j / bands.length,
        t = (j + 1) / bands.length;
      b.quad(
        m,
        a[i],
        a[i + 1],
        c[i + 1],
        c[i],
        normals[i],
        [
          [u, y],
          [v, y],
          [v, t],
          [u, t]
        ],
        [lower[i], lower[i + 1], upper[i + 1], upper[i]]
      );
    }
  }
  for (const j of [0, rows.length - 1])
    for (let i = 0; i < segments; i++) {
      b.triangle(m, [rows[j].slice(0, 3), rings[j][i], rings[j][i + 1]], [0, j ? 1 : -1, 0]);
    }
}

function lathe(b, m, x, z, profile, n) {
  loft(
    b,
    m,
    profile.map(([y, radius]) => [x, y, z, radius]),
    n
  );
}

function oval(b, m, x, y, z, w, h, d, n = 12) {
  loft(
    b,
    m,
    steps(6, (t) => {
      const a = (t - 0.5) * 3;
      return [x, y + h * sin(a), z, w * cos(a), d * cos(a)];
    }),
    n
  );
}

/** 四扇共用山水长卷，按远峰、江雾、近松分层，用全幅坐标保持跨扇连续。 */
function landscape(m, u, v) {
  if (m < 4) return color(m, u, v);
  const x = m - 4 + u,
    y = v;
  const mix = (a, c, t) => a.map((v, i) => v + (c[i] - v) * Math.min(1, Math.max(0, t)));
  const paper = [248, 226, 177],
    deep = [23, 53, 55];
  const grain = sin(63 * x + 13 * y) * sin(90 * y - 24 * x) + 0.42 * cos(218 * x);
  let ink = mix([209, 166, 117], paper, 0.45 + 2 * y);
  if (Math.hypot(x - 2.57, (y - 0.212) * 1.92) < 0.151) ink = [196, 65, 35];
  for (let i = 0; i < 4; i++) {
    const r = x + 1.63 * i;
    const ridge =
      0.34 +
      0.113 * i +
      0.11 * sin(3.7 * r) +
      0.045 * sin(11 * r) +
      0.026 * cos(21 * r) +
      0.009 * grain +
      0.19 * Math.exp(-((x - 2.38) ** 2) * 3) -
      0.18 * Math.exp(-((x - 0.61) ** 2) * 4);
    const fade = 0.54 + 0.076 * i + 0.003 * sin(x * 57);
    if (y < ridge || y > fade) continue;
    const brush = 0.043 * grain + 0.052 * sin(46 * x + sin(6 * y) * 12) + 0.037 * sin(133 * x + 31 * y);
    const wash = mix([155, 162, 139], [18, 68, 72], i / 3 + brush);
    ink = mix(ink, wash, Math.min(1, (fade - y) * 12) * (1 - 0.72 * ((y - ridge) / (fade - ridge)) ** 1.3));
  }
  if (y > 0.71) ink = mix(ink, [96, 143, 134], 0.27 + 0.09 * sin(270 * y + sin(x * 23)));
  // 江上归帆与雁群。
  const dx = x - 2.28;
  if (y > 0.781 && y < 0.8 && abs(dx) < 0.113 - (y - 0.781) * 2) ink = deep;
  if (y > 0.685 && y < 0.778 && dx > -0.008 && dx < (y - 0.685) * 0.71) ink = [121, 64, 39];
  for (const [a, h] of [
    [1.48, 0.205],
    [1.68, 0.155],
    [1.84, 0.235],
    [2.07, 0.182]
  ]) {
    const t = abs(x - a);
    if (t < 0.087 && abs(y - h + 0.02 * sin(t * 24)) < 0.006 - t * 0.046) ink = deep;
  }
  const bank = 0.93 - 0.19 * cos(x * 1.59) + 0.043 * sin(11 * x) + 0.008 * grain;
  if (y > bank) ink = mix(deep, [31, 81, 78], 0.32 + grain * 0.12);
  for (const [a, h, size] of [
    [0.21, 0.39, 0.42],
    [0.51, 0.58, 0.25],
    [0.79, 0.69, 0.19],
    [3.43, 0.63, 0.22],
    [3.82, 0.44, 0.37]
  ]) {
    const t = (y - h) / size,
      distance = abs(x - a + 0.055 * sin(t * 4));
    if (t < 0 || t > 1) continue;
    if (distance < 0.016 * t || (t < 0.82 && distance < size * (0.14 + 0.67 * t) * (0.75 + 0.28 * sin(37 * t) + 0.15 * grain)))
      ink = [21, 46, 45];
  }
  if (x > 3.71 && x < 3.83 && y > 0.095 && y < 0.174 && sin(157 * x) * sin(168 * y) < 0.58) ink = [175, 50, 32];
  return ink;
}

/** 用局部横轴依次折转屏扇，正反两面沿相同铰链拼接。 */
function screen(b) {
  for (let i = 0; i < 4; i++) {
    const point = (u, y, d = 0) => [(i + u - 2) * 0.6, y, (u - 0.5) * (i % 2 ? -0.36 : 0.36) + d];
    for (const s of sides) {
      const face = (m, a, c, y, h, d) =>
        b.quad(m, point(a, y, s * d), point(c, y, s * d), point(c, y + h, s * d), point(a, y + h, s * d), [0, 0, s]);
      face(WOOD, 0, 1, 0.12, 1.35, 0.02);
      face(GOLD, 0.06, 0.94, 0.32, 1.09, 0.022);
      face(4 + i, 0.078, 0.922, 0.333, 1.064, 0.024);
      face(JADE, 0.08, 0.92, 0.155, 0.12, 0.023);
      for (const y of [0.13, 0.295, 1.445]) b.tube(WOOD, [point(0, y, s * 0.023), point(1, y, s * 0.023)], 0.027, 6);
      for (const k of [0.25, 0.5, 0.75]) {
        b.quad(
          GOLD,
          point(k - 0.085, 0.215, s * 0.025),
          point(k, 0.17, s * 0.025),
          point(k + 0.085, 0.215, s * 0.025),
          point(k, 0.26, s * 0.025),
          [0, 0, s]
        );
      }
    }
    const crest = steps(12, (t) => point(t, 1.47 + 0.085 * sin(t * PI) ** 2));
    b.tube(WOOD, crest, 0.019, 8);
    b.tube(
      GOLD,
      crest.map(([x, y, z]) => [x, y + 0.014, z]),
      0.008,
      6
    );
    for (const t of [0.31, 0.5, 0.69]) {
      lathe(
        b,
        GOLD,
        point(t, 0)[0],
        point(t, 0)[2],
        [
          [1.452, 0.009],
          [1.472 + 0.081 * sin(t * PI) ** 2, 0.009]
        ],
        6
      );
    }
    if (!i) b.box(WOOD, ...point(0, 0.75), 0.07, 1.5, 0.08);
    b.box(WOOD, ...point(1, 0.75), 0.07, 1.5, 0.08);
    for (const u of i ? [1] : [0, 1]) {
      for (const y of [0.04, 0.36, 1.35, 1.48]) b.box(GOLD, ...point(u, y), 0.075, 0.045, 0.086);
    }
  }
}

/** 朱漆陈设架，错落的剪影和红缨使正侧面易于辨认。 */
function rack(b) {
  for (const s of sides) {
    const x = s * 0.76;
    b.box(WOOD, x, 0.062, 0, 0.19, 0.074, 0.58);
    for (const z of sides) {
      b.box(GOLD, x, 0.041, z * 0.23, 0.195, 0.029, 0.119);
      b.box(WOOD, x, 0.019, z * 0.23, 0.212, 0.038, 0.135);
      b.tube(
        RED,
        [
          [x, 0.08, z * 0.254],
          [x, 0.162, z * 0.204],
          [x, 0.208, z * 0.11],
          [x, 0.39, 0]
        ],
        0.029,
        8
      );
    }
    lathe(
      b,
      WOOD,
      x,
      0,
      [
        [1.1, 0.089],
        [1.16, 0.049],
        [1.207, 0.074],
        [1.293, 0.009]
      ],
      10
    );
    oval(b, GOLD, x, 1.207, 0, 0.077, 0.038, 0.077, 10);
    for (const y of [0.2, 0.93]) {
      b.tube(
        GOLD,
        steps(16, (t) => [x + 0.073 * cos(t * 2 * PI), y + 0.073 * sin(t * 2 * PI), -0.104]),
        0.014,
        6,
        false
      );
      oval(b, RED, x, y, -0.104, 0.052, 0.052, 0.037, 8);
    }
    b.box(RED, x, 0.57, 0, 0.106, 1.1, 0.12);
    for (const y of [0.12, 0.81, 1.09]) b.box(GOLD, x, y, 0, 0.14, 0.05, 0.145);
    for (const z of sides)
      b.tube(
        WOOD,
        [
          [x, 0.09, z * 0.22],
          [x, 0.4, 0]
        ],
        0.037,
        6
      );
    b.tube(
      RED,
      [
        [s * 0.62, 0.95, 0],
        [s * 0.85, 0.98, 0],
        [s * 0.91, 1.08, 0]
      ],
      0.045,
      6
    );
  }
  for (const y of [0.2, 0.93]) {
    b.box(WOOD, 0, y, 0, 1.7, 0.13, 0.17);
    b.box(TRIM, 0, y, 0, 1.46, 0.09, 0.18);
    for (const s of sides) b.box(GOLD, 0, y + s * 0.059, 0, 1.55, 0.013, 0.177);
  }
  for (let i = -2; i <= 2; i++) {
    const x = i * 0.27,
      h = 1.39 - abs(i) * 0.09;
    b.tube(
      OAK,
      [
        [x, 0.17, -0.13],
        [x, h, -0.13]
      ],
      0.026,
      8
    );
    for (const y of [0.2, 0.93, h]) b.box(GOLD, x, y, -0.104, 0.08, 0.058, 0.13);
    for (const j of [-1, 0, 1]) {
      loft(
        b,
        RED,
        [
          [x + 0.076 + j * 0.032, h - 0.204 + j * 0.013, -0.18, 0.006],
          [x + 0.065 + j * 0.024, h - 0.127, -0.18, 0.021],
          [x + 0.016 + j * 0.009, h - 0.012, -0.16, 0.016]
        ],
        6
      );
    }
    const rim = [
      [x - 0.075, h + 0.085, -0.13],
      [x, h + 0.3, -0.13],
      [x + 0.075, h + 0.085, -0.13],
      [x, h, -0.13]
    ];
    for (const s of sides)
      for (let k = 0; k < 4; k++) {
        b.triangle(k % 3 ? DARK : LIGHT, [rim[k], rim[(k + 1) % 4], [x, h + 0.09, -0.13 + s * 0.034]], [0, 0, s]);
      }
  }
}

/** 桥面和券底各自取样，桥洞保持贯通，栏杆随坡度分段。 */
function bridge(b) {
  const deck = (x) => 0.19 + 0.75 * (1 - (x / 3) ** 2);
  const arch = (x) => 0.72 * Math.sqrt(Math.max(0, 1 - (x / 2.4) ** 2));
  for (let i = -10; i < 10; i++) {
    const x = i * 0.3,
      t = (i + 1) * 0.3;
    const strip = (m, a, c, n) => b.quad(m, [...a, -0.95], [...c, -0.95], [...c, 0.95], [...a, 0.95], n);
    strip(WOOD, [x, arch(x)], [t, arch(t)], [0, -1, 0]);
    for (const s of sides) {
      const z = s * 0.95;
      b.quad(i % 2 ? OAK : RED, [x, arch(x), z], [t, arch(t), z], [t, deck(t), z], [x, deck(x), z], [0, 0, s]);
      b.beam(LIGHT, [x, arch(x) + 0.05, z], [t, arch(t) + 0.05, z], 0.11, 0.055);
      b.beam(WOOD, [x, deck(x), z], [t, deck(t), z], 0.08, 0.08);
      for (const y of [0.16, 0.43]) b.beam(RED, [x, deck(x) + y, z], [t, deck(t) + y, z], 0.056, 0.063);
      if (i % 2) {
        const at = (dx, h) => [x + dx, deck(x + dx) + h, z];
        for (const sign of sides) {
          b.beam(OAK, at(0, 0.404), at(sign * 0.155, 0.295), 0.037, 0.05);
          b.beam(OAK, at(0, 0.186), at(sign * 0.155, 0.295), 0.037, 0.05);
        }
        b.tube(
          LIGHT,
          steps(16, (t) => at(0.082 * cos(2 * PI * t), 0.295 + 0.082 * sin(2 * PI * t))),
          0.016,
          5,
          false
        );
      }
    }
    for (let j = -1; j <= 1; j++) {
      const z = j * 0.63;
      b.beam((i + j) % 3 ? LIGHT : OAK, [x, deck(x), z], [t, deck(t), z], 0.074, 0.626);
    }
  }
  for (const s of sides) {
    // 券心浮雕与放射形券石带。
    for (let i = -7; i <= 7; i++) {
      const x = i * 0.3;
      b.beam(WOOD, [x, arch(x), s * 0.982], [x * 1.026, arch(x) + 0.105, s * 0.982], 0.011, 0.009);
    }
    b.tube(
      OAK,
      [
        [0, 0.834, s * 0.943],
        [0, 0.834, s * 1.011]
      ],
      0.112,
      16
    );
    b.tube(
      LIGHT,
      steps(20, (t) => [0.097 * cos(2 * PI * t), 0.834 + 0.097 * sin(2 * PI * t), s * 1.012]),
      0.015,
      6,
      false
    );
    for (let i = 0; i < 8; i++) {
      const t = (i * PI) / 4;
      b.beam(LIGHT, [0, 0.834, s * 1.018], [0.079 * cos(t), 0.834 + 0.079 * sin(t), s * 1.018], 0.036, 0.019);
    }
    b.box(WOOD, s * 2.95, 0.1, 0, 0.1, 0.2, 1.9);
    for (let i = -5; i <= 5; i++) {
      const x = i * 0.6,
        y = deck(x),
        z = s * 0.95;
      b.box(RED, x, y + 0.25, z, 0.11, 0.55, 0.11);
      b.box(WOOD, x, y + 0.075, z, 0.15, 0.15, 0.15);
      b.box(LIGHT, x, y + 0.505, z, 0.15, 0.055, 0.15);
      if (i % 2 === 0 || abs(i) === 5) {
        lathe(
          b,
          LIGHT,
          x,
          z,
          [
            [y + 0.526, 0.048],
            [y + 0.554, 0.084],
            [y + 0.632, 0.056],
            [y + 0.698, 0.01]
          ],
          8
        );
        lathe(
          b,
          OAK,
          x,
          z,
          [
            [y + 0.55, 0.084],
            [y + 0.584, 0.081]
          ],
          8
        );
      } else
        lathe(
          b,
          OAK,
          x,
          z,
          [
            [y + 0.53, 0.071],
            [y + 0.574, 0.043]
          ],
          8
        );
    }
  }
}

function stone(m, u, v) {
  const value = [90, 149, 169, 0, 190, 0, 166][m] + 5 * sin(u * 15 + sin(v * 26)) - 24 * Math.exp(-Math.min(u, v, 1 - u, 1 - v) * 40);
  const moss = Math.max(0, sin(13 * u + sin(9 * v) * 2) + cos(17 * v + sin(7 * u)) - 0.56);
  return [value * 0.88 - 13 * moss, value * 0.99 - 5 * moss, value - 16 * moss];
}

/** 舟篷和车篷共用横向拱面，双面分开绘制以保留篷内阴影。 */
function canopy(b, left, right, base, radius, height, cloth, ribs, count) {
  const arc = (x) => steps(16, (t) => [x, base + height * sin(t * PI), radius * cos(t * PI)]);
  const a = arc(left),
    c = arc(right);
  const normal = (i) => {
    const y = radius * sin((i * PI) / 16),
      z = height * cos((i * PI) / 16);
    return [0, y / Math.hypot(y, z), z / Math.hypot(y, z)];
  };
  for (let i = 0; i < 16; i++) {
    const normals = [normal(i), normal(i), normal(i + 1), normal(i + 1)];
    b.quad(cloth, a[i], c[i], c[i + 1], a[i + 1], normals[0], undefined, normals);
    const inside = normals.map((n) => n.map((v) => -v));
    b.quad(WOOD, ...[a[i], c[i], c[i + 1], a[i + 1]].map(([x, y, z]) => [x, y - 0.012, z * 0.98]), inside[0], undefined, inside);
  }
  for (let k = 0; k <= count; k++) b.tube(ribs, arc(left + ((right - left) * k) / count), 0.023, 6);
  for (const s of sides) b.box(TRIM, (left + right) / 2, base, s * radius, right - left, 0.09, 0.048);
}

/** 篾编乌篷的横纵篾条交替压叠，舱板保留木纹。 */
function boatColor(m, u, v) {
  if (m !== DARK) return color(m, u, v);
  const x = 61 * u,
    y = 5 * v;
  const t = (Math.floor(x) + Math.floor(y)) % 2 ? x : y;
  const light = 14 * sin((t % 1) * PI) - 9 + 4 * cos((x * PI * 2) / 5);
  return [42 + light, 58 + light, 64 + light];
}

/** 以横截面放样出平底和上扬的船首尾，舷缘包铜。 */
function boat(b) {
  const section = (t) => {
    const x = 2 * t,
      w = 0.69 - 0.6 * t ** 4,
      y = 0.42 + 0.29 * t ** 4;
    return [
      [x, y, -w],
      [x, 0, -w * 0.61],
      [x, 0, w * 0.61],
      [x, y, w]
    ];
  };
  const hull = steps(20, (t) => section(2 * t - 1));
  for (let i = 0; i < 20; i++) {
    const a = hull[i],
      c = hull[i + 1];
    for (let j = 0; j < 3; j++) b.quad(WOOD, a[j], c[j], c[j + 1], a[j + 1], [0, -0.3, j - 1]);
    b.quad(OAK, a[0], a[3], c[3], c[0], [0, 1, 0]);
  }
  for (const s of sides) {
    b.quad(WOOD, ...hull[s < 0 ? 0 : 20], [s, 0, 0]);
    const line = hull.map((row) => row[s < 0 ? 0 : 3]);
    for (const f of [0.38, 0.73]) {
      b.tube(
        OAK,
        line.map(([x, y, z]) => [x, y * f, z * (0.61 + 0.39 * f)]),
        0.012,
        5
      );
    }
    b.tube(GOLD, line, 0.022, 6);
    b.tube(
      WOOD,
      line.map(([x, y, z]) => [x, y + 0.042, z]),
      0.038,
      6
    );
    for (const x of [-1.24, 1.3]) b.box(WOOD, x, 0.56, s * 0.37, 0.1, 0.19, 0.09);
    for (const x of [-0.97, 0.72]) b.box(WOOD, x, 0.6, s * 0.57, 0.07, 0.35, 0.07);
  }
  for (const x of [-1.24, 1.3]) b.box(OAK, x, 0.66, 0, 0.23, 0.055, 0.98);
  canopy(b, -1.01, 0.77, 0.74, 0.59, 0.69, DARK, OAK, 6);
  b.tube(
    WOOD,
    [
      [1.55, 0.54, 0],
      [1.55, 1.16, 0]
    ],
    0.026,
    8
  );
  b.tube(
    WOOD,
    [
      [1.57, 1.16, 0],
      [1.22, 1.16, 0]
    ],
    0.026,
    8
  );
  lantern(b, 1.29, 1.14, 0, 0.75);
  // 船尾搭一支长橹，舱内备酒坛，船首盘缆绳。
  const oar = (t) => [-1.96 + 1.84 * t, 0.788 - 0.238 * t, -0.16 - 0.57 * t];
  b.tube(OAK, [oar(0), oar(1)], 0.026, 8);
  b.tube(WOOD, [oar(0), oar(0.148)], 0.031, 8);
  for (const s of sides) {
    const p = (t, w) => {
      const [x, y, z] = oar(t);
      return [x, y + w, z + s * 0.018];
    };
    b.quad(OAK, p(0.718, -0.022), p(0.997, -0.093), p(0.997, 0.093), p(0.718, 0.022), [0, 0, s]);
    b.tube(OAK, [p(0.718, 0.022 * s), p(0.997, 0.093 * s)], 0.014, 6);
  }
  b.tube(GOLD, [oar(0.68), oar(0.724)], 0.032, 8);
  for (let i = 0; i < 3; i++) {
    b.tube(
      OAK,
      steps(20, (t) => [1.021 + 0.13 * cos(2 * PI * t), 0.481 + i * 0.034, -0.321 + 0.121 * sin(2 * PI * t)]),
      0.019,
      6,
      false
    );
  }
  jar(b, 0.733, 0.431, 0.215, 0.66);
  jar(b, 0.591, 0.426, -0.069, 0.49);
  for (const s of sides) {
    for (const x of [-0.928, 0.679])
      for (let i = 0; i < 3; i++) {
        b.tube(
          GOLD,
          [
            [x + i * 0.03, 0.721, s * 0.63],
            [x + i * 0.03, 0.852, s * 0.595]
          ],
          0.009,
          6
        );
      }
    b.tube(
      OAK,
      [
        [-1.16, 0.55, 0.45 * s],
        [-0.53, 0.56, 0.631 * s],
        [0.64, 0.56, 0.631 * s],
        [1.12, 0.55, 0.49 * s]
      ],
      0.027,
      8
    );
  }
}

/** 鼓形灯笼使用弧形纸面、上下包边和垂穗。 */
function lantern(b, x, y, z, k) {
  const rod = (m, from, to, r) =>
    b.tube(
      m,
      [
        [x, y - from * k, z],
        [x, y - to * k, z]
      ],
      r * k,
      10
    );
  rod(WOOD, 0, 0.09, 0.018);
  rod(GOLD, 0.065, 0.36, 0.088);
  oval(b, RED, x, y - 0.212 * k, z, 0.145 * k, 0.157 * k, 0.145 * k);
  for (const t of [0.113, 0.31]) rod(GOLD, t, t + 0.009, 0.117);
  rod(RED, 0.36, 0.46, 0.022);
}

/** 马身按截面高度从腹部向背部过渡，避免把横向木纹带到皮毛上。 */
function carriageColor(m, u, v) {
  if (m !== OAK) return color(m, u, v);
  const tone = 16 * Math.sin(v * PI) - 8 * v + 2 * Math.cos(72 * PI * u);
  return [149 + tone, 76 + tone, 38 + tone];
}

/** 枣红挽马以肩、胸、臀和颈部的连续轮廓为主，四蹄错开呈驻足姿态。 */
function horse(b) {
  oval(b, OAK, -1.81, 1.03, 0, 0.71, 0.338, 0.29, 18);
  oval(b, OAK, -1.43, 1.06, 0, 0.36, 0.36, 0.295, 16);
  oval(b, OAK, -2.21, 1.08, 0, 0.33, 0.37, 0.282, 16);
  loft(
    b,
    OAK,
    [
      [-2.23, 0.91, 0, 0.2, 0.18],
      [-2.25, 1.19, 0, 0.32, 0.25],
      [-2.34, 1.41, 0, 0.26, 0.19],
      [-2.46, 1.62, 0, 0.205, 0.14],
      [-2.61, 1.8, 0, 0.13, 0.115]
    ],
    16
  );
  // 鬃毛沿颈背垂向左右两侧，尾端稍向后飘。
  loft(b, WOOD, [
    [-2.04, 1.32, 0, 0.15, 0.06],
    [-2.17, 1.54, 0, 0.14, 0.105],
    [-2.35, 1.75, 0, 0.16, 0.105],
    [-2.53, 1.86, 0, 0.12, 0.086],
    [-2.64, 1.89, 0, 0.05, 0.06]
  ]);
  loft(b, WOOD, [
    [-0.75, 0.25, 0.12, 0.024],
    [-0.88, 0.42, 0.07, 0.083],
    [-0.98, 0.76, 0.02, 0.106],
    [-1.01, 1.06, 0, 0.087],
    [-1.09, 1.23, 0, 0.095],
    [-1.23, 1.31, 0, 0.065]
  ]);
  loft(
    b,
    OAK,
    [
      [-2.985, 1.3, 0, 0.075, 0.068],
      [-2.95, 1.43, 0, 0.135, 0.105],
      [-2.785, 1.58, 0, 0.18, 0.13],
      [-2.696, 1.72, 0, 0.184, 0.148],
      [-2.65, 1.82, 0, 0.137, 0.116],
      [-2.62, 1.86, 0, 0.085, 0.073]
    ],
    16
  );
  oval(b, OAK, -2.662, 1.617, 0, 0.146, 0.148, 0.148);
  oval(b, WOOD, -3, 1.36, 0, 0.127, 0.107, 0.112);
  b.tube(
    LIGHT,
    [
      [-2.779, 1.811, 0],
      [-2.87, 1.72, 0],
      [-3.062, 1.43, 0]
    ],
    0.024,
    8
  );
  for (const s of sides) {
    const z = 0.17 * s;
    loft(
      b,
      OAK,
      [
        [-2.62, 1.8, z * 0.5, 0.062, 0.046],
        [-2.64, 1.92, z * 0.63, 0.047, 0.034],
        [-2.68, 2.02, z * 0.73, 0.009, 0.008]
      ],
      8
    );
    oval(b, WOOD, -2.765, 1.69, s * 0.137, 0.044, 0.036, 0.02, 8);
    oval(b, LIGHT, -2.78, 1.7, s * 0.155, 0.011, 0.01, 0.006, 6);
    oval(b, DARK, -3.069, 1.375, s * 0.091, 0.026, 0.017, 0.009, 6);
    for (const front of [true, false]) {
      const x = front ? -2.23 : -1.39,
        foot = x + (front ? -s * 0.112 : 0.085 - s * 0.09);
      const knee = front ? x - 0.032 - s * 0.048 : x + 0.145;
      loft(
        b,
        OAK,
        [
          [foot, 0.12, z, 0.05],
          [foot + 0.025, 0.21, z, 0.062],
          [knee, 0.438, z, 0.045],
          [knee, 0.51, z, 0.072],
          [front ? x : x - 0.085, 0.74, z, front ? 0.092 : 0.145, 0.088],
          [x, 0.98, z, 0.197, 0.131],
          [x, 1.22, z * 0.92, 0.138, 0.105]
        ],
        10
      );
      lathe(
        b,
        LIGHT,
        foot,
        z,
        [
          [0.08, 0.062],
          [0.165, 0.059]
        ],
        10
      );
      lathe(
        b,
        WOOD,
        foot - 0.018,
        z,
        [
          [0, 0.082],
          [0.045, 0.084],
          [0.103, 0.064]
        ],
        10
      );
    }
    for (let j = 0; j < 5; j++) {
      const x = -2.52 + j * 0.086,
        y = 1.847 - j * 0.081;
      loft(
        b,
        WOOD,
        [
          [x + 0.072, y - 0.227, 0.149 * s, 0.008],
          [x + 0.022, y - 0.123, 0.145 * s, 0.046, 0.019],
          [x, y - 0.038, 0.096 * s, 0.062, 0.041],
          [x - 0.023, y + 0.015, 0.042 * s, 0.022]
        ],
        7
      );
    }
    // 笼头、缰绳、挽带与车辕在胸侧相接。
    b.tube(
      RED,
      [
        [-2.61, 1.855, s * 0.099],
        [-2.67, 1.67, s * 0.151],
        [-2.966, 1.39, s * 0.114]
      ],
      0.018,
      7
    );
    b.tube(
      RED,
      [
        [-3.049, 1.488, 0],
        [-2.95, 1.43, s * 0.119],
        [-2.87, 1.343, s * 0.064]
      ],
      0.016,
      7
    );
    b.tube(
      WOOD,
      [
        [-2.96, 1.39, s * 0.123],
        [-2.47, 1.24, s * 0.33],
        [-1.57, 1.14, s * 0.34],
        [-0.33, 1.08, s * 0.29]
      ],
      0.012,
      6
    );
    b.tube(
      RED,
      [
        [-2.05, 1.42, 0],
        [-2.16, 1.34, s * 0.214],
        [-2.29, 1.12, s * 0.289],
        [-2.37, 0.91, s * 0.235],
        [-2.42, 0.86, 0]
      ],
      0.046,
      8
    );
    b.tube(
      WOOD,
      [
        [-1.84, 1.383, 0],
        [-1.84, 1.294, s * 0.225],
        [-1.84, 1.09, s * 0.309],
        [-1.84, 0.83, s * 0.245],
        [-1.84, 0.69, 0]
      ],
      0.038,
      8
    );
    b.tube(
      WOOD,
      [
        [-1.84, 1.09, s * 0.309],
        [-1.84, 0.92, s * 0.37]
      ],
      0.026,
      7
    );
    for (const [x, y, d] of [
      [-2.67, 1.67, 0.165],
      [-2.96, 1.39, 0.124],
      [-2.29, 1.12, 0.32],
      [-1.84, 0.92, 0.394]
    ]) {
      oval(b, GOLD, x, y, s * d, 0.039, 0.039, 0.019, 8);
    }
  }
}

/** 双轮马车与挽马一体摆放，轮缘、轮毂和窗格保留实体轮廓。 */
function carriage(b) {
  horse(b);
  b.box(WOOD, 0.48, 0.64, 0, 2.18, 0.15, 1.21);
  b.box(RED, 0.66, 0.93, 0, 1.66, 0.5, 1.17);
  b.box(WOOD, 0.66, 1.39, 0, 1.61, 0.6, 1.07);
  b.box(TRIM, 0.66, 1.09, 0, 1.71, 0.14, 1.21);
  b.tube(
    WOOD,
    [
      [0.58, 0.51, -0.84],
      [0.58, 0.51, 0.84]
    ],
    0.085,
    10
  );
  for (const s of sides) {
    const z = s * 0.72;
    const rim = (r, d) => steps(24, (t) => [0.58 + r * cos(t * 2 * PI), 0.51 + r * sin(t * 2 * PI), d]);
    b.tube(DARK, rim(0.46, z), 0.052, 8, false);
    b.tube(GOLD, rim(0.46, z + s * 0.05), 0.012, 5, false);
    for (let i = 0; i < 12; i++) {
      const a = (i * PI) / 6;
      b.beam(WOOD, [0.58, 0.51, z], [0.58 + 0.46 * cos(a), 0.51 + 0.46 * sin(a), z], 0.044, 0.045);
    }
    b.tube(
      GOLD,
      [
        [0.58, 0.51, z],
        [0.58, 0.51, z + s * 0.09]
      ],
      0.115,
      12
    );
    b.tube(
      WOOD,
      [
        [-2.31, 0.981, s * 0.36],
        [-0.5, 0.63, s * 0.49],
        [0.5, 0.63, s * 0.49]
      ],
      0.046,
      8
    );
    b.box(GOLD, -2.31, 0.98, s * 0.36, 0.08, 0.096, 0.096);
    for (const x of [-0.15, 1.47]) b.box(RED, x, 1.41, s * 0.56, 0.096, 0.6, 0.096);
    for (const x of [0.32, 1]) {
      b.box(LIGHT, x, 1.39, s * 0.55, 0.56, 0.44, 0.06);
      for (let j = -2; j <= 2; j++) b.box(WOOD, x + 0.12 * j, 1.39, s * 0.59, 0.025, 0.45, 0.03);
      for (const h of [1.26, 1.52]) b.box(WOOD, x, h, s * 0.59, 0.56, 0.025, 0.034);
    }
    for (const x of [-0.29, 0.04, 0.37, 0.7, 1.03, 1.36]) {
      b.quad(
        RED,
        [x - 0.16, 1.66, s * 0.68],
        [x + 0.16, 1.66, s * 0.68],
        [x + 0.08, 1.548, s * 0.7],
        [x - 0.08, 1.548, s * 0.7],
        [0, 0, s]
      );
      b.tube(
        GOLD,
        [
          [x - 0.16, 1.65, s * 0.686],
          [x, 1.525, s * 0.71],
          [x + 0.16, 1.65, s * 0.686]
        ],
        0.008,
        8
      );
    }
    b.box(RED, 0.66, 0.738, s * 0.61, 1.69, 0.113, 0.044);
    b.box(GOLD, 0.66, 0.8, s * 0.61, 1.7, 0.022, 0.047);
    lantern(b, -0.34, 1.65, s * 0.54, 0.69);
  }
  b.box(JADE, -0.17, 1.2, 0, 0.065, 0.96, 0.85);
  b.box(GOLD, -0.21, 1.2, 0, 0.02, 0.96, 0.036);
  b.box(WOOD, -0.43, 0.77, 0, 0.29, 0.1, 1.12);
  canopy(b, -0.41, 1.65, 1.67, 0.68, 0.42, JADE, GOLD, 4);
}

/** 青黛瓦面、暖窗纸与描金彩枋。屋面色阶同时保留筒瓦和横向搭缝。 */
function innColor(m, u, v) {
  if (m === DARK) {
    const seam = (v * 9) % 1;
    const tone = 14 * cos(2 * PI * u) + 9 * sin(PI * u) - 12 * v + (seam < 0.09 ? -19 : seam > 0.88 ? 8 : 0);
    return [53 + tone, 78 + tone, 91 + tone];
  }
  if (m === LIGHT) {
    const shade = 1 - 0.36 * (2 * v - 1) ** 4 - 0.14 * (2 * u - 1) ** 4;
    return [255, 139 + 80 * shade, 55 + 78 * shade].map((c) => c * shade);
  }
  if (m === TRIM) return abs(v - 0.5) > 0.37 || abs(u - 0.5) + abs(v - 0.5) < 0.23 ? [219, 167, 83] : [28, 84, 80];
  if (m === RED) return [219 - 35 * v, 55 + 18 * sin(v * PI), 32];
  if (m === JADE) return [56, 108 + 18 * sin(17 * u), 81];
  return color(m, u, v);
}

/** 四坡屋顶按同一条角脊收分。回廊从中段起铺，给楼层留出空间。 */
function roof(b, x, z, y, w, d, h, ridge, lift, start = 0) {
  const corners = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1]
  ];
  for (let side = 0; side < 4; side++) {
    const a = corners[side],
      c = corners[(side + 1) % 4];
    const normal = [a[0] + c[0], 1, a[1] + c[1]];
    const at = (u, t, dy = 0) => {
      const dx = a[0] + u * (c[0] - a[0]),
        dz = a[1] + u * (c[1] - a[1]);
      const rise = h * (1 - t) * (1 - 0.68 * t) + lift * t ** 3 * (2 * u - 1) ** 6;
      return [x + dx * (ridge + (w - ridge) * t), y + rise + dy, z + dz * d * t];
    };
    const count = Math.ceil((side % 2 ? d : w) * 16);
    const rows = start ? 4 : 7;
    for (let i = 0; i < count; i++) {
      const u = i / count,
        v = (i + 1) / count;
      for (let j = 0; j < rows; j++) {
        const t = start + ((1 - start) * j) / rows,
          r = start + ((1 - start) * (j + 1)) / rows;
        const points = [at(u, t), at(v, t), at(v, r), at(u, r)];
        const uv = [
          [0, t],
          [1, t],
          [1, r],
          [0, r]
        ];
        if (!t && side % 2)
          b.triangle(DARK, [points[0], points[2], points[3]], normal, [
            [0.5, 0],
            [1, r],
            [0, r]
          ]);
        else b.quad(DARK, ...points, normal, uv);
      }
      // 平直衬板会从凹瓦面穿出。衬板沿同一条曲线分段，保留檐口厚度。
      const inner = Math.max(0.12, start);
      const segments = start ? 2 : 3;
      for (let j = 0; j < segments; j++) {
        const t = inner + (1 - inner) * j / segments;
        const r = inner + (1 - inner) * (j + 1) / segments;
        b.quad(WOOD, at(u, t, -0.08), at(v, t, -0.08), at(v, r, -0.08), at(u, r, -0.08), [0, -1, 0]);
      }
      for (const [m, top, bottom] of [
        [DARK, 0, -0.052],
        [TRIM, -0.052, -0.112],
        [GOLD, -0.112, -0.127]
      ]) {
        b.quad(m, at(u, 1, top), at(v, 1, top), at(v, 1, bottom), at(u, 1, bottom), normal);
      }
      if (i % 2 === 0) {
        const from = side % 2 ? Math.max(0.38, start) : start;
        b.tube(
          DARK,
          steps(4, (k) => at(u, from + (1 - from) * k, 0.006)),
          0.019,
          5,
          false
        );
      }
    }
    b.tube(
      DARK,
      steps(10, (t) => at(0, start + (1 - start) * t, 0.031)),
      0.053,
      8
    );
    const tip = at(0, 1, 0.032);
    b.tube(DARK, [at(0, 0.92, 0.03), tip, [tip[0] + 0.053 * a[0], tip[1] + 0.134, tip[2] + 0.053 * a[1]]], 0.046, 8);
    oval(b, GOLD, tip[0], tip[1] + 0.038, tip[2], 0.041, 0.066, 0.041, 8);
  }
  if (start) return;
  b.tube(
    DARK,
    [
      [x - ridge, y + h, z],
      [x + ridge, y + h, z]
    ],
    0.078,
    10
  );
  for (const s of sides) {
    b.tube(
      DARK,
      [
        [x + s * (ridge - 0.26), y + h, z],
        [x + s * ridge, y + h + 0.055, z],
        [x + s * (ridge + 0.125), y + h + 0.18, z],
        [x + s * (ridge + 0.145), y + h + 0.26, z]
      ],
      0.064,
      8
    );
    lathe(
      b,
      GOLD,
      x + s * ridge,
      z,
      [
        [y + h + 0.052, 0.069],
        [y + h + 0.18, 0.02]
      ],
      8
    );
  }
}

/** 细木格扇上段留出透光面，下段压深色裙板。 */
function windowBay(b, x, y, z, w, s) {
  b.box(WOOD, x, y + 0.53, z, w, 1.06, 0.085);
  b.box(LIGHT, x, y + 0.61, z + s * 0.054, w - 0.09, 0.69, 0.04);
  for (let j = -3; j <= 3; j++) {
    b.box(WOOD, x + (j * w) / 8, y + 0.61, z + s * 0.084, j ? 0.019 : 0.049, 0.72, 0.025);
  }
  for (const h of [0.31, 0.43, 0.83, 0.92]) b.box(WOOD, x, y + h, z + s * 0.084, w, 0.023, 0.028);
  for (const t of sides)
    for (const k of sides) {
      b.beam(
        OAK,
        [x + t * w * 0.245, y + 0.845, z + s * 0.1],
        [x + t * w * 0.245 + k * w * 0.127, y + 0.632, z + s * 0.1],
        0.024,
        0.018
      );
      b.beam(
        OAK,
        [x + t * w * 0.245, y + 0.42, z + s * 0.1],
        [x + t * w * 0.245 + k * w * 0.127, y + 0.632, z + s * 0.1],
        0.024,
        0.018
      );
    }
  b.box(OAK, x, y + 0.265, z + s * 0.09, w + 0.05, 0.04, 0.095);
}

function pillar(b, x, y, z, h) {
  lathe(
    b,
    WOOD,
    x,
    z,
    [
      [y, 0.083],
      [y + h, 0.069]
    ],
    10
  );
  lathe(
    b,
    DARK,
    x,
    z,
    [
      [y, 0.124],
      [y + 0.075, 0.124],
      [y + 0.145, 0.084]
    ],
    8
  );
  lathe(
    b,
    GOLD,
    x,
    z,
    [
      [y + 0.135, 0.092],
      [y + 0.163, 0.092]
    ],
    8
  );
  b.box(OAK, x, y + h - 0.17, z, 0.25, 0.077, 0.23);
  b.box(TRIM, x, y + h - 0.08, z, 0.4, 0.105, 0.3);
}

/** 陶坛配封泥红绸，门前用实物点明酒家。 */
function jar(b, x, y, z, k) {
  lathe(
    b,
    WOOD,
    x,
    z,
    [
      [0, 0.16],
      [0.07, 0.21],
      [0.29, 0.26],
      [0.39, 0.235],
      [0.47, 0.125],
      [0.53, 0.127]
    ].map(([h, r]) => [y + h * k, r * k])
  );
  lathe(b, RED, x, z, [
    [y + 0.427 * k, 0.188 * k],
    [y + 0.504 * k, 0.122 * k],
    [y + 0.55 * k, 0.154 * k],
    [y + 0.573 * k, 0.09 * k]
  ]);
  lathe(b, GOLD, x, z, [
    [y + 0.492 * k, 0.139 * k],
    [y + 0.518 * k, 0.139 * k]
  ]);
}

/** 临街两层酒家。二楼退台，底层入口向外挑出，侧院留给酒坛和竹景。 */
function inn(b) {
  b.box(DARK, 0, 0.087, 0, 4.53, 0.174, 2.95);
  b.box(OAK, 0, 0.2, 0, 4.61, 0.075, 3.02);
  for (let i = 0; i < 3; i++) b.box(DARK, 0, 0.039 * (i + 1), -1.81 + i * 0.135, 1.65 - i * 0.1, 0.078 * (i + 1), 0.24);
  for (let floor = 0; floor < 2; floor++) {
    const y = floor ? 1.91 : 0.235,
      w = floor ? 1.59 : 2.04,
      d = floor ? 0.79 : 1.06;
    b.box(WOOD, 0, y + 0.592, 0, 2 * w, 1.185, 2 * d);
    for (const s of sides) {
      for (let i = -1; i <= 1; i++) {
        if (floor || i || s > 0) windowBay(b, (i * w * 2) / 3, y, s * d, w * 0.607, s);
      }
      for (const i of [-1, -1 / 3, 1 / 3, 1]) pillar(b, i * w, y, s * (d + 0.27), 1.225);
      for (const j of [-1, 1]) {
        b.box(LIGHT, s * (w + 0.01), y + 0.59, (j * d) / 2, 0.035, 0.75, d * 0.73);
        for (let i = -2; i <= 2; i++) b.box(WOOD, s * (w + 0.035), y + 0.59, (j * d) / 2 + i * d * 0.125, 0.028, 0.78, 0.025);
        for (const h of [0.35, 0.83]) b.box(WOOD, s * (w + 0.035), y + h, (j * d) / 2, 0.033, 0.025, d * 0.77);
      }
      b.box(TRIM, 0, y + 1.102, s * (d + 0.28), 2 * w + 0.32, 0.134, 0.17);
      b.box(WOOD, s * w, y + 1.13, 0, 0.15, 0.155, 2 * d + 0.62);
      if (floor) {
        for (const h of [0.095, 0.39]) {
          b.box(OAK, 0, y + h, s * 1.08, 3.47, 0.055, 0.07);
          b.box(OAK, s * 1.64, y + h, 0, 0.07, 0.055, 2.22);
        }
        for (let j = -10; j <= 10; j++) b.box(WOOD, j * 0.155, y + 0.232, s * 1.08, 0.034, 0.3, 0.034);
        for (let j = -6; j <= 6; j++) b.box(WOOD, s * 1.64, y + 0.232, j * 0.155, 0.034, 0.3, 0.034);
        for (const x of [-1.34, -0.76, 0.76, 1.34]) lantern(b, x, 2.99, s * 1.235, 0.82);
      }
    }
  }
  b.box(WOOD, 0, 1.55, 0, 3.48, 0.41, 2.11);
  b.box(WOOD, 0, 3.106, 0, 3.26, 0.127, 1.69);
  b.box(OAK, 0, 1.87, 0, 3.64, 0.096, 2.43);
  b.box(TRIM, 0, 1.795, 0, 3.66, 0.09, 2.44);
  roof(b, 0, 0, 1.46, 2.53, 1.68, 1.01, 0.64, 0.228, 0.543);
  roof(b, 0, 0, 3.114, 2.2, 1.48, 0.876, 1.15, 0.32);
  // 折叠门、暖帘和内层格扇分开，保留门洞进深。
  b.box(WOOD, 0, 0.808, -1.106, 1.27, 1.155, 0.073);
  for (const s of sides) {
    b.box(LIGHT, s * 0.19, 0.72, -1.16, 0.364, 0.87, 0.023);
    for (const x of [0.094, 0.274]) b.box(WOOD, s * x, 0.674, -1.184, 0.021, 0.819, 0.024);
    for (const h of [0.34, 0.71]) b.box(WOOD, s * 0.19, h, -1.184, 0.39, 0.032, 0.024);
    for (let i = 0; i < 8; i++) {
      const x = s * (0.055 + i * 0.07),
        hem = 0.864 - 0.103 * (i / 7) ** 2;
      b.box(RED, x, (1.39 + hem) / 2, -1.213 - (i % 2) * 0.015, 0.073, 1.39 - hem, 0.026);
      b.box(GOLD, x, hem + 0.034, -1.23 - (i % 2) * 0.015, 0.073, 0.013, 0.013);
    }
    b.box(OAK, s * 0.516, 0.74, -1.24, 0.24, 0.99, 0.115);
    for (let j = 0; j < 4; j++) b.box(WOOD, s * (0.43 + j * 0.059), 0.74, -1.31, 0.021, 0.965, 0.024);
    pillar(b, s * 0.638, 0.23, -1.615, 1.193);
    lantern(b, s * 0.655, 1.476, -1.833, 1.14);
    for (const x of [1.19, 1.7]) lantern(b, s * x, 1.397, -1.498, 0.69);
  }
  b.box(TRIM, 0, 1.401, -1.65, 1.61, 0.14, 0.28);
  roof(b, 0, -1.476, 1.525, 0.95, 0.582, 0.354, 0.432, 0.135);
  for (const [x, z, k] of [
    [1.045, -1.31, 0.84],
    [1.48, -1.36, 0.94],
    [1.83, -1.292, 0.58]
  ])
    jar(b, x, 0.236, z, k);
  lathe(b, DARK, -1.51, -1.323, [
    [0.23, 0.147],
    [0.56, 0.239],
    [0.61, 0.245]
  ]);
  for (let j = -2; j <= 2; j++) {
    const x = -1.51 + j * 0.065,
      z = -1.34 + j * 0.028;
    b.tube(
      JADE,
      [
        [x, 0.54, z],
        [x + j * 0.092, 1.24 - 0.06 * abs(j), z]
      ],
      0.016,
      5
    );
    for (let i = 0; i < 6; i++) {
      const u = i % 2 ? -1 : 1,
        h = 0.72 + i * 0.085,
        a = x + j * (h - 0.54) * 0.136;
      const p = [
        [a, h, z],
        [a + 0.13 * u, h + 0.078, z - 0.06],
        [a + 0.28 * u, h + 0.043, z - 0.121],
        [a + 0.13 * u, h + 0.016, z - 0.086]
      ];
      for (const s of sides) b.quad(JADE, ...p, [0, s, s]);
    }
  }
}

/** 材质数组按图集格序排列，相同名称表示共享调色。 */
export const sceneProps = [
  {
    names: ["梁柱", "红绸", "铜饰", "竹叶", "窗纸", "青瓦", "木栏", "彩枋"],
    id: "riverside-inn",
    build: inn,
    color: innColor,
    eyeDirection: [0.45, 0.43, -1]
  },
  {
    names: ["拱底", "石栏", null, null, "石板", null, "券石", null],
    id: "moon-bridge",
    build: bridge,
    color: stone,
    eyeDirection: [0.48, 0.48, -1]
  },
  {
    names: ["木框", null, "包铜", "裙板", "山水", "山水", "山水", "山水"],
    id: "landscape-screen",
    build: screen,
    tileSize: 256,
    color: landscape,
    eyeDirection: [0.21, 0.25, -1]
  },
  { names: ["架座", "朱漆", "铜饰", null, "亮面", "暗面", "木色", "彩绘"], id: "weapon-rack", build: rack },
  {
    names: ["船体", "红绸", "铜边", null, null, "篷布", "舱板", "织边"],
    id: "awning-boat",
    build: boat,
    color: boatColor,
    eyeDirection: [0.63, 0.58, -1]
  },
  {
    names: ["车架", "朱漆", "铜饰", "锦篷", "窗纸", "轮缘", "马身", "织边"],
    id: "canopy-carriage",
    build: carriage,
    color: carriageColor,
    eyeDirection: [-0.41, 0.32, -1]
  }
].map((spec) => ({ occlusion: true, tileSize: 128, color, ...spec }));

/** 城镇道具共用的图集色位、装饰件和建筑构件，仅用于离线建模。 */
export {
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
};
