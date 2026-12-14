import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, ArrowUpFromLine, ChevronLeft, Delete, Plus, LogOut, ArrowRight, Check, Undo2, SearchX, Search, Box, LayoutGrid, ShoppingBag, Trash2, History, List, Info } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogClose } from '@/components/ui/dialog'
import { Toast } from '@/components/ui/sonner-lite'
import PanZoom from '@/components/PanZoom'
import { cn } from '@/lib/utils'
import { useStore, putBag, delBag, checkoutBag, undoCheckout, signIn } from '@/lib/store'

const Room3D = lazy(() => import('@/components/Room3D'))
const hasWebGL = (() => {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')) } catch (e) { return false }
})()
const LETTERS = 'ABCDEFGHIJKL'
const FLOOR = [['FL', 'Floor back'], ['FM', 'Floor centre'], ['FR', 'Floor front']]
// Overflow aisles across the walkway, left to right.
const AISLES = [['AZ', 'Aisle Z'], ['AY', 'Aisle Y'], ['AX', 'Aisle X']]
// Each aisle is about 20 ft long, so it is split in two: front (the end by the walkway) and back.
const AISLE_ZONES = AISLES.flatMap(([id, n]) => [[id + 'F', n + ' front'], [id + 'B', n + ' back']])
// The three aisles are the same width and together span Floor back and Floor centre:
// two thirds of the floor row (minus one gap), as a CSS width relative to the row.
const AISLE_SPAN = 'calc((100% - 2 * 0.375rem) * 0.66667 + 0.375rem)'
const tallFr = (layout) => (layout.cols / 1.7).toFixed(2)
const Walkway = () => (
  <div className="flex items-center gap-3 py-1 text-xs font-medium text-muted-foreground/70">
    <span className="h-px flex-1 bg-border" />Walkway<span className="h-px flex-1 bg-border" />
  </div>
)
const zname = (id) => {
  const f = [...FLOOR, ...AISLE_ZONES].find(([z]) => z === id)
  if (f) return f[1]
  if (/^S\d+$/.test(id)) return 'Shelf ' + id.slice(1)
  return id
}
// "8:42 PM" today, "Dec 12, 8:42 PM" on other days
const clock = (ts) => {
  const d = new Date(ts)
  const t = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return d.toDateString() === new Date().toDateString() ? t : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' + t
}
// always with the date: "Dec 13, 8:41 PM"
const dateTime = (ts) => {
  const d = new Date(ts)
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}
// how long a bag stayed: "23 min", "1 h 5 min"
const duration = (a, b) => {
  const m = Math.max(0, Math.round((b - a) / 60000))
  return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min'
}
// "just now", "12 min ago", "1 h 5 min ago"
const ago = (at) => {
  const m = Math.max(0, Math.round((Date.now() - at) / 60000))
  if (m < 1) return 'just now'
  if (m < 60) return m + ' min ago'
  return Math.floor(m / 60) + ' h ' + (m % 60) + ' min ago'
}
const longName = (id) => (/^[A-L]\d$/.test(id) ? 'Shelf ' + id : zname(id))

