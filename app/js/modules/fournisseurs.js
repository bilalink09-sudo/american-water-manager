import { bouton, champ, confirmer, etiquette, tableau } from '../ui/composants.js';
import { h } from '../ui/dom.js';

async function modifier(outils, fournisseur) {
  const id = fournisseur?.id ?? crypto.randomUUID(); // fixé avant l'envoi : un nouvel essai ne crée pas de doublon
  const fait = await confirmer({
    titre: fournisseur ? 'Modifier le fournisseur' : 'Nouveau fournisseur',
    champs: [
      champ({ libelle: 'Nom', nom: 'nom', minlength: 2, valeur: fournisseur?.name }),
      champ({ libelle: 'Téléphone', nom: 'telephone', type: 'tel', facultatif: true, valeur: fournisseur?.phone }),
      champ({ libelle: 'Observation', nom: 'note', facultatif: true, valeur: fournisseur?.notes }),
      fournisseur && champ({ libelle: 'État', nom: 'actif', options: [['oui', 'Actif'], ['non', 'Désactivé']], valeur: fournisseur.active ? 'oui' : 'non' }),
    ],
    bouton: 'Enregistrer',
    envoyer: (v) => outils.appeler('enregistrer_fournisseur', { p_id: id, p_name: v.nom, p_phone: v.telephone, p_notes: v.note, p_active: v.actif !== 'non' }),
  });
  if (fait) await outils.recharger('Fournisseur enregistré.');
}

export async function afficher(outils) {
  const lignes = await outils.lire(outils.client.from('suppliers').select('id, name, phone, notes, active').order('name'));
  return h('div', {},
    h('div', { class: 'entete-page' }, h('h1', {}, 'Fournisseurs'), bouton('Nouveau fournisseur', () => modifier(outils))),
    tableau({
      titre: 'Liste', vide: 'Aucun fournisseur enregistré.', lignes,
      colonnes: [
        { titre: 'Nom', valeur: (f) => f.name },
        { titre: 'Téléphone', valeur: (f) => f.phone ?? '—' },
        { titre: 'Observation', valeur: (f) => f.notes ?? '—' },
        { titre: 'État', valeur: (f) => (f.active ? etiquette('succes', 'Actif') : etiquette('neutre', 'Désactivé')) },
        { titre: 'Action', valeur: (f) => bouton('Modifier', () => modifier(outils, f), 'petit') },
      ],
    }));
}
