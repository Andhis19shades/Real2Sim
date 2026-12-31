import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUpRight, RotateCcw } from 'lucide-react'
import type { PreviewMode } from '../components/ThreePreview'
import HomeStory from '../components/HomeStory'
import VehiclePhotos from '../components/VehiclePhotos'
import demoVideo from '../../../docs/video/real2sim-demo.mp4'
import demoPoster from './demo-poster.jpg'
import type { ShowcaseModel } from './api'
import { models } from './api'

const ThreePreview = lazy(() => import('../components/ThreePreview'))

const CODE = 'https://github.com/Andhis19shades/Real2Sim'
const VIEWS: Array<[PreviewMode, string]> = [['mesh', 'Mesh'], ['pointcloud', 'Points'], ['dense', 'Dense points'], ['collision', 'Collision'], ['cameras', 'Cameras']]
const STEPS: Array<[string, string, string]> = [
  ['Check the photos', 'Broken, blurry and near-duplicate photos are found first.', 'OpenCV, FFmpeg'],
  ['Find the cameras', 'Photos are matched to work out where each one was taken.', 'COLMAP'],
  ['Measure the surface', 'Overlapping photos are compared to get dense 3D points.', 'OpenMVS'],
  ['Build the mesh', 'The points are cleaned and wrapped in a surface.', 'Open3D'],
  ['Add the photos', 'The original photos are projected onto the mesh.', 'NumPy, OpenCV'],
  ['Prepare for physics', 'The mesh is split into simple collision shapes.', 'Blender, CoACD'],
  ['Test the physics', 'A test ball is dropped to check the simulation stays stable.', 'MuJoCo'],
]

const count = (value: number | null) => value === null ? '—' : value.toLocaleString('en-US')
const duration = (value: number | null) => value === null ? '—' : `${Math.floor(Math.round(value) / 60)}m ${Math.round(value) % 60}s`
const show = (id: string) => document.getElementById(id)?.scrollIntoView()

