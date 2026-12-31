import * as THREE from 'three'

/*
 * The opening shot: looking out through a high office window at night. The window frame sits just
 * in front of the camera and slides past as the story starts. Footage, when there is any, plays
 * full screen behind the frame and dissolves into the 3D city.
 */

const FOOTAGE_FRAGMENT = /* glsl */ `
uniform sampler2D uMap; uniform float uGone; uniform float uIn; uniform vec2 uCover; uniform vec2 uShift; uniform float uZoom; uniform float uExposure;
varying vec2 vUv;
// Undoes the filmic tone mapping applied at the end, so the footage keeps its own colours.
const mat3 IN = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
const mat3 OUT = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
vec3 untone(vec3 y) {
  y = clamp(inverse(OUT) * y, 0.0, 0.97);
  vec3 a = 1.0 - 0.983729 * y;
  vec3 b = 0.0245786 - 0.4329510 * y;
  vec3 c = -(0.000090537 + 0.238081 * y);
  vec3 v = (-b + sqrt(max(b * b - 4.0 * a * c, 0.0))) / (2.0 * a);
  return max(inverse(IN) * v * 0.6 / uExposure, 0.0);
}
void main() {
  vec2 uv = (vUv - 0.5) * uCover / uZoom + 0.5 + uShift;
  vec3 s = texture2D(uMap, clamp(uv, 0.002, 0.998)).rgb;
  float light = max(s.r, max(s.g, s.b));
  vec3 linear = mix(s / 12.92, pow((s + 0.055) / 1.055, vec3(2.4)), step(0.04045, s));
  // Dark areas give way first and lit windows last, so its lights seem to become the city's.
  float keep = 1.0 - smoothstep(0.0, 1.0, (uGone * 1.7 - light * 0.7));
  gl_FragColor = vec4(untone(linear), keep * uIn);
}`

export class Office {
  readonly frame = new THREE.Group()
  readonly footage: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private video: HTMLVideoElement | null = null
  private texture: THREE.VideoTexture | null = null
  private readonly glow: THREE.ShaderMaterial
  private playing = false
  private loaded = false
  private fadeIn = 0
  /** How completely the footage hides the 3D city, 0 to 1. */
  cover = 0
  /** How strongly the footage shows at all, 0 to 1. */
  presence = 0

