// Défi Duo Botlane : version en ligne (Cloudflare Workers).
// - l'interface (public/) est servie par Cloudflare (assets)
// - les données partagées sont dans Workers KV (binding DATA)
// - la clé Riot est un secret (RIOT_API_KEY) ou saisie dans l'app (stockée dans KV), jamais renvoyée à la page
// - un cron synchronise les parties toutes les 5 minutes

import { createApp } from './core.js';

function makeApp(env) {
  const kv = env.DATA;
  const store = {
    getState: () => kv.get('state', 'json'),
    putState: (s) => kv.put('state', JSON.stringify(s)),
    getChamps: () => kv.get('champions', 'json'),
    putChamps: (c) => kv.put('champions', JSON.stringify(c)),
    // La clé saisie dans l'app est prioritaire sur le secret RIOT_API_KEY.
    getKey: async () => (await kv.get('riot-key')) || env.RIOT_API_KEY || '',
    putKey: (k) => (k ? kv.put('riot-key', k) : kv.delete('riot-key')),
  };
  return createApp(store, {
    adminCode: env.ADMIN_CODE || '',
    ddragon: env.DDRAGON_BASE, // surcharges utiles seulement pour les tests
    riotBase: env.RIOT_API_BASE,
    maxMatchesPerSync: 35, // plan gratuit : 50 requêtes sortantes max par exécution
    wait429: false,
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    let body = {};
    if (request.method === 'POST') { try { body = await request.json(); } catch { body = {}; } }
    const r = await makeApp(env).handleApi(request.method, url.pathname, body, request.headers.get('x-code'));
    return new Response(JSON.stringify(r.body), {
      status: r.status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(makeApp(env).autoSync().then((r) => r && console.log('[synchro auto]', r.message)));
  },
};
