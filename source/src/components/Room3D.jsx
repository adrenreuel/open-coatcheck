// 3D view of the bag room: the shelving unit, the floor spots in front of it,
// the walkway, and the overflow aisles across from it. Every spot is tappable.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { Focus, ShoppingBag } from 'lucide-react'
import { Html } from '@react-three/drei'
import { OrbitControls as ThreeOrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

const LETTERS = 'ABCDEFGHIJKL'
const FLOOR = [['FL', 'Floor back'], ['FM', 'Floor centre'], ['FR', 'Floor front']]
const AISLES = [['AZ', 'Aisle Z'], ['AY', 'Aisle Y'], ['AX', 'Aisle X']]

// Sizes in metres, roughly matching the real unit.
const CELL = 0.4 // small shelf width and height
const DEPTH = 0.45
const T = 0.025 // panel thickness
const PLINTH = 0.08
const FLOOR_DEPTH = 0.7
const WALKWAY = 1.1
const AISLE_HALF = 0.7 // each aisle is split into a front half (by the walkway) and a back half

const C = {
  wood: '#2a2f3a',
  inside: '#1b212c',
  insideHover: '#33508a',
  insideHas: '#25365a',
  ground: '#0a1120',
  tile: '#111d36',
  tileHover: '#1e3360',
  tileHas: '#18294a',
}


// Tag label for one spot (taps, drags and pinches pass through it to the 3D spot behind): always one tag (the lowest number), and when there are more,
// offset cards behind it and a badge with how many other tags are there.
function TagPills({ tags, onClick }) {
  const others = tags.length - 1
  const layers = Math.min(others, 2)
  return (
    <span className="pointer-events-none relative block" aria-label={tags.length === 1 ? 'Tag ' + tags[0] : tags.length + ' bags: ' + tags.join(', ')}>
      {Array.from({ length: layers }, (_, i) => (
        <span key={i} className="absolute inset-0 rounded bg-[#b8400f]" style={{ transform: `translate(${(i + 1) * 3}px, ${-(i + 1) * 3}px)`, zIndex: -i - 1 }} />
      ))}
      <span className="relative flex items-center gap-0.5 rounded bg-[#ff5a1f] px-1.5 py-0.5 text-[11px] font-bold leading-none text-white shadow tabular-nums"><ShoppingBag className="h-2.5 w-2.5" strokeWidth={2.75} />{tags[0]}</span>
      {others > 0 && (
        <span className="absolute -right-3 -top-3 flex h-4 min-w-4 items-center justify-center rounded-full bg-white px-1 text-[10px] font-bold leading-none text-slate-900 shadow tabular-nums">
          +{others}
        </span>
      )}
    </span>
  )
}

// Labels in the 3D scene are page text that gets scaled with the view. Drawing them
// at 3x and shrinking them back keeps the text sharp when you zoom in.
const LABEL_RES = 3
function Label3D({ distanceFactor, children, ...props }) {
  return (
    <Html {...props} distanceFactor={distanceFactor / LABEL_RES}>
      <div style={{ zoom: LABEL_RES }}>{children}</div>
    </Html>
  )
}

// Tap handling that works the same for mouse, pen and touch.
// A tap is a press and release on the same spot: little movement, short, and only one finger
// on the screen (so dragging to orbit or pinching to zoom never opens a spot).
const fingers = new Set()
let press = null
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => { fingers.add(e.pointerId); if (fingers.size > 1) press = null }, true)
  const lift = (e) => setTimeout(() => fingers.delete(e.pointerId), 0)
  window.addEventListener('pointerup', lift, true)
  window.addEventListener('pointercancel', lift, true)
}
function tapHandlers(id, onZone, setHover) {
  return {
    onPointerDown: (e) => {
      e.stopPropagation()
      press = fingers.size > 1 ? null : { id, x: e.clientX, y: e.clientY, t: performance.now(), pointer: e.pointerId }
    },
    onPointerUp: (e) => {
      e.stopPropagation()
      const p = press
      press = null
      if (!p || p.id !== id || p.pointer !== e.pointerId || fingers.size > 1) return
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 12 || performance.now() - p.t > 700) return
      if (e.pointerType !== 'mouse') {
        // after a touch, the browser sends a click to the same spot; swallow it so it can't
        // land on a button of the pop-up that is about to open under the finger
        const stop = (ev) => { ev.stopPropagation(); ev.preventDefault() }
        window.addEventListener('click', stop, { capture: true, once: true })
        setTimeout(() => window.removeEventListener('click', stop, true), 500)
      }
      onZone(id)
    },
    // hover highlight only for a mouse; on touch it would stick after the finger lifts
    onPointerOver: (e) => { e.stopPropagation(); if (e.pointerType === 'mouse') setHover(true) },
    onPointerOut: () => setHover(false),
  }
}

