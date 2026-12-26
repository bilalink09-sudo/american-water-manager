# Rapport de tests

## Phase 2 — 26 décembre 2026

| Contrôle | Résultat |
|---|---|
| Tests SQL (`npm run test:sql`), PostgreSQL 16 | 37 réussis sur 37 |
| Tests unitaires | 15 réussis sur 15 |
| Tests navigateur, Chromium 159 | 4 réussis sur 4 |
| ESLint, recherche de secrets | Aucune erreur |

Les migrations sont appliquées par un propriétaire **non superutilisateur**, avec les droits par défaut trop larges de Supabase, pour vérifier qu'elles les retirent.

### Scénarios obligatoires, au niveau de la base

| N° | Scénario | Résultat |
|---|---|---|
| 1 à 4 | Réception de 50 paquets, ventes de 3 paquets, 5 bouteilles, 2 paquets + 3 bouteilles | Réussi : 600, puis 564, 559 et 532 bouteilles |
| 5 à 7 | Crédit avec acompte, remboursements partiel et total | Réussi : 15 000, 10 000 puis 0 FC |
| 8, 9 | Vente supérieure au stock, remboursement excessif | Refusés sans aucune écriture |
| 10 | Accès non autorisé par appel direct | Refusé : visiteur, compte sans profil, désactivé, vendeur |
| 11 | Ventes simultanées | Réussi : 1 sur 2 pour le dernier paquet (10 essais), 25 sur 40 pour 25 paquets |
| 12 | Répétition d'une opération | Un seul enregistrement, même avec 8 envois parallèles |
| 13 | Clôture avec écart | Écart de −500 FC calculé, justification exigée |
| 14 | Mélange de devises | Refusé |

Également testés : annulations, réouverture, change, caisse de la veille non clôturée, vente différée, absence d'interblocage, historiques non modifiables, élévation de privilèges.

## Phase 1 — 26 décembre 2026

Configuration, formats, masquage du journal, démarrage dans un sous-dossier sous CSP : réussis.

## Non testé

- **Tout ce qui dépend d'un vrai Supabase** : migrations appliquées, connexion, API REST, Edge Function `creer-compte` (seule sa logique est testée, avec des clients simulés).
- Déploiement réel sur GitHub Pages.
- Coupure réseau depuis l'application (Phase 8), Safari, Firefox, appareils physiques.
