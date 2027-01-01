import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, AlertCircle, ArrowDownRight, ArrowRight, Box, Boxes, Camera, Check,
  ChevronDown, ChevronRight, CircleHelp, Clock3, Cloud, Database, Download,
  FileJson2, FileText, Gauge, Layers3,
  Menu, Play, Plus, RefreshCw, RotateCcw,
  ScanSearch, Search, Settings2, ShieldCheck, Sparkles,
  TerminalSquare, TriangleAlert, Upload, Workflow, X, Zap,
} from 'lucide-react'
import type { DashboardData, DroneDetail, HealthData, LiveSimulationState, PipelineStage, RunDetails, RunSummary } from './api'
import { api, prettyStage } from './api'
import type { PreviewMode } from './components/ThreePreview'
import HomeStory from './components/HomeStory'
import { RealSizePanel, formatLength, useRealScale } from './components/RealSize'
import type { ModelPoint } from './components/RealSize'
import VehiclePhotos from './components/VehiclePhotos'

const RealisticView = lazy(() => import('./components/RealisticView'))
const ThreePreview = lazy(() => import('./components/ThreePreview'))

type ViewMode = PreviewMode | 'realistic'
type PageId = 'overview' | 'projects' | 'datasets' | 'calibration' | 'sfm' | 'dense' | 'geometry' | 'simulation' | 'drone' | 'runs' | 'logs' | 'settings'

const pageInfo: Record<PageId, { title: string; subtitle: string }> = {
  overview: { title: 'Overview', subtitle: 'Monitor your reconstruction and simulation workflows.' },
  projects: { title: 'Projects', subtitle: 'Browse the reconstruction runs recorded by this backend.' },
  datasets: { title: 'Dataset manager', subtitle: 'Inspect image integrity and dataset validation from a real run.' },
  calibration: { title: 'Camera calibration', subtitle: 'Review supplied intrinsics and registered camera poses.' },
  sfm: { title: 'COLMAP / SfM', subtitle: 'Inspect sparse reconstruction, registration and reprojection diagnostics.' },
  dense: { title: 'Dense reconstruction', subtitle: 'Review OpenMVS output and dense point cloud artifacts.' },
  geometry: { title: 'Geometry processing', subtitle: 'Inspect mesh statistics and collision decomposition.' },
  simulation: { title: 'Simulation lab', subtitle: 'Drop a test ball on the model and run a fresh physics check.' },
  drone: { title: 'Drone vision lab', subtitle: 'Run the separate VisDrone detector and inspect its saved results.' },
  runs: { title: 'Runs & reports', subtitle: 'Open manifests, artifacts, metrics and downloadable reports.' },
  logs: { title: 'Logs', subtitle: 'Read structured execution records from a selected pipeline run.' },
  settings: { title: 'Settings', subtitle: 'Review the active backend defaults and local dependency versions.' },
}

type NavItem = { id: PageId; label: string; detail: string; icon: typeof Database }

const navGroups: Array<{ id: PageId; label: string } | { label: string; items: NavItem[] }> = [
  { id: 'projects', label: 'Projects' },
  { label: 'Pipeline', items: [
    { id: 'datasets', label: 'Dataset manager', detail: 'Image checks and duplicates', icon: Database },
    { id: 'calibration', label: 'Camera calibration', detail: 'Lens values and camera poses', icon: Camera },
    { id: 'sfm', label: 'COLMAP / SfM', detail: 'Camera matching and sparse points', icon: Workflow },
    { id: 'dense', label: 'Dense reconstruction', detail: 'OpenMVS point cloud', icon: Layers3 },
    { id: 'geometry', label: 'Geometry', detail: 'Mesh and collision shapes', icon: Boxes },
  ] },
  { id: 'simulation', label: 'Simulation' },
  { id: 'drone', label: 'Drone vision' },
  { label: 'Runs', items: [
    { id: 'runs', label: 'Runs and reports', detail: 'History, metrics and downloads', icon: Clock3 },
    { id: 'logs', label: 'Logs', detail: 'What each stage recorded', icon: TerminalSquare },
  ] },
]

const pipelineStages = [
  { key: 'input_validation_and_preprocessing', title: 'Dataset input', detail: 'Integrity · metadata · quality' },
  { key: 'camera_registration_and_sparse_sfm', title: 'COLMAP / SfM', detail: 'Matching · poses · sparse cloud' },
  { key: 'dense_mvs', title: 'OpenMVS', detail: 'Dense multi-view stereo' },
  { key: 'point_cloud_processing', title: 'Open3D', detail: 'Filter · align · normalize' },
  { key: 'blender_headless_geometry_processing', title: 'Blender', detail: 'Mesh processing · export' },
  { key: 'collision_geometry_generation', title: 'CoACD', detail: 'Collision decomposition' },
  { key: 'mujoco_physics_validation', title: 'MuJoCo', detail: 'Load · contact · stability' },
]