// One open compartment: a tappable inner volume, simple bag shapes, and tag pills on the front.
function Compartment({ id, x, y, w, h, tags, onZone }) {
  const [hover, setHover] = useState(false)
  return (
    <group position={[x, y, 0]}>
      <mesh
        {...tapHandlers(id, onZone, setHover)}
      >
        <boxGeometry args={[w - T, h - T, DEPTH - T]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      {/* back wall of the compartment shows hover and occupied states */}
      <mesh position={[0, 0, -DEPTH / 2 + T / 2 + 0.002]}>
        <planeGeometry args={[w - T, h - T]} />
        <meshStandardMaterial color={hover ? C.insideHover : tags.length ? C.insideHas : C.inside} roughness={0.9} />
      </mesh>
      {/* shelf floor of the compartment */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -h / 2 + T / 2 + 0.002, 0]}>
        <planeGeometry args={[w - T, DEPTH - T]} />
        <meshStandardMaterial color={hover ? C.insideHover : C.inside} roughness={0.9} />
      </mesh>
      {tags.length > 0 && (
        <Label3D position={[0, 0, DEPTH / 2 + 0.02]} center distanceFactor={7} zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
          <TagPills tags={tags} onClick={() => onZone(id)} />
        </Label3D>
      )}
    </group>
  )
}

// A flat spot on the floor.
function FloorTile({ id, label, x, z, w, d, tags, onZone }) {
  const [hover, setHover] = useState(false)
  return (
    <group position={[x, 0, z]}>
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.005, 0]}
        {...tapHandlers(id, onZone, setHover)}
      >
        <planeGeometry args={[w - 0.06, d - 0.06]} />
        <meshStandardMaterial color={hover ? C.tileHover : tags.length ? C.tileHas : C.tile} roughness={0.95} />
      </mesh>
      {tags.length > 0 && (
        <Label3D position={[0, 0.05, -d * 0.12]} center distanceFactor={7} zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
          <TagPills tags={tags} onClick={() => onZone(id)} />
        </Label3D>
      )}
      <Label3D position={[0, 0.01, d / 2 - 0.05]} center distanceFactor={6} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
        <span className="pointer-events-none whitespace-nowrap text-[11px] font-semibold text-slate-400">{label}</span>
      </Label3D>
    </group>
  )
}

function Panel({ args, position }) {
  return (
    <mesh position={position} castShadow receiveShadow>
      <boxGeometry args={args} />
      <meshStandardMaterial color={C.wood} roughness={0.8} />
    </mesh>
  )
}

// Camera controls. Uses three.js's own OrbitControls because it zooms toward the point
// you aim at for both the mouse wheel and a two-finger pinch (between the fingers).
// One finger or left mouse turns the view; two fingers or right mouse also slide it.
function Controls() {
  const { camera, gl, set, get } = useThree()
  const controls = useMemo(() => {
    const c = new ThreeOrbitControls(camera, gl.domElement)
    Object.assign(c, {
      zoomToCursor: true,
      enablePan: true,
      screenSpacePanning: true,
      enableDamping: true,
      dampingFactor: 0.12,
      minPolarAngle: 0.5,
      maxPolarAngle: 1.45,
      minAzimuthAngle: -0.8,
      maxAzimuthAngle: 0.8,
      minDistance: 0.8,
      maxDistance: 30,
    })
    return c
  }, [camera, gl])
  useEffect(() => {
    const prev = get().controls
    set({ controls })
    return () => { controls.dispose(); set({ controls: prev }) }
  }, [controls, set, get])
  useFrame(() => controls.update(), -1)
  return null
}