export default function App() {
  const { bags, layout, history, offline, auth } = useStore()
  const [screen, setScreen] = useState('home') // home | map | room
  const [mode, setMode] = useState('drop') // drop | find
  const [tag, setTag] = useState('')
  const [picked, setPicked] = useState(null)
  const [pad, setPad] = useState(null) // null | {mode:'drop'|'find'|'assign', zone}
  const [spot, setSpot] = useState(null)
  const [confirm, setConfirm] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [showList, setShowList] = useState(false)
  const [toast, setToast] = useState(null)
  const [found, setFound] = useState(null)
  const [pickedUp, setPickedUp] = useState(false)
  const toastT = useRef(null)

  const byZone = useMemo(() => {
    const m = {}
    Object.values(bags).sort((a, b) => +a.tag - +b.tag).forEach((b) => (m[b.zone] = m[b.zone] || []).push(b.tag))
    return m
  }, [bags])
  const total = Object.keys(bags).length

  function notify(msg, undo) {
    clearTimeout(toastT.current)
    setToast({ msg, undo })
    toastT.current = setTimeout(() => setToast(null), 5000)
  }
  function home() {
    setScreen('home'); setTag(''); setPicked(null); setPad(null); setSpot(null); setFound(null); setPickedUp(false)
  }

  async function save(t, zone) {
    const prev = bags[t] ? { ...bags[t] } : null
    const b = { tag: t, zone, at: prev?.at || Date.now() } // moving a bag keeps its check-in time
    notify(prev ? `${t} moved to ${longName(zone)}` : `${t} saved in ${longName(zone)}`, () => (prev ? putBag(prev) : delBag(t)))
    try { await putBag(b) } catch (e) { notify('Could not save. Try again.') }
  }
  async function checkout(t) {
    if (!bags[t]) return
    const { rec, done } = checkoutBag(t)
    notify(`${t} picked up`, () => undoCheckout(rec))
    try { await done } catch (e) { notify('Could not update. Try again.') }
  }
  async function clearAll() {
    const all = Object.values(bags).map((b) => ({ ...b }))
    setConfirm(false)
    notify(`Cleared ${all.length} bags`, async () => { for (const b of all) await putBag(b) })
    for (const b of all) { try { await delBag(b.tag) } catch (e) {} }
  }

  // keypad result
  function submitPad(t) {
    if (pad.mode === 'assign') { save(t, pad.zone); setPad(null); return }
    if (pad.mode === 'find') {
      // Assume the guest is collecting it: check it out right away.
      const { rec, done } = checkoutBag(t)
      setFound(rec); setPickedUp(true)
      done.catch(() => notify('Could not update. Try again.'))
    }
    setMode(pad.mode); setTag(t); setPicked(null); setPad(null); setScreen('map')
  }
  function cancelPickup() {
    if (!found) return
    setPickedUp(false)
    undoCheckout(found).catch(() => notify('Could not update. Try again.'))
  }
  function redoPickup() {
    if (!found) return
    setPickedUp(true)
    const { rec, done } = checkoutBag(found.tag)
    if (rec) setFound(rec)
    done.catch(() => notify('Could not update. Try again.'))
  }

  if (auth === 'checking') return <div className="min-h-full" />
  if (auth === 'needed') return <SignIn offline={offline} />

  return (
    <div className="flex min-h-full flex-col">
      {screen === 'home' && (
        <Home
          total={total}
          offline={offline}
          onDrop={() => setPad({ mode: 'drop' })}
          onFind={() => setPad({ mode: 'find' })}
          onAll={() => setScreen('room')}
          onHistory={() => setShowHistory(true)}
        />
      )}

      {screen === 'map' && (
        <MapScreen
          layout={layout}
          bags={bags}
          byZone={byZone}
          mode={mode}
          tag={tag}
          picked={picked}
          onPick={setPicked}
          onBack={home}
          onSave={() => { save(tag, picked); home() }}
          found={found}
          pickedUp={pickedUp}
          onCancelPickup={cancelPickup}
          onRedoPickup={redoPickup}
        />
      )}

      {screen === 'room' && (
        <RoomScreen
          layout={layout}
          byZone={byZone}
          total={total}
          onBack={home}
          onList={() => setShowList(true)}
          onZone={(z) => (byZone[z]?.length ? setSpot(z) : setPad({ mode: 'assign', zone: z }))}
        />
      )}

      <PadDialog pad={pad} bags={bags} onClose={() => setPad(null)} onSubmit={submitPad} />

      <Dialog open={!!spot} onOpenChange={(o) => !o && setSpot(null)}>
        <DialogContent className="max-w-sm gap-5">
          <DialogHeader className="items-center space-y-1.5 text-center sm:text-center">
            <DialogTitle className="text-2xl">{spot && longName(spot)}</DialogTitle>
            <DialogDescription asChild>
              <div className="flex justify-center pt-1">
                <span className="inline-flex items-center gap-2 rounded-full bg-primary/15 py-1 pl-1 pr-3.5 text-sm font-semibold text-primary">
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-primary-foreground">
                    <ShoppingBag className="h-3.5 w-3.5" strokeWidth={2.5} />
                  </span>
                  {(byZone[spot] || []).length} {(byZone[spot] || []).length === 1 ? 'bag' : 'bags'} in this zone
                </span>
              </div>
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            {(byZone[spot] || []).map((t) => (
              <div key={t} className="flex items-center justify-between gap-3 rounded-xl bg-secondary/50 p-3 pl-4">
                <div className="flex min-w-0 flex-col items-center gap-1">
                  <TagBadge t={t} className="rounded-lg px-2.5 py-1 text-2xl" />
                  {bags[t]?.at && <span className="text-xs text-muted-foreground">{dateTime(bags[t].at)}</span>}
                </div>
                <Button
                  variant="success"
                  className="h-12 shrink-0 gap-2.5 rounded-full pl-1.5 pr-5 text-[15px] font-semibold shadow-lg shadow-success/20 [&_svg]:size-[18px]"
                  onClick={() => { checkout(t); if ((byZone[spot] || []).length <= 1) setSpot(null) }}
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/15"><LogOut strokeWidth={2.5} /></span>
                  Check out
                </Button>
              </div>
            ))}
          </div>
          <Button variant="secondary" size="xl" className="text-base [&_svg]:size-5" onClick={() => { const z = spot; setSpot(null); setPad({ mode: 'assign', zone: z }) }}>
            <Plus /> Add another bag
          </Button>
        </DialogContent>
      </Dialog>

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-2xl">Clear all bags?</DialogTitle>
            <DialogDescription>{total} {total === 1 ? 'bag' : 'bags'} will be removed.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-row gap-2">
            <DialogClose asChild><Button variant="secondary" size="xl" className="flex-1">Cancel</Button></DialogClose>
            <Button variant="destructive" size="xl" className="flex-1" onClick={clearAll}>Clear all</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showList} onOpenChange={setShowList}>
        <DialogContent className="flex max-h-[calc(100%-2rem)] max-w-md flex-col gap-4 overflow-hidden">
          <DialogHeader>
            <DialogTitle className="text-2xl">{total} {total === 1 ? 'bag' : 'bags'} checked in now</DialogTitle>
          </DialogHeader>
          <div className="-mx-2 flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-2">
            {total === 0 && <p className="py-10 text-center text-sm text-muted-foreground">No bags checked in.</p>}
            {Object.values(bags).sort((a, b) => +a.tag - +b.tag).map((b) => (
              <div key={b.tag} className="flex items-center gap-3 rounded-xl bg-secondary/50 py-2 pl-3 pr-2">
                <TagBadge t={b.tag} className="px-2 py-0.5 text-base" />
                <button className="min-w-0 flex-1 text-left" onClick={() => { setShowList(false); setSpot(b.zone) }}>
                  <p className="whitespace-nowrap text-sm font-semibold">{longName(b.zone)}</p>
                  {b.at && <p className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">{dateTime(b.at)}</p>}
                </button>
                <Button
                  variant="success"
                  className="h-10 shrink-0 gap-2 rounded-full p-1 text-sm font-semibold sm:pr-4 [&_svg]:size-4"
                  onClick={() => checkout(b.tag)}
                  aria-label={'Check out ' + b.tag}
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/15"><LogOut strokeWidth={2.5} /></span>
                  <span className="hidden sm:inline">Check out</span>
                </Button>
              </div>
            ))}
          </div>
          {total > 0 && (
            <Button
              variant="ghost"
              size="lg"
              className="h-11 text-destructive hover:bg-destructive/10 hover:text-destructive [&_svg]:size-5"
              onClick={() => { setShowList(false); setConfirm(true) }}
            >
              <Trash2 /> Clear all
            </Button>
          )}
        </DialogContent>
      </Dialog>

      <HistoryDialog open={showHistory} onClose={() => setShowHistory(false)} bags={bags} history={history} />


      <Toast toast={toast} onAction={() => { toast?.undo?.(); setToast(null) }} />
    </div>
  )
}