export default function Showcase() {
  const [list, setList] = useState<ShowcaseModel[]>([])
  const [failed, setFailed] = useState(false)
  const [chosen, setChosen] = useState('drone')
  const [view, setView] = useState<PreviewMode>('mesh')
  const [reset, setReset] = useState(0)
  const [near, setNear] = useState(false)
  const [solid, setSolid] = useState(false)
  const frameRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => { models().then(setList, () => setFailed(true)) }, [])

  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > 24)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // A model is several megabytes, so it is fetched only when the viewer is about to be seen.
  useEffect(() => {
    if (!frameRef.current) return
    const watcher = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      setNear(true)
      watcher.disconnect()
    }, { rootMargin: '100% 0px' })
    watcher.observe(frameRef.current)
    return () => watcher.disconnect()
  }, [])

  const drone = list.find((item) => item.run_id === 'drone') ?? null
  const model = list.find((item) => item.run_id === chosen) ?? null
  const facts: Array<[string, string]> = model ? [
    ['Photos placed', count(model.registered_images)],
    ['Dense points measured', count(model.dense_point_count)],
    ['Mesh faces', count(model.mesh_faces)],
    ['Build time', duration(model.duration_s)],
  ] : []

  return (
    <div className="app-shell showcase">
      <header className={`site-header over-scene ${solid ? 'is-solid' : ''}`}>
        <button className="wordmark" onClick={() => window.scrollTo({ top: 0 })} aria-label="Real2Sim, back to top">
          <svg viewBox="0 0 28 24" width="28" height="24" aria-hidden="true"><path d="M0 24V13h6v11zM8 24V8h2.6V4h1.6V0h1.6v4h1.6v4H18v16zM20 24V11l8-4v17z" fill="currentColor" /></svg>
          Real2Sim
        </button>
        <nav className="site-nav" aria-label="Main navigation">
          <button className="nav-link" onClick={() => show('model-viewer')}>3D models</button>
          <button className="nav-link" onClick={() => show('cars')}>Marked cars</button>
          <button className="nav-link" onClick={() => show('demo')}>Demo video</button>
          <button className="nav-link" onClick={() => show('how')}>How it works</button>
        </nav>
        <a className="button button-primary showcase-code" href={CODE} target="_blank" rel="noreferrer">Code on GitHub <ArrowUpRight size={15} /></a>
      </header>

      <main className="main-content is-home">
        <HomeStory run={drone} working={false} onUpload={() => undefined} onOpenModel={() => undefined} factSource="in the drone model below" opening={<>
          <h1>Turn photos into places you can simulate</h1>
          <p>Real2Sim rebuilds an object or a site in 3D from overlapping photos and gets it ready for physics. Here are two finished models to turn around in your browser.</p>
          <div className="story-actions">
            <button className="button button-primary button-large" onClick={() => show('model-viewer')}>See the 3D models <ArrowDown size={17} /></button>
            <button className="button button-glass button-large" onClick={() => show('demo')}>Watch the demo</button>
          </div>
          <p className="showcase-note">The city behind this text is an illustration, not a scan.</p>
        </>} />

        <div className="home-body">
          <section className="latest-model" id="model-viewer">
            <div className="section-heading"><div>
              <h2>{model?.dataset ?? 'Finished models'}</h2>
              <p>{failed ? 'The models could not load. Please reload the page.' : model ? <>Built by Real2Sim from <a href={model.source} target="_blank" rel="noreferrer">{model.source_name}</a>.</> : 'Loading the models.'}</p>
            </div>
              <div className="heading-actions" role="group" aria-label="Choose a model">{list.map((item) => <button key={item.run_id} className={`button ${item.run_id === chosen ? 'button-primary' : 'button-secondary'}`} aria-pressed={item.run_id === chosen} onClick={() => { setChosen(item.run_id); setView('mesh') }}>{item.run_id === 'drone' ? 'Neighbourhood' : 'Bananas'}</button>)}</div>
            </div>
            <div className="model-frame" ref={frameRef}>
              {near && model
                ? <Suspense fallback={<div className="viewer-stage" />}><ThreePreview runId={model.run_id} artifacts={model.available_artifacts} mode={view} resetToken={reset} /></Suspense>
                : <div className="viewer-stage" />}
              <div className="viewer-toolbar">
                <div className="viewer-tabs" role="tablist" aria-label="What to show">
                  {VIEWS.map(([mode, label]) => <button key={mode} role="tab" aria-selected={view === mode} className={view === mode ? 'selected' : ''} onClick={() => setView(mode)}>{label}</button>)}
                </div>
                <button className="icon-button reset-view" aria-label="Reset 3D view" title="Reset view" onClick={() => setReset((value) => value + 1)}><RotateCcw size={16} /></button>
              </div>
            </div>
            {model && <dl className="model-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
            <p className="showcase-note">To load quickly, Dense points shows a sample of 400,000 points. The models have no real-world size set, and areas no photo saw have holes.</p>
          </section>

          <div id="cars">{drone && <VehiclePhotos runId={drone.run_id} />}</div>

          <section id="demo">
            <div className="section-heading"><div>
              <h2>The full app in 84 seconds</h2>
              <p>Uploading photos, building a model and running live physics need the app on your own computer. This recording shows all three. It has no sound.</p>
            </div></div>
            <video className="showcase-video" src={demoVideo} poster={demoPoster} controls muted playsInline preload="none" aria-label="Screen recording of Real2Sim building a banana model and dropping a test ball on it" />
          </section>

          <section id="how">
            <div className="section-heading"><div><h2>From photos to physics</h2><p>Every step runs on a laptop, without an NVIDIA graphics card.</p></div>
              <a className="button button-secondary" href={`${CODE}#readme`} target="_blank" rel="noreferrer">Results and limits <ArrowUpRight size={15} /></a></div>
            <ol className="showcase-steps">{STEPS.map(([title, detail, tools]) => <li key={title}><strong>{title}</strong><span>{detail}</span><small>{tools}</small></li>)}</ol>
          </section>
        </div>
      </main>
      <footer className="app-footer showcase-footer">
        <span>Photos: <a href="https://github.com/pierotofy/drone_dataset_sheffield_cross" target="_blank" rel="noreferrer">Sheffield Cross</a> (public domain) and <a href="https://github.com/pierotofy/dataset_banana" target="_blank" rel="noreferrer">bananas</a> (<a href="./banana-photos-LICENSE.txt" target="_blank" rel="noreferrer">MIT</a>), both by Piero Toffanin</span>
        <span>City footage: <a href="https://www.pexels.com/video/time-lapse-of-dubai-at-night-11284796/" target="_blank" rel="noreferrer">SK Movies &amp; Photos on Pexels</a></span>
      </footer>
    </div>
  )
}
