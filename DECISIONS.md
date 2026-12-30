# Décisions

## 1. Règles confirmées (cahier des charges)

Non modifiables sans accord du propriétaire.

- 1 paquet = 12 bouteilles. Stock en bouteilles entières, jamais négatif.
- Paquet 4 500 FC, bouteille 500 FC. **Prix USD non définis.** Un changement de prix n'affecte pas les ventes passées.
- Vente à crédit : client obligatoire ; la part non payée n'entre pas en caisse ; la dette garde sa devise.
- Remboursement partiel ou total, jamais supérieur à la dette.
- FC et USD jamais additionnés ; tout change est une opération explicite.
- Commercial de terrain : 1 bouteille de bonus par paquet payé, sortie du stock sans argent (Q14).
- Clôture journalière obligatoire, par utilisateur et par devise ; réouverture exceptionnelle et auditée.
- Approvisionnements et dépenses réservés au super administrateur et à l'administrateur.
- Un administrateur ne peut ni créer ou modifier un super administrateur, ni augmenter ses propres droits. Pas d'inscription publique.
- Aucune suppression d'historique : corrections traçables seulement.

## 2. Choix techniques proposés

| N° | Choix | Raison |
|---|---|---|
| T1 | Écritures sensibles uniquement par fonctions SQL | Atomicité, et règles impossibles à contourner depuis le navigateur |
| T2 | Frontend sans compilation, dépendances copiées dans le dépôt | Simplicité de reprise, fonctionnement hors connexion |
| T3 | Edge Function pour gérer les comptes | La création d'un compte exige la clé secrète |
| T4 | Clés Supabase `publishable` / `secret` | Les anciennes clés disparaissent début 2027 |
| T5 | Trois rôles fixes et permissions activables | « Créer et modifier les rôles » est compris ainsi ; des rôles entièrement libres compliqueraient fortement la sécurité. À confirmer avec la validation de la Phase 0 |
| T6 | Un seul dépôt commercial, un seul produit au départ | Hypothèse ; le schéma permettra plusieurs produits, mais pas plusieurs dépôts |

| T7 | Un seul site Pages : test et production s'y succèdent, sans cohabiter | Limite de GitHub Pages ; en production, les essais se feront en local |

## 3. Décisions du propriétaire

**26/12/2026 — Q1, hébergement : GitHub Pages est conservé.** Décision prise après signalement du risque R1 (conditions d'utilisation, dépôt privé, absence d'en-têtes HTTP). Le risque de suspension est accepté. Mesure de réduction : le frontend reste portable, sans rien de propre à GitHub Pages dans `app/`, pour changer d'hébergeur rapidement si nécessaire.

**26/12/2026 — Q3 à Q8 : recommandations acceptées.**

| N° | Règle retenue |
|---|---|
| Q3 | Annulations, casse, pertes et inventaire : administrateur et super administrateur, motif obligatoire. Le vendeur n'annule pas. |
| Q4 | Une caisse principale par devise, en plus des caisses des utilisateurs. Versements traçables. Le paiement d'un achat est facultatif et désigne la caisse utilisée. |
| Q5 | Paiement et remboursement dans la devise de la vente ou de la dette. Change enregistré à part. |
| Q6 | Ni remise ni plafond ; échéance facultative ; douze bouteilles à l'unité restent à 6 000 FC, l'écran suggérera le paquet. |
| Q7 | Hors connexion : comptant seulement, reçu provisoire, refus résolus par un administrateur. |
| Q8 | Pas de vente un nouveau jour tant que la caisse précédente n'est pas clôturée. Le vendeur compte, un responsable valide. Remboursements par le vendeur désactivés par défaut. |

**26/12/2026 — Q9, mot de passe oublié : mot de passe provisoire.** Généré par l'application, différent à chaque fois, montré une seule fois au responsable, à changer avant toute autre action. Un administrateur le fait pour les vendeurs, le super administrateur pour tous les autres. Chaque réinitialisation est auditée.

## 4. Précisions confirmées par le propriétaire (26/12/2026)

Points que le cahier des charges ne tranchait pas.

| N° | Choix appliqué |
|---|---|
| P1 | Un administrateur ne crée et ne modifie que des **vendeurs** |
| P2 | Seul le super administrateur **rouvre** une caisse clôturée et lit le journal d'audit |
| P3 | Après le comptage, le vendeur ne peut revendre dans cette devise qu'une fois la clôture **validée** par un responsable. Un comptage de la veille non validé bloque aussi ses ventes |
| P4 | À la clôture, l'argent compté va à la caisse principale, sauf le fonds laissé au vendeur |
| P5 | La caisse principale n'a pas de clôture journalière ; son contrôle sera traité en Phase 6 |
| P6 | Un responsable peut valider sa propre caisse ; le journal conserve les deux identités (comptage et validation) |
| P7 | Un vendeur voit tous les clients et leurs dettes, mais seulement ses propres ventes et encaissements |

### Choix de la Phase 5

- Le total affiché pendant la saisie est un aperçu calculé en centimes entiers ; PostgreSQL recalcule et refuse tout écart.
- Le reçu d'une vente montre la situation **au moment de la vente**. Les remboursements suivants ont chacun leur reçu. Une opération annulée garde son reçu, marqué « ANNULÉ ».
- Les coordonnées du dépôt ne sont pas copiées dans chaque vente : un reçu réimprimé porte les coordonnées actuelles.
- Seul le super administrateur modifie ces coordonnées (« Gérer les paramètres » ne figure que dans son rôle au cahier des charges).
- Le format du papier est retenu par appareil, car il dépend de l'imprimante.

