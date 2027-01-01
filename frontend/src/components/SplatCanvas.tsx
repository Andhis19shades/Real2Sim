import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three/webgpu'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GaussianSplatPLYLoader } from 'three/addons/loaders/GaussianSplatPLYLoader.js'
import { GaussianSplat } from 'three/addons/objects/GaussianSplat.js'
import { api } from '../api'

type Props = { runId: string; file: string; version: string; splatCount: number; resetToken: number }

type PoseReport = {
  camera_poses?: Array<{ camera_id: number; camera_from_world_4x4?: number[][] }>
  cameras?: Array<{ camera_id: number; model: string; width: number; height: number; parameters: number[] }>
}
type Limits = { minAzimuthAngle: number; maxAzimuthAngle: number; minPolarAngle: number; maxPolarAngle: number; maxDistance: number }
type View = { position: THREE.Vector3; target: THREE.Vector3; fov: number; aspect: number; limits: Limits }

async function read(url: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`The file could not be read (${response.status}).`)
  return response
}

/** How far the view may turn. Splats fall apart where no photo was taken, and from below the ground they look mirrored. */
function turnLimits(cameras: THREE.Vector3[], target: THREE.Vector3): Limits {
  const free = { minAzimuthAngle: -Infinity, maxAzimuthAngle: Infinity, minPolarAngle: 0, maxPolarAngle: Math.PI / 2, maxDistance: Infinity }
  if (cameras.length === 0) return free
  // The same angles OrbitControls uses, for a scene whose up is Z.
  const angles = cameras.map((camera) => new THREE.Spherical().setFromCartesianCoords(camera.x - target.x, camera.z - target.z, target.y - camera.y))
  const polar = angles.map((angle) => angle.phi)
  const around = angles.map((angle) => angle.theta).sort((a, b) => a - b)
  let gap = 0
  let start = around[0]
  around.forEach((angle, index) => {
    const next = index + 1 < around.length ? around[index + 1] : around[0] + 2 * Math.PI
    if (next - angle > gap) { gap = next - angle; start = next }
  })
  const oneSided = gap > THREE.MathUtils.degToRad(150)
  // A straight flight shows one narrow view, so it may turn only a little; a walk around most of something, more.
  const margin = oneSided ? Math.min(THREE.MathUtils.degToRad(10), Math.max(THREE.MathUtils.degToRad(2), (2 * Math.PI - gap) / 2)) : THREE.MathUtils.degToRad(35)
  const limits = { ...free, maxDistance: (oneSided ? 1.15 : 1.5) * Math.max(...angles.map((angle) => angle.radius)), minPolarAngle: Math.max(0, Math.min(...polar) - margin), maxPolarAngle: Math.max(Math.min(Math.PI / 2, Math.max(...polar) + margin), ...polar) }
  if (!oneSided) return limits
  const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
  const minAzimuthAngle = wrap(start - margin)
  return { ...limits, minAzimuthAngle, maxAzimuthAngle: wrap(start + 2 * Math.PI - gap + margin) }
}

/** Opens where one of the photos was taken, because splats look right only near the photographed positions. */
function openingView(report: PoseReport, toModel: THREE.Matrix4): View | null {
  const centre = new THREE.Vector3()
  const views = (report.camera_poses ?? []).flatMap((pose) => {
    const values = pose.camera_from_world_4x4?.flat()
    if (values?.length !== 16) return []
    const world = new THREE.Matrix4().fromArray(values).transpose().invert().premultiply(toModel)
    const position = new THREE.Vector3().setFromMatrixPosition(world)
    const forward = new THREE.Vector3(0, 0, 1).transformDirection(world)
    const lens = report.cameras?.find((camera) => camera.camera_id === pose.camera_id)
    const focal = lens ? lens.parameters[/^(PINHOLE|OPENCV|FULL_OPENCV)/.test(lens.model) ? 1 : 0] : 0
    const fov = lens && focal > 0 ? THREE.MathUtils.radToDeg(2 * Math.atan(lens.height / 2 / focal)) : 50
    return [{ position, forward, fov, aspect: lens ? lens.width / lens.height : 1.5 }]
  })
  if (views.length === 0) return null
  const middle = views.reduce((sum, view) => sum.add(view.position), new THREE.Vector3()).divideScalar(views.length)
  views.sort((a, b) => a.position.distanceTo(middle) - b.position.distanceTo(middle))
  const { position, forward, fov, aspect } = views[0]
  const depth = centre.clone().sub(position).dot(forward)
  const distance = depth > 0 ? depth : position.distanceTo(centre)
  const target = position.clone().addScaledVector(forward, Math.max(distance, 0.05))
  return { position, target, fov: Math.min(75, Math.max(25, fov)), aspect, limits: turnLimits(views.map((item) => item.position), target) }
}

