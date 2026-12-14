# Défi Duo Botlane

Petite app (en ligne ou sur ton PC) pour suivre le défi : **jouer tous les champions de League of Legends en duo botlane, dans l'ordre alphabétique** (Aatrox + Ahri, puis Akali + Akshan, etc.). Peu importe qui est ADC ou support, mais on ne passe au duo suivant **qu'après une victoire** avec le duo actuel.

Ce que l'app affiche :

- le **duo actuel** en grand, avec le **compteur de défaites** sur ce duo et les prochains duos ;
- la **grille de tous les duos** (icônes officielles Data Dragon, liste toujours à jour) : validés, en cours, à venir, avec le nombre de défaites de chacun ;
- des **stats** : progression en %, parties jouées, winrate, série en cours, défaites moyennes par duo, temps de jeu, qui a été ADC le plus souvent, **duo le plus difficile** ;
- l'**historique** des victoires (et des défaites si tu coches la case) avec qui jouait ADC / support et sur quel champion.

**Règle du ban / pick adverse** : si un champion du duo actuel est banni ou pris par un autre joueur, vous passez au premier duo suivant non validé, **pour cette partie seulement**. Un duo plus loin peut donc être commencé, voire validé, avant celui qui le précède (ex. Cho'Gath + Cassiopeia). La synchro le vérifie avec les bans et les picks de la partie ; en saisie manuelle, choisis le duo joué dans la liste.

Les parties peuvent être détectées **automatiquement via l'API Riot**, ou saisies **à la main** (boutons Victoire / Défaite).

---

## 1. Mettre l'app en ligne (un lien à envoyer à ton pote)

L'app s'héberge **gratuitement sur Cloudflare Workers**. Une fois en ligne :

- vous ouvrez tous les deux le même lien (`https://defi-duo-botlane.<ton-nom>.workers.dev`), sur PC ou téléphone ;
- la progression est **partagée** (stockée chez Cloudflare) ;
- la synchro Riot tourne **toute seule toutes les 5 minutes**, même si personne n'a la page ouverte ;
- tout le monde peut **voir** la page, mais il faut le **code secret** pour modifier quoi que ce soit.

Le plan gratuit (100 000 requêtes par jour) est très largement suffisant. Pas de carte bancaire.

### Étapes (une seule fois, sans terminal)

Le code est sur GitHub (dépôt `defi-duo-botlane`). Cloudflare le surveille : **à chaque nouvelle version poussée sur la branche `main`, le site se met à jour tout seul**, et la progression est conservée.

1. **Crée un compte Cloudflare gratuit** : <https://dash.cloudflare.com/sign-up>, puis confirme ton adresse mail.
2. Dans le tableau de bord Cloudflare : **Compute (Workers) → Workers & Pages → Create application → Import a repository**.
3. Clique sur **Connect GitHub**, autorise Cloudflare et donne-lui accès au dépôt `defi-duo-botlane`, puis sélectionne-le.
4. Laisse les réglages proposés (nom du projet `defi-duo-botlane`, commande de déploiement `npx wrangler deploy`, branche `main`) et clique sur **Create and deploy**. Le stockage des données est créé automatiquement.
5. Quand c'est terminé, ouvre le Worker → **Settings → Variables and Secrets → Add** :
   - Type : **Secret**, nom : `ADMIN_CODE`, valeur : le code secret que vous utiliserez pour modifier le défi. Enregistre (**Deploy**).
6. Ton lien est affiché dans l'onglet **Overview** (ou Settings → Domains & Routes) : `https://defi-duo-botlane.<ton-nom>.workers.dev`.
7. Ouvre le lien, clique sur **⚙ Réglages** : mets vos noms, vos deux **Riot ID** et ta **clé API Riot** (voir partie 4). L'app te demande le code secret au premier enregistrement ; ton navigateur le retient ensuite.
8. Envoie le lien **et le code** à ton pote. C'est fini !

### Et après ?

- **Nouvelle version** : un push sur `main` suffit, Cloudflare redéploie en une minute (onglet *Deployments* pour suivre). Les données restent.
- **Changer la clé Riot** (la clé de dev expire toutes les 24h) : directement dans ⚙ Réglages.
- **Logs** de la synchro auto : onglet *Logs* du Worker.
- Quelqu'un qui a le lien sans le code peut seulement regarder.

<details>
<summary>Alternative : déployer depuis ton PC avec le terminal</summary>

```
npm install
npx wrangler login
npx wrangler deploy
npx wrangler secret put ADMIN_CODE
```
</details>

## 2. Ou bien : la lancer juste sur ton PC

Si tu préfères sans hébergement (rien n'est partagé, ça ne marche que sur ton PC) :

- **Windows** : double-clic sur `lancer.bat`
- **macOS / Linux** : `./lancer.sh`
- ou dans un terminal : `npm start`

Le navigateur s'ouvre sur <http://localhost:3000>. Pas besoin de `npm install` pour cette version. Les données sont dans le dossier `data/`, et la clé Riot peut aussi être mise dans un fichier `.env` (copie `.env.example`).

Au premier lancement, l'app télécharge la liste des champions et **fige l'ordre du défi**. Si Riot sort un nouveau champion pendant le défi, il est ajouté **à la fin** de la liste pour ne pas décaler vos duos.

## 3. Réglages (bouton ⚙ en haut à droite)

- **Noms des joueurs** et **Riot ID** de chacun, au format `Pseudo#TAG` (ex. `Luka#EUW`).
- **Clé API Riot** (voir plus bas).
- **Région** : `europe` pour EUW / EUNE.
- **Files prises en compte** : par défaut Draft, Solo/Duo, Blind, Flex et Partie rapide. Les ARAM, Arena, etc. sont ignorés.
- **Exiger la botlane** : la partie ne compte que si l'un de vous est en `BOTTOM` et l'autre en `UTILITY` (support), selon ce que Riot a détecté.
- **Synchro auto** : toutes les X minutes tant que l'app tourne (0 pour désactiver).
- **Nombre impair de champions** : par défaut, le dernier champion joue **avec Aatrox** (on boucle). Deux autres options existent si vous changez d'avis.

---

## 4. L'API Riot : comment ça marche

### Obtenir une clé

1. Va sur <https://developer.riotgames.com> et connecte-toi avec ton compte Riot.
2. Sur ton tableau de bord, tu as une **clé de développement** (`RGAPI-…`).
   - ⚠️ Elle **expire toutes les 24 heures** : il faut cliquer sur « Regenerate » et recoller la nouvelle clé dans les réglages de l'app.
3. Pour ne plus avoir à la renouveler chaque jour, demande une **clé personnelle** (*Personal API Key*) : sur le portail, « Register product » → « Personal API Key ». Elle est faite pour un usage perso / petit groupe, n'expire pas tous les jours et a les mêmes limites (20 requêtes/seconde, 100 requêtes/2 minutes), largement suffisant ici.

### Où mettre la clé

- **Le plus simple** : ⚙ Réglages → coller la clé → Enregistrer (ou Tester). Elle est gardée côté serveur (dans le stockage Cloudflare en ligne, ou dans `data/riot-key.txt` en local).
- **Autre option en ligne** : un secret `RIOT_API_KEY` dans Settings → Variables and Secrets du Worker. **En local** : fichier `.env` (copie `.env.example`).

Si les deux existent, celle saisie dans l'app est prioritaire.

### Pourquoi la clé reste côté serveur

La clé, c'est comme un mot de passe lié à ton compte Riot Developer. Si elle était dans le code de la page web (le « front »), n'importe qui ayant le lien pourrait la lire avec les outils développeur du navigateur. Ici :

- c'est le **serveur** (le Worker Cloudflare, ou `server.js` en local) qui appelle Riot ; la page lui demande seulement « synchronise » ;
- la clé n'est **jamais renvoyée** à la page (les réglages affichent seulement « une clé est configurée ») ;
- changer la clé ou les réglages demande le **code secret**.

Ne mets jamais `.env`, `.dev.vars` ni le dossier `data/` sur GitHub (ils sont déjà dans `.gitignore`).

### Ce que fait la synchro

1. Elle retrouve vos comptes à partir des Riot ID (`account-v1`).
2. Elle liste les parties du joueur 1 depuis le début du défi (`match-v5`).
3. Pour chaque nouvelle partie, elle vérifie que :
   - c'est une file prise en compte et pas un remake ;
   - vous étiez **tous les deux dans la même équipe**, en botlane ;
   - les champions joués sont **ceux du duo actuel**, ou d'un duo suivant non validé si tous les duos d'avant étaient bloqués (champion banni ou pris par un autre joueur).
4. Si oui : défaite → le compteur de ce duo monte ; victoire → ce duo est validé. Les rôles (qui était ADC) sont enregistrés automatiquement.

Si une partie a déjà été saisie à la main, la synchro la complète au lieu de la compter deux fois.

---

## 5. Saisie manuelle (secours)

Si tu n'as pas de clé valide, ou si Riot a mal détecté vos rôles :

- **✔ Victoire** / **✖ Défaite** sous le compteur, puis choisis (facultatif) qui jouait ADC ;
- **↶ Annuler la dernière partie** en cas d'erreur ;
- la 🗑 dans l'historique supprime une partie précise (la progression est recalculée).

## 6. Où sont les données

En ligne : dans le stockage KV de Cloudflare (onglet *Storage & Databases → KV* du tableau de bord). En local, tout est dans le dossier `data/` :

- `state.json` : joueurs, réglages, ordre du défi, historique des parties ;
- `champions.json` : cache de la liste des champions ;
- `riot-key.txt` : la clé si tu l'as saisie dans l'app.

Pour sauvegarder le défi ou le passer à ton pote, copie `data/state.json`.

## 7. Problèmes fréquents

| Message | Solution |
| --- | --- |
| « Clé API refusée (401/403) » | La clé de dev a expiré (24h). Regénère-la sur le portail et recolle-la. |
| « Introuvable (404) » sur `by-riot-id` | Vérifie le Riot ID, avec le bon `#TAG`, et la région. |
| « Limite de requêtes » | Trop d'appels d'un coup ; la suite est récupérée à la synchro suivante. |
| Une partie n'est pas détectée | Riot n'a peut-être pas vu l'un de vous en botlane : décoche « Exiger la botlane » ou saisis-la à la main. |
| Le port 3000 est déjà pris (local) | Mets `PORT=3001` dans `.env`. |
| « Code secret incorrect » | Vérifie le secret `ADMIN_CODE` dans Settings → Variables and Secrets du Worker (tu peux le redéfinir). |
| Le déploiement demande un sous-domaine | Choisis un nom pour ton sous-domaine `workers.dev` (Workers & Pages → onglet de droite), puis relance le déploiement. |
| La première synchro en ligne s'arrête avant la fin | Le plan gratuit limite chaque exécution à ~35 parties ; la suite est récupérée aux synchros suivantes. |

## Structure

```
core.js          logique du défi + appels à l'API Riot (commun aux deux versions)
worker.js        version en ligne (Cloudflare Workers + KV + cron)
wrangler.jsonc   configuration Cloudflare
server.js        version locale (Node.js, sans dépendance)
public/          interface (index.html, style.css, app.js)
lancer.bat/.sh   lancement local en un clic
```

*Projet perso non affilié à Riot Games. League of Legends et les images des champions appartiennent à Riot Games.*
