import { readFile } from "node:fs/promises";

function align4(value) {
  return (value + 3) & ~3;
}

function appendBytes(binary, views, source, target) {
  const offset = align4(binary.length);
  while (binary.length < offset) binary.push(0);
  const bytes = source instanceof Uint8Array
    ? source
    : new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  const view = { buffer: 0, byteOffset: offset, byteLength: bytes.byteLength };
  if (target) view.target = target;
  views.push(view);
  for (const byte of bytes) binary.push(byte);
  return views.length - 1;
}

function addAccessor(gltf, bufferView, type, count, min, max, componentType = 5126) {
  const result = { bufferView, componentType, count, type };
  if (min) result.min = min;
  if (max) result.max = max;
  gltf.accessors.push(result);
  return gltf.accessors.length - 1;
}

function arrayBounds(values, width) {
  return Array.from({ length: width }, (_, axis) => {
    let min = Infinity, max = -Infinity;
    for (let index = axis; index < values.length; index += width) {
      min = Math.min(min, values[index]);
      max = Math.max(max, values[index]);
    }
    return { min, max };
  });
}

function imageCacheKey(material, index) {
  if (material.imageKey !== undefined) return `key:${String(material.imageKey)}`;
  if (material.imagePath) return `path:${material.imagePath}`;
  return `material:${index}`;
}

/**
 * 将已分组的三角网格和原创贴图打包成 Rutz 可读取的 GLB 2.0 文件。
 * 材质数组下标必须与 primitive.material 一致；贴图以 PNG/JPEG 原样嵌入。
 */
export async function encodeGlbAsset({ assetName, generator, materials, primitives }) {
  const binary = [];
  const bufferViews = [];
  const accessors = [];
  const images = [];
  const textures = [];
  const imageTextures = new Map();

  for (const [materialIndex, material] of materials.entries()) {
    const imageKey = imageCacheKey(material, materialIndex);
    if ((!material.imagePath && !material.imageBytes) || imageTextures.has(imageKey)) continue;
    const bytes = material.imageBytes ?? await readFile(material.imagePath);
    const imageView = appendBytes(binary, bufferViews, bytes);
    const imageIndex = images.push({
      name: material.imageName ?? material.imagePath?.split(/[\\/]/).at(-1) ?? `${material.name}.png`,
      mimeType: material.mimeType ?? (material.imagePath?.toLowerCase().endsWith(".jpg") ? "image/jpeg" : "image/png"),
      bufferView: imageView
    }) - 1;
    const textureIndex = textures.push({ sampler: 0, source: imageIndex }) - 1;
    imageTextures.set(imageKey, textureIndex);
  }

  const gltfMaterials = materials.map((material, materialIndex) => ({
    name: material.name,
    pbrMetallicRoughness: {
      baseColorFactor: material.baseColorFactor ?? [1, 1, 1, 1],
      ...((material.imagePath || material.imageBytes) ? {
        baseColorTexture: { index: imageTextures.get(imageCacheKey(material, materialIndex)) }
      } : {}),
      metallicFactor: 0,
      roughnessFactor: 1
    },
    ...(material.alphaMode ? { alphaMode: material.alphaMode } : {}),
    doubleSided: material.doubleSided ?? false
  }));

  const gltf = {
    asset: { version: "2.0", generator },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ name: assetName, primitives: [] }],
    materials: gltfMaterials,
    ...(textures.length ? { textures, samplers: [{ magFilter: 9728, minFilter: 9987, wrapS: 10497, wrapT: 10497 }] } : {}),
    ...(images.length ? { images } : {}),
    buffers: [{ byteLength: 0 }],
    bufferViews,
    accessors
  };

  const gltfPrimitives = primitives.map((part) => {
    const positions = part.positions instanceof Float32Array ? part.positions : new Float32Array(part.positions);
    const normals = part.normals instanceof Float32Array ? part.normals : new Float32Array(part.normals);
    const uvs = part.uvs instanceof Float32Array ? part.uvs : new Float32Array(part.uvs);
    const indices = part.indices instanceof Uint32Array ? part.indices : new Uint32Array(part.indices);
    if (!indices.length || indices.length % 3 !== 0) throw new Error(`材质「${materials[part.material]?.name ?? part.material}」不是有效的三角形网格。`);
    if (positions.length !== normals.length || positions.length / 3 !== uvs.length / 2) {
      throw new Error(`材质「${materials[part.material]?.name ?? part.material}」的顶点属性数量不一致。`);
    }
    const { min, max } = arrayBounds(positions, 3).reduce((bounds, value) => ({
      min: [...bounds.min, value.min], max: [...bounds.max, value.max]
    }), { min: [], max: [] });
    const attributes = {
      POSITION: addAccessor(gltf, appendBytes(binary, bufferViews, positions, 34962), "VEC3", positions.length / 3, min, max),
      NORMAL: addAccessor(gltf, appendBytes(binary, bufferViews, normals, 34962), "VEC3", normals.length / 3),
      TEXCOORD_0: addAccessor(gltf, appendBytes(binary, bufferViews, uvs, 34962), "VEC2", uvs.length / 2)
    };
    if (part.colors) {
      const colors = part.colors instanceof Float32Array ? part.colors : new Float32Array(part.colors);
      if (colors.length !== positions.length) throw new Error(`材质「${materials[part.material]?.name ?? part.material}」的顶点颜色数量不一致。`);
      attributes.COLOR_0 = addAccessor(gltf, appendBytes(binary, bufferViews, colors, 34962), "VEC3", colors.length / 3);
    }
    const indexAccessor = addAccessor(gltf,
      appendBytes(binary, bufferViews, indices, 34963), "SCALAR", indices.length, null, null, 5125);
    return { attributes, indices: indexAccessor, material: part.material, mode: 4 };
  });

  gltf.meshes[0].primitives = gltfPrimitives;
  gltf.buffers[0].byteLength = binary.length;
  return packGlb(gltf, binary);
}

