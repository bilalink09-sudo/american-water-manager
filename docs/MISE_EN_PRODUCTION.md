# Mise en production

Rien de ce document n'est encore fait. Les étapes marquées 🔒 demandent l'accord écrit du propriétaire.

## A. À fournir ou à décider

| N° | Sujet | Réponse |
|---|---|---|
| 1 | GitHub : Pro et dépôt privé (conseillé), ou dépôt public gratuit | |
| 2 | Supabase : offre Pro (conseillée), ou gratuite avec risque de pause | |
| 3 | Nom exact, adresse, téléphone et mentions légales du dépôt | |
| 4 | Imprimante (modèle, largeur du papier) et appareils utilisés | |
| 5 | Nom affiché du super administrateur, et une seconde personne de confiance | |
| 6 | Vendeurs et administrateurs : nom, adresse e-mail, rôle | |
| 7 | Prix en USD, ou « pas de vente en USD » | |
| 8 | Dettes déjà dues : voir la section D | |
| 9 | Date et heure de démarrage | |

Ne pas écrire les adresses e-mail ni les téléphones dans ce fichier : il est suivi par Git.

## B. Installer

1. 🔒 Fusionner la branche de travail dans `main`.
2. 🔒 Créer le projet Supabase de production, séparé du projet de test.
3. *Authentication* : fermer l'inscription publique et la connexion anonyme ; mot de passe d'au moins 10 caractères avec lettres et chiffres ; activer la protection contre les mots de passe divulgués si l'offre la propose.
4. Appliquer toutes les migrations de `supabase/migrations/`, dans l'ordre, puis déployer la fonction `comptes`.
5. Contrôler le projet, sans rien y écrire :

   ```bash
   AWM_SUPABASE_URL=… AWM_SUPABASE_CLE_PUBLIQUE=… node scripts/verifier-projet.mjs
   ```

6. Créer le compte du propriétaire, puis exécuter `supabase/scripts/premier_super_admin.sql`.
7. Mettre en place la sauvegarde et réussir un essai de restauration ([SAUVEGARDE.md](SAUVEGARDE.md)).
8. 🔒 Rendre Pages disponible, créer les variables `SUPABASE_URL_PRODUCTION` et `SUPABASE_CLE_PUBLIQUE_PRODUCTION`, puis lancer le déploiement « production ».

## C. Essayer avant l'ouverture

Toute opération en production reste dans l'historique : **pas de vente d'essai**. Les essais complets se font sur le projet de test.

- [ ] Connexion du propriétaire ; bandeau « Environnement de test » absent
- [ ] Installation et connexion sur chaque téléphone réel, dont un iPhone s'il y en a
- [ ] Sur le projet de test : reçu imprimé sur la vraie imprimante
- [ ] Sur le projet de test : vente en mode avion, puis envoi au retour du réseau
- [ ] Un vendeur ne voit ni dépenses, ni audit, ni utilisateurs
- [ ] Première sauvegarde automatique réussie

## D. Données d'ouverture

À saisir par un responsable, dépôt fermé, juste avant la première vente.

1. **Paramètres** : coordonnées du reçu.
2. **Produits et prix** : vérifier 4 500 FC et 500 FC ; prix USD si décidés.
3. **Stock** : compter réellement, puis *Corriger le stock*, raison *Inventaire*, motif « Stock d'ouverture ». Ne pas utiliser une réception : elle fausserait les achats.
4. **Caisse** : **Apport ou retrait**, un apport par devise, motif « Solde d'ouverture ».
5. **Utilisateurs** : créer les comptes et remettre chaque mot de passe en main propre.
6. Chaque vendeur ouvre sa caisse ; lui **Transférer** son fonds de monnaie.

### Dettes déjà dues : décision nécessaire

L'application ne sait pas encore les inscrire : une dette naît seulement d'une vente. Saisir de fausses ventes fausserait le stock et le chiffre d'affaires. Trois possibilités :

| Choix | Effet |
|---|---|
| **Ajouter une « dette d'ouverture »** (conseillé) | Client, montant, devise et motif ; ni stock, ni caisse, ni chiffre d'affaires. Le remboursement entre en caisse normalement. Demande une petite évolution de la base |
| Garder les anciennes dettes sur papier | Rien à développer, mais l'argent remboursé devra être saisi comme apport |
| Aucune dette ancienne | Rien à faire |

## E. Le premier jour

Former chaque vendeur avec le [guide](GUIDE_UTILISATEUR.md) sur le projet de test. Garder le cahier papier **en parallèle pendant une semaine** et comparer chaque soir ventes, caisse et stock.

Si l'application pose un problème grave, continuer sur papier, ne rien effacer et sauvegarder.
