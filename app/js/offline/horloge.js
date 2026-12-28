// Une vente hors connexion porte l'heure de l'appareil, corrigée du dernier écart connu avec le serveur.
const CLE = 'awm.decalage-horloge';

/** Un écart de moins d'une minute vient de la transmission : il est ignoré. */
export function retenirHeure(heureServeur) {
  const ecart = Date.parse(heureServeur) - Date.now();
  if (!Number.isFinite(ecart)) return;
  try { localStorage.setItem(CLE, String(Math.abs(ecart) < 60_000 ? 0 : ecart)); } catch { /* heure de l'appareil */ }
}

export function heureCorrigee() {
  let ecart = 0;
  try { ecart = Number(localStorage.getItem(CLE)) || 0; } catch { /* heure de l'appareil */ }
  return new Date(Date.now() + ecart);
}
