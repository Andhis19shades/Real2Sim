import { useEffect, useMemo, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { PLYLoader } from 'three/addons/loaders/PLYLoader.js'
import { api } from '../api'
import type { ModelPoint } from './RealSize'

export type PreviewMode = 'pointcloud' | 'dense' | 'mesh' | 'collision' | 'cameras' | 'simulation'

type Props = {
  runId: string | null
  artifacts: string[]
  mode: PreviewMode
  resetToken: number
  simulationPosition?: number[] | null
  simulationOrientationWxyz?: number[] | null
  /** Size of one model unit in the simulation, whose positions are metres once the run has a real size. */
  simulationMetresPerUnit?: number
  simulationStartHeight?: number | null
  /** While playing, the ball glides between the states the backend returns. */
  simulationPlaying?: boolean
  /** When set, a click on the mesh reports the point that was hit. */
  onPickPoint?: (point: ModelPoint) => void
  marks?: ModelPoint[]
}

async function readArtifact(url: string, signal?: AbortSignal): Promise<Response> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`Artifact request failed (${response.status})`)
  if (!url.endsWith('.gz')) return response
  // The static showcase stores packed files. Some hosts unpack them on the way, so check the bytes first.
  const data = await response.arrayBuffer()
  const mark = new Uint8Array(data, 0, 2)
  if (mark[0] !== 0x1f || mark[1] !== 0x8b) return new Response(data)
  return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')))
}

// PLYLoader keeps `double` properties as Float64Array, which WebGL cannot upload.
// Narrow only those attributes, then check what the GPU and the camera fit rely on.
function prepareGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  for (const [name, attribute] of Object.entries(geometry.attributes)) {
    if (attribute instanceof THREE.BufferAttribute && attribute.array instanceof Float64Array) {
      geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(attribute.array), attribute.itemSize, attribute.normalized))
    }
  }

  const position = geometry.getAttribute('position')
  if (!position?.count) throw new Error('This PLY artifact contains no vertices.')

  const finiteBounds = new THREE.Box3()
  const point = new THREE.Vector3()
  let invalidVertices = 0
  for (let index = 0; index < position.count; index += 1) {
    point.fromBufferAttribute(position, index)
    if (Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z)) finiteBounds.expandByPoint(point)
    else invalidVertices += 1
  }
  if (invalidVertices === position.count) throw new Error('This PLY artifact has no finite vertex positions.')

  if (geometry.index) {
    if (invalidVertices > 0) throw new Error(`This mesh has ${invalidVertices} non-finite vertex positions.`)
    const indices = geometry.index.array
    let maxIndex = 0
    for (let offset = 0; offset < indices.length; offset += 1) {
      const value = indices[offset]
      if (!Number.isInteger(value) || value < 0 || value >= position.count) throw new Error(`This mesh has an invalid face index (${value}).`)
      if (value > maxIndex) maxIndex = value
    }
    if (!(indices instanceof Uint16Array || indices instanceof Uint32Array)) {
      geometry.setIndex(new THREE.BufferAttribute(maxIndex < 65535 ? new Uint16Array(indices) : new Uint32Array(indices), 1))
    }
  }

  geometry.boundingBox = finiteBounds
  geometry.boundingSphere = finiteBounds.getBoundingSphere(new THREE.Sphere())
  return geometry
}

function hasUsableNormals(geometry: THREE.BufferGeometry): boolean {
  const normal = geometry.getAttribute('normal')
  if (!normal || normal.itemSize !== 3 || normal.count !== geometry.getAttribute('position').count) return false
  const value = new THREE.Vector3()
  for (let index = 0; index < normal.count; index += 1) {
    const length = value.fromBufferAttribute(normal, index).length()
    if (!Number.isFinite(length) || length < 1e-6) return false
  }
  return true
}

// These artifacts (and the camera poses) are saved in SfM coordinates. The processed cloud,
// Blender/collision geometry and simulation state are already in the run's normalized frame.
const SFM_FRAME_ARTIFACTS = new Set(['mesh/textured_mesh.ply', 'mesh/raw_mesh.ply', 'pointcloud/dense_cloud.ply', 'pointcloud/dense_subject_cloud.ply', 'pointcloud/sparse_cloud.ply'])