// Home screen icons: the arrow moves gently toward (drop off) or away from (pick up) the line, which stays still.
const iconProps = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.25, strokeLinecap: 'round', strokeLinejoin: 'round', overflow: 'visible' }
function DropIcon({ className }) {
  return (
    <svg {...iconProps} className={className} aria-hidden="true">
      <g className="animate-nudgedown motion-reduce:animate-none"><path d="M12 15V3" /><path d="m6 9 6 6 6-6" /></g>
      <path d="M19 21H5" />
    </svg>
  )
}
function PickIcon({ className }) {
  return (
    <svg {...iconProps} className={className} aria-hidden="true">
      <g className="animate-nudgeup motion-reduce:animate-none"><path d="m18 9-6-6-6 6" /><path d="M12 3v14" /></g>
      <path d="M5 21h14" />
    </svg>
  )
}

function Home({ total, offline, onDrop, onFind, onAll, onHistory }) {
  return (
    <div className="relative flex flex-1 flex-col items-center justify-center gap-5 p-6">
      <Button variant="secondary" className="absolute left-4 top-4 h-12 rounded-xl px-3 text-base sm:px-4 [&_svg]:size-6" onClick={onHistory} aria-label="History">
        <History /> <span className="hidden sm:inline">History</span>
      </Button>
      <div className="grid w-full max-w-3xl grid-cols-1 gap-4 sm:grid-cols-2">
        <button onClick={onDrop} className="group flex min-h-[240px] flex-col justify-between rounded-2xl bg-primary p-7 text-left text-primary-foreground shadow-lg transition active:scale-[.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <DropIcon className="h-16 w-16" />
          <span className="text-5xl font-bold tracking-tight">Drop off</span>
        </button>
          <button onClick={onFind} className="flex min-h-[240px] flex-col justify-between rounded-2xl bg-secondary/60 p-7 text-left shadow-lg transition active:scale-[.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <PickIcon className="h-16 w-16 text-primary" />
            <span className="text-5xl font-bold tracking-tight">Pick up</span>
          </button>
      </div>
      <Button variant="white" className="mt-2 h-12 w-full max-w-[300px] rounded-full text-base font-semibold [&_svg]:size-5" onClick={onAll}>
        <ShoppingBag className="text-primary" strokeWidth={2.25} />
        All bags
        {total > 0 && <Badge className="rounded-full px-2.5 text-sm">{total}</Badge>}
      </Button>
      {offline && <span className="text-sm font-medium text-destructive">Offline</span>}
    </div>
  )
}

// Staff passcode screen, shown when the app is online and this iPad is not signed in yet.
function SignIn({ offline }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function submit(e) {
    e.preventDefault()
    if (!code || busy) return
    setBusy(true)
    setErr('')
    const msg = await signIn(code)
    setBusy(false)
    if (msg) { setErr(msg); setCode('') }
  }
  return (
    <form onSubmit={submit} className="flex min-h-full flex-col items-center justify-center gap-5 p-6">
      <ShoppingBag className="h-14 w-14 text-[#ff5a1f]" strokeWidth={2} />
      <div className="text-center">
        <h1 className="text-3xl font-bold tracking-tight">Open Coatcheck</h1>
        <p className="mt-1 text-muted-foreground">Enter the staff passcode</p>
      </div>
      <input
        type="password"
        inputMode="numeric"
        autoComplete="current-password"
        autoFocus
        value={code}
        onChange={(e) => { setCode(e.target.value); setErr('') }}
        aria-label="Passcode"
        className="h-14 w-full max-w-[300px] rounded-xl bg-secondary px-4 text-center text-xl tracking-widest outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <Button type="submit" size="xl" className="w-full max-w-[300px] rounded-xl text-lg" disabled={!code || busy}>
        {busy ? 'Signing in' : 'Sign in'}
      </Button>
      <p className="h-5 text-sm font-medium text-destructive">{err || (offline ? 'Offline' : '')}</p>
    </form>
  )
}

