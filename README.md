# tactyWAR

Jeu de tactique militaire au tour par tour, à deux, dans le navigateur.

## Jouer

1. Un joueur clique sur **Créer une partie** et envoie le lien d’invitation.
2. L’autre ouvre le lien : il commande les Rouges.
3. Victoire en détruisant l’armée adverse ou en gardant une infanterie sur le QG ennemi pendant un tour adverse.

## Lancer en local

```bash
npm start
```

Puis ouvrir http://localhost:8321. Les tests des règles et du multijoueur :

```bash
npm test
```

## Jeu à distance

Les deux joueurs communiquent par **Supabase Realtime** (relais de messages, aucune donnée enregistrée).
Renseigner `supabaseUrl` et `supabaseKey` (clé *publishable* uniquement) dans `js/config.js`.
Sans ces valeurs, le jeu fonctionne seulement entre deux onglets du même navigateur.

## Limites de cette version

- Pas de comptes : le code de salle suffit pour rejoindre. La première personne arrivée prend la place.
- Chaque navigateur applique les règles ; un joueur qui modifie son code pourrait tricher.
- La partie reprend après un rechargement, mais pas si l’onglet est fermé.

## Organisation

| Fichier | Rôle |
|---|---|
| `js/engine.js` | Carte, unités et règles |
| `js/session.js` | Synchronisation entre les deux joueurs |
| `js/net.js` | Connexion au serveur |
| `js/ui.js`, `js/art.js` | Affichage |
