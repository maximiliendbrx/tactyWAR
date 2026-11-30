# tactyWAR

Jeu de tactique militaire au tour par tour, à deux, dans le navigateur.

## Jouer

1. Un joueur clique sur **Créer une partie** et envoie le lien d’invitation.
2. L’autre ouvre le lien : il commande les Rouges.
3. Chacun recrute son armée en secret : 100 points, 8 unités au maximum
   (infanterie 10, éclaireur 15, artillerie 20, char 25). Elle se déploie près du QG.
4. Victoire en détruisant l’armée adverse ou en gardant une infanterie sur le QG ennemi
   pendant un tour adverse. Après 30 tours chacun, le camp qui a le plus de points de vie gagne.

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

Puis ouvrir http://localhost:8321. Les tests (règles, multijoueur et 300 parties simulées) :

```bash
npm test
```

## Jeu à distance

Les deux joueurs communiquent par **Supabase Realtime** (relais de messages, aucune donnée enregistrée).
Renseigner `supabaseUrl` et `supabaseKey` (clé *publishable* uniquement) dans `js/config.js`.
Sans ces valeurs, le jeu fonctionne seulement entre deux onglets du même navigateur.

## Publier une nouvelle version

Augmenter le numéro `?v=` partout (dans `index.html` et les imports de `js/`), puis envoyer sur `main`.
Sinon un navigateur peut mélanger anciens et nouveaux fichiers pendant quelques minutes.

## Limites de cette version

- Pas de comptes : le code de salle suffit pour rejoindre. La première personne arrivée prend la place.
- Chaque navigateur applique les règles ; un joueur qui modifie son code pourrait tricher,
  ou voir l’armée adverse avant la bataille (elle est seulement masquée à l’écran).
- La partie reprend après un rechargement ou un « Quitter », mais pas si l’onglet est fermé.

## Organisation

| Fichier | Rôle |
|---|---|
| `js/engine.js` | Carte, unités et règles |
| `js/session.js` | Synchronisation entre les deux joueurs |
| `js/net.js` | Connexion au serveur |
| `js/ui.js`, `js/art.js` | Affichage |