### Choix de la Phase 6

- Un écart au comptage est annoncé au vendeur, qui recompte puis confirme. L'explication reste exigée au plus tard à la validation.
- Le contrôle de la caisse principale enregistre l'écart, sans corriger le solde (voir Q12).
- L'écran de change ne concerne que les caisses principales. Un change ou un transfert erroné se corrige par l'opération inverse.
- Les catégories de dépenses sont créées par les responsables ; aucune n'est fournie d'avance.

**28/12/2026 — Q12, écart de la caisse principale : correction réservée au super administrateur**, avec motif obligatoire et trace au journal d'audit.

### Choix de la Phase 7

- La correction applique exactement l'écart du **dernier** contrôle, une seule fois ; les mouvements faits depuis sont conservés.
- Chiffre d'affaires = valeur des ventes, payées ou non. Encaissements = argent reçu des clients. Créances = reste à payer à ce jour, quelle que soit la période.
- Une opération annulée est retirée de sa date d'origine : le rapport d'une période passée peut donc changer après une annulation.
- Aucun bénéfice n'est affiché, faute de coûts d'achat et de charges complets.
- Au-delà de 63 jours, l'évolution est regroupée par mois.
- Un administrateur consulte tous les rapports, car il a déjà accès aux opérations qui les composent ; le journal d'audit reste réservé au super administrateur.

### Choix de la Phase 8

- Hors connexion, une vente exige une caisse ouverte le jour même avec du réseau, et ne dépasse pas le dernier stock connu.
- Une réponse perdue pendant une vente au comptant met la vente en attente avec la même clé : elle n'est jamais comptée deux fois.
- Si le prix a changé avant la vente hors connexion, le serveur refuse. Un responsable écarte la vente et la fait ressaisir : aucune exception de prix n'est prévue.
- Un responsable enregistre une vente refusée au nom du vendeur, une fois la cause corrigée, ou l'écarte avec un motif.
- Une caisse ne peut pas être clôturée tant qu'une vente refusée de sa journée attend une décision.

### Choix de la Phase 9

- Sauvegarde avec `pg_dump` et `age`, sans service payant. Restauration dans un projet neuf seulement, jamais par-dessus une base existante.
- Aucun index ajouté malgré l'avis de Supabase : avec 110 000 ventes, les écrans n'en ont pas besoin.

**30/12/2026 — Q13, dettes déjà dues au démarrage : aucune.** Pas de « dette d'ouverture » à développer.

**30/12/2026 — Q11, GitHub : dépôt public et offre gratuite.** Le code, la documentation et l'historique seront lisibles par tous ; aucune donnée du dépôt commercial ne doit donc y entrer. Sans licence, le code reste protégé par le droit d'auteur, mais peut être lu et copié techniquement. Audit de tout l'historique le même jour : aucun secret ; l'adresse e-mail du propriétaire figure dans les métadonnées du premier commit, d'où le nouveau dépôt ci-dessous.

**30/12/2026 — Nouveau dépôt `american-water-manager`.** Il reprend tout l'historique sans cette adresse. L'ancien, `Gescom-rdc`, reste privé et sert d'archive : ne jamais le rendre public.

**30/12/2026 — Q2, Supabase en production : offre gratuite.** Décision prise après signalement du risque R2 : pause après une semaine de faible activité, aucune sauvegarde fournie. Conséquences : la sauvegarde chiffrée automatique, copiée hors de Supabase, et une restauration réussie deviennent **obligatoires avant la première donnée réelle**. Le projet de test `american-water-test` (Paris) existe depuis le 26/12/2026.

**30/12/2026 — Lieu des sauvegardes : dépôt privé `american-water-sauvegardes`,** plus une copie hebdomadaire hors de GitHub. Il utilise sa propre copie des outils, pour qu'une modification du dépôt public n'atteigne pas le mot de passe de la base.

**30/12/2026 — Prix en FC seulement.** Le propriétaire a d'abord choisi FC et USD, puis précisé : vente en francs congolais. Aucun prix USD n'est donc défini et le serveur refuse toute vente en USD.

**30/12/2026 — Q14, commerciaux de terrain et bonus.** Réponses du propriétaire :
- Un commercial paie tout de suite ou plus tard, au prix normal du paquet.
- Bonus : **1 bouteille par paquet, dès le premier**. Les bouteilles vendues à l'unité ne comptent pas.
- Seuls les paquets **payés** comptent. Paiement partiel : on compte les paquets entiers couverts par l'argent reçu.
- Les bouteilles gagnées se cumulent, sans date limite ; le commercial les retire quand il veut.

Choix d'application, à confirmer à l'usage : un vendeur peut remettre un bonus, car le serveur interdit de dépasser ce qui est gagné et chaque remise est tracée ; seul un responsable désigne un commercial ou annule une remise. Les ventes faites avant la désignation ne comptent pas. Si une vente est annulée après la remise de son bonus, les bouteilles en trop se déduisent des bonus suivants. La remise exige une connexion.

Aucun bonus n'est dû au démarrage (30/12/2026) : tous les compteurs partent de zéro.

## 5. Questions ouvertes

### Plus tard


**Q10 — Reçus.** Les trois formats existent. Restent à communiquer : nom exact, adresse, téléphone et mentions légales du dépôt (à saisir dans *Paramètres*), modèle de l'imprimante et appareil utilisé, pour un essai réel.