export default function SplatCanvas({ runId, file, version, splatCount, resetToken }: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const resetRef = useRef<(() => void) | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [limited, setLimited] = useState(false)
  const [message, setMessage] = useState('Loading the realistic view')

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    let disposed = false
    let frameId = 0
    let onScreen = true
    let pending = 3
    let renderer: THREE.WebGPURenderer | null = null
    let controls: OrbitControls | null = null
    let splats: GaussianSplat | null = null
    const abort = new AbortController()
    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 1000)
    camera.up.set(0, 0, 1)
    // A few pictures per request: the order of the splats is worked out on the graphics chip first.
    const redraw = () => { pending = 3 }
    const resize = () => {
      if (!renderer) return
      const width = Math.max(1, host.clientWidth)
      const height = Math.max(1, host.clientHeight)
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      redraw()
    }
    const resizeObserver = new ResizeObserver(resize)
    const visibility = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; redraw() })

    const load = async () => {
      setState('loading')
      try {
        const reportOf = (path: string) => read(api.runArtifact(runId, path), abort.signal).then((response) => response.json())
        const [buffer, poses, cloud] = await Promise.all([
          read(`${api.runArtifact(runId, file)}?v=${version}`, abort.signal).then((response) => response.arrayBuffer()),
          reportOf('reconstruction/reconstruction_report.json') as Promise<PoseReport>,
          reportOf('pointcloud/pointcloud_report.json') as Promise<{ coordinate_transform_4x4?: number[][] }>,
        ])
        const values = cloud.coordinate_transform_4x4?.flat() ?? []
        const toModel = values.length === 16 ? new THREE.Matrix4().fromArray(values).transpose() : new THREE.Matrix4()
        if (disposed) return
        renderer = new THREE.WebGPURenderer({ antialias: false })
        await renderer.init()
        if (disposed) { renderer.dispose(); return }
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
        // Splat colours were learned from the photos as they are on screen, so they are shown without conversion.
        renderer.outputColorSpace = THREE.LinearSRGBColorSpace
        renderer.setClearColor(new THREE.Color().setRGB(12 / 255, 17 / 255, 32 / 255), 1)
        host.prepend(renderer.domElement)
        splats = new GaussianSplat(new GaussianSplatPLYLoader().parse(buffer), { antialiased: false })
        splats.frustumCulled = false
        splats.applyMatrix4(toModel)
        scene.add(splats)

        controls = new OrbitControls(camera, renderer.domElement)
        controls.enableDamping = true
        controls.dampingFactor = 0.075
        controls.screenSpacePanning = true
        controls.minDistance = 0.02
        controls.enableZoom = false  // Leaves the wheel to the page until the view has been clicked.
        controls.addEventListener('change', redraw)
        const canvas = renderer.domElement
        canvas.addEventListener('pointerdown', () => { if (controls) controls.enableZoom = true })
        canvas.addEventListener('pointerleave', (event) => { if (controls && event.pointerType === 'mouse' && event.buttons === 0) controls.enableZoom = false })

        const view = openingView(poses, toModel) ?? { position: new THREE.Vector3(1, -1.3, 0.9), target: new THREE.Vector3(), fov: 50, aspect: 1.5, limits: turnLimits([], new THREE.Vector3()) }
        const reset = () => {
          if (!controls) return
          // A tall phone screen would cut off the sides of the photo, so it gets a wider view.
          const widen = Math.max(1, 0.85 * view.aspect / camera.aspect)
          camera.fov = Math.min(95, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(view.fov / 2)) * widen)))
          camera.position.copy(view.position)
          controls.target.copy(view.target)
          Object.assign(controls, view.limits)
          const reach = view.position.distanceTo(view.target)
          camera.near = reach / 200
          camera.far = reach * 200
          camera.updateProjectionMatrix()
          controls.update()
          redraw()
        }
        resetRef.current = reset
        setLimited(Number.isFinite(view.limits.minAzimuthAngle))
        resize()
        reset()
        resizeObserver.observe(host)
        visibility.observe(host)
        const render = () => {
          if (disposed || !renderer || !controls) return
          frameId = window.requestAnimationFrame(render)
          if (!onScreen) return
          controls.update()
          if (pending > 0) { pending -= 1; renderer.render(scene, camera) }
        }
        frameId = window.requestAnimationFrame(render)
        setState('ready')
      } catch (error) {
        if (disposed) return
        setState('error')
        setMessage(error instanceof Error ? error.message : 'The realistic view could not be shown.')
      }
    }

    queueMicrotask(() => { if (!disposed) void load() })
    return () => {
      disposed = true
      abort.abort()
      window.cancelAnimationFrame(frameId)
      resizeObserver.disconnect()
      visibility.disconnect()
      controls?.dispose()
      resetRef.current = null
      splats?.dispose()
      renderer?.domElement.remove()
      renderer?.dispose()
    }
  }, [runId, file, version])

  useEffect(() => { if (resetToken !== 0) resetRef.current?.() }, [resetToken])

  return <div className={`viewer-stage viewer-${state}`} ref={hostRef}>
    {state === 'ready' && <div className="viewer-overlay viewer-overlay-top"><span className="viewer-chip viewer-count">{splatCount.toLocaleString()} splats</span><span className="viewer-chip viewer-count">For looking only. Physics uses the mesh.</span></div>}
    {state !== 'ready' && <div className="viewer-message">
      <span className={`viewer-message-icon ${state}`}>{state === 'loading' ? <span className="spinner" /> : <span className="viewer-empty-glyph">◈</span>}</span>
      <strong>{state === 'loading' ? 'Loading the realistic view' : 'Preview unavailable'}</strong>
      {state === 'error' && <span>{message}</span>}
    </div>}
    <div className="viewer-help" style={{ padding: '7px 12px', borderRadius: 14, background: '#0a0d14c7' }}>{limited ? 'Drag to turn' : 'Drag to orbit'} <span>·</span> Click, then scroll to zoom <span>·</span> Right-drag to pan</div>
  </div>
}
