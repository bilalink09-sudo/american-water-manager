# Guide de maintenance

## Calendrier

| Fréquence | Contrôle |
|---|---|
| Chaque jour | Caisses de la veille validées, aucune vente refusée en attente |
| Chaque semaine | GitHub → *Actions* → **Sauvegarde chiffrée** : dernière exécution réussie ; télécharger la sauvegarde et la copier hors de GitHub |
| Chaque semaine | Page **Stock**, *Contrôle de cohérence*, **Lancer le contrôle** : aucune anomalie |
| Chaque mois | Inventaire réel du stock ; comptes inutiles désactivés ; taille de la base dans Supabase |
| Chaque trimestre | Essai de restauration dans un projet vide ([SAUVEGARDE.md](SAUVEGARDE.md)) |

Repère de taille mesuré : environ 2 Kio par vente, soit 218 Mo pour 110 000 ventes.

GitHub [suspend les tâches planifiées](https://docs.github.com/actions/managing-workflow-runs/disabling-and-enabling-a-workflow) d'un dépôt **public** après 60 jours sans activité : les réactiver dans *Actions*.

### Offre gratuite de Supabase

- Après environ une semaine de faible activité, le projet est [mis en pause](https://supabase.com/docs/guides/platform/free-project-pausing). Supabase prévient par e-mail : lire cette boîte, surtout pendant une fermeture du dépôt.
- Pour relancer : tableau de bord Supabase, choisir le projet, **Resume project**. Les données reviennent ; les téléphones envoient ensuite leurs ventes en attente.
- Supabase ne garde aucune sauvegarde récupérable : une sauvegarde automatique en échec se répare **le jour même**.
- Surveiller la taille de la base chaque mois et passer à l'offre payante avant d'atteindre la limite affichée par Supabase.

## Pannes

| Constat | Première action |
|---|---|
| « Hors connexion » pour tout le monde | Vérifier Internet, puis [status.supabase.com](https://status.supabase.com). Continuer au comptant |
| Un seul appareil touché | **Mon compte**, **Vérifier maintenant** ; ne pas effacer les données du navigateur |
| Page blanche après une mise à jour | Revenir à la version précédente (ci-dessous) |
| Contrôle de cohérence avec une anomalie | Ne rien corriger à la main ; sauvegarder et faire analyser |
| Compte suspect ou téléphone volé | **Désactiver** le compte, puis lire le **Journal d'audit** |
| Clé secrète exposée | La révoquer dans Supabase, *Settings → API Keys*. L'effacer du code ne suffit pas |

Ne jamais modifier une table depuis le tableau de bord Supabase : cela contourne les règles et l'audit.

## Modifier l'application

1. Travailler sur une branche ; `npm run version-app` après un changement dans `app/`.
2. `npm run check`, puis attendre les contrôles GitHub.
3. Fusionner dans `main`, puis lancer **Déploiement GitHub Pages**.

**Revenir en arrière** : annuler la modification dans `main` (*Revert* sur GitHub), puis relancer le déploiement.

## Modifier la base

- Une migration appliquée ne se modifie jamais : en ajouter une nouvelle dans `supabase/migrations/`.
- Ordre : tests locaux, projet de test, **sauvegarde de la production**, production, puis application. L'ancienne version de l'application, encore ouverte sur des téléphones, doit continuer à fonctionner.
- Une migration ne s'annule pas en restaurant : on perdrait les ventes faites depuis. Écrire une migration corrective.

## Accès à protéger

GitHub, Supabase et la clé privée des sauvegardes : double authentification, deux personnes de confiance, jamais de partage par messagerie.
