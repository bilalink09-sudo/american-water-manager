# Sauvegarder et restaurer

Une sauvegarde contient toute la base : ventes, caisses, stock, audit, règles, droits et comptes de connexion (mots de passe sous forme d'empreintes). Elle est chiffrée ; sans la clé privée, elle est illisible.

> **État** : outils prêts, restauration essayée sur une base neuve locale. Sauvegarde automatique écrite, mais pas encore activée ni essayée. Reste aussi un essai complet entre deux projets Supabase.

## Préparer (une seule fois)

Il faut Node.js 22, les programmes clients de PostgreSQL 17 ou plus récents, `tar` et [age](https://age-encryption.org).

```bash
age-keygen -o cle-american-water.txt
```

- La **clé publique** (`age1…`), affichée par la commande, sert à sauvegarder.
- Le **fichier** contient la clé privée. En garder deux copies hors ligne, chez deux personnes de confiance. **S'il est perdu, aucune sauvegarde ne peut être relue.** Ne jamais l'envoyer sur GitHub ni par messagerie.

## Sauvegarder

`AWM_BASE_URL` est l'adresse de connexion « Session pooler » du projet Supabase (bouton *Connect*), complétée par `?sslmode=require`. Elle contient le mot de passe de la base : la saisir dans l'environnement, jamais dans un fichier du dépôt.

```bash
AWM_CLE_SAUVEGARDE=age1… node scripts/sauvegarder.mjs /chemin/des/sauvegardes
```

La sauvegarde peut se faire pendant les ventes : elle décrit un instant précis. La commande signale aussi toute incohérence dans la base.

### Automatiquement, chaque nuit

Le fichier `.github/workflows/sauvegarde.yml` sauvegarde à 23 h 37, heure de Kinshasa, et garde chaque fichier chiffré 90 jours sur GitHub. Pour l'activer, dans *Settings → Secrets and variables → Actions* :

| Type | Nom | Valeur |
|---|---|---|
| Secret | `SAUVEGARDE_BASE_URL` | adresse de connexion à la base |
| Variable | `SAUVEGARDE_CLE_PUBLIQUE` | clé publique `age1…` |
| Variable | `SAUVEGARDE_ACTIVE` | `oui` |

Lancer ensuite une première fois à la main : *Actions → Sauvegarde chiffrée → Run workflow*. GitHub prévient par e-mail en cas d'échec. Copier régulièrement une sauvegarde **ailleurs** que sur GitHub.

**Attention** : le dépôt sera public. Tout utilisateur connecté à GitHub pourra télécharger ces fichiers. Ils sont illisibles sans la clé privée, mais si elle était volée un jour, d'anciennes copies le deviendraient. Lieu de conservation à confirmer avant d'activer cette tâche.

## Restaurer

Toujours dans un projet Supabase **neuf** : l'outil refuse un projet qui contient déjà des tables ou des comptes. L'ancien projet reste donc intact.

1. Créer le projet et y appliquer les réglages de connexion de [SECURITY.md](../SECURITY.md).
2. Mettre l'adresse du **nouveau** projet dans `AWM_BASE_URL`, puis lancer :

   ```bash
   AWM_CLE_PRIVEE=cle-american-water.txt node scripts/restaurer.mjs american-water-….age
   ```

3. Attendre « Restauration conforme ». Tout autre message signifie que le projet ne doit pas être utilisé.
4. Déployer la fonction `comptes`, changer l'adresse et la clé publique de l'application, puis la publier.
5. Chacun se reconnecte avec son mot de passe habituel.

Avant de changer de projet, faire envoyer les ventes en attente sur les téléphones : elles sont liées à l'ancienne adresse.

Les opérations faites après la dernière sauvegarde sont perdues. Avec une sauvegarde par jour, prévoir de ressaisir au plus une journée à partir des reçus.

## Ce que l'outil vérifie

Chaque table (nombre de lignes et empreinte du contenu), les comptes, et la structure : fonctions, déclencheurs, contraintes, politiques et droits. La restauration ferme d'abord les droits qu'un projet neuf peut accorder par défaut.
