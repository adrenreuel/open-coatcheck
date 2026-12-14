// Map-style view for the shelf layout. The layout is drawn at a comfortable width
// (never squashed), then scaled to fit the screen. Drag to move around, pinch or
// scroll-wheel to zoom, and "Reset view" to fit it again. Taps still reach the
// buttons inside; a drag or pinch never counts as a tap.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Focus } from 'lucide-react'
import { cn } from '@/lib/utils'

export default function PanZoom({ minWidth = 700, maxWidth = 1150, className, children }) {
  const box = useRef(null)
  const inner = useRef(null)
  const t = useRef({ x: 0, y: 0, s: 1 })
  const fitT = useRef({ x: 0, y: 0, s: 1 })
  const size = useRef({ w: 0, h: 0, cw: 0, ch: 0 })
  const touched = useRef(false)
  const [moved, setMoved] = useState(false)

  // While moving, the browser keeps the map as one picture so it moves smoothly.
  // Once it stops, that hint is dropped so the text is redrawn sharp at the new size.
  const settle = useRef(null)
  const moving = useCallback(() => {
    const el = inner.current
    if (!el) return
    el.style.willChange = 'transform'
    clearTimeout(settle.current)
    settle.current = setTimeout(() => { if (inner.current) inner.current.style.willChange = 'auto' }, 200)
  }, [])

  const apply = useCallback((next, animate) => {
    t.current = next
    const el = inner.current
    if (!el) return
    el.style.transition = animate ? 'transform 300ms cubic-bezier(.2,.8,.2,1)' : 'none'
    el.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.s})`
    moving()
  }, [moving])

  // keep the layout reachable: it can't be dragged fully off screen
  const clampScale = useCallback((s) => {
    const lo = fitT.current.s * 0.8
    return Math.min(Math.max(s, lo), Math.max(3, lo * 5))
  }, [])
  const clamp = useCallback((n) => {
    const { w, h, cw, ch } = size.current
    const s = clampScale(n.s)
    const m = 60
    const sw = w * s, sh = h * s
    const x = Math.min(Math.max(n.x, Math.min(0, cw - sw) - m), Math.max(0, cw - sw) + m)
    const y = Math.min(Math.max(n.y, Math.min(0, ch - sh) - m), Math.max(0, ch - sh) + m)
    return { x, y, s }
  }, [clampScale])

  const measure = useCallback(() => {
    const b = box.current, c = inner.current
    if (!b || !c) return
    const cw = b.clientWidth, ch = b.clientHeight
    const w = Math.min(Math.max(cw, minWidth), maxWidth)
    c.style.width = w + 'px'
    const h = c.offsetHeight
    size.current = { w, h, cw, ch }
    const s = Math.min(cw / w, ch / h, 1)
    fitT.current = { s, x: (cw - w * s) / 2, y: Math.max(0, (ch - h * s) / 2) }
    if (!touched.current) apply(fitT.current)
  }, [minWidth, maxWidth, apply])

  useLayoutEffect(() => {
    measure()
    const ro = new ResizeObserver(() => measure())
    ro.observe(box.current)
    ro.observe(inner.current)
    return () => ro.disconnect()
  }, [measure])

  const markMoved = () => {
    if (!touched.current) { touched.current = true; setMoved(true) }
  }

  // gestures
  useEffect(() => {
    const b = box.current
    const pts = new Map()
    let g = null // current gesture

    const local = (e) => {
      const r = b.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }
    const swallowClick = () => {
      const stop = (e) => { e.stopPropagation(); e.preventDefault() }
      b.addEventListener('click', stop, true)
      setTimeout(() => b.removeEventListener('click', stop, true), 0)
    }

    const down = (e) => {
      // a primary pointer starts a fresh gesture: forget any pointer whose 'up' was lost
      if (e.isPrimary) { pts.clear(); g = null }
      pts.set(e.pointerId, local(e))
      if (pts.size === 1) {
        g = { kind: 'pan', start: local(e), from: { ...t.current }, active: false }
      } else if (pts.size === 2) {
        const [a, c] = [...pts.values()]
        const mid = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 }
        const from = { ...t.current }
        g = { kind: 'pinch', dist: Math.hypot(a.x - c.x, a.y - c.y) || 1, mid, from, active: true,
          anchor: { x: (mid.x - from.x) / from.s, y: (mid.y - from.y) / from.s } }
        for (const id of pts.keys()) { try { b.setPointerCapture(id) } catch (_) {} }
      }
    }
    const move = (e) => {
      if (!pts.has(e.pointerId) || !g) return
      pts.set(e.pointerId, local(e))
      if (g.kind === 'pan' && pts.size === 1) {
        const p = local(e)
        const dx = p.x - g.start.x, dy = p.y - g.start.y
        if (!g.active) {
          if (Math.hypot(dx, dy) < 8) return
          g.active = true
          try { b.setPointerCapture(e.pointerId) } catch (_) {}
        }
        markMoved()
        apply(clamp({ s: g.from.s, x: g.from.x + dx, y: g.from.y + dy }))
      } else if (g.kind === 'pinch' && pts.size >= 2) {
        const [a, c] = [...pts.values()]
        const dist = Math.hypot(a.x - c.x, a.y - c.y)
        const mid = { x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 }
        const s = clampScale(g.from.s * (dist / g.dist))
        markMoved()
        apply(clamp({ s, x: mid.x - g.anchor.x * s, y: mid.y - g.anchor.y * s }))
      }
    }
    const up = (e) => {
      if (!pts.has(e.pointerId)) return
      pts.delete(e.pointerId)
      if (g?.active) swallowClick()
      if (pts.size === 1 && g?.kind === 'pinch') {
        // one finger left after a pinch: carry on panning from here
        const p = [...pts.values()][0]
        g = { kind: 'pan', start: p, from: { ...t.current }, active: true }
      } else if (pts.size === 0) g = null
    }
    const wheel = (e) => {
      e.preventDefault()
      const p = local(e)
      const from = t.current
      const s = clampScale(from.s * Math.exp(-e.deltaY * 0.0015))
      const ax = (p.x - from.x) / from.s, ay = (p.y - from.y) / from.s
      markMoved()
      apply(clamp({ s, x: p.x - ax * s, y: p.y - ay * s }))
    }

    b.addEventListener('pointerdown', down)
    b.addEventListener('pointermove', move)
    b.addEventListener('pointerup', up)
    b.addEventListener('pointercancel', up)
    b.addEventListener('wheel', wheel, { passive: false })
    return () => {
      b.removeEventListener('pointerdown', down)
      b.removeEventListener('pointermove', move)
      b.removeEventListener('pointerup', up)
      b.removeEventListener('pointercancel', up)
      b.removeEventListener('wheel', wheel)
    }
  }, [apply, clamp, clampScale])

  const reset = () => {
    touched.current = false
    setMoved(false)
    apply(fitT.current, true)
  }

  return (
    <div ref={box} className={cn('relative min-h-0 overflow-hidden', className)} style={{ touchAction: 'none' }}>
      <div ref={inner} className="absolute left-0 top-0 origin-top-left">
        {children}
      </div>
      <button
        onClick={reset}
        aria-label="Reset view"
        className={cn(
          'absolute bottom-3 right-3 z-10 flex h-11 items-center gap-2 rounded-full bg-secondary/90 px-4 text-sm font-semibold text-secondary-foreground shadow-lg backdrop-blur transition-all duration-200 active:scale-95',
          moved ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-3 opacity-0'
        )}
      >
        <Focus className="h-5 w-5" /> Reset view
      </button>
    </div>
  )
}
