# Rapport de tests

## Phase 1 — 26 décembre 2026

Commande : `npm run check`, avec Node.js 22 et Chromium 159.

| Contrôle | Résultat |
|---|---|
| Qualité du code (ESLint) | Aucune erreur |
| Recherche de secrets | Aucun secret |
| Tests unitaires | 11 réussis sur 11 |
| Tests navigateur | 4 réussis sur 4 |

Points couverts :
- configuration : refus des clés secrètes, des anciennes clés et des adresses non Supabase ;
- formats : montants exacts sans nombre flottant, stock en paquets et bouteilles, heure de Kinshasa ;
- journal : mots de passe, jetons et e-mails masqués ;
- navigateur : démarrage dans le sous-dossier `/Gescom-rdc/`, CSP active, messages d'erreur, pas de défilement horizontal à 320, 768 et 1366 px.

## Non testé

- **Connexion à un vrai Supabase** : le serveur est simulé dans les tests navigateur.
- **Déploiement réel sur GitHub Pages** : le workflow n'a jamais été exécuté.
- Safari, Firefox et appareils physiques.
- Toute fonction métier : aucune n'existe encore.