  constructor(exposure: number) {
    this.footage = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: { uMap: { value: null }, uGone: { value: 0 }, uIn: { value: 0 }, uCover: { value: new THREE.Vector2(1, 1) }, uShift: { value: new THREE.Vector2() }, uZoom: { value: 1.05 }, uExposure: { value: exposure } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: FOOTAGE_FRAGMENT, transparent: true, depthTest: false, depthWrite: false,
    }))
    this.footage.frustumCulled = false
    this.footage.renderOrder = 20
    this.footage.visible = false

    const dark = new THREE.MeshBasicMaterial({ color: 0x04060b, depthTest: false, depthWrite: false, transparent: true })
    const edge = new THREE.MeshBasicMaterial({ color: 0x1a2335, depthTest: false, depthWrite: false, transparent: true })
    const warm = new THREE.MeshBasicMaterial({ color: 0x4a3018, depthTest: false, depthWrite: false, transparent: true })
    const bar = (x: number, y: number, w: number, h: number, material: THREE.Material, order = 22) => {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material)
      mesh.position.set(x, y, 0)
      mesh.renderOrder = order
      mesh.frustumCulled = false
      this.frame.add(mesh)
    }
    for (let i = -4; i <= 4; i += 1) {
      const x = i * 2.45 + 0.72
      bar(x, 0, 0.06, 9, dark)
      bar(x - 0.034, 0, 0.009, 9, edge)
      bar(x + 0.033, 0, 0.007, 9, warm)
    }
    bar(0, 1.62, 26, 0.09, dark)
    bar(0, 1.573, 26, 0.007, warm)
    bar(0, -2.3, 26, 1.9, dark)
    bar(0, -1.347, 26, 0.01, edge)
    // Faint ceiling lights of the room, mirrored in the glass.
    this.glow = new THREE.ShaderMaterial({
      transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uAmount: { value: 1 } },
      vertexShader: 'varying vec2 vP; void main() { vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec2 vP; uniform float uAmount;
        void main() {
          // The ceiling plane recedes to a vanishing point just above eye level.
          float drop = vP.y - 0.16;
          vec3 c = vec3(0.0);
          if (drop > 0.05) {
            float depth = 1.0 / drop;
            vec2 q = vec2(vP.x * depth * 0.62, depth * 1.15);
            vec2 f = (fract(q) - 0.5) * vec2(1.0, 0.8);
            c = vec3(1.0, 0.74, 0.44) * exp(-dot(f, f) * 150.0) * smoothstep(4.5, 1.0, depth) * 0.032;
          }
          c += vec3(0.010, 0.007, 0.005) * smoothstep(-1.4, 1.6, vP.y);
          gl_FragColor = vec4(c * uAmount, 1.0);
        }`,
    })
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(26, 9), this.glow)
    glass.frustumCulled = false
    glass.renderOrder = 21
    this.frame.add(glass)
  }

  setVideo(video: HTMLVideoElement | null, instant = false) {
    this.fadeIn = instant ? 1 : 0
    this.loaded = false
    this.texture?.dispose()
    this.video = video
    this.texture = video ? new THREE.VideoTexture(video) : null
    if (this.texture) {
      this.texture.colorSpace = THREE.NoColorSpace
      // Frames normally arrive while playing. This shows the first one when motion is paused.
      this.texture.needsUpdate = true
    }
    this.footage.material.uniforms.uMap.value = this.texture
  }

  /** Once a frame has arrived it stays usable, even while the clip seeks back to its start. */
  private get hasFootage() {
    if (!this.loaded && this.video && this.video.readyState >= 2 && this.video.videoWidth) this.loaded = true
    return this.loaded
  }

  /** Plays only while the footage can be seen. */
  play(on: boolean) {
    if (!this.video || on === this.playing) return
    this.playing = on
    if (on) void this.video.play().catch(() => { this.playing = false })
    else this.video.pause()
  }

  update(progress: number, delta: number, aspect: number, sway: THREE.Vector2, camera: THREE.Camera) {
    const pass = THREE.MathUtils.clamp(progress / 0.42, 0, 1)
    this.frame.visible = pass < 1
    // The pane rushes past as the camera moves out through it.
    const distance = THREE.MathUtils.lerp(2.9, 0.45, pass * pass)
    this.frame.position.set(-sway.x * 0.16, -sway.y * 0.1, -distance).applyMatrix4(camera.matrixWorld)
    this.frame.quaternion.copy(camera.quaternion)
    this.glow.uniforms.uAmount.value = 1 - pass

    const ready = this.hasFootage
    this.fadeIn = ready ? (delta === 0 ? 1 : Math.min(1, this.fadeIn + delta * 1.6)) : 0
    const gone = THREE.MathUtils.smoothstep(progress, 0.1, 0.6)
    this.footage.visible = ready && gone < 1
    this.cover = this.footage.visible && gone === 0 ? this.fadeIn : 0
    this.presence = this.footage.visible ? this.fadeIn * (1 - gone) : 0
    if (!this.footage.visible || !this.video) return
    const uniforms = this.footage.material.uniforms
    const ratio = aspect / (this.video.videoWidth / this.video.videoHeight)
    uniforms.uCover.value.set(Math.min(1, ratio), Math.min(1, 1 / ratio))
    const zoom = 1.22 + gone * 0.45
    uniforms.uZoom.value = zoom
    // Favour the left of the clip, where its towers are, so they sit clear of the headline.
    const spare = 0.5 - uniforms.uCover.value.x * 0.5 / zoom
    uniforms.uShift.value.set(Math.max(-spare, -0.075) + sway.x * 0.008, sway.y * 0.006)
    uniforms.uGone.value = gone
    uniforms.uIn.value = this.fadeIn
  }

  dispose() {
    this.play(false)
    this.texture?.dispose()
  }
}
