// Interface du Défi Duo Botlane. Toute la logique (et la clé Riot) est côté serveur ;
// ici on ne fait qu'afficher l'état et envoyer des actions.

const DD = 'https://ddragon.leagueoflegends.com';
const QUEUES = { 400: 'Draft', 420: 'Solo/Duo', 430: 'Blind', 440: 'Flex', 490: 'Partie rapide', 700: 'Clash' };

let S = null; // état renvoyé par le serveur
let byKey = {};

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const champ = (k) => byKey[k] || { id: '', name: '?' };
const icon = (k) => `${DD}/cdn/${S.version}/img/champion/${champ(k).id}.png`;
const loading = (k) => `${DD}/cdn/img/champion/loading/${champ(k).id}_0.jpg`;
const duoName = (d) => (d.free ? `${champ(d.champs[0]).name} + ?` : d.champs.map((k) => champ(k).name).join(' + '));
const fmtDate = (ms) => new Date(ms).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });

// Code secret (version en ligne) : demandé une fois, gardé dans ce navigateur.
const codeKey = 'defi-duo-code';
async function api(path, body, retried = false) {
  const opts = body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Code': localStorage.getItem(codeKey) || '' },
    body: JSON.stringify(body),
  };
  const res = await fetch(path, opts);
  let data;
  try { data = await res.json(); } catch { throw new Error(`Le serveur ne répond pas correctement (${res.status}). Réessaie dans quelques secondes.`); }
  if (res.status === 401 && !retried) {
    const c = prompt(localStorage.getItem(codeKey) ? 'Code incorrect. Code secret du défi :' : 'Code secret du défi (pour modifier) :');
    if (c) { localStorage.setItem(codeKey, c.trim()); return api(path, body, true); }
  }
  if (res.status === 401) localStorage.removeItem(codeKey);
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}

function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = `toast show${err ? ' err' : ''}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.className = 'toast'), 4200);
}

function setState(s) {
  if (!s || !Array.isArray(s.champions)) return;
  S = s;
  byKey = Object.fromEntries(S.champions.map((c) => [c.key, c]));
  render();
}

// ------------------------------------------------------------------ rendu

function render() {
  if (!S.champions.length) {
    $('#hero').innerHTML = `<p class="muted">Impossible de charger la liste des champions. Vérifie ta connexion internet puis relance l'app.</p>`;
    return;
  }
  renderHero();
  renderStats();
  renderGrid();
  renderHistory();
  renderSyncStatus();
}

function renderHero() {
  const { duos, currentIndex, currentLosses, finished } = S;
  if (finished) {
    $('#hero').innerHTML = `<div class="finished">🏆 Défi terminé ! ${duos.length} duos validés.</div>`;
    return;
  }
  const d = duos[currentIndex];
  const champsHtml = (d.free ? [d.champs[0]] : d.champs)
    .map((k) => `<div class="champ-big"><img src="${loading(k)}" alt=""><div class="name">${esc(champ(k).name)}</div></div>`)
    .join('<div class="plus">+</div>');
  const freeHint = d.free ? '<div class="plus">+</div><div class="champ-big"><div class="name muted">n\'importe quel champion</div></div>' : '';
  const doneSet = new Set(S.doneDuos);
  const nexts = duos.slice(currentIndex + 1).filter((n) => !doneSet.has(n.index)).slice(0, 3)
    .map((n) => `<span>${n.champs.map((k) => `<img src="${icon(k)}" title="${esc(champ(k).name)}">`).join('')} ${esc(duoName(n))}</span>`)
    .join(' · ');
  const players = S.players.map((p) => esc(p.name)).join(' & ');
  $('#hero').innerHTML = `
    <div>
      <div class="hero-label">Duo actuel · ${currentIndex + 1} / ${duos.length}${d.trio ? ' · trio : jouez-en deux' : ''} · ${players}</div>
      <div class="duo">${champsHtml}${freeHint}</div>
      ${nexts ? `<div class="next">Ensuite : ${nexts}</div>` : ''}
      ${aheadInfo()}
    </div>
    <div class="hero-side">
      <div class="losses">
        <div class="num ${currentLosses ? '' : 'zero'}">${currentLosses}</div>
        <div class="lbl">défaite${currentLosses > 1 ? 's' : ''} sur ce duo</div>
      </div>
      <button class="btn ghost" id="btnHeroDetail">📊 Fiche du duo</button>
    </div>`;
  $('#btnHeroDetail').onclick = () => openDuo(currentIndex);
}

