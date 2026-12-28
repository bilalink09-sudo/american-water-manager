// Caisses et prix partagés par les ventes, les remboursements et les achats.
import { formaterJour, formaterMontant, jourKinshasa } from '../core/formats.js';
import { bouton, confirmer, message } from '../ui/composants.js';
import { h } from '../ui/dom.js';

export const nomDevise = (devise) => (devise === 'CDF' ? 'FC' : devise);
export const nomCaisse = (c) => `${c.profiles?.full_name ? `Caisse de ${c.profiles.full_name}` : 'Caisse principale'} (${formaterMontant(c.balance, c.currency)})`;

/** Caisses utilisables par un responsable : les principales et celles qui sont ouvertes. */
export async function chargerCaisses({ client, lire }) {
  const caisses = await lire(client.from('cash_accounts')
    .select('id, user_id, currency, balance::text, profiles(full_name), cash_sessions(status)').eq('cash_sessions.status', 'open'));
  return caisses.filter((c) => !c.user_id || c.cash_sessions.length > 0)
    .sort((a, b) => Number(Boolean(a.user_id)) - Number(Boolean(b.user_id)) || a.currency.localeCompare(b.currency));
}

/** Prix en vigueur : « produit unité devise » → montant, absent si non défini. */
export async function tarifsActuels({ client, lire }, produits) {
  const tarifs = produits.flatMap((p) => ['pack', 'bottle'].flatMap((unite) => ['CDF', 'USD'].map((devise) => [p.id, unite, devise])));
  const prix = await Promise.all(tarifs.map(([id, unite, devise]) => lire(client.from('price_history').select('amount::text')
    .eq('product_id', id).eq('unit', unite).eq('currency', devise).order('id', { ascending: false }).limit(1))));
  return new Map(tarifs.map((t, i) => [t.join(' '), prix[i][0]?.amount]).filter(([, montant]) => montant));
}

/** Suivi des caisses de l'utilisateur connecté, pour encaisser une vente ou un remboursement. */
export async function creerMaCaisse(outils) {
  const { client, lire, session } = outils;
  let comptes;
  const charger = async () => {
    comptes = await lire(client.from('cash_accounts').select('currency, balance::text, cash_sessions(status, business_date)')
      .eq('user_id', session.compte.id).neq('cash_sessions.status', 'closed'));
  };
  await charger();
  const compte = (devise) => comptes.find((c) => c.currency === devise);
  const etat = (devise) => compte(devise)?.cash_sessions[0]?.status;

  /** Raison qui empêche de travailler dans cette devise et que l'ouverture ne résout pas. */
  function blocage(devise) {
    const jour = jourKinshasa();
    const retard = comptes.flatMap((c) => c.cash_sessions).map((s) => s.business_date).filter((d) => d < jour).sort()[0];
    if (retard) return `Votre caisse du ${formaterJour(retard)} n’est pas clôturée : les ventes sont bloquées. Comptez-la dans la page Caisse, puis faites-la valider par un responsable.`;
    if (etat(devise) === 'counted') return `Votre caisse ${nomDevise(devise)} est comptée et attend la validation d’un responsable.`;
    return null;
  }

  /** Propose l'ouverture si nécessaire. Renvoie true si l'argent peut être encaissé. */
  async function exiger(devise) {
    const raison = blocage(devise);
    if (raison) throw new Error(raison);
    if (etat(devise) === 'open') return true;
    if (outils.reseau.horsLigne) throw new Error(`Votre caisse ${nomDevise(devise)} n’a pas été ouverte aujourd’hui. L’ouverture exige une connexion.`);
    const solde = compte(devise)?.balance ?? '0';
    const fait = await confirmer({
      titre: `Ouvrir votre caisse ${nomDevise(devise)} ?`,
      contenu: h('p', {}, 'Elle doit contenir ', h('strong', {}, formaterMontant(solde, devise)), ' au départ. Comptez avant d’ouvrir ; en cas de différence, prévenez un responsable.'),
      bouton: 'Ouvrir ma caisse',
      envoyer: () => outils.appeler('ouvrir_caisse', { p_currency: devise }),
    });
    if (fait) await charger();
    return fait;
  }

  return {
    blocage, exiger,
    /** Rappel affiché au-dessus d'une saisie. */
    rappel(devise, apresOuverture) {
      const raison = blocage(devise);
      if (raison) return message('alerte', raison);
      if (etat(devise) === 'open') return h('p', { class: 'aide' }, `Votre caisse ${nomDevise(devise)} est ouverte.`);
      return message('info', h('p', {}, `Votre caisse ${nomDevise(devise)} n’est pas encore ouverte aujourd’hui.`),
        bouton('Ouvrir ma caisse', () => exiger(devise).then(apresOuverture, apresOuverture), 'petit'));
    },
  };
}