function Scene({ layout, byZone, onZone, resetKey, onMoved }) {
  const cols = layout.cols, rows = layout.rows, big = layout.big
  const smallW = cols * CELL
  const tallW = big ? +(smallW / 1.7).toFixed(2) : 0
  const totalW = smallW + tallW
  const H = rows * CELL
  const x0 = -totalW / 2 // left edge of the unit
  const y0 = PLINTH

  const panels = useMemo(() => {
    const p = []
    // outer box and back
    p.push({ args: [totalW + T, T, DEPTH], position: [0, y0 + H, 0] })
    p.push({ args: [totalW + T, T, DEPTH], position: [0, y0, 0] })
    p.push({ args: [T, H, DEPTH], position: [x0, y0 + H / 2, 0] })
    p.push({ args: [T, H, DEPTH], position: [x0 + totalW, y0 + H / 2, 0] })
    p.push({ args: [totalW, H, T], position: [0, y0 + H / 2, -DEPTH / 2] })
    p.push({ args: [totalW + T, PLINTH, DEPTH - 0.06], position: [0, PLINTH / 2, -0.03] })
    // small shelf grid
    for (let c = 1; c <= cols; c++) p.push({ args: [T, H, DEPTH], position: [x0 + c * CELL, y0 + H / 2, 0] })
    for (let r = 1; r < rows; r++) p.push({ args: [smallW, T, DEPTH], position: [x0 + smallW / 2, y0 + r * CELL, 0] })
    // tall shelves
    for (let i = 1; i < big; i++) p.push({ args: [tallW, T, DEPTH], position: [x0 + smallW + tallW / 2, y0 + (i * H) / big, 0] })
    return p
  }, [cols, rows, big, totalW, smallW, tallW, H, x0, y0])

  const front = DEPTH / 2
  const floorZ = front + FLOOR_DEPTH / 2 + 0.05
  const aisleStart = front + 0.05 + FLOOR_DEPTH + WALKWAY
  const aisleEnd = aisleStart + AISLE_HALF * 2
  // The three aisles are the same width and together span Floor back and Floor centre.
  const aisleW = (totalW * 2) / 3 / 3

  return (
    <>
      <hemisphereLight args={['#c8d8ff', '#0a1120', 0.9]} />
      <directionalLight position={[3, 6, 5]} intensity={1.6} />
      <directionalLight position={[-4, 3, 3]} intensity={0.5} color="#9cc2ff" />

      {/* ground */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 1.4]}>
        <planeGeometry args={[totalW + 3, 6]} />
        <meshStandardMaterial color={C.ground} roughness={1} />
      </mesh>

        <group>
          {panels.map((p, i) => <Panel key={i} {...p} />)}

          {/* small shelves */}
          {Array.from({ length: rows }, (_, r) =>
            Array.from({ length: cols }, (_, c) => {
              const id = LETTERS[c] + (r + 1)
              return (
                <Compartment key={id} id={id} w={CELL} h={CELL}
                  x={x0 + c * CELL + CELL / 2} y={y0 + H - r * CELL - CELL / 2}
                  tags={byZone[id] || []} onZone={onZone} />
              )
            })
          )}
          {/* tall shelves */}
          {Array.from({ length: big }, (_, i) => {
            const id = 'S' + (i + 1)
            const h = H / big
            return (
              <Compartment key={id} id={id} w={tallW} h={h}
                x={x0 + smallW + tallW / 2} y={y0 + H - i * h - h / 2}
                tags={byZone[id] || []} onZone={onZone} />
            )
          })}

          {/* floor spots in front of the unit */}
          {FLOOR.map(([id, label], i) => (
            <FloorTile key={id} id={id} label={label} w={totalW / 3} d={FLOOR_DEPTH}
              x={x0 + totalW / 6 + (i * totalW) / 3} z={floorZ} tags={byZone[id] || []} onZone={onZone} />
          ))}

          {/* aisles across the walkway */}
          {AISLES.map(([id, label], i) =>
            [['F', 'front', 0.5], ['B', 'back', 1.5]].map(([end, word, k]) => (
              <FloorTile key={id + end} id={id + end} label={label + ' ' + word} w={aisleW} d={AISLE_HALF}
                x={x0 + aisleW * (i + 0.5)} z={aisleStart + AISLE_HALF * k} tags={byZone[id + end] || []} onZone={onZone} />
            ))
          )}
        </group>

      {/* column letters, row numbers, tall shelf numbers, walkway */}
      {Array.from({ length: cols }, (_, c) => (
        <Label3D key={'c' + c} position={[x0 + c * CELL + CELL / 2, y0 + H + 0.1, front]} center distanceFactor={6} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
          <span className="pointer-events-none text-xs font-semibold text-slate-400">{LETTERS[c]}</span>
        </Label3D>
      ))}
      {Array.from({ length: rows }, (_, r) => (
        <Label3D key={'r' + r} position={[x0 - 0.12, y0 + H - r * CELL - CELL / 2, front]} center distanceFactor={6} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
          <span className="pointer-events-none text-xs font-semibold text-slate-400">{r + 1}</span>
        </Label3D>
      ))}
      {Array.from({ length: big }, (_, i) => (
        <Label3D key={'t' + i} position={[x0 + totalW + 0.12, y0 + H - (i + 0.5) * (H / big), front]} center distanceFactor={6} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
          <span className="pointer-events-none text-xs font-semibold text-slate-400">{i + 1}</span>
        </Label3D>
      ))}
      {big > 0 && (
        <Label3D position={[x0 + smallW + tallW / 2, y0 + H + 0.1, front]} center distanceFactor={6} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
          <span className="pointer-events-none whitespace-nowrap text-xs font-semibold text-slate-400">Tall shelves</span>
        </Label3D>
      )}
      <Label3D position={[0, 0.01, front + 0.05 + FLOOR_DEPTH + WALKWAY / 2]} center distanceFactor={6} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
        <span className="pointer-events-none text-xs font-medium tracking-wide text-slate-500">Walkway</span>
      </Label3D>

      <CameraRig box={[[x0 - 0.25, 0, -DEPTH / 2], [x0 + totalW + 0.25, y0 + H + 0.2, aisleEnd + 0.15]]} resetKey={resetKey} onMoved={onMoved} />
      <Controls />
    </>
  )
}

