# Base de données

État : migrations testées sur PostgreSQL et appliquées au projet Supabase de test.

## Migrations

| Fichier (`supabase/migrations/`) | Contenu |
|---|---|
| `…120000_socle` | Droits par défaut, comptes, permissions, audit, idempotence, outils communs |
| `…120100_tables` | Tables métier, contraintes, index, protection des historiques, produit et prix communiqués |
| `…120200_administration` | Comptes, permissions, prix, fiches |
| `…120300_operations` | Stock, ventes, crédits, dépenses, annulations, caisses, contrôle de cohérence |
| `…120400_securite` | RLS, politiques, droits d'exécution |
| `…130000_session_et_tableau_de_bord` | Compte de l'appelant, connexions, chiffres du jour |
| `…140000_mots_de_passe_provisoires` | Changement obligatoire du mot de passe provisoire |
| `…150000_produits_et_inventaire` | Fiche produit, inventaire physique |
| `20261228120000_clients_et_recus` | Coordonnées des reçus, liste des clients et de leurs dettes |
| `20261228180000_controles_et_resumes_de_caisse` | Contrôles de la caisse principale, résumés de session et de dépenses |
| `20261228220000_rapports_et_correction_de_caisse` | Rapport d'activité, correction de la caisse principale |
| `20261228235000_ventes_hors_connexion` | Envoi des ventes différées, refus et résolution |

Le projet de test a reçu ces migrations par le connecteur Supabase : mêmes noms et même contenu (empreintes comparées), mais numéros de version différents. Avant d'utiliser `supabase db push` sur ce projet, aligner son historique avec `supabase migration repair`.

Une migration appliquée n'est jamais réécrite : toute évolution est un nouveau fichier.

## Relations principales

```
products ─┬─ price_history
          ├─ stock_balances ◄── stock_movements ──► sales / purchases / bonus_deliveries
          ├─ purchase_items ──► purchases ──► suppliers
          └─ sale_items ──► sales ──► customers
                             ├──► credits ◄── payments (remboursement)
                             └──► payments (à la vente)
cash_accounts ─┬─ cash_sessions ── cash_closings
               └─ cash_movements ──► payment / expense / purchase / exchange / closing
```

## Tables

« Tous » = tout compte actif. « Resp. » = administrateur et super administrateur. Aucune table n'est modifiable directement.

| Table | Rôle | Contraintes notables | Lecture |
|---|---|---|---|
| `roles` | Les trois rôles | Liste fixe | Tous |
| `role_permissions` | Permissions activables | Seule permission : remboursement par le vendeur | Tous |
| `profiles` | Utilisateurs, liés à `auth.users` | Un profil par compte ; compte lié non supprimable | Soi, resp. |
| `products` | Produits | Nom unique ; bouteilles par paquet > 0 | Tous |
| `price_history` | Prix par unité et devise | Ajout seul ; la dernière ligne applicable fait foi | Tous |
| `stock_balances` | Stock en bouteilles | `>= 0` | Tous |
| `stock_movements` | Journal du stock | Ajout seul ; motif pour casse, perte, inventaire | Resp. |
| `suppliers` | Fournisseurs | | Resp. |
| `purchases`, `purchase_items` | Approvisionnements, en paquets | Coût et devise ensemble | Resp. |
| `customers` | Clients ; `commercial` désigne un commercial de terrain | | Tous |
| `sales`, `sale_items` | Ventes, prix et bonus par paquet copiés à la vente | Client obligatoire à crédit ; comptant entièrement payé | Vendeur : les siennes ; resp. |
| `bonus_deliveries` | Bonus remis aux commerciaux | Ni suppression ni changement ; jamais plus que le bonus gagné | Vendeur : les siens ; resp. |
| `credits` | Dette née d'une vente | Remboursé ≤ dette ; reste calculé par la base | Tous |
| `payments` | Encaissements et reçus | Montant > 0 ; remboursement lié à un crédit | Vendeur : les siens ; resp. |
| `cash_accounts` | Caisses ; sans utilisateur = principale | Une par utilisateur et devise ; solde `>= 0` | Vendeur : les siennes ; resp. |
| `cash_sessions` | Journée de caisse | Une seule session active par caisse | Idem |
| `cash_closings` | Clôtures | Écart calculé ; note obligatoire si écart | Idem |
| `cash_movements` | Journal de caisse | Ajout seul ; positif = entrée | Idem |
| `cash_controls` | Comptages de la caisse principale | Ajout seul ; écart calculé, note obligatoire si écart ; ne modifie pas le solde | Resp. |
| `refused_sales` | Ventes hors connexion refusées | Ni suppression ni changement du contenu ; bloque la clôture jusqu'à la décision | Resp. ; vendeur : les siennes |
| `cash_corrections` | Corrections après contrôle | Ajout seul ; une par contrôle, seulement sur le dernier | Resp. |
| `expense_categories`, `expenses` | Dépenses | | Resp. |
| `currency_exchanges` | Change | Devises différentes ; taux en CDF pour 1 USD | Resp. |
| `depot` | Coordonnées imprimées sur les reçus | Une seule ligne ; champs vides tant que non communiqués | Tous |
| `audit_logs` | Qui a fait quoi, et quand | Ajout seul | Super admin. |
| `private.idempotency_keys` | Opérations déjà reçues | Clé unique | Personne |
| `private.provisional_passwords` | Empreinte du mot de passe provisoire, jusqu'à son remplacement | Une par compte | Personne |
| `private.reference_counters` | Numérotation continue | | Personne |

