# Rapport de tests

## Refonte de l'interface — 2 janvier 2027

| Contrôle | Résultat |
|---|---|
| Tests navigateur | 81 réussis sur 81 : les 78 existants, inchangés, et 3 nouveaux |
| Tests SQL | 74 réussis sur 74 |
| Tests unitaires | 31 réussis sur 31 |
| Accessibilité axe, 15 pages | aucun défaut détecté |

Nouveaux tests : menu et barre immobiles pendant le défilement ; menu en tiroir (ouverture, quatre façons de fermer, agrandissement de la fenêtre) ; 16 pages à 8 largeurs, de 320 à 1920 px, sans débordement ni montant coupé.

Non exécutés : téléphones et tablettes réels, Safari, Firefox, imprimante.

## Contrôles bloqués chez GitHub — 30 décembre 2026

- Trois contrôles arrêtés à la limite de 15 minutes, dont deux avant publication : rien n'a été mis en ligne.
- Cause : les fichiers de tests installaient PostgREST en même temps au même endroit ; l'un lisait l'archive incomplète d'un autre, puis le navigateur déjà lancé n'était pas fermé. Défaut des tests, pas de l'application.
- Reproduit : 14 installations simultanées sur 18 en échec. Corrigé : 18 sur 18 réussies, et une préparation ratée s'arrête en moins d'une seconde.
- Garde-fous : 3 minutes par fichier de tests navigateur, 5 minutes pour l'étape chez GitHub.
- 1er janvier 2027 : un test de rapport échouait, car il supposait l'année déjà avancée de deux mois. Test rendu indépendant de la date ; l'application affichait correctement l'évolution par jour. Suites complètes ce jour-là : 31, 74 et 78 réussites.

## Réglages du projet Supabase de test — 30 décembre 2026

- `scripts/verifier-projet.mjs` : 5 contrôles réussis sur 5. L'inscription publique est fermée ; la création de comptes par un responsable fonctionne toujours (essai réel 2 sur 2).
- Règle des mots de passe active : 9 caractères, 13 lettres seules et 13 chiffres seuls refusés par Supabase. Les mots de passe provisoires générés la respectent.

## Commerciaux et bonus — 30 décembre 2026

| Contrôle | Résultat |
|---|---|
| Tests navigateur | 78 réussis sur 78, dont 4 nouveaux |
| Tests SQL | 74 réussis sur 74, dont 10 nouveaux |
| Tests unitaires | 31 réussis sur 31 |
| Projet Supabase de test, vraie connexion | 2 réussis sur 2, bonus compris |
| Accessibilité axe, 15 pages | aucun défaut détecté |

Vérifié : 15 paquets payés donnent 15 bouteilles ; stock diminué, caisse inchangée ; dépassement refusé, même avec trois remises simultanées ; crédit partiellement payé ; vente annulée après remise ; envoi répété après une coupure ; droits du vendeur.

## Préparation de la Phase 10 — 30 décembre 2026

Tests navigateur 74 sur 74, SQL 64 sur 64, unitaires 31 sur 31 (en local).

`scripts/verifier-projet.mjs` sur le projet Supabase de test : 4 contrôles réussis sur 5. **Échec : l'inscription publique est encore ouverte.** Un inconnu inscrit n'aurait accès à rien, faute de profil, mais ce réglage doit être fermé avant toute donnée réelle.

Non exécutés : sauvegarde automatique sur GitHub, déploiement, essais sur appareils réels.

## Phase 9 — 28 décembre 2026

| Contrôle | Résultat |
|---|---|
| Tests navigateur, Chromium 159 | 74 réussis sur 74 |
| Tests SQL, sauvegarde comprise | 64 réussis sur 64 |
| Tests unitaires | 29 réussis sur 29 |
| Audit d'accessibilité axe (WCAG 2.1 A et AA), 14 pages, sous-pages et une fenêtre | aucun défaut détecté |
| Dépendances (`npm audit`) | aucune faille connue |

### Scénarios obligatoires, à la suite, sur un même dépôt

