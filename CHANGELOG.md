# Historique des modifications

## [Non publié]

### 2027-01-02 — Refonte de l'interface
- Ordinateur : menu latéral et barre supérieure fixes pendant le défilement.
- Téléphone et tablette : menu en tiroir, ouvert par le bouton « Menu » (trois traits) de la barre, toujours visible.
- Menu regroupé par usage, avec icônes. Mêmes pages, mêmes droits, même ordre.
- Nouvelle feuille de style : police Figtree embarquée, indicateurs en un seul panneau, formulaire de vente avec total à côté, tableaux en fiches quand la place manque.
- Aucune modification de la base, des fonctions serveur, des calculs ni des règles métier.

### 2026-12-30 — Commerciaux de terrain et bonus (Q14)
- Page **Commerciaux et bonus** : paquets écoulés, bonus remis, à remettre et en attente de paiement, par semaine ou autre période.
- Bonus calculé par le serveur : une bouteille par paquet payé. Sa remise sort du stock et apparaît dans les rapports et l'audit.
- Périodes « Cette semaine » et « Semaine dernière », du lundi au dimanche, aussi dans les Rapports.
- Migration `commerciaux_et_bonus` : table `bonus_deliveries`, fonctions `definir_commercial`, `remettre_bonus`, `annuler_bonus` et `lister_commerciaux`.

### 2026-12-30 — Préparation de la Phase 10
- Guides d'utilisation, de maintenance et de mise en production.
- Sauvegarde automatique chaque nuit, dans un dépôt privé séparé, inactive par défaut.
- Tests navigateur : installation simultanée de PostgREST corrigée, durée limitée.
- `scripts/verifier-projet.mjs` : contrôle des réglages d'un projet Supabase, sans rien écrire.

### 2026-12-28 — Phase 9
- Sauvegarde chiffrée et restauration vérifiée (`scripts/sauvegarder.mjs`, `scripts/restaurer.mjs`).
- Les 14 scénarios obligatoires rejoués à la suite depuis l'écran.
- Essais d'attaque : textes piégés sur chaque page, appels malformés de toutes les fonctions.

### 2026-12-28 — Phase 8
- Application installable, qui démarre et se consulte sans réseau.
- Ventes au comptant hors connexion : reçu provisoire, envoi automatique, état toujours visible.
- Ventes refusées : conservées par le serveur, enregistrées ou écartées par un responsable.
- Mise à jour de l'application proposée, appliquée à la demande.
- Migration `ventes_hors_connexion` : table `refused_sales`, fonctions `synchroniser_vente` et `resoudre_vente_refusee`.

### 2026-12-28 — Phase 7
- Rapports par période : ventes, évolution, produits, utilisateurs, encaissements, remboursements, crédits, dépenses, approvisionnements, stock, clôtures.
- Journal d'audit consultable, avec filtres, détail et historique par personne (super administrateur).
- Changement de nom et de rôle ; autorisation des remboursements par les vendeurs dans les Paramètres.
- Correction du solde de la caisse principale après un contrôle, réservée au super administrateur (Q12).
- Migration `rapports_et_correction_de_caisse` : table `cash_corrections`, fonctions `rapport_activite` et `corriger_caisse_principale`.

### 2026-12-28 — Phase 6
- Caisse : solde théorique détaillé, comptage, validation, renvoi, réouverture par le super administrateur, historique des clôtures.
- Caisse principale : transferts, apports, retraits et contrôles ; journal des mouvements filtrable.
- Dépenses : catégories, enregistrement, filtres, totaux par devise et catégorie, annulation.
- Change FC/USD entre les caisses principales, avec aperçu avant validation.
- Migration `controles_et_resumes_de_caisse` : table `cash_controls`, fonctions `controler_caisse_principale`, `resumer_session` et `resumer_depenses`.

### 2026-12-28 — Phase 5
- Écran Ventes : paquets et bouteilles, comptant ou crédit, acompte, échéance, conseil du paquet, ouverture de caisse, historique, annulation par un responsable.
- Clients et crédits : recherche, débiteurs, fiche, dettes par devise, remboursements et leur annulation.
- Reçus de vente et de remboursement, consultables et imprimables en 58 mm, 80 mm et A4.
- Paramètres : coordonnées du dépôt imprimées sur les reçus (super administrateur).
- Migration `clients_et_recus` : table `depot`, fonctions `enregistrer_depot` et `lister_clients`.
- Le tableau de bord utilise la taille réelle du paquet de chaque produit.

### 2026-12-26 — Projet Supabase de test
- Migrations et Edge Function `comptes` installées sur `american-water-test`.
- Essai automatisé sur le vrai service : `tests/reel/supabase.test.mjs`.

### 2026-12-26 — Phase 4 et fin de la Phase 3
- Mots de passe provisoires imposés par la base ; écran Utilisateurs (création, réinitialisation, désactivation).
- Écrans Produits et prix, Fournisseurs, Approvisionnements, Stock (mouvements, casse, perte, inventaire, contrôle de cohérence).
- Opérations confirmées sur récapitulatif et protégées contre les doubles envois.
- Edge Function `creer-compte` remplacée par `comptes`.
- Correction : un compte bloqué en cours de travail voyait des pages vides ; il reçoit maintenant l'explication.

### 2026-12-26 — Phase 3
- Connexion, session, déconnexion, changement de mot de passe ; connexions inscrites au journal d'audit.
- Navigation selon le rôle, tableau de bord, composants communs, affichage téléphone, tablette et ordinateur.
- Fonctions `ma_session`, `signaler_connexion` et `tableau_de_bord`.
- Tests navigateur à travers PostgREST et une vraie base.

### 2026-12-26 — Phase 2
- Schéma complet en 5 migrations : comptes, stock, ventes, crédits, caisses, dépenses, change, audit.
- 26 fonctions d'API : opérations atomiques, idempotentes et auditées ; annulations par mouvements inverses.
- RLS sur toutes les tables, aucun droit d'écriture directe, historiques protégés.
- Création de comptes par Edge Function et script du premier super administrateur.
- Tests SQL des scénarios, des permissions, de la caisse et de la concurrence.

### 2026-12-26 — Phase 1 (en cours)
- Décision : GitHub Pages conservé comme hébergeur.
- Page de démarrage contrôlant la configuration et la connexion au serveur.
- Modules communs : configuration, journal technique masqué, formats (montants, stock, dates).
- supabase-js 2.121.0 intégré au dépôt ; configuration Supabase locale avec inscription publique désactivée.
- Contrôles automatiques : qualité, secrets, tests unitaires et navigateur ; déploiement manuel.

### 2026-12-26 — Phase 0
- Audit du dépôt et de l'environnement.
- Ajout de la documentation initiale : audit, architecture proposée, plan, décisions et questions ouvertes.
- Aucun code applicatif.
