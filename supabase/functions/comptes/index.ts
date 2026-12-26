import { withSupabase } from 'npm:@supabase/server@1'
import { traiter } from './logique.js'

export default {
  fetch: withSupabase({ auth: 'user' }, async (requete: Request, ctx) => {
    if (requete.method !== 'POST') return Response.json({ erreur: 'Méthode refusée.' }, { status: 405 })
    const demande = await requete.json().catch(() => null)
    const { statut, corps } = await traiter({ appelant: ctx.supabase, admin: ctx.supabaseAdmin, demande })
    // La réponse contient un mot de passe provisoire : ne jamais la mettre en cache.
    return Response.json(corps, { status: statut, headers: { 'cache-control': 'no-store' } })
  }),
}