| N° | Scénario | Résultat constaté |
|---|---|---|
| 1 | Réception de 50 paquets | Stock 600 |
| 2 | Vente de 3 paquets | 13 500 FC, stock 564 |
| 3 | Vente de 5 bouteilles | 2 500 FC, stock 559 |
| 4 | 2 paquets + 3 bouteilles | 10 500 FC, stock 532 |
| 5 | Crédit de 20 000 FC, 5 000 FC versés | Dette 15 000 FC, caisse +5 000 FC |
| 6 | Remboursement partiel | Dette 10 000 FC |
| 7 | Remboursement total | Dette 0 |
| 8 | Vente de 41 paquets pour 40 en stock | Refusée, rien d'écrit |
| 9 | Remboursement de 10 001 FC pour 10 000 FC dus | Refusé, rien d'écrit |
| 10 | Pages et API interdites à un vendeur | 6 pages et 7 écritures refusées, 4 lectures vides |
| 11 | Deux vendeurs, dernier paquet, au même instant | Une vente, un refus, stock 0 |
| 12 | Réseau coupé juste après l'envoi | Une seule vente au retour |
| 13 | Clôture avec −500 FC | Refusée sans explication, puis écart conservé |
| 14 | Mélanges FC et USD | 4 opérations refusées, soldes inchangés |

Bilan : 60 000 FC au rapport du jour, égal à la somme des ventes ; aucune incohérence.

### Volume : 110 000 ventes, environ trois ans à 100 ventes par jour

Vente 3 ms, tableau de bord 69 ms, rapport d'un an 246 ms, liste des dettes 113 ms, contrôle de cohérence 1,2 s. Base de 218 Mo. Mesures faites sur un serveur local, sans délai réseau.

### Sauvegarde

Faite pendant des ventes, restaurée dans une base neuve, identique pour les données, les règles et les droits ; le travail y reprend sans doublon ni saut de numéro. Mauvaise clé, fichier abîmé et base non vide : refusés sans rien écrire.

Défaut trouvé par les contrôles GitHub et corrigé : une vente pendant la sauvegarde provoquait une fausse alerte à la restauration.

### Non vérifié

- Sauvegarde et restauration entre deux projets Supabase : il faut le mot de passe de la base et un second projet (Phase 10).
- Comparaison des droits du projet Supabase de test avec les migrations par l'outil d'empreintes : non exécutée.
- iPhone et Safari, Firefox, téléphones et imprimante réels, adresse publique.
- Réglages Supabase encore à faire : inscription publique, règles de mot de passe, protection contre les mots de passe divulgués.

## Phase 8 — 28 décembre 2026

| Contrôle | Résultat |
|---|---|
| Tests navigateur, Chromium 159 | 57 réussis sur 57 |
| Tests SQL | 60 réussis sur 60 |
| Tests unitaires | 29 réussis sur 29 |
| Essai sur le vrai projet Supabase de test, avec coupure | 2 réussis sur 2 |

Vérifié : démarrage sans réseau, vente provisoire conservée après rechargement, envoi automatique, réponse perdue sans doublon, jeton expiré pendant la coupure, deux appareils vendant les mêmes bouteilles, prix changé, refus enregistré ou écarté, comptage bloqué, clôture bloquée, appareil partagé, mise à jour de l'application, affichage à 320 px.

Défauts trouvés et corrigés : file d'envoi bloquée après un démarrage sans réseau ; vente enregistrée par un responsable non reconnue par l'appareil.

Non vérifié : iPhone et Safari, Firefox, téléphones réels, installation depuis l'adresse publique.

## Phase 7 — 28 décembre 2026

| Contrôle | Résultat |
|---|---|
| Tests navigateur, Chromium 159 | 49 réussis sur 49 |
| Tests SQL | 53 réussis sur 53 |
| Tests unitaires | 25 réussis sur 25 |
| Essai sur le vrai projet Supabase de test | 2 réussis sur 2 |

Vérifié : chiffre d'affaires, encaissements et créances distincts sur un même jeu d'opérations (comptant, crédit, remboursement, USD, annulation) ; limite de journée à minuit à Kinshasa ; stock du rapport égal au stock réel ; rapports et audit refusés selon le rôle ; permission accordée, utilisée puis retirée ; changement de rôle immédiat ; correction de caisse unique, même avec trois envois simultanés.

## Phase 6 — 28 décembre 2026

