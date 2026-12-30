# Plan d'implémentation

La création, la désactivation et la réinitialisation des comptes, prévues en Phase 7, ont été avancées en Phase 3 avec la règle Q9. La Phase 7 a ajouté le changement de rôle et les permissions.

Chaque phase se termine par des tests exécutés, la mise à jour des documents et une validation du propriétaire.

| Phase | Lot de travail | Dépend de | État |
|---|---|---|---|
| 0. Audit | Inspection, architecture, risques, plan | — | **Terminée** |
| 1. Fondation | Structure, configuration test/production, contrôles automatiques, SECURITY.md et DATABASE.md | Q2 | **Réalisée** : projet Supabase de test `american-water-test` en service |
| 2. Base et sécurité | Schéma complet, RLS, fonctions transactionnelles, super administrateur | Q3 à Q8 | **Réalisée et testée**, y compris sur Supabase ; reste le compte super administrateur du propriétaire |
| 3. Authentification et interface | Connexion, navigation par rôle, composants, tableau de bord initial | Q9 | **Réalisée et testée**, y compris sur Supabase ; restent les réglages de connexion du projet |
| 4. Produits et stock | Prix, fournisseurs, approvisionnements, mouvements | Phase 3 | **Réalisée et testée** ; base installée sur Supabase |
| 5. Ventes et crédits | Ventes, clients, créances, remboursements, reçus | Q10 | **Réalisée et testée**, y compris sur Supabase ; restent les coordonnées du dépôt et l'essai sur une vraie imprimante |
| 6. Caisse | Sessions, dépenses, change, clôtures, écarts | Phase 5 | **Réalisée et testée**, y compris sur Supabase |
| 7. Administration | Utilisateurs, rapports, audit | Phase 6 | **Réalisée et testée**, y compris sur Supabase |
| 8. Hors connexion | Service Worker, file d'attente, conflits | Q7 | **Réalisée et testée**, y compris sur Supabase |
| 9. Tests complets | Scénarios ci-dessous, sécurité, restauration | Phase 8 | **Réalisée et testée** ; restauration entre deux projets Supabase en Phase 10 |
| 10. Production | Déploiement, données d'ouverture, guides, formation | Accord explicite | **Préparée** : guides, sauvegarde automatique et procédure écrits ; rien n'est en ligne |

**Point d'attention.** Une vente encaissée écrit dans la caisse. Les tables et fonctions de caisse sont donc créées dès la Phase 2 ; la Phase 6 en développe les écrans et la clôture. De même, les clés d'idempotence existent dès la Phase 2, pas seulement en Phase 8.

## Scénarios obligatoires

Testés au niveau SQL dès la phase indiquée, puis rejoués de bout en bout en Phase 9.

| N° | Scénario | Résultat attendu | Phase |
|---|---|---|---|
| 1 | Réception de 50 paquets | +600 bouteilles | 2, 4 |
| 2 | Vente de 3 paquets | −36 bouteilles, 13 500 FC | 2, 5 |
| 3 | Vente de 5 bouteilles | −5 bouteilles, 2 500 FC | 2, 5 |
| 4 | 2 paquets + 3 bouteilles | −27 bouteilles, 10 500 FC | 2, 5 |
| 5 | Crédit de 20 000 FC, 5 000 FC versés | Dette 15 000 FC, caisse +5 000 FC | 2, 5 |
| 6 | Remboursement partiel de 5 000 FC | Dette 10 000 FC, caisse +5 000 FC | 2, 5 |
| 7 | Remboursement total | Dette 0, crédit soldé | 2, 5 |
| 8 | Vente supérieure au stock | Refus, aucune écriture | 2, 5 |
| 9 | Remboursement supérieur à la dette | Refus, aucune écriture | 2, 5 |
| 10 | Accès non autorisé, y compris par appel direct à l'API | Refus | 2, 7 |
| 11 | Deux ventes simultanées sur le dernier stock | Une seule acceptée | 2 |
| 12 | Coupure réseau pendant une opération, puis répétition | Un seul enregistrement | 2, 8 |
| 13 | Clôture avec écart | Écart calculé, conservé et justifié | 6 |
| 14 | Mélange de devises | Refus | 2, 6 |

Le scénario 5 est un exemple de montant tiré du cahier des charges : 20 000 FC correspond par exemple à 4 paquets et 4 bouteilles.