// SfM-to-normalized transform the run recorded, or null when the run did not save one.
async function readNormalization(runId: string, artifacts: string[], signal: AbortSignal): Promise<THREE.Matrix4 | null> {
  const path = artifacts.find((item) => item === 'pointcloud/pointcloud_report.json')
  if (!path) return null
  const response = await readArtifact(api.runArtifact(runId, path), signal)
  const report = await response.json() as { coordinate_transform_4x4?: number[][] }
  const values = report.coordinate_transform_4x4?.flat() ?? []
  if (values.length !== 16 || !values.every(Number.isFinite)) return null
  return new THREE.Matrix4().fromArray(values).transpose()
}

// Smallest camera distance at which the model's own points all fit the view. A bounding sphere
// leaves flat, wide scenes tiny. Points are sampled, so the margin covers the ones in between.
function fittingDistance(object: THREE.Object3D, center: THREE.Vector3, direction: THREE.Vector3,
  horizontalTan: number, verticalTan: number): number | null {
  const back = direction.clone().normalize()
  const right = new THREE.Vector3(0, 0, 1).cross(back).normalize()
  const up = back.clone().cross(right)
  const point = new THREE.Vector3()
  let distance = 0
  object.updateMatrixWorld(true)
  object.traverse((child) => {
    const position = (child as THREE.Mesh).geometry?.getAttribute('position')
    if (!position) return
    const step = Math.max(1, Math.floor(position.count / 20000))
    for (let index = 0; index < position.count; index += step) {
      point.fromBufferAttribute(position, index).applyMatrix4(child.matrixWorld).sub(center)
      const needed = point.dot(back) + Math.max(Math.abs(point.dot(right)) / horizontalTan, Math.abs(point.dot(up)) / verticalTan)
      if (needed > distance) distance = needed
    }
  })
  return distance > 0 ? distance * 1.12 : null
}

// Reconstructed surfaces are open sheets, so start on the side they face, which is the side
// that was photographed. Returns the direction from the model to the opening camera.
function facingDirection(object: THREE.Object3D): THREE.Vector3 {
  const direction = new THREE.Vector3(0.8, -1, 0.66)
  object.updateMatrixWorld(true)
  const normal = (object as THREE.Mesh).geometry?.getAttribute('normal')
  if (!normal) return direction
  const mean = new THREE.Vector3()
  const value = new THREE.Vector3()
  for (let index = 0; index < normal.count; index += 1) mean.add(value.fromBufferAttribute(normal, index))
  mean.divideScalar(normal.count)
  const strength = mean.length()
  mean.transformDirection(object.matrixWorld).multiplyScalar(strength)
  const horizontal = Math.hypot(mean.x, mean.y)
  if (horizontal > 0.1) {
    const reach = Math.hypot(direction.x, direction.y)
    direction.x = mean.x / horizontal * reach
    direction.y = mean.y / horizontal * reach
  }
  if (mean.z < 0) direction.z *= -1
  return direction
}

// Photo colours already contain the light of the room, so they are shown as captured. Surfaces seen
// at a steep angle are darkened slightly, which keeps the shape readable without scene lights.
// plainBack: the back of a photographed surface was not measured, so show it plain instead of a mirrored photo.
function photoMaterial(options: THREE.MeshBasicMaterialParameters, plainBack: boolean): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ ...options, side: THREE.DoubleSide, toneMapped: false })
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPhotoNormal;\nvarying vec3 vPhotoView;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvPhotoNormal = normalMatrix * normal;\nvPhotoView = -mvPosition.xyz;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPhotoNormal;\nvarying vec3 vPhotoView;')
      .replace('#include <opaque_fragment>', `outgoingLight *= mix(0.72, 1.0, smoothstep(0.0, 0.7, abs(dot(normalize(vPhotoNormal), normalize(vPhotoView)))));\n${plainBack ? 'if (!gl_FrontFacing) outgoingLight = vec3(0.045, 0.055, 0.085) * mix(0.6, 1.0, abs(dot(normalize(vPhotoNormal), normalize(vPhotoView))));' : ''}\n#include <opaque_fragment>`)
  }
  return material
}

function makePlyObject(geometry: THREE.BufferGeometry, mode: PreviewMode, texture: THREE.Texture | null): THREE.Object3D {
  const hasColor = Boolean(geometry.getAttribute('color'))
  const hasFaces = Boolean(geometry.index?.count || geometry.getAttribute('normal')) && (mode === 'mesh' || mode === 'simulation')
  if (hasFaces) {
    if (!hasUsableNormals(geometry)) geometry.computeVertexNormals()
    if (texture) return new THREE.Mesh(geometry, photoMaterial({ map: texture }, true))
    if (hasColor) return new THREE.Mesh(geometry, photoMaterial({ vertexColors: true }, false))
    return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      color: 0x71baf0,
      roughness: 0.78,
      metalness: 0.08,
      side: THREE.DoubleSide,
    }))
  }
  return new THREE.Points(geometry, new THREE.PointsMaterial({
    color: hasColor ? 0xffffff : 0x69c5ff,
    vertexColors: hasColor,
    // Keep sparse SfM samples visible in the viewport. World-unit sizing made
    // normalized clouds render below a pixel on wide dashboard layouts.
    size: 3,
    sizeAttenuation: false,
    toneMapped: !hasColor,
  }))
}