// Orange tag number with a bag icon, used everywhere a tag is shown.
function TagBadge({ t, className }) {
  return (
    <Badge variant="tag" className={cn('gap-1 tabular-nums', className)}>
      <ShoppingBag className="h-[0.85em] w-[0.85em] shrink-0" strokeWidth={2.5} />
      {t}
    </Badge>
  )
}

function TopBar({ onBack, children }) {
  return (
    <div className="relative flex min-h-[64px] min-w-0 items-center gap-2 px-3 py-2.5 sm:min-h-[72px] sm:gap-3 sm:px-5 sm:py-3">
      <Button variant="secondary" size="lg" className="h-11 shrink-0 px-3 text-base sm:px-4 [&_svg]:size-5" onClick={onBack} aria-label="Back">
        <ChevronLeft /> <span className="hidden sm:inline">Back</span>
      </Button>
      {children}
    </div>
  )
}

function Shelving({ layout, renderZone }) {
  const cubbies = []
  for (let r = 1; r <= layout.rows; r++) for (let c = 0; c < layout.cols; c++) cubbies.push(LETTERS[c] + r)
  const tall = Array.from({ length: layout.big }, (_, i) => 'S' + (i + 1))
  // Shelves and aisles share one column grid, so Aisle Z lines up with columns A to D.
  const tmpl = `repeat(${layout.cols},minmax(0,1fr))` + (layout.big ? ` minmax(0,${tallFr(layout)}fr)` : '')
  return (
    <div className="flex flex-col gap-2.5">
      <Card className="grid gap-1.5 border-0 bg-card/60 p-2.5 shadow-none" style={{ gridTemplateColumns: tmpl }}>
        {layout.big > 0 && (
          <div className="grid gap-1.5" style={{ gridColumn: layout.cols + 1, gridRow: `1 / span ${layout.rows}`, gridTemplateRows: `repeat(${layout.big},minmax(0,1fr))` }}>
            {tall.map((t) => renderZone(t, zname(t), 'tall'))}
          </div>
        )}
        {cubbies.map((c) => renderZone(c, c, 'cubby'))}
      </Card>
      <Card className="grid grid-cols-3 gap-1.5 border-0 bg-card/60 p-2.5 shadow-none">
        {FLOOR.map(([f, n]) => renderZone(f, n, 'floor'))}
      </Card>
      <Walkway />
      <Card className="flex border-0 bg-card/60 p-2.5 shadow-none">
        <div className="grid shrink-0 grid-cols-3 gap-1.5" style={{ width: AISLE_SPAN }}>
          {AISLES.map(([a, n]) => renderZone(a + 'F', n + ' front', 'floor'))}
          {AISLES.map(([a, n]) => renderZone(a + 'B', n + ' back', 'floor'))}
        </div>
      </Card>
    </div>
  )
}

const zoneBase =
  'relative flex flex-col items-center justify-center gap-0.5 rounded-lg bg-secondary/50 p-1.5 text-secondary-foreground transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default'