// Duos validés ou commencés en avance (le duo actuel était banni ou pris en face).
function aheadInfo() {
  const ahead = S.doneDuos.filter((i) => i > S.currentIndex).length;
  const started = Object.keys(S.lossesByDuo).map(Number).filter((i) => i > S.currentIndex && !S.doneDuos.includes(i)).length;
  if (!ahead && !started) return '';
  const parts = [];
  if (ahead) parts.push(`${ahead} duo${ahead > 1 ? 's' : ''} déjà validé${ahead > 1 ? 's' : ''} en avance`);
  if (started) parts.push(`${started} commencé${started > 1 ? 's' : ''} en avance`);
  return `<div class="next">⏭ ${parts.join(' · ')} (champion banni ou pris en face)</div>`;
}

function computeStats() {
  const games = S.games;
  const wins = games.filter((g) => g.win).length;
  const losses = games.length - wins;
  let hardest = null;
  for (const [idx, n] of Object.entries(S.lossesByDuo)) if (!hardest || n > hardest.n) hardest = { idx: Number(idx), n };
  // stats par joueur / rôle sur les victoires
  const adcCount = [0, 0];
  for (const g of games) if (g.win && g.roles) adcCount[g.roles.adc.player]++;
  const totalSec = games.reduce((s, g) => s + (g.duration || 0), 0);
  // série actuelle
  let streak = 0; let streakWin = null;
  for (const g of [...games].sort((a, b) => b.date - a.date)) {
    if (streakWin === null) streakWin = g.win;
    if (g.win !== streakWin) break;
    streak++;
  }
  return { wins, losses, hardest, adcCount, totalSec, streak, streakWin };
}

function renderStats() {
  const st = computeStats();
  const total = S.duos.length;
  const done = S.doneDuos.length;
  const pct = total ? (done / total) * 100 : 0;
  const wr = S.games.length ? Math.round((st.wins / S.games.length) * 100) : 0;
  const avg = done ? (st.losses / done).toFixed(1) : '–';
  const hardest = st.hardest
    ? `<div class="hard">${S.duos[st.hardest.idx].champs.map((k) => `<img src="${icon(k)}">`).join('')}<div><div>${esc(duoName(S.duos[st.hardest.idx]))}</div><div class="s">${st.hardest.n} défaite${st.hardest.n > 1 ? 's' : ''}</div></div></div>`
    : '<div class="s">Pas encore de défaite 😎</div>';
  const hours = st.totalSec ? `${Math.floor(st.totalSec / 3600)}h${String(Math.round((st.totalSec % 3600) / 60)).padStart(2, '0')} de jeu détecté` : '';
  $('#stats').innerHTML = `
    <div class="stat wide"><div class="l">Progression</div><div class="v">${pct.toFixed(1)} %</div>
      <div class="s">${done} / ${total} duos validés · ${S.champions.length} champions</div><div class="bar"><div style="width:${pct}%"></div></div></div>
    <div class="stat"><div class="l">Parties</div><div class="v">${S.games.length}</div><div class="s">${st.wins} V · ${st.losses} D</div></div>
    <div class="stat"><div class="l">Winrate</div><div class="v">${S.games.length ? wr + ' %' : '–'}</div><div class="s">${st.streak ? `série : ${st.streak} ${st.streakWin ? 'victoire' : 'défaite'}${st.streak > 1 ? 's' : ''}` : ''}</div></div>
    <div class="stat"><div class="l">Défaites / duo</div><div class="v">${avg}</div><div class="s">en moyenne${hours ? ' · ' + hours : ''}</div></div>
    <div class="stat"><div class="l">ADC sur les victoires</div><div class="v" style="font-size:18px">${S.players.map((p, i) => `${esc(p.name)} : ${st.adcCount[i]}`).join('<br>')}</div></div>
    <div class="stat wide"><div class="l">Duo le plus difficile</div>${hardest}</div>`;
}

