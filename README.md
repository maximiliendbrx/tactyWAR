# tactyWAR

Jeu de tactique militaire au tour par tour, contre l’ordinateur ou à deux, dans le navigateur.

## Jouer

- **Seul :** cliquez sur **Jouer contre l’ordinateur**.
- **À deux :** un joueur clique sur **Créer une partie** et envoie le lien d’invitation ;
  l’autre l’ouvre et commande les Rouges.

Chacun recrute son armée en secret (100 points, 8 unités au maximum), qui se déploie près du QG.
Victoire en détruisant l’armée adverse ou en gardant une infanterie sur le QG ennemi pendant un tour
adverse. Après 30 tours chacun, le camp qui a le plus de points de vie gagne.

| Unité | Coût | PV | Attaque | Mouvement | Portée | Vue |
|---|---|---|---|---|---|---|
| Infanterie | 10 | 10 | 3 | 4 | 1 | 3 |
| Éclaireur | 15 | 8 | 3 | 8 | 1 | **7** |
| Char | 25 | 18 | 7 | 6 | 1 | 2 |
| Artillerie | 20 | 8 | 6 | 4 | 2–3 | 1 |

### Combat

Une attaque retire à la cible autant de points de vie (PV) que l’attaque de l’assaillant.
Au contact, une unité qui survit riposte de la même façon (sauf l’artillerie). À 0 PV, elle est détruite.
Les villes rendent 2 PV par tour. Le terrain ne modifie pas les dégâts.

### Brouillard de guerre

- Un ennemi n’apparaît que dans le champ de vision de vos troupes, de votre QG (2 cases)
  ou d’une base avancée tenue (1 case). On ne peut tirer que sur un ennemi repéré :
  l’artillerie a besoin d’éclaireurs.
- Une unité qui bute sur un ennemi caché est stoppée (embuscade) et ne peut plus agir ce tour.

### Objectifs annexes et renforts

La carte (18 × 12) compte 6 **dépôts** et 2 **bases avancées**.

- Une infanterie qui arrive sur un objectif le capture. Il reste acquis jusqu’à ce que l’adversaire le reprenne.
- Chaque objectif tenu rapporte **5 crédits** au début de votre tour.
- Les crédits achètent des renforts (même prix qu’au recrutement), jusqu’à 12 unités sur le terrain.
- Un renfort arrive à 2 cases au plus de votre QG, ou à côté d’une base avancée tenue
  (sauf si un ennemi l’occupe). Il agit au tour suivant.

## Lancer en local

```bash
npm start
```

Puis ouvrir http://localhost:8321. Les tests (règles, multijoueur, ordinateur et parties simulées) :

```bash
npm test
```

## Jeu à distance

Les deux joueurs communiquent par **Supabase Realtime** (relais de messages, aucune donnée enregistrée).
Renseigner `supabaseUrl` et `supabaseKey` (clé *publishable* uniquement) dans `js/config.js`.
Sans ces valeurs, le jeu à deux fonctionne seulement entre deux onglets du même navigateur.

## Publier une nouvelle version

Augmenter le numéro `?v=` partout (dans `index.html` et les imports de `js/`), puis envoyer sur `main`.
Sinon un navigateur peut mélanger anciens et nouveaux fichiers pendant quelques minutes.

## Limites de cette version

- Pas de comptes : le code de salle suffit pour rejoindre. La première personne arrivée prend la place.
- Chaque navigateur applique les règles et connaît toute la partie : le brouillard est un masque à
  l’écran, qu’un joueur sachant ouvrir les outils de son navigateur peut contourner.
- La partie reprend après un rechargement ou un « Quitter », mais pas si l’onglet est fermé.
- Un seul niveau d’ordinateur.

## Organisation

| Fichier | Rôle |
|---|---|
| `js/engine.js` | Carte, unités, vision et règles |
| `js/ai.js` | Décisions de l’ordinateur |
| `js/solo.js` | Partie contre l’ordinateur |
| `js/session.js` | Synchronisation entre les deux joueurs |
| `js/net.js` | Connexion au serveur |
| `js/ui.js`, `js/art.js` | Affichage |
