// Cœur du Défi Duo Botlane : logique du défi, API Riot, routes JSON.
// Partagé entre la version locale (server.js, Node) et la version en ligne (worker.js, Cloudflare).
//
// `store` fournit le stockage :
//   getState(), putState(state), getChamps(), putChamps(champs), getKey(), putKey(key|null)
// `opts` : { ddragon, locale, riotBase, adminCode, maxMatchesPerSync, wait429 }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const collator = new Intl.Collator('fr', { sensitivity: 'base', ignorePunctuation: true });

export const RULES_VERSION = 3; // changer ce nombre relance l'import des parties Riot

export const DEFAULT_STATE = {
  rulesVersion: RULES_VERSION,
  players: [
    { name: 'Joueur 1', riotId: '' },
    { name: 'Joueur 2', riotId: '' },
  ],
  settings: {
    oddMode: 'wrap', // 'wrap' : dernier champion + le premier ; 'free' : partenaire libre ; 'trio' : les 3 derniers ensemble
    queues: [400, 420, 430, 440, 490], // draft, solo/duo, blind, flex, partie rapide
    requireBotlane: true,
    autoSyncMinutes: 5,
    region: 'europe',
  },
  order: [], // clés des champions, figées au début du défi
  startedAt: null,
  games: [], // { id, matchId, date, duoIndex, champs:[key,key], win, roles, source, duration, kda }
  processedMatchIds: [],
  lastSync: null,
};

const clone = (o) => JSON.parse(JSON.stringify(o));
const httpError = (status, message) => Object.assign(new Error(message), { status });

