# Décisions

## 1. Règles confirmées (cahier des charges)

Non modifiables sans accord du propriétaire.

- 1 paquet = 12 bouteilles. Stock en bouteilles entières, jamais négatif.
- Paquet 4 500 FC, bouteille 500 FC. **Prix USD non définis.** Un changement de prix n'affecte pas les ventes passées.
- Vente à crédit : client obligatoire ; la part non payée n'entre pas en caisse ; la dette garde sa devise.
- Remboursement partiel ou total, jamais supérieur à la dette.
- FC et USD jamais additionnés ; tout change est une opération explicite.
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

## 5. Questions ouvertes

La recommandation n'est **pas** appliquée tant qu'elle n'est pas validée.

### Pour terminer la Phase 1

**Q2 — Quel compte et quelle offre Supabase ?** Il faut un projet de test maintenant et un projet de production plus tard.
*Recommandation : offre gratuite pour le test ; offre Pro au moment de la production.* L'offre Pro est une dépense mensuelle, à approuver le moment venu.

### Avant la première mise en ligne

**Q11 — Dépôt privé ou public ?** Pages exige GitHub Pro (payant) pour un dépôt privé ; avec l'offre gratuite, le dépôt doit devenir public, donc tout le code et cette documentation aussi. Dans les deux cas, le site publié est accessible à tous : la protection vient de la connexion et de la RLS.
*Recommandation : GitHub Pro et dépôt privé.*

### Plus tard

**Q9 (pour terminer la Phase 3) — Mot de passe oublié.** La connexion se fait par adresse e-mail. Chaque employé en a-t-il une à lui ? *Recommandation : un responsable donne un mot de passe provisoire, à changer à la première connexion ; pas d'e-mail automatique, qui demanderait un service d'envoi. Un administrateur réinitialise seulement des vendeurs, comme en P1.*

**Q10 (Phase 5) — Impression.** Quel modèle d'imprimante, quelle largeur (58 ou 80 mm), depuis quel appareil ? Quelles mentions légales sur le reçu ?
