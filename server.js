// Défi Duo Botlane : version locale (Node.js >= 18, aucune dépendance).
// Lancement : node server.js  → http://localhost:3000
// Les données sont dans data/, la clé Riot dans .env ou data/riot-key.txt (jamais envoyée à la page).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createApp } from './core.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, 'data');
const PUBLIC_DIR = path.join(ROOT, 'public');
const FILES = {
  state: path.join(DATA_DIR, 'state.json'),
  champs: path.join(DATA_DIR, 'champions.json'),
  key: path.join(DATA_DIR, 'riot-key.txt'),
};

loadDotEnv(path.join(ROOT, '.env'));
const PORT = Number(process.env.PORT) || 3000;
fs.mkdirSync(DATA_DIR, { recursive: true });

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const writeJson = (f, o) => { fs.writeFileSync(f + '.tmp', JSON.stringify(o, null, 2)); fs.renameSync(f + '.tmp', f); };

const store = {
  getState: async () => readJson(FILES.state),
  putState: async (s) => writeJson(FILES.state, s),
  getChamps: async () => readJson(FILES.champs),
  putChamps: async (c) => writeJson(FILES.champs, c),
  // La clé saisie dans l'app est prioritaire sur celle du .env.
  getKey: async () => (fs.existsSync(FILES.key) && fs.readFileSync(FILES.key, 'utf8').trim()) || process.env.RIOT_API_KEY || '',
  putKey: async (k) => { if (k) fs.writeFileSync(FILES.key, k); else if (fs.existsSync(FILES.key)) fs.unlinkSync(FILES.key); },
};

const app = createApp(store, {
  ddragon: process.env.DDRAGON_BASE,
  riotBase: process.env.RIOT_API_BASE, // uniquement pour les tests
  adminCode: process.env.ADMIN_CODE || '',
  wait429: true,
});

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); } });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    const body = req.method === 'POST' ? await readBody(req) : {};
    const r = await app.handleApi(req.method, url.pathname, body, req.headers['x-code']);
    res.writeHead(r.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(r.body));
  }
  const file = path.normalize(path.join(PUBLIC_DIR, url.pathname === '/' ? 'index.html' : url.pathname));
  if (req.method !== 'GET' || !file.startsWith(PUBLIC_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    return res.end('Not found');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});

const champions = await app.refreshChampions(true);
console.log(champions.list.length ? `Champions : patch ${champions.version}, ${champions.list.length} champions.` : 'Liste des champions indisponible (pas de connexion ?).');

// Écoute uniquement en local : personne d'autre sur le réseau ne peut accéder à l'app.
server.listen(PORT, '127.0.0.1', async () => {
  const url = `http://localhost:${PORT}`;
  console.log(`\nDéfi Duo Botlane lancé sur ${url}  (Ctrl+C pour arrêter)\n`);
  if (!(await store.getKey())) console.log('Pas de clé API Riot : la saisie manuelle marche, la détection auto non.');
  if (!process.env.NO_OPEN) {
    const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
    exec(cmd, () => {});
  }
  // Synchro automatique : vérifie chaque minute si l'intervalle choisi est écoulé.
  setInterval(async () => {
    const r = await app.autoSync().catch((e) => ({ message: e.message }));
    if (r) console.log(`[synchro auto] ${r.message}`);
  }, 60 * 1000);
});