function renderGrid() {
  const q = $('#search').value.trim().toLowerCase();
  $('#grid').innerHTML = S.duos.map((d) => {
    const cls = S.doneDuos.includes(d.index) ? 'done' : d.index === S.currentIndex ? 'current' : (S.lossesByDuo[d.index] ? 'started' : 'todo');
    const l = S.lossesByDuo[d.index] || 0;
    const hit = q && d.champs.some((k) => champ(k).name.toLowerCase().includes(q));
    const badge = cls === 'done' ? `<span class="badge ok">✔${l ? ' ' + l : ''}</span>` : l ? `<span class="badge">${l}</span>` : '';
    return `<div class="pair ${cls} ${q ? (hit ? 'hit' : 'dim') : ''}" data-duo="${d.index}" title="Duo ${d.index + 1} : ${esc(duoName(d))}${l ? ` · ${l} défaite(s)` : ''}">
      <span class="idx">${d.index + 1}</span>${badge}
      <div class="imgs">${d.champs.map((k) => `<img loading="lazy" src="${icon(k)}" alt="">`).join('')}</div>
      <div class="n">${esc(duoName(d))}</div></div>`;
  }).join('');
  document.querySelectorAll('#grid .pair').forEach((el) => (el.onclick = () => openDuo(Number(el.dataset.duo))));
}

function renderHistory() {
  const all = $('#showLosses').checked;
  const games = [...S.games].filter((g) => all || g.win).sort((a, b) => b.date - a.date);
  if (!games.length) {
    $('#history').innerHTML = `<div class="empty">${all ? 'Aucune partie enregistrée.' : 'Aucune victoire pour l\'instant. Au boulot !'}</div>`;
    return;
  }
  const role = (r) => r ? `<img src="${icon(r.champ)}">${esc(champ(r.champ).name)} <span class="muted">(${esc(S.players[r.player]?.name)})</span>` : '<span class="muted">?</span>';
  $('#history').innerHTML = `<table>
    <thead><tr><th>Date</th><th>Duo</th><th>Résultat</th><th>ADC</th><th>Support</th><th>Défaites avant</th><th></th></tr></thead>
    <tbody>${games.map((g) => {
      const d = S.duos[g.duoIndex];
      const before = S.games.slice(0, S.games.indexOf(g)).filter((x) => x.duoIndex === g.duoIndex && !x.win).length;
      return `<tr data-duo="${g.duoIndex}" class="clickable">
        <td>${fmtDate(g.date)}</td>
        <td>#${g.duoIndex + 1} ${esc(d ? duoName(d) : '?')}${g.blocked?.length ? ` <span class="tag" title="Duo actuel indisponible">⏭ ${esc(g.blocked.map((k) => champ(k).name).join(', '))} pris/banni</span>` : ''}</td>
        <td class="${g.win ? 'res-win' : 'res-loss'}">${g.win ? 'Victoire' : 'Défaite'}</td>
        <td>${role(g.roles?.adc)}</td>
        <td>${role(g.roles?.support)}</td>
        <td>${g.win ? before : ''}</td>
        <td><span class="tag" title="${esc(g.matchId || '')}">${g.source === 'auto' ? 'Riot' : 'manuel'}</span></td>
      </tr>`;
    }).join('')}</tbody></table>`;
  document.querySelectorAll('#history tr[data-duo]').forEach((tr) => (tr.onclick = () => openDuo(Number(tr.dataset.duo))));
}

function renderSyncStatus() {
  const el = $('#syncStatus');
  if (!S.riotKeyConfigured) { el.textContent = 'Pas de clé API Riot : ajoute-la dans les réglages'; el.className = 'sync-status'; return; }
  if (!S.lastSync) { el.textContent = 'Jamais synchronisé'; el.className = 'sync-status'; return; }
  el.textContent = `Synchro ${fmtDate(S.lastSync.at)} : ${S.lastSync.message}`;
  el.className = `sync-status${S.lastSync.ok ? '' : ' err'}`;
}

