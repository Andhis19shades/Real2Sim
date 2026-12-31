import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { MeshSurfaceSampler } from 'three/addons/math/MeshSurfaceSampler.js'

/*
 * A procedural city at night, in the manner of downtown Dubai. It is illustration, not
 * reconstruction output: the user's own models are only ever drawn by ThreePreview.
 *
 * One unit is about ten metres. Most of the city is axis-aligned blocks, so a height map describes
 * it. That map drives occlusion, shadows, point sampling, pointer picking and the falling balls.
 */

const MAP_SIZE = 1024
const MAP_HALF = 60
export const LAKE = { x0: -1, x1: 24, z0: -11, z1: 9 }
export const WATER_Y = -0.12
export const SUN = new THREE.Vector3(-0.62, 0.66, 0.42).normalize()
const HIGHWAY = { x0: -11, x1: -4 }

// Styles read by the shader.
const OFFICE = 0
const LANDMARK = 1
const PODIUM = 2
const PLAIN = 3
const TIER = 2.8

type Block = { x: number; y: number; z: number; w: number; h: number; d: number; seed: number; style: number; top: number }

function mulberry(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function buildBlocks(): Block[] {
  const random = mulberry(1312)
  const blocks: Block[] = []
  const add = (x: number, z: number, w: number, d: number, y0: number, y1: number, seed: number, style: number, top = y1) => {
    if (y1 > y0 && w > 0 && d > 0) blocks.push({ x, y: (y0 + y1) / 2, z, w, h: y1 - y0, d, seed, style, top })
  }
  const roof = (x: number, z: number, w: number, d: number, y: number, seed: number) => {
    add(x, z, w * 0.96, d * 0.96, y, y + 0.14, seed, PLAIN)
    for (let i = 0; i < 3; i += 1) add(x + (random() - 0.5) * w * 0.5, z + (random() - 0.5) * d * 0.5, w * (0.14 + random() * 0.2), d * (0.14 + random() * 0.2), y, y + 0.3 + random() * 0.55, seed, PLAIN)
  }
  const tower = (x: number, z: number, w: number, d: number, height: number) => {
    const seed = random()
    const kind = random()
    if (kind < 0.3) {
      // Stepped crown.
      const first = height * (0.58 + random() * 0.14)
      const second = first + (height - first) * 0.55
      add(x, z, w, d, 0, first, seed, OFFICE, height)
      add(x, z, w * 0.78, d * 0.78, first, second, seed, OFFICE, height)
      add(x, z, w * 0.54, d * 0.54, second, height, seed, OFFICE)
      add(x, z, 0.12, 0.12, height, height + 2.4, seed, PLAIN)
    } else if (kind < 0.52) {
      // Two slabs either side of a taller core.
      add(x - w * 0.27, z, w * 0.42, d, 0, height * 0.9, seed, OFFICE)
      add(x + w * 0.27, z, w * 0.42, d * 0.88, 0, height, seed, OFFICE)
      add(x, z, w * 0.2, d * 0.7, 0, height * 1.05, seed, PLAIN)
      roof(x + w * 0.27, z, w * 0.42, d * 0.88, height, seed)
    } else if (kind < 0.7) {
      // Corners cut away, so the plan is a thick cross.
      add(x, z, w, d * 0.62, 0, height * 0.95, seed, OFFICE, height)
      add(x, z, w * 0.62, d, 0, height, seed, OFFICE)
      roof(x, z, w * 0.62, d * 0.8, height, seed)
    } else {
      add(x, z, w, d, 0, height, seed, OFFICE)
      roof(x, z, w, d, height, seed)
    }
  }

  const columns = [-49, -36, -23.5, 4.5, 17.5, 30.5, 43.5]
  for (const cx of columns) {
    for (let cz = -52; cz <= 40; cz += 13) {
      const inLake = cx > LAKE.x0 - 1 && cx < LAKE.x1 + 1 && cz > LAKE.z0 - 5 && cz < LAKE.z1 + 5
      const reserved = (cx === 17.5 && cz === -26) || (cx === 30.5 && cz === -13) || (cx === -23.5 && cz === -13) || (cx === -23.5 && cz === -39)
      if (inLake || reserved) continue
      const alongHighway = cx === -23.5 || cx === 4.5
      const nearCamera = cz > 20
      const podium = 0.7 + random() * 1.1
      add(cx, cz, 10.2, 10.2, 0, podium, random(), PODIUM)
      const count = random() < 0.35 ? 1 : 2
      for (let i = 0; i < count; i += 1) {
        const w = 3.4 + random() * 1.7
        const d = 3.4 + random() * 1.7
        let height = 7 + random() ** 1.6 * 19 + (alongHighway ? 7 + random() * 8 : 0)
        if (nearCamera) height = Math.abs(cx) > 28 ? Math.min(height, 19) : 4 + random() * 6
        if (cz > 33 && Math.abs(cx) < 28) height = 2 + random() * 3
        const side = count === 1 ? 0 : i ? 2.45 : -2.45
        tower(cx + (random() - 0.5) * (count === 1 ? 2 : 0.5) + side, cz + (random() - 0.5) * 3.6, w, d, height)
      }
    }
  }

  // The landmark: a buttressed core whose wings step back in a spiral as it climbs.
  const lx = 17.5
  const lz = -27
  add(lx, lz, 11, 11, 0, 1, 0.42, PODIUM)
  const tiers = 16
  for (let i = 0; i < tiers; i += 1) {
    const y0 = 1 + i * TIER
    const y1 = y0 + TIER
    const reach = (wing: number) => Math.max(0, 4.9 - Math.floor((i + wing) / 4) * 1.15 - i * 0.055)
    const core = 2.5 - i * 0.085
    add(lx, lz, core, core, y0, y1, 0.42, LANDMARK, 62)
    for (let wing = 0; wing < 4; wing += 1) {
      const length = reach(wing)
      const width = 1.75 - i * 0.045
      if (length < core * 0.55) continue
      const shift = length / 2
      const dir = [[1, 0], [0, 1], [-1, 0], [0, -1]][wing]
      add(lx + dir[0] * shift, lz + dir[1] * shift, dir[0] ? length : width, dir[1] ? length : width, y0, y1, 0.42, LANDMARK, 62)
    }
  }
  add(lx, lz, 0.75, 0.75, 45.8, 51, 0.42, LANDMARK, 62)
  add(lx, lz, 0.36, 0.36, 51, 56.5, 0.42, LANDMARK, 62)
  add(lx, lz, 0.12, 0.12, 56.5, 62, 0.42, PLAIN)

  // Elevated metro line beside the highway.
  for (let z = -58; z < 58; z += 4) {
    add(-12.4, z + 2, 0.75, 3.96, 1.05, 1.28, 0.1, PLAIN)
    add(-12.4, z + 2, 0.24, 0.24, 0, 1.05, 0.1, PLAIN)
  }
  // Promenade around the lake.
  add((LAKE.x0 + LAKE.x1) / 2, LAKE.z1 + 0.45, LAKE.x1 - LAKE.x0 + 1.8, 0.9, -0.3, 0.12, 0.3, PLAIN)
  add((LAKE.x0 + LAKE.x1) / 2, LAKE.z0 - 0.45, LAKE.x1 - LAKE.x0 + 1.8, 0.9, -0.3, 0.12, 0.3, PLAIN)
  add(LAKE.x0 - 0.45, (LAKE.z0 + LAKE.z1) / 2, 0.9, LAKE.z1 - LAKE.z0, -0.3, 0.12, 0.3, PLAIN)
  add(LAKE.x1 + 0.45, (LAKE.z0 + LAKE.z1) / 2, 0.9, LAKE.z1 - LAKE.z0, -0.3, 0.12, 0.3, PLAIN)
  // Nearest first, so hidden walls are rejected before they are shaded.
  return blocks.sort((a, b) => (b.z - a.z) || (Math.abs(a.x) - Math.abs(b.x)))
}

function outskirts(): Block[] {
  const random = mulberry(77)
  const blocks: Block[] = []
  while (blocks.length < 2300) {
    const x = (random() - 0.5) * 460
    const z = -270 + random() * 330
    if (Math.abs(x) < 57 && z > -60) continue
    if (z > 20 && Math.abs(x) < 80) continue
    if (((x % 13) + 13) % 13 < 3 || ((z % 13) + 13) % 13 < 3) continue
    const far = Math.hypot(x, z)
    const cluster = Math.exp(-((x + 70) ** 2 + (z + 150) ** 2) / 1500) + Math.exp(-((x - 90) ** 2 + (z + 105) ** 2) / 1300)
    const h = random() < 0.12 + cluster * 0.6 ? 5 + random() * (9 + cluster * 24) : 0.8 + random() * 2.2
    if (far > 265) continue
    const w = 2.5 + random() * 3.6
    blocks.push({ x, y: h / 2, z, w, h, d: 2.5 + random() * 3.6, seed: random(), style: OFFICE, top: h })
  }
  return blocks
}

export class HeightMap {
  readonly data = new Float32Array(MAP_SIZE * MAP_SIZE)

  constructor(blocks: Block[], extra: Array<[number, number, number, number, number]>) {
    const index = (v: number) => Math.round(((v + MAP_HALF) / (MAP_HALF * 2)) * MAP_SIZE)
    const fill = (x0: number, x1: number, z0: number, z1: number, top: number, lower = false) => {
      const i1 = Math.min(MAP_SIZE, index(x1))
      const j1 = Math.min(MAP_SIZE, index(z1))
      for (let j = Math.max(0, index(z0)); j < j1; j += 1) {
        for (let i = Math.max(0, index(x0)); i < i1; i += 1) {
          const at = j * MAP_SIZE + i
          if (lower || top > this.data[at]) this.data[at] = top
        }
      }
    }
    fill(LAKE.x0, LAKE.x1, LAKE.z0, LAKE.z1, -2, true)
    for (const b of blocks) fill(b.x - b.w / 2, b.x + b.w / 2, b.z - b.d / 2, b.z + b.d / 2, b.y + b.h / 2)
    for (const [x, z, w, d, top] of extra) fill(x - w / 2, x + w / 2, z - d / 2, z + d / 2, top)
  }

  at(x: number, z: number): number {
    const i = Math.floor(((x + MAP_HALF) / (MAP_HALF * 2)) * MAP_SIZE)
    const j = Math.floor(((z + MAP_HALF) / (MAP_HALF * 2)) * MAP_SIZE)
    if (i < 0 || j < 0 || i >= MAP_SIZE || j >= MAP_SIZE) return 0
    return this.data[j * MAP_SIZE + i]
  }

  /** First point where a ray meets the city, or null. */
  pick(origin: THREE.Vector3, direction: THREE.Vector3): THREE.Vector3 | null {
    const p = origin.clone()
    for (let i = 0; i < 420; i += 1) {
      p.addScaledVector(direction, 0.4)
      if (Math.abs(p.x) < MAP_HALF && Math.abs(p.z) < MAP_HALF && p.y < Math.max(this.at(p.x, p.z), WATER_Y)) return p
    }
    return null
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

/** Tileable noise: R broad, G medium, B fine. */
function noiseTexture(): THREE.DataTexture {
  const size = 256
  const random = mulberry(7)
  const layers = [4, 8, 16, 32, 64, 128].map((cells) => {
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
  })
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
#ifndef LIFT
#define LIFT 0.16
#endif
uniform sampler2D uNoise;
uniform sampler2D uHeights;
uniform vec3 uSweep;   // progress of points, mesh, simulation
uniform vec4 uLens;    // xyz centre, w radius
uniform float uTime;
uniform vec3 uSun;
const vec3 HAZE = vec3(0.020, 0.031, 0.062);
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float sweepCoord(vec3 p) { return clamp(p.x * 0.7 - p.z * 0.3 + p.y * 0.22, -66.0, 84.0) + (texture2D(uNoise, p.xz * 0.02 + p.y * 0.012).g - 0.5) * 12.0; }
// x: points, y: mesh, z: simulation (0 or 1 each). w: brightness of the travelling seam.
vec4 stateAt(vec3 p) {
  float s = sweepCoord(p);
  vec3 edge = mix(vec3(-78.0), vec3(96.0), uSweep);
  vec3 on = step(vec3(s), edge);
  vec3 band = exp(-abs(edge - s) * 1.5) * step(0.001, uSweep) * step(uSweep, vec3(0.999));
  float seam = max(band.x, max(band.y, band.z));
  float ring = distance(p, uLens.xyz) - uLens.w;
  if (uLens.w > 0.01 && ring < 0.0) on.x = 1.0;
  if (uLens.w > 0.01) seam = max(seam, exp(-abs(ring) * 4.5) * 0.4);
  return vec4(on, seam);
}
vec3 lampColour(float h) {
  return h < 0.52 ? vec3(1.0, 0.60, 0.27) : h < 0.82 ? vec3(1.0, 0.82, 0.58) : vec3(0.62, 0.82, 1.0);
}
vec3 skyAt(vec3 d) {
  float h = max(d.y, 0.0);
  vec3 c = mix(vec3(0.024, 0.036, 0.074), vec3(0.011, 0.021, 0.056), smoothstep(0.0, 0.3, h));
  c += vec3(0.095, 0.044, 0.016) * exp(-h * 15.0) * exp(-max(cameraPosition.y - 24.0, 0.0) * 0.035);
  return mix(c, vec3(0.003, 0.006, 0.019), smoothstep(0.12, 0.8, h));
}
vec2 cellSize(float seed) { return vec2(0.27 + fract(seed * 7.3) * 0.16, 0.36 + fract(seed * 3.7) * 0.06); }
// Whether a window is lit, and its colour. Tenants light whole runs of a floor.
vec4 tenant(vec2 id, float seed) {
  float run = hash(vec2(floor(id.x / 4.0) + seed * 91.0, id.y * 1.7 + seed * 53.0));
  float one = hash(id + seed * 137.0);
  float density = 0.12 + fract(seed * 11.7) * 0.34;
  float lit = step(run, density * 0.62) * step(one, 0.86) + step(one, density * 0.36);
  float warm = hash(vec2(floor(id.x / 4.0) * 3.1 + seed * 17.0, id.y + 9.0));
  return vec4(lampColour(fract(warm * 0.6 + seed * 0.55)), min(lit, 1.0) * (0.45 + 0.9 * hash(id * 1.7 + 3.0)));
}
float heightAt(vec2 p) { return texture2D(uHeights, p / ${(MAP_HALF * 2).toFixed(1)} + 0.5).r; }
float openness(vec3 p, vec3 n) {
  vec3 q = p + n * LIFT;
  float o = 0.0;
  for (int i = 0; i < 6; i++) {
    float a = float(i) * 1.0472 + 0.35;
    vec2 d = vec2(cos(a), sin(a));
    float reach = mod(float(i), 2.0) > 0.5 ? 1.4 : 5.0;
    float slope = max((heightAt(q.xz + d * 0.4) - q.y) / 0.4, (heightAt(q.xz + d * reach) - q.y) / reach);
    o += slope > 0.0 ? slope / sqrt(1.0 + slope * slope) : 0.0;
  }
  return pow(1.0 - o / 6.0, 1.2);
}
float sunlight(vec3 p, vec3 n) {
  float lit = 1.0;
  float t = 0.2 + 0.2 * hash(p.xz * 37.0 + p.y * 11.0);
  for (int i = 0; i < 56; i++) {
    vec3 q = p + n * LIFT + uSun * t;
    lit = min(lit, clamp((q.y - heightAt(q.xz)) * 2.4 / (0.4 + t * 0.12) + 0.5, 0.0, 1.0));
    t += 0.2 + t * 0.042;
  }
  return lit;
}
vec3 clayLook(vec3 p, vec3 n, float simulated, float lines) {
  vec3 clay = mix(vec3(0.105, 0.135, 0.205), vec3(0.165, 0.150, 0.140), simulated * 0.8);
  float direct = max(dot(n, uSun), 0.0);
  if (direct > 0.0) direct *= sunlight(p, n);
  vec3 c = clay * (vec3(0.30, 0.42, 0.70) * openness(p, n) + vec3(2.5, 2.15, 1.75) * direct);
  return c + vec3(0.24, 0.44, 0.86) * lines * 0.4;
}
vec3 finish(vec3 c, vec3 p, float seam, float distance) {
  c += vec3(1.0, 0.60, 0.20) * seam * 1.6;
  float haze = 1.0 - exp(-pow(distance * 0.0056, 1.35));
  vec3 glow = mix(HAZE + vec3(0.060, 0.028, 0.009) * exp(-max(p.y, 0.0) * 0.07) * exp(-max(cameraPosition.y - 24.0, 0.0) * 0.035), vec3(0.004, 0.007, 0.015), uSweep.x);
  return mix(c, glow, haze);
}
`

export type SceneUniforms = {
  uNoise: { value: THREE.Texture }
  uHeights: { value: THREE.Texture }
  uSweep: { value: THREE.Vector3 }
  uLens: { value: THREE.Vector4 }
  uTime: { value: number }
  uSun: { value: THREE.Vector3 }
}

const asUniforms = (uniforms: object) => uniforms as unknown as Record<string, THREE.IUniform>

function towerMaterial(uniforms: SceneUniforms, instanced: boolean, near: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: asUniforms({ ...uniforms }),
    // Curved towers are only roughly described by the height map, so look from further out.
    defines: instanced ? {} : { LIFT: '2.6' },
    side: instanced ? THREE.FrontSide : THREE.DoubleSide,
    vertexShader: /* glsl */ `
      ${instanced ? 'attribute vec3 traits;' : 'attribute vec3 traits; attribute vec2 facade;'}
      varying vec3 vW; varying vec3 vN; varying vec2 vU; varying vec3 vTraits; varying vec3 vL; varying vec3 vD;
      void main() {
        vec4 w = vec4(position, 1.0);
        ${instanced ? `w = instanceMatrix * w;
        vD = vec3(instanceMatrix[0][0], instanceMatrix[1][1], instanceMatrix[2][2]);
        vL = position * vD;
        vU = vec2(abs(normal.x) > 0.5 ? -w.z * sign(normal.x) : w.x * sign(normal.z), w.y);` : 'vD = vec3(9.0); vL = vec3(0.0); vU = facade;'}
        vW = w.xyz; vN = normal; vTraits = traits;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vW; varying vec3 vN; varying vec2 vU; varying vec3 vTraits; varying vec3 vL; varying vec3 vD;
      ${COMMON}
      // Looks through the glass into a box-shaped room, so near windows have real depth.
      vec3 room(vec2 f, vec3 ray, vec2 id, vec3 lamp) {
        vec3 d = ray + vec3(1e-4);
        vec3 far = vec3(d.x > 0.0 ? 1.0 - f.x : -f.x, d.y > 0.0 ? 1.0 - f.y : -f.y, 1.0) / d;
        float t = min(far.x, min(far.y, max(far.z, 0.0)));
        vec3 hit = vec3(f, 0.0) + d * t;
        float shade = 0.5;
        if (t == far.y) shade = d.y > 0.0 ? 0.75 + 2.6 * smoothstep(0.20, 0.12, abs(hit.x - 0.5)) * step(0.15, hit.z) : 0.26;
        else if (t == far.z) shade = 0.66 - 0.45 * step(hit.y, 0.3 + 0.35 * hash(id + floor(hit.x * 4.0))) ;
        shade *= 1.0 - 0.45 * hit.z;
        return lamp * shade;
      }
      void main() {
        vec3 n = normalize(gl_FrontFacing ? vN : -vN);
        vec4 st = stateAt(vW);
        float isMesh = st.y;
        float isPoints = st.x * (1.0 - isMesh);
        vec3 toEye = cameraPosition - vW;
        float distance = length(toEye);
        vec3 view = toEye / distance;
        float seed = vTraits.x, style = vTraits.y, top = vTraits.z;
        vec3 toEdge = vD * 0.5 - abs(vL) + abs(n) * 99.0;
        float edge = min(toEdge.x, min(toEdge.y, toEdge.z));
        float pixel = max(fwidth(vU.x), fwidth(vU.y));
        float wall = 1.0 - step(0.5, abs(n.y));
        vec3 colour = vec3(0.0);

        if (isMesh > 0.5) {
          float lines = ${instanced ? '1.0 - smoothstep(0.0, max(fwidth(edge) * 1.2, 0.02), edge)' : '0.0'};
          vec2 g = abs(fract(vU / vec2(1.6, 1.8) + 0.5) - 0.5) * vec2(1.6, 1.8) / max(fwidth(vU), vec2(1e-4));
          float web = (1.0 - clamp(min(g.x, g.y), 0.0, 1.0)) * wall * (1.0 - smoothstep(0.25, 0.7, pixel));
          colour = clayLook(vW, n, st.z, max(lines, web * 0.45));
        } else if (isPoints > 0.5) {
          colour = vec3(0.0025, 0.0045, 0.010);
        } else {
          ${near ? 'float open = openness(vW, n);' : 'float open = 0.85;'}
          float grain = texture2D(uNoise, vU * 0.35).g;
          vec3 skin = mix(vec3(0.028, 0.042, 0.066), vec3(0.105, 0.090, 0.076), step(0.55, fract(seed * 5.1)) * fract(seed * 9.1)) * (0.7 + 0.6 * grain);
          // Light spilling up from the streets, and a trace of sky.
          float street = exp(-max(vW.y, 0.0) * 0.36);
          vec3 ambient = vec3(0.16, 0.22, 0.42) * open * (0.45 + 0.55 * max(n.y, 0.0)) + vec3(1.0, 0.55, 0.22) * street * (0.55 + 0.45 * wall) * 0.85;
          colour = skin * ambient;
          if (wall > 0.5 && style < 2.5) {
            vec2 cell = cellSize(seed) * (style > 1.5 ? vec2(2.2, 1.7) : vec2(1.0));
            vec2 grid = vU / cell;
            vec2 id = floor(grid);
            vec2 f = grid - id;
            vec4 lamp = tenant(id, seed);
            if (style > 1.5) lamp.a = max(lamp.a, step(vU.y, 0.9) * 0.9);
            float blur = max(fwidth(grid.x), fwidth(grid.y));
            vec2 rim = fract(seed * 23.0) < 0.4 ? vec2(0.05, 0.17) : fract(seed * 23.0) < 0.7 ? vec2(0.17, 0.07) : vec2(0.10, 0.12);
            vec2 aa = fwidth(grid) * 0.75 + 0.012;
            vec2 inside = smoothstep(rim - aa, rim + aa, f) * smoothstep(rim - aa, rim + aa, 1.0 - f);
            float glass = inside.x * inside.y;
            // Glass mirrors the sky and the glow along the horizon.
            vec3 bounce = reflect(-view, n);
            float fresnel = 0.05 + 0.75 * pow(1.0 - max(dot(n, view), 0.0), 4.0);
            vec3 mirror = skyAt(bounce) * 1.6 + vec3(0.11, 0.07, 0.045) * exp(-abs(bounce.y) * 7.0) * (0.4 + 1.2 * texture2D(uNoise, vec2(atan(bounce.x, bounce.z) * 0.9, bounce.y * 0.6)).b);
            vec3 pane = vec3(0.006, 0.009, 0.015) + mirror * fresnel * (0.5 + 0.5 * open) + vec3(0.010, 0.018, 0.036) * open;
            vec3 inner = lamp.rgb * 0.62;
            ${near ? `if (blur < 0.16 && lamp.a > 0.0) {
              vec3 tangent = vec3(n.z, 0.0, -n.x);
              vec3 ray = vec3(dot(-view, tangent) / cell.x, -view.y / cell.y, dot(-view, -n) / 0.55);
              float blind = step(hash(id * 2.3 + seed), 0.3) * step(1.0 - hash(id + 5.0) * 0.8, f.y);
              vec3 deep = mix(room(clamp(f, 0.001, 0.999), ray, id, lamp.rgb), lamp.rgb * 0.34, blind);
              inner = mix(deep, inner, smoothstep(0.05, 0.15, blur));
            }` : ''}
            vec3 close = mix(colour, pane + inner * lamp.a * 1.9, glass);
            // Too small to resolve: gather windows into larger glints instead of shimmering.
            vec2 grid2 = vU / (cell * vec2(3.0, 2.0));
            vec2 f2 = fract(grid2) - 0.5;
            vec4 lamp2 = tenant(floor(grid2) + 71.0, seed);
            float glint = exp(-dot(f2, f2) * 9.0);
            float even = smoothstep(0.45, 1.2, max(fwidth(grid2.x), fwidth(grid2.y)));
            vec3 distant = colour + pane * 0.6 + mix(lamp2.rgb * lamp2.a * glint * 0.95, vec3(1.0, 0.72, 0.45) * 0.085, even);
            colour = mix(close, distant, smoothstep(0.42, 1.05, blur));
            ${instanced ? `
            float corner = min(toEdge.x, toEdge.z);
            float led = 1.0 - smoothstep(0.02, 0.05 + pixel, corner);
            float show = fract(seed * 41.0);
            if (style < 0.5 && show > 0.74) colour += (show > 0.92 ? vec3(0.42, 0.30, 1.0) : show > 0.83 ? vec3(0.25, 0.62, 1.0) : vec3(1.0, 0.78, 0.5)) * led * 1.1 * min(1.0, 0.09 / (pixel + 0.02));
            if (style < 0.5 && top > 9.0 && fract(seed * 29.0) > 0.45) {
              float crown = smoothstep(top - 0.9, top - 0.1, vW.y);
              colour += lampColour(fract(seed * 3.3)) * crown * (0.35 + 0.65 * step(0.4, fract(vU.x * 2.2))) * 0.85;
            }
            if (style > 0.5 && style < 1.5) {
              float tier = fract((vW.y - 1.0) / ${TIER.toFixed(2)});
              float fin = smoothstep(0.32, 0.5, abs(fract(vU.x * 2.6) - 0.5));
              vec3 silver = mix(vec3(1.0, 0.80, 0.56), vec3(0.74, 0.87, 1.0), smoothstep(8.0, 46.0, vW.y));
              colour += silver * (exp(-tier * 2.7) * 0.85 + 0.13) * (0.25 + fin) * (0.55 + 0.45 * open);
              float sweep = exp(-abs(fract(vW.y / 62.0 - uTime * 0.045) - 0.5) * 26.0);
              colour += silver * sweep * fin * 1.1;
            }` : `colour += vec3(0.45, 0.72, 1.0) * smoothstep(top - 1.1, top - 0.2, vW.y) * 0.65;`}
          }
          if (style > 2.5 && n.y > 0.5) colour += vec3(1.0, 0.62, 0.3) * 0.02 * street;
        }
        gl_FragColor = vec4(finish(colour, vW, st.w, distance), 1.0);
      }`,
  })
}

function groundMaterial(uniforms: SceneUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: asUniforms({ ...uniforms }),
    vertexShader: 'varying vec3 vW; void main() { vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }',
    fragmentShader: /* glsl */ `
      varying vec3 vW;
      ${COMMON}
      // Pools of light under rows of street lamps, on a grid of roads.
      float pools(vec2 p, float along) { vec2 q = vec2(abs(p.x), (fract(p.y / along) - 0.5) * along); return exp(-dot(q, q) * 0.85); }
      void main() {
        vec2 p = vW.xz;
        vec4 st = stateAt(vW);
        float distance = length(cameraPosition - vW);
        vec3 colour;
        float highway = step(${HIGHWAY.x0.toFixed(1)}, p.x) * step(p.x, ${HIGHWAY.x1.toFixed(1)});
        // Street centres lie halfway between the building plots.
        float rowZ = fract((p.y + 52.0) / 13.0 + 0.5) * 13.0 - 6.5;
        rowZ = 6.5 - abs(rowZ);
        float columnX = p.x > -4.0 ? fract((p.x + 2.0) / 13.0) * 13.0 : fract((p.x + 29.75) / 12.75) * 12.75;
        columnX = min(columnX, 13.0 - columnX);
        float roadX = 1.0 - smoothstep(1.15, 1.25, columnX);
        float roadZ = 1.0 - smoothstep(1.15, 1.25, rowZ);
        float road = max(highway, max(roadX, roadZ));
        float grain = texture2D(uNoise, p * 0.12).g;
        if (st.y > 0.5) {
          vec2 g = abs(fract(p * 0.4) - 0.5) / fwidth(p * 0.4);
          float lines = (1.0 - clamp(min(g.x, g.y), 0.0, 1.0)) * 0.4 * (1.0 - smoothstep(60.0, 120.0, distance));
          colour = clayLook(vW, vec3(0.0, 1.0, 0.0), st.z, lines) * 0.8;
        } else if (st.x > 0.5) {
          colour = vec3(0.0022, 0.004, 0.009);
        } else {
          vec3 asphalt = mix(vec3(0.050, 0.046, 0.046), vec3(0.034, 0.038, 0.040), 1.0 - road) * (0.7 + 0.6 * grain);
          float glow = max(pools(vec2(columnX - 1.0, p.y), 3.2) * (1.0 - highway), pools(vec2(rowZ - 1.0, p.x), 3.2)) * 1.0;
          glow = mix(glow, 0.34, smoothstep(60.0, 170.0, distance));
          float median = exp(-pow(abs(p.x + 7.5) * 0.55, 2.0)) * (0.65 + 0.35 * cos(p.y * 1.7));
          glow = max(glow * (0.3 + 0.7 * road), highway * (0.5 + median * 0.6));
          // Forecourts, gardens and car parks break up the plots.
          vec2 plot = floor(p / 1.6);
          glow = max(glow, (1.0 - road) * step(0.86, hash(plot)) * (0.4 + 0.5 * hash(plot + 3.0)));
          colour = asphalt * (vec3(0.05, 0.07, 0.13) + vec3(9.5, 4.3, 1.25) * glow * glow * 1.25);
          float lane = abs(fract((p.x + 11.0) / 0.7) - 0.5) * 0.7;
          float dash = step(0.5, fract(p.y * 0.55));
          float paint = (1.0 - smoothstep(0.018, 0.03 + fwidth(p.x), 0.35 - lane)) * dash * highway * step(0.3, abs(p.x + 7.5));
          colour += vec3(0.9, 0.7, 0.45) * paint * 0.22 * (1.0 - smoothstep(20.0, 80.0, distance));
          ${''}colour *= mix(1.0, openness(vW, vec3(0.0, 1.0, 0.0)), step(max(abs(p.x), abs(p.y)), 58.0) * 0.8);
        }
        gl_FragColor = vec4(finish(colour, vW, st.w, distance), 1.0);
      }`,
  })
}

/** Curved and twisted towers that cannot be made from blocks. */
function specialTowers(): { geometry: THREE.BufferGeometry; footprints: Array<[number, number, number, number, number]> } {
  const parts: THREE.BufferGeometry[] = []
  const loft = (x: number, z: number, height: number, seed: number, outline: (t: number) => Array<[number, number]>, topAt?: (px: number, pz: number) => number) => {
    const layers = 44
    const position: number[] = []
    const facade: number[] = []
    const traits: number[] = []
    const rings = Array.from({ length: layers + 1 }, (_, k) => outline(k / layers))
    const sides = rings[0].length
    const lengths = [0]
    for (let i = 0; i < sides; i += 1) { const a = rings[0][i]; const b = rings[0][(i + 1) % sides]; lengths.push(lengths[i] + Math.hypot(b[0] - a[0], b[1] - a[1])) }
    const vertex = (k: number, i: number) => {
      const [px, pz] = rings[k][i % sides]
      const y = Math.min((k / layers) * height, topAt ? topAt(px, pz) : height)
      position.push(x + px, y, z + pz)
      facade.push(seed * 400 + lengths[i], y)
      traits.push(seed, OFFICE, height)
    }
    for (let k = 0; k < layers; k += 1) for (let i = 0; i < sides; i += 1) { vertex(k, i); vertex(k + 1, i); vertex(k, i + 1); vertex(k, i + 1); vertex(k + 1, i); vertex(k + 1, i + 1) }
    const cap = rings[layers]
    for (let i = 0; i < sides; i += 1) {
      for (const [px, pz] of [[0, 0] as [number, number], cap[(i + 1) % sides], cap[i]]) {
        position.push(x + px, topAt ? topAt(px, pz) : height, z + pz); facade.push(0, height); traits.push(seed, PLAIN, height)
      }
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
    geometry.setAttribute('facade', new THREE.Float32BufferAttribute(facade, 2))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(facade, 2))
    geometry.setAttribute('traits', new THREE.Float32BufferAttribute(traits, 3))
    geometry.computeVertexNormals()
    // Turn any inward-facing winding outwards.
    const normal = geometry.getAttribute('normal')
    if (normal.getX(0) * rings[0][0][0] + normal.getZ(0) * rings[0][0][1] < 0) for (let i = 0; i < normal.count; i += 1) normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i))
    parts.push(geometry)
  }
  const square = (size: number, turn: number, per = 5): Array<[number, number]> => {
    const points: Array<[number, number]> = []
    for (let side = 0; side < 4; side += 1) for (let i = 0; i < per; i += 1) {
      const u = (i / per) * 2 - 1
      const [a, b] = [[u, -1], [1, u], [-u, 1], [-1, -u]][side]
      points.push([(a * Math.cos(turn) - b * Math.sin(turn)) * size, (a * Math.sin(turn) + b * Math.cos(turn)) * size])
    }
    return points
  }
  const round = (rx: number, rz: number, count = 36): Array<[number, number]> => Array.from({ length: count }, (_, i) => [Math.cos((i / count) * Math.PI * 2) * rx, Math.sin((i / count) * Math.PI * 2) * rz])
  const prism = (size: number): Array<[number, number]> => {
    const corners = [90, 210, 330].map((deg) => [Math.cos(THREE.MathUtils.degToRad(deg)) * size, Math.sin(THREE.MathUtils.degToRad(deg)) * size])
    return corners.flatMap((a, k) => { const b = corners[(k + 1) % 3]; return [0, 1, 2, 3].map((i) => [a[0] + (b[0] - a[0]) * i / 4, a[1] + (b[1] - a[1]) * i / 4] as [number, number]) })
  }
  loft(30.5, -13, 31, 0.63, (t) => square(2.75, t * Math.PI / 2))
  loft(-23.5, -13, 30, 0.21, () => round(3.5, 2.7), (px) => 26.5 + px * 1.0)
  loft(-26, -40, 36, 0.87, () => prism(3.6), (_, pz) => 28.5 + pz * 2.1)
  loft(-20, -37, 31, 0.87, () => prism(3.2), (_, pz) => 24.5 + pz * 2.1)
  const geometry = mergeGeometries(parts)
  parts.forEach((part) => part.dispose())
  return { geometry, footprints: [[30.5, -13, 5.4, 5.4, 31], [-23.5, -13, 5.6, 4.4, 26], [-26, -40.4, 4, 4, 28], [-20, -37.4, 3.6, 3.6, 24]] }
}

function buildPoints(blocks: Block[], heights: HeightMap, specials: THREE.Mesh, count: number): THREE.BufferGeometry {
  const random = mulberry(99)
  const cumulative: number[] = []
  let total = 0
  for (const b of blocks) { total += (b.w * b.d + 2 * b.h * (b.w + b.d)) * (b.style === LANDMARK ? 1.7 : 1); cumulative.push(total) }
  const position = new Float32Array(count * 3)
  const normal = new Float32Array(count * 3)
  const traits = new Float32Array(count * 4)
  const p = new THREE.Vector3()
  const n = new THREE.Vector3()
  const uv = new THREE.Vector2()
  let filled = 0
  const push = (u: number, seed: number, style: number) => {
    position.set([p.x + n.x * 0.05, p.y + n.y * 0.05, p.z + n.z * 0.05], filled * 3)
    normal.set([n.x, n.y, n.z], filled * 3)
    traits.set([u, seed, style, random()], filled * 4)
    filled += 1
  }
  const sampler = new MeshSurfaceSampler(specials).build()
  const colour = new THREE.Color()
  const onSpecials = Math.floor(count * 0.09)
  while (filled < onSpecials) { sampler.sample(p, n, colour, uv); push(uv.x, Math.round(uv.x / 4) / 100, OFFICE) }
  const onGround = Math.floor(count * 0.15)
  while (filled < onSpecials + onGround) {
    p.set((random() - 0.5) * 116, 0, (random() - 0.5) * 116)
    n.set(0, 1, 0)
    if (Math.abs(heights.at(p.x, p.z)) < 0.01) push(0, 0, 4)
  }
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
    const side = b.h * b.d
    const pick = random() * (top + 2 * side + 2 * b.h * b.w)
    const s = random() < 0.5 ? -1 : 1
    if (pick < top) { p.set(b.x + u * b.w, b.y + b.h / 2, b.z + v * b.d); n.set(0, 1, 0) }
    else if (pick < top + 2 * side) { p.set(b.x + s * b.w / 2, b.y + u * b.h, b.z + v * b.d); n.set(s, 0, 0) }
    else { p.set(b.x + u * b.w, b.y + v * b.h, b.z + s * b.d / 2); n.set(0, 0, s) }
    if (heights.at(p.x + n.x * 0.2, p.z + n.z * 0.2) > p.y + 0.05) continue
    push(n.x ? -p.z * n.x : p.x * n.z, b.seed, b.style)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(position.subarray(0, filled * 3), 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal.subarray(0, filled * 3), 3))
  geometry.setAttribute('traits', new THREE.BufferAttribute(traits.subarray(0, filled * 4), 4))
  return geometry
}

function pointsMaterial(uniforms: SceneUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: asUniforms({ ...uniforms, uSize: { value: 1 } }),
    vertexShader: /* glsl */ `
      attribute vec4 traits; uniform float uSize; varying vec3 vColor;
      ${COMMON}
      void main() {
        vec4 st = stateAt(position);
        // Leave before the expensive part for points that are not showing.
        if (st.x * (1.0 - st.y) < 0.5) { vColor = vec3(0.0); gl_PointSize = 1.0; gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
        float seed = traits.y, style = traits.z;
        vec3 c = mix(vec3(0.10, 0.17, 0.34), vec3(0.20, 0.27, 0.42), traits.w);
        float size = 0.8;
        if (style < 2.5 && abs(normal.y) < 0.5) {
          vec4 lamp = tenant(floor(vec2(traits.x, position.y) / cellSize(seed)), seed);
          if (lamp.a > 0.0) { c = lamp.rgb * (0.7 + lamp.a * 0.75); size = 1.25; }
          if (style > 0.5 && style < 1.5) { c = mix(c, mix(vec3(1.0, 0.78, 0.52), vec3(0.72, 0.86, 1.0), smoothstep(8.0, 46.0, position.y)) * 1.1, 0.62); size = 1.1; }
        }
        if (style > 3.5) c = position.x > ${HIGHWAY.x0.toFixed(1)} && position.x < ${HIGHWAY.x1.toFixed(1)} ? vec3(1.0, 0.58, 0.24) * (0.35 + traits.w * 0.6) : vec3(0.26, 0.18, 0.14) * (0.5 + traits.w);
        vColor = c + vec3(1.0, 0.6, 0.2) * st.w * 1.5;
        // Points lift off the surface as the sweep arrives, then settle.
        float s = mix(-78.0, 96.0, uSweep.x) - sweepCoord(position);
        vec3 p = position + normal * exp(-max(s, 0.0) * 0.2) * traits.w * 3.4 * step(0.001, uSweep.x) * step(uSweep.x, 0.999);
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp(uSize * size * (0.7 + traits.w * 0.6) * 96.0 / -mv.z, 1.5, 7.0);
      }`,
    fragmentShader: 'varying vec3 vColor; void main() { if (length(gl_PointCoord - 0.5) > 0.5) discard; gl_FragColor = vec4(vColor, 1.0); }',
  })
}

function skyMaterial(uniforms: SceneUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: asUniforms({ ...uniforms, uDark: { value: 0 } }),
    vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `
      varying vec3 vDir; uniform float uDark;
      ${COMMON}
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = skyAt(d);
        // Thin cloud, lit from below by the city.
        vec2 q = d.xz / (max(d.y, 0.0) + 0.22);
        float cloud = smoothstep(0.46, 0.78, texture2D(uNoise, q * 0.085 + uTime * 0.0006).r * 0.65 + texture2D(uNoise, q * 0.23 - uTime * 0.0009).g * 0.35);
        c += vec3(0.034, 0.030, 0.042) * cloud * smoothstep(0.0, 0.12, d.y) * exp(-d.y * 2.2);
        vec2 g = vec2(atan(d.x, d.z) * 90.0, d.y * 110.0);
        vec2 off = fract(g) - 0.5;
        c += vec3(0.6, 0.7, 1.0) * step(0.985, hash(floor(g))) * exp(-dot(off, off) * 170.0) * smoothstep(0.15, 0.6, d.y) * (1.0 - cloud) * 0.8;
        gl_FragColor = vec4(mix(c, vec3(0.004, 0.007, 0.016), uDark), 1.0);
      }`,
  })
}

/** Cars, street lamps and the metro: small bright boxes and dots that all fade with the real city. */
function buildLights(uniforms: SceneUniforms): { group: THREE.Group; fade: { value: number } } {
  const random = mulberry(4)
  const group = new THREE.Group()
  const fade = { value: 1 }
  const cars = new THREE.InstancedBufferGeometry()
  const box = new THREE.BoxGeometry(1, 1, 1)
  cars.index = box.index
  cars.setAttribute('position', box.getAttribute('position'))
  const route: number[] = []
  const kind: number[] = []
  const car = (axis: number, offset: number, direction: number, speed: number, length: number, phase = random()) => { route.push(axis, offset, direction, phase); kind.push(speed, length, random()) }
  for (let i = 0; i < 620; i += 1) {
    const lane = Math.floor(random() * 4)
    const side = random() < 0.5 ? 1 : -1
    car(0, -7.5 + side * (0.65 + lane * 0.72), side, 5 + (3 - lane) * 1.1 + random() * 2, 0.4 + random() * 0.5)
  }
  for (let i = 0; i < 620; i += 1) {
    const side = random() < 0.5 ? 1 : -1
    if (random() < 0.5) car(1, -45.5 + Math.floor(random() * 8) * 13 + side * 0.45, side, 2.2 + random() * 1.8, 0.3)
    else car(0, [-42.5, -29.75, 11, 24, 37, 50][Math.floor(random() * 6)] + side * 0.45, side, 2.2 + random() * 1.8, 0.3)
  }
  for (let i = 0; i < 5; i += 1) car(2, -12.4, 1, 6, 1.7, i * 0.0085)
  cars.setAttribute('route', new THREE.InstancedBufferAttribute(new Float32Array(route), 4))
  cars.setAttribute('kind', new THREE.InstancedBufferAttribute(new Float32Array(kind), 3))
  cars.instanceCount = kind.length / 3
  const carMesh = new THREE.Mesh(cars, new THREE.ShaderMaterial({
    uniforms: asUniforms({ ...uniforms, uFade: fade }),
    vertexShader: /* glsl */ `
      attribute vec4 route; attribute vec3 kind; varying vec3 vC; uniform float uFade;
      ${COMMON}
      void main() {
        float span = route.x > 0.5 && route.x < 1.5 ? 110.0 : 190.0;
        float along = fract(route.w + uTime * kind.x * route.z / span) * span - (span > 150.0 ? 132.0 : 55.0);
        bool metro = route.x > 1.5;
        vec3 size = metro ? vec3(0.42, 0.42, kind.y) : vec3(0.17, 0.09, kind.y);
        vec3 at = metro ? vec3(route.y, 1.52, along) : vec3(route.y, 0.12, along);
        vec3 local = position * size;
        vec3 w = at + local;
        if (route.x > 0.5 && !metro) w = vec3(along, 0.12, route.y) + local.zyx;
        // Cars coming towards the viewer show headlights, those leaving show tail lights.
        bool towards = route.x > 0.5 ? kind.z > 0.5 : route.z > 0.0;
        vC = metro ? vec3(1.3, 1.6, 2.0) : towards ? vec3(3.4, 2.9, 2.1) : vec3(3.0, 0.22, 0.07);
        // Keep crossing traffic out of the lake and from under the towers.
        bool wet = w.x > ${LAKE.x0.toFixed(1)} && w.x < ${LAKE.x1.toFixed(1)} && w.z > ${LAKE.z0.toFixed(1)} && w.z < ${LAKE.z1.toFixed(1)};
        vec4 st = stateAt(w);
        float d = distance(cameraPosition, w);
        vC *= (0.55 + kind.z * 0.6) * exp(-d * 0.008);
        gl_Position = wet || st.x > 0.5 || uFade < 0.01 || (!metro && heightAt(w.xz) > 0.5) ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: 'varying vec3 vC; void main() { gl_FragColor = vec4(vC, 1.0); }',
  }))
  carMesh.frustumCulled = false
  group.add(carMesh)

  // The carpet of lights running out to the horizon.
  const spots: number[] = []
  const tint: number[] = []
  const warm = new THREE.Color(2.2, 1.12, 0.4)
  const white = new THREE.Color(1.7, 1.5, 1.25)
  const cool = new THREE.Color(0.7, 1.1, 1.7)
  const spot = (x: number, y: number, z: number, c: THREE.Color, k: number, size: number) => { spots.push(x, y, z, size); tint.push(c.r * k, c.g * k, c.b * k) }
  for (let i = 0; i < 15000; i += 1) {
    const x = (random() - 0.5) * 620
    const z = 30 - random() ** 1.3 * 400
    if (Math.abs(x) < 58 && z > -58) continue
    const onRoad = random() < 0.62
    const gx = onRoad && random() < 0.5 ? Math.round(x / 26) * 26 + (random() - 0.5) : x
    const gz = onRoad && gx === x ? Math.round(z / 13) * 13 + (random() - 0.5) : z
    spot(gx, 0.3 + (onRoad ? 0 : random() * 2.2), gz, onRoad ? warm : random() < 0.6 ? white : cool, 0.3 + random() * 0.8, 1)
  }
  for (let z = -132; z < 58; z += 3.2) { spot(-7.5, 1, z, warm, 1.5, 1.5); spot(-11.2, 0.9, z, warm, 1, 1.2); spot(-3.8, 0.9, z, warm, 1, 1.2) }
  for (let t = 0; t < 1; t += 0.026) {
    spot(LAKE.x0 + (LAKE.x1 - LAKE.x0) * t, 0.4, LAKE.z1 + 0.5, white, 0.9, 1.1)
    spot(LAKE.x0 + (LAKE.x1 - LAKE.x0) * t, 0.4, LAKE.z0 - 0.5, warm, 1.2, 1.2)
    spot(LAKE.x0 - 0.5, 0.4, LAKE.z0 + (LAKE.z1 - LAKE.z0) * t, warm, 1.1, 1.1)
    spot(LAKE.x1 + 0.5, 0.4, LAKE.z0 + (LAKE.z1 - LAKE.z0) * t, warm, 1.1, 1.1)
  }
  for (const x of [-42.5, -29.75, 11, 24, 37, 50]) for (let z = -57; z < 57; z += 3.2) if (!(x > LAKE.x0 && x < LAKE.x1 + 1 && z > LAKE.z0 - 1 && z < LAKE.z1 + 1)) spot(x + 1, 0.8, z, warm, 0.95, 1.1)
  for (let z = -45.5; z < 50; z += 13) for (let x = -56; x < 57; x += 3.2) if ((x < -12 || x > -3) && !(x > LAKE.x0 - 1 && x < LAKE.x1 + 1 && z > LAKE.z0 - 1 && z < LAKE.z1 + 1)) spot(x, 0.8, z + 1, warm, 0.95, 1.1)
  const beacon = new THREE.Color(5, 0.35, 0.2)
  for (const [x, y, z] of [[17.5, 62.1, -27], [30.5, 31.6, -13], [-26, 36, -36.4], [-20, 31, -33.8]] as const) spot(x, y, z, beacon, 1, -2.6)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(spots.filter((_, i) => i % 4 !== 3), 3))
  geometry.setAttribute('extent', new THREE.Float32BufferAttribute(spots.filter((_, i) => i % 4 === 3), 1))
  geometry.setAttribute('tint', new THREE.Float32BufferAttribute(tint, 3))
  const lamps = new THREE.Points(geometry, new THREE.ShaderMaterial({
    uniforms: asUniforms({ ...uniforms, uFade: fade, uSize: { value: 1 } }),
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */ `
      attribute float extent; attribute vec3 tint; varying vec3 vC; uniform float uFade; uniform float uSize;
      ${COMMON}
      void main() {
        vec4 mv = viewMatrix * vec4(position, 1.0);
        float twinkle = 0.86 + 0.14 * sin(uTime * 2.3 + position.x * 7.0 + position.z * 3.0);
        if (extent < 0.0) twinkle = smoothstep(0.1, 0.9, sin(uTime * 2.4 + position.x));
        vC = tint * twinkle * uFade * exp(mv.z * 0.0062) * step(stateAt(position).x, 0.5);
        gl_PointSize = clamp(uSize * abs(extent) * 105.0 / -mv.z, 1.6, 11.0);
        gl_Position = uFade < 0.01 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * mv;
      }`,
    fragmentShader: 'varying vec3 vC; void main() { float d = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(vC * pow(max(1.0 - d, 0.0), 1.6), 1.0); }',
  }))
  lamps.frustumCulled = false
  lamps.name = 'lamps'
  group.add(lamps)
  return { group, fade }
}

export class Balls {
  readonly group = new THREE.Group()
  private readonly mesh: THREE.InstancedMesh
  private readonly shadows: THREE.InstancedMesh
  private readonly position: THREE.Vector3[] = []
  private readonly velocity: THREE.Vector3[] = []
  private readonly radius: number[] = []
  private readonly wait: number[] = []
  private readonly life: number[] = []
  private readonly random = mulberry(5)

  constructor(private readonly heights: HeightMap, count = 90) {
    this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshPhysicalMaterial({ roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.2 }), count)
    const disc = new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2)
    this.shadows = new THREE.InstancedMesh(disc, new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.42, depthWrite: false }), count)
    this.mesh.frustumCulled = this.shadows.frustumCulled = false
    const colors = [0xffa62e, 0xf4efe4, 0xe2553a, 0x4aa3ff].map((value) => new THREE.Color(value))
    for (let i = 0; i < count; i += 1) {
      this.position.push(new THREE.Vector3())
      this.velocity.push(new THREE.Vector3())
      this.radius.push(0.42 + this.random() * 0.42)
      this.wait.push(this.random() * 5)
      this.life.push(0)
      this.mesh.setColorAt(i, colors[i % colors.length])
      this.spawn(i)
    }
    this.group.add(this.mesh, this.shadows)
  }

  private spawn(i: number) {
    const r = this.random
    this.position[i].set(-16 + r() * 46, 40 + r() * 16, -34 + r() * 40)
    this.velocity[i].set((r() - 0.5) * 5, 0, (r() - 0.2) * 5)
    this.life[i] = 11 + r() * 6
  }

  step(delta: number) {
    const h = 1 / 90
    for (let time = Math.min(delta, 0.05); time > 0; time -= h) {
      this.position.forEach((p, i) => {
        if (this.wait[i] > 0) { this.wait[i] -= h; return }
        const v = this.velocity[i]
        const r = this.radius[i]
        this.life[i] -= h
        v.y -= 20 * h
        for (const axis of ['x', 'z'] as const) {
          const next = p[axis] + v[axis] * h
          const ahead = next + Math.sign(v[axis]) * r
          const wall = axis === 'x' ? this.heights.at(ahead, p.z) : this.heights.at(p.x, ahead)
          if (wall > p.y) v[axis] *= -0.6
          else p[axis] = next
        }
        p.y += v.y * h
        const floor = this.heights.at(p.x, p.z) + r
        if (p.y < floor) {
          p.y = floor
          if (v.y < 0) v.y *= -0.58
          v.x *= 0.985
          v.z *= 0.985
          // A ball at rest on a roof is nudged off it.
          if (floor > 2 && Math.hypot(v.x, v.z) < 1.2) { v.x += (this.random() - 0.5) * 1.6; v.z += this.random() * 1.2 }
        }
        if (p.y < WATER_Y - r || this.life[i] < 0) { this.spawn(i); this.wait[i] = this.random() * 1.5 }
      })
    }
  }

  sync(scale: number) {
    const matrix = new THREE.Matrix4()
    this.position.forEach((p, i) => {
      const s = this.wait[i] > 0 ? 0 : this.radius[i] * scale * Math.min(1, this.life[i] * 2)
      this.mesh.setMatrixAt(i, matrix.makeScale(s, s, s).setPosition(p))
      const floor = this.heights.at(p.x, p.z)
      const spread = floor < -1 ? 0 : s * Math.max(0, 1.15 - (p.y - floor) * 0.07)
      this.shadows.setMatrixAt(i, matrix.makeScale(spread, 1, spread).setPosition(p.x - SUN.x * 0.1, floor + 0.03, p.z))
    })
    this.mesh.instanceMatrix.needsUpdate = true
    this.shadows.instanceMatrix.needsUpdate = true
    this.group.visible = scale > 0.01
  }
}

