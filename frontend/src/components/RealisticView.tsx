import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'
import type { SplatState } from '../api'
import { api } from '../api'

const SplatCanvas = lazy(() => import('./SplatCanvas'))

/** The run as Gaussian splats: shown when they exist, otherwise offered as a button. */
export default function RealisticView({ runId, resetToken }: { runId: string; resetToken: number }) {
  const [splats, setSplats] = useState<SplatState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const working = splats?.status === 'queued' || splats?.status === 'running'

  const refresh = useCallback(() => api.splats(runId).then((value) => { setSplats(value); setError(null) }), [runId])
  useEffect(() => {
    let active = true
    const ask = () => refresh().catch((reason) => { if (active) setError(reason instanceof Error ? reason.message : 'The backend did not answer.') })
    void ask()
    if (!working) return () => { active = false }
    const timer = window.setInterval(ask, 3000)
    return () => { active = false; window.clearInterval(timer) }
  }, [refresh, working])

  const start = async () => {
    setBusy(true)
    setError(null)
    try { setSplats(await api.makeSplats(runId)) } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The realistic view could not be started.')
    } finally { setBusy(false) }
  }

  const result = splats?.result
  if (result && !working) {
    return <Suspense fallback={<Stage title="Loading the 3D viewer" spinning />}>
      <SplatCanvas runId={runId} file={result.file} version={result.sha256.slice(0, 12)} splatCount={result.splat_count} resetToken={resetToken} />
    </Suspense>
  }
  if (!splats) return error ? <Stage title="Realistic view unavailable" detail={error} /> : <Stage title="Checking this model" spinning />
  if (working) {
    const percent = Math.round((splats.progress ?? 0) * 100)
    return <Stage title={splats.status === 'queued' ? 'Waiting for its turn' : `Making the realistic view, ${percent}%`} spinning
      detail={splats.status === 'queued' ? 'It starts when the model being built now is done.' : 'You can leave this page. Your model stays as it is.'} />
  }
  if (!splats.available) return <Stage title="Realistic view unavailable" detail="Brush, the tool that makes it, is not installed for this backend." />
  return <Stage title="No realistic view yet" detail={error ?? (splats.status === 'failed' ? `The last try did not finish: ${splats.error}` : 'Your photos become a soft cloud of colour that looks closer to real life than the mesh. It is only for looking at. Physics keeps using the mesh.')}>
    <button className="button button-primary realistic-start" disabled={busy} onClick={() => void start()}><Sparkles size={15} /> {splats.status === 'failed' ? 'Try again' : 'Make realistic view'}</button>
  </Stage>
}

function Stage({ title, detail, spinning, children }: { title: string; detail?: string; spinning?: boolean; children?: React.ReactNode }) {
  return <div className="viewer-stage"><div className="viewer-message" aria-live="polite">
    <span className="viewer-message-icon">{spinning ? <span className="spinner" /> : <Sparkles size={20} aria-hidden="true" />}</span>
    <strong>{title}</strong>{detail && <span style={{ maxWidth: 420 }}>{detail}</span>}{children}
  </div></div>
}
