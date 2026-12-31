import * as THREE from 'three'
import { Reflector } from 'three/addons/objects/Reflector.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { LAKE, WATER_Y, buildCity } from './city'
import type { City } from './city'
import { Office } from './office'

type Shot = { eye: [number, number, number]; look: [number, number, number]; fov: number }

// One shot per chapter: hero, capture, points, surface, physics.
export const SHOTS: Shot[] = [
  { eye: [-5, 26, 50], look: [9, 27, -20], fov: 52 },
  { eye: [-14, 43, 64], look: [9, 21, -14], fov: 48 },
  { eye: [-22, 30, 34], look: [14, 17, -20], fov: 46 },
  { eye: [-7, 15, 21], look: [22, 14, -20], fov: 46 },
  { eye: [-13, 22, 27], look: [16, 9, -14], fov: 46 },
]

const EXPOSURE = 1.05

const smooth = (value: number, from: number, to: number) => {
  const t = THREE.MathUtils.clamp((value - from) / (to - from), 0, 1)
  return t * t * (3 - 2 * t)
}

const WATER_SHADER = {
  name: 'LakeWater',
  uniforms: {
    color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
    uTime: { value: 0 }, uDark: { value: 0 },
  },
  vertexShader: /* glsl */ `
    uniform mat4 textureMatrix; varying vec4 vUv4; varying vec3 vW;
    void main() { vUv4 = textureMatrix * vec4(position, 1.0); vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float uTime; uniform float uDark; varying vec4 vUv4; varying vec3 vW;
    void main() {
      vec2 p = vW.xz;
      vec2 r = vec2(sin(p.x * 2.1 + uTime * 0.9 + sin(p.y * 1.1)) + sin(p.y * 4.7 - uTime * 1.2 + p.x * 1.4), cos(p.y * 3.4 + uTime * 0.8 + p.x) + sin(p.x * 5.9 + uTime - p.y * 2.0)) * 0.5;
      vec3 view = normalize(cameraPosition - vW);
      vec3 mirror = vec3(0.0);
      // Ripples stretch reflected lights towards the viewer.
      for (int i = -2; i <= 2; i++) {
        vec4 uv = vUv4; uv.xy += (r * vec2(0.0035, 0.011) + vec2(0.0, float(i) * 0.009)) * uv.w;
        mirror += texture2DProj(tDiffuse, uv).rgb * 0.2;
      }
      float fresnel = 0.24 + 0.76 * pow(1.0 - max(view.y, 0.0), 3.0);
      vec3 deep = mix(vec3(0.006, 0.020, 0.032), vec3(0.002, 0.005, 0.010), uDark);
      gl_FragColor = vec4(mix(deep, mirror, fresnel), 1.0);
    }`,
}

export class CityView {
  private readonly renderer: THREE.WebGLRenderer
  private readonly composer: EffectComposer
  private readonly bloom: UnrealBloomPass
  private readonly city: City
  private readonly camera = new THREE.PerspectiveCamera(44, 1, 0.4, 1200)
  private readonly water: Reflector
  private readonly office: Office
  private readonly lampSize: { value: number }
  private readonly photos = new THREE.Group()
  private readonly photoMaterials: THREE.Material[] = []
  private readonly raycaster = new THREE.Raycaster()
  private readonly pointer = new THREE.Vector2(0, 0)
  private readonly sway = new THREE.Vector2(0, 0)
  private readonly lens = new THREE.Vector3(12, 12, -20)
  private pointerActive = false
  private lensRadius = 0
  private progress = 0
  private target = 0
  private frame = 0
  private last = 0
  private lastDraw = 0
  private lastInput = 0
  private slowFrames = 0
  private singleFrame = true
  private started = 0
  private ratio = 1
  private quality = 1.5
  private running = false
  private disposed = false
  private readonly size = new THREE.Vector2(1, 1)

  constructor(canvas: HTMLCanvasElement, private readonly options: { still?: boolean; pointCount?: number } = {}) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' })
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = EXPOSURE
    this.city = buildCity(options.pointCount ?? 300_000)
    const { scene, lights } = this.city
    this.lampSize = ((lights.group.getObjectByName('lamps') as THREE.Points).material as THREE.ShaderMaterial).uniforms.uSize as { value: number }