// ------------------------------------------------------------------ actions

async function doSync() {
  const btn = $('#btnSync');
  btn.disabled = true; btn.textContent = '⟳ Synchro…';
  try {
    const { report, ...state } = await api('/api/sync', {});
    setState(state);
    toast(report.message, !report.ok);
    // Import en plusieurs fois (limites Riot / Cloudflare) : on enchaîne tout seul.
    if (report.ok && report.remaining) {
      clearTimeout(doSync.next);
      doSync.next = setTimeout(doSync, 75000);
      toast(`${report.message} Suite automatique dans 75 s (garde la page ouverte, ou la synchro auto prendra le relais).`);
    }
  } catch (err) { toast(err.message, true); }
  btn.disabled = false; btn.textContent = '⟳ Synchroniser Riot';
}
$('#btnSync').onclick = doSync;

// ------------------------------------------------------------------ réglages

const toDateInput = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

function openSettings() {
  const f = $('#formSettings');
  S.players.forEach((p, i) => { f[`p${i}name`].value = p.name; f[`p${i}riot`].value = p.riotId; });
  f.riotKey.value = '';
  f.region.value = S.settings.region || 'europe';
  f.autoSync.value = S.settings.autoSyncMinutes;
  f.requireBotlane.checked = S.settings.requireBotlane;
  f.oddMode.value = S.settings.oddMode;
  f.startDate.value = S.startedAt ? toDateInput(S.startedAt) : '';
  $('#keyStatus').textContent = S.riotKeyConfigured
    ? '✔ Une clé est configurée. Colle une nouvelle clé pour la remplacer.'
    : '✖ Aucune clé configurée.';
  $('#queues').innerHTML = 'Files prises en compte : ' + Object.entries(QUEUES).map(([id, name]) =>
    `<label><input type="checkbox" name="q" value="${id}" ${S.settings.queues.includes(Number(id)) ? 'checked' : ''}> ${name}</label>`).join('');
  $('#testOut').textContent = '';
  $('#dlgSettings').showModal();
}
$('#btnSettings').onclick = openSettings;

async function saveSettings() {
  const f = $('#formSettings');
  // Début du défi : minuit (heure locale) du jour choisi ; inchangé si le jour n'a pas bougé.
  let startedAt;
  if (f.startDate.value && f.startDate.value !== toDateInput(S.startedAt)) {
    const [y, m, d] = f.startDate.value.split('-').map(Number);
    startedAt = new Date(y, m - 1, d).getTime();
    if (!confirm(`Analyser toutes les parties depuis le ${f.startDate.value.split('-').reverse().join('/')} ? Les parties déjà détectées seront recalculées.`)) startedAt = undefined;
  }
  const body = {
    startedAt,
    players: [0, 1].map((i) => ({ name: f[`p${i}name`].value.trim() || `Joueur ${i + 1}`, riotId: f[`p${i}riot`].value.trim() })),
    settings: {
      region: f.region.value,
      autoSyncMinutes: Number(f.autoSync.value) || 0,
      requireBotlane: f.requireBotlane.checked,
      oddMode: f.oddMode.value,
      queues: [...f.querySelectorAll('input[name="q"]:checked')].map((x) => Number(x.value)),
    },
  };
  let s = await api('/api/settings', body);
  if (f.riotKey.value.trim()) s = await api('/api/riot-key', { key: f.riotKey.value.trim() });
  setState(s);
  if (startedAt) doSync(); // lance tout de suite l'import
}

$('#formSettings').addEventListener('submit', async (e) => {
  if (e.submitter?.value !== 'ok') return;
  try { await saveSettings(); toast('Réglages enregistrés.'); } catch (err) { toast(err.message, true); }
});

$('#btnTest').onclick = async () => {
  $('#testOut').textContent = 'Test en cours…';
  try {
    await saveSettings();
    $('#testOut').textContent = (await api('/api/riot-test', {})).message;
  } catch (err) { $('#testOut').textContent = err.message; }
};

