// mylife — a local, personal "life in weeks" memory app.
// Zero dependencies. Run with:  node server.js

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 4321;
const ROOT = __dirname;
// point the app at a different data folder with DATA_DIR (e.g. data-demo)
const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || 'data');
const ME_FILE = path.join(DATA_DIR, 'me.json');
const PROFILES_DIR = path.join(DATA_DIR, 'profiles');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
  '.webm': 'video/webm',
};

// ---------- helpers ----------
function send(res, status, body, type) {
  res.writeHead(status, { 'Content-Type': type || 'application/json' });
  res.end(body);
}

function safeName(name) {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-120);
}

function writeJson(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

function profileDir(id) { return path.join(PROFILES_DIR, safeName(id)); }
function mediaDir(id) { return path.join(profileDir(id), 'media'); }

function ensureProfileDirs(id) {
  fs.mkdirSync(mediaDir(id), { recursive: true });
  const dbFile = path.join(profileDir(id), 'db.json');
  if (!fs.existsSync(dbFile)) writeJson(dbFile, { memories: [] });
}

function stamp() { return new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-'); }

// ---------- init ----------
function init() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(ME_FILE)) {
    writeJson(ME_FILE, {
      name: '', birthDate: '', yearMarks: false, pillMode: 'side',
      activeProfile: 'main',
      profiles: [{ id: 'main', name: 'Main', emoji: '🏠' }],
    });
  }
  for (const p of readJson(ME_FILE, { profiles: [] }).profiles) ensureProfileDirs(p.id);
}
init();

// ---------- combined view the client works with ----------
function loadDb() {
  const me = readJson(ME_FILE, {});
  const memories = [];
  for (const p of me.profiles || []) {
    const pdb = readJson(path.join(profileDir(p.id), 'db.json'), { memories: [] });
    for (const m of pdb.memories || []) { m.profile = p.id; memories.push(m); }
  }
  return { ...me, memories };
}

function saveDb(db) {
  const { memories, ...me } = db;
  writeJson(ME_FILE, me);
  for (const p of me.profiles || []) {
    ensureProfileDirs(p.id);
    const mine = (memories || []).filter((m) => (m.profile || 'main') === p.id);
    writeJson(path.join(profileDir(p.id), 'db.json'), { memories: mine });
  }
}

// move a profile's live db.json + media/ into its own archive/<stamp>/
function archiveProfile(id) {
  const dir = profileDir(id);
  if (!fs.existsSync(dir)) return null;
  const dest = path.join(dir, 'archive', stamp());
  fs.mkdirSync(dest, { recursive: true });
  const dbFile = path.join(dir, 'db.json');
  const me = readJson(ME_FILE, {});
  const prof = (me.profiles || []).find((p) => p.id === id) || {};
  const pdb = readJson(dbFile, { memories: [] });
  writeJson(path.join(dest, 'db.json'), {
    archivedAt: new Date().toISOString(),
    profile: { id, name: prof.name || id, emoji: prof.emoji || '' },
    owner: { name: me.name || '', birthDate: me.birthDate || '' },
    memories: pdb.memories || [],
  });
  if (fs.existsSync(mediaDir(id))) fs.renameSync(mediaDir(id), path.join(dest, 'media'));
  fs.mkdirSync(mediaDir(id), { recursive: true });
  writeJson(dbFile, { memories: [] });
  return path.relative(ROOT, dest);
}

// ---------- server ----------
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;

  if (p === '/api/db' && req.method === 'GET') {
    return send(res, 200, JSON.stringify(loadDb(), null, 2));
  }

  if (p === '/api/db' && req.method === 'PUT') {
    let chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        saveDb(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        send(res, 200, '{"ok":true}');
      } catch (e) {
        send(res, 400, JSON.stringify({ error: 'invalid json' }));
      }
    });
    return;
  }

  if (p === '/api/upload' && req.method === 'POST') {
    const pid = safeName(url.searchParams.get('profile') || 'main');
    ensureProfileDirs(pid);
    const original = safeName(url.searchParams.get('name') || 'file');
    const filename = Date.now() + '-' + Math.floor(Math.random() * 1e6) + '-' + original;
    const stream = fs.createWriteStream(path.join(mediaDir(pid), filename));
    req.pipe(stream);
    stream.on('finish', () => {
      const ext = path.extname(filename).toLowerCase();
      const type = (MIME[ext] || '').startsWith('video') ? 'video' : 'image';
      send(res, 200, JSON.stringify({ file: 'media/' + pid + '/' + filename, type }));
    });
    stream.on('error', () => send(res, 500, JSON.stringify({ error: 'write failed' })));
    return;
  }

  // archive one profile's memories (profile stays registered, now empty)
  if (p === '/api/reset' && req.method === 'POST') {
    let chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (!body.profile) return send(res, 400, JSON.stringify({ error: 'profile required' }));
        const dest = archiveProfile(safeName(body.profile));
        send(res, 200, JSON.stringify({ ok: true, archivedTo: dest }));
      } catch (e) {
        send(res, 500, JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // delete profile = archive it, then unregister; its folder + archives remain
  if (p === '/api/profile-delete' && req.method === 'POST') {
    let chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const id = safeName(body.profile || '');
        if (!id || id === 'main') return send(res, 400, JSON.stringify({ error: 'cannot delete main' }));
        const dest = archiveProfile(id);
        const me = readJson(ME_FILE, {});
        me.profiles = (me.profiles || []).filter((x) => x.id !== id);
        if (me.activeProfile === id) me.activeProfile = 'main';
        writeJson(ME_FILE, me);
        send(res, 200, JSON.stringify({ ok: true, archivedTo: dest }));
      } catch (e) {
        send(res, 500, JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  // media: serve + delete under /media/<profileId>/<file>
  const mediaMatch = p.match(/^\/(api\/)?media\/([^/]+)\/(.+)$/);
  if (mediaMatch) {
    const pid = safeName(decodeURIComponent(mediaMatch[2]));
    const name = safeName(decodeURIComponent(mediaMatch[3]));
    const target = path.join(mediaDir(pid), name);
    if (!target.startsWith(mediaDir(pid))) return send(res, 404, 'not found', 'text/plain');

    if (mediaMatch[1] && req.method === 'DELETE') {
      if (fs.existsSync(target)) fs.unlinkSync(target);
      return send(res, 200, '{"ok":true}');
    }
    if (!fs.existsSync(target)) return send(res, 404, 'not found', 'text/plain');

    const ext = path.extname(target).toLowerCase();
    const stat = fs.statSync(target);
    const type = MIME[ext] || 'application/octet-stream';
    const range = req.headers.range;
    if (range) {
      const m = range.match(/bytes=(\d*)-(\d*)/);
      let start = m[1] ? parseInt(m[1], 10) : 0;
      let end = m[2] ? parseInt(m[2], 10) : stat.size - 1;
      end = Math.min(end, stat.size - 1);
      res.writeHead(206, {
        'Content-Type': type,
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
      });
      fs.createReadStream(target, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes' });
      fs.createReadStream(target).pipe(res);
    }
    return;
  }

  if (p === '/' || p === '/index.html') {
    return send(res, 200, fs.readFileSync(path.join(ROOT, 'index.html')), MIME['.html']);
  }

  send(res, 404, 'not found', 'text/plain');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  mylife is running →  http://localhost:${PORT}`);
  console.log(`  your data lives in ${DATA_DIR}\n`);
});