type ProbePose = { position?: number[] | null; orientation?: number[] | null; metresPerUnit?: number; startHeight?: number | null }

type ProbeGlide = {
  fromPosition: THREE.Vector3; toPosition: THREE.Vector3
  fromQuaternion: THREE.Quaternion; toQuaternion: THREE.Quaternion
  startedAt: number; duration: number
}

const NO_MARKS: ModelPoint[] = []

// Same radius as probe_sphere in the backend's MuJoCo scene, so the ball touches what it hits.
const PROBE_RADIUS = 0.08

function placeProbe(probe: THREE.Object3D, { position, orientation, metresPerUnit = 1 }: ProbePose) {
  probe.visible = Boolean(position && position.length >= 3)
  if (!position || position.length < 3) return
  // The model stays in its own units, so the ball is brought to them.
  probe.position.set(position[0], position[1], position[2]).divideScalar(metresPerUnit)
  probe.scale.setScalar(1 / metresPerUnit)
  if (orientation?.length === 4) probe.quaternion.set(orientation[1], orientation[2], orientation[3], orientation[0])
}

// Where the drop starts, so the opening view leaves room for it above the model.
function placeDropStart(dropStart: THREE.Object3D, modelHeight: number, { startHeight, metresPerUnit = 1 }: ProbePose) {
  dropStart.position.set(0, 0, startHeight ? startHeight / metresPerUnit : Math.max(0.75, modelHeight + 0.5))
  dropStart.scale.setScalar(1 / metresPerUnit)
}

function finiteObjectBounds(object: THREE.Object3D): THREE.Box3 {
  object.updateMatrixWorld(true)
  const bounds = new THREE.Box3()
  object.traverse((child) => {
    const geometry = (child as THREE.Mesh).geometry
    const positions = geometry?.getAttribute?.('position') as THREE.BufferAttribute | undefined
    if (!positions || positions.count === 0) return
    const stride = Math.max(1, Math.floor(positions.count / 100_000))
    const sampleCount = Math.ceil(positions.count / stride)
    const axes = [0, 1, 2].map(() => new Float64Array(sampleCount))
    let used = 0
    const point = new THREE.Vector3()
    for (let index = 0; index < positions.count; index += stride) {
      point.fromBufferAttribute(positions, index).applyMatrix4(child.matrixWorld)
      if (Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z)) {
        axes.forEach((values, axis) => { values[used] = point.getComponent(axis) })
        used += 1
      }
    }
    if (child instanceof THREE.Points && used >= 200) {
      const sorted = axes.map((values) => values.subarray(0, used).sort())
      const low = sorted.map((values) => values[Math.floor((values.length - 1) * 0.005)])
      const high = sorted.map((values) => values[Math.ceil((values.length - 1) * 0.995)])
      bounds.union(new THREE.Box3(new THREE.Vector3(...low), new THREE.Vector3(...high)))
    } else {
      for (let index = 0; index < used; index += 1) bounds.expandByPoint(point.set(axes[0][index], axes[1][index], axes[2][index]))
    }
  })
  if (bounds.isEmpty()) bounds.setFromObject(object)
  return bounds
}

function markerCloud(cameraPositions: THREE.Vector3[], viewDirections: THREE.Vector3[]): THREE.Group {
  const group = new THREE.Group()
  // Keep markers readable when the camera path is tiny compared with the scene.
  const spread = new THREE.Box3().setFromPoints(cameraPositions).getSize(new THREE.Vector3()).length()
  const markerScale = spread > 0 ? Math.min(1, spread) : 1
  const dotGeometry = new THREE.SphereGeometry(0.012 * markerScale, 10, 8)
  const material = new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
  for (const position of cameraPositions) {
    const dot = new THREE.Mesh(dotGeometry, material)
    dot.position.copy(position)
    group.add(dot)
  }
  const viewLines = cameraPositions.flatMap((position, index) => [position, position.clone().addScaledVector(viewDirections[index], 0.08 * markerScale)])
  group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(viewLines), new THREE.LineBasicMaterial({ color: 0x38bdf8 })))
  if (cameraPositions.length > 1) {
    const lineGeometry = new THREE.BufferGeometry().setFromPoints(cameraPositions)
    group.add(new THREE.Line(lineGeometry, new THREE.LineBasicMaterial({ color: 0x8b5cf6, transparent: true, opacity: 0.8 })))
  }
  return group
}

