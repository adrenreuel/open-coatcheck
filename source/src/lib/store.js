// Bag storage. Uses the local server when the app is served by server.js,
// the artifact's shared db when opened on claude.ai, and this device otherwise.
import { useSyncExternalStore } from 'react'

const DEFAULT_LAYOUT = { cols: 7, rows: 6, big: 3 }
// history: checked-out bags, newest first: { id, tag, zone, in, out } (times in ms)
let state = { bags: {}, layout: DEFAULT_LAYOUT, history: [], offline: false }
const HISTORY_MAX = 2000
let mode = 'local' // 'server' | 'db' | 'local'
let db = null
const subs = new Set()

// Bags saved before the aisles were split into front and back count as the front half.
const OLD_AISLE = { AZ: 'AZF', AY: 'AYF', AX: 'AXF' }
function normalize(bags) {
  const out = {}
  for (const [k, b] of Object.entries(bags || {})) out[k] = OLD_AISLE[b.zone] ? { ...b, zone: OLD_AISLE[b.zone] } : b
  return out
}

function set(patch) {
  if (patch.bags) patch = { ...patch, bags: normalize(patch.bags) }
  state = { ...state, ...patch }
  subs.forEach((f) => f())
}

function loadLocal() {
  try {
    const bags = JSON.parse(localStorage.getItem('bags') || '{}')
    const layout = { ...DEFAULT_LAYOUT, ...JSON.parse(localStorage.getItem('layout2') || '{}') }
    const history = JSON.parse(localStorage.getItem('history') || '[]')
    set({ bags, layout, history })
  } catch (e) {}
}
function saveLocal() {
  try {
    localStorage.setItem('bags', JSON.stringify(state.bags))
    localStorage.setItem('layout2', JSON.stringify(state.layout))
    localStorage.setItem('history', JSON.stringify(state.history))
  } catch (e) {}
}

const api = (path, method, body) =>
  fetch('api/' + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }).then((r) => {
    if (!r.ok) throw new Error(r.status)
  })

function applyServer(st) {
  set({ bags: st.bags || {}, layout: { ...DEFAULT_LAYOUT, ...(st.layout || {}) }, history: st.history || [], offline: false })
}

async function tryServer() {
  if (!/^https?:$/.test(location.protocol)) return false
  try {
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), 2500)
    const r = await fetch('api/state', { signal: ctl.signal, cache: 'no-store' })
    clearTimeout(t)
    if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) return false
    applyServer(await r.json())
    mode = 'server'
    const es = new EventSource('api/events')
    es.onmessage = (e) => { try { applyServer(JSON.parse(e.data)) } catch (_) {} }
    es.onerror = () => set({ offline: true })
    return true
  } catch (e) {
    return false
  }
}

async function tryDb() {
  if (typeof window.claude?.use !== 'function') return
  const timer = setTimeout(() => {}, 10000)
  try {
    db = await window.claude.use('db')
    if (!db) return
    db.collection('bags').onSnapshot((snap) => {
      clearTimeout(timer)
      const bags = {}
      snap.docs.forEach((d) => { const v = d.data(); if (v && v.tag) bags[v.tag] = v })
      mode = 'db'
      set({ bags })
    })
    db.collection('history').onSnapshot((snap) => {
      const history = snap.docs.map((d) => d.data()).filter((h) => h && h.tag).sort((a, b) => b.out - a.out)
      set({ history })
    })
    db.doc('config/layout').onSnapshot((s) => {
      if (s.exists) set({ layout: { ...DEFAULT_LAYOUT, ...s.data() } })
    })
  } catch (e) {}
}

export async function init() {
  loadLocal()
  if (await tryServer()) return
  tryDb()
}

export async function putBag(b) {
  set({ bags: { ...state.bags, [b.tag]: b } })
  if (mode === 'server') await api('bags', 'POST', b)
  else if (mode === 'db') await db.doc('bags/t' + b.tag).set(b)
  else saveLocal()
}

export async function delBag(tag) {
  const bags = { ...state.bags }
  delete bags[tag]
  set({ bags })
  if (mode === 'server') await api('bags/' + encodeURIComponent(tag), 'DELETE')
  else if (mode === 'db') await db.doc('bags/t' + tag).delete()
  else saveLocal()
}

// Check a bag out: it leaves the room and its in and out times go into the history.
// Returns the history record straight away; `done` settles when it is saved.
export function checkoutBag(tag) {
  const b = state.bags[tag]
  if (!b) return { rec: null, done: Promise.resolve() }
  const out = Date.now()
  const rec = { id: tag + '-' + (b.at || 0), tag, zone: b.zone, in: b.at || null, out }
  const bags = { ...state.bags }
  delete bags[tag]
  set({ bags, history: [rec, ...state.history.filter((h) => h.id !== rec.id)].slice(0, HISTORY_MAX) })
  let done
  if (mode === 'server') done = api('checkout', 'POST', { tag, out })
  else if (mode === 'db') done = Promise.all([db.doc('history/h' + rec.id).set(rec), db.doc('bags/t' + tag).delete()])
  else { saveLocal(); done = Promise.resolve() }
  return { rec, done }
}

// Undo a check out: the bag goes back where it was, with its original check-in time.
export async function undoCheckout(rec) {
  if (!rec) return
  const b = { tag: rec.tag, zone: rec.zone, at: rec.in }
  set({ bags: { ...state.bags, [rec.tag]: b }, history: state.history.filter((h) => h.id !== rec.id) })
  if (mode === 'server') await api('undo-checkout', 'POST', { id: rec.id })
  else if (mode === 'db') await Promise.all([db.doc('bags/t' + rec.tag).set(b), db.doc('history/h' + rec.id).delete()])
  else saveLocal()
}

export async function putLayout(layout) {
  set({ layout })
  if (mode === 'server') await api('layout', 'PUT', layout)
  else if (mode === 'db') await db.doc('config/layout').set(layout)
  else saveLocal()
}

export function useStore() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => state)
}
