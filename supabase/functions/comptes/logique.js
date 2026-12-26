// Création de comptes et mots de passe provisoires. La clé secrète agit sur le
// service de connexion ; PostgreSQL décide des droits, avec l'identité de l'appelant.

const LETTRES = 'abcdefghjkmnpqrstuvwxyz'; // sans i, l, o : faciles à confondre
const CHIFFRES = '23456789';

/** Mot de passe provisoire lisible, ex. « kbtw-4729-hxrm » (environ 47 bits). */
export function genererMotDePasse() {
  const tirer = (alphabet, n) => {
    let texte = '';
    const limite = 256 - (256 % alphabet.length); // évite de favoriser certains caractères
    while (texte.length < n) {
      const [octet] = crypto.getRandomValues(new Uint8Array(1));
      if (octet < limite) texte += alphabet[octet % alphabet.length];
    }
    return texte;
  };
  return `${tirer(LETTRES, 4)}-${tirer(CHIFFRES, 4)}-${tirer(LETTRES, 4)}`;
}

const refus = (statut, message) => ({ statut, corps: { erreur: message } });

async function creer({ appelant, admin, demande: { nom, email, role } }) {
  if (typeof nom !== 'string' || nom.trim().length < 2) return refus(400, 'Nom invalide.');
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return refus(400, 'Adresse e-mail invalide.');

  // Contrôle des droits avant tout usage de la clé secrète.
  const droit = await appelant.rpc('verifier_creation_compte', { p_role: role });
  if (droit.error) return refus(403, droit.error.message);

  const motDePasse = genererMotDePasse();
  const { data, error } = await admin.auth.admin.createUser({ email: email.trim(), password: motDePasse, email_confirm: true });
  if (error) return refus(400, error.code === 'email_exists' ? 'Cette adresse est déjà utilisée.' : 'Création du compte refusée.');

  const profil = await appelant.rpc('creer_profil', { p_user_id: data.user.id, p_full_name: nom, p_role: role });
  if (profil.error) {
    // Sans profil le compte n'a aucun droit, mais il bloquerait l'adresse.
    const { error: echec } = await admin.auth.admin.deleteUser(data.user.id);
    if (echec) console.error('comptes : compte sans profil à supprimer', data.user.id);
    return refus(400, profil.error.message);
  }
  return { statut: 201, corps: { id: data.user.id, motDePasse } };
}

async function reinitialiser({ appelant, admin, demande: { id } }) {
  const debut = await appelant.rpc('commencer_reinitialisation', { p_user_id: id });
  if (debut.error) return refus(403, debut.error.message);

  // Le changement ferme aussi les sessions ouvertes de cette personne.
  const motDePasse = genererMotDePasse();
  const { error } = await admin.auth.admin.updateUserById(id, { password: motDePasse });
  const fin = error ? null : await appelant.rpc('terminer_reinitialisation', { p_user_id: id });
  if (error || fin.error) return refus(500, 'Réinitialisation inachevée : le compte reste bloqué. Recommencez.');
  return { statut: 200, corps: { id, motDePasse } };
}

/**
 * @param appelant client Supabase portant le jeton du responsable (soumis à la RLS)
 * @param admin    client Supabase portant la clé secrète
 */
export function traiter({ appelant, admin, demande }) {
  if (demande?.action === 'creer') return creer({ appelant, admin, demande });
  if (demande?.action === 'reinitialiser') return reinitialiser({ appelant, admin, demande });
  return refus(400, 'Demande invalide.');
}