$('#btnReset').onclick = async () => {
  const v = prompt('Tout l\'historique sera effacé. Tape RESET pour confirmer.');
  if (v !== 'RESET') return;
  try { setState(await api('/api/reset', { confirm: 'RESET' })); $('#dlgSettings').close(); toast('Défi remis à zéro.'); } catch (err) { toast(err.message, true); }
};

$('#search').oninput = renderGrid;
$('#showLosses').onchange = renderHistory;

// ------------------------------------------------------------------ démarrage

async function load() {
  try {
    setState(await api('/api/state'));
  } catch (err) {
    if (!S) $('#hero').innerHTML = `<p class="muted">Chargement impossible : ${esc(err.message)}<br>Nouvel essai automatique dans 5 secondes…</p>`;
    return false;
  }
  return true;
}

// Tant que les données ne sont pas chargées, les boutons ne font rien.
for (const id of ['#btnSync', '#btnSettings']) {
  const btn = $(id);
  const handler = btn.onclick;
  btn.onclick = () => (S ? handler() : toast('Données pas encore chargées, patiente un instant.', true));
}

(async function init() {
  while (!(await load())) await new Promise((r) => setTimeout(r, 5000));
  // rafraîchit l'affichage régulièrement (la synchro auto tourne côté serveur)
  setInterval(() => { if (!document.querySelector('dialog[open]')) load(); }, 30000);
})();

// ------------------------------------------------------------------ fiche d'un duo

const itemImg = (id) => (id ? `<img class="item" src="${DD}/cdn/${S.version}/img/item/${id}.png" alt="">` : '<span class="item empty"></span>');
const spellImg = (id) => { const x = S.spells[String(id)]; return x ? `<img class="spell" title="${esc(x.name)}" src="${DD}/cdn/${S.version}/img/spell/${x.img}">` : ''; };
const runeImg = (id) => { const x = S.runes[String(id)]; return x ? `<img class="rune" title="${esc(x.name)}" src="${DD}/cdn/img/${x.icon}">` : ''; };
const fmtDur = (sec) => (sec ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : '–');
const kdaRatio = (k, d, a) => (d ? ((k + a) / d).toFixed(2) : 'Parfait');
const fmtK = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n ?? '–'));

