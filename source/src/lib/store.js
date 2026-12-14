// Bag storage. Uses the local server when the app is served by server.js,
// Supabase when the build has VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY,
// the artifact's shared db when opened on claude.ai, and this device otherwise.
import { useSyncExternalStore } from 'react'

const DEFAULT_LAYOUT = { cols: 7, rows: 6, big: 3 }
// history: checked-out bags, newest first: { id, tag, zone, in, out } (times in ms)
const SB_URL = import.meta.env.VITE_SUPABASE_URL
const SB_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY
// Everyone signs in to one shared staff account; only the passcode is typed.
const STAFF_EMAIL = import.meta.env.VITE_STAFF_EMAIL || 'staff@open-coatcheck.app'
// auth: null (no sign-in needed), 'checking', 'needed' or 'ok'
let state = { bags: {}, layout: DEFAULT_LAYOUT, history: [], offline: false, auth: SB_URL && SB_KEY ? 'checking' : null }
const HISTORY_MAX = 2000
let mode = 'local' // 'server' | 'supabase' | 'db' | 'local'
let db = null
let sb = null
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

// Supabase: tables bags, history and config (see supabase/setup.sql).
// Check out and undo run as database functions so both tables change together.
const fromHist = (h) => ({ id: h.id, tag: h.tag, zone: h.zone, in: h.check_in, out: h.check_out })
const must = async (q) => { const { data, error } = await q; if (error) throw error; return data }

async function sbLoad() {
  const [bags, hist, cfg] = await Promise.all([
    must(sb.from('bags').select('tag,zone,at')),
    must(sb.from('history').select('*').order('check_out', { ascending: false }).limit(HISTORY_MAX)),
    must(sb.from('config').select('value').eq('key', 'layout').maybeSingle()),
  ])
  const m = {}
  bags.forEach((b) => (m[b.tag] = { tag: b.tag, zone: b.zone, at: +b.at }))
  set({ bags: m, history: hist.map(fromHist), layout: { ...DEFAULT_LAYOUT, ...(cfg?.value || {}) }, offline: false })
}

let channel = null
function sbListen() {
  if (channel) return
  channel = sb.channel('bag-check')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'bags' }, (e) => {
      const bags = { ...state.bags }
      if (e.eventType === 'DELETE') delete bags[e.old.tag]
      else bags[e.new.tag] = { tag: e.new.tag, zone: e.new.zone, at: +e.new.at }
      set({ bags })
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'history' }, (e) => {
      let history = state.history.filter((h) => h.id !== (e.old?.id ?? e.new?.id))
      if (e.eventType !== 'DELETE') history = [fromHist(e.new), ...history].sort((a, b) => b.out - a.out).slice(0, HISTORY_MAX)
      set({ history })
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'config' }, (e) => {
      if (e.new?.key === 'layout') set({ layout: { ...DEFAULT_LAYOUT, ...e.new.value } })
    })
    .subscribe((status) => {
      // Reload on every (re)connect so nothing missed while offline is lost.
      if (status === 'SUBSCRIBED') sbLoad().catch(() => set({ offline: true }))
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') set({ offline: true })
    })
}

async function sbStart() {
  mode = 'supabase'
  set({ bags: {}, history: [], layout: DEFAULT_LAYOUT })
  const { createClient } = await import('@supabase/supabase-js')
  sb = createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true } })
  sb.auth.onAuthStateChange((_ev, session) => {
    if (session) {
      set({ auth: 'ok' })
      sb.realtime.setAuth(session.access_token)
      sbListen()
    } else {
      set({ auth: 'needed', bags: {}, history: [] })
      if (channel) { sb.removeChannel(channel); channel = null }
    }
  })
  const { data } = await sb.auth.getSession()
  if (!data.session) set({ auth: 'needed' })
}

// Returns an error message, or null when signed in.
export async function signIn(passcode) {
  if (!sb) return 'Not connected'
  const { error } = await sb.auth.signInWithPassword({ email: STAFF_EMAIL, password: passcode })
  if (!error) return null
  return /invalid/i.test(error.message) ? 'Wrong passcode' : 'Could not sign in. Check the connection.'
}

export async function signOut() {
  if (sb) await sb.auth.signOut()
}

export async function init() {
  if (!state.auth) loadLocal()
  if (await tryServer()) return set({ auth: null })
  if (state.auth) return sbStart().catch(() => set({ offline: true }))
  tryDb()
}

export async function putBag(b) {
  set({ bags: { ...state.bags, [b.tag]: b } })
  if (mode === 'server') await api('bags', 'POST', b)
  else if (mode === 'supabase') await must(sb.from('bags').upsert(b))
  else if (mode === 'db') await db.doc('bags/t' + b.tag).set(b)
  else saveLocal()
}

export async function delBag(tag) {
  const bags = { ...state.bags }
  delete bags[tag]
  set({ bags })
  if (mode === 'server') await api('bags/' + encodeURIComponent(tag), 'DELETE')
  else if (mode === 'supabase') await must(sb.from('bags').delete().eq('tag', tag))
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
  else if (mode === 'supabase') done = must(sb.rpc('checkout_bag', { p_tag: tag, p_out: out }))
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
  else if (mode === 'supabase') await must(sb.rpc('undo_checkout', { p_id: rec.id }))
  else if (mode === 'db') await Promise.all([db.doc('bags/t' + rec.tag).set(b), db.doc('history/h' + rec.id).delete()])
  else saveLocal()
}

export async function putLayout(layout) {
  set({ layout })
  if (mode === 'server') await api('layout', 'PUT', layout)
  else if (mode === 'supabase') await must(sb.from('config').upsert({ key: 'layout', value: layout }))
  else if (mode === 'db') await db.doc('config/layout').set(layout)
  else saveLocal()
}

export function useStore() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f) }, () => state)
}
