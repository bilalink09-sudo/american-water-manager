# American Water Manager

Logiciel de gestion d'un dépôt de vente d'eau American Water : approvisionnements, stock, ventes, crédits, remboursements, dépenses, caisses FC et USD, clôtures et rapports. Projet porté par **BM Tech Africa**.

> **État : Phases 1 à 9 réalisées, base et comptes vérifiés sur un vrai projet Supabase de test.** Connexion, comptes, produits, prix, fournisseurs, approvisionnements, stock, ventes, clients, crédits, remboursements, reçus, clôtures de caisse, dépenses, change, rapports et journal d'audit fonctionnent. L'application s'installe sur un téléphone et permet de vendre au comptant sans réseau.

## Documents

| Document | Contenu |
|---|---|
| [docs/PHASE_0_AUDIT.md](docs/PHASE_0_AUDIT.md) | État initial, vérifications effectuées, risques, éléments manquants |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Architecture proposée et structure du projet |
| [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) | Phases, dépendances, critères de validation |
| [SECURITY.md](SECURITY.md) | Règles de sécurité et permissions |
| [DATABASE.md](DATABASE.md) | Tables, fonctions et règles de la base |
| [TEST_REPORT.md](TEST_REPORT.md) | Tests réellement exécutés |
| [docs/SAUVEGARDE.md](docs/SAUVEGARDE.md) | Sauvegarder et restaurer la base |
| [DECISIONS.md](DECISIONS.md) | Règles confirmées, choix techniques, **questions ouvertes** |
| [CHANGELOG.md](CHANGELOG.md) | Historique des modifications |

## Technologies

HTML, CSS et JavaScript sans framework (PWA) ; Supabase (PostgreSQL, Auth, RLS). Frontend sur GitHub Pages.

## Démarrer

Node.js 22 ou plus récent est nécessaire, uniquement pour les outils.

```bash
npm ci
```
```bash
cp app/config.example.json app/config.json
```

Renseigner dans `app/config.json` l'adresse et la clé `sb_publishable_…` du projet Supabase **de test**, puis :

```bash
npm run dev
```

Après toute modification dans `app/`, mettre à jour la liste des fichiers disponibles hors connexion (un test échoue en cas d'oubli) :

```bash
npm run version-app
```

## Installer sur un appareil

Une fois l'application en ligne : dans Chrome sur Android, menu **⋮** puis **Ajouter à l'écran d'accueil** ; dans Safari sur iPhone, **Partager** puis **Sur l'écran d'accueil**. Se connecter et ouvrir sa caisse avec du réseau au moins une fois par jour. Ne jamais effacer les données du navigateur tant que des ventes sont en attente.

L'application s'ouvre sur http://127.0.0.1:8080/Gescom-rdc/, dans un sous-dossier comme sur GitHub Pages.

## Contrôler

Les tests d'interface demandent Playwright, installé une seule fois :

```bash
npm install --no-save playwright@1.63.0 && npx playwright install chromium
```
```bash
npm run check
```

Les tests de base de données (`npm run test:sql`) lancent un PostgreSQL temporaire ; ils demandent PostgreSQL 15 ou plus récent installé sous `/usr/lib/postgresql`, ou un serveur jetable indiqué par `AWM_TEST_DATABASE_URL`.

`tests/reel/supabase.test.mjs` se lance à la main sur le projet Supabase **de test** (variables en tête du fichier) ; il y laisse des données fictives.

Les tests d'interface téléchargent aussi PostgREST, l'API utilisée par Supabase (Linux x64 ; ailleurs, indiquer son chemin dans `AWM_POSTGREST`). `AWM_CAPTURES=<dossier>` enregistre des captures d'écran.

GitHub Actions lance les mêmes contrôles à chaque envoi.

## Déployer

Pas encore activé. Une fois la Phase 1 fusionnée dans `main` :

1. Rendre Pages disponible : passer à GitHub Pro, ou rendre le dépôt public (question Q11).
2. *Settings → Pages → Source* : choisir **GitHub Actions**.
3. *Settings → Secrets and variables → Actions → Variables* : créer `SUPABASE_URL_TEST` et `SUPABASE_CLE_PUBLIQUE_TEST` (plus tard, les mêmes avec `_PRODUCTION`).
4. *Actions → Déploiement GitHub Pages → Run workflow*.

Un dépôt n'a qu'un site Pages : publier la production remplace le site de test.

## Règle de sécurité

Aucun secret dans ce dépôt : ni clé secrète Supabase (`service_role` / `sb_secret_…`), ni mot de passe de base de données, ni sauvegarde de données.
