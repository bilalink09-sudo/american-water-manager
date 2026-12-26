# Sécurité

Chaque règle indique son état : **en place** ou **prévue** (phase).

## Secrets

| Valeur | Où |
|---|---|
| URL du projet, clé `sb_publishable_…` | Publiques : `app/config.json` (non suivi), variables GitHub Actions |
| Clé `sb_secret_…` | Edge Functions Supabase uniquement |
| Mot de passe de base, clé de chiffrement des sauvegardes | Secrets GitHub Actions ou gestionnaire de mots de passe |

- **En place** : l'application et le déploiement n'acceptent que les clés `sb_publishable_…`. `npm run secrets` refuse les secrets courants dans les fichiers ; ce contrôle s'exécute **après** l'envoi sur GitHub Actions, il faut donc aussi le lancer avant chaque commit.
- Un secret envoyé par erreur doit être **révoqué**, pas seulement supprimé : il reste dans l'historique Git.

## Navigateur

- **En place** : CSP stricte (scripts du site uniquement, connexions limitées à `*.supabase.co`), aucune dépendance chargée depuis un CDN, journal technique masquant mots de passe, jetons, clés, e-mails et téléphones.
- **Limite de GitHub Pages** : pas de protection `frame-ancestors`, donc pas de blocage complet de l'affichage du site dans un cadre tiers.
- **Limite de GitHub Pages** : tous les sites d'un même compte partagent l'adresse `<compte>.github.io` et donc le stockage du navigateur, sessions comprises. Ne publier aucun autre site non fiable sur ce compte, ou utiliser un domaine propre.

## Authentification

- **En place dans `supabase/config.jsonc`** : inscription publique et connexion anonyme désactivées, mot de passe d'au moins 10 caractères avec lettres et chiffres. **Ces réglages doivent aussi être appliqués et vérifiés sur chaque projet Supabase hébergé** ; ce n'est pas encore fait.
- Prévue (Phase 2) : compte désactivé refusé par la base même si son jeton est encore valide.

## Permissions (prévues, Phase 2)

Appliquées dans PostgreSQL. SA = super administrateur, A = administrateur, V = vendeur.

| Action | SA | A | V |
|---|:-:|:-:|:-:|
| Consulter le stock, vendre au comptant ou à crédit | ✓ | ✓ | ✓ |
| Consulter les ventes | toutes | toutes | les siennes |
| Enregistrer un remboursement | ✓ | ✓ | option, désactivée |
| Approvisionnements, dépenses, produits et prix | ✓ | ✓ | — |
| Clôturer une caisse | ✓ | ✓ | participe à la sienne (Q8) |
| Réouvrir une caisse, annuler une vente | ✓ | Q3 | — |
| Créer des comptes | tous | vendeurs (proposé) | — |
| Modifier rôles et permissions | ✓ | — | — |
| Consulter le journal d'audit | ✓ | — (proposé) | — |

## Signaler une faille

Prévenir directement le propriétaire du projet, sans ouvrir de ticket public.
