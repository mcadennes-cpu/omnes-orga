-- =============================================================================
-- 6bis-1 - Table cabinet_notes (notes avec liens cliquables, Cabinet pratique)
-- =============================================================================
--
-- OBJECTIF :
--
--   Ajouter un 3e type d'element dans Cabinet pratique, a cote des dossiers
--   et des fichiers : la NOTE (titre + texte libre). Dans l'appli, les
--   adresses web du texte deviennent des liens cliquables, y compris sur
--   iPhone en appli installee, ce que les liens d'un PDF ne permettent pas
--   (apercu iOS, essais du 17/12/2026).
--
--   Table a part plutot que colonnes dans cabinet_fichiers : un fichier est
--   lie au Storage (taille, mime_type obligatoires, blob a supprimer). Une
--   note n'a rien de tout ca ; la separer ne touche a rien de l'existant.
--
--   Droits identiques a cabinet_fichiers (6B-2 + chantier D) :
--     - lecture : tout utilisateur authentifie avec un profil ;
--     - ecriture : super_admin et associe_gerant ;
--     - policy RESTRICTIVE exiger_compte_actif (est_actif()) : un compte
--       desactive ne lit ni n'ecrit rien.
--
--   dossier_id : NULL = note a la racine. ON DELETE RESTRICT comme les
--   fichiers : un dossier qui contient une note ne peut pas etre supprime.
--   auteur_id : ON DELETE SET NULL, comme partout dans le module.
--
-- POUR ANNULER :
--
--   drop table if exists public.cabinet_notes;
--
-- IDEMPOTENCE : le script peut etre rejoue sans erreur.
--
-- =============================================================================

create table if not exists public.cabinet_notes (
  id          uuid primary key default gen_random_uuid(),
  dossier_id  uuid references public.cabinet_dossiers(id) on delete restrict,
  titre       text not null
              check (length(trim(titre)) > 0 and length(titre) <= 200),
  contenu     text not null default ''
              check (length(contenu) <= 20000),
  auteur_id   uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists cabinet_notes_dossier_id_idx
  on public.cabinet_notes (dossier_id);

drop trigger if exists cabinet_notes_set_updated_at on public.cabinet_notes;
create trigger cabinet_notes_set_updated_at
  before update on public.cabinet_notes
  for each row
  execute function public.set_updated_at();

alter table public.cabinet_notes enable row level security;

drop policy if exists "cabinet_notes_select" on public.cabinet_notes;
create policy "cabinet_notes_select"
on public.cabinet_notes for select
to authenticated
using (
  exists (select 1 from public.profiles where id = auth.uid())
);

drop policy if exists "cabinet_notes_insert" on public.cabinet_notes;
create policy "cabinet_notes_insert"
on public.cabinet_notes for insert
to authenticated
with check (
  auteur_id = auth.uid()
  and exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role in ('super_admin', 'associe_gerant')
  )
);

drop policy if exists "cabinet_notes_update" on public.cabinet_notes;
create policy "cabinet_notes_update"
on public.cabinet_notes for update
to authenticated
using (
  exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role in ('super_admin', 'associe_gerant')
  )
)
with check (
  exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role in ('super_admin', 'associe_gerant')
  )
);

drop policy if exists "cabinet_notes_delete" on public.cabinet_notes;
create policy "cabinet_notes_delete"
on public.cabinet_notes for delete
to authenticated
using (
  exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role in ('super_admin', 'associe_gerant')
  )
);

drop policy if exists "exiger_compte_actif" on public.cabinet_notes;
create policy "exiger_compte_actif"
on public.cabinet_notes as restrictive for all
to authenticated
using (public.est_actif())
with check (public.est_actif());

-- Verification : policies de la table (5 attendues : 4 + la restrictive)
select policyname, permissive, cmd
from pg_policies
where schemaname = 'public' and tablename = 'cabinet_notes'
order by policyname;