// Home view: straight on to the shelving unit, framed to fill the screen.
// Applied instantly on load, and animated back when the reset button is pressed.
function CameraRig({ box, resetKey, onMoved }) {
  const { camera, controls, size } = useThree()
  const anim = useRef(null)
  const moved = useRef(false)

  // Face the unit straight on from slightly above, as close as possible while every
  // corner of the room (shelves, floor spots, walkway, aisles) stays on screen.
  const home = () => {
    const [mn, mx] = box
    const corners = []
    for (const x of [mn[0], mx[0]]) for (const y of [mn[1], mx[1]]) for (const z of [mn[2], mx[2]]) corners.push(new THREE.Vector3(x, y, z))
    const target = new THREE.Vector3(0, (mn[1] + mx[1]) / 2 - 0.15, (mn[2] + mx[2]) / 2 - 0.2)
    const dir = new THREE.Vector3(0, 0.55, 1).normalize()
    const cam = camera.clone()
    cam.aspect = size.width / size.height
    cam.updateProjectionMatrix()
    const fits = (d) => {
      cam.position.copy(target).addScaledVector(dir, d)
      cam.lookAt(target)
      cam.updateMatrixWorld()
      return corners.every((c) => {
        const p = c.clone().project(cam)
        return Math.abs(p.x) <= 0.94 && Math.abs(p.y) <= 0.9 && p.z < 1
      })
    }
    let lo = 1, hi = 40
    for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (fits(m)) hi = m; else lo = m }
    return { pos: target.clone().addScaledVector(dir, hi), target }
  }

  // set the home view right away (before the first paint), and again on resize while untouched
  useLayoutEffect(() => {
    if (!controls || moved.current) return
    const h = home()
    camera.position.copy(h.pos)
    controls.target.copy(h.target)
    controls.update()
  }, [controls, size.width, size.height, ...box.flat()])

  // any drag or pinch by the user counts as moving away from home
  useEffect(() => {
    if (!controls) return
    const start = () => { moved.current = true; anim.current = null; onMoved(true) }
    controls.addEventListener('start', start)
    return () => controls.removeEventListener('start', start)
  }, [controls, onMoved])

  // reset button: glide back home
  useEffect(() => {
    if (!resetKey || !controls) return
    const h = home()
    anim.current = { t: 0, fromPos: camera.position.clone(), fromTarget: controls.target.clone(), to: h }
  }, [resetKey])

  useFrame((_, dt) => {
    const a = anim.current
    if (!a || !controls) return
    a.t = Math.min(1, a.t + dt / 0.6)
    const e = 1 - Math.pow(1 - a.t, 3)
    camera.position.lerpVectors(a.fromPos, a.to.pos, e)
    controls.target.lerpVectors(a.fromTarget, a.to.target, e)
    controls.update()
    if (a.t >= 1) { anim.current = null; moved.current = false; onMoved(false) }
  })
  return null
}

export default function Room3D({ layout, byZone, onZone }) {
  // Keep the scene hidden until the camera is placed, so labels do not jump on load.
  const [ready, setReady] = useState(false)
  const [moved, setMoved] = useState(false)
  const [resetKey, setResetKey] = useState(0)
  return (
    <div className="relative h-full w-full transition-opacity duration-300" style={{ opacity: ready ? 1 : 0 }}>
      <Canvas
        dpr={[1, 2]}
        camera={{ position: [0, 1.4, 6], fov: 40 }}
        gl={{ antialias: true, alpha: true }}
        style={{ touchAction: 'none' }}
        onCreated={() => setTimeout(() => setReady(true), 150)}
      >
        <Scene layout={layout} byZone={byZone} onZone={onZone} resetKey={resetKey} onMoved={setMoved} />
      </Canvas>
      <button
        onClick={() => setResetKey((k) => k + 1)}
        aria-label="Reset view"
        className={
          'absolute bottom-5 right-5 flex h-12 items-center gap-2 rounded-full bg-secondary/90 px-5 text-sm font-semibold text-secondary-foreground shadow-lg backdrop-blur transition-all duration-200 active:scale-95 ' +
          (moved ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-3 opacity-0')
        }
      >
        <Focus className="h-5 w-5" /> Reset view
      </button>
    </div>
  )
}
