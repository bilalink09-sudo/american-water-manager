# Architecture

Technologies conformes au cahier des charges, y compris l'hébergement sur GitHub Pages, confirmé par le propriétaire.

## Vue d'ensemble

```
Navigateur (PWA, JavaScript sans framework), servi par GitHub Pages
 ├─ Interface ── Service Worker (fichiers de l'application)
 └─ IndexedDB (données consultables + file d'attente)
        │ HTTPS, clé publiable + jeton de l'utilisateur
        ▼
Supabase
 ├─ Auth ............ connexion, sessions ; inscription publique désactivée
 ├─ API ............. lectures filtrées par RLS ; écritures sensibles par fonctions SQL
 ├─ Edge Function ... création/désactivation de comptes (seul usage de la clé secrète)
 └─ PostgreSQL ...... source de vérité : prix, stock, montants, permissions
```

## Principes

1. **PostgreSQL décide.** Le client envoie une intention (« 2 paquets, 3 bouteilles, comptant, CDF »). Le serveur lit les prix, calcule le total, contrôle le stock et les droits. Tout total envoyé par le client sert seulement à détecter un écart d'affichage, jamais de valeur enregistrée.
2. **Pas d'écriture directe** sur les tables de vente, de stock, de caisse, de crédit et d'audit : les droits `INSERT/UPDATE/DELETE` sont retirés aux utilisateurs. Tout passe par des fonctions comme `enregistrer_vente`, chacune dans une seule transaction.
3. **Historiques en ajout seul.** Mouvements de stock, mouvements de caisse et audit ne sont ni modifiés ni supprimés. Une erreur se corrige par une opération inverse, liée à l'originale.
4. **Idempotence.** Chaque opération porte un UUID créé par le client. Une répétition identique renvoie le résultat initial ; la même clé avec un contenu différent est refusée.
5. **Devises étanches.** Chaque montant porte sa devise. Codes stockés : `CDF` (affiché « FC ») et `USD`. Seule une opération de change relie les deux caisses.

## Points techniques structurants

- **Stock** : journal des mouvements + solde en bouteilles tenu dans la même transaction, avec verrou de ligne et contrainte `>= 0`. Un contrôle compare le solde à la somme du journal.
- **Montants** : `NUMERIC`, transmis comme texte au client. CDF sans décimale, USD à 2 décimales.
- **Prix** : historisés par produit, unité et devise ; copiés dans la ligne de vente. Sans prix USD défini, la vente en USD est refusée.
- **Fonctions `SECURITY DEFINER`** : `search_path` fixé, droit d'exécution retiré à `PUBLIC`, contrôle du rôle **et** du compte actif en première instruction.
- **Dates** : `timestamptz`, en UTC ; la « journée » des rapports est calculée en `Africa/Kinshasa`. Une opération différée garde l'heure déclarée par l'appareil et l'heure de réception par le serveur.
- **Rôles** : trois rôles fixes, plus des permissions activables (ex. remboursements par le vendeur). Le rôle est lu en base, pas dans des métadonnées modifiables par l'utilisateur.
- **Premier super administrateur** : promu une seule fois par un script SQL exécuté par le propriétaire du projet Supabase, jamais depuis l'application.
- **Temps réel** : limité au stock, si l'usage le justifie.

## Hors connexion

| Autorisé | Interdit |
|---|---|
| Consulter les données déjà synchronisées | Approvisionnement, dépense, change, remboursement |
| Mettre une vente au comptant en attente, selon Q7 | Modifier prix, comptes ou permissions |
| | Clôturer une caisse, y compris s'il reste des opérations en attente |

États visibles : en attente → enregistrée, ou refusée (à résoudre) → enregistrée ou écartée. Tant que le serveur n'a pas confirmé, le reçu porte la mention « PROVISOIRE » et aucune référence officielle.

- **Fichiers** : `sw.js` garde une version complète de l'application. Une nouvelle version est proposée et n'est appliquée qu'à la demande. `npm run version-app` écrit la liste et l'empreinte des fichiers.
- **Lectures** (`offline/stockage.js`) : copie des dernières réponses utiles à la vente et à la consultation, trois jours au plus, effacée à la déconnexion. Jamais l'audit, les utilisateurs, les rapports, les coûts d'achat ni la liste des dépenses.
- **File** (`offline/file.js`) : chaque vente garde sa clé d'idempotence, son heure corrigée selon le serveur et la personne qui l'a faite. Seule celle-ci peut l'envoyer. La file survit à la déconnexion.
- **Envoi** : `synchroniser_vente` refait tous les contrôles. Un refus est conservé dans `refused_sales`, visible des responsables.
- **Limite** : effacer les données du navigateur, ou perdre l'appareil avant l'envoi, perd les ventes en attente. Le reçu provisoire en est alors la seule trace.

## Structure du projet

Les dossiers seront créés quand ils auront un contenu.

```
app/                    Frontend publié tel quel (aucune compilation)
  index.html  manifest.webmanifest  sw.js
  css/
  js/main.js            démarrage, cadre et affichage des pages
  js/core/              configuration, session, navigation, client Supabase, formats
  js/ui/                composants réutilisables ; cadre.js (menu, barre, tiroir) et icones.js
  polices/              police Figtree embarquée (aucun appel extérieur)
  js/modules/           un fichier par page ; `afficher(outils, detail)` renvoie l'élément
  js/offline/           IndexedDB, file d'attente, synchronisation
  vendor/               supabase-js, version figée (nécessaire hors connexion)
supabase/
  migrations/           SQL versionné, jamais réécrit après application
  functions/            Edge Functions
tests/
  sql/  unit/  e2e/     base et RLS, calculs, parcours Playwright
  outils/               base temporaire et Supabase local de test
.github/workflows/      contrôles et déploiement
docs/                   guides et rapports
```

Contraintes : modules ES natifs, navigation par `#/route` et chemins relatifs, pour fonctionner chez n'importe quel hébergeur statique, même dans un sous-dossier. npm sert uniquement aux outils de test.

## Environnements

| | Base | Usage |
|---|---|---|
| Local | PostgreSQL temporaire | Tests SQL, RLS, concurrence |
| Test | Projet Supabase dédié | Auth, API, parcours complets, données fictives |
| Production | Projet Supabase séparé | Données réelles seulement, après accord explicite |

L'URL du projet et la clé publiable sont publiques par nature ; la sécurité repose sur la RLS. La clé secrète, le mot de passe de base et la clé de chiffrement des sauvegardes restent dans les coffres de secrets de Supabase et de GitHub.

**Sauvegardes** : l'offre gratuite de Supabase n'en fournit pas ; un export chiffré régulier est donc gardé hors de la plateforme, décrit et essayé dans [docs/SAUVEGARDE.md](docs/SAUVEGARDE.md).
