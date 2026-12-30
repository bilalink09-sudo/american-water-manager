// Fiche client (création, modification) et choix d'un client pendant une vente.
import { formaterMontant } from '../core/formats.js';
import { bouton, champ, confirmer, etiquette, message, ouvrirFenetre } from '../ui/composants.js';
import { h } from '../ui/dom.js';

/** { CDF: '10000.00' } → « 10 000 FC ». Chaque devise reste séparée. */
export const texteDettes = (dettes) => ['CDF', 'USD'].filter((d) => dettes[d]).map((d) => formaterMontant(dettes[d], d)).join(' et ');

/** Crée ou modifie une fiche. `apres(id)` complète l'enregistrement. Renvoie { id, nom } ou null si abandonné. */
export async function modifierClient(outils, client, nomPropose, apres) {
  const id = client?.id ?? crypto.randomUUID(); // fixé avant l'envoi : un nouvel essai ne crée pas de doublon
  let nom;
  const fait = await confirmer({
    titre: client ? 'Modifier le client' : 'Nouveau client',
    champs: [
      champ({ libelle: 'Nom du client', nom: 'nom', minlength: 2, valeur: client?.nom ?? nomPropose }),
      champ({ libelle: 'Téléphone', nom: 'telephone', type: 'tel', facultatif: true, valeur: client?.telephone }),
      champ({ libelle: 'Adresse', nom: 'adresse', facultatif: true, valeur: client?.adresse }),
      champ({ libelle: 'Observation', nom: 'note', facultatif: true, valeur: client?.notes }),
      client && champ({ libelle: 'État', nom: 'actif', options: [['oui', 'Actif'], ['non', 'Désactivé']], valeur: client.actif ? 'oui' : 'non' }),
    ],
    bouton: 'Enregistrer',
    envoyer: async (v) => {
      nom = v.nom.trim();
      if (nom.length < 2) throw new Error('Indiquez le nom du client.');
      await outils.appeler('enregistrer_client', { p_id: id, p_name: nom, p_phone: v.telephone, p_address: v.adresse, p_notes: v.note, p_active: v.actif !== 'non' });
      await apres?.(id);
    },
  });
  return fait ? { id, nom, dettes: {} } : null;
}

/** Champ de recherche : attend une pause dans la frappe et ignore les réponses tardives. */
export function champRecherche({ libelle, chercher, zone }) {
  let numero = 0;
  let minuterie;
  const element = champ({ libelle, nom: 'recherche', type: 'search', facultatif: true });
  const saisie = element.querySelector('input');
  const lancer = async () => {
    const mien = numero += 1;
    try {
      const resultat = await chercher(saisie.value);
      if (mien === numero) zone.replaceChildren(resultat);
    } catch (erreur) {
      if (mien === numero) zone.replaceChildren(message('erreur', erreur.message));
    }
  };
  saisie.addEventListener('input', () => { clearTimeout(minuterie); minuterie = setTimeout(lancer, 250); });
  return { element, lancer, valeur: () => saisie.value.trim() };
}

/** Recherche un client actif ou en crée un. Renvoie { id, nom, dettes } ou null. */
export async function choisirClient(outils) {
  let choix = null;
  const zone = h('div', { class: 'choix', 'aria-live': 'polite' });
  const fenetre = ouvrirFenetre('Choisir un client');
  const recherche = champRecherche({
    libelle: 'Nom ou téléphone', zone,
    chercher: async (texte) => {
      const clients = (await outils.appeler('lister_clients', { p_recherche: texte, p_nombre: 20 })).filter((c) => c.actif);
      if (clients.length === 0) return h('p', { class: 'aide' }, 'Aucun client trouvé.');
      return h('div', {}, clients.map((c) => h('button', { type: 'button', class: 'ligne-choix', onclick: () => { choix = c; fenetre.element.close(); } },
        h('span', {}, c.nom, c.telephone && h('small', {}, ` ${c.telephone}`)),
        texteDettes(c.dettes) && etiquette(c.en_retard ? 'erreur' : 'alerte', `Doit ${texteDettes(c.dettes)}`))),
      clients.length === 20 && h('p', { class: 'aide' }, 'Précisez la recherche pour voir d’autres clients.'));
    },
  });
  fenetre.element.append(recherche.element, zone,
    bouton('Nouveau client', async () => {
      const nouveau = await modifierClient(outils, null, recherche.valeur());
      if (nouveau) { choix = nouveau; fenetre.element.close(); }
    }, 'large'),
    bouton('Fermer', () => fenetre.element.close(), 'large'));
  recherche.lancer();
  await fenetre.fermee;
  return choix;
}