export default function ThreePreview({ runId, artifacts: suppliedArtifacts, mode, resetToken, simulationPosition, simulationOrientationWxyz, simulationMetresPerUnit = 1, simulationStartHeight, simulationPlaying = false, onPickPoint, marks = NO_MARKS }: Props) {
  // The dashboard refreshes on a timer and passes a new array each time. Keep the same one while its
  // contents match, or every refresh would reload the model and throw away the user's view.
  const artifactKey = suppliedArtifacts.join('\n')
  const artifacts = useMemo(() => (artifactKey ? artifactKey.split('\n') : []), [artifactKey])
  const containerRef = useRef<HTMLDivElement | null>(null)
  const playingRef = useRef(simulationPlaying)
  playingRef.current = simulationPlaying
  const resetViewRef = useRef<(() => void) | null>(null)
  const simulatedProbeRef = useRef<THREE.Mesh | null>(null)
  const probePoseRef = useRef<ProbePose>({})
  const glideRef = useRef<ProbeGlide | null>(null)
  const lastPoseAtRef = useRef(0)
  // Asks for one new picture. Nothing is drawn while the view stands still.
  const redrawRef = useRef<() => void>(() => undefined)
  const dropStartRef = useRef<{ object: THREE.Object3D; modelHeight: number } | null>(null)
  const pickRef = useRef<Props['onPickPoint']>(undefined)
  pickRef.current = onPickPoint
  const marksRef = useRef<ModelPoint[]>(marks)
  marksRef.current = marks
  const [state, setState] = useState<'loading' | 'ready' | 'empty' | 'error'>('loading')
  const [message, setMessage] = useState('Preparing WebGL workspace')
  const [loadedCount, setLoadedCount] = useState<number | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let current = true
    setNotice(null)
    if (runId) {
      // The run's own warnings say when too few or one-sided photos limit the model.
      api.run(runId).then((details) => {
        const warnings = (details.manifest?.warnings ?? []) as unknown[]
        const found = warnings.find((item): item is string => typeof item === 'string' && /^(Only \d+ |The photos show mostly one side|Photo textures could not)/.test(item))
        if (current) setNotice(found ?? null)
      }).catch(() => undefined)
    }
    return () => { current = false }
  }, [runId])

  useEffect(() => {
    const host = containerRef.current
    setLoadedCount(null)
    if (!host || !runId) {
      setState('empty')
      setMessage('Choose a completed reconstruction run to inspect its artifacts.')
      return
    }
    let disposed = false
    let needsDraw = true
    const redraw = () => { needsDraw = true }
    redrawRef.current = redraw
    // Leaving a view stops its download instead of finishing it in the background.
    const abort = new AbortController()
    let frameId = 0
    let resizeObserver: ResizeObserver | null = null
    let visibility: IntersectionObserver | null = null
    let onScreen = true
    let inModelFrame = true
    let controls: OrbitControls | null = null
    let renderer: THREE.WebGLRenderer | null = null
    let rootObject: THREE.Object3D | null = null
    let probe: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial> | null = null
    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#0c1120')
    scene.add(new THREE.HemisphereLight(0xd8e7ff, 0x222a35, 2.1))
    const keyLight = new THREE.DirectionalLight(0xffffff, 2.4)
    const grid = new THREE.GridHelper(3, 24, 0x3a4560, 0x1f2740)
    grid.rotation.x = Math.PI / 2
    grid.position.z = -0.54
    scene.add(grid)
    const axes = new THREE.AxesHelper(0.5)
    scene.add(axes)
    const camera = new THREE.PerspectiveCamera(45, 1, 0.001, 1000)
    camera.up.set(0, 0, 1)
    camera.position.set(1.65, -2.15, 1.5)
    // Light from the viewer so the visible side of the model is never in shadow.
    keyLight.position.set(0.6, 0.8, 1)
    camera.add(keyLight, keyLight.target)
    keyLight.target.position.set(0, 0, -1)
    scene.add(camera)
    const markGeometry = new THREE.SphereGeometry(1, 20, 14)
    const markMaterial = new THREE.MeshBasicMaterial({ color: 0xf2aa40, depthTest: false, transparent: true, toneMapped: false })
    const markDots = [0, 1].map(() => new THREE.Mesh(markGeometry, markMaterial))
    const markLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineBasicMaterial({ color: 0xf2aa40, depthTest: false, transparent: true, toneMapped: false }))
    markLine.frustumCulled = false
    for (const item of [...markDots, markLine]) { item.renderOrder = 10; item.visible = false; scene.add(item) }
    // Marks keep the same size on screen, so they stay precise when zoomed in.
    const placeMarks = () => {
      markDots.forEach((dot, index) => {
        const mark = marksRef.current[index]
        dot.visible = Boolean(mark)
        if (mark) dot.scale.setScalar(dot.position.set(...mark).distanceTo(camera.position) * 0.0075)
      })
      markLine.visible = marksRef.current.length === 2
      if (markLine.visible) markLine.geometry.setFromPoints(markDots.map((dot) => dot.position))
    }
    let viewDirection = new THREE.Vector3(0.8, -1, 0.66)

    const resize = () => {
      if (!host || !renderer) return
      const width = Math.max(1, host.clientWidth)
      const height = Math.max(1, host.clientHeight)
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      redraw()
    }

    const fitView = () => {
      if (!rootObject || !controls) return
      const bounds = finiteObjectBounds(rootObject)
      const sphere = bounds.getBoundingSphere(new THREE.Sphere())
      const center = sphere.center
      const radius = Math.max(sphere.radius, 0.01)
      const verticalHalfFov = THREE.MathUtils.degToRad(camera.fov / 2)
      const horizontalHalfFov = Math.atan(Math.tan(verticalHalfFov) * Math.max(camera.aspect, 0.01))
      const distance = fittingDistance(rootObject, center, viewDirection, Math.tan(horizontalHalfFov), Math.tan(verticalHalfFov))
        ?? radius / Math.sin(Math.min(verticalHalfFov, horizontalHalfFov)) * 1.12
      controls.target.copy(center)
      camera.position.copy(viewDirection).setLength(distance).add(center)
      grid.position.z = viewDirection.z < 0 ? 0.54 : -0.54
      camera.near = Math.max(radius / 1000, 0.001)
      camera.far = Math.max(radius * 30, 10)
      camera.updateProjectionMatrix()
      controls.update()
      redraw()
    }
    resetViewRef.current = fitView

    const drawnPosition = new THREE.Vector3()
    const drawnQuaternion = new THREE.Quaternion()
    const draw = () => {
      if (!renderer) return
      needsDraw = false
      drawnPosition.copy(camera.position)
      drawnQuaternion.copy(camera.quaternion)
      placeMarks()
      renderer.render(scene, camera)
    }

    // Prepares the model for the graphics chip while it is still below the fold, so scrolling to it does not stall.
    const warmUp = async (texture: THREE.Texture | null) => {
      await renderer?.compileAsync(scene, camera).catch(() => undefined)
      if (disposed || onScreen) return
      if (texture) renderer?.initTexture(texture)
      await new Promise((resolve) => window.setTimeout(resolve, 60))
      if (!disposed && !onScreen) draw()
    }

    const mountRenderer = () => {
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
      } catch {
        setState('error')
        setMessage('WebGL is unavailable in this browser session.')
        return false
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
      renderer.outputColorSpace = THREE.SRGBColorSpace
      renderer.toneMapping = THREE.ACESFilmicToneMapping
      renderer.toneMappingExposure = 1.08
      host.appendChild(renderer.domElement)
      controls = new OrbitControls(camera, renderer.domElement)
      controls.enableDamping = true
      controls.dampingFactor = 0.075
      controls.screenSpacePanning = false
      controls.minDistance = 0.05
      controls.maxDistance = 1000
      // Leave the wheel to the page until the viewer has been clicked, so scrolling past it works.
      controls.enableZoom = false
      const canvas = renderer.domElement
      canvas.addEventListener('webglcontextrestored', redraw)
      canvas.addEventListener('pointerdown', () => { if (controls) controls.enableZoom = true })
      // A click marks a point. A drag turns the model.
      let pressed: { x: number; y: number } | null = null
      canvas.addEventListener('pointerdown', (event) => { pressed = event.button === 0 && event.isPrimary ? { x: event.clientX, y: event.clientY } : null })
      canvas.addEventListener('pointerup', (event) => {
        const start = pressed
        pressed = null
        if (!start || !pickRef.current || !rootObject || !inModelFrame || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return
        const box = canvas.getBoundingClientRect()
        const raycaster = new THREE.Raycaster()
        raycaster.setFromCamera(new THREE.Vector2((event.clientX - box.left) / box.width * 2 - 1, 1 - (event.clientY - box.top) / box.height * 2), camera)
        const hit = raycaster.intersectObject(rootObject, true)[0]
        if (hit) pickRef.current([hit.point.x, hit.point.y, hit.point.z])
      })
      canvas.addEventListener('pointerleave', (event) => { if (controls && event.pointerType === 'mouse' && event.buttons === 0) controls.enableZoom = false })
      visibility = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting })
      visibility.observe(host)
      resizeObserver = new ResizeObserver(resize)
      resizeObserver.observe(host)
      resize()
      const render = () => {
        if (disposed || !renderer || !controls) return
        frameId = window.requestAnimationFrame(render)
        if (!onScreen) return
        controls.update()
        const glide = glideRef.current
        if (glide && probe) {
          const t = Math.min(1, (performance.now() - glide.startedAt) / glide.duration)
          probe.position.lerpVectors(glide.fromPosition, glide.toPosition, t)
          probe.quaternion.slerpQuaternions(glide.fromQuaternion, glide.toQuaternion, t)
          if (t === 1) glideRef.current = null
          needsDraw = true
        }
        // Far below one pixel, so a slowing turn still ends smoothly.
        const moved = drawnPosition.distanceTo(camera.position) > camera.position.distanceTo(controls.target) * 1e-5
          || Math.abs(drawnQuaternion.x - camera.quaternion.x) + Math.abs(drawnQuaternion.y - camera.quaternion.y)
            + Math.abs(drawnQuaternion.z - camera.quaternion.z) + Math.abs(drawnQuaternion.w - camera.quaternion.w) > 1e-5
        if (needsDraw || moved) draw()
      }
      frameId = window.requestAnimationFrame(render)
      return true
    }

    const load = async () => {
      if (!mountRenderer()) return
      try {
        let object: THREE.Object3D | null = null
        let texture: THREE.Texture | null = null
        if (mode === 'cameras') {
          const path = artifacts.find((item) => item === 'reconstruction/reconstruction_report.json')
          if (!path) throw new Error('This run did not save a camera pose report.')
          const response = await readArtifact(api.runArtifact(runId, path), abort.signal)
          const report = await response.json() as { camera_poses?: Array<{ camera_from_world_4x4?: number[][] }> }
          const normalization = await readNormalization(runId, artifacts, abort.signal)
          const cameraFrames = (report.camera_poses ?? []).flatMap((pose) => {
            if (!pose.camera_from_world_4x4 || pose.camera_from_world_4x4.length !== 4) return []
            const values = pose.camera_from_world_4x4.flat()
            const inverse = new THREE.Matrix4().set(
              values[0], values[1], values[2], values[3],
              values[4], values[5], values[6], values[7],
              values[8], values[9], values[10], values[11],
              values[12], values[13], values[14], values[15],
            ).invert()
            return [normalization ? inverse.premultiply(normalization) : inverse]
          })
          const positions = cameraFrames.map((frame) => new THREE.Vector3().setFromMatrixPosition(frame))
          if (positions.length === 0) throw new Error('The reconstruction report has no camera poses.')
          // COLMAP cameras look along their local +Z axis.
          object = markerCloud(positions, cameraFrames.map((frame) => new THREE.Vector3(0, 0, 1).transformDirection(frame)))
          setLoadedCount(positions.length)
        } else if (mode === 'collision') {
          const paths = artifacts.filter((item) => /^blender\/collision\/collision_\d+\.obj$/.test(item))
          if (paths.length === 0) throw new Error('Collision geometry is not available for this run.')
          const loaded = await Promise.all(paths.map(async (path, index) => {
            const response = await readArtifact(api.runArtifact(runId, path), abort.signal)
            const value = new OBJLoader().parse(await response.text())
            const palette = [0x54b8ef, 0x8f75ee, 0x5fd3ba, 0xe6ad65]
            value.traverse((child) => {
              if (child instanceof THREE.Mesh) {
                child.material = new THREE.MeshStandardMaterial({ color: palette[index % palette.length], roughness: 0.82, metalness: 0.05 })
              }
            })
            return value
          }))
          object = new THREE.Group()
          loaded.forEach((item) => object?.add(item))
          setLoadedCount(paths.length)
        } else {
          // Prefer the dense points around the photographed object over the whole surroundings.
          const densePath = artifacts.find((item) => item === 'pointcloud/dense_subject_cloud.ply')
            ?? artifacts.find((item) => item === 'pointcloud/dense_cloud.ply')
          const denseFallback = mode === 'dense' && !densePath
            ? artifacts.find((item) => item === 'pointcloud/processed_cloud.ply') ?? artifacts.find((item) => item === 'pointcloud/sparse_cloud.ply')
            : undefined
          // Load the photo texture first: without it the vertex-coloured mesh is the better picture.
          if ((mode === 'mesh' || mode === 'simulation') && artifacts.includes('mesh/textured_mesh.ply') && artifacts.includes('mesh/texture.jpg')) {
            texture = await new THREE.TextureLoader().loadAsync(api.runArtifact(runId, 'mesh/texture.jpg')).catch(() => null)
            if (texture) {
              texture.colorSpace = THREE.SRGBColorSpace
              texture.anisotropy = renderer?.capabilities.getMaxAnisotropy() ?? 1
            }
          }
          const skipTexture = !texture
          const path = mode === 'dense'
            ? densePath ?? denseFallback
            : mode === 'mesh' || mode === 'simulation'
              ? artifacts.find((item) => item === 'mesh/textured_mesh.ply' && !skipTexture) ?? artifacts.find((item) => item === 'mesh/raw_mesh.ply') ?? artifacts.find((item) => item === 'blender/visual_mesh.obj')
              : artifacts.find((item) => item === 'pointcloud/processed_cloud.ply')
                ?? artifacts.find((item) => item === 'pointcloud/sparse_cloud.ply')
          if (!path) throw new Error(`${mode === 'dense' ? 'Dense point cloud' : mode === 'mesh' ? 'Mesh' : 'Point cloud'} artifact is not available for this run.`)
          const response = await readArtifact(api.runArtifact(runId, path), abort.signal)
          if (path.endsWith('.obj')) {
            object = new OBJLoader().parse(await response.text())
          } else {
            const data = await response.arrayBuffer()
            if (disposed) return
            const geometry = prepareGeometry(new PLYLoader().parse(data))
            setLoadedCount(geometry.getAttribute('position')?.count ?? null)
            const modelObject = makePlyObject(geometry, mode, texture)
            if (SFM_FRAME_ARTIFACTS.has(path)) {
              const normalization = await readNormalization(runId, artifacts, abort.signal)
              if (normalization) modelObject.applyMatrix4(normalization)
              else inModelFrame = false
            }
            if (mode === 'mesh' || mode === 'simulation') viewDirection = facingDirection(modelObject)
            if (mode === 'simulation') {
              const assembly = new THREE.Group()
              assembly.add(modelObject)
              // Leave room in the opening view for the start of the drop, above the model.
              const bounds = finiteObjectBounds(modelObject)
              const dropStart = new THREE.Mesh(new THREE.SphereGeometry(PROBE_RADIUS, 8, 6), new THREE.MeshBasicMaterial())
              dropStartRef.current = { object: dropStart, modelHeight: bounds.max.z - bounds.min.z }
              placeDropStart(dropStart, bounds.max.z - bounds.min.z, probePoseRef.current)
              dropStart.visible = false
              assembly.add(dropStart)
              probe = new THREE.Mesh(
                new THREE.SphereGeometry(PROBE_RADIUS, 22, 16),
                new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0x7a3d00, emissiveIntensity: 0.4, roughness: 0.44 }),
              )
              probe.name = 'MuJoCo probe state'
              placeProbe(probe, probePoseRef.current)
              // Not part of the model: the ball can roll far away, and the view must not follow it.
              scene.add(probe)
              simulatedProbeRef.current = probe
              object = assembly
            } else {
              object = modelObject
            }
          }
        }
        if (disposed || !object) return
        rootObject = object
        scene.add(object)
        fitView()
        setState('ready')
        if (!onScreen) void warmUp(texture)
        setMessage(mode === 'cameras'
          ? 'Camera poses loaded from the selected run'
          : mode === 'dense' && !artifacts.includes('pointcloud/dense_cloud.ply')
            ? 'Dense output is unavailable. Showing the processed sparse cloud from this same run.'
            : 'Artifact loaded from the selected run')
      } catch (error) {
        if (!disposed) {
          setState('error')
          setMessage(error instanceof Error ? error.message : 'Unable to load this artifact.')
        }
      }
    }

    // Skips the throwaway mount React makes in development.
    queueMicrotask(() => { if (!disposed) void load() })
    return () => {
      disposed = true
      abort.abort()
      glideRef.current = null
      window.cancelAnimationFrame(frameId)
      resizeObserver?.disconnect()
      visibility?.disconnect()
      controls?.dispose()
      resetViewRef.current = null
      simulatedProbeRef.current = null
      dropStartRef.current = null
      markGeometry.dispose()
      markMaterial.dispose()
      markLine.geometry.dispose()
      markLine.material.dispose()
      probe?.geometry.dispose()
      probe?.material.dispose()
      if (rootObject) {
        rootObject.traverse((child) => {
          if (child instanceof THREE.Mesh || child instanceof THREE.Points || child instanceof THREE.Line) {
            child.geometry.dispose()
            const materials = Array.isArray(child.material) ? child.material : [child.material]
            materials.forEach((material) => {
              const map = (material as THREE.MeshBasicMaterial).map
              map?.dispose()
              material.dispose()
            })
          }
        })
      }
      scene.traverse((child) => {
        if (child instanceof THREE.GridHelper || child instanceof THREE.AxesHelper) child.geometry.dispose()
      })
      renderer?.dispose()
      if (renderer?.domElement.parentElement === host) host.removeChild(renderer.domElement)
    }
  }, [runId, artifacts, mode])

  useEffect(() => {
    probePoseRef.current = { position: simulationPosition, orientation: simulationOrientationWxyz, metresPerUnit: simulationMetresPerUnit, startHeight: simulationStartHeight }
    const probe = simulatedProbeRef.current
    const now = performance.now()
    const interval = now - lastPoseAtRef.current
    lastPoseAtRef.current = now
    if (!probe) return
    const wasVisible = probe.visible
    const fromPosition = probe.position.clone()
    const fromQuaternion = probe.quaternion.clone()
    placeProbe(probe, probePoseRef.current)
    glideRef.current = null
    if (playingRef.current && wasVisible && probe.visible) {
      glideRef.current = {
        fromPosition, fromQuaternion, toPosition: probe.position.clone(), toQuaternion: probe.quaternion.clone(),
        startedAt: now, duration: Math.min(400, Math.max(60, interval)),
      }
      probe.position.copy(fromPosition)
      probe.quaternion.copy(fromQuaternion)
    }
    redrawRef.current()
  }, [simulationPosition, simulationOrientationWxyz, simulationMetresPerUnit, simulationStartHeight])

  useEffect(() => { redrawRef.current() }, [marks])

  useEffect(() => {
    const dropStart = dropStartRef.current
    if (!dropStart) return
    placeDropStart(dropStart.object, dropStart.modelHeight, probePoseRef.current)
    resetViewRef.current?.()
  }, [simulationMetresPerUnit, simulationStartHeight])

  useEffect(() => {
    if (resetToken === 0) return
    resetViewRef.current?.()
  }, [resetToken])

  return (
    <div className={`viewer-stage viewer-${state} ${onPickPoint ? 'is-picking' : ''}`} ref={containerRef}>
      <div className="viewer-gridwash" aria-hidden="true" />
      <div className="viewer-overlay viewer-overlay-top">
        {loadedCount !== null && <span className="viewer-chip viewer-count">{loadedCount.toLocaleString()} {mode === 'cameras' ? 'poses' : mode === 'collision' ? 'hulls' : mode === 'pointcloud' || mode === 'dense' ? 'points' : 'vertices'}</span>}
        {state === 'ready' && mode === 'dense' && !artifacts.includes('pointcloud/dense_cloud.ply') && <span className="viewer-chip viewer-count">Showing sparse points</span>}
      </div>
      {state === 'ready' && notice && !onPickPoint && <p role="note" style={{ position: 'absolute', left: 16, bottom: 72, zIndex: 3, maxWidth: 420, margin: 0, padding: '8px 12px', borderRadius: 10, background: 'rgba(12, 17, 32, 0.82)', color: '#f3d9a4', fontSize: 13, lineHeight: 1.45, pointerEvents: 'none' }}>{notice}</p>}
      {state !== 'ready' && (
        <div className="viewer-message">
          <span className={`viewer-message-icon ${state}`}>
            {state === 'loading' ? <span className="spinner" /> : <span className="viewer-empty-glyph">◈</span>}
          </span>
          <strong>{state === 'loading' ? 'Loading artifact' : state === 'error' ? 'Preview unavailable' : 'No reconstruction selected'}</strong>
          <span>{message}</span>
        </div>
      )}
      <div className="viewer-axis-label">X <i /> Y <i /> Z</div>
      <div className="viewer-help">Drag to orbit <span>·</span> Click, then scroll to zoom <span>·</span> Right-drag to pan</div>
    </div>
  )
}
