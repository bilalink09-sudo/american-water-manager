// Service Worker : garde les fichiers de l'application sur l'appareil.
import { journaliserErreur } from '../core/journal.js';
import { bouton, message } from '../ui/composants.js';

/** Une nouvelle version n'est appliquée qu'à la demande : jamais au milieu d'une vente. */
export async function installerApplication() {
  if (!('serviceWorker' in navigator)) return;
  let demandee = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (demandee) location.reload(); });
  const proposer = (travailleur) => {
    if (document.querySelector('.nouvelle-version')) return;
    const avis = message('info', 'Une nouvelle version de l’application est prête. ',
      bouton('Mettre à jour', () => { demandee = true; travailleur.postMessage('appliquer'); }, 'petit'));
    avis.classList.add('nouvelle-version');
    document.body.append(avis);
  };
  try {
    const inscription = await navigator.serviceWorker.register('sw.js');
    const suivre = (travailleur) => travailleur?.addEventListener('statechange', () => {
      if (travailleur.state === 'installed' && navigator.serviceWorker.controller) proposer(travailleur);
    });
    if (inscription.waiting && navigator.serviceWorker.controller) proposer(inscription.waiting);
    suivre(inscription.installing);
    inscription.addEventListener('updatefound', () => suivre(inscription.installing));
    setInterval(() => inscription.update().catch(() => {}), 36e5); // un appareil reste souvent ouvert toute la journée
  } catch (erreur) { journaliserErreur('installation', erreur); }
}
