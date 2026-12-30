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

- **En place dans l'application** : rôle lu en base à chaque ouverture ; compte désactivé écarté dès l'appel suivant ; ancien mot de passe exigé pour en changer ; textes des utilisateurs jamais interprétés comme du HTML ; erreurs techniques non affichées.
- La session reste ouverte sur l'appareil jusqu'à la déconnexion, son jeton étant conservé dans le navigateur. Sur un appareil partagé, chacun doit se déconnecter.
- Les connexions inscrites à l'audit sont signalées par l'application ; le journal d'authentification de Supabase reste la référence.

## Permissions (en place dans les migrations, testées)

SA = super administrateur, A = administrateur, V = vendeur.

| Action | SA | A | V |
|---|:-:|:-:|:-:|
| Consulter stock, prix, clients et dettes ; créer un client | ✓ | ✓ | ✓ |
| Vendre au comptant ou à crédit ; ouvrir et compter sa caisse | ✓ | ✓ | ✓ |
| Consulter ventes, encaissements et caisses | tous | tous | les siens |
| Voir les bonus des commerciaux et les remettre, dans la limite gagnée | ✓ | ✓ | ✓ |
| Désigner un commercial, annuler une remise de bonus | ✓ | ✓ | — |
| Encaisser un remboursement | ✓ | ✓ | option, désactivée |
| Approvisionnements, prix, fournisseurs, ajustements de stock, dépenses | ✓ | ✓ | — |
| Annuler une opération, transférer des fonds, change, valider une clôture, contrôler la caisse principale | ✓ | ✓ | — |
| Créer ou modifier des comptes | tous | vendeurs | — |
| Consulter les rapports | ✓ | ✓ | — |
| Envoyer ses ventes hors connexion | ✓ | ✓ | ✓ |
| Enregistrer ou écarter une vente refusée | ✓ | ✓ | — |
| Modifier les coordonnées du dépôt ; corriger la caisse principale ; rouvrir une caisse, modifier les permissions, lire l'audit | ✓ | — | — |

### Comment la base les applique

1. **Aucun droit d'écriture** sur les tables, pour aucun rôle de l'API, clé secrète comprise. RLS active partout ; les politiques ne concernent que la lecture.
2. Les écritures passent par des fonctions qui vérifient d'abord le rôle, lu dans `profiles`. Les métadonnées du jeton sont ignorées. Un compte désactivé est refusé immédiatement.
3. Les fonctions internes sont dans le schéma `private`, non exposé et non exécutable. Toutes les fonctions ont un `search_path` vide.
4. Les historiques refusent modification et suppression par déclencheur, même pour le propriétaire des tables. Un administrateur du projet Supabase peut toutefois désactiver un déclencheur : l'accès au tableau de bord Supabase doit rester très limité.

### Comptes

- **Premier super administrateur** : `supabase/scripts/premier_super_admin.sql`, exécuté par le propriétaire dans l'éditeur SQL ; refusé s'il en existe déjà un.
- **Autres comptes** : Edge Function `comptes`. PostgreSQL vérifie le droit de l'appelant avant tout usage de la clé secrète, puis à nouveau à la création du profil. Un compte de connexion sans profil n'a accès à rien.
- **Mot de passe provisoire** : généré par la fonction, montré une seule fois, conservé nulle part en clair. Tant qu'il n'est pas remplacé, la base refuse toute lecture et toute opération ; elle vérifie par une empreinte qu'il a vraiment changé.
- **Réinitialisation** : le compte est bloqué avant le changement ; si une étape échoue, il reste bloqué et il suffit de recommencer. Vérifié sur Supabase : l'accès cesse immédiatement et la session ouverte ne peut plus être renouvelée.
- **Super administrateur unique qui perd son mot de passe** : seule solution, le tableau de bord Supabase. Prévoir un second super administrateur de confiance.
- La fonction exige des jetons signés par une clé asymétrique (vérifié sur le projet de test : ES256).
- L'avertissement Supabase « Signed-In Users Can Execute SECURITY DEFINER Function » est attendu : ces fonctions sont la seule voie d'écriture et vérifient elles-mêmes le rôle.

## Signaler une faille

Prévenir directement le propriétaire du projet, sans ouvrir de ticket public.

## Hors connexion

- L'appareil ne valide rien : prix, stock, caisse et droits sont recontrôlés à l'envoi. Un compte désactivé ne peut plus rien envoyer.
- L'heure d'une vente différée est déclarée par l'appareil. Elle doit tomber dans une caisse ouverte ce jour-là ; la vente est marquée « hors connexion » dans l'historique et l'audit.
- Un appareil déjà connecté montre ses dernières données sans réseau, même si le compte vient d'être désactivé. Protéger les téléphones par un code.
- Le Service Worker n'intercepte jamais les échanges avec Supabase.

## Sauvegardes

- Chiffrées pour une clé publique : la machine qui sauvegarde ne peut pas les relire. La clé privée reste hors ligne.
- Le mot de passe de la base n'apparaît ni dans les commandes lancées ni dans les messages.
- Une restauration est refusée si une donnée, une règle ou un droit diffère de l'original. Voir [docs/SAUVEGARDE.md](docs/SAUVEGARDE.md).
