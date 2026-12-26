import { formaterDate, formaterMontant, lireMontant, lireQuantite } from '../core/formats.js';
import { bouton, champ, confirmer, etiquette, listePaginee, quantite, tableau } from '../ui/composants.js';
import { h } from '../ui/dom.js';

const UNITES = { pack: 'Paquet', bottle: 'Bouteille' };
const TARIFS = [['pack', 'CDF'], ['bottle', 'CDF'], ['pack', 'USD'], ['bottle', 'USD']];

async function modifierProduit(outils, produit) {
  const id = produit?.id ?? crypto.randomUUID();
  const fait = await confirmer({
    titre: produit ? 'Modifier le produit' : 'Nouveau produit',
    champs: [
      champ({ libelle: 'Nom', nom: 'nom', minlength: 2, valeur: produit?.name }),
      !produit && quantite({ libelle: 'Bouteilles par paquet', nom: 'taille', valeur: '12', aide: 'Ne pourra plus être modifié.' }),
      produit && champ({ libelle: 'État', nom: 'actif', options: [['oui', 'Actif'], ['non', 'Désactivé']], valeur: produit.active ? 'oui' : 'non' }),
    ],
    bouton: 'Enregistrer',
    envoyer: (v) => outils.appeler('enregistrer_produit', { p_id: id, p_name: v.nom,
      p_bottles_per_pack: produit?.bottles_per_pack ?? lireQuantite(v.taille), p_active: v.actif !== 'non' }),
  });
  if (fait) await outils.recharger('Produit enregistré.');
}

async function modifierPrix(outils, produit, unite, devise, actuel) {
  const fait = await confirmer({
    titre: `${produit.name} : prix ${unite === 'pack' ? 'du paquet' : 'de la bouteille'} en ${devise === 'CDF' ? 'FC' : devise}`,
    contenu: h('p', {}, `Prix actuel : ${actuel ? formaterMontant(actuel, devise) : 'non défini'}. Les ventes déjà enregistrées ne changent pas.`),
    champs: [champ({ libelle: 'Nouveau prix', nom: 'prix', inputmode: 'decimal' })],
    bouton: 'Appliquer ce prix',
    envoyer: (v) => outils.appeler('definir_prix', { p_product_id: produit.id, p_unit: unite, p_currency: devise, p_amount: lireMontant(v.prix, devise) }),
  });
  if (fait) await outils.recharger('Nouveau prix appliqué.');
}

export async function afficher(outils) {
  const { client, lire } = outils;
  const lireHistorique = (debut, nombre) => lire(client.from('price_history')
    .select('id, product_id, unit, currency, amount::text, valid_from, products(name), profiles(full_name)')
    .order('id', { ascending: false }).range(debut, debut + nombre - 1));
  const produits = await lire(client.from('products').select('id, name, bottles_per_pack, active').order('name'));
  // Prix en vigueur : la ligne la plus récente de chaque tarif.
  const actuels = new Map(await Promise.all(produits.flatMap((p) => TARIFS.map(async ([unite, devise]) => {
    const [ligne] = await lire(client.from('price_history').select('amount::text').eq('product_id', p.id).eq('unit', unite)
      .eq('currency', devise).order('id', { ascending: false }).limit(1));
    return [`${p.id} ${unite} ${devise}`, ligne?.amount];
  }))));
  const historique = await listePaginee({
    titre: 'Historique des prix', vide: 'Aucun prix enregistré.', charger: lireHistorique,
    colonnes: [
      { titre: 'Depuis le', valeur: (l) => formaterDate(l.valid_from) },
      { titre: 'Produit', valeur: (l) => l.products.name },
      { titre: 'Unité', valeur: (l) => UNITES[l.unit] },
      { titre: 'Par', valeur: (l) => l.profiles?.full_name ?? 'Prix de départ' },
      { titre: 'Prix', nombre: true, valeur: (l) => formaterMontant(l.amount, l.currency) },
    ],
  });
  return h('div', {},
    h('div', { class: 'entete-page' }, h('h1', {}, 'Produits et prix'), bouton('Nouveau produit', () => modifierProduit(outils))),
    produits.map((p) => h('div', {},
      tableau({
        titre: `${p.name} — paquet de ${p.bottles_per_pack} bouteilles`, vide: '',
        lignes: TARIFS.map(([unite, devise]) => ({ unite, devise, prix: actuels.get(`${p.id} ${unite} ${devise}`) })),
        colonnes: [
          { titre: 'Unité', valeur: (t) => UNITES[t.unite] },
          { titre: 'Devise', valeur: (t) => (t.devise === 'CDF' ? 'FC' : t.devise) },
          { titre: 'Prix', nombre: true, valeur: (t) => (t.prix ? formaterMontant(t.prix, t.devise) : etiquette('alerte', 'Non défini')) },
          { titre: 'Action', valeur: (t) => bouton('Modifier', () => modifierPrix(outils, p, t.unite, t.devise, t.prix), 'petit') },
        ],
        pied: h('div', { class: 'actions' }, bouton('Modifier la fiche', () => modifierProduit(outils, p), 'petit'), !p.active && etiquette('neutre', 'Désactivé')),
      }))),
    historique);
}
