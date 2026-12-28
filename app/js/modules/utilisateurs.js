import { bouton, champ, confirmer, etiquette, message, tableau } from '../ui/composants.js';
import { h } from '../ui/dom.js';

const ROLES = { super_admin: 'Super administrateur', admin: 'Administrateur', seller: 'Vendeur' };

/** Montre le mot de passe provisoire une seule fois ; il n'est conservé nulle part. */
const montrerMotDePasse = (nom, motDePasse) => new Promise((ok) => {
  const fenetre = h('dialog', { 'aria-label': 'Mot de passe provisoire', onclose: () => { fenetre.remove(); ok(); },
    oncancel: (e) => e.preventDefault() }, // la touche Échap ne doit pas le faire disparaître par erreur
  h('h2', {}, `Mot de passe provisoire de ${nom}`),
  h('p', { class: 'secret' }, motDePasse),
  message('alerte', 'Notez-le maintenant : il ne sera plus affiché. Transmettez-le en personne ; il devra être changé à la première connexion.'),
  bouton('C’est noté', () => fenetre.close(), 'principal'));
  document.body.append(fenetre);
  fenetre.showModal();
});

async function creer(outils) {
  const roles = outils.session.compte.role === 'super_admin' ? ['seller', 'admin', 'super_admin'] : ['seller'];
  let resultat;
  const fait = await confirmer({
    titre: 'Nouvel utilisateur',
    champs: [
      champ({ libelle: 'Nom complet', nom: 'nom', minlength: 2 }),
      champ({ libelle: 'Adresse e-mail', nom: 'email', type: 'email', aide: 'Elle servira à se connecter.' }),
      champ({ libelle: 'Rôle', nom: 'role', options: roles.map((r) => [r, ROLES[r]]) }),
    ],
    bouton: 'Créer le compte',
    envoyer: async (v) => { resultat = { ...await outils.gererComptes({ action: 'creer', ...v }), nom: v.nom }; },
  });
  if (!fait) return;
  await montrerMotDePasse(resultat.nom, resultat.motDePasse);
  await outils.recharger('Compte créé.');
}

async function modifier(outils, u) {
  const choixRole = outils.session.compte.role === 'super_admin' && u.id !== outils.session.compte.id;
  const fait = await confirmer({
    titre: `Modifier ${u.full_name}`,
    contenu: choixRole && h('p', {}, 'Un changement de rôle s’applique immédiatement. Un administrateur voit toutes les ventes, les caisses et les coûts ; un super administrateur a tous les droits.'),
    champs: [champ({ libelle: 'Nom complet', nom: 'nom', minlength: 2, valeur: u.full_name }),
      choixRole && champ({ libelle: 'Rôle', nom: 'role', options: ['seller', 'admin', 'super_admin'].map((r) => [r, ROLES[r]]), valeur: u.role })],
    bouton: 'Enregistrer',
    envoyer: (v) => {
      if (v.nom.trim().length < 2) throw new Error('Indiquez le nom complet.');
      return outils.appeler('modifier_compte', { p_user_id: u.id, p_full_name: v.nom.trim(), p_role: v.role ?? u.role, p_active: u.active });
    },
  });
  if (fait) await outils.recharger('Compte modifié.');
}

async function reinitialiser(outils, u) {
  let motDePasse;
  const fait = await confirmer({
    titre: `Nouveau mot de passe pour ${u.full_name} ?`,
    contenu: h('p', {}, 'Son mot de passe actuel cessera de fonctionner immédiatement.'),
    bouton: 'Créer un mot de passe provisoire',
    envoyer: async () => { ({ motDePasse } = await outils.gererComptes({ action: 'reinitialiser', id: u.id })); },
  });
  if (!fait) return;
  await montrerMotDePasse(u.full_name, motDePasse);
  await outils.recharger();
}

async function basculer(outils, u) {
  const fait = await confirmer({
    titre: `${u.active ? 'Désactiver' : 'Réactiver'} le compte de ${u.full_name} ?`,
    contenu: h('p', {}, u.active ? 'Cette personne n’aura plus aucun accès. Ses opérations restent dans l’historique.' : 'Cette personne retrouvera ses accès.'),
    bouton: u.active ? 'Désactiver' : 'Réactiver',
    envoyer: () => outils.appeler('modifier_compte', { p_user_id: u.id, p_full_name: u.full_name, p_role: u.role, p_active: !u.active }),
  });
  if (fait) await outils.recharger(u.active ? 'Compte désactivé.' : 'Compte réactivé.');
}

export async function afficher(outils) {
  const moi = outils.session.compte;
  const lignes = await outils.lire(outils.client.from('profiles').select('id, full_name, role, active, must_change_password').order('full_name'));
  const modifiable = (u) => u.id !== moi.id && (moi.role === 'super_admin' || u.role === 'seller');
  return h('div', {},
    h('div', { class: 'entete-page' }, h('h1', {}, 'Utilisateurs'), bouton('Nouvel utilisateur', () => creer(outils))),
    tableau({
      titre: 'Comptes', vide: '', lignes,
      colonnes: [
        { titre: 'Nom', valeur: (u) => u.full_name },
        { titre: 'Rôle', valeur: (u) => ROLES[u.role] },
        { titre: 'État', valeur: (u) => (!u.active ? etiquette('neutre', 'Désactivé')
          : u.must_change_password ? etiquette('alerte', 'Mot de passe provisoire') : etiquette('succes', 'Actif')) },
        { titre: 'Actions', valeur: (u) => (modifiable(u) || u.id === moi.id ? h('div', { class: 'actions' },
          (moi.role === 'super_admin' || u.role === 'seller') && bouton('Modifier', () => modifier(outils, u), 'petit'),
          moi.role === 'super_admin' && h('a', { class: 'bouton petit', href: `#/audit/${u.id}` }, 'Historique'),
          modifiable(u) && u.active && bouton('Mot de passe', () => reinitialiser(outils, u), 'petit'),
          modifiable(u) && bouton(u.active ? 'Désactiver' : 'Réactiver', () => basculer(outils, u), 'petit')) : '—') },
      ],
    }));
}
