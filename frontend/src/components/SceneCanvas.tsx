import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { CityView } from '../scene/view'
import { footageUrl } from '../scene/footage'

type Props = { progressRef: RefObject<number>; sceneRef: RefObject<((progress: number) => void) | null>; paused: boolean; onReady: () => void; onUnavailable: () => void }

/** Owns the WebGL backdrop. It only draws while it is on screen and the tab is visible. */
export default function SceneCanvas({ progressRef, sceneRef, paused, onReady, onUnavailable }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const viewRef = useRef<CityView | null>(null)
  const onScreen = useRef(true)
  const pausedRef = useRef(paused)

  useEffect(() => {
    // Building the city is slow. Waiting a moment skips the throwaway mount React makes in development.
    let cancelled = false
    let cleanUp: (() => void) | undefined
    queueMicrotask(() => { if (!cancelled) cleanUp = setUp() })
    return () => { cancelled = true; cleanUp?.() }
    // The view is created once; later prop changes go through the effect below.
  }, [])

  const setUp = () => {
    const canvas = canvasRef.current
    const host = canvas?.parentElement
    if (!canvas || !host) return
    let view: CityView
    try {
      view = new CityView(canvas, { pointCount: window.innerWidth < 720 ? 170_000 : 420_000 })
    } catch {
      onUnavailable()
      return
    }
    viewRef.current = view
    view.setProgress(progressRef.current)
    sceneRef.current = (progress) => view.setProgress(progress)
    const sync = () => {
      if (onScreen.current && !pausedRef.current && !document.hidden) view.start()
      else view.stop()
    }
    const resize = new ResizeObserver(() => view.resize(host.clientWidth, host.clientHeight))
    resize.observe(host)
    const visibility = new IntersectionObserver(([entry]) => { onScreen.current = entry.isIntersecting; sync() })
    visibility.observe(host)
    document.addEventListener('visibilitychange', sync)
    const move = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return
      const box = canvas.getBoundingClientRect()
      const overControl = (event.target as Element | null)?.closest?.('button, a, .site-header, .story-copy')
      const inside = event.clientY < box.bottom && event.clientY > box.top
      if (!inside || overControl) view.setPointer(null)
      else view.setPointer(((event.clientX - box.left) / box.width) * 2 - 1, 1 - ((event.clientY - box.top) / box.height) * 2)
    }
    const leave = () => view.setPointer(null)
    const lost = (event: Event) => { event.preventDefault(); view.stop(); onUnavailable() }
    window.addEventListener('pointermove', move, { passive: true })
    document.documentElement.addEventListener('pointerleave', leave)
    canvas.addEventListener('webglcontextlost', lost)
    let ready = 0
    let waiting = 0
    let revealed = false
    const reveal = () => { if (revealed) return; revealed = true; clearTimeout(waiting); ready = requestAnimationFrame(() => onReady()) }
    let video: HTMLVideoElement | null = null
    if (footageUrl) {
      video = document.createElement('video')
      video.muted = video.loop = video.playsInline = true
      video.preload = 'auto'
      video.addEventListener('loadeddata', () => { view.setFootage(video, !revealed); reveal() }, { once: true })
      video.addEventListener('error', reveal, { once: true })
      video.src = footageUrl
      // Never hold the page back for a slow file.
      waiting = window.setTimeout(reveal, 2500)
    } else reveal()
    return () => {
      cancelAnimationFrame(ready)
      clearTimeout(waiting)
      video?.removeAttribute('src')
      video?.load()
      resize.disconnect()
      visibility.disconnect()
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('pointermove', move)
      document.documentElement.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('webglcontextlost', lost)
      viewRef.current = null
      sceneRef.current = null
      view.dispose()
    }
  }

  useEffect(() => {
    pausedRef.current = paused
    if (paused || document.hidden || !onScreen.current) viewRef.current?.stop()
    else viewRef.current?.start()
  }, [paused])

  return <canvas ref={canvasRef} aria-hidden="true" />
}
