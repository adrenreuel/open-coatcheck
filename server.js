// Bag check local server: serves the iPad app and keeps every iPad in sync over the store wifi.
// Run with: node server.js   (Node 18+, no packages needed)
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = process.env.PORT || 8080;
const DATA = path.join(__dirname, 'data.json');
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

let state = { bags: {}, layout: { cols: 7, rows: 6, big: 3 }, history: [] };
const HISTORY_MAX = 2000;
try { state = Object.assign(state, JSON.parse(fs.readFileSync(DATA, 'utf8'))); } catch (e) {}
if (!Array.isArray(state.history)) state.history = [];

let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DATA + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, DATA);
  }, 100);
}

const clients = new Set();
function broadcast() {
  const msg = 'data: ' + JSON.stringify(state) + '\n\n';
  for (const res of clients) res.write(msg);
}
function changed() { persist(); broadcast(); }

function readBody(req) {
  return new Promise((ok, fail) => {
    let b = '';
    req.on('data', c => { b += c; if (b.length > 1e5) req.destroy(); });
    req.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch (e) { fail(e); } });
  });
}
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
const cleanTag = t => String(t || '').replace(/\D/g, '').slice(0, 4);
const validZone = z => /^([A-L][1-8]|S[1-6]|FL|FM|FR|AX|AY|AZ|AXF|AXB|AYF|AYB|AZF|AZB)$/.test(String(z || ''));
const clamp = (v, lo, hi, d) => Number.isInteger(v) ? Math.min(hi, Math.max(lo, v)) : d;

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (req.method === 'GET' && !p.startsWith('/api/')) {
      const rel = p === '/' ? 'index.html' : decodeURIComponent(p).replace(/^\/+/, '');
      const file = path.normalize(path.join(PUBLIC, rel));
      if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return json(res, 404, { error: 'not found' });
      const isAsset = rel.startsWith('assets/');
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': isAsset ? 'public, max-age=31536000, immutable' : 'no-cache' });
      return fs.createReadStream(file).pipe(res);
    }
    if (req.method === 'GET' && p === '/api/state') return json(res, 200, state);
    if (req.method === 'GET' && p === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write('data: ' + JSON.stringify(state) + '\n\n');
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }
    if (req.method === 'POST' && p === '/api/bags') {
      const b = await readBody(req);
      const tag = cleanTag(b.tag);
      if (!tag || !validZone(b.zone)) return json(res, 400, { error: 'bad tag or zone' });
      state.bags[tag] = { tag, zone: b.zone, at: Number(b.at) || Date.now() };
      changed(); return json(res, 200, { ok: true });
    }
    if (req.method === 'DELETE' && p.startsWith('/api/bags/')) {
      delete state.bags[cleanTag(decodeURIComponent(p.slice(10)))];
      changed(); return json(res, 200, { ok: true });
    }
    // check out: the bag leaves the room; its check-in and check-out times go into the history
    if (req.method === 'POST' && p === '/api/checkout') {
      const body = await readBody(req);
      const tag = cleanTag(body.tag);
      const b = state.bags[tag];
      if (!b) return json(res, 404, { error: 'not checked in' });
      const rec = { id: tag + '-' + (b.at || 0), tag, zone: b.zone, in: b.at || null, out: Number(body.out) || Date.now() };
      delete state.bags[tag];
      state.history = [rec, ...state.history.filter(h => h.id !== rec.id)].slice(0, HISTORY_MAX);
      changed(); return json(res, 200, rec);
    }
    // undo a check out: the bag goes back with its original check-in time
    if (req.method === 'POST' && p === '/api/undo-checkout') {
      const body = await readBody(req);
      const rec = state.history.find(h => h.id === String(body.id || ''));
      if (!rec) return json(res, 404, { error: 'not found' });
      state.history = state.history.filter(h => h.id !== rec.id);
      state.bags[rec.tag] = { tag: rec.tag, zone: rec.zone, at: rec.in };
      changed(); return json(res, 200, { ok: true });
    }
    if (req.method === 'PUT' && p === '/api/layout') {
      const l = await readBody(req);
      state.layout = { cols: clamp(l.cols, 2, 12, 7), rows: clamp(l.rows, 2, 8, 6), big: clamp(l.big, 0, 6, 3) };
      changed(); return json(res, 200, { ok: true });
    }
    json(res, 404, { error: 'not found' });
  } catch (e) {
    json(res, 400, { error: 'bad request' });
  }
}).listen(PORT, '0.0.0.0', () => {
  const ips = Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => i.address);
  console.log('Bag check is running.');
  console.log('On this computer: http://localhost:' + PORT);
  ips.forEach(ip => console.log('On the iPads (same wifi): http://' + ip + ':' + PORT));
});
