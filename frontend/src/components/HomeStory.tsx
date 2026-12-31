import { Suspense, lazy, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowDown, Pause, Play, Upload } from 'lucide-react'
import type { RunSummary } from '../api'
import { footageUrl } from '../scene/footage'

const SceneCanvas = lazy(() => import('./SceneCanvas'))

const CHAPTERS = ['The place', 'Photos', 'Points', 'Surface', 'Physics']
// Scroll distance between chapters, in viewport heights.
const STRIDE = 1.1

const count = (value: number | null | undefined) => (value == null ? null : value.toLocaleString('en-US'))

type Props = {
  run: RunSummary | null
  working: boolean
  onUpload: () => void
  onOpenModel: () => void
  /** The public showcase replaces the opening text and names the model the figures come from. */
  opening?: ReactNode
  factSource?: string
}

export default function HomeStory({ run, working, onUpload, onOpenModel, opening, factSource = 'in your latest run' }: Props) {
  const rootRef = useRef<HTMLElement | null>(null)
  // Scrolling moves the scene and the bars directly. React only renders again when the chapter changes.
  const progressRef = useRef(0)
  const sceneRef = useRef<((progress: number) => void) | null>(null)
  const barRefs = useRef<Array<HTMLElement | null>>([])
  const [active, setActive] = useState(0)
  const [ready, setReady] = useState(false)
  const [available, setAvailable] = useState(true)
  const [paused, setPaused] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)

  useLayoutEffect(() => {
    let queued = 0
    const measure = () => {
      queued = 0
      const root = rootRef.current
      if (!root) return
      const travelled = -root.getBoundingClientRect().top / (window.innerHeight * STRIDE)
      const progress = Math.min(CHAPTERS.length - 1, Math.max(0, travelled))
      barRefs.current.forEach((bar, index) => { if (bar) bar.style.transform = `scaleX(${Math.min(1, Math.max(0, progress - index + 1))})` })
      if (progress !== progressRef.current) sceneRef.current?.(progress)
      progressRef.current = progress
      setActive(Math.round(progress))
    }
    const onScroll = () => { if (!queued) queued = requestAnimationFrame(measure) }
    measure()
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      cancelAnimationFrame(queued)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [])

  const goTo = (index: number) => {
    const root = rootRef.current
    if (!root) return
    const top = window.scrollY + root.getBoundingClientRect().top + index * STRIDE * window.innerHeight
    window.scrollTo({ top, behavior: paused ? 'auto' : 'smooth' })
  }

  const placed = run?.registered_images ?? null
  const supplied = placed && run?.registration_rate ? Math.round(placed / run.registration_rate) : placed
  const points = count(run?.dense_point_count ?? run?.sparse_point_count)
  const chapters = [
    {
      title: 'It works out where you stood',
      body: 'Overlapping photos are matched to each other until every camera position is known.',
      fact: placed ? `${count(placed)} of ${count(supplied)} photos placed` : null,
    },
    {
      title: 'Every match becomes a point in space',
      body: 'Whatever two or more photos agree on is measured and kept, in its own colour.',
      fact: points ? `${points} points measured` : null,
    },
    {
      title: 'Points close into a surface',
      body: 'The cloud is wrapped in a mesh you can turn, inspect and download.',
      fact: run?.mesh_faces ? `${count(run.mesh_faces)} faces on ${count(run.mesh_vertices)} vertices` : null,
    },
    {
      title: 'Then things can land on it',
      body: 'Collision shapes are built from the mesh, and MuJoCo drops a test ball to check that the physics runs.',
      fact: run?.simulation_passed ? `Ran ${count(run.simulation_steps)} physics steps` : null,
    },
  ]
  const still = paused || working

  return (
    <section className="story" ref={rootRef} style={{ height: `${(1 + (CHAPTERS.length - 1) * STRIDE) * 100}vh` }} aria-label="How Real2Sim works">
      <div className={`story-stage ${ready ? 'is-ready' : ''}`}>
        {available && <Suspense fallback={null}>
          <SceneCanvas progressRef={progressRef} sceneRef={sceneRef} paused={still} onReady={() => setReady(true)} onUnavailable={() => { setAvailable(false); setReady(false) }} />
        </Suspense>}
        <div className="story-shade" />
        <div className="story-bar">
          <div className="story-steps" role="group" aria-label="Jump to a stage">
            {CHAPTERS.map((label, index) => (
              <button key={label} aria-current={active === index ? 'step' : undefined} onClick={() => goTo(index)}>
                <span>{label}</span><i><b ref={(bar) => { barRefs.current[index] = bar }} /></i>
              </button>
            ))}
          </div>
          {available && <div className="story-motion">
            {active === 0 && !still && !footageUrl && <span className="story-hint">Move the pointer over the city to scan it</span>}
            {working
              ? <span>Motion is off while your model builds</span>
              : <button onClick={() => setPaused((value) => !value)}>{paused ? <Play size={14} /> : <Pause size={14} />}{paused ? 'Play motion' : 'Pause motion'}</button>}
          </div>}
        </div>
      </div>
      <div className="story-chapter" style={{ top: 0 }}>
        <div className="story-copy">
          {opening ?? <>
            <h1>Turn photos into places you can simulate</h1>
            <p>Upload overlapping photos of an object or a site. Real2Sim rebuilds it in 3D and gets it ready for physics, all on this computer.</p>
            <div className="story-actions">
              <button className="button button-primary button-large" onClick={onUpload}><Upload size={17} /> Upload photos</button>
              {run && <button className="button button-glass button-large" onClick={onOpenModel}>See your latest model <ArrowDown size={17} /></button>}
            </div>
          </>}
        </div>
      </div>
      {chapters.map(({ title, body, fact }, index) => (
        <div className="story-chapter" key={title} style={{ top: `${(index + 1) * STRIDE * 100}vh` }}>
          <div className="story-copy">
            <h2>{title}</h2>
            <p>{body}</p>
            {fact && <p className="story-fact"><strong>{fact}</strong><span>{factSource}</span></p>}
          </div>
        </div>
      ))}
    </section>
  )
}