export type City = {
  scene: THREE.Scene
  uniforms: SceneUniforms
  heights: HeightMap
  balls: Balls
  sky: THREE.ShaderMaterial
  points: THREE.ShaderMaterial
  cloud: THREE.Points
  lights: { group: THREE.Group; fade: { value: number } }
}

export function buildCity(pointCount: number): City {
  const scene = new THREE.Scene()
  const blocks = buildBlocks()
  const special = specialTowers()
  const heights = new HeightMap(blocks, special.footprints)
  const uniforms: SceneUniforms = {
    uNoise: { value: noiseTexture() },
    uHeights: { value: heights.texture() },
    uSweep: { value: new THREE.Vector3() },
    uLens: { value: new THREE.Vector4(0, 0, 0, 0) },
    uTime: { value: 0 },
    uSun: { value: SUN },
  }
  const matrix = new THREE.Matrix4()
  const instanced = (list: Block[], near: boolean) => {
    const geometry = new THREE.BoxGeometry(1, 1, 1)
    geometry.setAttribute('traits', new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap((b) => [b.seed, b.style, b.top])), 3))
    const mesh = new THREE.InstancedMesh(geometry, towerMaterial(uniforms, true, near), list.length)
    list.forEach((b, i) => mesh.setMatrixAt(i, matrix.makeScale(b.w, b.h, b.d).setPosition(b.x, b.y, b.z)))
    mesh.frustumCulled = false
    return mesh
  }
  scene.add(instanced(blocks, true))
  const specials = new THREE.Mesh(special.geometry, towerMaterial(uniforms, false, true))
  scene.add(specials)
  const far = instanced(outskirts(), false)
  far.renderOrder = 1
  scene.add(far)

  const plain = new THREE.Shape()
  plain.absarc(0, 0, 420, 0, Math.PI * 2)
  const hole = new THREE.Path()
  // Shape space is x, -z once rotated flat.
  hole.moveTo(LAKE.x0, -LAKE.z1); hole.lineTo(LAKE.x1, -LAKE.z1); hole.lineTo(LAKE.x1, -LAKE.z0); hole.lineTo(LAKE.x0, -LAKE.z0); hole.closePath()
  plain.holes.push(hole)
  const ground = new THREE.Mesh(new THREE.ShapeGeometry(plain, 48).rotateX(-Math.PI / 2), groundMaterial(uniforms))
  ground.renderOrder = 2
  scene.add(ground)

  const points = pointsMaterial(uniforms)
  const cloud = new THREE.Points(buildPoints(blocks, heights, specials, pointCount), points)
  cloud.frustumCulled = false
  scene.add(cloud)

  const sky = skyMaterial(uniforms)
  const dome = new THREE.Mesh(new THREE.SphereGeometry(600, 32, 20), sky)
  dome.renderOrder = 3
  scene.add(dome)

  const lights = buildLights(uniforms)
  lights.group.children.forEach((child) => { child.renderOrder = 4 })
  scene.add(lights.group)

  // Only the balls use the renderer's own lights.
  const key = new THREE.DirectionalLight(0xffe6c4, 3)
  key.position.copy(SUN).multiplyScalar(60)
  scene.add(key, new THREE.HemisphereLight(0x8fb0ff, 0x30282a, 1.3))
  const balls = new Balls(heights)
  balls.group.children.forEach((child) => { child.renderOrder = 5 })
  scene.add(balls.group)
  return { scene, uniforms, heights, balls, sky, points, cloud, lights }
}
