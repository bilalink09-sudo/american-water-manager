// Création d'un compte par un responsable. La clé secrète crée le compte de
// connexion ; PostgreSQL décide des droits, avec l'identité de l'appelant.

const refus = (statut, message) => ({ statut, corps: { erreur: message } });

/**
 * @param appelant client Supabase portant le jeton du responsable (soumis à la RLS)
 * @param admin    client Supabase portant la clé secrète
 */
export async function creerCompte({ appelant, admin, demande }) {
  const { nom, email, motDePasse, role } = demande ?? {};
  if (typeof nom !== 'string' || nom.trim().length < 2) return refus(400, 'Nom invalide.');
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return refus(400, 'Adresse e-mail invalide.');
  if (typeof motDePasse !== 'string' || motDePasse.length < 10) return refus(400, 'Mot de passe : 10 caractères au minimum.');

  // Contrôle des droits avant tout usage de la clé secrète.
  const droit = await appelant.rpc('verifier_creation_compte', { p_role: role });
  if (droit.error) return refus(403, droit.error.message);

  const { data, error } = await admin.auth.admin.createUser({ email, password: motDePasse, email_confirm: true });
  if (error) return refus(400, error.code === 'email_exists' ? 'Cette adresse est déjà utilisée.' : 'Création du compte refusée.');

  const profil = await appelant.rpc('creer_profil', { p_user_id: data.user.id, p_full_name: nom, p_role: role });
  if (profil.error) {
    // Sans profil le compte n'a aucun droit, mais il bloquerait l'adresse.
    const { error: echec } = await admin.auth.admin.deleteUser(data.user.id);
    if (echec) console.error('creer-compte : compte sans profil à supprimer', data.user.id);
    return refus(400, profil.error.message);
  }
  return { statut: 201, corps: { id: data.user.id } };
}