Par rapport au cahier des charges : `exchange_rates` devient `currency_exchanges`, car le taux est saisi à chaque opération ; `stock_balances`, `cash_accounts`, `role_permissions`, `expense_categories` et les tables `private` sont ajoutées.

## Fonctions de l'API

Les opérations financières et de stock prennent en premier `p_cle`, un UUID créé par le client et **conservé en cas de nouvel essai**.

| Domaine | Fonctions |
|---|---|
| Ventes | `enregistrer_vente`, `synchroniser_vente`, `resoudre_vente_refusee`, `enregistrer_remboursement`, `annuler_vente`, `annuler_remboursement` |
| Stock | `enregistrer_approvisionnement`, `annuler_approvisionnement`, `ajuster_stock`, `inventorier_stock` |
| Caisse | `ouvrir_caisse`, `compter_caisse`, `renvoyer_comptage`, `valider_cloture`, `rouvrir_caisse`, `transferer_fonds`, `mouvement_externe`, `enregistrer_change`, `controler_caisse_principale`, `corriger_caisse_principale`, `resumer_session` |
| Dépenses | `enregistrer_depense`, `annuler_depense`, `enregistrer_categorie_depense`, `resumer_depenses` |
| Fiches et prix | `enregistrer_client`, `lister_clients` (recherche et dettes, filtrée par la RLS), `enregistrer_depot`, `enregistrer_fournisseur`, `enregistrer_produit`, `definir_prix` |
| Session et accueil | `ma_session`, `signaler_connexion`, `tableau_de_bord` (filtré par la RLS de l'appelant) |
| Rapports | `rapport_activite` (période de Kinshasa, bornes comprises) |
| Administration | `verifier_creation_compte`, `creer_profil`, `modifier_compte`, `commencer_reinitialisation`, `terminer_reinitialisation`, `confirmer_mot_de_passe`, `definir_permission`, `controler_coherence` |

Un refus métier renvoie un message en français (`message`) et un code stable (`details`), par exemple `stock_insuffisant`. Un défaut de droits renvoie le code SQL `42501`.

## Règles pour les développeurs

- **Montants** : `numeric(18,2)`. Les fonctions les renvoient en texte ; pour lire une table, demander `total::text`, car le JSON les convertirait en nombres flottants.
- **Dates** : `timestamptz` ; la journée se calcule avec `private.jour()` (Kinshasa).
- **Verrous** : ordre décrit en tête de `…120300_operations`. Le respecter évite les interblocages.
- **Nouvelle table** : activer la RLS, retirer les droits, ajouter une politique de lecture. Les tests échouent sinon.
- **Contrôle** : `controler_coherence()` recalcule stock, caisses et dettes depuis les journaux ; aucune ligne = tout concorde.
