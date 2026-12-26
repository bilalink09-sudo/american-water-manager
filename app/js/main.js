import { chargerConfig, ErreurConfiguration } from './core/config.js';
import { serveurJoignable } from './core/supabase.js';
import { journaliserErreur } from './core/journal.js';

const etat = document.querySelector('#etat');

function afficher(message, niveau) {
  etat.textContent = message;
  etat.dataset.etat = niveau;
}

try {
  const config = await chargerConfig();
  if (config.environnement === 'test') {
    const bandeau = document.querySelector('#environnement');
    bandeau.textContent = 'Environnement de test : aucune donnée réelle.';
    bandeau.hidden = false;
  }
  if (await serveurJoignable(config)) afficher('Connexion au serveur établie.', 'succes');
  else afficher('Le serveur ne répond pas. Vérifiez la connexion Internet.', 'erreur');
} catch (erreur) {
  journaliserErreur('demarrage', erreur);
  afficher(
    erreur instanceof ErreurConfiguration ? erreur.message : "L'application n'a pas pu démarrer.",
    'erreur',
  );
}
