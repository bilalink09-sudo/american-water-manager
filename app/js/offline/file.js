// Ventes au comptant en attente d'envoi. Rien n'est définitif avant la réponse du serveur.
// États : attente → enregistree | refusee | ecartee.
import { journaliserErreur } from '../core/journal.js';
import { reseau } from './reseau.js';
import { ventes } from './stockage.js';

const RYTHME = 30_000;
const VIE_TERMINEES = 864e5; // une vente envoyée reste visible un jour, pour retrouver son reçu définitif
const aEnvoyer = (v) => v.etat === 'attente' || v.etat === 'refusee';

/** `appeler(fonction, arguments)` joint le serveur ; `utilisateur()` renvoie l'identifiant connecté. */
export function creerFile({ appeler, utilisateur }) {
  const abonnes = new Set();
  let enCours = null;
  let envoi = false;
  const prevenir = async () => {
    const etat = await file.resumer().catch(() => null);
    for (const action of abonnes) action(etat);
  };

  async function envoyerTout() {
    const moi = utilisateur();
    if (!moi) return;
    const liste = (await ventes.toutes()).filter((v) => v.utilisateur === moi && aEnvoyer(v))
      .sort((a, b) => a.args.p_sold_at.localeCompare(b.args.p_sold_at));
    for (const v of liste) {
      let r;
      try {
        r = await appeler('synchroniser_vente', { p_cle: v.cle, ...v.args });
      } catch (erreur) {
        // Coupure, session ou compte : la file s'arrête et rien n'est perdu.
        if (['reseau', 'hors_ligne', 'session_expiree', 'acces_refuse'].includes(erreur.code)) return;
        if (erreur.code === 'inattendue') continue; // panne du serveur : nouvel essai plus tard
        r = { etat: 'refusee', message: erreur.message };
      }
      if (utilisateur() !== moi) return;
      await ventes.enregistrer({ ...v, etat: r.etat, message: r.message ?? null, reference: r.reference ?? null, id: r.id ?? null, traitee: Date.now() });
      await prevenir();
    }
  }

  const file = {
    /** Ventes de la personne connectée, la plus récente d'abord. */
    async miennes() {
      const moi = utilisateur();
      return (await ventes.toutes()).filter((v) => v.utilisateur === moi).sort((a, b) => b.args.p_sold_at.localeCompare(a.args.p_sold_at));
    },
    async resumer() {
      const liste = await file.miennes();
      return { envoi, attente: liste.filter((v) => v.etat === 'attente').length, refusees: liste.filter((v) => v.etat === 'refusee').length };
    },
    /** Noms et nombre de ventes en attente sur l'appareil, tous comptes confondus. */
    async parPersonne() {
      const noms = new Map();
      for (const v of (await ventes.toutes()).filter(aEnvoyer)) noms.set(v.nom, (noms.get(v.nom) ?? 0) + 1);
      return [...noms];
    },
    /** Garde la vente sur l'appareil ; échoue si elle n'a pas pu être écrite. */
    async ajouter({ cle, nom, args, affichage }) {
      const vente = { cle, utilisateur: utilisateur(), nom, etat: 'attente', args, affichage };
      await ventes.ajouter(vente);
      navigator.storage?.persist?.().catch(() => {}); // demande au navigateur de ne pas effacer ces données
      await prevenir();
      return vente;
    },
    /** Envoie tout ce qui attend. Un seul envoi à la fois, même avec plusieurs onglets. */
    synchroniser() {
      enCours ??= (async () => {
        try {
          if (reseau.horsLigne || !(await file.miennes()).some(aEnvoyer)) return;
          envoi = true;
          await prevenir();
          await (navigator.locks ? navigator.locks.request('awm-envoi', envoyerTout) : envoyerTout());
        } catch (erreur) {
          journaliserErreur('file.envoi', erreur);
        } finally {
          envoi = false;
          await prevenir();
        }
      })().finally(() => { enCours = null; }); // ici et non plus haut : un retour immédiat bloquerait la file
      return enCours;
    },
    surChangement(action) { abonnes.add(action); return () => abonnes.delete(action); },
    async demarrer() {
      try {
        for (const v of await ventes.toutes()) {
          if (!aEnvoyer(v) && Date.now() - v.traitee > VIE_TERMINEES) await ventes.retirer(v.cle);
        }
      } catch (erreur) { journaliserErreur('file.ouverture', erreur); }
      reseau.surChangement((coupe) => { if (!coupe) file.synchroniser(); });
      setInterval(async () => {
        if ((await file.resumer().catch(() => null))?.attente) file.synchroniser();
      }, RYTHME);
    },
  };
  return file;
}
