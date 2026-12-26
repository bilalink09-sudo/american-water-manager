import { withSupabase } from 'npm:@supabase/server@1'
import { creerCompte } from './logique.js'

export default {
  fetch: withSupabase({ auth: 'user' }, async (requete: Request, ctx) => {
    if (requete.method !== 'POST') return Response.json({ erreur: 'Méthode refusée.' }, { status: 405 })
    const demande = await requete.json().catch(() => null)
    const { statut, corps } = await creerCompte({ appelant: ctx.supabase, admin: ctx.supabaseAdmin, demande })
    return Response.json(corps, { status: statut })
  }),
}
