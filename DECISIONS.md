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

## 4. Questions ouvertes

La recommandation n'est **pas** appliquée tant qu'elle n'est pas validée.

### Pour terminer la Phase 1

**Q2 — Quel compte et quelle offre Supabase ?** Il faut un projet de test maintenant et un projet de production plus tard.
*Recommandation : offre gratuite pour le test ; offre Pro au moment de la production.* L'offre Pro est une dépense mensuelle, à approuver le moment venu.

### Avant la Phase 2

**Q3 — Corrections et annulations.** Qui peut annuler une vente, et jusqu'à quand ? Qui déclare la casse, les pertes et les écarts d'inventaire ?
*Recommandation : administrateur et super administrateur seulement, motif obligatoire. Le vendeur demande, il n'annule pas.*

**Q4 — Argent sorti de la caisse.** L'achat de marchandise est-il payé depuis la caisse du dépôt ? Où va l'argent après la clôture : caisse principale, banque, propriétaire ?
*Recommandation : une caisse principale par devise, en plus des caisses des vendeurs, avec versements traçables ; le paiement d'un achat est facultatif et désigne la caisse utilisée.*

**Q5 — Paiements en deux devises.** Un client peut-il payer une vente en FC avec des USD, recevoir sa monnaie dans l'autre devise, ou rembourser une dette FC en USD ?
*Recommandation pour la première version : non ; paiement dans la devise de la vente ou de la dette, change séparé.*

**Q6 — Crédit et prix.** Y a-t-il un plafond de crédit, une échéance, des remises ou un prix de gros ? Douze bouteilles vendues à l'unité coûtent 6 000 FC, contre 4 500 FC le paquet : faut-il convertir automatiquement ?
*Recommandation : ni remise ni plafond au départ, échéance facultative, et une suggestion à l'écran plutôt qu'une conversion automatique.*

**Q7 — Ventes hors connexion.** Que peut faire un vendeur sans réseau, sachant que le serveur peut ensuite refuser la vente alors que la marchandise est partie ?
*Recommandation : comptant uniquement, reçu provisoire, et résolution des refus par un administrateur ; pas de crédit hors connexion.*

**Q8 — Clôture et vendeur.** Que bloque une clôture oubliée ? Qui valide celle du vendeur ? Le vendeur peut-il encaisser des remboursements ?
*Recommandation : pas de vente un nouveau jour tant que la caisse précédente est ouverte ; le vendeur compte, l'administrateur valide ; remboursements par le vendeur désactivés par défaut.*

### Avant la première mise en ligne

**Q11 — Dépôt privé ou public ?** Pages exige GitHub Pro (payant) pour un dépôt privé ; avec l'offre gratuite, le dépôt doit devenir public, donc tout le code et cette documentation aussi. Dans les deux cas, le site publié est accessible à tous : la protection vient de la connexion et de la RLS.
*Recommandation : GitHub Pro et dépôt privé.*

### Plus tard

**Q9 (Phase 3) — Connexion.** Chaque employé a-t-il une adresse e-mail ? *Recommandation : e-mail si possible, et mot de passe réinitialisable par un responsable.*

**Q10 (Phase 5) — Impression.** Quel modèle d'imprimante, quelle largeur (58 ou 80 mm), depuis quel appareil ? Quelles mentions légales sur le reçu ?