function MapScreen({ layout, bags, byZone, mode, tag, picked, onPick, onBack, onSave, found, pickedUp, onCancelPickup, onRedoPickup }) {
  const find = mode === 'find'
  const cur = find ? found : bags[tag]
  const count = useAutoReturn(find, onBack)
  return (
    <>
      {count !== null && <ReturnTimer count={count} />}
      <TopBar onBack={onBack}>
        <TagBadge t={tag} className="absolute left-1/2 -translate-x-1/2 rounded-md px-3 py-1 text-lg" />
      </TopBar>
      <div className="flex min-h-0 w-full flex-1 flex-col gap-3 px-4 pb-4 sm:gap-4 sm:px-5 sm:pb-5">
        <h1 className="text-center text-3xl font-bold tracking-tight sm:text-4xl">
          {find ? (cur ? <span className="text-[#ff5a1f]">{longName(cur.zone)}</span> : 'Bag not found') : picked ? <span className="text-primary">{longName(picked)}</span> : 'Tap a zone to save'}
        </h1>
        {find && cur && (
          <div className="-mt-1 flex justify-center">
            <span
              key={pickedUp ? 'out' : 'in'}
              role="status"
              className={cn(
                'inline-flex items-center gap-2 rounded-full py-1.5 pl-1.5 pr-4 text-sm font-semibold animate-in fade-in-0 zoom-in-95 duration-200',
                pickedUp ? 'bg-success/15 text-success' : 'bg-secondary text-muted-foreground'
              )}
            >
              <span className={cn('flex h-6 w-6 items-center justify-center rounded-full', pickedUp ? 'bg-success text-success-foreground' : 'bg-muted-foreground/25 text-foreground')}>
                {pickedUp ? <Check className="h-4 w-4" strokeWidth={3} /> : <ShoppingBag className="h-3.5 w-3.5" strokeWidth={2.5} />}
              </span>
              {pickedUp ? 'Checked out' : 'Still checked in'}
            </span>
          </div>
        )}
        {find && cur && (
          <p className="-mt-1 flex justify-center gap-4 text-sm text-muted-foreground tabular-nums">
            {cur.in && <span>In {clock(cur.in)}</span>}
            {pickedUp && cur.out && <span>Out {clock(cur.out)}</span>}
          </p>
        )}
        <PanZoom className="-mx-4 flex-1 sm:-mx-5" minWidth={680}>
        <div className="p-3 sm:p-4">
        <Shelving
          layout={layout}
          renderZone={(z, label, kind) => {
            const n = byZone[z]?.length || 0
            const isPick = !find && picked === z
            const isHit = find && cur?.zone === z
            const isWas = !find && cur?.zone === z && picked !== z
            const dim = find && cur && cur.zone !== z
            return (
              <button
                key={z}
                disabled={find}
                onClick={() => onPick(z)}
                className={cn(
                  zoneBase,
                  kind === 'cubby' ? 'min-h-[54px]' : kind === 'tall' ? 'min-h-[80px]' : 'min-h-[60px]',
                  !find && !isPick && 'hover:bg-secondary',
                  isPick && 'bg-primary text-primary-foreground ring-2 ring-white',
                  // pick up: the bag's spot is shown in the orange of the tag
                  isHit && 'bg-[#ff5a1f] text-white animate-pulsetag',
                  isWas && 'ring-2 ring-primary/50',
                  dim && 'opacity-30'
                )}
              >
                <span className="text-base font-bold">{label}</span>
                {n > 0 && (
                  <span
                    aria-label={n + (n === 1 ? ' bag' : ' bags')}
                    className={cn('inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-bold leading-none tabular-nums', isPick || isHit ? 'bg-white/25 text-white' : 'bg-primary/20 text-primary')}
                  >
                    <ShoppingBag className="h-3 w-3" strokeWidth={2.5} />{n}
                  </span>
                )}
              </button>
            )
          }}
        />
        </div>
        </PanZoom>
        <div className="mx-auto flex w-full max-w-6xl gap-3 pt-2">
          {find ? (
            <>
              {pickedUp ? (
                <Button variant="secondary" size="xl" className="flex-1 text-lg [&_svg]:size-5" onClick={onCancelPickup}><Undo2 /> Cancel pick up</Button>
              ) : (
                <Button variant="success" size="xl" className="flex-1 text-lg [&_svg]:size-5" disabled={!cur} onClick={onRedoPickup}><LogOut /> Check out</Button>
              )}
              <Button size="xl" className="flex-[2] text-lg" onClick={onBack}>Done</Button>
            </>
          ) : null}
        </div>
      </div>
      <Dialog open={!find && !!picked} onOpenChange={(o) => !o && onPick(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-2xl">Save in {picked && longName(picked)}?</DialogTitle>
            {cur && cur.zone !== picked && <DialogDescription>Moving from {longName(cur.zone)}</DialogDescription>}
          </DialogHeader>
          <div className="flex items-center justify-center gap-4 rounded-xl bg-secondary/40 py-5">
            <TagBadge t={tag} className="rounded-lg px-3 py-1.5 text-3xl" />
            <ArrowRight className="h-7 w-7 text-muted-foreground" />
            <span className="text-3xl font-bold">{picked && zname(picked)}</span>
          </div>
          <DialogFooter className="flex-row gap-2">
            <DialogClose asChild><Button variant="secondary" size="xl" className="flex-1">Cancel</Button></DialogClose>
            <Button variant="success" size="xl" className="flex-1 text-base [&_svg]:size-5" onClick={onSave}><Check /> Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

// On the pick up screen: wait 3 s, then count down 3 s and go home.
// Any tap cancels the countdown and starts the 3 s wait again.
function useAutoReturn(active, onDone) {
  const [count, setCount] = useState(null)
  const done = useRef(onDone)
  done.current = onDone
  useEffect(() => {
    if (!active) return
    let wait, tick
    const start = () => {
      clearTimeout(wait); clearInterval(tick); setCount(null)
      wait = setTimeout(() => {
        let n = 3
        setCount(n)
        tick = setInterval(() => {
          n -= 1
          if (n <= 0) { clearInterval(tick); done.current() } else setCount(n)
        }, 1000)
      }, 3000)
    }
    const onTap = () => start()
    start()
    window.addEventListener('pointerdown', onTap, true)
    window.addEventListener('keydown', onTap, true)
    return () => {
      clearTimeout(wait); clearInterval(tick)
      window.removeEventListener('pointerdown', onTap, true)
      window.removeEventListener('keydown', onTap, true)
    }
  }, [active])
  return active ? count : null
}

function ReturnTimer({ count }) {
  const r = 22, c = 2 * Math.PI * r
  return (
    <div role="status" className="fixed inset-x-0 bottom-28 z-40 flex justify-center px-4 animate-in fade-in-0 slide-in-from-bottom-4">
      <div className="flex items-center gap-4 rounded-2xl bg-popover/95 py-3 pl-3 pr-6 shadow-2xl ring-1 ring-white/10 backdrop-blur">
        <div className="relative h-14 w-14">
          <svg viewBox="0 0 56 56" className="h-14 w-14 -rotate-90">
            <circle cx="28" cy="28" r={r} fill="none" strokeWidth="5" className="stroke-secondary" />
            <circle
              cx="28" cy="28" r={r} fill="none" strokeWidth="5" strokeLinecap="round"
              className="stroke-primary"
              strokeDasharray={c}
              style={{ '--c': c, animation: 'drain 3s linear forwards' }}
            />
          </svg>
          <span className="absolute inset-0 flex items-center justify-center text-2xl font-bold tabular-nums">{count}</span>
        </div>
        <div>
          <p className="font-semibold">Returning to home</p>
          <p className="text-sm text-muted-foreground">Tap anywhere to stay</p>
        </div>
      </div>
    </div>
  )
}

function RoomScreen({ layout, byZone, total, onBack, onZone, onList }) {
  const rows = Array.from({ length: layout.rows }, (_, i) => i + 1)
  const cols = Array.from({ length: layout.cols }, (_, i) => LETTERS[i])
  const tall = Array.from({ length: layout.big }, (_, i) => 'S' + (i + 1))
  const axis = 'flex items-center justify-center text-xs font-semibold text-muted-foreground'
  // One column grid for everything: row numbers, shelf columns, tall shelves, tall shelf numbers.
  const tmpl = `1.25rem repeat(${layout.cols},minmax(0,1fr))` + (layout.big ? ` minmax(0,${tallFr(layout)}fr) 1.25rem` : '')
  const span = layout.cols + (layout.big ? 1 : 0) // columns from A to the end of the tall shelves

  const Slot = ({ z, className }) => {
    const tags = byZone[z] || []
    return (
      <button
        onClick={() => onZone(z)}
        aria-label={longName(z) + (tags.length ? ': ' + tags.join(', ') : ', empty')}
        className={cn(
          'flex flex-wrap content-center items-center justify-center gap-1 rounded-lg p-1.5 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          tags.length ? 'bg-secondary/80 hover:bg-secondary' : 'bg-secondary/40 text-muted-foreground/25 hover:bg-secondary/70 hover:text-muted-foreground/60',
          className
        )}
      >
        {tags.length ? (
          <span className="relative">
            <TagBadge t={tags[0]} className="px-1.5 text-[13px]" />
            {tags.length > 1 && (
              <span className="absolute -right-3 -top-2.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-white px-1 text-[11px] font-bold leading-none text-slate-900 shadow tabular-nums">
                +{tags.length - 1}
              </span>
            )}
          </span>
        ) : <Plus className="h-5 w-5" />}
      </button>
    )
  }
  const [view, setView] = useState(() => {
    try { return hasWebGL ? localStorage.getItem('roomView') || '3d' : 'grid' } catch (e) { return hasWebGL ? '3d' : 'grid' }
  })
  const switchView = (v) => { setView(v); try { localStorage.setItem('roomView', v) } catch (e) {} }

  const Labeled = ({ z, n }) => (
    <div className="flex flex-col gap-1">
      <Slot z={z} className="min-h-[60px]" />
      <span className={cn(axis, 'h-5')}>{n}</span>
    </div>
  )

  return (
    <>
      <TopBar onBack={onBack}>
        <h1 className="whitespace-nowrap text-xl font-bold tracking-tight sm:text-2xl">All bags</h1>
        <Badge className="shrink-0 rounded-full px-2.5 py-0.5 text-base tabular-nums">{total}</Badge>
        {hasWebGL && (
          <div className="ml-auto flex shrink-0 rounded-lg bg-secondary p-1">
            {[['3d', Box, '3D view'], ['grid', LayoutGrid, 'Grid view']].map(([v, Icon, label]) => (
              <button key={v} onClick={() => switchView(v)} aria-label={label} aria-pressed={view === v}
                className={cn('flex h-9 w-9 items-center justify-center rounded-md transition-colors sm:w-11', view === v ? 'bg-background text-foreground shadow' : 'text-muted-foreground')}>
                <Icon className="h-5 w-5" />
              </button>
            ))}
          </div>
        )}
        <Button variant="secondary" size="lg" className={cn('h-11 shrink-0 px-3 sm:px-4 [&_svg]:size-5', !hasWebGL && 'ml-auto')} onClick={onList} aria-label="List all">
          <List />List all
        </Button>
      </TopBar>
      {view === '3d' ? (
        <div className="relative min-h-0 flex-1">
          <Suspense fallback={<div className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">Loading 3D view</div>}>
            <div className="absolute inset-0"><Room3D layout={layout} byZone={byZone} onZone={onZone} /></div>
          </Suspense>
        </div>
      ) : (
      <PanZoom className="flex-1" minWidth={720}>
      <div className="flex flex-col gap-3 p-4 sm:px-5">
        {/* shelves: letters on top, row numbers on the left, tall shelf numbers on the right */}
        <div className="grid gap-1.5" style={{ gridTemplateColumns: tmpl, gridTemplateRows: `1.5rem repeat(${layout.rows},minmax(64px,auto))` }}>
          {layout.big > 0 && (
            <>
              <div className="grid gap-1.5" style={{ gridColumn: layout.cols + 2, gridRow: `2 / span ${layout.rows}`, gridTemplateRows: `repeat(${layout.big},minmax(0,1fr))` }}>
                {tall.map((t) => <Slot key={t} z={t} />)}
              </div>
              <div className="grid gap-1.5" style={{ gridColumn: layout.cols + 3, gridRow: `2 / span ${layout.rows}`, gridTemplateRows: `repeat(${layout.big},minmax(0,1fr))` }}>
                {tall.map((t) => <span key={t} className={axis}>{t.slice(1)}</span>)}
              </div>
            </>
          )}
          <span />
          {cols.map((c) => <span key={c} className={axis}>{c}</span>)}
          {layout.big > 0 && <><span className={axis}>Tall shelves</span><span /></>}
          {rows.map((r) => [
            <span key={'r' + r} className={axis}>{r}</span>,
            ...cols.map((c) => <Slot key={c + r} z={c + r} />),
          ])}
        </div>
        {/* floor, right in front of the shelves */}
        <div className="grid gap-1.5" style={{ gridTemplateColumns: tmpl }}>
          <div className="grid grid-cols-3 gap-1.5" style={{ gridColumn: `2 / span ${span}` }}>
            {FLOOR.map(([f, n]) => <Labeled key={f} z={f} n={n} />)}
          </div>
        </div>
        <div className="grid gap-1.5" style={{ gridTemplateColumns: tmpl }}>
          <div style={{ gridColumn: `2 / span ${span}` }}><Walkway /></div>
        </div>
        {/* overflow aisles across the walkway */}
        <div className="grid gap-1.5" style={{ gridTemplateColumns: tmpl }}>
          {['F', 'B'].map((end) => [
            <span key={end + 'l'} className={cn(axis, '[writing-mode:vertical-rl] rotate-180')} style={{ gridColumn: 1 }}>{end === 'F' ? 'Front' : 'Back'}</span>,
            <div key={end} className="flex" style={{ gridColumn: `2 / span ${span}` }}>
              <div className="grid shrink-0 grid-cols-3 gap-1.5" style={{ width: AISLE_SPAN }}>
                {AISLES.map(([a]) => <Slot key={a + end} z={a + end} className="min-h-[56px]" />)}
              </div>
            </div>,
          ])}
          <div className="flex" style={{ gridColumn: `2 / span ${span}` }}>
            <div className="grid shrink-0 grid-cols-3 gap-1.5" style={{ width: AISLE_SPAN }}>
              {AISLES.map(([a, n]) => <span key={a} className={cn(axis, 'h-5')}>{n}</span>)}
            </div>
          </div>
        </div>
      </div>
      </PanZoom>
      )}
    </>
  )
}

// Tags that look like a typo of t: one digit off, two digits swapped, or one digit extra or missing.
function similarTags(t, tags) {
  const close = (a, b) => {
    if (a === b) return false
    if (a.length === b.length) {
      const d = [...a].map((c, i) => (c !== b[i] ? i : -1)).filter((i) => i >= 0)
      return d.length === 1 || (d.length === 2 && d[1] === d[0] + 1 && a[d[0]] === b[d[1]] && a[d[1]] === b[d[0]])
    }
    if (Math.abs(a.length - b.length) !== 1) return false
    const [s, l] = a.length < b.length ? [a, b] : [b, a]
    return [...l].some((_, i) => l.slice(0, i) + l.slice(i + 1) === s)
  }
  return tags.filter((x) => close(t, x)).sort((a, b) => +a - +b).slice(0, 4)
}

function PadDialog({ pad, bags, onClose, onSubmit }) {
  const [t, setT] = useState('')
  // clear the number before the keypad is drawn again, so the last one never flashes up
  useLayoutEffect(() => { if (pad) setT('') }, [pad])

  const mode = pad?.mode
  const found = t ? bags[t] : null
  // pick up: the bag must be checked in; drop off and add: any number
  const ready = !!t && (mode !== 'find' || !!found)

  const press = (k) => setT((v) => (k === 'del' ? v.slice(0, -1) : k === 'clr' ? '' : v.length < 4 ? (v + k).replace(/^0+/, '') : v))
  const go = () => { if (ready) onSubmit(t) }

  useEffect(() => {
    if (!pad) return
    const h = (e) => {
      if (/^\d$/.test(e.key)) press(e.key)
      else if (e.key === 'Backspace') press('del')
      else if (e.key === 'Enter') go()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  })

  const title = !pad ? '' : mode === 'drop' ? 'Drop off' : mode === 'find' ? 'Pick up' : 'Add to ' + zname(pad.zone)
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clr', '0', 'del']

  // live feedback under the tag, updated as each digit is typed
  let status = null
  if (t && mode === 'find') {
    if (found) {
      status = (
        <p className="flex items-center justify-center gap-2 font-semibold text-success">
          <Check className="h-5 w-5" strokeWidth={3} /> In {longName(found.zone)}
        </p>
      )
    } else if (t.length >= 3) {
      const near = similarTags(t, Object.keys(bags))
      status = (
        <div className="flex flex-col items-center gap-2">
          <p className="flex items-center justify-center gap-2 font-semibold">
            <SearchX className="h-5 w-5 shrink-0 text-[#ff5a1f]" /> Not checked in
          </p>
          {near.length > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <span className="text-sm text-muted-foreground">Did you mean</span>
              {near.map((x) => (
                <button key={x} onClick={() => onSubmit(x)} className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <TagBadge t={x} className="px-2 py-1 text-base" />
                </button>
              ))}
            </div>
          )}
        </div>
      )
    }
  } else if (t && found) {
    status = (
      <p className="flex items-center justify-center gap-2 text-sm font-medium text-muted-foreground">
        <Info className="h-4 w-4" /> Already in {longName(found.zone)}, will move
      </p>
    )
  }

  const label = !pad ? '' : !t
    ? 'Enter a tag number'
    : mode === 'drop' ? <>Next: choose zone <ArrowRight /></>
    : mode === 'find' ? <><Search /> Find {t}</>
    : <><Check /> Save in {zname(pad.zone)}</>

  return (
    <Dialog open={!!pad} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-[400px] gap-4 p-5"
        overlayClassName={mode === 'drop' ? 'bg-[#061637]/65' : undefined}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center justify-center gap-2.5 text-2xl sm:justify-start">
            {mode === 'drop' ? <ArrowDownToLine className="h-6 w-6 text-primary" strokeWidth={2.5} />
              : mode === 'find' ? <ArrowUpFromLine className="h-6 w-6 text-primary" strokeWidth={2.5} />
              : <Plus className="h-6 w-6 text-primary" strokeWidth={2.5} />}
            {title}
          </DialogTitle>
        </DialogHeader>

        {/* equal space above and below the tag; the live status appears in the space below */}
        <div className="flex flex-col items-center">
        <div className="h-9" />
        {/* the number, drawn like the orange tag staff are holding: a near-square tag with its hole at the top */}
        <div
          className={cn(
            'relative mx-auto h-[188px] w-[232px] rounded-3xl transition-colors duration-150',
            t ? 'bg-[#ff5a1f] text-white shadow-lg shadow-[#ff5a1f]/25' : 'bg-[#ff5a1f]/10 text-[#ff5a1f]'
          )}
        >
          {/* the hole shows the pop-up behind it, so it takes the pop-up's colour */}
          <span className="absolute left-1/2 top-4 h-5 w-5 -translate-x-1/2 rounded-full bg-background" />
          {/* the bag icon stays put; the number is centred in the space below it.
              Faded as a whole (not with a see-through colour), so overlapping icon strokes don't show as bright dots. */}
          <span className={cn('absolute inset-0', !t && 'opacity-40')}>
            <ShoppingBag className="absolute left-1/2 top-[60px] h-8 w-8 -translate-x-1/2" strokeWidth={2.25} />
            <span className="absolute inset-x-3 bottom-3 top-[96px] flex items-center justify-center">
              <span className={cn('text-6xl font-bold tabular-nums tracking-tight', !t && 'translate-y-3 pl-[0.15em] tracking-[0.15em]')}>{t || '***'}</span>
            </span>
          </span>
        </div>

        <div className="flex min-h-9 w-full items-center justify-center pt-2 text-center">{status}</div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {keys.map((k) => {
            const fn = k.length > 1
            return (
              <button
                key={k}
                onClick={() => press(k)}
                aria-label={k === 'del' ? 'Delete' : k === 'clr' ? 'Clear' : k}
                className={cn(
                  'flex h-16 items-center justify-center rounded-2xl transition-colors duration-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  fn
                    ? 'text-base font-medium text-muted-foreground active:bg-secondary/60'
                    : 'bg-secondary/50 text-[32px] font-semibold tabular-nums active:bg-primary/30'
                )}
              >
                {k === 'clr' ? 'Clear' : k === 'del' ? <Delete className="h-7 w-7" /> : k}
              </button>
            )
          })}
        </div>

        <Button size="xl" className="text-lg [&_svg]:size-5" disabled={!ready} onClick={go}>
          {label}
        </Button>
      </DialogContent>
    </Dialog>
  )
}

// Log of the night: bags still checked in and bags checked out, with their times, newest first.
function HistoryDialog({ open, onClose, bags, history }) {
  const rows = useMemo(() => {
    const inRoom = Object.values(bags).map((b) => ({ id: 'in-' + b.tag, tag: b.tag, zone: b.zone, in: b.at, out: null }))
    const all = [...inRoom, ...history].sort((a, b) => (b.out || b.in || 0) - (a.out || a.in || 0))
    const days = []
    for (const r of all) {
      const d = new Date(r.out || r.in || 0)
      const today = new Date().toDateString()
      const yest = new Date(Date.now() - 864e5).toDateString()
      const label = d.toDateString() === today ? 'Today' : d.toDateString() === yest ? 'Yesterday' : d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
      if (!days.length || days[days.length - 1].label !== label) days.push({ label, rows: [] })
      days[days.length - 1].rows.push(r)
    }
    return days
  }, [bags, history, open])
  const inRoom = Object.keys(bags).length
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[calc(100%-2rem)] max-w-md flex-col gap-4 overflow-hidden">
        <DialogHeader>
          <DialogTitle className="text-2xl">History</DialogTitle>
          <DialogDescription>{inRoom} {inRoom === 1 ? 'bag' : 'bags'} currently checked in</DialogDescription>
        </DialogHeader>
        <div className="-mx-2 min-h-0 flex-1 overflow-y-auto px-2">
          {rows.length === 0 && <p className="py-10 text-center text-sm text-muted-foreground">No bags yet.</p>}
          {rows.map((day) => (
            <div key={day.label} className="mb-4 last:mb-0">
              <p className="mb-2 text-xs font-semibold text-muted-foreground">{day.label}</p>
              <div className="flex flex-col gap-1.5">
                {day.rows.map((r) => (
                  <div key={r.id} className="flex items-center gap-3 rounded-xl bg-secondary/50 px-3 py-2.5">
                    <TagBadge t={r.tag} className="px-2 py-0.5 text-base" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold">{longName(r.zone)}</p>
                      <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground tabular-nums">
                        {r.in && <span>In {clock(r.in)}</span>}
                        {r.out && <span>Out {clock(r.out)}</span>}
                      </p>
                    </div>
                    {r.out ? (
                      <span className="shrink-0 text-xs font-medium text-muted-foreground tabular-nums">{r.in ? duration(r.in, r.out) : ''}</span>
                    ) : (
                      <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold text-primary">Checked in</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
