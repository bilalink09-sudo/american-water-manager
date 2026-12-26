-- À exécuter une seule fois par le propriétaire, dans l'éditeur SQL de Supabase.
-- 1. Authentication → Users → Add user : créer le compte avec un mot de passe fort.
-- 2. Remplacer l'adresse et le nom ci-dessous, puis exécuter.
-- Ne pas enregistrer la version remplie dans Git.
select private.creer_premier_super_admin('adresse@exemple.cd', 'Nom Complet');
