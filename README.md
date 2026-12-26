# American Water Manager

Logiciel de gestion d'un dépôt de vente d'eau American Water : approvisionnements, stock, ventes, crédits, remboursements, dépenses, caisses FC et USD, clôtures et rapports. Projet porté par **BM Tech Africa**.

> **État : Phase 0 (audit et préparation) terminée, en attente de validation.** Aucun code applicatif n'existe encore.

## Documents

| Document | Contenu |
|---|---|
| [docs/PHASE_0_AUDIT.md](docs/PHASE_0_AUDIT.md) | État initial, vérifications effectuées, risques, éléments manquants |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Architecture proposée et structure du projet |
| [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) | Phases, dépendances, critères de validation |
| [DECISIONS.md](DECISIONS.md) | Règles confirmées, choix techniques, **questions ouvertes** |
| [CHANGELOG.md](CHANGELOG.md) | Historique des modifications |

`DATABASE.md` et `SECURITY.md` seront créés en Phase 1, `TEST_REPORT.md` avec les premiers tests applicatifs (Phase 2).

## Technologies

HTML, CSS et JavaScript sans framework (PWA) ; Supabase (PostgreSQL, Auth, RLS). Hébergement du frontend : à confirmer, voir la question Q1 de `DECISIONS.md`.

## Règle de sécurité

Aucun secret dans ce dépôt : ni clé secrète Supabase (`service_role` / `sb_secret_…`), ni mot de passe de base de données, ni sauvegarde de données.
