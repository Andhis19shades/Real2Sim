import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { MeshSurfaceSampler } from 'three/addons/math/MeshSurfaceSampler.js'

/*
 * A procedural stepwell, used as the site's backdrop. It is illustration, not reconstruction
 * output: the user's own models are only ever drawn by ThreePreview.
 *
 * The well is a stack of axis-aligned blocks, so one height map describes it completely. That map
 * drives ambient occlusion, the point samples, pointer picking and the falling balls.
 */

export const LEVELS = 10
const RISE = 1.35
const TREAD = 1.25
const RIM = 20
const FLIGHT = 3.05
const STEPS = 7
const STAIR_DEPTH = 0.78
export const WATER_Y = -LEVELS * RISE - 0.75
const FACADE = { half: 10.6, front: -11.9, base: -6 * RISE, storey: 2.95, storeys: 4 }
const MAP_SIZE = 1024
const MAP_HALF = 26

export const SUN = new THREE.Vector3(-0.66, 0.6, -0.2).normalize()

type Block = { x: number; y: number; z: number; w: number; h: number; d: number }

function mulberry(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const halfAt = (level: number) => RIM - level * TREAD

function buildBlocks(): Block[] {
  const blocks: Block[] = []
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => blocks.push({
    x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: (z0 + z1) / 2, w: x1 - x0, h: y1 - y0, d: z1 - z0,
  })
  const frame = (inner: number, outer: number, y0: number, y1: number) => {
    // Cut each side into slabs so the joints read as real masonry.
    const pieces = Math.max(3, Math.round(outer / 2.6))
    for (let i = 0; i < pieces; i += 1) {
      const a = -outer + (i / pieces) * outer * 2
      const b = -outer + ((i + 1) / pieces) * outer * 2
      box(a, b, y0, y1, inner, outer)
      box(a, b, y0, y1, -outer, -inner)
      const c = -inner + (i / pieces) * inner * 2
      const d = -inner + ((i + 1) / pieces) * inner * 2
      box(inner, outer, y0, y1, c, d)
      box(-outer, -inner, y0, y1, c, d)
    }
  }
  frame(RIM, RIM + 4.2, -RISE, 0)
  for (let level = 0; level < LEVELS; level += 1) {
    frame(halfAt(level + 1), halfAt(level), -(level + 2) * RISE, -(level + 1) * RISE)
  }
  for (let level = 0; level < LEVELS; level += 1) {
    const wall = halfAt(level)
    const reach = wall - TREAD
    const offset = level % 2 ? FLIGHT / 2 : 0
    const floor = -(level + 1) * RISE
    for (let cx = -Math.ceil(reach / FLIGHT) * FLIGHT + offset; cx <= reach; cx += FLIGHT) {
      if (Math.abs(cx) + FLIGHT / 2 > reach) continue
      for (let step = 0; step < STEPS; step += 1) {
        const half = (FLIGHT / 2 - 0.1) * (1 - step / STEPS)
        const y0 = floor + (step * RISE) / STEPS
        const y1 = y0 + RISE / STEPS
        if (!(level < 6 && Math.abs(cx) < FACADE.half + 1)) box(cx - half, cx + half, y0, y1, -wall, -wall + STAIR_DEPTH)
        box(cx - half, cx + half, y0, y1, wall - STAIR_DEPTH, wall)
        box(wall - STAIR_DEPTH, wall, y0, y1, cx - half, cx + half)
        box(-wall, -wall + STAIR_DEPTH, y0, y1, cx - half, cx + half)
      }
    }
  }
  // Parapet around the rim, left open towards the viewer.
  for (let i = 0; i < 22; i += 1) {
    const a = -23.6 + i * 2.146
    const tall = i % 3 === 0
    const h = tall ? 1.5 : 0.85
    const t = tall ? 0.34 : 0.22
    box(a, a + 2.1, 0, h, -23.8, -23.8 + t * 2)
    box(-23.8, -23.8 + t * 2, 0, h, a, a + 2.1)
    box(23.8 - t * 2, 23.8, 0, h, a, a + 2.1)
  }
  // Nearest first from where the camera travels, so hidden stone is rejected before it is shaded.
  const distance = (b: Block) => (b.x + 7) ** 2 + b.y ** 2 + (b.z - 17) ** 2
  return blocks.sort((a, b) => distance(a) - distance(b))
}

export class HeightMap {
  readonly data = new Float32Array(MAP_SIZE * MAP_SIZE)

  constructor(blocks: Block[]) {
    this.data.fill(-LEVELS * RISE - 1.6)
    const index = (v: number) => Math.round(((v + MAP_HALF) / (MAP_HALF * 2)) * MAP_SIZE)
    const raise = (x0: number, x1: number, z0: number, z1: number, top: number) => {
      const i1 = Math.min(MAP_SIZE, index(x1))
      const j1 = Math.min(MAP_SIZE, index(z1))
      for (let j = Math.max(0, index(z0)); j < j1; j += 1) {
        for (let i = Math.max(0, index(x0)); i < i1; i += 1) {
          const at = j * MAP_SIZE + i
          if (top > this.data[at]) this.data[at] = top
        }
      }
    }
    for (const b of blocks) raise(b.x - b.w / 2, b.x + b.w / 2, b.z - b.d / 2, b.z + b.d / 2, b.y + b.h / 2)
    raise(-FACADE.half, FACADE.half, -RIM, FACADE.front, FACADE.base + FACADE.storey * FACADE.storeys)
    for (const [x0, x1, z0, z1] of [[-26, 26, -26, -RIM - 4], [-26, 26, RIM + 4, 26], [-26, -RIM - 4, -26, 26], [RIM + 4, 26, -26, 26]]) raise(x0, x1, z0, z1, 0)
  }

  at(x: number, z: number): number {
    const i = Math.floor(((x + MAP_HALF) / (MAP_HALF * 2)) * MAP_SIZE)
    const j = Math.floor(((z + MAP_HALF) / (MAP_HALF * 2)) * MAP_SIZE)
    if (i < 0 || j < 0 || i >= MAP_SIZE || j >= MAP_SIZE) return 0
    return this.data[j * MAP_SIZE + i]
  }

  /** First point where a ray meets the well, or null. */
  pick(origin: THREE.Vector3, direction: THREE.Vector3): THREE.Vector3 | null {
    const p = origin.clone()
    for (let i = 0; i < 420; i += 1) {
      p.addScaledVector(direction, 0.16)
      if (Math.abs(p.x) < MAP_HALF && Math.abs(p.z) < MAP_HALF && p.y < Math.max(this.at(p.x, p.z), WATER_Y)) return p
    }
    return null
  }

  sunlit(p: THREE.Vector3): number {
    for (let t = 0.12; t < 24; t += 0.12 + t * 0.06) {
      const y = p.y + SUN.y * t
      if (y > 4) break
      if (this.at(p.x + SUN.x * t, p.z + SUN.z * t) > y) return 0
    }
    return 1
  }

  texture(): THREE.DataTexture {
    const half = new Uint16Array(this.data.length)
    for (let i = 0; i < half.length; i += 1) half[i] = THREE.DataUtils.toHalfFloat(this.data[i])
    const texture = new THREE.DataTexture(half, MAP_SIZE, MAP_SIZE, THREE.RedFormat, THREE.HalfFloatType)
    texture.minFilter = texture.magFilter = THREE.LinearFilter
    texture.needsUpdate = true
    return texture
  }
}

/** Tileable noise: R broad stains, G medium mottling, B fine grain. */
function noiseTexture(): THREE.DataTexture {
  const size = 256
  const random = mulberry(7)
  const layer = (cells: number) => {
    const grid = Float32Array.from({ length: cells * cells }, random)
    return (x: number, y: number) => {
      const u = (x / size) * cells
      const v = (y / size) * cells
      const i = Math.floor(u)
      const j = Math.floor(v)
      const fade = (t: number) => t * t * (3 - 2 * t)
      const fx = fade(u - i)
      const fy = fade(v - j)
      const g = (a: number, b: number) => grid[(b % cells) * cells + (a % cells)]
      return (g(i, j) * (1 - fx) + g(i + 1, j) * fx) * (1 - fy) + (g(i, j + 1) * (1 - fx) + g(i + 1, j + 1) * fx) * fy
    }
  }
  const layers = [4, 8, 16, 32, 64, 128].map(layer)
  const mix = (x: number, y: number, weights: number[]) => {
    let total = 0
    let sum = 0
    weights.forEach((w, i) => { if (w) { total += w * layers[i](x, y); sum += w } })
    return total / sum
  }
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const at = (y * size + x) * 4
      data[at] = mix(x, y, [1, 0.6, 0.35, 0.2, 0, 0]) * 255
      data[at + 1] = mix(x, y, [0, 0.4, 0.8, 0.8, 0.5, 0.2]) * 255
      data[at + 2] = mix(x, y, [0, 0, 0, 0.5, 0.9, 1]) * 255
      data[at + 3] = 255
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}

const COMMON = /* glsl */ `
uniform sampler2D uNoise;
uniform sampler2D uHeights;
uniform vec3 uSweep;   // progress of points, mesh, simulation
uniform vec4 uLens;    // xyz centre, w radius
vec3 triplanar(vec3 p, vec3 n) {
  vec3 w = pow(abs(n), vec3(4.0)); w /= w.x + w.y + w.z;
  return texture2D(uNoise, p.zy).rgb * w.x + texture2D(uNoise, p.xz).rgb * w.y + texture2D(uNoise, p.xy).rgb * w.z;
}
float sweepCoord(vec3 p) { return p.x * 0.82 - p.z * 0.34 + p.y * 0.4 + (texture2D(uNoise, p.xz * 0.05 + p.y * 0.03).g - 0.5) * 4.0; }
// x: points, y: mesh, z: simulation (0 or 1 each). w: brightness of the travelling seam.
vec4 stateAt(vec3 p) {
  float s = sweepCoord(p);
  vec3 edge = mix(vec3(-42.0), vec3(42.0), uSweep);
  vec3 on = step(vec3(s), edge);
  vec3 band = exp(-abs(edge - s) * 3.2) * step(0.001, uSweep) * step(uSweep, vec3(0.999));
  float seam = max(band.x, max(band.y, band.z));
  float ring = distance(p, uLens.xyz) - uLens.w;
  if (uLens.w > 0.01 && ring < 0.0 && on.x < 0.5) on.x = 1.0;
  if (uLens.w > 0.01 && uSweep.y < 0.5) seam = max(seam, exp(-abs(ring) * 9.0) * 0.55);
  return vec4(on, seam);
}
vec3 stoneFrom(vec3 p, vec3 n, vec3 mid, vec3 fine) {
  vec3 broad = triplanar(p * 0.045, n);
  vec3 base = mix(vec3(0.50, 0.345, 0.215), vec3(0.72, 0.565, 0.385), broad.r * 0.55 + mid.g * 0.5);
  base = mix(base, vec3(0.56, 0.36, 0.25), smoothstep(0.52, 0.72, broad.g) * 0.5);
  base *= 0.72 + 0.5 * fine.b;
  // Rain streaks and lichen gather on the lower, damper courses.
  float streak = texture2D(uNoise, vec2((p.x + p.z) * 0.22, p.y * 0.016)).g;
  float wall = 1.0 - abs(n.y);
  base *= 1.0 - wall * smoothstep(0.5, 0.78, streak) * 0.42;
  float damp = smoothstep(-6.0, -15.0, p.y) * (0.35 + 0.65 * mid.r);
  return mix(base, vec3(0.145, 0.165, 0.105), clamp(damp, 0.0, 1.0) * 0.66);
}
vec3 stone(vec3 p, vec3 n) { return stoneFrom(p, n, triplanar(p * 0.21, n), triplanar(p * 0.9, n)); }
float heightAt(vec2 p) { return texture2D(uHeights, p / ${(MAP_HALF * 2).toFixed(1)} + 0.5).r; }
// Light from the lamp in the nearest gallery bay. Cheaper than real point lights on every stone.
vec3 lampLight(vec3 p, vec3 n) {
  const float bay = ${((FACADE.half * 2) / 7).toFixed(4)};
  float i = clamp(floor((p.x + ${FACADE.half.toFixed(1)}) / bay), 0.0, 6.0);
  float l = clamp(floor((p.y - (${FACADE.base.toFixed(2)})) / ${FACADE.storey.toFixed(2)}), 0.0, 3.0);
  float lit = mod(i * 3.0 + l * 2.0, 4.0) > 2.5 ? 0.25 : 1.0;
  vec3 d = vec3((i + 0.5) * bay - ${FACADE.half.toFixed(1)}, ${FACADE.base.toFixed(2)} + l * ${FACADE.storey.toFixed(2)} + 1.55, ${FACADE.front.toFixed(1)} - l * 0.32 - 1.1) - p;
  float q = dot(d, d);
  float facing = max(dot(n, d) / sqrt(q + 0.001), 0.0) * 0.85 + 0.06;
  return vec3(1.0, 0.41, 0.115) * lit * facing * 3.4 / (0.5 + q * 1.5);
}
float skyOcclusion(vec3 p, vec3 n) {
  vec3 q = p + n * 0.07;
  float o = 0.0;
  for (int i = 0; i < 6; i++) {
    float a = float(i) * 1.0472 + 0.35;
    vec2 d = vec2(cos(a), sin(a));
    float near = heightAt(q.xz + d * 0.28) - q.y;
    float reach = mod(float(i), 2.0) > 0.5 ? 1.3 : 3.8;
    float far = heightAt(q.xz + d * reach) - q.y;
    float slope = max(near / 0.28, far / reach);
    o += slope > 0.0 ? slope / sqrt(1.0 + slope * slope) : 0.0;
  }
  return pow(1.0 - o / 6.0, 1.35);
}
`

export type SceneUniforms = {
  uNoise: { value: THREE.Texture }
  uHeights: { value: THREE.Texture }
  uSweep: { value: THREE.Vector3 }
  uLens: { value: THREE.Vector4 }
  uTime: { value: number }
}

function stoneMaterial(uniforms: SceneUniforms, kind: 'block' | 'facade' | 'ground'): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0, side: kind === 'facade' ? THREE.DoubleSide : THREE.FrontSide })
  material.customProgramCacheKey = () => `stepwell-${kind}`
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vN; varying vec3 vL; varying vec3 vD;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 wp = vec4(position, 1.0);
        vD = vec3(1.0); vL = vec3(0.0);
        #ifdef USE_INSTANCING
          wp = instanceMatrix * wp;
          vD = vec3(instanceMatrix[0][0], instanceMatrix[1][1], instanceMatrix[2][2]);
          vL = position * vD;
        #endif
        vW = (modelMatrix * wp).xyz; vN = normalize(mat3(modelMatrix) * normal);`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vW; varying vec3 vN; varying vec3 vL; varying vec3 vD;\n${COMMON}`)
      .replace('#include <map_fragment>', `
        vec3 gN = normalize(vN);
        vec4 st = stateAt(vW);
        float isPoints = st.x * (1.0 - st.y);
        float isMesh = st.y;
        vec3 mid = triplanar(vW * 0.21, gN);
        vec3 fine = triplanar(vW * 0.9, gN);
        vec3 albedo = stoneFrom(vW, gN, mid, fine);
        float relief = fine.b * 0.6 + mid.g * 0.9;
        float lines = 0.0;
        ${kind === 'block' ? `
        vec3 toEdge = vD * 0.5 - abs(vL) + abs(gN) * 9.0;
        float edge = min(toEdge.x, min(toEdge.y, toEdge.z));
        float chip = fine.b;
        float worn = 1.0 - smoothstep(0.0, 0.035 + chip * 0.05, edge);
        albedo = mix(albedo, albedo * 1.32 + 0.03, worn * (0.4 + 0.6 * max(gN.y, 0.0)));
        albedo *= 1.0 - (1.0 - smoothstep(0.0, 0.012, edge)) * 0.45;
        relief -= worn * 0.5;
        lines = 1.0 - smoothstep(0.0, max(fwidth(edge) * 1.3, 0.008), edge);
        // Large slabs are laid in courses.
        if (vD.y > 1.0) {
          vec2 uv = abs(gN.y) > 0.5 ? vW.xz : vec2(vW.x + vW.z, vW.y);
          vec2 cell = abs(gN.y) > 0.5 ? vec2(1.05, 0.62) : vec2(0.92, 0.3375);
          float row = floor(uv.y / cell.y);
          vec2 g = vec2(fract(uv.x / cell.x + row * 0.5), fract(uv.y / cell.y));
          vec2 dj = min(g, 1.0 - g) * cell;
          float joint = 1.0 - smoothstep(0.006, 0.026, min(dj.x, dj.y));
          float tint = fract(sin(dot(vec2(floor(uv.x / cell.x + row * 0.5), row), vec2(12.9898, 78.233))) * 43758.5453);
          albedo *= 0.9 + tint * 0.18;
          albedo *= 1.0 - joint * 0.34;
          relief -= joint * 0.8;
          lines = max(lines, (1.0 - smoothstep(0.0, max(fwidth(uv.x), 0.01), min(dj.x, dj.y))) * 0.35);
        }` : ''}
        ${kind === 'ground' ? `
        albedo = mix(vec3(0.46, 0.35, 0.225), vec3(0.62, 0.49, 0.33), triplanar(vW * 0.02, gN).r) * (0.75 + 0.45 * triplanar(vW * 0.3, gN).g);
        float scrub = smoothstep(0.5, 0.66, triplanar(vW * 0.085, gN).g);
        albedo = mix(albedo, vec3(0.17, 0.175, 0.09), scrub * 0.4);
        vec2 gridUv = abs(fract(vW.xz * 0.5) - 0.5) / fwidth(vW.xz * 0.5);
        lines = (1.0 - clamp(min(gridUv.x, gridUv.y), 0.0, 1.0)) * 0.3;` : ''}
        ${kind === 'facade' ? `
        vec2 fuv = vec2(vW.x + vW.z, vW.y);
        vec2 fg = vec2(fract(fuv.x / 0.8 + floor(fuv.y / 0.37) * 0.5), fract(fuv.y / 0.37));
        vec2 fj = min(fg, 1.0 - fg) * vec2(0.8, 0.37);
        float fjoint = 1.0 - smoothstep(0.004, 0.02, min(fj.x, fj.y));
        albedo *= 1.0 - fjoint * 0.3 * step(abs(gN.y), 0.5);
        lines = max(fjoint * 0.22, 0.0);` : ''}
        vec3 clay = mix(vec3(0.23, 0.30, 0.275), vec3(0.32, 0.37, 0.33), max(gN.y, 0.0));
        clay = mix(clay, clay * vec3(1.0, 0.9, 0.72), st.z * 0.5);
        albedo = mix(albedo, clay, isMesh);
        diffuseColor.rgb = albedo * (1.0 - isPoints);
        float occ = ${kind === 'block' ? 'skyOcclusion(vW, gN)' : kind === 'facade' ? '0.42 + 0.58 * smoothstep(-13.9, -12.1, vW.z)' : '1.0'};
      `)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (isMesh < 0.5 && isPoints < 0.5) {
          vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
          float hx = dFdx(relief) * 0.075, hy = dFdy(relief) * 0.075;
          vec3 r1 = cross(py, normal), r2 = cross(normal, px);
          float det = dot(px, r1);
          normal = normalize(abs(det) * normal - sign(det) * (hx * r1 + hy * r2) * (1.0 - smoothstep(18.0, 60.0, vViewPosition.z)));
        }`)
      .replace('#include <aomap_fragment>', `
        reflectedLight.indirectDiffuse *= occ;
        reflectedLight.directDiffuse *= mix(1.0, occ, 0.25);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        ${kind === 'ground' ? '' : 'if (isPoints + isMesh < 0.5 && vW.z < -8.0) totalEmissiveRadiance += albedo * lampLight(vW, gN);'}
        totalEmissiveRadiance += vec3(0.006, 0.013, 0.012) * isPoints;
        totalEmissiveRadiance += vec3(0.33, 0.62, 0.53) * lines * isMesh * 0.5;
        totalEmissiveRadiance += vec3(1.0, 0.62, 0.2) * st.w * 1.7;`)
  }
  return material
}

function facadeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = []
  const add = (geometry: THREE.BufferGeometry, x: number, y: number, z: number) => {
    const plain = geometry.index ? geometry.toNonIndexed() : geometry
    plain.deleteAttribute('uv')
    plain.translate(x, y, z)
    parts.push(plain)
  }
  const { half, front, base, storey, storeys } = FACADE
  const bays = 7
  const bay = (half * 2) / bays
  const arch = (cx: number, width: number, height: number, foot: number) => {
    const w = width / 2
    const spring = foot + height * 0.58
    const path = new THREE.Path()
    path.moveTo(cx - w, foot)
    path.lineTo(cx - w, spring)
    path.bezierCurveTo(cx - w, spring + height * 0.2, cx - w * 0.5, spring + height * 0.31, cx, foot + height)
    path.bezierCurveTo(cx + w * 0.5, spring + height * 0.31, cx + w, spring + height * 0.2, cx + w, spring)
    path.lineTo(cx + w, foot)
    path.closePath()
    return path
  }
  for (let level = 0; level < storeys; level += 1) {
    const y = base + level * storey
    const z = front - level * 0.32
    const screen = new THREE.Shape()
    screen.moveTo(-half, 0); screen.lineTo(half, 0); screen.lineTo(half, storey); screen.lineTo(-half, storey); screen.closePath()
    for (let i = 0; i < bays; i += 1) screen.holes.push(arch(-half + (i + 0.5) * bay, bay * 0.6, storey * 0.72, 0.16))
    add(new THREE.ExtrudeGeometry(screen, { depth: 0.55, bevelEnabled: false, curveSegments: 10 }), 0, y, z - 0.55)
    // The gallery's back wall, with its own smaller doors.
    const inner = new THREE.Shape()
    inner.moveTo(-half, 0); inner.lineTo(half, 0); inner.lineTo(half, storey); inner.lineTo(-half, storey); inner.closePath()
    for (let i = 0; i < bays; i += 1) inner.holes.push(arch(-half + (i + 0.5) * bay, bay * 0.3, storey * 0.52, 0.16))
    add(new THREE.ExtrudeGeometry(inner, { depth: 0.2, bevelEnabled: false, curveSegments: 6 }), 0, y, z - 2.1)
    add(new THREE.BoxGeometry(half * 2 + 0.5, 0.16, 2.6), 0, y + 0.02, z - 0.85)
    add(new THREE.BoxGeometry(half * 2 + 0.9, 0.09, 0.95), 0, y + storey - 0.22, z + 0.12)
    for (let i = 0; i <= bays; i += 1) {
      const x = -half + i * bay
      add(new THREE.CylinderGeometry(0.13, 0.16, storey - 0.55, 10), x, y + storey / 2 - 0.1, z + 0.16)
      add(new THREE.BoxGeometry(0.44, 0.2, 0.44), x, y + 0.2, z + 0.16)
      add(new THREE.BoxGeometry(0.46, 0.16, 0.46), x, y + storey - 0.38, z + 0.16)
    }
    if (level > 0) {
      add(new THREE.BoxGeometry(half * 2, 0.08, 0.12), 0, y + 0.66, z + 0.3)
      for (let i = 0; i < 74; i += 1) add(new THREE.BoxGeometry(0.075, 0.5, 0.075), -half + 0.12 + i * ((half * 2 - 0.24) / 73), y + 0.38, z + 0.3)
    }
  }
  add(new THREE.BoxGeometry(half * 2, storey * storeys, 0.4), 0, base + (storey * storeys) / 2, front - 5.2)
  add(new THREE.BoxGeometry(0.4, storey * storeys, 5.2), -half, base + (storey * storeys) / 2, front - 2.8)
  add(new THREE.BoxGeometry(0.4, storey * storeys, 5.2), half, base + (storey * storeys) / 2, front - 2.8)
  const roof = base + storey * storeys
  add(new THREE.BoxGeometry(half * 2 + 0.8, 0.26, 5.6), 0, roof + 0.1, front - 3)
  for (let i = 0; i < 40; i += 1) add(new THREE.BoxGeometry(0.34, 0.5, 0.2), -half + 0.2 + i * ((half * 2 - 0.4) / 39), roof + 0.45, front - 1)
  // Domed kiosks along the roof.
  for (const [x, scale] of [[-8.7, 1], [0, 1.45], [8.7, 1]] as const) {
    const z = front - 2.8
    const profile = Array.from({ length: 15 }, (_, i) => {
      const t = i / 14
      return new THREE.Vector2(Math.max(0.001, (Math.cos(t * Math.PI * 0.5) ** 0.72) * 1.12 * scale), (Math.sin(t * Math.PI * 0.5) * 1.12 + t ** 6 * 0.3) * scale)
    })
    add(new THREE.LatheGeometry(profile, 28), x, roof + 0.2 + 1.72 * scale, z)
    add(new THREE.CylinderGeometry(1.42 * scale, 1.42 * scale, 0.11, 8), x, roof + 0.2 + 1.68 * scale, z)
    add(new THREE.CylinderGeometry(1.2 * scale, 1.28 * scale, 0.24, 8), x, roof + 0.3, z)
    for (let k = 0; k < 8; k += 1) {
      const a = (k / 8) * Math.PI * 2 + Math.PI / 8
      add(new THREE.CylinderGeometry(0.075 * scale, 0.095 * scale, 1.4 * scale, 7), x + Math.cos(a) * 1.02 * scale, roof + 0.3 + 0.7 * scale, z + Math.sin(a) * 1.02 * scale)
    }
    add(new THREE.CylinderGeometry(0.02, 0.05, 0.6 * scale, 6), x, roof + 0.2 + 3.3 * scale, z)
  }
  const merged = mergeGeometries(parts)
  parts.forEach((part) => part.dispose())
  return merged
}

function hillsGeometry(): THREE.BufferGeometry {
  const random = mulberry(21)
  const phases = Array.from({ length: 6 }, () => random() * 6.28)
  const segments = 180
  const positions: number[] = []
  for (const [radius, height, seed] of [[95, 20, 0], [150, 46, 2.4]] as const) {
    const top = (a: number) => {
      let y = 0
      phases.forEach((phase, i) => { y += Math.sin(a * (2 + i * 2.7) + phase + seed) / (1 + i * 0.9) })
      return Math.max(0.5, (0.42 + y * 0.24) * height)
    }
    for (let i = 0; i < segments; i += 1) {
      const a = (i / segments) * Math.PI * 2
      const b = ((i + 1) / segments) * Math.PI * 2
      const p = (angle: number, y: number, r: number) => [Math.cos(angle) * r, y, Math.sin(angle) * r]
      const [a0, b0] = [p(a, -1, radius), p(b, -1, radius)]
      const [a1, b1] = [p(a, top(a), radius + 24), p(b, top(b), radius + 24)]
      positions.push(...a0, ...a1, ...b0, ...b0, ...a1, ...b1)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.computeVertexNormals()
  return geometry
}

function buildPoints(blocks: Block[], heights: HeightMap, facade: THREE.Mesh, count: number): THREE.BufferGeometry {
  const random = mulberry(99)
  const cumulative: number[] = []
  let total = 0
  for (const b of blocks) { total += b.w * b.d + 2 * b.h * (b.w + b.d); cumulative.push(total) }
  const position = new Float32Array(count * 3)
  const normal = new Float32Array(count * 3)
  const light = new Float32Array(count * 2)
  const p = new THREE.Vector3()
  const n = new THREE.Vector3()
  const facadeCount = Math.floor(count * 0.24)
  const sampler = new MeshSurfaceSampler(facade).build()
  let filled = 0
  const push = (sun: number) => {
    position.set([p.x + n.x * 0.025, p.y + n.y * 0.025, p.z + n.z * 0.025], filled * 3)
    normal.set([n.x, n.y, n.z], filled * 3)
    light.set([sun, random()], filled * 2)
    filled += 1
  }
  while (filled < facadeCount) { sampler.sample(p, n); push(n.dot(SUN) > 0 && p.y > 1.5 ? 1 : 0) }
  let guard = 0
  while (filled < count && guard < count * 12) {
    guard += 1
    const target = random() * total
    let low = 0
    let high = cumulative.length - 1
    while (low < high) { const mid = (low + high) >> 1; if (cumulative[mid] < target) low = mid + 1; else high = mid }
    const b = blocks[low]
    const u = random() - 0.5
    const v = random() - 0.5
    const top = b.w * b.d
    const sideX = b.h * b.d
    const pick = random() * (top + 2 * sideX + 2 * b.h * b.w)
    if (pick < top) { p.set(b.x + u * b.w, b.y + b.h / 2, b.z + v * b.d); n.set(0, 1, 0) }
    else if (pick < top + 2 * sideX) { const s = random() < 0.5 ? -1 : 1; p.set(b.x + s * b.w / 2, b.y + u * b.h, b.z + v * b.d); n.set(s, 0, 0) }
    else { const s = random() < 0.5 ? -1 : 1; p.set(b.x + u * b.w, b.y + v * b.h, b.z + s * b.d / 2); n.set(0, 0, s) }
    // Skip faces buried in a neighbouring block.
    if (heights.at(p.x + n.x * 0.09, p.z + n.z * 0.09) > p.y + 0.02) continue
    push(n.dot(SUN) > 0 ? heights.sunlit(p.clone().addScaledVector(n, 0.05)) : 0)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(position.subarray(0, filled * 3), 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal.subarray(0, filled * 3), 3))
  geometry.setAttribute('light', new THREE.BufferAttribute(light.subarray(0, filled * 2), 2))
  return geometry
}

function pointsMaterial(uniforms: SceneUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uSize: { value: 1 }, uSun: { value: SUN } } as unknown as Record<string, THREE.IUniform>,
    vertexShader: /* glsl */ `
      attribute vec2 light; uniform float uSize; uniform float uTime; uniform vec3 uSun; varying vec3 vColor;
      ${COMMON}
      void main() {
        vec4 st = stateAt(position);
        // Leave before the expensive part for points that are not showing.
        if (st.x * (1.0 - st.y) < 0.5) { vColor = vec3(0.0); gl_PointSize = 1.0; gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        vec3 c = stone(position, normal);
        float sun = max(dot(normal, uSun), 0.0) * light.x;
        vColor = c * (vec3(0.62, 0.72, 0.76) + vec3(1.75, 1.2, 0.72) * sun) + vec3(1.0, 0.6, 0.18) * st.w * 1.4;
        vec3 p = position;
        // Points lift off the surface as the sweep arrives, then settle.
        float s = mix(-42.0, 42.0, uSweep.x) - sweepCoord(position);
        p += normal * exp(-max(s, 0.0) * 0.55) * (light.y * 1.3) * step(0.001, uSweep.x) * step(uSweep.x, 0.999);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(uSize * (0.7 + light.y * 0.6) * 44.0 / -mv.z, 1.7, 9.0);
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        if (length(gl_PointCoord - 0.5) > 0.5) discard;
        gl_FragColor = vec4(vColor, 1.0);
        #include <colorspace_fragment>
      }`,
  })
}

export function skyMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uSun: { value: SUN }, uDark: { value: 0 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      varying vec3 vDir; uniform vec3 uSun; uniform float uDark;
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        vec3 c = mix(vec3(0.80, 0.50, 0.29), vec3(0.36, 0.43, 0.49), smoothstep(0.02, 0.24, h));
        c = mix(c, vec3(0.07, 0.15, 0.24), smoothstep(0.1, 0.6, h));
        vec2 a = normalize(d.xz), b = normalize(uSun.xz);
        float toSun = max(dot(a, b), 0.0);
        c += vec3(0.75, 0.38, 0.13) * pow(toSun, 5.0) * exp(-h * 4.5) * 0.75;
        c = mix(c, vec3(0.012, 0.026, 0.025), uDark);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  })
}

export class Balls {
  readonly mesh: THREE.InstancedMesh
  private readonly position: THREE.Vector3[] = []
  private readonly velocity: THREE.Vector3[] = []
  private readonly radius: number[] = []
  private readonly wait: number[] = []
  private readonly random = mulberry(5)

  constructor(private readonly heights: HeightMap, count = 64) {
    this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshPhysicalMaterial({ roughness: 0.28, clearcoat: 0.7, clearcoatRoughness: 0.2 }), count)
    this.mesh.castShadow = true
    this.mesh.receiveShadow = true
    this.mesh.frustumCulled = false
    const colors = [0xf3a63a, 0xf2ead8, 0xc8502e, 0x5fae98].map((value) => new THREE.Color(value))
    for (let i = 0; i < count; i += 1) {
      this.position.push(new THREE.Vector3())
      this.velocity.push(new THREE.Vector3())
      this.radius.push(0.17 + this.random() * 0.17)
      this.wait.push(this.random() * 3.5)
      this.mesh.setColorAt(i, colors[i % colors.length])
      this.spawn(i)
    }
  }

  private spawn(i: number) {
    const r = this.random
    const side = Math.floor(r() * 3)
    const along = (r() - 0.5) * 20
    const out = 13 + r() * 5.5
    if (side === 0) { this.position[i].set(out, 2 + r() * 4, along); this.velocity[i].set(-1.4 - r(), 0, (r() - 0.5) * 1.4) }
    else if (side === 1) { this.position[i].set(-out, 2 + r() * 4, along); this.velocity[i].set(1.4 + r(), 0, (r() - 0.5) * 1.4) }
    else { this.position[i].set(along + 4, 2 + r() * 4, out); this.velocity[i].set((r() - 0.5) * 1.4, 0, -1.4 - r()) }
  }

  step(delta: number) {
    const h = 1 / 120
    for (let time = Math.min(delta, 0.05); time > 0; time -= h) {
      this.position.forEach((p, i) => {
        if (this.wait[i] > 0) { this.wait[i] -= h; return }
        const v = this.velocity[i]
        const r = this.radius[i]
        v.y -= 9.8 * h
        for (const axis of ['x', 'z'] as const) {
          const next = p[axis] + v[axis] * h
          const ahead = next + Math.sign(v[axis]) * r
          const wall = axis === 'x' ? this.heights.at(ahead, p.z) : this.heights.at(p.x, ahead)
          if (wall > p.y) v[axis] *= -0.55
          else p[axis] = next
        }
        p.y += v.y * h
        const floor = this.heights.at(p.x, p.z) + r
        if (p.y < floor) {
          p.y = floor
          if (v.y < 0) v.y *= -0.56
          v.x *= 0.985
          v.z *= 0.985
          // A ball that has come to rest is nudged towards the next step down.
          if (Math.hypot(v.x, v.z) < 0.6) { v.x -= Math.sign(p.x) * 0.5; v.z -= Math.sign(p.z) * 0.3 }
        }
        if (p.y < WATER_Y - r) { this.spawn(i); this.wait[i] = this.random() * 1.5 }
      })
    }
  }

  sync(scale: number) {
    const matrix = new THREE.Matrix4()
    this.position.forEach((p, i) => {
      const s = this.wait[i] > 0 ? 0 : this.radius[i] * scale
      this.mesh.setMatrixAt(i, matrix.makeScale(s, s, s).setPosition(p))
    })
    this.mesh.instanceMatrix.needsUpdate = true
    this.mesh.visible = scale > 0.01
  }
}

export type Stepwell = {
  scene: THREE.Scene
  uniforms: SceneUniforms
  heights: HeightMap
  balls: Balls
  sky: THREE.ShaderMaterial
  points: THREE.ShaderMaterial
  cloud: THREE.Points
  sun: THREE.DirectionalLight
  fog: THREE.Fog
  lamps: THREE.Object3D
}

export function buildStepwell(pointCount: number): Stepwell {
  const scene = new THREE.Scene()
  const fog = new THREE.Fog(0xc59a74, 34, 300)
  scene.fog = fog
  const blocks = buildBlocks()
  const heights = new HeightMap(blocks)
  const uniforms: SceneUniforms = {
    uNoise: { value: noiseTexture() },
    uHeights: { value: heights.texture() },
    uSweep: { value: new THREE.Vector3() },
    uLens: { value: new THREE.Vector4(0, 0, 0, 0) },
    uTime: { value: 0 },
  }

  const masonry = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), stoneMaterial(uniforms, 'block'), blocks.length)
  const matrix = new THREE.Matrix4()
  blocks.forEach((b, i) => masonry.setMatrixAt(i, matrix.makeScale(b.w, b.h, b.d).setPosition(b.x, b.y, b.z)))
  masonry.castShadow = masonry.receiveShadow = true
  scene.add(masonry)

  const facade = new THREE.Mesh(facadeGeometry(), stoneMaterial(uniforms, 'facade'))
  facade.castShadow = facade.receiveShadow = true
  scene.add(facade)

  const groundMaterial = stoneMaterial(uniforms, 'ground')
  const plain = new THREE.Shape()
  plain.absarc(0, 0, 230, 0, Math.PI * 2)
  const hole = new THREE.Path()
  hole.moveTo(-24, -24); hole.lineTo(24, -24); hole.lineTo(24, 24); hole.lineTo(-24, 24); hole.closePath()
  plain.holes.push(hole)
  const ground = new THREE.Mesh(new THREE.ShapeGeometry(plain, 48).rotateX(-Math.PI / 2), groundMaterial)
  ground.position.y = -0.03
  ground.receiveShadow = true
  scene.add(ground, new THREE.Mesh(hillsGeometry(), groundMaterial))

  const points = pointsMaterial(uniforms)
  const cloud = new THREE.Points(buildPoints(blocks, heights, facade, pointCount), points)
  cloud.frustumCulled = false
  scene.add(cloud)

  const sky = skyMaterial()
  const dome = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 20), sky)
  dome.renderOrder = -1
  scene.add(dome)

  const sun = new THREE.DirectionalLight(0xffc48a, 5.2)
  sun.position.copy(SUN).multiplyScalar(60)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 27, bottom: -27, near: 20, far: 110 })
  sun.shadow.bias = -0.0006
  sun.shadow.normalBias = 0.035
  scene.add(sun, new THREE.HemisphereLight(0x8fb4d6, 0x7d5a42, 1.5))
  // Sunlight returned by the bright flank into the shaded one.
  const bounce = new THREE.DirectionalLight(0xe09a62, 0.42)
  bounce.position.set(20, 3, 7)
  scene.add(bounce)

  const lamps = new THREE.Group()
  const bulb = new THREE.SphereGeometry(0.075, 10, 8)
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 3.4, 1.05), fog: false })
  for (let level = 0; level < FACADE.storeys; level += 1) {
    for (let i = 0; i < 7; i += 1) {
      if ((i * 3 + level * 2) % 4 === 3) continue
      const lamp = new THREE.Mesh(bulb, glow)
      lamp.position.set(-FACADE.half + (i + 0.5) * (FACADE.half * 2 / 7), FACADE.base + level * FACADE.storey + 1.55, FACADE.front - level * 0.32 - 1.1)
      lamps.add(lamp)
    }
  }
  scene.add(lamps)

  const balls = new Balls(heights)
  scene.add(balls.mesh)
  return { scene, uniforms, heights, balls, sky, points, cloud, sun, fog, lamps }
}
