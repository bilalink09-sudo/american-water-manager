# Phase 0 — Rapport d'audit

Date : 26 décembre 2026.

## 1. État du dépôt (constaté)

- `bilalink09-sudo/Gescom-rdc`, **privé**, branche par défaut `main`, GitHub Pages non activé.
- Un seul commit (« Initial commit ») et un seul fichier : `README.md`, 12 octets.
- Aucun code, aucune dépendance, aucune migration, aucune configuration Supabase. Rien à réutiliser, rien à préserver : le projet démarre de zéro.

## 2. Environnement de développement (vérifié)

| Élément | Résultat |
|---|---|
| Node.js 22, npm 10 | Disponibles |
| PostgreSQL 16.16 | Instance temporaire démarrée ; une politique RLS simulant `auth.uid()` a filtré les lignes comme attendu et une insertion non autorisée a été refusée |
| Chromium 159 + Playwright | Le navigateur se lance : tests d'interface possibles |
| Supabase CLI 3.8.0 | S'installe par npm |
| Pile Supabase locale (Docker) | **Non utilisable ici** : Docker démarre, mais le réseau bloque le téléchargement des images Supabase |
| `api.supabase.com` et projets `*.supabase.co` | **Bloqués** par le réseau de l'environnement |
| pgTAP | Absent de l'installation PostgreSQL |

**Conséquence.** Le schéma, la RLS et les transactions peuvent être testés ici sur un vrai PostgreSQL. Cela ne remplace pas Supabase : Auth, l'API REST et les Edge Functions devront être vérifiés sur un vrai projet de test et/ou dans GitHub Actions avant toute mise en production.

## 3. Risques

### Critiques : une décision est nécessaire

**R1 — GitHub Pages n'est pas adapté à ce logiciel.** Deux faits, tirés de la [documentation officielle](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) :
- GitHub Pages n'est « ni destiné ni autorisé » à servir d'hébergement gratuit pour faire fonctionner une activité en ligne, ou un site dont le but principal est de faciliter des transactions commerciales ou de fournir un logiciel commercial (SaaS). Un logiciel de caisse risque fort d'entrer dans ce cas, donc d'être suspendu.
- Avec un compte GitHub gratuit, Pages exige un dépôt **public**. Le dépôt actuel est privé.

S'y ajoute une limite technique : Pages ne permet pas de définir ses propres en-têtes HTTP, ce qui affaiblit la protection du site (la CSP passe par une balise `<meta>`, sans `frame-ancestors`). → Q1.

**R2 — L'offre gratuite de Supabase ne convient pas à la production.** Un projet gratuit est [mis en pause](https://supabase.com/kb/faqs/platform/free-project-pausing) en cas de faible activité sur une semaine. Les sauvegardes quotidiennes, conservées 7 jours, relèvent de l'[offre Pro](https://supabase.com/pricing). L'offre gratuite suffit pour le développement. → Q2.

### Élevés : traités par la conception

| Risque | Réponse prévue |
|---|---|
| R3. Vente hors connexion de marchandise déjà vendue ailleurs : la marchandise est partie, le serveur refuse | Opération « en attente », reçu provisoire, écran de résolution pour l'administrateur ; jamais de rejet silencieux (Q7) |
| R4. Deux ventes simultanées sur le même stock | Verrou de ligne dans la transaction et contrainte `>= 0` ; test de concurrence réel |
| R5. Double enregistrement après une coupure réseau | Clé d'idempotence unique, contrôlée par PostgreSQL |
| R6. Élévation de privilèges | Rôle stocké en base et non modifiable par le client ; aucune écriture directe sur les tables sensibles |
| R7. Création de comptes : elle exige la clé secrète | Edge Function Supabase, la clé ne quittant jamais le serveur |
| R8. Fermeture des anciennes clés `anon` / `service_role`, [annoncée pour début 2027](https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys) | Utiliser dès le départ les clés `publishable` / `secret` |

### Modérés

| Risque | Réponse prévue |
|---|---|
| R9. Le navigateur peut effacer IndexedDB (nettoyage, manque d'espace) | Demande de stockage persistant, alerte visible tant que des opérations sont en attente |
| R10. Appareil partagé entre vendeurs | File d'attente rattachée à l'utilisateur ; envoi seulement sous son identité |
| R11. Réinitialisation du mot de passe par e-mail : elle demande un service d'envoi (SMTP) et une adresse par employé | Réinitialisation par un responsable, e-mail en option (Q9) |
| R12. Imprimantes thermiques : comportement variable selon le modèle | Impression par le navigateur, largeurs 58/80 mm ; test sur le matériel réel (Q10) |
| R13. PostgreSQL 16 ici, version potentiellement différente chez Supabase | SQL compatible, validation finale sur le projet de test |

## 4. Éléments manquants

| Élément | Nécessaire pour |
|---|---|
| Choix de l'hébergement du frontend (Q1) | Phase 1 |
| Compte Supabase et projet **de test**, région choisie (Q2) | Phase 1 |
| Accès réseau à Supabase depuis cet environnement, ou connecteur Supabase | Phase 1 |
| Réponses métier Q3 à Q8 | Phase 2 |
| Adresse e-mail du premier super administrateur, transmise hors du dépôt | Phase 2 |
| Nom, adresse, téléphone, mentions légales du dépôt, logo et droit de l'utiliser | Phases 3 et 5 |
| Prix en USD (à défaut, vente en USD impossible) | Avant la première vente en USD |
| Modèle d'imprimante | Phase 5 |
| Stock, dettes clients et fonds de caisse réels au démarrage | Phase 10 |

## 5. Portée de cette phase

Réalisé : inspection, vérifications ci-dessus, documentation. **Non réalisé** : aucun code, aucune migration, aucun projet Supabase, aucun déploiement, aucune dépense.