function packGlb(gltf, binary) {
  const encodedJson = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonLength = align4(encodedJson.length);
  const binLength = align4(binary.length);
  const totalLength = 12 + 8 + jsonLength + 8 + binLength;
  const output = new Uint8Array(totalLength);
  const header = new DataView(output.buffer);
  header.setUint32(0, 0x46546c67, true);
  header.setUint32(4, 2, true);
  header.setUint32(8, totalLength, true);
  header.setUint32(12, jsonLength, true);
  header.setUint32(16, 0x4e4f534a, true);
  output.fill(0x20, 20, 20 + jsonLength);
  output.set(encodedJson, 20);
  const binHeader = 20 + jsonLength;
  header.setUint32(binHeader, binLength, true);
  header.setUint32(binHeader + 4, 0x004e4942, true);
  output.set(binary, binHeader + 8);
  return output;
}

function vectorNormal(a, b, c) {
  const ab = b.map((value, axis) => value - a[axis]);
  const ac = c.map((value, axis) => value - a[axis]);
  const normal = [
    ab[1] * ac[2] - ab[2] * ac[1],
    ab[2] * ac[0] - ab[0] * ac[2],
    ab[0] * ac[1] - ab[1] * ac[0]
  ];
  const length = Math.hypot(...normal) || 1;
  return normal.map((value) => value / length);
}

function shouldReverse(normal, center, mode) {
  if (mode === "up") return normal[1] < 0;
  if (mode === "radial") return normal[0] * center[0] + normal[2] * center[2] < 0;
  if (mode === "radial-or-up") {
    return Math.abs(normal[1]) > 0.78 ? normal[1] < 0
      : normal[0] * center[0] + normal[2] * center[2] < 0;
  }
  return false;
}

function positionKey(position) {
  return position.map((value) => Math.round(value * 1e6)).join(",");
}

/** 从本模组统一顶点格式按材质生成 GLB 三角面，支持圆面接缝处共用平滑法线。 */
export function buildGlbPrimitives(mesh, materials, { vertexColors = true } = {}) {
  const parts = materials.map(() => ({ positions: [], normals: [], uvs: [], colors: [], indices: [] }));
  const smoothNormals = materials.map(() => new Map());

  for (let offset = 0; offset < mesh.length; offset += 33) {
    const surface = Math.round(mesh[offset + 9]);
    const material = materials[surface];
    const part = parts[surface];
    if (!material || !part) throw new Error(`网格含未登记的 GLB 材质面 ${surface}。`);
    let corners = [0, 1, 2].map((vertex) => {
      const at = offset + vertex * 11;
      return {
        position: [mesh[at], mesh[at + 1], mesh[at + 2]],
        uv: [mesh[at + 7], mesh[at + 8]],
        color: [mesh[at + 3], mesh[at + 4], mesh[at + 5]]
      };
    });
    let normal = vectorNormal(...corners.map(({ position }) => position));
    const center = corners.reduce((sum, corner) => corner.position.map((value, axis) => sum[axis] + value / 3), [0, 0, 0]);
    if (shouldReverse(normal, center, material.normalMode)) {
      corners = [corners[0], corners[2], corners[1]];
      normal = normal.map((value) => -value);
    }
    if (material.smoothNormals) {
      for (const corner of corners) {
        const key = positionKey(corner.position);
        const accumulated = smoothNormals[surface].get(key) ?? [0, 0, 0];
        for (let axis = 0; axis < 3; axis++) accumulated[axis] += normal[axis];
        smoothNormals[surface].set(key, accumulated);
      }
    }
    const first = part.positions.length / 3;
    for (const corner of corners) {
      part.positions.push(...corner.position);
      part.normals.push(...normal);
      // 原道具网格使用左下为 V=0，GLB/Rutz 使用左上原点，导出时仅翻转一次。
      part.uvs.push(corner.uv[0], 1 - corner.uv[1]);
      if (vertexColors && material.vertexColorMode !== "white") {
        // glTF 顶点色是线性值；Rutz parseGlb() 使用 1/2.2 次幂还原显示色。
        part.colors.push(...corner.color.map((value) => Math.max(0, Math.min(1, value)) ** 2.2));
      } else if (vertexColors) part.colors.push(1, 1, 1);
    }
    part.indices.push(first, first + 1, first + 2);
  }

  return parts.map((part, surface) => {
    if (materials[surface].smoothNormals) {
      for (let vertex = 0; vertex < part.positions.length / 3; vertex++) {
        const start = vertex * 3;
        const key = positionKey(part.positions.slice(start, start + 3));
        const normal = smoothNormals[surface].get(key) ?? part.normals.slice(start, start + 3);
        const length = Math.hypot(...normal) || 1;
        for (let axis = 0; axis < 3; axis++) part.normals[start + axis] = normal[axis] / length;
      }
    }
    return { ...part, material: surface };
  }).filter(({ indices }) => indices.length > 0);
}