| Contrôle | Résultat |
|---|---|
| Tests navigateur, Chromium 159 | 42 réussis sur 42 |
| Tests SQL | 49 réussis sur 49 |
| Tests unitaires | 24 réussis sur 24 |
| Essai sur le vrai projet Supabase de test | 2 réussis sur 2 |

Parcours ajoutés : apport avec réponse perdue sans doublon, transfert, comptage avec écart de −500 FC, renvoi, validation expliquée avec fonds laissé, réouverture et nouvelle clôture, caisse de la veille comptée puis ventes reprises, contrôle de la caisse principale, change, dépenses (catégories, filtres, solde insuffisant, annulation), mouvements visibles selon le rôle, affichage à 320 et 390 px. Contrôle de cohérence final sans anomalie.

## Phase 5 — 28 décembre 2026

| Contrôle | Résultat |
|---|---|
| Tests navigateur, Chromium 159 | 32 réussis sur 32 |
| Tests SQL | 46 réussis sur 46 |
| Tests unitaires | 22 réussis sur 22 |
| Essai sur le vrai projet Supabase de test | 2 réussis sur 2 |

Parcours ajoutés : ouverture de caisse et vente mixte (10 500 FC), conseil du paquet, réponse perdue sans doublon, stock insuffisant, prix modifié pendant la vente, crédit de 20 000 FC avec 5 000 FC payés, remboursements partiel, excessif et total, annulations, coordonnées du dépôt, caisse de la veille bloquante, affichage à 320 et 390 px. Les PDF des reçus font 58, 80 et 210 mm de large, sur une seule page.

Défaut trouvé et corrigé : après une coupure, fermer puis rouvrir la fenêtre de remboursement aurait pu l'enregistrer deux fois.

Non testé : impression sur une vraie imprimante, thermique ou non.

## Vrai projet Supabase de test — 26 décembre 2026

`tests/reel/supabase.test.mjs` : 2 réussis sur 2, avec le vrai service de connexion, la vraie API et la vraie Edge Function.

- Contenu des 8 migrations identique au dépôt ; RLS active sur les 23 tables ; aucun droit pour un visiteur ou pour `service_role`.
- Compte créé depuis l'écran, blocage jusqu'au changement du mot de passe provisoire, puis réinitialisation : accès coupé aussitôt, session non renouvelable.
- Vendeur : lectures interdites vides, écritures directes et opérations de responsable refusées.
- Dix envois simultanés de la même vente : une seule comptée ; contrôle de cohérence sans anomalie.

Pas encore vérifié : les réglages de connexion du projet (**inscription publique encore ouverte** au moment de l'essai, longueur du mot de passe) et les écrans de la Phase 4 autres que les comptes sur ce projet.

## Phase 4 — 26 décembre 2026

| Contrôle | Résultat |
|---|---|
| Tests navigateur, Chromium 159 | 20 réussis sur 20 |
| Tests SQL | 41 réussis sur 41 |
| Tests unitaires | 19 réussis sur 19 |

Parcours ajoutés : fournisseur, réception de 50 paquets, **réponse du serveur perdue puis nouvel essai sans doublon**, réception payée puis annulée, casse, inventaire refusé si le stock a bougé, liste longue sans ligne perdue, prix FC et USD, vue du vendeur, cycle complet d'un compte avec mot de passe provisoire, affichage à 320 px.

## Phase 3 — 26 décembre 2026

| Contrôle | Résultat |
|---|---|
| Tests navigateur, Chromium 159 | 10 réussis sur 10 |
| Tests SQL | 38 réussis sur 38 |
| Tests unitaires | 18 réussis sur 18 |

Les tests navigateur utilisent la vraie base et la vraie API (PostgREST 18). **Le service de connexion de Supabase est simulé.**

Parcours couverts : connexion et refus (mot de passe, compte sans profil, compte désactivé en cours de travail), menu et chiffres selon le rôle, page interdite, session au rechargement, déconnexion, changement de mot de passe, coupure et reprise du réseau, contenu piégé, affichage à 320, 390, 768 et 1366 px.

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

- Les réglages de connexion du projet Supabase (voir plus haut).
- Déploiement réel sur GitHub Pages.
- Coupure réseau depuis l'application (Phase 8), Safari, Firefox, appareils physiques.
