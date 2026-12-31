import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { groundAt, makeBuildings, makeGround } from './build'
import { HALF, UNKNOWN_HEIGHT, loadBuildings, loadGround, loadPicture, type Building, type Ground, type Place } from './data'

export type AreaView = 'all' | 'known' | 'ground'
export type AreaFacts = { buildings: number | null; known: number | null; estimated: number | null; relief: number | null; sharp: boolean | null; roads: boolean; credit: { text: string; link: string } | null }
type Props = { place: Place; view: AreaView; resetToken: number; onFacts: (facts: AreaFacts) => void }

const COLORS: Record<Building['source'], number> = { map: 0x7fafd8, estimate: 0x9cc4ae, unknown: 0xb3aba0 }

export default function AreaPreview({ place, view, resetToken, onFacts }: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef(view)
  const showRef = useRef<((view: AreaView) => void) | null>(null)
  const fitRef = useRef<(() => void) | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [message, setMessage] = useState('')
  const [missing, setMissing] = useState<string[]>([])
  const [estimating, setEstimating] = useState(false)
  const [kinds, setKinds] = useState<Array<Building['source']>>([])
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    setState('loading')
    setMissing([])
    setEstimating(false)
    const leaving = new AbortController()
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true })
    } catch {
      setState('error')
      setMessage('This browser cannot show 3D.')
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    host.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#0c1120')
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8a90a0, 1.7))
    const sun = new THREE.DirectionalLight(0xffffff, 1.9)
    sun.position.set(-0.7, -0.45, 1)
    scene.add(sun)
    const camera = new THREE.PerspectiveCamera(45, 1, 1, 12000)
    camera.up.set(0, 0, 1)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.075
    controls.screenSpacePanning = false
    controls.minDistance = 60
    controls.maxDistance = 3000
    controls.maxPolarAngle = THREE.MathUtils.degToRad(78)
    // Leave the wheel to the page until the viewer has been clicked, so scrolling past it works.
    controls.enableZoom = false
    const canvas = renderer.domElement
    canvas.addEventListener('pointerdown', () => { controls.enableZoom = true })
    canvas.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse' && event.buttons === 0) controls.enableZoom = false })

    // Draw only when something changed. Damping keeps asking for frames until the view settles.
    let frame = 0
    let terrain: Ground | null = null
    const redraw = () => {
      if (frame || leaving.signal.aborted) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        controls.update()
        // On hills the view could otherwise sink into the ground or a house.
        const lowest = groundAt(terrain, camera.position.x, camera.position.y) + 12
        if (camera.position.z < lowest) {
          camera.position.z = lowest
          camera.lookAt(controls.target)
        }
        renderer.render(scene, camera)
      })
    }
    controls.addEventListener('change', redraw)
    let middle = 0
    const fit = () => {
      // Aim a little in front of the middle, so the near edge stays above the buttons.
      controls.target.set(0, -0.18 * HALF, middle)
      const distance = 2.75 * HALF / Math.min(1, camera.aspect * 0.8)
      camera.position.set(0.35, -1, 0.95).setLength(distance).add(controls.target)
      controls.update()
      redraw()
    }
    fitRef.current = fit
    const resize = () => {
      const width = Math.max(1, host.clientWidth)
      const height = Math.max(1, host.clientHeight)
      renderer.setSize(width, height, false)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      redraw()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(host)
    resize()

    const load = async () => {
      const { signal } = leaving
      // The estimates take longest, so the area appears first and gets them when they arrive.
      const estimates = import('./heights').then(async (tools) => {
        const map = await tools.loadHeights(place, HALF, AbortSignal.any([signal, AbortSignal.timeout(45000)]))
        return (list: Building[]) => tools.estimateHeights(list, map)
      })
      estimates.catch(() => undefined)
      const [pictured, grounded, built] = await Promise.allSettled([loadPicture(place, signal), loadGround(place, signal), loadBuildings(place, signal)])
      if (signal.aborted) return
      const picture = pictured.status === 'fulfilled' ? pictured.value : null
      const ground = grounded.status === 'fulfilled' ? grounded.value : null
      terrain = ground
      const buildings = built.status === 'fulfilled' ? built.value : null
      if (!picture && !buildings?.length) throw new Error('The map services did not answer. Check your connection and try again.')
      let texture: THREE.CanvasTexture | null = null
      if (picture) {
        texture = new THREE.CanvasTexture(picture.canvas)
        texture.colorSpace = THREE.SRGBColorSpace
        texture.anisotropy = renderer.capabilities.getMaxAnisotropy()
      }
      scene.add(makeGround(ground, picture, texture))
      middle = groundAt(ground, 0, 0)
      const pin = new THREE.Group()
      const pinColor = new THREE.MeshBasicMaterial({ color: 0xf2aa40, toneMapped: false })
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 45, 8), pinColor)
      pole.rotation.x = Math.PI / 2
      pole.position.z = 22.5
      const head = new THREE.Mesh(new THREE.SphereGeometry(6, 20, 14), pinColor)
      head.position.z = 48
      pin.add(pole, head)
      pin.position.z = middle
      scene.add(pin)
      showRef.current = (next) => {
        blocks.forEach((group, source) => { group.visible = next === 'all' || (next === 'known' && source === 'map') })
        redraw()
      }
      const blocks = new Map<Building['source'], THREE.Group>()
      const draw = (list: Building[]) => {
        blocks.forEach((group) => {
          scene.remove(group)
          group.traverse((child) => {
            if (!(child instanceof THREE.Mesh)) return
            child.geometry.dispose()
            ;(child.material as THREE.Material).dispose()
          })
        })
        blocks.clear()
        for (const source of ['map', 'estimate', 'unknown'] as const) {
          const group = makeBuildings(list.filter((item) => item.source === source), ground, picture, texture, COLORS[source])
          blocks.set(source, group)
          scene.add(group)
        }
        setKinds((['map', 'estimate', 'unknown'] as const).filter((source) => list.some((item) => item.source === source)))
        showRef.current?.(viewRef.current)
      }
      draw(buildings ?? [])
      fit()
      const unique = (list: Building[], source?: Building['source']) => new Set(list.filter((item) => !source || item.source === source).map((item) => item.id)).size
      const facts = (list: Building[] | null, estimated: number | null) => onFacts({
        buildings: list && unique(list),
        known: list && unique(list, 'map'),
        estimated,
        relief: ground && Math.max(...ground.heights) - Math.min(...ground.heights),
        sharp: picture && picture.sharp,
        roads: picture?.roads ?? false,
        credit: picture && { text: picture.credit, link: picture.link },
      })
      facts(buildings, null)
      setMissing([
        !picture && 'The satellite picture did not load.',
        !ground && 'The ground height did not load, so the ground is drawn flat.',
        !buildings && 'The buildings did not load.',
        buildings?.length === 0 && 'The building map has nothing here.',
      ].filter((item): item is string => Boolean(item)))
      setState('ready')
      if (!buildings?.some((item) => item.source === 'unknown')) return
      setEstimating(true)
      const estimate = await estimates.catch(() => null)
      if (signal.aborted) return
      const improved = estimate ? estimate(buildings) : buildings
      if (estimate) draw(improved)
      facts(improved, unique(improved, 'estimate'))
      setEstimating(false)
    }
    load().catch((error: unknown) => {
      if (leaving.signal.aborted) return
      setState('error')
      setMessage(error instanceof Error ? error.message : 'This area could not be built.')
    })

    return () => {
      leaving.abort()
      window.cancelAnimationFrame(frame)
      observer.disconnect()
      controls.dispose()
      showRef.current = null
      fitRef.current = null
      scene.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return
        child.geometry.dispose()
        ;(child.material as THREE.MeshBasicMaterial).map?.dispose()
        ;(child.material as THREE.Material).dispose()
      })
      renderer.dispose()
      canvas.remove()
    }
  }, [place, attempt, onFacts])

  useEffect(() => {
    viewRef.current = view
    showRef.current?.(view)
  }, [view])

  useEffect(() => {
    if (resetToken > 0) fitRef.current?.()
  }, [resetToken])

  return (
    <div className={`viewer-stage viewer-${state}`} ref={hostRef}>
      <div className="viewer-overlay viewer-overlay-top area-overlay">
        <span className="viewer-chip">Made from map data, not a drone scan</span>
        {state === 'ready' && kinds.filter((source) => view === 'all' || (view === 'known' && source === 'map')).map((source) => <span className="viewer-chip area-key" key={source}>
          <i style={{ background: `#${COLORS[source].toString(16)}` }} />{source === 'map' ? 'Height from map data' : source === 'estimate' ? 'Height estimated from satellite' : `Height unknown, drawn at ${UNKNOWN_HEIGHT} m`}
        </span>)}
        {state === 'ready' && estimating && <span className="viewer-chip area-key" role="status"><span className="spinner small" />Estimating heights</span>}
        {missing.map((item) => <span className="viewer-chip area-missing" role="note" key={item}>{item}</span>)}
      </div>
      {state !== 'ready' && (
        <div className="viewer-message" role="status">
          <span className={`viewer-message-icon ${state}`}>{state === 'loading' ? <span className="spinner" /> : <span className="viewer-empty-glyph">◈</span>}</span>
          <strong>{state === 'loading' ? 'Building your area' : 'Your area could not be built'}</strong>
          <span>{state === 'loading' ? 'Loading the satellite picture, ground height and buildings' : message}</span>
          {state === 'error' && <button className="button button-secondary area-retry" onClick={() => setAttempt((value) => value + 1)}>Try again</button>}
        </div>
      )}
      <div className="viewer-help">Drag to orbit <span>·</span> Click, then scroll to zoom <span>·</span> Right-drag to pan</div>
    </div>
  )
}