function routeFromHash(): PageId {
  const value = window.location.hash.replace(/^#\/?/, '') as PageId
  return value in pageInfo ? value : 'overview'
}

function formatNumber(value: number | null | undefined, digits = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(value)
}

function formatDuration(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  if (value < 1) return `${Math.round(value * 1000)} ms`
  const minutes = Math.floor(value / 60)
  const seconds = Math.round(value % 60)
  return minutes ? `${minutes}m ${seconds}s` : `${value.toFixed(1)}s`
}

function formatTime(epoch: number | null | undefined): string {
  if (epoch === null || epoch === undefined) return 'Time unavailable'
  return new Date(epoch * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function timeAgo(epoch: number | null | undefined): string {
  if (epoch === null || epoch === undefined) return '—'
  const seconds = Math.max(0, (Date.now() - epoch * 1000) / 1000)
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} hr ago`
  return `${Math.floor(seconds / 86400)} days ago`
}

function stateClass(status: string | boolean | null | undefined): string {
  if (status === true || status === 'succeeded' || status === 'completed' || status === 'ok' || status === 'passed') return 'success'
  if (status === 'running' || status === 'queued') return 'running'
  if (status === 'failed' || status === false || status === 'error') return 'error'
  if (status === 'interrupted') return 'interrupted'
  if (status === 'skipped') return 'skipped'
  return 'pending'
}

function StatusPill({ status, label }: { status: string | boolean | null | undefined; label?: string }) {
  const text = label ?? (typeof status === 'boolean' ? (status ? 'Available' : 'Unavailable') : status ?? 'Unknown')
  return <span className={`status-pill ${stateClass(status)}`}><span className="status-dot" />{text}</span>
}

function App() {
  const [page, setPage] = useState<PageId>(routeFromHash)
  const [dashboard, setDashboard] = useState<DashboardData | null>(null)
  const [health, setHealth] = useState<HealthData | null>(null)
  const [drone, setDrone] = useState<DroneDetail | { available: false; reason: string } | null>(null)
  const [dashboardError, setDashboardError] = useState<string | null>(null)
  const [healthError, setHealthError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  // The model in the home page viewer. Null follows the latest run.
  const [viewedRunId, setViewedRunId] = useState<string | null>(null)
  const [modelJump, setModelJump] = useState(0)
  const [runDetails, setRunDetails] = useState<RunDetails | null>(null)
  const [runError, setRunError] = useState<string | null>(null)
  // A job that is queued or has just started has no files to read yet.
  const [waitingRunId, setWaitingRunId] = useState<string | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [createMode, setCreateMode] = useState<'new' | 'run'>('new')
  const [activeJobId, setActiveJobId] = useState<string | null>(null)
  const [jobStatus, setJobStatus] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [menu, setMenu] = useState<string | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const activeJobRef = useRef<string | null>(null)
  activeJobRef.current = activeJobId
  const navRef = useRef<HTMLElement | null>(null)
  const toolsRef = useRef<HTMLDivElement | null>(null)
  const [previewMode, setPreviewMode] = useState<ViewMode>('mesh')
  const [previewReset, setPreviewReset] = useState(0)
  const [simulationResult, setSimulationResult] = useState<{ runId: string; result: Record<string, any> } | null>(null)
  const [simulationBusy, setSimulationBusy] = useState(false)
  const [logRecords, setLogRecords] = useState<Array<Record<string, unknown>> | null>(null)

  const refresh = useCallback(async () => {
    const [dashboardResponse, healthResponse, droneResponse] = await Promise.allSettled([
      api.dashboard(), api.health(), api.latestDrone(),
    ])
    if (dashboardResponse.status === 'fulfilled') {
      setDashboard(dashboardResponse.value)
      setDashboardError(null)
      setSelectedRunId((current) => current ?? dashboardResponse.value.latest_run?.run_id ?? null)
    } else {
      setDashboardError(dashboardResponse.reason instanceof Error ? dashboardResponse.reason.message : 'Backend dashboard data unavailable')
    }
    if (healthResponse.status === 'fulfilled') {
      setHealth(healthResponse.value)
      setHealthError(null)
    } else {
      setHealthError(healthResponse.reason instanceof Error ? healthResponse.reason.message : 'Backend health data unavailable')
    }
    if (droneResponse.status === 'fulfilled') setDrone(droneResponse.value)
    setLoading(false)
  }, [])

  useEffect(() => {
    const handleHash = () => setPage(routeFromHash())
    window.addEventListener('hashchange', handleHash)
    void refresh()
    const timer = window.setInterval(() => void refresh(), 15000)
    return () => {
      window.removeEventListener('hashchange', handleHash)
      window.clearInterval(timer)
    }
  }, [refresh])

  useEffect(() => {
    if (!selectedRunId) {
      setRunDetails(null)
      return
    }
    let active = true
    const id = selectedRunId
    setRunError(null)
    api.run(id).then((value) => {
      if (!active) return
      setRunDetails(value)
      setWaitingRunId(null)
    }).catch(async (error: unknown) => {
      if (!active) return
      if ((error as { status?: number }).status === 404) {
        // Only a queued or running job counts here: finished jobs stay listed after their run is deleted.
        const job = id === activeJobRef.current ? null : await api.jobStatus(id).catch((reason: { status?: number }) => ({ status: reason.status === 404 ? 'none' : 'unknown' }))
        if (!active) return
        if (id === activeJobRef.current || job?.status === 'queued' || job?.status === 'running') {
          setRunDetails((current) => current?.run.run_id === id ? current : null)
          setWaitingRunId(id)
          return
        }
        // If the job check itself failed, show the error and try again on the next refresh.
        const fresh = job?.status === 'unknown' ? null : await api.dashboard().catch(() => null)
        if (!active) return
        if (fresh && fresh.latest_run?.run_id !== id) {
          setRunDetails(null)
          setViewedRunId((current) => current === id ? null : current)
          setSelectedRunId((current) => current === id ? fresh.latest_run?.run_id ?? null : current)
          setDashboard(fresh)
          setToast(fresh.latest_run ? 'That run was deleted. Showing the latest one.' : 'That run was deleted.')
          return
        }
      }
      setWaitingRunId(null)
      // Never leave another run's details beside this run's error.
      setRunDetails((current) => current?.run.run_id === id ? current : null)
      setRunError(error instanceof Error ? error.message : 'Run details unavailable')
    })
    return () => { active = false }
  }, [selectedRunId, dashboard?.generated_at_utc])

  useEffect(() => {
    if (page !== 'logs' || !selectedRunId) return
    let active = true
    api.logs(selectedRunId).then((result) => {
      if (active) setLogRecords(result.logs)
    }).catch(() => {
      if (active) setLogRecords([])
    })
    return () => { active = false }
  }, [page, selectedRunId])

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 4200)
    return () => window.clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    if (!activeJobId) return
    let active = true
    let busy = false
    let failures = 0
    const poll = async () => {
      if (busy) return
      busy = true
      try {
        const current = await api.jobStatus(activeJobId)
        if (!active) return
        failures = 0
        setJobStatus(current.status)
        if (current.status === 'succeeded' || current.status === 'failed' || current.status === 'interrupted') {
          setActiveJobId(null)
          setToast(current.status === 'succeeded' ? 'Pipeline finished. Results are ready.' : current.error ?? 'Pipeline failed. Open the run log for details.')
          await refresh()
          setSelectedRunId(activeJobId)
          setViewedRunId(null)
        }
      } catch (error) {
        failures += 1
        // One missed check says nothing about the job, so keep asking.
        if (active && ((error as { status?: number }).status === 404 || failures >= 5)) {
          setActiveJobId(null)
          setToast(error instanceof Error ? error.message : 'Could not read pipeline status')
        }
      } finally {
        busy = false
      }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 1800)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [activeJobId, refresh])

  const navigate = (target: PageId) => {
    setPage(target)
    window.location.hash = `/${target}`
    window.scrollTo({ top: 0 })
    setMenu(null)
    setSidebarOpen(false)
  }

  useEffect(() => {
    document.title = page === 'overview' ? 'Real2Sim' : `${pageInfo[page].title} · Real2Sim`
  }, [page])

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    if (!menu && !sidebarOpen) return
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node
      if (!navRef.current?.contains(target) && !toolsRef.current?.contains(target)) setMenu(null)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setMenu(null); setSidebarOpen(false) }
    }
    window.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu, sidebarOpen])

  /** Shows a run in the full 3D viewer. Runs that stopped before making a mesh open their report instead. */
  const openModel = (id: string) => {
    setSelectedRunId(id)
    const run = dashboard?.recent_runs.find((item) => item.run_id === id) ?? (runDetails?.run.run_id === id ? runDetails.run : null)
    if (run && !run.mesh_vertices) { navigate('runs'); return }
    setViewedRunId(id === dashboard?.latest_run?.run_id ? null : id)
    setPreviewMode('mesh')
    navigate('overview')
    setModelJump((value) => value + 1)
  }

  useEffect(() => {
    if (modelJump) document.getElementById('model-viewer')?.scrollIntoView()
  }, [modelJump])

  const openCreate = (mode: 'new' | 'run') => {
    setCreateMode(mode)
    setShowCreate(true)
  }

  const submitPipeline = async (files: File[]) => {
    const config = await api.defaultConfig()
    const job = await api.createJob(files)
    setJobStatus('uploaded')
    await api.startJob(job.job_id, config)
    setActiveJobId(job.job_id)
    setJobStatus('queued')
    setSelectedRunId(job.job_id)
    setShowCreate(false)
    navigate('runs')
    setToast(`Pipeline queued for ${files.length} input file${files.length === 1 ? '' : 's'}.`)
  }

  const restartRun = async (runId: string) => {
    try {
      await api.restartJob(runId)
      setActiveJobId(runId)
      setJobStatus('queued')
      setToast('Run restarted from your uploaded files.')
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'The run could not be restarted.')
    }
    await refresh()
  }

  const onDroneUpdate = (detail: DroneDetail) => {
    setDrone(detail)
    setToast(`${detail.manifest.predictions?.count ?? detail.predictions?.detections.length ?? 0} detections saved in ${detail.run_id}.`)
  }

  const currentRun = useMemo(() => {
    if (!selectedRunId) return dashboard?.latest_run ?? null
    if (runDetails?.run.run_id === selectedRunId) return runDetails.run
    return dashboard?.recent_runs.find((run) => run.run_id === selectedRunId) ?? null
  }, [runDetails, dashboard, selectedRunId])
  const selectedArtifacts = useMemo(() => (
    runDetails && runDetails.run.run_id === selectedRunId && runDetails.manifest?.artifacts
      ? Object.keys(runDetails.manifest.artifacts) as string[]
      : []
  ), [runDetails, selectedRunId])
  const viewed = (viewedRunId && (dashboard?.recent_runs.find((run) => run.run_id === viewedRunId) ?? (runDetails?.run.run_id === viewedRunId ? runDetails.run : null))) || dashboard?.latest_run || null
  const viewedArtifacts = useMemo(() => (
    runDetails && runDetails.run.run_id === viewed?.run_id && runDetails.manifest?.artifacts
      ? Object.keys(runDetails.manifest.artifacts) as string[]
      : viewed?.available_artifacts ?? []
  ), [runDetails, viewed?.run_id, viewed?.available_artifacts.join('\0')])
  const connection = health?.dependencies.backend_api
  const latest = dashboard?.latest_run ?? null

  return (
    <div className="app-shell">
      <header className={`site-header ${page === 'overview' ? 'over-scene' : ''} ${scrolled || sidebarOpen ? 'is-solid' : ''}`}>
        <button className="wordmark" onClick={() => navigate('overview')} aria-label="Real2Sim home">
          <svg viewBox="0 0 28 24" width="28" height="24" aria-hidden="true"><path d="M0 24V13h6v11zM8 24V8h2.6V4h1.6V0h1.6v4h1.6v4H18v16zM20 24V11l8-4v17z" fill="currentColor" /></svg>
          Real2Sim
        </button>
        <nav className={`site-nav ${sidebarOpen ? 'is-open' : ''}`} aria-label="Main navigation" ref={navRef}>
          {navGroups.map((group) => 'items' in group ? (
            <div className="nav-group" key={group.label}>
              <button className={`nav-link ${group.items.some((item) => item.id === page) ? 'active' : ''}`} aria-expanded={menu === group.label} onClick={() => setMenu(menu === group.label ? null : group.label)}>{group.label}<ChevronDown size={14} /></button>
              <div className={`nav-menu ${menu === group.label ? 'is-open' : ''}`}>
                {group.items.map(({ id, label, detail, icon: Icon }) => <button key={id} className={page === id ? 'active' : ''} onClick={() => navigate(id)}><Icon size={18} strokeWidth={1.7} /><span><strong>{label}</strong><small>{detail}</small></span></button>)}
              </div>
            </div>
          ) : <button key={group.id} className={`nav-link ${page === group.id ? 'active' : ''}`} aria-current={page === group.id ? 'page' : undefined} onClick={() => navigate(group.id)}>{group.label}</button>)}
          <button className={`nav-link nav-mobile ${page === 'settings' ? 'active' : ''}`} onClick={() => navigate('settings')}>Settings</button>
        </nav>
        <div className="header-tools" ref={toolsRef}>
          <div className="topbar-menu-wrap run-picker">
            <button className="run-picker-button" aria-expanded={menu === 'project'} onClick={() => setMenu(menu === 'project' ? null : 'project')}>
              <span className={`status-dot ${activeJobId ? 'is-running status-dot-pulse' : healthError ? 'is-error' : connection?.available ? 'is-ok' : ''}`} />
              <span className="run-picker-name">{activeJobId ? `Pipeline ${jobStatus ?? 'starting'}` : healthError ? 'Backend offline' : currentRun?.dataset ?? 'No run yet'}</span><ChevronDown size={14} />
            </button>
            {menu === 'project' && <div className="top-popover run-popover">
              <div className="popover-title"><strong>Choose a run</strong><span>The 3D viewer and the pages under Pipeline and Simulation show the run you pick.</span></div>
              {dashboard?.recent_runs.slice(0, 6).map((run) => <button key={run.run_id} className={run.run_id === selectedRunId ? 'active' : ''} onClick={() => { if (page === 'overview' || page === 'projects') openModel(run.run_id); else setSelectedRunId(run.run_id); setMenu(null) }}><span>{run.dataset}<small>{formatTime(run.finished_at_epoch_s ?? run.started_at_epoch_s)}</small></span><StatusPill status={run.status} label={run.status} /></button>)}
              <p className="run-popover-foot">{healthError ? 'The backend is not responding.' : latest?.errors || latest?.warnings ? `Latest run: ${latest.errors} errors, ${latest.warnings} warnings.` : 'No errors or warnings on the latest run.'}</p>
            </div>}
          </div>
          <button className={`icon-button header-settings ${page === 'settings' ? 'selected' : ''}`} aria-label="Settings" title="Settings" onClick={() => navigate('settings')}><Settings2 size={18} /></button>
          <button className="button button-primary header-upload" onClick={() => openCreate('new')}><Upload size={15} /> Upload</button>
          <button className="icon-button mobile-menu" aria-label={sidebarOpen ? 'Close navigation' : 'Open navigation'} aria-expanded={sidebarOpen} onClick={() => setSidebarOpen(!sidebarOpen)}>{sidebarOpen ? <X size={20} /> : <Menu size={20} />}</button>
        </div>
      </header>

      <div className="main-shell">
        {dashboardError && <div className="connection-banner"><AlertCircle size={16} /><span>Dashboard data could not load: {dashboardError}</span><button onClick={() => void refresh()}><RefreshCw size={14} /> Retry</button></div>}
        {activeJobId && <div className="job-banner"><span className="status-dot status-dot-pulse" /><strong>Pipeline {jobStatus ?? 'starting'}</strong><span>Job {activeJobId.slice(0, 10)} is processing in the backend.</span><button onClick={() => navigate('runs')}>Open run <ArrowRight size={14} /></button></div>}

        <main className={`main-content ${page === 'overview' ? 'is-home' : ''}`} data-page={page}>
          {page === 'overview' && <OverviewPage dashboard={dashboard} health={health} latest={latest} run={viewed} artifacts={viewedArtifacts} loading={loading} working={Boolean(activeJobId)} onNew={() => openCreate('new')} onNavigate={navigate} onSelectRun={setSelectedRunId} onOpenModel={openModel} previewMode={previewMode} setPreviewMode={setPreviewMode} previewReset={previewReset} onResetPreview={() => setPreviewReset((value) => value + 1)} />}
          {page === 'projects' && <ProjectsPage dashboard={dashboard} loading={loading} onNew={() => openCreate('new')} onSelect={openModel} />}
          {page === 'datasets' && <DatasetPage runId={selectedRunId} run={currentRun} artifacts={selectedArtifacts} onNew={() => openCreate('new')} />}
          {page === 'calibration' && <CalibrationPage runId={selectedRunId} artifacts={selectedArtifacts} />}
          {page === 'sfm' && <SfMPage runId={selectedRunId} run={currentRun} artifacts={selectedArtifacts} />}
          {page === 'dense' && <DensePage runId={selectedRunId} run={currentRun} artifacts={selectedArtifacts} health={health} />}
          {page === 'geometry' && <GeometryPage runId={selectedRunId} run={currentRun} artifacts={selectedArtifacts} />}
          {page === 'simulation' && <SimulationPage runId={selectedRunId} run={currentRun} simulation={simulationResult?.runId === selectedRunId ? simulationResult?.result ?? null : null} busy={simulationBusy} onSimulate={async () => {
            if (!selectedRunId) return
            setSimulationBusy(true)
            setSimulationResult(null)
            try {
              const result = await api.simulate(selectedRunId)
              setSimulationResult({ runId: selectedRunId, result })
              setToast(`Physics check ${result.status ?? 'completed'}.`)
            } catch (error) {
              setToast(error instanceof Error ? error.message : 'The physics check could not start.')
            } finally { setSimulationBusy(false) }
          }} />}
          {page === 'drone' && <DronePage drone={drone} health={health} onUpdate={onDroneUpdate} onToast={setToast} />}
          {page === 'runs' && <RunsPage dashboard={dashboard} runDetails={runDetails} selectedRunId={selectedRunId} loading={loading || Boolean(selectedRunId && runDetails?.run.run_id !== selectedRunId && !runError)} waiting={Boolean(selectedRunId) && waitingRunId === selectedRunId} error={runError} onSelect={setSelectedRunId} onOpenModel={openModel} onNew={() => openCreate('run')} onRestart={restartRun} working={Boolean(activeJobId)} />}
          {page === 'logs' && <LogsPage run={currentRun} logs={logRecords} onRefresh={() => selectedRunId && api.logs(selectedRunId).then((result) => setLogRecords(result.logs))} />}
          {page === 'settings' && <SettingsPage health={health} healthError={healthError} />}
        </main>
        <footer className="app-footer"><span><span className={`health-light ${connection?.available ? 'on' : ''}`} />API {connection?.available ? 'connected' : 'disconnected'}</span><span>Everything stays on this computer</span><span>{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></footer>
      </div>
      {showCreate && <CreateRunModal mode={createMode} busy={Boolean(activeJobId)} onClose={() => setShowCreate(false)} onSubmit={submitPipeline} onToast={setToast} />}
      {toast && <div className="toast"><span className="toast-mark"><Check size={15} /></span>{toast}<button aria-label="Dismiss notification" onClick={() => setToast(null)}><X size={15} /></button></div>}
    </div>
  )
}

type OverviewProps = {
  dashboard: DashboardData | null
  health: HealthData | null
  run: RunSummary | null
  artifacts: string[]
  latest: RunSummary | null
  onOpenModel: (id: string) => void
  loading: boolean
  working: boolean
  onNew: () => void
  onNavigate: (page: PageId) => void
  onSelectRun: (runId: string) => void
  previewMode: ViewMode
  setPreviewMode: (mode: ViewMode) => void
  previewReset: number
  onResetPreview: () => void
}

function OverviewPage(props: OverviewProps) {
  const { dashboard, health, latest, run, artifacts, onOpenModel, loading, working, onNew, onNavigate, onSelectRun, previewMode, setPreviewMode, previewReset, onResetPreview } = props
  const stats = dashboard?.statistics
  const runs = dashboard?.recent_runs ?? []
  const { realScale, setRealScale } = useRealScale(run?.mesh_vertices ? run.run_id : null)
  const [measuring, setMeasuring] = useState(false)
  const [marks, setMarks] = useState<ModelPoint[]>([])
  const stopMeasuring = useCallback(() => { setMeasuring(false); setMarks([]) }, [])
  useEffect(() => stopMeasuring(), [run?.run_id, stopMeasuring])
  const showMode = (mode: ViewMode) => { stopMeasuring(); setPreviewMode(mode) }
  const addMark = (point: ModelPoint) => setMarks((current) => {
    if (current.length < 2) return [...current, point]
    const [first, second] = current.map((mark) => Math.hypot(...mark.map((value, axis) => value - point[axis])))
    return first < second ? [point, current[1]] : [current[0], point]
  })
  const facts: Array<[string, string]> = [
    ['Photos placed', formatNumber(run?.registered_images)],
    ['Points', formatNumber(run?.dense_point_count ?? run?.sparse_point_count)],
    ['Vertices', formatNumber(run?.mesh_vertices)],
    ['Build time', formatDuration(run?.duration_s)],
  ]
  return (
    <>
      <HomeStory run={latest} working={working} onUpload={onNew} onOpenModel={() => { if (latest) onOpenModel(latest.run_id) }} />
      <div className="home-body">
        <section className="latest-model" id="model-viewer">
          <div className="section-heading"><div><h2>{!run || run.run_id === latest?.run_id ? 'Your latest model' : 'Your model'}</h2><p>{run ? `${run.dataset}, ${run.status === 'succeeded' ? 'finished' : 'started'} ${formatTime(run.finished_at_epoch_s ?? run.started_at_epoch_s)}` : loading ? 'Reading your runs.' : 'Upload photos and the finished model appears here.'}</p></div>
            {run && <div className="heading-actions">{latest && run.run_id !== latest.run_id && <button className="button button-quiet" onClick={() => onOpenModel(latest.run_id)}>Show latest</button>}<button className="button button-secondary" onClick={() => { onSelectRun(run.run_id); onNavigate('runs') }}>Files and report <ArrowRight size={15} /></button></div>}</div>
          <div className="model-area"><div className="model-frame">
            <Suspense fallback={<div className="viewer-stage viewer-loading"><div className="viewer-message"><span className="spinner" /><strong>Loading the 3D viewer</strong></div></div>}>{previewMode === 'realistic' && run ? <RealisticView key={run.run_id} runId={run.run_id} resetToken={previewReset} /> : <ThreePreview runId={run?.run_id ?? null} artifacts={artifacts} mode={previewMode === 'realistic' ? 'mesh' : previewMode} resetToken={previewReset} onPickPoint={measuring ? addMark : undefined} marks={marks} />}</Suspense>
            <div className="viewer-toolbar">
              <div className="viewer-tabs" role="tablist" aria-label="What to show">
                {([
                  ['mesh', 'Mesh'], ['realistic', 'Realistic'], ['pointcloud', 'Points'], ['dense', 'Dense points'], ['collision', 'Collision'], ['cameras', 'Cameras'],
                ] as Array<[ViewMode, string]>).map(([mode, label]) => <button key={mode} role="tab" aria-selected={previewMode === mode} className={previewMode === mode ? 'selected' : ''} onClick={() => showMode(mode)}>{label}</button>)}
              </div>
              <button className="icon-button reset-view" aria-label="Reset 3D view" title="Reset view" onClick={onResetPreview}><RotateCcw size={16} /></button>
            </div>
          </div>
          {run && realScale !== undefined && <RealSizePanel key={run.run_id} runId={run.run_id} realScale={realScale} measuring={measuring} points={marks} onStart={() => { setPreviewMode('mesh'); setMarks([]); setMeasuring(true) }} onClear={() => setMarks([])} onClose={stopMeasuring} onSaved={(value) => { setRealScale(value); stopMeasuring() }} />}</div>
          {run && <dl className="model-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
        </section>

        {run && <VehiclePhotos key={run.run_id} runId={run.run_id} />}

        {runs.length > 0 && <section>
          <div className="section-heading"><div><h2>Everything you have scanned</h2><p>{stats ? `${formatNumber(stats.successful_reconstructions)} models from ${formatNumber(stats.processed_images)} photos.` : ''}</p></div><button className="button button-secondary" onClick={() => onNavigate('runs')}>All runs <ArrowRight size={15} /></button></div>
          <div className="scan-grid">{runs.slice(0, 6).map((item) => <RunCard key={item.run_id} run={item} onOpen={() => onOpenModel(item.run_id)} />)}</div>
        </section>}

        <div className="home-columns">
          <PipelineOverview run={latest} onOpen={() => { if (latest) onSelectRun(latest.run_id); onNavigate('runs') }} />
          <HealthPanel health={health} onOpen={() => onNavigate('settings')} />
        </div>
      </div>
    </>
  )
}

/** A photo the run was built from, so each card shows what was actually scanned. */
function coverPhoto(run: RunSummary): string | null {
  const photos = run.available_artifacts.filter((path) => path.startsWith('input/') && /\.(jpe?g|png)$/i.test(path))
  return photos.find((path) => path.includes('/images/')) ?? photos[0] ?? null
}

function RunCard({ run, onOpen }: { run: RunSummary; onOpen: () => void }) {
  const photo = coverPhoto(run)
  const [failed, setFailed] = useState(false)
  return <button className="scan-card" onClick={onOpen}>
    <span className="scan-photo">{photo && !failed ? <img src={api.runArtifact(run.run_id, photo)} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} /> : <Layers3 size={28} />}</span>
    {run.status !== 'succeeded' && <StatusPill status={run.status} label={run.status} />}
    <span className="scan-copy"><strong>{run.dataset}</strong><span>{formatNumber(run.registered_images)} photos, {formatNumber(run.mesh_vertices)} vertices</span><time>{timeAgo(run.finished_at_epoch_s ?? run.started_at_epoch_s)}</time></span>
  </button>
}

function PipelineOverview({ run, onOpen }: { run: RunSummary | null; onOpen: () => void }) {
  const resolveStage = (key: string): PipelineStage | undefined => run?.stages.find((stage) => stage.name === key)
  const completedCount = run?.stages.filter((stage) => stage.status === 'succeeded').length ?? 0
  const denseWasNotRun = Boolean(run && !resolveStage('dense_mvs') && run.dense_point_count == null)
  return <section className="pipeline-panel panel"><div className="pipeline-panel-head"><div><h2>Reconstruction flow</h2><p>{run ? `${completedCount} stages completed${denseWasNotRun ? ' · dense stage not run' : ''} on the latest run` : 'Stages will report status after a backend run is available.'}</p></div><button className="button button-quiet" onClick={onOpen}>View run <ArrowRight size={14} /></button></div>
    <div className="pipeline-rail">
      {pipelineStages.map((stage, index) => {
        const found = resolveStage(stage.key)
        const status = found?.status ?? (stage.key === 'dense_mvs' && denseWasNotRun ? 'skipped' : 'pending')
        return <div className={`pipeline-stage ${stateClass(status)}`} key={stage.key}>
          <div className="pipeline-step"><span className="pipeline-step-number">{status === 'succeeded' ? <Check size={13} /> : String(index + 1).padStart(2, '0')}</span><span className="pipeline-connector" /></div>
          <div className="pipeline-stage-copy"><strong>{stage.title}</strong><span>{stage.detail}</span><em>{status === 'succeeded' ? formatDuration(found?.duration_s) : status}</em></div>
        </div>
      })}
    </div>
  </section>
}

function HealthPanel({ health, onOpen }: { health: HealthData | null; onOpen: () => void }) {
  const cards = [
    ['Backend API', health?.dependencies.backend_api],
    ['COLMAP / SfM', health?.dependencies.colmap],
    ['OpenMVS', health?.dependencies.openmvs],
    ['Open3D', health?.dependencies.open3d],
    ['Blender', health?.dependencies.blender],
    ['MuJoCo', health?.dependencies.mujoco],
    ['Drone inference', health?.dependencies.drone_inference],
  ] as const
  return <section className="panel health-panel"><div className="panel-title-row"><div><h2>Local services</h2></div><button className="icon-button panel-action" aria-label="Open settings" onClick={onOpen}><ArrowDownRight size={16} /></button></div>
    <div className="health-list">{cards.map(([label, dependency]) => <div className="health-row" key={label}><span className="health-service-icon"><ServiceIcon label={label} /></span><span className="health-service-name">{label}</span><span className={`health-state ${dependency?.available ? 'up' : 'down'}`}><span className="health-light" />{dependency?.available ? 'Available' : health ? 'Unavailable' : 'Checking'}</span></div>)}</div>
    <div className="health-foot"><span>Probed from backend environment</span><button className="text-action compact" onClick={onOpen}>Details <ChevronRight size={14} /></button></div>
  </section>
}

function ServiceIcon({ label }: { label: string }) {
  const Icon = label.includes('Backend') ? Cloud : label.includes('COLMAP') ? Workflow : label === 'OpenMVS' ? Layers3 : label === 'Open3D' ? Box : label === 'Blender' ? Boxes : label === 'MuJoCo' ? Gauge : ScanSearch
  return <Icon size={14} />
}

function PageHeader({ title, subtitle, actions }: { title: string; subtitle: string; actions?: React.ReactNode }) {
  return <div className="page-heading"><div><h1>{title}</h1><p>{subtitle}</p></div>{actions && <div className="heading-actions">{actions}</div>}</div>
}

function EmptyState({ title, detail, compact = false }: { title: string; detail: string; compact?: boolean }) {
  return <div className={`empty-state ${compact ? 'compact' : ''}`}><div className="empty-glyph"><Layers3 size={19} /></div><strong>{title}</strong><span>{detail}</span></div>
}

function ProjectsPage({ dashboard, loading, onNew, onSelect }: { dashboard: DashboardData | null; loading: boolean; onNew: () => void; onSelect: (id: string) => void }) {
  const runs = dashboard?.recent_runs ?? []
  return <><PageHeader title="Projects" subtitle="Each upload becomes a run. Open one to see its model, files and report." actions={<button className="button button-primary" onClick={onNew}><Plus size={16} /> New Project</button>} />
    {loading && !dashboard ? <LoadingCard title="Reading run history" /> : runs.length ? <div className="scan-grid">{runs.map((run) => <RunCard key={run.run_id} run={run} onOpen={() => onSelect(run.run_id)} />)}</div> : <EmptyState title="No processing runs yet" detail="Upload a dataset to create the first backend run." />}
  </>
}

function useArtifactJson<T>(runId: string | null, artifacts: string[], path: string) {
  const [value, setValue] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!runId || !artifacts.includes(path)) {
      setValue(null)
      setError(null)
      setLoading(false)
      return
    }
    let active = true
    setLoading(true)
    fetch(api.runArtifact(runId, path)).then(async (response) => {
      if (!response.ok) throw new Error(`Artifact request failed (${response.status})`)
      return await response.json() as T
    }).then((result) => { if (active) { setValue(result); setError(null) } })
      .catch((reason: unknown) => { if (active) setError(reason instanceof Error ? reason.message : 'Artifact could not be read') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [runId, artifacts, path])
  return { value, error, loading }
}

function DatasetPage({ runId, run, artifacts, onNew }: { runId: string | null; run: RunSummary | null; artifacts: string[]; onNew: () => void }) {
  const input = useArtifactJson<Record<string, any>>(runId, artifacts, 'reports/input_report.json')
  const records = input.value?.image_records ?? []
  return <><PageHeader title="Dataset manager" subtitle="Integrity, image quality and camera metadata from the selected run." actions={<button className="button button-primary" onClick={onNew}><Upload size={15} /> Upload dataset</button>} />
    {!runId ? <EmptyState title="No dataset report" detail="Select a completed run or upload a new dataset to create a validation report." /> : <>
      <div className="dataset-summary-grid"><MetricCard label="Dataset identifier" value={run?.dataset_id?.slice(0, 18) ?? '—'} icon={Database} detail="Content-derived identifier" /><MetricCard label="Images in SfM" value={formatNumber(run?.registered_images)} icon={ScanSearch} detail="Registered source images" /><MetricCard label="Blur warnings" value={input.value ? formatNumber(input.value.blur_warning_count) : input.loading ? '…' : '—'} icon={Gauge} detail="Backend Laplacian check" /><MetricCard label="Exact duplicates" value={input.value ? formatNumber(input.value.exact_duplicate_count) : input.loading ? '…' : '—'} icon={Layers3} detail="Detected before reconstruction" /></div>
      {input.error && <InlineError text={input.error} />}
      <section className="panel table-panel"><div className="panel-title-row"><div><h2>Image inspection</h2></div><span className="panel-meta">{formatNumber(records.length)} records in report</span></div>
        {records.length ? <div className="table-scroll"><table><thead><tr><th>Image</th><th>Dimensions</th><th>Format</th><th>Blur score</th><th>Duplicates</th><th>Status</th></tr></thead><tbody>{records.slice(0, 15).map((record: Record<string, any>) => { const thumbnailPath = `input/source/images/${String(record.path)}`; const hasThumbnail = artifacts.includes(thumbnailPath); return <tr key={String(record.path)}><td><span className="file-cell">{hasThumbnail && runId ? <img className="dataset-thumb" src={api.runArtifact(runId, thumbnailPath)} alt="" loading="lazy" /> : <FileText size={14} />}{String(record.path)}</span></td><td>{record.metadata?.width ?? '—'} × {record.metadata?.height ?? '—'}</td><td>{String(record.metadata?.format ?? '—').toUpperCase()}</td><td>{formatNumber(record.blur_score_laplacian_variance, 1)}</td><td>{record.near_duplicate_warning ? <span className="warning-text">Near duplicate</span> : record.excluded_as_near_duplicate ? 'Excluded' : '—'}</td><td><StatusPill status={record.valid === false ? 'failed' : 'succeeded'} label={record.valid === false ? 'Invalid' : 'Valid'} /></td></tr>})}</tbody></table></div> : input.loading ? <LoadingCard title="Loading input report" compact /> : <EmptyState title="Input report not found" detail="This run did not save an input validation report." compact />}
      </section>
      <div className="split-panels"><section className="panel info-panel"><h2>Camera and imagery</h2><InfoRow label="Source" value={run?.dataset ?? '—'} /><InfoRow label="Image records" value={formatNumber(input.value?.images_checked ?? records.length)} /><InfoRow label="GPS images" value={formatNumber(input.value?.gps_images)} /><InfoRow label="Camera models" value={formatNumber(input.value?.camera_models?.length)} /></section><section className="panel info-panel"><h2>Label validation</h2><StatusPill status={input.value?.annotation_validation?.status === 'valid' ? 'succeeded' : 'skipped'} label={input.value?.annotation_validation?.status ?? 'Not reported'} /><p className="muted-copy">{input.value?.annotation_validation?.reason ?? 'Annotation status has not been reported for this run.'}</p></section></div>
    </>}
  </>
}

function CalibrationPage({ runId, artifacts }: { runId: string | null; artifacts: string[] }) {
  const calibration = useArtifactJson<Record<string, any>>(runId, artifacts, 'input/source/camera_calibration.json')
  const reconstruction = useArtifactJson<Record<string, any>>(runId, artifacts, 'reconstruction/reconstruction_report.json')
  const params = calibration.value?.params ?? []
  return <><PageHeader title="Camera calibration" subtitle="Intrinsics supplied to the reconstruction run and registered camera poses." />
    {!runId ? <EmptyState title="No camera data" detail="Select a run with a reconstruction report." /> : <div className="calibration-layout"><section className="panel calibration-card"><div className="camera-model-row"><div className="camera-lens"><Camera size={21} /></div><div><h2>{calibration.value?.camera_model ?? 'Camera model'}</h2><span>{calibration.value ? 'Supplied calibration artifact' : calibration.loading ? 'Reading calibration…' : 'Calibration file unavailable'}</span></div></div><div className="intrinsic-grid"><div><span>IMAGE WIDTH</span><strong>{formatNumber(calibration.value?.image_width)} <small>px</small></strong></div><div><span>IMAGE HEIGHT</span><strong>{formatNumber(calibration.value?.image_height)} <small>px</small></strong></div><div><span>FOCAL X · FX</span><strong>{formatNumber(params[0], 3)}</strong></div><div><span>FOCAL Y · FY</span><strong>{formatNumber(params[1], 3)}</strong></div><div><span>PRINCIPAL X · CX</span><strong>{formatNumber(params[2], 3)}</strong></div><div><span>PRINCIPAL Y · CY</span><strong>{formatNumber(params[3], 3)}</strong></div></div>{calibration.error && <InlineError text={calibration.error} />}</section>
      <section className="panel camera-poses-card"><h2>Registered camera poses</h2><div className="pose-count"><strong>{formatNumber(reconstruction.value?.camera_poses?.length)}</strong><span>poses</span></div><p className="muted-copy">Pose matrices are stored in the reconstruction report. Use the camera positions control in the 3D workspace to inspect their spatial arrangement.</p><button className="button button-secondary" onClick={() => document.getElementById('camera-poses-json')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })}><FileJson2 size={15} /> View pose artifact</button>{reconstruction.value && <pre id="camera-poses-json" className="code-panel small-code">{JSON.stringify(reconstruction.value.camera_poses?.slice(0, 2) ?? [], null, 2)}</pre>}</section></div>}
  </>
}

function SfMPage({ runId, run, artifacts }: { runId: string | null; run: RunSummary | null; artifacts: string[] }) {
  const report = useArtifactJson<Record<string, any>>(runId, artifacts, 'reconstruction/reconstruction_report.json')
  const metrics = [
    ['Registered images', formatNumber(run?.registered_images), 'Camera registration'],
    ['Registration rate', run?.registration_rate == null ? '—' : `${(run.registration_rate * 100).toFixed(1)}%`, 'Observed in this run'],
    ['Sparse points', formatNumber(run?.sparse_point_count), 'Sparse model'],
    ['Mean reprojection', run?.reprojection_error_px?.mean == null ? '—' : `${run.reprojection_error_px.mean.toFixed(3)} px`, 'Fit error · not ground-truth accuracy'],
  ]
  return <><PageHeader title="COLMAP / SfM" subtitle="Feature registration, camera poses and sparse reconstruction diagnostics." />
    {!runId ? <EmptyState title="No reconstruction selected" detail="Choose a completed run to inspect camera registration." /> : <><div className="metric-grid four">{metrics.map(([label, value, detail]) => <MetricCard key={label} label={label} value={value} detail={detail} icon={Workflow} />)}</div>
      <div className="split-panels"><section className="panel table-panel"><div className="panel-title-row"><div><h2>Camera pose records</h2></div><span className="panel-meta">{formatNumber(report.value?.camera_poses?.length)} poses</span></div>{report.value?.camera_poses?.length ? <div className="table-scroll"><table><thead><tr><th>Image</th><th>Camera ID</th><th>Pose representation</th></tr></thead><tbody>{report.value.camera_poses.slice(0, 20).map((pose: Record<string, any>) => <tr key={`${pose.camera_id}-${pose.image}`}><td>{pose.image}</td><td>{pose.camera_id}</td><td><code>camera_from_world_4x4</code></td></tr>)}</tbody></table></div> : report.loading ? <LoadingCard title="Loading reconstruction report" compact /> : <EmptyState title="Pose report unavailable" detail="No camera pose report was saved for this run." compact />}</section>
        <section className="panel info-panel"><h2>Sparse model</h2><InfoRow label="Model cameras" value={formatNumber(report.value?.camera_count)} /><InfoRow label="Sparse points" value={formatNumber(run?.sparse_point_count)} /><InfoRow label="Reprojection samples" value={formatNumber(run?.reprojection_error_px?.sample_count)} /><InfoRow label="Mean / median error" value={run?.reprojection_error_px ? `${formatNumber(run.reprojection_error_px.mean, 3)} / ${formatNumber(run.reprojection_error_px.median, 3)} px` : '—'} /><div className="insight-note"><CircleHelp size={15} /><span>Reprojection error describes model fit. No reconstruction accuracy claim is made without ground-truth measurements.</span></div></section></div></>}
  </>
}

function DensePage({ runId, run, artifacts, health }: { runId: string | null; run: RunSummary | null; artifacts: string[]; health: HealthData | null }) {
  const report = useArtifactJson<Record<string, any>>(runId, artifacts, 'pointcloud/pointcloud_report.json')
  const stage = run?.stages.find((item) => item.name === 'dense_mvs')
  const denseStatus = stage?.status ?? (run?.dense_point_count == null ? 'skipped' : 'pending')
  const hasDense = artifacts.includes('pointcloud/dense_cloud.ply')
  return <><PageHeader title="Dense reconstruction" subtitle="OpenMVS point cloud output and the recorded dense-stage state." actions={<StatusPill status={denseStatus} label={denseStatus} />} />
    {!runId ? <EmptyState title="No dense run selected" detail="Dense point cloud data appears after a run completes the OpenMVS stage." /> : <>{!hasDense && <div className="notice-card"><CircleHelp size={17} /><div><strong>{stage ? `Dense stage ${stage.status}.` : 'Dense reconstruction was not requested for this run.'}</strong><span>{health?.dependencies.openmvs?.available ? 'OpenMVS is available now; start a new run with dense reconstruction enabled to create this artifact.' : 'This backend has no OpenMVS executables configured, and its PyCOLMAP build has no CUDA support. This run still has sparse points and a mesh.'}</span></div><span className="notice-tag">NO DENSE ARTIFACT</span></div>}<div className="metric-grid three"><MetricCard label="Dense points" value={formatNumber(run?.dense_point_count)} icon={Layers3} detail={run?.dense_point_count == null ? 'Not produced by this run' : 'OpenMVS output'} /><MetricCard label="Processed points" value={formatNumber(run?.sparse_point_count ? report.value?.processed_point_count : null)} icon={ScanSearch} detail="After point cloud processing" /><MetricCard label="Dense engine" value={String(report.value?.source ?? '—')} icon={Zap} detail={denseStatus} /></div>
      <div className="split-panels"><section className="panel info-panel"><h2>Stage diagnostics</h2><InfoRow label="Status" value={stage?.status ?? 'Not recorded'} /><InfoRow label="Duration" value={formatDuration(stage?.duration_s)} /><InfoRow label="Dense point count" value={formatNumber(run?.dense_point_count)} /><InfoRow label="Point cloud source" value={String(report.value?.source ?? '—')} />{stage?.error && <InlineError text={stage.error} />}</section><section className="panel info-panel"><h2>Point clouds</h2><ArtifactButton runId={runId} path="pointcloud/dense_cloud.ply" artifacts={artifacts} /><ArtifactButton runId={runId} path="pointcloud/processed_cloud.ply" artifacts={artifacts} /><ArtifactButton runId={runId} path="pointcloud/pointcloud_report.json" artifacts={artifacts} /></section></div></>}
  </>
}

function GeometryPage({ runId, run, artifacts }: { runId: string | null; run: RunSummary | null; artifacts: string[] }) {
  const mesh = useArtifactJson<Record<string, any>>(runId, artifacts, 'mesh/mesh_report.json')
  const collision = useArtifactJson<Record<string, any>>(runId, artifacts, 'blender/collision/collision_report.json')
  return <><PageHeader title="Geometry processing" subtitle="Mesh structure and convex collision components generated by the pipeline." />
    {!runId ? <EmptyState title="No geometry artifacts" detail="Select a completed reconstruction run." /> : <><div className="metric-grid four"><MetricCard label="Mesh vertices" value={formatNumber(run?.mesh_vertices)} icon={Box} detail="Normalized visual mesh" /><MetricCard label="Mesh faces" value={formatNumber(run?.mesh_faces)} icon={Layers3} detail="Triangle surface count" /><MetricCard label="Collision hulls" value={formatNumber(collision.value?.component_count)} icon={Boxes} detail={collision.value?.method ?? 'CoACD status not reported'} /><MetricCard label="Watertight" value={mesh.value?.watertight === undefined ? '—' : mesh.value.watertight ? 'Yes' : 'No'} icon={ShieldCheck} detail={mesh.value?.warning ?? 'Mesh report status'} /></div>
      <div className="split-panels"><section className="panel info-panel"><h2>Surface reconstruction</h2><InfoRow label="Algorithm" value={String(mesh.value?.algorithm ?? '—')} /><InfoRow label="Input points" value={formatNumber(mesh.value?.input_point_count)} /><InfoRow label="Surface point cap" value={formatNumber(mesh.value?.surface_point_cap)} /><InfoRow label="Processing" value={formatDuration(mesh.value?.processing_seconds)} /><InfoRow label="Watertight" value={mesh.value?.watertight === undefined ? '—' : String(mesh.value.watertight)} /></section>
        <section className="panel info-panel"><h2>Convex components</h2><InfoRow label="Method" value={String(collision.value?.method ?? '—')} /><InfoRow label="Components" value={formatNumber(collision.value?.component_count)} /><InfoRow label="All convex hulls" value={collision.value?.all_components_convex_hulls === undefined ? '—' : String(collision.value.all_components_convex_hulls)} /><InfoRow label="Warnings" value={formatNumber(collision.value?.warnings?.length)} /><ArtifactButton runId={runId} path="blender/collision/collision_report.json" artifacts={artifacts} /></section></div></>}
  </>
}

function SimulationPage({ runId, run, simulation, busy, onSimulate }: { runId: string | null; run: RunSummary | null; simulation: Record<string, any> | null; busy: boolean; onSimulate: () => void }) {
  const report = useArtifactJson<Record<string, any>>(runId, run?.available_artifacts ?? [], 'reports/simulation_report.json')
  const { realScale } = useRealScale(runId)
  const value = simulation ?? realScale?.simulation ?? report.value
  const inNewtons = Boolean(value?.calibrated)
  const [live, setLive] = useState<LiveSimulationState | null>(null)
  const [playing, setPlaying] = useState(false)
  const [liveBusy, setLiveBusy] = useState(false)
  const [stepsPerTick, setStepsPerTick] = useState(25)
  const [liveError, setLiveError] = useState<string | null>(null)
  const [resetToken, setResetToken] = useState(0)

  useEffect(() => {
    setPlaying(false)
    setLive(null)
    setLiveError(null)
    if (!runId) return
    let active = true
    api.resetLiveSimulation(runId).then((state) => {
      if (active) setLive(state)
    }).catch((error: unknown) => {
      if (active) setLiveError(error instanceof Error ? error.message : 'MuJoCo model is unavailable.')
    })
    return () => { active = false }
  }, [runId])

  useEffect(() => {
    if (!playing || !runId) return
    let active = true
    let stepping = false
    const tick = async () => {
      if (stepping) return
      stepping = true
      try {
        const state = await api.stepLiveSimulation(runId, stepsPerTick)
        if (active) {
          setLive(state)
          if (state.status === 'failed' || !state.state_finite) setPlaying(false)
        }
      } catch (error) {
        if (active) {
          setPlaying(false)
          setLiveError(error instanceof Error ? error.message : 'MuJoCo step failed.')
        }
      } finally { stepping = false }
    }
    void tick()
    const timer = window.setInterval(() => void tick(), 140)
    return () => { active = false; window.clearInterval(timer) }
  }, [playing, runId, stepsPerTick])

  const start = async () => {
    if (!runId) return
    setLiveBusy(true)
    setLiveError(null)
    try {
      setLive(await api.startLiveSimulation(runId))
      setPlaying(true)
    } catch (error) { setLiveError(error instanceof Error ? error.message : 'Could not start MuJoCo.') }
    finally { setLiveBusy(false) }
  }
  const pause = async () => {
    if (!runId) return
    setPlaying(false)
    try { setLive(await api.pauseLiveSimulation(runId)) }
    catch (error) { setLiveError(error instanceof Error ? error.message : 'Could not pause MuJoCo.') }
  }
  const reset = async () => {
    if (!runId) return
    setPlaying(false)
    setLiveBusy(true)
    setLiveError(null)
    try {
      setLive(await api.resetLiveSimulation(runId))
      setResetToken((token) => token + 1)
    } catch (error) { setLiveError(error instanceof Error ? error.message : 'Could not reset MuJoCo.') }
    finally { setLiveBusy(false) }
  }

  return <><PageHeader title="Simulation lab" subtitle="Drop a test ball on the reconstructed scene and step through the physics in MuJoCo." actions={<button className="button button-secondary" disabled={!runId || busy} onClick={onSimulate}>{busy ? <span className="spinner small" /> : <ShieldCheck size={15} />}{busy ? 'Running physics check' : 'Run physics check'}</button>} />
    {!runId ? <EmptyState title="No simulation model" detail="Select a run that generated a MuJoCo scene." /> : <>
      <div className="simulation-layout">
        <section className="panel simulation-viewport-card"><div className="simulation-viewer-head"><div><h2>{run?.dataset ?? runId}</h2><span>The mesh comes from the selected reconstruction. The amber test ball follows MuJoCo state returned by the backend.</span></div><StatusPill status={playing ? 'running' : live?.status ?? 'pending'} label={playing ? 'running' : live?.status ?? 'not started'} /></div><div className="simulation-viewer-wrap"><Suspense fallback={<div className="viewer-stage"><div className="viewer-message"><span className="spinner" /><strong>Loading simulation viewport</strong></div></div>}><ThreePreview runId={runId} artifacts={run?.available_artifacts ?? []} mode="simulation" resetToken={resetToken} simulationPosition={live?.probe_position} simulationOrientationWxyz={live?.probe_orientation_wxyz} simulationMetresPerUnit={live?.metres_per_unit} simulationStartHeight={live?.probe_start_height} simulationPlaying={playing} /></Suspense></div><div className="simulation-timeline"><div className="timeline-labels"><span>SIM TIME</span><strong>{formatNumber(live?.simulation_time_s, 3)} s</strong><span>STEP {formatNumber(live?.steps_completed)}</span></div><div className="timeline-track"><span style={{ width: `${Math.min(100, ((live?.simulation_time_s ?? 0) / 5) * 100)}%` }} /></div><small>Live steps are held in backend memory and do not rewrite the saved run report.</small></div></section>
        <section className="panel simulation-controls"><h2>Playback</h2><div className="playback-buttons"><button className="button button-primary" onClick={() => void start()} disabled={liveBusy || playing}><Play size={14} fill="currentColor" /> Play</button><button className="button button-secondary" onClick={() => void pause()} disabled={liveBusy || !playing}><span className="pause-icon" /> Pause</button><button className="button button-secondary reset-control" onClick={() => void reset()} disabled={liveBusy}><RotateCcw size={14} /> Reset</button></div><div className="physics-control"><div><span>STEPS PER TICK</span><strong>{stepsPerTick}</strong></div><input type="range" min="5" max="100" step="5" value={stepsPerTick} onChange={(event) => setStepsPerTick(Number(event.target.value))} aria-label="MuJoCo steps per tick" /><div className="range-ends"><span>5 · precise</span><span>100 · fast</span></div></div><div className="simulation-readouts"><InfoRow label="Integration timestep" value={`${formatNumber(live?.timestep_s ?? 0.002, 4)} s`} /><InfoRow label="Active contacts" value={formatNumber(live?.contact_count)} /><InfoRow label="Steps the test ball touched" value={formatNumber(live?.probe_contact_steps ?? run?.probe_contact_steps)} />{live?.calibrated && live.metres_per_unit && realScale && <InfoRow label="Model width" value={formatLength(realScale.size_m[0])} />}<InfoRow label={`Peak contact force (${live?.calibrated ? 'newtons' : 'model units'})`} value={formatNumber(live?.max_probe_contact_force_n ?? run?.max_probe_contact_force_n, 2)} /><InfoRow label="Finite state" value={live ? (live.state_finite ? 'Yes' : 'No') : 'Not started'} /></div>{liveError && <InlineError text={liveError} />}<div className="live-session-note"><span className="health-light on" /><span>Session is in memory only. Reset restores the initial MuJoCo state.</span></div></section>
      </div>
      <div className="sim-hero panel sim-summary-hero"><div className="sim-hero-copy"><h2>{value?.status === 'passed' ? 'Physics check passed' : value?.status ? `Physics check ${value.status}` : 'No saved physics check'}</h2><p>{busy ? 'A new physics check is running.' : 'A pass means the simulation ran without invalid numbers. It does not measure how accurate the model is. Each new check saves its own report.'}</p><div className="sim-hero-badges"><span><Activity size={14} />{formatNumber(value?.steps_completed ?? run?.simulation_steps)} steps</span><span><Clock3 size={14} />{formatDuration(value?.simulation_time_s)}</span><span><Gauge size={14} />{value?.state_finite === undefined ? 'State not measured' : value.state_finite ? 'Finite state' : 'Non-finite state'}</span></div></div><div className={`sim-glyph ${value?.status === 'passed' ? 'passed' : ''}`}><div className="sim-glyph-ring ring-one" /><div className="sim-glyph-ring ring-two" /><div className="sim-glyph-core"><Activity size={30} /></div></div></div>
      <div className="metric-grid four"><MetricCard label="Model load" value={formatDuration(value?.model_load_seconds ?? run?.mujoco_load_seconds)} icon={Gauge} detail="MuJoCo load timing" /><MetricCard label="Test ball contacts" value={formatNumber(value?.probe_contact_steps ?? run?.probe_contact_steps)} icon={Activity} detail="Steps with the ball touching" /><MetricCard label="Peak contact force" value={formatNumber(value?.max_probe_contact_force_n ?? run?.max_probe_contact_force_n, 2)} icon={Zap} detail={inNewtons ? 'Newtons, from a 250 g ball' : 'Model units, not newtons'} /><MetricCard label="Timestep stability" value={value?.state_finite === undefined ? '—' : value.state_finite ? 'Stable' : 'Inspect'} icon={ShieldCheck} detail="Final qpos / qvel finite" /></div>
      <section className="panel info-panel sim-report-panel"><h2>Simulation report</h2>{value ? <pre className="code-panel">{JSON.stringify(value, null, 2)}</pre> : report.loading ? <LoadingCard title="Loading simulation report" compact /> : <EmptyState title="No simulation report" detail="This run did not save a physics check report." compact />}</section>
    </>}
  </>
}

function DronePage({ drone, health, onUpdate, onToast }: { drone: DroneDetail | { available: false; reason: string } | null; health: HealthData | null; onUpdate: (detail: DroneDetail) => void; onToast: (message: string) => void }) {
  const [uploading, setUploading] = useState(false)
  const available = drone && drone.available
  const detectionList = available ? drone.predictions?.detections ?? [] : []
  const manifest = available ? drone.manifest : null
  const chooseFile = async (file?: File) => {
    if (!file) return
    setUploading(true)
    try {
      onUpdate(await api.uploadDrone(file))
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Drone inference failed.')
    } finally { setUploading(false) }
  }
  const timing = manifest?.timings_seconds ?? {}
  return <><PageHeader title="Drone vision lab" subtitle="VisDrone detector inference runs independently from the reconstruction pipeline." actions={<label className={`button button-primary upload-button ${uploading ? 'disabled' : ''}`}><input type="file" accept="image/jpeg,image/png,image/tiff,.jpg,.jpeg,.png,.tif,.tiff" disabled={uploading} onChange={(event) => void chooseFile(event.target.files?.[0])} />{uploading ? <span className="spinner small" /> : <Upload size={15} />}{uploading ? 'Running inference' : 'Upload drone image'}</label>} />
    <div className="drone-status-strip"><span className="smoke-chip"><Sparkles size={14} /> SMOKE TEST</span><span>One-image inference only. No training, segmentation, accuracy or generalization claims are reported.</span><span className={`drone-runtime-state ${health?.dependencies.drone_inference?.available ? 'ready' : 'not-ready'}`}><span className="health-light" />{health?.dependencies.drone_inference?.available ? 'Model and runtime available' : 'Model or runtime unavailable'}</span></div>
    {!available ? <section className="panel drone-empty"><EmptyState title="No persisted drone inference run" detail={drone && 'reason' in drone ? (drone.reason ?? 'No run is available.') : 'Upload an image to run the configured VisDrone detector.'} /><label className={`button button-secondary upload-button ${uploading ? 'disabled' : ''}`}><input type="file" accept="image/jpeg,image/png,image/tiff,.jpg,.jpeg,.png,.tif,.tiff" disabled={uploading} onChange={(event) => void chooseFile(event.target.files?.[0])} /><Upload size={15} />{uploading ? 'Running inference' : 'Choose image'}</label></section> : <>
      <div className="drone-run-header panel"><div className="drone-run-icon"><ScanSearch size={19} /></div><div><h2>{manifest?.input?.filename ?? 'Drone image'}</h2><span>{manifest?.model?.name} · {manifest?.model?.version} · {manifest?.input?.width} × {manifest?.input?.height}</span></div><div className="drone-run-metrics"><div><strong>{formatNumber(manifest?.predictions?.count)}</strong><span>detections</span></div><div><strong>{formatDuration(timing.forward_inference)}</strong><span>forward pass</span></div><div><strong>{formatDuration(timing.total_wall)}</strong><span>total runtime</span></div><StatusPill status="succeeded" label="Smoke test passed" /></div></div>
      <div className="image-comparison-grid"><ImageViewer title="Original image" src={drone.artifacts.original_image} /><ImageViewer title="Annotated predictions" src={drone.artifacts.annotated_image} /></div>
      <div className="drone-data-grid"><section className="panel table-panel detection-panel"><div className="panel-title-row"><div><h2>Predicted objects</h2></div><a className="button button-secondary button-small" href={drone.artifacts.predictions} download><Download size={14} /> Predictions JSON</a></div>{detectionList.length ? <div className="table-scroll"><table><thead><tr><th>Class</th><th>Confidence</th><th>Bounding box · image px</th><th></th></tr></thead><tbody>{detectionList.map((detection, index) => <tr key={`${detection.class_id}-${index}`}><td><span className="detected-class"><span className="class-swatch" />{detection.class_name}</span></td><td><span className="confidence-number">{(detection.confidence * 100).toFixed(1)}%</span><div className="confidence-track"><span style={{ width: `${Math.max(4, detection.confidence * 100)}%` }} /></div></td><td><code>{detection.bbox_xyxy_pixels.map((value) => Number(value).toFixed(1)).join(', ')}</code></td><td><span className="detection-index">{String(index + 1).padStart(2, '0')}</span></td></tr>)}</tbody></table></div> : <EmptyState title="No boxes passed the configured threshold" detail="The run completed, but no detections were returned." compact />}<div className="evaluation-note"><CircleHelp size={15} /><span>Ground truth is unavailable for this input. Precision, recall and mAP are not calculated.</span></div></section>
        <section className="panel info-panel model-info-panel"><h2>Inference configuration</h2><InfoRow label="Checkpoint" value={String(manifest?.model?.version ?? '—')} /><InfoRow label="Domain" value={String(manifest?.model?.domain ?? '—')} /><InfoRow label="Runtime" value="OpenCV DNN · CPU" /><InfoRow label="Input size" value="384 × 384 · letterbox" /><InfoRow label="Confidence threshold" value={formatNumber(manifest?.configuration?.confidence_threshold, 2)} /><InfoRow label="License" value={String(manifest?.model?.license ?? '—')} /><div className="segmentation-callout"><span className="muted-status-dot" /><div><strong>Segmentation not performed</strong><span>Detection checkpoint exports boxes and class scores only.</span></div></div><a className="button button-quiet full-width" href={drone.artifacts.annotated_image} download><Download size={14} /> Download annotated image</a><a className="button button-quiet full-width" href={drone.artifacts.report} target="_blank" rel="noreferrer"><FileText size={14} /> Open inference report</a></section></div>
    </>}
  </>
}

function ImageViewer({ title, src }: { title: string; src: string }) {
  const [failed, setFailed] = useState(false)
  return <section className="panel image-viewer-card"><div className="image-viewer-heading"><div><h2>{title}</h2></div><a className="icon-button image-download" href={src} download aria-label={`Download ${title}`}><Download size={15} /></a></div><div className="image-viewer">{failed ? <EmptyState title="Image could not load" detail="The backend artifact endpoint did not return an image." compact /> : <img src={src} alt={title} onError={() => setFailed(true)} />}</div></section>
}

function RunsPage({ dashboard, runDetails, selectedRunId, loading, waiting, error, onSelect, onOpenModel, onNew, onRestart, working }: { dashboard: DashboardData | null; runDetails: RunDetails | null; selectedRunId: string | null; loading: boolean; waiting: boolean; error: string | null; onSelect: (id: string) => void; onOpenModel: (id: string) => void; onNew: () => void; onRestart: (id: string) => Promise<void>; working: boolean }) {
  const [restarting, setRestarting] = useState(false)
  const [filter, setFilter] = useState('')
  const runs = (dashboard?.recent_runs ?? []).filter((run) => `${run.dataset} ${run.run_id} ${run.status}`.toLowerCase().includes(filter.toLowerCase()))
  const artifacts = runDetails?.manifest?.artifacts ? Object.keys(runDetails.manifest.artifacts) as string[] : []
  const failure = runDetails?.manifest?.errors?.[0] as { stage?: string; message?: string } | undefined
  const interruptedStage = runDetails?.manifest?.interrupted_stage as string | undefined
  return <><PageHeader title="Runs & reports" subtitle="Manifest-backed history, metrics, logs and downloadable artifacts." actions={<button className="button button-primary" onClick={onNew}><Play size={15} /> New pipeline run</button>} />
    <div className="runs-layout"><section className="panel run-list-panel"><div className="run-list-head"><h2>History</h2><span className="panel-meta">{formatNumber(dashboard?.statistics.tracked_runs)} records</span></div><label className="run-search"><Search size={15} /><input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Search dataset or run ID" /><span>⌘ K</span></label>{loading && !dashboard ? <LoadingCard title="Reading local manifests" compact /> : runs.length ? <div className="run-list">{runs.map((run) => <button key={run.run_id} className={`run-list-item ${run.run_id === selectedRunId ? 'active' : ''}`} onClick={() => onSelect(run.run_id)}><span className={`run-status-mark ${stateClass(run.status)}`}><Layers3 size={15} /></span><span className="run-list-content"><strong>{run.dataset}</strong><span>{run.run_id}</span><small>{formatTime(run.finished_at_epoch_s ?? run.started_at_epoch_s)}</small></span><span className="run-list-aside"><StatusPill status={run.status} label={run.status} /><ChevronRight size={14} /></span></button>)}</div> : <EmptyState title="No matching runs" detail="Try another search term or start a pipeline." compact />}</section>
      <section className="panel run-detail-panel">{error && <InlineError text={error} />}{waiting && !runDetails ? <LoadingCard title="Waiting to start" /> : runDetails ? <><div className="run-detail-heading"><div><h2>{runDetails.run.dataset}</h2><p>{runDetails.run.run_id} · {formatTime(runDetails.run.finished_at_epoch_s ?? runDetails.run.started_at_epoch_s)}</p></div><div className="heading-actions"><StatusPill status={runDetails.run.status} label={runDetails.run.status} />{Boolean(runDetails.run.mesh_vertices) && <button className="button button-secondary button-small" onClick={() => onOpenModel(runDetails.run.run_id)}>Open in 3D</button>}</div></div>{runDetails.run.status === 'failed' && <div className="inline-error run-failure"><AlertCircle size={16} /><span><strong>Pipeline stopped{failure?.stage ? ` during ${failure.stage.replaceAll('_', ' ')}` : ''}.</strong> {failure?.message ?? 'Open the run logs and manifest for the recorded failure reason.'}</span></div>}{runDetails.run.status === 'interrupted' && <div className="inline-error run-interrupted"><AlertCircle size={16} /><span><strong>Interrupted{interruptedStage && interruptedStage !== 'queued' ? ` during ${prettyStage(interruptedStage)}` : ' before it started'}.</strong> The backend stopped before this run finished. Your uploaded files are still here, and a restart begins again from the first step.</span><button className="button button-primary button-small" disabled={working || restarting} title={working ? 'Wait for the current run to finish' : undefined} onClick={() => { setRestarting(true); void onRestart(runDetails.run.run_id).finally(() => setRestarting(false)) }}><RotateCcw size={14} /> {restarting ? 'Restarting' : 'Restart run'}</button></div>}<div className="run-metric-row"><MiniMetric label="Runtime" value={formatDuration(runDetails.run.duration_s)} /><MiniMetric label="Images" value={formatNumber(runDetails.run.registered_images)} /><MiniMetric label="Mesh vertices" value={formatNumber(runDetails.run.mesh_vertices)} /><MiniMetric label="Warnings" value={formatNumber(runDetails.run.warnings)} /></div><div className="run-detail-subhead"><strong>Artifacts</strong><span>{artifacts.length} files</span></div><div className="artifact-grid">{artifacts.slice(0, 36).map((path) => <ArtifactButton key={path} runId={runDetails.run.run_id} path={path} artifacts={artifacts} />)}</div><details className="manifest-details"><summary><FileJson2 size={14} /> Full manifest <ChevronDown size={14} /></summary><pre className="code-panel">{JSON.stringify(runDetails.manifest, null, 2)}</pre></details></> : loading ? <LoadingCard title="Loading run details" /> : <EmptyState title="Select a run" detail="Choose a recorded pipeline run to view its manifest and artifacts." />}</section>
    </div>
  </>
}

function LogsPage({ run, logs, onRefresh }: { run: RunSummary | null; logs: Array<Record<string, unknown>> | null; onRefresh: () => void }) {
  return <><PageHeader title="Logs" subtitle="Structured run events captured by the Real2Sim backend." actions={<button className="button button-secondary" onClick={onRefresh}><RefreshCw size={14} /> Refresh logs</button>} />
    {!run ? <EmptyState title="No run selected" detail="Select a run from Runs & Reports first." /> : <section className="panel log-panel"><div className="log-panel-heading"><div><div className="panel-kicker">{run.run_id}</div><h2>{run.dataset}</h2></div><span className="panel-meta">{formatNumber(logs?.length)} records</span></div>{logs === null ? <LoadingCard title="Loading execution log" compact /> : logs.length ? <div className="log-console">{logs.map((record, index) => <div className="log-record" key={index}><span className="log-time">{String(record.time ?? record.timestamp ?? '—')}</span><span className={`log-level ${String(record.level ?? 'info').toLowerCase()}`}>{String(record.level ?? 'INFO')}</span><code>{String(record.message ?? record.raw ?? JSON.stringify(record))}</code></div>)}</div> : <EmptyState title="No structured records" detail="This run has no logs/run.jsonl file, or its log has no records." compact />}</section>}
  </>
}

function SettingsPage({ health, healthError }: { health: HealthData | null; healthError: string | null }) {
  const [config, setConfig] = useState<Record<string, unknown> | null>(null)
  const [configError, setConfigError] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    api.defaultConfig().then((result) => { if (active) setConfig(result) }).catch((error: unknown) => { if (active) setConfigError(error instanceof Error ? error.message : 'Configuration unavailable') })
    return () => { active = false }
  }, [])
  return <><PageHeader title="Settings" subtitle="Current backend dependencies and versioned default pipeline configuration." />
    {healthError && <InlineError text={healthError} />}
    <div className="settings-grid"><section className="panel dependency-panel"><div className="panel-title-row"><div><h2>Dependency status</h2></div><StatusPill status={health?.status === 'ok'} label={health?.status === 'ok' ? 'API responding' : 'Unavailable'} /></div><div className="dependency-table">{health && Object.entries(health.dependencies).map(([name, dependency]) => <div className="dependency-row" key={name}><span className="dependency-dot"><span className={`health-light ${dependency.available ? 'on' : ''}`} /></span><div><strong>{name.replaceAll('_', ' ')}</strong><small>{dependency.version ?? dependency.runtime ?? dependency.path ?? dependency.model_path ?? 'No version details supplied'}</small></div><StatusPill status={dependency.available} /></div>)}</div><div className="settings-note"><CircleHelp size={15} /><span>Availability comes from probes executed in the backend process. It is not inferred from this page loading.</span></div></section><section className="panel config-panel"><div className="panel-title-row"><div><h2>Default settings</h2></div><span className="readonly-pill"><ShieldCheck size={12} /> READ ONLY</span></div>{configError ? <InlineError text={configError} /> : config ? <pre className="code-panel settings-code">{JSON.stringify(config, null, 2)}</pre> : <LoadingCard title="Reading default configuration" compact />}</section></div>
    {health?.optional_limitations?.length ? <section className="panel limitations-panel"><h2>Backend notes</h2>{health.optional_limitations.map((item) => <p key={item}><TriangleAlert size={14} />{item}</p>)}</section> : null}
  </>
}

function MetricCard({ label, value, detail, icon: Icon }: { label: string; value: string; detail: string; icon: typeof Workflow }) {
  return <div className="metric-card panel"><div className="metric-card-top"><span>{label}</span><span className="metric-icon"><Icon size={15} /></span></div><strong>{value}</strong><small>{detail}</small></div>
}

function MiniMetric({ label, value }: { label: string; value: string }) {
  return <div className="mini-metric"><span>{label}</span><strong>{value}</strong></div>
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return <div className="info-row"><span>{label}</span><strong title={value}>{value}</strong></div>
}

function ArtifactButton({ runId, path, artifacts }: { runId: string | null; path: string; artifacts: string[] }) {
  const exists = artifacts.includes(path)
  return <a className={`artifact-button ${exists && runId ? '' : 'unavailable'}`} href={exists && runId ? api.runArtifact(runId, path) : undefined} download={exists ? path.split('/').at(-1) : undefined} onClick={(event) => { if (!exists || !runId) event.preventDefault() }}><span className="artifact-file-icon"><FileText size={14} /></span><span className="artifact-button-copy"><strong>{path.split('/').at(-1)}</strong><small>{path}</small></span><span className="artifact-download">{exists ? <Download size={14} /> : 'N/A'}</span></a>
}

function InlineError({ text }: { text: string }) {
  return <div className="inline-error"><AlertCircle size={15} /><span>{text}</span></div>
}

function LoadingCard({ title, compact = false }: { title: string; compact?: boolean }) {
  return <div className={`loading-card ${compact ? 'compact' : ''}`}><span className="spinner" /><span>{title}</span></div>
}

function CreateRunModal({ mode, busy, onClose, onSubmit, onToast }: { mode: 'new' | 'run'; busy: boolean; onClose: () => void; onSubmit: (files: File[]) => Promise<void>; onToast: (message: string) => void }) {
  const [files, setFiles] = useState<File[]>([])
  const [dragging, setDragging] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    if (!files.length) {
      setError('Add at least one image, video or ZIP before starting the pipeline.')
      return
    }
    if (files.length < 3 && files.every((file) => /\.(jpe?g|png|tiff?)$/i.test(file.name))) {
      setError('SfM needs at least 3 distinct, overlapping images. Add more frames from the same flight, or select a ZIP/video containing a sequence.')
      return
    }
    setSubmitting(true)
    setError(null)
    try { await onSubmit(files) } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Could not start the pipeline.'
      setError(message)
      onToast(message)
    } finally { setSubmitting(false) }
  }
  return <div className="modal-scrim" role="presentation" onClick={(event) => event.target === event.currentTarget && !submitting && onClose()}><section className="create-modal panel" role="dialog" aria-modal="true" aria-labelledby="create-modal-title"><div className="modal-heading"><div><h2 id="create-modal-title">{mode === 'new' ? 'Upload photos' : 'Start a new run'}</h2><p>Walk around the subject and overlap each photo with the last. More angles give a more complete model.</p></div><button className="icon-button" aria-label="Close dialog" disabled={submitting} onClick={onClose}><X size={17} /></button></div>
    <label className={`dropzone ${dragging ? 'dragging' : ''}`} onDragOver={(event) => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); setFiles((current) => [...current, ...Array.from(event.dataTransfer.files)]) }}><input type="file" accept=".jpg,.jpeg,.png,.tif,.tiff,.mp4,.mov,.zip" multiple onChange={(event) => setFiles(Array.from(event.target.files ?? []))} /><span className="upload-orbit"><Upload size={20} /></span><strong>Drop photos, a video or a ZIP here</strong><span>or browse for JPG, PNG, TIFF, MP4, MOV or ZIP</span><small>Photos need at least 3 overlapping shots.</small></label>
    <p className="create-hint">Want real dimensions? Measure one long, straight edge now, such as your laptop's width. When the model is ready, choose <strong>Set real size</strong> below it.</p>
    {files.length > 0 && <div className="selected-files">{files.map((file) => <div key={`${file.name}-${file.size}`}><FileText size={14} /><span>{file.name}</span><small>{formatNumber(file.size / 1024, 0)} KB</small><button aria-label={`Remove ${file.name}`} onClick={() => setFiles((current) => current.filter((item) => item !== file))}><X size={14} /></button></div>)}</div>}
    {error && <InlineError text={error} />}
    <div className="modal-footer"><span><ShieldCheck size={14} /> Processed on this computer</span><div><button className="button button-secondary" disabled={submitting} onClick={onClose}>Cancel</button><button className="button button-primary" disabled={busy || submitting} onClick={() => void submit()}>{submitting ? <span className="spinner small" /> : <Play size={14} fill="currentColor" />}{submitting ? 'Submitting' : 'Upload and run'}</button></div></div>
  </section></div>
}

export default App
