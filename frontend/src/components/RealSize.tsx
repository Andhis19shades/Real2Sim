import { useEffect, useState } from 'react'
import { Check, Download, Ruler, X } from 'lucide-react'
import type { RealScale } from '../api'
import { api } from '../api'

export type ModelPoint = [number, number, number]

const UNITS = { cm: 0.01, m: 1, mm: 0.001, in: 0.0254 } as const
type Unit = keyof typeof UNITS

export function formatLength(metres: number): string {
  const [value, unit] = metres >= 1 ? [metres, 'm'] : metres >= 0.01 ? [metres * 100, 'cm'] : [metres * 1000, 'mm']
  return `${value.toLocaleString('en-US', { maximumSignificantDigits: 3 })} ${unit}`
}

export function formatSize(size: number[]): string {
  return size.map(formatLength).join(' × ')
}

/** The run's saved real size: null when it has none, undefined while loading or when the backend cannot store one. */
export function useRealScale(runId: string | null) {
  const [saved, setSaved] = useState<{ runId: string; value: RealScale | null | undefined } | null>(null)
  useEffect(() => {
    if (!runId) return
    let active = true
    api.run(runId).then((details) => {
      if (active) setSaved({ runId, value: details.manifest.status === 'succeeded' ? details.real_scale : undefined })
    }).catch(() => undefined)
    return () => { active = false }
  }, [runId])
  return {
    realScale: saved && saved.runId === runId ? saved.value : undefined,
    setRealScale: (value: RealScale | null) => { if (runId) setSaved({ runId, value }) },
  }
}

type Props = {
  runId: string
  realScale: RealScale | null
  measuring: boolean
  points: ModelPoint[]
  onStart: () => void
  onClear: () => void
  onClose: () => void
  onSaved: (value: RealScale | null) => void
}

export function RealSizePanel({ runId, realScale, measuring, points, onStart, onClear, onClose, onSaved }: Props) {
  const [length, setLength] = useState('')
  const [unit, setUnit] = useState<Unit>('cm')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { setError(null) }, [points, runId])

  const save = async () => {
    const value = Number(length.trim().replace(',', '.'))
    if (!(value > 0)) { setError('Type the length you measured, such as 32.5.'); return }
    setBusy(true)
    setError(null)
    try {
      onSaved(await api.setRealScale(runId, points, value * UNITS[unit]))
      setLength('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The size could not be saved.')
    } finally { setBusy(false) }
  }
  const remove = async () => {
    setBusy(true)
    setError(null)
    try {
      await api.removeRealScale(runId)
      onSaved(null)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The size could not be removed.')
    } finally { setBusy(false) }
  }

  if (!measuring) {
    return <div className="real-size">
      <Ruler size={20} aria-hidden="true" />
      <div className="real-size-copy">
        {realScale
          ? <><strong>{formatSize(realScale.size_m)}</strong><span>Width, depth and height of everything in the model, from the {formatLength(realScale.known_distance_m)} you measured.</span></>
          : <><strong>No real size yet</strong><span>Measure one thing with a ruler, then mark its two ends on the model.</span></>}
        {error && <span className="real-size-error" role="alert">{error}</span>}
      </div>
      <div className="real-size-actions">
        {realScale && <a className="button button-quiet" href={api.runArtifact(runId, 'real_scale/model_in_metres.obj')} download="model_in_metres.obj"><Download size={15} /> Model in metres</a>}
        {realScale && <button className="button button-quiet" disabled={busy} onClick={() => void remove()}>Remove size</button>}
        <button className="button button-secondary" disabled={busy} onClick={onStart}>{realScale ? 'Measure again' : 'Set real size'}</button>
      </div>
    </div>
  }
  const step = points.length === 0 ? 'Click one end of the thing you measured'
    : points.length === 1 ? 'Now click the other end' : 'How long is it in real life?'
  return <form className="real-size is-measuring" onSubmit={(event) => { event.preventDefault(); void save() }}>
    <Ruler size={20} aria-hidden="true" />
    <div className="real-size-copy" aria-live="polite">
      <strong>{step}</strong>
      <span>{points.length < 2 ? 'Longer is better: the full width of a laptop beats one key. You can still drag to turn the model.' : 'Click the model again to move the nearer mark.'}</span>
      {error && <span className="real-size-error" role="alert">{error}</span>}
    </div>
    <div className="real-size-actions">
      {points.length === 2 && <><input autoFocus inputMode="decimal" aria-label="Measured length" placeholder="32.5" value={length} onChange={(event) => setLength(event.target.value)} />
        <select aria-label="Unit" value={unit} onChange={(event) => setUnit(event.target.value as Unit)}>{Object.keys(UNITS).map((name) => <option key={name}>{name}</option>)}</select></>}
      {points.length > 0 && <button type="button" className="button button-quiet" disabled={busy} onClick={onClear}>Clear marks</button>}
      <button type="button" className="button button-quiet" disabled={busy} onClick={onClose}><X size={15} /> Cancel</button>
      {points.length === 2 && <button type="submit" className="button button-primary" disabled={busy}>{busy ? <span className="spinner small" /> : <Check size={15} />}{busy ? 'Saving' : 'Save size'}</button>}
    </div>
  </form>
}