export function createApp(store, opts = {}) {
  const DDRAGON = opts.ddragon || 'https://ddragon.leagueoflegends.com';
  const LOCALE = opts.locale || 'fr_FR';
  const MAX_MATCHES = opts.maxMatchesPerSync || Infinity;

  // ------------------------------------------------------------ champions (Data Dragon)

  async function refreshChampions(force = false) {
    let champions = (await store.getChamps()) || { version: null, list: [], checkedAt: 0 };
    if (!force && champions.list.length && champions.runes && Date.now() - (champions.checkedAt || 0) < 6 * 3600 * 1000) return champions;
    try {
      const versions = await (await fetch(`${DDRAGON}/api/versions.json`)).json();
      const version = versions[0];
      if (version !== champions.version || !champions.list.length || !champions.runes) {
        const data = await (await fetch(`${DDRAGON}/cdn/${version}/data/${LOCALE}/champion.json`)).json();
        const list = Object.values(data.data)
          .map((c) => ({ id: c.id, key: String(c.key), name: c.name }))
          .sort((a, b) => collator.compare(a.name, b.name));
        // Sorts d'invocateur et runes, pour afficher les builds.
        const sp = await (await fetch(`${DDRAGON}/cdn/${version}/data/${LOCALE}/summoner.json`)).json();
        const spells = Object.fromEntries(Object.values(sp.data).map((x) => [String(x.key), { name: x.name, img: x.image.full }]));
        const rr = await (await fetch(`${DDRAGON}/cdn/${version}/data/${LOCALE}/runesReforged.json`)).json();
        const runes = {};
        for (const style of rr) {
          runes[style.id] = { name: style.name, icon: style.icon };
          for (const slot of style.slots) for (const r of slot.runes) runes[r.id] = { name: r.name, icon: r.icon };
        }
        champions = { version, list, spells, runes };
      }
      champions.checkedAt = Date.now();
      await store.putChamps(champions);
    } catch (e) {
      console.error('Data Dragon injoignable :', e.message);
    }
    return champions;
  }

  // ------------------------------------------------------------ état

  async function loadState() {
    const raw = (await store.getState()) || {};
    const state = Object.assign(clone(DEFAULT_STATE), raw);
    state.settings = Object.assign(clone(DEFAULT_STATE.settings), raw.settings || {});
    // Données d'une ancienne version (sans numéro de règles) : version 1.
    state.rulesVersion = raw.rulesVersion || (raw.order && raw.order.length ? 1 : RULES_VERSION);
    return state;
  }

  // Fige l'ordre au début ; les nouveaux champions vont à la fin. Renvoie true si modifié.
  function ensureOrder(state, champions) {
    if (state.rulesVersion !== RULES_VERSION) {
      // Les règles ont changé : on réanalyse les parties Riot depuis le début du défi.
      state.rulesVersion = RULES_VERSION;
      state.games = state.games.filter((g) => !g.matchId);
      state.processedMatchIds = [];
      state.lastSync = null;
      if (!champions.list.length) return true;
      ensureOrder(state, champions);
      return true;
    }
    if (!champions.list.length) return false;
    if (!state.order.length) {
      state.order = champions.list.map((c) => c.key);
      state.startedAt = state.startedAt || Date.now();
      return true;
    }
    const known = new Set(state.order);
    const added = champions.list.filter((c) => !known.has(c.key)).map((c) => c.key);
    if (added.length) state.order.push(...added);
    return added.length > 0;
  }

  function buildDuos(state) {
    const o = state.order;
    const duos = [];
    const n = o.length;
    const odd = n % 2 === 1;
    for (let i = 0; i < (odd ? n - 1 : n); i += 2) duos.push({ champs: [o[i], o[i + 1]] });
    if (odd && n > 0) {
      const last = o[n - 1];
      const mode = state.settings.oddMode;
      if (mode === 'free') duos.push({ champs: [last], free: true });
      else if (mode === 'trio' && duos.length) duos[duos.length - 1] = { champs: [o[n - 3], o[n - 2], last], trio: true };
      else duos.push({ champs: [last, o[0]] });
    }
    return duos.map((d, index) => ({ index, ...d }));
  }

  // Rejoue l'historique. Règle : un duo est validé par une victoire. Le duo actuel est le premier
  // duo non validé ; si un de ses champions est banni ou pris en face, on joue le suivant non validé
  // pour cette partie, donc des duos plus loin peuvent être commencés ou validés dans le désordre.
  function computeProgress(state) {
    const duos = buildDuos(state);
    const done = new Set();
    const lossesByDuo = {};
    for (const g of state.games) {
      if (done.has(g.duoIndex) || !duos[g.duoIndex]) continue;
      if (g.win) done.add(g.duoIndex);
      else lossesByDuo[g.duoIndex] = (lossesByDuo[g.duoIndex] || 0) + 1;
    }
    let idx = duos.findIndex((d) => !done.has(d.index));
    const finished = duos.length > 0 && idx === -1;
    if (idx === -1) idx = duos.length;
    return {
      duos,
      currentIndex: idx,
      currentLosses: lossesByDuo[idx] || 0,
      lossesByDuo,
      doneDuos: [...done].sort((x, y) => x - y),
      finished,
    };
  }

  // Un duo est "bloqué" dans une partie si un de ses champions est banni ou joué par quelqu'un d'autre.
  function isBlocked(duo, unavailable) {
    const out = duo.champs.filter((k) => unavailable.has(k)).length;
    if (duo.trio) return out >= 2;
    return out >= 1;
  }

  function matchesDuo(duo, playedKeys) {
    const [a, b] = playedKeys.map(String);
    if (a === b) return false;
    if (duo.free) return a === duo.champs[0] || b === duo.champs[0];
    return duo.champs.includes(a) && duo.champs.includes(b);
  }

  const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  // ------------------------------------------------------------ API Riot

  async function makeRiot(state) {
    const key = ((await store.getKey()) || '').trim();
    let lastCall = 0;
    let calls = 0;
    const riot = async (pathname, query = {}) => {
      if (!key) throw new Error('Aucune clé API Riot configurée.');
      const base = opts.riotBase || `https://${state.settings.region || 'europe'}.api.riotgames.com`;
      const url = new URL(`${base}${pathname}`);
      for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) url.searchParams.set(k, v);
      for (let attempt = 0; attempt < 4; attempt++) {
        const w = lastCall + 80 - Date.now(); // ~12 req/s max (limites : 20/s et 100/2min)
        if (w > 0) await sleep(w);
        lastCall = Date.now();
        calls++;
        const res = await fetch(url, { headers: { 'X-Riot-Token': key } });
        if (res.status === 429) {
          if (!opts.wait429) throw new Error('Limite de requêtes Riot atteinte, la suite sera récupérée à la prochaine synchro.');
          const retry = Math.min(Number(res.headers.get('retry-after')) || 10, 130);
          await sleep(retry * 1000);
          continue;
        }
        if (res.status === 401 || res.status === 403) throw new Error('Clé API refusée (401/403) : elle a sûrement expiré (les clés de dev durent 24h). Mets-en une nouvelle.');
        if (res.status === 404) throw new Error(pathname.includes('by-riot-id') ? 'Riot ID introuvable : vérifie le pseudo, le #TAG et la région.' : `Introuvable (404) : ${url.pathname}`);
        if (!res.ok) throw new Error(`Erreur Riot ${res.status} sur ${url.pathname}`);
        return res.json();
      }
      throw new Error('Trop de limitations de requêtes, réessaie dans 2 minutes.');
    };
    riot.hasKey = !!key;
    riot.calls = () => calls;
    return riot;
  }

  // Ce qu'on garde de chaque joueur pour la fiche du duo.
  function playerDetails(x) {
    const perks = x.perks?.styles || [];
    return {
      champ: String(x.championId),
      position: x.teamPosition || '',
      kills: x.kills, deaths: x.deaths, assists: x.assists,
      level: x.champLevel,
      cs: (x.totalMinionsKilled || 0) + (x.neutralMinionsKilled || 0),
      gold: x.goldEarned,
      damage: x.totalDamageDealtToChampions,
      taken: x.totalDamageTaken,
      vision: x.visionScore,
      items: [x.item0, x.item1, x.item2, x.item3, x.item4, x.item5, x.item6].map((i) => i || 0),
      spells: [x.summoner1Id, x.summoner2Id],
      keystone: perks[0]?.selections?.[0]?.perk || 0,
      secondary: perks[1]?.style || 0,
      pentas: x.pentaKills || 0,
      firstBlood: !!x.firstBloodKill,
    };
  }

  async function puuidOf(riot, riotId) {
    const [gameName, tagLine] = String(riotId).split('#');
    if (!gameName || !tagLine) throw new Error(`Riot ID invalide : "${riotId}" (format attendu : Pseudo#TAG)`);
    const acc = await riot(`/riot/account/v1/accounts/by-riot-id/${encodeURIComponent(gameName.trim())}/${encodeURIComponent(tagLine.trim())}`);
    return acc.puuid;
  }

  async function sync(state) {
    const report = { at: Date.now(), checked: 0, added: [], ok: true, message: '', remaining: 0 };
    try {
      const riot = await makeRiot(state);
      if (!riot.hasKey) throw new Error('Aucune clé API Riot configurée.');
      if (!state.players.every((p) => p.riotId && p.riotId.includes('#'))) throw new Error('Renseigne les deux Riot ID (Pseudo#TAG) dans les réglages.');

      const puuids = [];
      for (const p of state.players) puuids.push(await puuidOf(riot, p.riotId));

      const processed = new Set(state.processedMatchIds);
      const lastGameDate = state.games.filter((g) => g.matchId).reduce((m, g) => Math.max(m, g.date), 0);
      const since = Math.floor(Math.max(state.startedAt || 0, lastGameDate - 6 * 3600 * 1000) / 1000);

      let ids = [];
      for (let start = 0; start < 1000; start += 100) {
        const page = await riot(`/lol/match/v5/matches/by-puuid/${puuids[0]}/ids`, { startTime: since, start, count: 100 });
        ids.push(...page);
        if (page.length < 100) break;
      }
      const known = new Set(state.games.map((g) => g.matchId).filter(Boolean));
      ids = ids.filter((id) => !processed.has(id) && !known.has(id)).reverse(); // ordre chronologique
      if (ids.length > MAX_MATCHES) { report.remaining = ids.length - MAX_MATCHES; ids = ids.slice(0, MAX_MATCHES); }

      const queues = new Set(state.settings.queues.map(Number));
      for (const matchId of ids) {
        const match = await riot(`/lol/match/v5/matches/${matchId}`);
        report.checked++;
        state.processedMatchIds.push(matchId);
        const info = match.info;
        if (!queues.has(info.queueId)) continue;
        const ps = puuids.map((pu) => info.participants.find((x) => x.puuid === pu));
        if (ps.some((x) => !x) || ps[0].teamId !== ps[1].teamId) continue;
        if (info.gameDuration < 300 || ps[0].gameEndedInEarlySurrender) continue; // remake
        const pos = ps.map((x) => x.teamPosition || '');
        if (state.settings.requireBotlane && pos.every(Boolean) && !(pos.includes('BOTTOM') && pos.includes('UTILITY'))) continue;

        const { duos, finished, doneDuos } = computeProgress(state);
        if (finished) break;
        const played = ps.map((x) => String(x.championId));
        // Champions indisponibles pour vous : bannis (des deux côtés) ou joués par les 8 autres joueurs.
        const unavailable = new Set();
        for (const t of info.teams || []) for (const b of t.bans || []) if (b.championId > 0) unavailable.add(String(b.championId));
        for (const x of info.participants) if (!puuids.includes(x.puuid)) unavailable.add(String(x.championId));
        // On parcourt les duos non validés dans l'ordre : on peut sauter un duo seulement s'il est bloqué.
        const doneSet = new Set(doneDuos);
        let duo = null;
        const skipped = [];
        for (const d of duos) {
          if (doneSet.has(d.index)) continue;
          if (matchesDuo(d, played)) { duo = d; break; }
          if (!isBlocked(d, unavailable)) break;
          skipped.push(d.index);
        }
        if (!duo) continue;
        const currentIndex = duo.index;

        const adcI = pos[0] === 'BOTTOM' || pos[1] === 'UTILITY' ? 0 : pos[1] === 'BOTTOM' || pos[0] === 'UTILITY' ? 1 : null;
        const roles = adcI === null ? null : {
          adc: { player: adcI, champ: played[adcI] },
          support: { player: 1 - adcI, champ: played[1 - adcI] },
        };
        const game = {
          matchId,
          date: info.gameEndTimestamp || info.gameCreation + info.gameDuration * 1000,
          duoIndex: currentIndex,
          champs: played,
          win: !!ps[0].win,
          roles,
          source: 'auto',
          duration: info.gameDuration,
          kda: ps.map((x) => `${x.kills}/${x.deaths}/${x.assists}`),
          queueId: info.queueId,
          players: ps.map(playerDetails),
          // Botlane adverse (si Riot l'a détectée)
          vs: info.participants.filter((x) => x.teamId !== ps[0].teamId && ['BOTTOM', 'UTILITY'].includes(x.teamPosition))
            .sort((a, b) => (a.teamPosition === 'BOTTOM' ? -1 : 1)).map((x) => String(x.championId)),
          skipped, // duos sautés car bannis / pris en face
          blocked: skipped.length ? [...new Set(skipped.flatMap((i) => duos[i].champs.filter((k) => unavailable.has(k))))] : [],
        };
        // Déjà saisie à la main ? On la complète au lieu de la compter deux fois.
        const manual = state.games.find((g) => !g.matchId && g.duoIndex === currentIndex && g.win === game.win && Math.abs(g.date - game.date) < 3 * 3600 * 1000);
        if (manual) { Object.assign(manual, { matchId, champs: played, roles: manual.roles || roles, duration: game.duration, kda: game.kda }); continue; }
        state.games.push({ id: newId(), ...game });
        report.added.push({ matchId, win: game.win });
      }
      const wins = report.added.filter((a) => a.win).length;
      report.message = report.checked === 0
        ? 'Aucune nouvelle partie.'
        : `${report.checked} partie(s) analysée(s), ${report.added.length} partie(s) du défi trouvée(s) (${wins} victoire(s)).`
          + (report.remaining ? ` ${report.remaining} restante(s), relance la synchro.` : '');
    } catch (e) {
      report.ok = false;
      report.message = e.message;
    }
    state.processedMatchIds = state.processedMatchIds.slice(-2000);
    state.lastSync = report;
    return report;
  }

  // ------------------------------------------------------------ routes

  async function publicState(state, champions) {
    return {
      version: champions.version,
      champions: champions.list,
      spells: champions.spells || {},
      runes: champions.runes || {},
      players: state.players,
      settings: state.settings,
      startedAt: state.startedAt,
      games: state.games,
      lastSync: state.lastSync,
      riotKeyConfigured: !!(await store.getKey()),
      locked: !!opts.adminCode,
      ...computeProgress(state),
    };
  }

  let syncing = null; // évite deux synchros en même temps (version locale)

  const routes = {
    'GET /api/state': async () => ({}),

    'POST /api/check-code': async () => ({ ok: true }),

    'POST /api/settings': async (state, body) => {
      if (Array.isArray(body.players)) {
        state.players = state.players.map((p, i) => ({
          name: String(body.players[i]?.name ?? p.name).slice(0, 40) || p.name,
          riotId: String(body.players[i]?.riotId ?? p.riotId).trim().slice(0, 40),
        }));
      }
      const s = body.settings || {};
      if (['wrap', 'free', 'trio'].includes(s.oddMode)) state.settings.oddMode = s.oddMode;
      if (Array.isArray(s.queues)) state.settings.queues = s.queues.map(Number).filter(Number.isFinite);
      if (typeof s.requireBotlane === 'boolean') state.settings.requireBotlane = s.requireBotlane;
      if (Number.isFinite(Number(s.autoSyncMinutes))) state.settings.autoSyncMinutes = Math.max(0, Number(s.autoSyncMinutes));
      if (['europe', 'americas', 'asia', 'sea'].includes(s.region)) state.settings.region = s.region;
      // Nouvelle date de début : on oublie les parties détectées et on réanalyse tout depuis cette date.
      const start = Number(body.startedAt);
      if (Number.isFinite(start) && start > 0 && start !== state.startedAt) {
        if (start < Date.now() - 365 * 24 * 3600 * 1000) throw httpError(400, 'Date de début trop ancienne (1 an max).');
        state.startedAt = start;
        state.games = state.games.filter((g) => !g.matchId);
        state.processedMatchIds = [];
        state.lastSync = null;
      }
      return { save: true };
    },

    // La clé est stockée côté serveur et n'est jamais renvoyée au navigateur.
    'POST /api/riot-key': async (state, body) => {
      const key = String(body.key || '').trim();
      if (key && !/^RGAPI-[0-9a-f-]{36}$/i.test(key)) throw httpError(400, 'Format de clé inattendu (attendu : RGAPI-xxxxxxxx-...)');
      await store.putKey(key || null);
      return {};
    },

    'POST /api/riot-test': async (state) => {
      const riot = await makeRiot(state);
      const out = [];
      if (!riot.hasKey) return { extra: { message: 'Aucune clé API Riot configurée.' } };
      for (const p of state.players) {
        if (!p.riotId) { out.push(`${p.name} : Riot ID manquant (format Pseudo#TAG)`); continue; }
        try { await puuidOf(riot, p.riotId); out.push(`${p.riotId} : OK`); } catch (e) { out.push(`${p.riotId} : ${e.message}`); }
      }
      if (out.some((l) => l.includes('OK'))) out.push('La clé fonctionne.');
      return { extra: { message: out.join('\n') } };
    },

    'POST /api/sync': async (state) => {
      if (syncing) await syncing;
      syncing = sync(state);
      try { return { save: true, extra: { report: await syncing } }; } finally { syncing = null; }
    },

    'POST /api/reset': async (state, body) => {
      if (body.confirm !== 'RESET') throw httpError(400, 'Confirmation manquante.');
      const fresh = { ...clone(DEFAULT_STATE), players: state.players, settings: state.settings };
      for (const k of Object.keys(state)) delete state[k];
      Object.assign(state, fresh);
      return { save: true };
    },
  };

  // Traite une requête /api/... et renvoie { status, body }.
  async function handleApi(method, pathname, body, code) {
    const route = routes[`${method} ${pathname}`];
    if (!route) return { status: 404, body: { error: 'Not found' } };
    try {
      if (method !== 'GET' && opts.adminCode && code !== opts.adminCode) throw httpError(401, 'Code secret incorrect.');
      const champions = await refreshChampions();
      const state = await loadState();
      let dirty = ensureOrder(state, champions);
      const r = (await route(state, body || {})) || {};
      dirty = dirty || r.save;
      if (dirty) await store.putState(state);
      return { status: 200, body: { ...(await publicState(state, champions)), ...(r.extra || {}) } };
    } catch (e) {
      return { status: e.status || 500, body: { error: e.message } };
    }
  }

  // Synchro automatique (cron Cloudflare ou minuterie locale).
  async function autoSync() {
    const state = await loadState();
    if (!(Number(state.settings.autoSyncMinutes) > 0) || !(await store.getKey()) || !state.players.every((p) => p.riotId)) return null;
    // Respecte l'intervalle choisi (le cron tourne toutes les 5 min).
    // (sauf s'il reste des parties à récupérer : on enchaîne).
    if (state.lastSync && !state.lastSync.remaining && Date.now() - state.lastSync.at < state.settings.autoSyncMinutes * 60 * 1000 - 30 * 1000) return null;
    const champions = await refreshChampions();
    ensureOrder(state, champions);
    const report = await sync(state);
    await store.putState(state);
    return report;
  }

  return { handleApi, autoSync, refreshChampions, loadState };
}