function openDuo(index) {
  const d = S.duos[index];
  if (!d) return;
  const games = S.games.filter((g) => g.duoIndex === index);
  const wins = games.filter((g) => g.win);
  const done = S.doneDuos.includes(index);
  const status = done ? `<span class="res-win">✔ Validé le ${fmtDate(wins[0].date)}</span>`
    : index === S.currentIndex ? '<span style="color:var(--gold2)">● Duo actuel</span>'
    : games.length ? '<span class="res-loss">● Commencé en avance</span>' : '<span class="muted">À venir</span>';
  const totalSec = games.reduce((t, g) => t + (g.duration || 0), 0);

  // Stats par champion (avec qui l'a joué et dans quel rôle).
  const perChamp = d.champs.map((k) => {
    const rows = [];
    for (const g of games) for (const [i, p] of (g.players || []).entries()) if (p.champ === k) rows.push({ g, p, i });
    if (!rows.length) return `<div class="cstat"><img src="${icon(k)}"><div><b>${esc(champ(k).name)}</b><div class="muted small">Pas encore de détail</div></div></div>`;
    const sum = (f) => rows.reduce((t, r) => t + (f(r) || 0), 0);
    const n = rows.length;
    const by = {};
    for (const r of rows) { const who = S.players[r.i]?.name || '?'; const role = r.p.position === 'BOTTOM' ? 'ADC' : r.p.position === 'UTILITY' ? 'support' : '?'; by[`${who} ${role}`] = (by[`${who} ${role}`] || 0) + 1; }
    const csMin = sum((r) => r.p.cs) / Math.max(1, sum((r) => r.g.duration) / 60);
    return `<div class="cstat"><img src="${icon(k)}"><div>
      <b>${esc(champ(k).name)}</b> <span class="muted small">${Object.entries(by).map(([w, c]) => `${esc(w)} ×${c}`).join(' · ')}</span>
      <div class="small">KDA moyen <b>${(sum((r) => r.p.kills) / n).toFixed(1)} / ${(sum((r) => r.p.deaths) / n).toFixed(1)} / ${(sum((r) => r.p.assists) / n).toFixed(1)}</b>
      (${kdaRatio(sum((r) => r.p.kills), sum((r) => r.p.deaths), sum((r) => r.p.assists))}) · ${csMin.toFixed(1)} CS/min · ${fmtK(Math.round(sum((r) => r.p.damage) / n))} dégâts · ${Math.round(sum((r) => r.p.vision) / n)} vision</div></div></div>`;
  }).join('');

  const playerLine = (p, i) => `<div class="pline">
      <img class="pchamp" src="${icon(p.champ)}" title="${esc(champ(p.champ).name)}">
      <div class="spells">${spellImg(p.spells?.[0])}${spellImg(p.spells?.[1])}</div>
      <div class="spells">${runeImg(p.keystone)}${runeImg(p.secondary)}</div>
      <div class="pinfo"><b>${esc(S.players[i]?.name)}</b> <span class="muted small">${p.position === 'BOTTOM' ? 'ADC' : p.position === 'UTILITY' ? 'Support' : ''}</span>
        <div class="small">${p.kills}/${p.deaths}/${p.assists} <span class="muted">(${kdaRatio(p.kills, p.deaths, p.assists)})</span> · ${p.cs} CS · ${fmtK(p.damage)} dégâts · ${fmtK(p.gold)} or${p.pentas ? ' · 🔥 PENTA' : ''}</div></div>
      <div class="items">${(p.items || []).map(itemImg).join('')}</div>
    </div>`;

  const gamesHtml = games.length ? [...games].reverse().map((g) => `
    <div class="game ${g.win ? 'gwin' : 'gloss'}">
      <div class="ghead">
        <b class="${g.win ? 'res-win' : 'res-loss'}">${g.win ? 'Victoire' : 'Défaite'}</b>
        <span class="muted small">${fmtDate(g.date)} · ${fmtDur(g.duration)} · ${QUEUES[g.queueId] || ''}</span>
        ${g.vs?.length ? `<span class="small muted">contre ${g.vs.map((k) => `<img class="mini" src="${icon(k)}" title="${esc(champ(k).name)}">`).join('')}</span>` : ''}
        ${g.blocked?.length ? `<span class="tag">⏭ ${esc(g.blocked.map((k) => champ(k).name).join(', '))} pris/banni</span>` : ''}
      </div>
      ${g.players ? g.players.map(playerLine).join('') : `<div class="small muted">${g.kda ? g.kda.map((x, i) => `${esc(S.players[i]?.name)} ${x}`).join(' · ') : 'Pas de détail pour cette partie'}</div>`}
    </div>`).join('') : '<div class="empty">Aucune partie jouée sur ce duo pour l\'instant.</div>';

  $('#duoBody').innerHTML = `
    <div class="dhead">
      ${d.champs.map((k) => `<img src="${icon(k)}">`).join('')}
      <div><h3>#${index + 1} ${esc(duoName(d))}</h3><div>${status}</div></div>
    </div>
    <div class="dstats">
      <div class="stat"><div class="l">Parties</div><div class="v">${games.length}</div></div>
      <div class="stat"><div class="l">V / D</div><div class="v"><span class="res-win">${wins.length}</span> / <span class="res-loss">${games.length - wins.length}</span></div></div>
      <div class="stat"><div class="l">Winrate</div><div class="v">${games.length ? Math.round((wins.length / games.length) * 100) + ' %' : '–'}</div></div>
      <div class="stat"><div class="l">Temps de jeu</div><div class="v">${totalSec ? `${Math.floor(totalSec / 3600)}h${String(Math.round((totalSec % 3600) / 60)).padStart(2, '0')}` : '–'}</div><div class="s">${games.length ? 'moy. ' + fmtDur(Math.round(totalSec / games.length)) : ''}</div></div>
    </div>
    <h4>Par champion</h4>${perChamp}
    <h4>Parties</h4>${gamesHtml}`;
  $('#dlgDuo').showModal();
}
