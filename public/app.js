// Interface du Défi Duo Botlane. Toute la logique (et la clé Riot) est côté serveur ;
// ici on ne fait qu'afficher l'état et envoyer des actions.

const DD = 'https://ddragon.leagueoflegends.com';
const QUEUES = { 400: 'Draft', 420: 'Solo/Duo', 430: 'Blind', 440: 'Flex', 490: 'Partie rapide', 700: 'Clash' };

let S = null; // état renvoyé par le serveur
let byKey = {};
let pending = null; // résultat manuel en cours de saisie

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
    $('#hero').innerHTML = `<div class="finished">🏆 Défi terminé ! ${duos.length} duos validés.</div>
      <div class="hero-side"><button class="btn ghost" id="btnUndo">↶ Annuler la dernière partie</button></div>`;
    $('#btnUndo').onclick = undo;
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
      <div class="hero-buttons">
        <button class="btn win" id="btnWin">✔ Victoire</button>
        <button class="btn loss" id="btnLoss">✖ Défaite</button>
      </div>
      <button class="btn ghost" id="btnUndo" ${S.games.length ? '' : 'disabled'}>↶ Annuler la dernière partie</button>
    </div>`;
  $('#btnWin').onclick = () => openResult(true);
  $('#btnLoss').onclick = () => openResult(false);
  $('#btnUndo').onclick = undo;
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
    return `<div class="pair ${cls} ${q ? (hit ? 'hit' : 'dim') : ''}" title="Duo ${d.index + 1} : ${esc(duoName(d))}${l ? ` · ${l} défaite(s)` : ''}">
      <span class="idx">${d.index + 1}</span>${badge}
      <div class="imgs">${d.champs.map((k) => `<img loading="lazy" src="${icon(k)}" alt="">`).join('')}</div>
      <div class="n">${esc(duoName(d))}</div></div>`;
  }).join('');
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
    <thead><tr><th>Date</th><th>Duo</th><th>Résultat</th><th>ADC</th><th>Support</th><th>Défaites avant</th><th></th><th></th></tr></thead>
    <tbody>${games.map((g) => {
      const d = S.duos[g.duoIndex];
      const before = S.games.slice(0, S.games.indexOf(g)).filter((x) => x.duoIndex === g.duoIndex && !x.win).length;
      return `<tr>
        <td>${fmtDate(g.date)}</td>
        <td>#${g.duoIndex + 1} ${esc(d ? duoName(d) : '?')}${g.blocked?.length ? ` <span class="tag" title="Duo actuel indisponible">⏭ ${esc(g.blocked.map((k) => champ(k).name).join(', '))} pris/banni</span>` : ''}</td>
        <td class="${g.win ? 'res-win' : 'res-loss'}">${g.win ? 'Victoire' : 'Défaite'}</td>
        <td>${role(g.roles?.adc)}</td>
        <td>${role(g.roles?.support)}</td>
        <td>${g.win ? before : ''}</td>
        <td><span class="tag" title="${esc(g.matchId || '')}">${g.source === 'auto' ? 'Riot' : 'manuel'}</span></td>
        <td><button class="del" data-id="${esc(g.id)}" title="Supprimer cette partie">🗑</button></td>
      </tr>`;
    }).join('')}</tbody></table>`;
  document.querySelectorAll('.del').forEach((b) => (b.onclick = async () => {
    if (!confirm('Supprimer cette partie ? (la progression sera recalculée)')) return;
    try { setState(await api('/api/delete-game', { id: b.dataset.id })); } catch (err) { toast(err.message, true); }
  }));
}

function renderSyncStatus() {
  const el = $('#syncStatus');
  if (!S.riotKeyConfigured) { el.textContent = 'Pas de clé API Riot : saisie manuelle uniquement'; el.className = 'sync-status'; return; }
  if (!S.lastSync) { el.textContent = 'Jamais synchronisé'; el.className = 'sync-status'; return; }
  el.textContent = `Synchro ${fmtDate(S.lastSync.at)} : ${S.lastSync.message}`;
  el.className = `sync-status${S.lastSync.ok ? '' : ' err'}`;
}

