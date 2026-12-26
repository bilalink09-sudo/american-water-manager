# Base de données

**État : aucune table n'existe.** Le schéma sera conçu en Phase 2, après réponse aux questions Q3 à Q8 de `DECISIONS.md`. Ce document fixe les conventions.

## Conventions

| Sujet | Règle |
|---|---|
| Migrations | `supabase/migrations/<horodatage>_<sujet>.sql` ; une migration appliquée n'est jamais réécrite |
| Identifiants | `uuid`, `gen_random_uuid()` |
| Dates | `timestamptz` ; journée calculée en `Africa/Kinshasa` |
| Montants | `numeric(18,2)` ; en CDF, contrainte sans décimale |
| Devise | `CDF` ou `USD`, toujours à côté du montant |
| Quantités | `integer`, en bouteilles |
| Noms | tables en anglais comme dans le cahier des charges |
| Références lisibles | uniques, attribuées par le serveur |
| Suppression | aucune cascade sur les données financières ; `ON DELETE RESTRICT` |

## Droits

- Selon la configuration du projet, Supabase peut exposer automatiquement les nouvelles tables à l'API. La première migration retirera ces droits par défaut ; chaque accès sera ensuite accordé explicitement.
- RLS activée dans la migration qui crée la table. Un test vérifiera qu'aucune table exposée n'en est dépourvue.
- Fonctions internes dans un schéma non exposé ; seules les opérations prévues sont appelables.

## Tables prévues

Celles du cahier des charges, plus trois ajouts à étudier : soldes de stock (verrou des ventes simultanées), clés d'idempotence, permissions activables.