    this.water = new Reflector(new THREE.PlaneGeometry(LAKE.x1 - LAKE.x0, LAKE.z1 - LAKE.z0), { textureWidth: 512, textureHeight: 512, clipBias: 0.01, shader: WATER_SHADER, multisample: 0 })
    this.water.rotation.x = -Math.PI / 2
    this.water.position.set((LAKE.x0 + LAKE.x1) / 2, WATER_Y, (LAKE.z0 + LAKE.z1) / 2)
    // The reflection is a second render of the scene, so refresh it on alternate frames while moving.
    const reflect = this.water.onBeforeRender
    let turn = 0
    this.water.onBeforeRender = (...args) => { turn += 1; if (this.singleFrame || turn % 2) reflect.apply(this.water, args) }
    scene.add(this.water)

    this.office = new Office(EXPOSURE)

    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }))
    this.composer.addPass(new RenderPass(scene, this.camera))
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.26, 0.35, 1)
    // Glow is soft, so a third of the resolution looks the same and costs far less.
    const sizeBloom = this.bloom.setSize.bind(this.bloom)
    this.bloom.setSize = (width, height) => sizeBloom(Math.ceil(width / 3), Math.ceil(height / 3))
    this.composer.addPass(this.bloom)
    this.composer.addPass(new OutputPass())
    this.takePhotos()
    if (!options.still) scene.add(this.office.footage, this.office.frame)
    // Start mid-fall, so the last chapter is never empty, even with motion paused.
    this.settle(3)
  }

  /** Photographs the city from a ring of cameras, so the floating frames show what each one sees. */
  private takePhotos() {
    const { scene } = this.city
    this.city.balls.sync(0)
    const lens = new THREE.PerspectiveCamera(42, 1.5, 0.4, 1200)
    const edges: number[] = []
    for (let i = 0; i < 11; i += 1) {
      const angle = -0.5 + (i / 10) * 3.5
      const eye = new THREE.Vector3(13 + Math.cos(angle) * 33, i % 2 === 0 ? 34 : 24, -16 + Math.sin(angle) * 36)
      lens.position.copy(eye)
      lens.lookAt(15, i % 3 === 0 ? 24 : 15, -20)
      lens.updateMatrixWorld()
      const target = new THREE.WebGLRenderTarget(384, 256, { samples: 4 })
      target.texture.colorSpace = THREE.SRGBColorSpace
      target.texture.generateMipmaps = true
      target.texture.minFilter = THREE.LinearMipmapLinearFilter
      this.renderer.setRenderTarget(target)
      this.renderer.render(scene, lens)
      const w = 3.45
      const h = 2.3
      const depth = 6
      const material = new THREE.MeshBasicMaterial({ map: target.texture, side: THREE.DoubleSide, transparent: true, fog: false, color: 0xffffff })
      this.photoMaterials.push(material)
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(w * 2, h * 2), material)
      plane.position.set(0, 0, -depth)
      const holder = new THREE.Group()
      holder.position.copy(eye)
      holder.quaternion.copy(lens.quaternion)
      holder.add(plane)
      this.photos.add(holder)
      holder.updateMatrixWorld(true)
      const corner = (x: number, y: number) => new THREE.Vector3(x * w, y * h, -depth).applyMatrix4(holder.matrixWorld)
      const corners = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]
      corners.forEach((c, k) => edges.push(...eye.toArray(), ...c.toArray(), ...c.toArray(), ...corners[(k + 1) % 4].toArray()))
    }
    this.renderer.setRenderTarget(null)
    const lines = new THREE.BufferGeometry()
    lines.setAttribute('position', new THREE.Float32BufferAttribute(edges, 3))
    const lineMaterial = new THREE.LineBasicMaterial({ color: 0xffe2b0, transparent: true, fog: false })
    this.photoMaterials.push(lineMaterial)
    this.photos.add(new THREE.LineSegments(lines, lineMaterial))
    this.photos.visible = false
    scene.add(this.photos)
  }

  resize(width: number, height: number) {
    this.size.set(Math.max(1, width), Math.max(1, height))
    this.applySize()
    this.draw(0)
  }

  private applySize() {
    // Large windows get fewer pixels per point, which keeps the graphics chip cool.
    const budget = this.options.still ? Infinity : Math.sqrt(2_100_000 / (this.size.x * this.size.y))
    this.ratio = Math.min(window.devicePixelRatio || 1, this.quality, Math.max(0.9, budget))
    this.renderer.setPixelRatio(this.ratio)
    this.renderer.setSize(this.size.x, this.size.y, false)
    this.composer.setPixelRatio(this.ratio)
    this.composer.setSize(this.size.x, this.size.y)
    this.city.points.uniforms.uSize.value = this.ratio * this.size.y / 780
    this.lampSize.value = this.ratio * this.size.y / 780
  }

  setProgress(value: number) {
    this.target = THREE.MathUtils.clamp(value, 0, SHOTS.length - 1)
    this.lastInput = performance.now()
    if (!this.running && !this.disposed) { this.progress = this.target; this.draw(0) }
  }

  /** Footage for the opening shot. It must be muted, or browsers will not play it. */
  setFootage(video: HTMLVideoElement | null, instant = false) {
    this.office.setVideo(video, instant)
    if (!this.running && !this.disposed) this.draw(0)
  }

  /** Pointer in normalized device coordinates, or null when it leaves. */
  setPointer(x: number | null, y = 0) {
    this.pointerActive = x !== null
    if (x !== null) this.pointer.set(x, y)
    this.lastInput = performance.now()
  }

  start() {
    if (this.running || this.disposed) return
    this.running = true
    this.last = performance.now()
    this.started = this.last
    this.slowFrames = 0
    this.frame = requestAnimationFrame(this.tick)
  }

  stop() {
    this.running = false
    this.office.play(false)
    cancelAnimationFrame(this.frame)
  }

  private readonly tick = (now: number) => {
    if (!this.running) return
    this.frame = requestAnimationFrame(this.tick)
    // Full rate while the user is moving something, half rate while only the water moves.
    const busy = now - this.lastInput < 1600 || this.target > 3.1 || Math.abs(this.target - this.progress) > 0.002
    if (now - this.lastDraw < (busy ? 14 : 31)) return
    // The first frame can carry a time from just before start(), and a negative step would overshoot the shots.
    const delta = Math.min(Math.max(0, now - this.last) / 1000, 0.1)
    this.last = this.lastDraw = now
    if (busy) this.adapt(delta)
    this.progress = THREE.MathUtils.damp(this.progress, this.target, 5.5, delta)
    this.draw(delta)
  }

  /** Drops resolution on machines that cannot hold the frame rate. */
  private adapt(delta: number) {
    // Shaders compile during the first moments, so do not judge those.
    if (performance.now() - this.started < 2500) return
    this.slowFrames = delta > 0.027 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 2)
    if (this.slowFrames > 24 && this.ratio > 0.9) {
      this.quality = Math.max(0.9, this.ratio - 0.2)
      this.slowFrames = 0
      this.applySize()
    }
  }

  draw(delta: number) {
    this.singleFrame = delta === 0
    const { uniforms, balls, sky, lights } = this.city
    const p = this.progress
    uniforms.uTime.value += delta
    const toPoints = smooth(p, 1.18, 1.86)
    const toMesh = smooth(p, 2.16, 2.86)
    const toSimulation = smooth(p, 3.1, 3.7)
    uniforms.uSweep.value.set(toPoints, toMesh, toSimulation)
    const dark = Math.max(smooth(p, 1.2, 1.75) * 0.97 - toMesh * 0.1, 0)
    sky.uniforms.uDark.value = dark
    lights.fade.value = 1 - smooth(p, 1.2, 1.7)
    lights.group.visible = lights.fade.value > 0.01
    const waterUniforms = (this.water.material as THREE.ShaderMaterial).uniforms
    waterUniforms.uTime.value = uniforms.uTime.value
    waterUniforms.uDark.value = dark

    const shown = smooth(p, 0.5, 0.95) * (1 - smooth(p, 1.35, 1.8))
    this.photos.visible = shown > 0.01
    this.photoMaterials.forEach((material) => { material.opacity = shown })

    const index = Math.min(Math.floor(p), SHOTS.length - 2)
    const t = smooth(p - index, 0, 1)
    const [a, b] = [SHOTS[index], SHOTS[index + 1]]
    const eye = new THREE.Vector3(...a.eye).lerp(new THREE.Vector3(...b.eye), t)
    const look = new THREE.Vector3(...a.look).lerp(new THREE.Vector3(...b.look), t)
    const portrait = this.size.x / this.size.y < 0.95
    this.sway.lerp(this.pointerActive ? this.pointer : new THREE.Vector2(0, 0), Math.min(1, delta * 2.4))
    const right = look.clone().sub(eye).cross(new THREE.Vector3(0, 1, 0)).normalize()
    eye.addScaledVector(right, this.sway.x * 2.2 + (this.options.still ? 0 : Math.sin(uniforms.uTime.value * 0.16) * 0.9))
    eye.y += this.sway.y * 1.2
    this.camera.position.copy(eye)
    this.camera.lookAt(look)
    this.camera.fov = THREE.MathUtils.lerp(a.fov, b.fov, t) + (portrait ? 14 : 0)
    this.camera.aspect = this.size.x / this.size.y
    // Keep the subject clear of the copy: right of it on wide screens, above it on tall ones.
    if (this.options.still) this.camera.clearViewOffset()
    else if (portrait) this.camera.setViewOffset(this.size.x, this.size.y, 0, this.size.y * 0.16, this.size.x, this.size.y)
    else this.camera.setViewOffset(this.size.x, this.size.y, -this.size.x * 0.2, 0, this.size.x, this.size.y)
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld()

    this.office.update(p, delta, this.camera.aspect, this.sway, this.camera)
    this.office.play(this.running && p < 0.72)
    // Nothing of the city shows behind full-screen footage, so do not draw it.
    const covered = this.office.cover >= 1
    this.city.scene.children.forEach((child) => { if (child !== this.office.footage && child !== this.office.frame && child !== this.photos && child !== lights.group) child.visible = !covered })
    if (covered) lights.group.visible = false

    const wantsLens = this.pointerActive && p < 0.75 && !this.office.footage.visible
    if (this.pointerActive) {
      this.raycaster.setFromCamera(this.pointer, this.camera)
      const hit = this.city.heights.pick(this.raycaster.ray.origin, this.raycaster.ray.direction)
      if (hit) this.lens.lerp(hit, this.lensRadius < 0.2 ? 1 : Math.min(1, delta * 9))
    }
    this.lensRadius = THREE.MathUtils.damp(this.lensRadius, wantsLens ? 7.5 : 0, 6, delta)
    uniforms.uLens.value.set(this.lens.x, this.lens.y, this.lens.z, this.lensRadius)

    this.city.cloud.visible = !covered && toMesh < 1 && (toPoints > 0 || this.lensRadius > 0.02)

    if (toSimulation > 0.02) {
      balls.step(delta)
    }
    balls.sync(toSimulation)
    // Real footage already has its own glow.
    this.bloom.strength = (0.26 - toPoints * 0.12) * (1 - this.office.presence)
    this.composer.render(delta)
  }

  /** Runs the falling balls ahead of time. Used for still frames. */
  settle(seconds: number) {
    for (let t = 0; t < seconds; t += 1 / 30) this.city.balls.step(1 / 30)
  }

  dispose() {
    this.stop()
    this.disposed = true
    this.city.scene.traverse((child) => {
      const mesh = child as THREE.Mesh
      mesh.geometry?.dispose()
      const materials = mesh.material ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : []
      materials.forEach((material) => { (material as THREE.MeshBasicMaterial).map?.dispose(); material.dispose() })
    })
    this.city.uniforms.uNoise.value.dispose()
    this.city.uniforms.uHeights.value.dispose()
    this.water.dispose()
    this.office.dispose()
    this.composer.dispose()
    this.renderer.dispose()
  }
}