// ------------------------------------------------------------------ actions

function openResult(win) {
  pending = { win, duoIndex: S.currentIndex };
  $('#resultTitle').textContent = win ? '✔ Victoire !' : '✖ Défaite';
  $('#resultTitle').style.color = win ? 'var(--win)' : 'var(--loss)';
  // Choix du duo : l'actuel, ou un suivant non validé si un champion était banni / pris en face.
  const doneSet = new Set(S.doneDuos);
  const options = S.duos.filter((d) => !doneSet.has(d.index)).slice(0, 15)
    .map((d, i) => `<option value="${d.index}">#${d.index + 1} ${esc(duoName(d))}${i === 0 ? ' (duo actuel)' : ''}</option>`).join('');
  $('#resultDuo').innerHTML = `<p class="muted">Duo joué <span class="small">(change-le si un champion du duo actuel était banni ou pris en face)</span></p>
    <div class="row"><select id="duoSel">${options}</select></div>`;
  $('#duoSel').onchange = () => { pending.duoIndex = Number($('#duoSel').value); renderChampPick(); };
  renderChampPick();
  $('#dlgResult').showModal();
}

function renderChampPick() {
  const d = S.duos[pending.duoIndex];
  pending.champs = d.free || d.trio ? [] : [...d.champs];
  const pick = $('#resultChampPick');
  if (d.free || d.trio) {
    const opts = (list) => list.map((k) => `<option value="${k}">${esc(champ(k).name)}</option>`).join('');
    const first = d.trio ? d.champs : [d.champs[0]];
    const second = d.trio ? d.champs : S.champions.map((c) => c.key).filter((k) => k !== d.champs[0]);
    pick.innerHTML = `<p class="muted">Champions joués</p><div class="row"><select id="pc1">${opts(first)}</select> + <select id="pc2">${opts(second)}</select></div>`;
    if (d.trio) $('#pc2').value = d.champs[1];
    const upd = () => { pending.champs = [$('#pc1').value, $('#pc2').value]; renderRoles(); };
    $('#pc1').onchange = upd; $('#pc2').onchange = upd;
    upd();
  } else {
    pick.innerHTML = '';
    renderRoles();
  }
}

function renderRoles() {
  const [a, b] = pending.champs;
  const p = S.players.map((x) => esc(x.name));
  const opt = (val, adcP, adcC, supC) => `<label class="role-opt"><input type="radio" name="role" value="${val}">
    <img src="${icon(adcC)}"> <b>${p[adcP]}</b>&nbsp;ADC ${esc(champ(adcC).name)}
    &nbsp;·&nbsp;<img src="${icon(supC)}"> <b>${p[1 - adcP]}</b>&nbsp;support ${esc(champ(supC).name)}</label>`;
  $('#resultRoles').innerHTML = [
    opt('0a', 0, a, b), opt('0b', 0, b, a), opt('1a', 1, a, b), opt('1b', 1, b, a),
    '<label class="role-opt"><input type="radio" name="role" value="" checked> Je ne précise pas</label>',
  ].join('');
}

$('#formResult').addEventListener('submit', async (e) => {
  if (e.submitter?.value !== 'ok') return;
  const v = document.querySelector('input[name="role"]:checked')?.value || '';
  const body = { win: pending.win, champs: pending.champs, duoIndex: pending.duoIndex };
  if (v) {
    body.adcPlayer = Number(v[0]);
    body.adcChamp = v[1] === 'a' ? pending.champs[0] : pending.champs[1];
  }
  try {
    setState(await api('/api/manual', body));
    toast(pending.win ? 'GG ! Duo validé 🎉' : 'Défaite enregistrée, on retente !');
  } catch (err) { toast(err.message, true); }
});

async function undo() {
  if (!confirm('Annuler la dernière partie enregistrée ?')) return;
  try { setState(await api('/api/undo', {})); toast('Dernière partie annulée.'); } catch (err) { toast(err.message, true); }
}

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
