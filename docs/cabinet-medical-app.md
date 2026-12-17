# Cabinet médical — Application collaborative
> Fichier de référence projet · À fournir à Claude Code en début de session

---

## Contexte

Application **PWA** (Progressive Web App) pour un cabinet médical regroupant **9 associés** et **~20 remplaçants**.
Elle centralise en un seul outil : annuaire, documents partagés, tableaux de décisions et messagerie.

Un sous-groupe d'associés fait partie d'une **Société d'Intendance Médicale (SIM)** et dispose d'un espace dédié et cloisonné au sein de la même application.

L'usage est **principalement mobile** — l'interface doit être pensée mobile-first, installable sur l'écran d'accueil iOS et Android, avec notifications push.

---

## Format de distribution : PWA

L'application est distribuée comme une **Progressive Web App** : pas de publication App Store ou Play Store. Les utilisateurs y accèdent via une URL et l'installent sur leur téléphone via "Ajouter à l'écran d'accueil".

### Avantages
- Pas de validation App Store / Play Store
- Mises à jour instantanées pour tous les utilisateurs
- Code unique pour iOS, Android, desktop
- Coût d'hébergement minimal (Vercel gratuit)

### Contraintes spécifiques iOS (à connaître)
- L'utilisateur **doit** ouvrir l'URL dans **Safari** (pas Chrome) puis faire "Partager → Sur l'écran d'accueil"
- Les notifications push iOS ne fonctionnent **que** si l'application a été ajoutée à l'écran d'accueil (depuis iOS 16.4)
- Une page d'aide d'installation avec captures d'écran sera fournie aux utilisateurs

### Sur Android
- Installation fluide depuis Chrome (bandeau "Installer l'application")
- Notifications push natives, comportement proche d'une app native

### Composants techniques PWA
Tout est en place depuis l'étape 12 (cf. plan de développement pour les détails).
- `manifest.webmanifest` généré par `vite-plugin-pwa` à partir de la config dans `vite.config.js` (nom, icônes, couleurs DS, screenshots iOS/desktop, mode `standalone`, orientation portrait).
- Service worker Workbox en stratégie **shell uniquement** : précache du bundle JS/CSS/HTML + icônes + offline.html (18 entrées, ~900 ko). Pas de cache des requêtes Supabase. Runtime caching pour les polices Google (1 an).
- 5 icônes générées : `pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png`, `apple-touch-icon.png` (180×180), `favicon.ico`.
- Page `public/offline.html` autoporteuse comme fallback de secours.
- Bannière `OfflineBanner` (top, brique, icône WifiOff) montée dans `AppLayout`, déclenchée par le hook `useOnlineStatus`.
- Modale `InstallPromptModal` auto-affichée sur mobile non-installé (3 étapes iOS / bouton natif Android), montée dans `AppLayout`. Dismiss "Plus tard" persiste 7 jours dans `localStorage`.
- Page `/installer` permanente accessible depuis Profil, avec instructions adaptées à la plateforme détectée.

---

## Stack technique

| Couche | Outil |
|---|---|
| Frontend | React + Vite + Tailwind CSS |
| PWA | vite-plugin-pwa (manifest + service worker) |
| Backend / Auth | Supabase (auth, base de données, storage, realtime) |
| Notifications push | Firebase Cloud Messaging (FCM) |
| Email transactionnel | Resend (domaine vérifié `app.omnesmedecins.fr`, envoi via `noreply@app.omnesmedecins.fr`) — utilisé en API directe (création de médecin, étape 14D) et en SMTP custom configuré dans Supabase Auth (emails de reset password, étape 15A) |
| Hébergement | Vercel (HTTPS automatique, requis pour PWA) |
| Gestion de code | Git + GitHub |

---

## Les 4 rôles utilisateurs

| Rôle | Identifiant BDD | Description |
|---|---|---|
| Super administrateur | `super_admin` | Gère les comptes, les rôles, les paramètres globaux. Seul à pouvoir désactiver/réactiver un médecin. |
| Associé gérant | `associe_gerant` | Accès cabinet complet + accès espace SIM. Peut éditer toutes les fiches Trombinoscope (champs admin compris). |
| Associé | `associe` | Accès cabinet, pas d'accès SIM. Peut éditer **sa propre** fiche Trombinoscope (champs basiques uniquement). |
| Remplaçant | `remplacant` | Accès en lecture restreinte sur la plupart des modules. Peut éditer **sa propre** fiche Trombinoscope (champs basiques uniquement). Voit le Trombinoscope sans les champs internes (jours_disponibles, notes_internes). |

### Table `profiles` (Supabase)

```
id                  uuid      lié à auth.users (FK ON DELETE CASCADE)
nom                 text
prenom              text
role                enum      super_admin / associe_gerant / associe / remplacant
specialite          text      (optionnel)
photo_url           text      (optionnel, Supabase Storage)
telephone           text      (optionnel)
email               text      unique, lié à auth.users (non modifiable côté UI)
actif               boolean   pour activer/désactiver les comptes (soft delete)
fcm_token           text      token Firebase pour les notifications push
jours_disponibles   text      (optionnel, ajouté en 4B-1) — jours de présence au cabinet
notes_internes      text      (optionnel, ajouté en 4B-1) — notes libres à usage interne
created_at          timestamp
updated_at          timestamp
```

**RLS en place sur `profiles` (5 policies, étape 2C-2) :**
- `profiles_select_all_authenticated` : tous les utilisateurs authentifiés lisent toute la table (USING true). Le filtrage des champs sensibles (`jours_disponibles`, `notes_internes`) pour les remplaçants se fait **côté frontend** (approche pragmatique). Une migration vers une vue PostgreSQL est envisageable plus tard si on a besoin d'une sécurité forte.
- `profiles_insert_own` : un user peut INSERT uniquement sa propre ligne (id = auth.uid()).
- `profiles_update_own_safe_fields` : un user peut UPDATE sa propre ligne MAIS PAS `role` ni `actif` (subselect dans WITH CHECK).
- `profiles_update_super_admin` : super_admin peut UPDATE n'importe quelle ligne.
- `profiles_delete_super_admin` : super_admin seul peut DELETE (non utilisé en pratique car on a opté pour le soft delete).

Un trigger `on_auth_user_created` crée automatiquement la ligne `profiles` à chaque signup auth.

### Table `profiles_compta` (Supabase)

Table séparée pour les informations bancaires des médecins (étape 2C-1). Distincte de `profiles` pour permettre des RLS plus restrictives sur des données sensibles (RIB).

```
id                       uuid      FK profiles(id) (ON DELETE CASCADE)
iban                     text
bic                      text
nom_titulaire_compte     text
created_at               timestamp
updated_at               timestamp
```

**RLS en place (4 policies, étape 11A — refonte de l'étape 2C) :**
- `compta_select_reader` (SELECT) : super_admin / associe_gerant / associe via la fonction `can_read_compta()`. Le remplaçant ne lit aucune ligne, pas même la sienne.
- `compta_insert_super_admin` (INSERT) : super_admin uniquement via `is_super_admin()`.
- `compta_update_super_admin` (UPDATE) : super_admin uniquement.
- `compta_delete_super_admin` (DELETE) : super_admin uniquement.

Note d'historique : l'étape 2C avait initialement créé 7 policies sur un modèle « chacun gère sa propre ligne + les associés lisent ». Ce modèle a été abandonné en 11A : les remplaçants ne saisissent pas leur RIB eux-mêmes (le super_admin centralise la saisie), et ils ne doivent pas pouvoir lire les RIB. Les anciennes policies (jamais archivées en SQL) ont été supprimées et remplacées. Le SQL est désormais versionné dans `docs/sql/11A-1`.

**UI (étape 11)** — la gestion des informations bancaires se fait dans la fiche médecin du Trombinoscope (composant `MedecinCompta`, section « Coordonnées bancaires (RIB) »). Cf. module Trombinoscope, sous-section RIB.

---

## Page d'accueil après login

Grille de 8 icônes, adaptée mobile (3 colonnes). Chaque icône ouvre son module.
Toutes les icônes ont la **même taille** dans la grille — aucune icône n'est en pleine largeur ou mise en avant différemment des autres.
Les modules non accessibles selon le rôle sont **masqués** (pas affichés, pas grisés).

Depuis l'étape 18, chaque tuile de module (Discussion, Immobilier, Événements) peut porter une pastille indiquant le nombre de choses en attente pour l'utilisateur, et une section « En attente » sous la grille liste ces éléments (messages non lus, sondages à voter, sondages de présence) avec accès direct à la carte ou à l'événement concerné. Les deux sont alimentés par une seule fonction RPC `get_mon_activite()` via le hook `useMonActivite` (cf. plan de développement, étape 18).

| # | Module | Type |
|---|---|---|
| 1 | Trombinoscope | Cartes |
| 2 | Annuaire | Liste collaborative |
| 3 | Cabinet pratique | Drive |
| 4 | Discussion | Cartes + chat |
| 5 | Événements | Drive |
| 6 | Contrats (ex-SIM + Signatures, étape 25) | Drive + signatures |
| 7 | Immobilier | Cartes + chat |
| 8 | Codes d'accès | Liste collaborative (sensible) |

---

## Modules — détail

---

### 1. Trombinoscope

**Type :** Cartes (une carte par médecin du cabinet)

**Contenu d'une carte de la liste (`/trombinoscope`) — épuré depuis l'étape 16 bis :**
- Photo du médecin, agrandie (ou initiales sur fond canard si pas de photo)
- Nom, prénom, spécialité
- Téléphone cliquable (ouvre le composeur), placé à droite de l'avatar

Toutes les cartes de la liste ont la même hauteur. Les jours disponibles, les notes internes et l'email ne sont plus affichés dans la liste : ils sont réservés à la fiche détail.

**Contenu de la fiche détail (`/trombinoscope/:id`, vue lecture) :**
- Photo (108 px), nom, prénom, spécialité
- Téléphone (cliquable) et email, plus un bouton « Ajouter à mes contacts » (vCard, étape 16 bis)
- Jours disponibles (visible aux non-remplaçants uniquement)
- Notes internes (visibles aux non-remplaçants uniquement)
- Coordonnées bancaires (RIB), si le rôle l'autorise, avec un bouton « copier » par ligne (étape 16 bis)

**Droits :**
| Action | super_admin | associe_gerant | associe | remplacant |
|---|:---:|:---:|:---:|:---:|
| Voir le Trombinoscope (cartes) | ✓ | ✓ | ✓ | ✓ lecture restreinte |
| Voir jours_disponibles + notes_internes | ✓ | ✓ | ✓ | — |
| Modifier sa propre fiche (champs basiques) | ✓ | ✓ | ✓ | ✓ |
| Modifier la fiche d'un autre (champs basiques) | ✓ | ✓ | — | — |
| Modifier les champs admin (rôle, actif, notes_internes) | ✓ | ✓ | — | — |
| Désactiver / Réactiver un médecin | ✓ | — | — | — |

**Champs basiques** : nom, prénom, téléphone, spécialité, jours_disponibles.
**Champs admin** : role, actif, notes_internes.
**Email** : non modifiable côté UI (lié à l'auth Supabase).

Pas de chat dans ce module.

#### Permissions fines

La logique d'autorisation est centralisée dans [src/lib/permissions.js](../src/lib/permissions.js) :

- `canEditMedecin({ role, currentUserId, medecinId })` — true si super_admin OU associe_gerant OU si on édite sa propre fiche.
- `canEditPrivilegedFields(role)` — true uniquement pour super_admin et associe_gerant. Contrôle l'accès aux champs admin (rôle, actif, notes_internes) côté formulaire.
- `canToggleActif(role)` — true uniquement pour super_admin. Contrôle la visibilité du bouton "Désactiver / Réactiver".
- `canViewSensitiveFields(role)` — true sauf pour remplaçant. Contrôle l'affichage des jours et notes côté lecture.

Côté `MedecinDetail`, un filtrage `safeValues` est aussi appliqué avant l'`update` Supabase : un utilisateur sans privilège qui tenterait de pousser `role`/`actif`/`notes_internes` via DOM trafiqué verrait son payload nettoyé côté frontend (défense en profondeur, en plus de la RLS `profiles_update_own_safe_fields`).

#### Soft delete (désactivation / réactivation)

Pas de suppression physique de profils dans cette étape :
- Le bouton "Désactiver" passe `actif = false`. La fiche disparaît du Trombinoscope (le hook `useMedecins` filtre `actif = true`).
- Le hook `useMedecin(id)` ne filtre **pas** sur `actif` — la fiche reste accessible via URL directe `/trombinoscope/:id`, ce qui permet à un super_admin de réactiver le médecin (bouton "Réactiver" qui repasse `actif = true`).
- La confirmation avant désactivation/réactivation utilise le composant générique `ConfirmDialog` (variant `danger` pour désactiver, `primary` pour réactiver).

**Création d'un médecin depuis l'app (étape 14)** : le super_admin dispose d'un bouton "+ Nouveau médecin" en haut à droite du header sticky de `/trombinoscope` (rond canard 40×40, visible uniquement pour le super_admin via le helper `canCreateMedecin`). Le clic ouvre une modale bottom-sheet `CreateMedecinModal` (formulaire à 4 champs : email, prénom, nom, rôle avec `remplacant` par défaut + case à cocher "Envoyer aussi par email" décochée par défaut). À la soumission, le frontend appelle l'Edge Function `create-medecin` via `supabase.functions.invoke`. La fonction :
1. Vérifie l'authentification de l'appelant (lecture du header `Authorization` + `auth.getUser()` avec un client `ANON_KEY` propageant le JWT).
2. Vérifie via un client `SERVICE_ROLE_KEY` (bypass RLS) que le rôle de l'appelant est `super_admin` et que son compte est `actif`.
3. Valide les entrées (email regex, nom/prenom non vides, rôle dans la liste autorisée).
4. Vérifie que l'email n'existe pas déjà dans `profiles` (distingue `actif=true` → "déjà associé à un compte existant" / `actif=false` → "compte désactivé, réactivez-le depuis la fiche").
5. Génère un mot de passe temporaire de 12 caractères via `crypto.getRandomValues`, garantit 1 minuscule + 1 majuscule + 1 chiffre + 1 symbole, exclut les caractères ambigus (`0`, `O`, `l`, `1`, `I`), mélange via Fisher-Yates.
6. Crée l'AuthUser via `auth.admin.createUser` avec `email_confirm: true` (la confirmation email n'est pas utilisée dans cette app).
7. Le trigger `handle_new_user` insère automatiquement une ligne dans `profiles` avec valeurs par défaut (`role='remplacant'`, `nom=''`, `prenom=''`).
8. UPDATE `profiles` pour appliquer le `role`, `nom`, `prenom` réels. Si cet UPDATE échoue, rollback via `auth.admin.deleteUser` pour ne pas laisser un compte à moitié configuré.
9. Si `sendEmail === true`, envoie le mot de passe par email via Resend (envoi non-bloquant : un échec d'envoi n'annule pas la création).
10. Retourne `{ success, userId, email, tempPassword, emailSent, emailError? }`.

Une fois la création réussie, le frontend ouvre une seconde modale `MedecinCreatedModal` qui affiche l'email et le mot de passe sur un fond canard pastel (police mono, `select-all`), un bandeau ocre rappelant que le mot de passe ne sera plus affiché, deux boutons de copie ("mot de passe seul" et "email + mot de passe formatés"), et un bandeau vert olive "Email envoyé" ou ocre "Échec d'envoi" selon le retour. La fermeture par overlay ou Escape est volontairement désactivée : seul le bouton "Terminer" ferme la modale, et déclenche un `refetch()` du Trombinoscope.

Défense en profondeur : l'Edge Function vérifie le rôle de l'appelant côté serveur (la RLS Postgres ne suffit pas pour ces opérations qui nécessitent la `SERVICE_ROLE_KEY`). Le toggle "Verify JWT with legacy secret" du dashboard Supabase est laissé OFF, conformément à la recommandation officielle Supabase dans la nouvelle architecture JWT (les clés asymétriques rendent ce toggle obsolète). La protection vient entièrement de l'auth custom dans le code de la fonction.

Le workflow alternatif via dashboard Supabase reste possible mais devient secondaire. La création via Edge Function est désormais le chemin nominal.

#### Routing du module

- `/trombinoscope` — liste des médecins actifs (cartes cliquables).
- `/trombinoscope/:id` — fiche détail. Affiche en lecture par défaut ; bouton "Modifier" passe en mode édition (toggle sur la même page, pas de nouvelle route). Bouton "Désactiver / Réactiver" visible pour super_admin. Depuis l'étape 16 bis, le rôle du médecin n'est **pas** affiché sur cette fiche (il n'apparaît que sur la page Profil) ; seul le badge « Désactivé » subsiste comme indicateur de statut.

#### Coordonnées bancaires (RIB) — étape 11

La fiche détail (`/trombinoscope/:id`, mode lecture) affiche une section « Coordonnées bancaires (RIB) » alimentée par la table `profiles_compta` (champs `iban`, `bic`, `nom_titulaire_compte`). Objectif métier : permettre aux médecins associés de récupérer le RIB des remplaçants pour les payer par virement.

- **Visibilité** : super_admin / associe_gerant / associe voient la section (en lecture) sur toutes les fiches. Le remplaçant ne voit aucune section RIB, sur aucune fiche.
- **Édition** : super_admin uniquement (ajout / modification / suppression). Les remplaçants ne gèrent pas leur propre RIB — ils préviennent le super_admin en cas de changement.
- **Composant** : `src/components/trombinoscope/MedecinCompta.jsx` (lecture + édition inline). Appelle `useProfilCompta(medecinId)` et `canEditCompta(role)`. Validation IBAN par checksum mod-97 intégrée (fonction exportée `isValidIban`).
- **Écriture** : upsert sur la clé primaire `id` de `profiles_compta` (`onConflict: 'id'`), qui est aussi FK vers `profiles(id)`. Une ligne RIB par médecin.
- **Défense en profondeur** : la RLS (cf. 11A) applique les mêmes règles côté Postgres, indépendamment de l'UI.

---

### 2. Annuaire

**Type :** Liste collaborative

**Concept :** Carnet d'adresses partagé de ressources externes au cabinet. N'importe quel utilisateur peut contribuer en ajoutant un spécialiste, un service hospitalier, un numéro direct, un laboratoire… Ce n'est pas l'annuaire des médecins du cabinet (c'est le rôle du Trombinoscope).

**Contenu d'une entrée :**
- Nom / structure
- Catégories — une ou plusieurs (ex : urgences, chirurgie, cardiologue…). Une entrée est retrouvée sous **chacune** de ses catégories (filtre et recherche).
- Téléphone
- Email (optionnel)
- Note libre (optionnel)
- Auteur de la fiche + date de création

**Droits :**
| Action | super_admin | associe_gerant | associe | remplacant |
|---|:---:|:---:|:---:|:---:|
| Voir l'annuaire | ✓ | ✓ | ✓ | ✓ |
| Ajouter une entrée | ✓ | ✓ | ✓ | ✓ |
| Modifier / supprimer sa propre entrée | ✓ | ✓ | ✓ | ✓ |
| Modifier / supprimer l'entrée d'un autre | ✓ | ✓ | — | — |

Pas de chat dans ce module.

#### Routing du module

- `/annuaire` — liste avec recherche locale, filtre par catégorie et bouton "+ Ajouter".
- `/annuaire/nouveau` — formulaire de création (utilise EntreeAnnuaireForm).
- `/annuaire/:id` — fiche détail/édition (toggle view/edit sur la même page) + bouton Supprimer.

#### Permissions fines

La logique d'autorisation est dans [src/lib/permissions.js](../src/lib/permissions.js) :

- `canEditEntreeAnnuaire({ role, currentUserId, auteurId })` — true si super_admin OU associe_gerant OU auteur de l'entrée.
- `canDeleteEntreeAnnuaire(...)` — même règle que canEditEntreeAnnuaire.

Défense en profondeur : la RLS Postgres applique strictement les mêmes règles côté serveur (cf docs/sql/5A-2-rls-annuaire.sql), indépendamment de ce qui passe côté frontend.

#### Hard delete

Contrairement au Trombinoscope qui utilise un soft delete via `actif`, l'Annuaire fait un hard DELETE en base. Justification : les entrées d'annuaire n'ont pas de lien fort avec auth.users (juste auteur_id en ON DELETE SET NULL), et il n'y a pas de nécessité de garder un historique. Le ConfirmDialog (variant danger) protège contre les suppressions accidentelles.

#### Catégories multiples (ajout juillet 2026)

Une entrée peut porter plusieurs catégories et est retrouvée sous chacune d'elles (filtre de la liste et recherche globale). Stockage : colonne `categories text[]` (NOT NULL DEFAULT `'{}'`), indexée en GIN. L'ancienne colonne `categorie` (singulier) a été migrée puis supprimée (scripts `docs/sql/5A-3-annuaire-multi-categories.sql` et `5A-4-annuaire-drop-categorie.sql`). Les helpers partagés sont dans [src/lib/annuaireCategories.js](../src/lib/annuaireCategories.js) : `cleanCategories`, `entreeCategories`, `collectCategories`. Saisie en chips (ajout via Entrée/virgule/suggestion, retrait via ×) dans EntreeAnnuaireForm ; affichage multi-pastilles dans la liste, la fiche détail et la recherche globale.

---

### 3. Cabinet pratique

**Type :** Drive (documents)

**Concept :** Espace documentaire du cabinet. Protocoles, guides, documents administratifs, formulaires types. Organisé en sous-dossiers thématiques libres (protocoles, administratif, RH, hygiène…).

**Droits :**
| Action | super_admin | associe_gerant | associe | remplacant |
|---|:---:|:---:|:---:|:---:|
| Voir et télécharger | ✓ | ✓ | ✓ | ✓ |
| Uploader / créer dossier / créer une note | ✓ | ✓ | — | — |
| Supprimer | ✓ | ✓ | — | — |

Pas de chat dans ce module.

**Notes (étape 6 bis, 17/12/2026)** : 3ᵉ type d'élément à côté des dossiers et des fichiers — un titre et un texte libre, dont les adresses web (`https://…`, `www.…`) deviennent des liens cliquables à la lecture (composant transverse `TexteAvecLiens`, comme Discussion et Événements). Raison d'être : les liens d'un PDF ne s'ouvrent pas sur iPhone en appli installée (aperçu iOS) ; un lien dans une note est un vrai `<a>`, qui s'ouvre partout. Table `cabinet_notes` (`docs/sql/6bis-1-cabinet-notes.sql`) : `dossier_id` (NULL = racine, `ON DELETE RESTRICT` comme les fichiers), `titre` (≤ 200), `contenu` (≤ 20 000), `auteur_id`, dates ; mêmes 4 policies que `cabinet_fichiers` + la restrictive `exiger_compte_actif`. Écrans : bouton **Note** dans la barre (« Nouveau dossier » raccourci en « Dossier » pour tenir à trois), section **Notes** entre dossiers et fichiers, `NoteViewerModal` (lecture, bouton Modifier pour les éditeurs), `NoteFormModal` (création / modification), menu ⋮ (Modifier / Supprimer), recherche globale sur titre **et** texte. Une erreur de lecture des notes n'empêche pas d'afficher dossiers et fichiers (`notesOrEmpty` dans `useCabinet.js`). Première note : « Facturation Doctolib remplaçant » (dossier DOCTOLIB).

---

### 4. Discussion

**Type :** Tableaux thématiques + cartes (liste plate) + chat temps réel par carte

**Concept :** Espace de décisions collectives. Les utilisateurs autorisés créent des tableaux thématiques (ex. « Achat échographe », « Planning été ») et y invitent des participants. Chaque tableau contient une liste plate de cartes ; une carte représente un sujet ou une question. Chaque carte porte un fil de chat temps réel où les participants discutent jusqu'à décision, et possède un statut binaire **ouvert / clos**.

> Le format Kanban à colonnes a été écarté au profit d'une liste plate de cartes, plus adaptée au mobile et au cas d'usage d'un cabinet médical.

**Anatomie d'une carte :** titre + description + chat + pièces jointes + statut (ouvert/clos).

**Couleur d'un tableau :** chaque tableau peut choisir une couleur d'identité parmi 6 swatches du DS (`brique`, `canard`, `ocre`, `olive`, `fuchsia`, `marine`). Cette couleur teinte la tile dans la liste, le CTA « + Nouvelle carte » et les bulles de mes messages dans le chat. Fallback `brique` (couleur du module) si non choisie.

**Droits :**

| Action | super_admin | associé_gérant | associé | remplaçant |
|---|:---:|:---:|:---:|:---:|
| Voir ses tableaux invités | ✓ | ✓ | si invité | si invité |
| Créer un tableau | ✓ | ✓ | ✓ | — |
| Inviter / désinviter dans son tableau | ✓ (tout tableau) | ✓ (tout tableau) | ✓ (créateur) | — |
| Créer une carte (dans un tableau où invité) | ✓ | ✓ | ✓ | — |
| Modifier / archiver une carte | créateur de la carte, créateur du tableau, super_admin |
| Commenter (chat) dans une carte | ✓ | ✓ | si invité | si invité |
| Éditer / supprimer ses propres messages | ✓ | ✓ | ✓ | ✓ |
| Archiver un tableau | créateur du tableau + super_admin |
| Supprimer dur un tableau | super_admin uniquement |

**Précisions :**
- Le remplaçant participe au chat mais ne crée pas de cartes.
- Désinviter un participant conserve son historique de messages visible pour les autres.
- L'archivage masque le tableau de la liste principale (accessible via filtre Actifs / Archivés).
- Les messages ne peuvent plus être postés dans une carte close ; le chat passe en lecture seule (composer remplacé par une bande grisée « Cette carte est close — les messages sont en lecture seule. »).

**Navigation :** Les utilisateurs accèdent à leurs tableaux via le module Discussion. Ils ne voient que les tableaux auxquels ils sont invités.

**Stockage des pièces jointes :** bucket Supabase dédié `discussion-attachments`, helpers calqués sur le pattern `cabinetStorage.js` (path UUID flat, download via Blob pour préserver les noms UTF-8). Une pièce jointe est rattachée soit à une carte (contexte de décision, affichée en chips scrollables sous la description), soit à un message du chat.

**Temps réel :** Supabase Realtime activé sur `discussion_messages` (chat ouvert) et sur `discussion_cards` (rafraîchissement de la liste de cartes quand un autre user en crée une).

**Tracking lu / non-lu :** deux niveaux pour éviter de tout recalculer côté client :
- `discussion_board_members.last_read_at` : utilisé pour le **point coloré** sur la tile du tableau dans la liste Discussion (niveau « ce tableau a du nouveau ou non »).
- `discussion_card_reads.last_read_at` : utilisé pour le **compteur numérique** non-lu par carte dans la vue tableau (priorisation fine des cartes actives).
- Marquage automatique à l'ouverture d'une carte.

**Notifications push (Firebase FCM) :** reportées à l'étape 14 (module dédié notifications). Le module Discussion est livré sans push ; les utilisateurs voient les nouveaux messages au prochain chargement ou via Realtime s'ils ont la carte ouverte.

#### Sondage par carte (étape 16 ter)

Chaque carte de Discussion peut porter **un sondage** (un seul par carte), pour trancher une décision par un vote en complément du fil de discussion. Options **personnalisées**, **choix unique** par personne, **vote nominatif** (on voit qui a voté quoi). Depuis l'étape 16 quater (18/11/2026), un sondage peut aussi être **à choix multiple**, et on peut lui **ajouter des options** après coup (cf. plus bas).

**Tables (Supabase)** — noms anglais (alignés sur le reste du module Discussion), pas de `updated_at` (convention du module, qui privilégie des timestamps spécifiques) :

```
discussion_polls            -- le sondage, rattache a une carte
  id          uuid  PK
  card_id     uuid  FK discussion_cards(id) ON DELETE CASCADE, UNIQUE  -- 1 sondage par carte
  question    text
  closed      boolean  defaut false   -- cloturable independamment de la carte
  created_by  uuid  FK profiles(id) ON DELETE RESTRICT
  created_at

discussion_poll_options     -- les choix proposes
  id          uuid  PK
  poll_id     uuid  FK discussion_polls(id) ON DELETE CASCADE
  label       text
  position    int   defaut 0   -- ordre d'affichage
  created_at

discussion_poll_votes       -- les votes (1 par personne)
  id          uuid  PK
  poll_id     uuid  FK discussion_polls(id) ON DELETE CASCADE
  option_id   uuid  FK discussion_poll_options(id) ON DELETE CASCADE
  user_id     uuid  FK profiles(id) ON DELETE CASCADE
  created_at
  UNIQUE (poll_id, user_id)   -- une seule reponse -> permet l'upsert (changer d'avis)
```

**Fonctions `SECURITY DEFINER` (étape 16 ter)** — sur le modèle de `is_board_member`, pour éviter les récursions de policy : `can_manage_discussion_card(card_id)` (auteur de la carte / owner du tableau / super_admin), `is_discussion_poll_member(poll_id)` (membre du tableau parent), `can_manage_discussion_poll(poll_id)` (même règle que can_manage_discussion_card mais keyée par sondage), `is_discussion_poll_votable(poll_id)` (membre ET sondage ouvert ET carte ouverte).

**RLS (12 policies)** : lecture des 3 tables réservée aux membres du tableau parent (résolue via la carte, comme pour `discussion_messages`). Création / édition / clôture / suppression du sondage et de ses options : auteur de la carte, owner du tableau ou super_admin (même règle que pour éditer la carte ; les options ne sont modifiables que tant que le sondage est ouvert). Vote (INSERT / UPDATE) : chacun pour soi, uniquement si le sondage est ouvert ET la carte ouverte, et si l'option appartient bien au sondage (garde-fou d'intégrité). Retrait de son propre vote (DELETE) : son propre vote uniquement (le verrou « carte close » est porté côté UI, comme pour les pièces jointes). SQL versionné `docs/sql/16ter-1-discussion-polls.sql`.

**Droits :**

| Action | super_admin | associe_gerant | associe | remplacant |
|---|:---:|:---:|:---:|:---:|
| Voir le sondage / voter / changer / retirer son vote | ✓ | ✓ | si invité | si invité |
| Créer / clôturer / rouvrir / supprimer le sondage | créateur de la carte, owner du tableau, ou super_admin |

**Comportement & UI :**
- Section « Sondage » dans la vue carte, entre la description et les pièces jointes. Composant `PollSection` **autonome** : il consomme son propre hook `usePoll` (petit écart au pattern conteneur/présentationnel, assumé pour éviter de faire transiter une douzaine de props à travers `CardPage`).
- Création via la modale bottom-sheet `CreatePollModal` (question + 2 à 10 options, calquée sur `EditCardModal` ; 20 options depuis 16 quater).
- Chaque option affiche une barre de résultat teintée de la couleur du tableau, le décompte, le pourcentage et les **noms des votants**. Mon vote est surligné (coche `CheckCircle2`).
- Vote en **optimistic UI** (s'affiche avant la confirmation serveur, restauré en cas d'échec). Changement de vote = upsert sur `(poll_id, user_id)` ; retrait via « Retirer mon vote ».
- Gestion (clôturer / rouvrir / supprimer) visible seulement pour ceux qui peuvent gérer la carte. Suppression confirmée via `ConfirmModal`.
- Sondage clos **ou** carte close → sondage en lecture seule.
- Filigrane : la section sondage (comme la description et les pièces jointes) reçoit un fond `bg-carte` opaque, pour que le filigrane de fond de la vue carte ne transparaisse plus que derrière le fil de messages.

**Helpers de permissions** (`src/lib/permissions.js`) : `canManagePoll` (miroir de `canEditCard`) et `canVotePoll` (tout rôle authentifié, comme `canRespondToSondage`). En pratique, le conteneur réutilise directement le booléen `userCanEditCard` déjà calculé pour la carte.

**Fichiers ajoutés :** `src/features/discussion/usePoll.js`, `PollSection.jsx`, `CreatePollModal.jsx` ; SQL `docs/sql/16ter-1-discussion-polls.sql`. **Modifiés :** `CardPage.jsx` (montage de `PollSection` + fond opaque sur la description), `CardAttachments.jsx` (fond opaque), `permissions.js` (2 helpers).

**Étape 16 quater — choix multiple et ajout d'options (18/11/2026)**

*Pourquoi* : le sondage de Charlotte sur les jours fériés et ponts 2027 ne permettait de cocher qu'une date par personne, et la limite de 10 options l'obligeait à couper l'année en deux.

- **Base** (`docs/sql/16quater-1-discussion-sondage-choix-multiple.sql`) :
  - colonne `discussion_polls.multiple` (défaut `false` : les sondages existants ne changent pas) ;
  - la contrainte `UNIQUE (poll_id, user_id)` devient `UNIQUE (option_id, user_id)` : une ligne de vote = une option cochée par une personne, jamais deux fois la même ; index simple `(poll_id, user_id)` recréé pour « ai-je voté ? » ;
  - déclencheur `discussion_poll_votes_choix_unique` (`SECURITY DEFINER`, verrou consultatif) : en choix unique, la base refuse un 2e vote même si l'écran se trompait. *Pourquoi un déclencheur* : une contrainte `UNIQUE` ne peut pas dépendre d'une colonne d'une autre table (`multiple`) ;
  - déclencheur `discussion_polls_garde_multiple` : retour au choix unique refusé dès que quelqu'un a coché plusieurs options ;
  - aucune policy modifiée (elles vérifiaient déjà « option du bon sondage » et « sondage ouvert ») ; « Mon activité » inchangée (elle teste seulement l'existence d'un vote).
  - Retour arrière : `16quater-9-retour-arriere.sql` (refusé sans rien toucher si des votes multiples existent). Suite de test : `16quater-2-test-sondages.py` (**23 contrôles**, transaction annulée, jouable en production).
- **Écrans** :
  - `CreatePollModal` : interrupteur « Plusieurs réponses possibles » (même dessin que celui du sondage de présence des Événements), limite portée de 10 à **20 options** (`POLL_OPTIONS_MAX`, exporté par `usePoll`). La même modale sert, en mode `add`, à **« Ajouter des options »** à un sondage ouvert (placées après les existantes).
  - `PollSection` : en choix multiple, cases à cocher (`SquareCheck` / `Square`), un toucher coche ou décoche ; mention « Plusieurs réponses possibles » / « Une seule réponse » sous la question ; pourcentage = part des **participants** (le total des barres peut dépasser 100 %) ; pied « N participants » ; « Retirer mes réponses ». Pour ceux qui gèrent la carte, tant que le sondage est ouvert : « Ajouter des options » et « Autoriser plusieurs réponses » (conversion confirmée par `ConfirmModal`, votes conservés, sens unique dans l'écran).
  - `usePoll` : en choix unique, changer d'avis = `UPDATE` de la ligne existante (plus d'upsert, la contrainte ayant changé ; jamais de DELETE + INSERT qui pourrait perdre le vote) ; en choix multiple, INSERT / DELETE de l'option touchée. Un 2e toucher sur une option dont le vote part encore est ignoré.

**Limitations connues (V1) :**
- **Pas de Realtime** sur le sondage : un autre utilisateur voit les votes au rechargement de la carte (même choix que le sondage Événements).
- Créer un sondage ou voter **ne met pas à jour `last_activity_at`** de la carte : pas de remontée de la carte ni de point « non-lu » (même limitation que les pièces jointes).
- **Question et options non modifiables après création** : le hook expose `updatePoll` mais il n'est pas câblé, et les options sont figées car elles portent des votes. Pour corriger une coquille, supprimer puis recréer le sondage. Depuis 16 quater, on peut en revanche **ajouter** des options.
- **Vote nominatif assumé** : tous les membres du tableau voient qui a voté quoi.

**Cohérence visuelle :** mêmes patterns que les modules existants (header sticky, recherche en haut de liste, modales bottom-sheet via React Portal, menu trois-points pour actions). Avatars = initiales sur fond coloré, rotation déterministe parmi 6 couleurs (même hash que dans Annuaire). Densité de liste hardcodée à 68 px (comfortable) en V1.

---

### 5. Événements

**Type :** Agenda commun (liste d'événements) + sondage de présence + documents

**Concept :** Agenda partagé du cabinet — formations, réunions, congrès. Chaque événement porte un titre, des dates (un ou plusieurs jours), un lieu, une description et une couleur d'identité. En option : un sondage de présence et des documents attachés. Pas de chat, pas de récurrence, pas de notifications.

**Couleur par événement :** à la création, l'auteur choisit une couleur parmi les 6 du DS (`brique`, `ocre`, `olive`, `canard`, `fuchsia`, `marine`, défaut `marine`). Elle teinte le bloc-date de la liste, la pastille calendrier du détail, la pill « Sondage », l'indicateur « À répondre » et les boutons du sondage. Le module n'a pas de couleur d'accent propre : les CTA et le filtre actif sont en `marine`.

#### Tables (Supabase)

`evenements`
```
id             uuid      PK
titre          text      not null
description    text
date_debut     date      not null
date_fin       date      optionnel (multi-jours ; CHECK >= date_debut)
lieu           text      optionnel
couleur        text      6 valeurs DS, defaut 'marine'
sondage_actif  boolean   defaut false
auteur_id      uuid      FK profiles(id) ON DELETE SET NULL
created_at / updated_at  timestamptz
```

`evenement_fichiers` — documents attachés (bucket Storage `evenements`, l'`id` sert de nom physique du blob, pattern flat UUID).
```
id            uuid      PK = nom du blob dans Storage
evenement_id  uuid      FK evenements(id) ON DELETE CASCADE
nom           text
taille_octets bigint    CHECK <= 25 Mo
mime_type     text
auteur_id     uuid      FK profiles(id) ON DELETE SET NULL
created_at    timestamptz
```

`evenement_reponses` — réponses au sondage (une par utilisateur et par événement).
```
id            uuid      PK
evenement_id  uuid      FK evenements(id) ON DELETE CASCADE
user_id       uuid      FK profiles(id) ON DELETE CASCADE
reponse       text      'oui' | 'non' | 'peut_etre' (CHECK)
created_at / updated_at  timestamptz
UNIQUE (evenement_id, user_id)  -- permet l'upsert
```

**RLS (10 policies, étape 8A-2) :** lecture des 3 tables ouverte à tout authentifié. `evenements` : création par super_admin / associe_gerant / associe (auteur = soi) ; modification et suppression par super_admin / associe_gerant ou l'auteur. `evenement_fichiers` : ajout / suppression réservés à ceux qui peuvent modifier l'événement parent. `evenement_reponses` : chacun gère sa propre réponse (INSERT + UPDATE) tant que le sondage est actif. Storage : bucket `evenements` privé, 25 Mo ; lecture pour tous, écriture pour super_admin / associe_gerant / associe (la granularité fine « son propre événement » est portée par la RLS de `evenement_fichiers`). Realtime activé sur `evenements` uniquement.

#### Droits

| Action | super_admin | associe_gerant | associe | remplacant |
|---|:---:|:---:|:---:|:---:|
| Voir les événements | ✓ | ✓ | ✓ | ✓ |
| Créer un événement | ✓ | ✓ | ✓ | — |
| Modifier / supprimer un événement | ✓ tous | ✓ tous | ✓ les siens | — |
| Ajouter / supprimer un document | ✓ tous | ✓ tous | ✓ ses événements | — |
| Répondre au sondage | ✓ | ✓ | ✓ | ✓ |

#### Écrans & routing

- `/evenements` — liste : recherche (titre + lieu), filtre segmenté « À venir » / « Passés », bloc-date coloré (plage compacte si multi-jours, neutralisé en gris pour les passés), pill « Sondage », indicateur « À répondre ». CTA « Nouvel événement » selon le rôle. Tuile Home câblée.
- `/evenements/:id` — détail : bloc résumé (date complète, lieu, auteur), description, section sondage (si actif), section documents. Menu trois-points Modifier / Supprimer selon les droits, en bottom-sheet via Portal (même pattern que Discussion/Immobilier).
- Création / édition via la bottom-sheet `EvenementFormModal` (titre, description, dates, lieu, `ColorPicker`, interrupteur sondage).

#### Permissions fines

Dans `src/lib/permissions.js` : `canCreateEvenement(role)`, `canEditEvenement({ role, currentUserId, auteurId })`, `canDeleteEvenement(...)` (même règle qu'éditer), `canRespondToSondage(role)`.

#### Sondage de présence

Activable à la création / édition (`sondage_actif`). 3 réponses fixes Oui / Non / Peut-être, une par personne, modifiable (upsert sur `evenement_reponses`), en optimistic UI. Décompte et liste des votants groupée visibles par tous.

#### Architecture

Dossier `src/features/evenements/` : hooks `useEvenements`, `useEvenement`, `useEvenementFichiers`, `useSondage` ; composants `EvenementFormModal`, `ColorPicker`, `EvenementDocuments`, `EvenementUploadModal`, `PollSection`, `EventDateBlock` ; helpers `eventColors.js`, `eventDate.js`, `fileType.js`, `evenementStorage.js`. Pages `src/pages/Evenements.jsx` et `EvenementDetail.jsx`.

#### Écarts au plan initial

- Spécifié « Drive » à l'origine, le module a été conçu en **liste plate d'événements** (pas d'arborescence de dossiers).
- Droits élargis : l'`associe` peut créer des événements et gérer les siens (le plan le donnait en lecture seule).
- Ajouts produit non prévus : **couleur d'identité par événement** et **sondage de présence**.
- Pas de champ heure (l'heure va dans la description) ni de sous-lieu (un seul champ `lieu`).

#### Limitations connues

- **Export et impression du planning tronqués à 1 000 gardes — RÉSOLU (22/09/2026, 8O)** — PostgREST ne renvoie jamais plus de 1 000 lignes par requête, **sans erreur au-delà** : `exportUtils.ts` et `printPlanning.ts` lisaient les gardes en une seule requête, et un export d'année produisait un fichier de 1 000 lignes sur 2 691 (37 % du planning) qui ressemblait à un export complet. Le seuil tombait dès quatre mois. Corrigé par `src/modules/agenda/lib/pagination.ts` (`lireToutesLesLignes()`), qui rappelle la requête par tranches de 1 000 jusqu'à en recevoir une incomplète. **Règle à ne pas perdre** : toute lecture paginée doit trier sur une colonne **unique** en dernier critère (`id` ici) — sinon une ligne peut changer de tranche entre deux appels et se dupliquer ou disparaître, ce qui remplacerait un oubli visible par un oubli silencieux. Vérifié par `npm run test:pagination` (55 contrôles), qui contrôle aussi cette règle par lecture du code. La sauvegarde `23-16` lisait déjà par tranches depuis 8J ; les autres lectures de `shifts` du module sont bornées à un jour, une semaine ou un mois.
- **La liste des rôles du Planning vit à trois endroits** — depuis la sortie de bêta (22/09/2026), l'accès au module tient à une liste blanche de rôles écrite trois fois : dans `agenda.peut_acceder()` côté base (qui y ajoute `actif`), dans les `allowedRoles` de l'entrée `agenda` de `modules.js` (qui pilote la tuile), et dans `canAccessAgenda()` de `permissions.js` (qui pilote la garde de page). Les trois doivent rester alignées ; leurs commentaires se citent mutuellement. C'est la duplication que le projet pratique déjà pour SIM (`SIM_ROLES`) et les Codes d'accès, conservée par cohérence plutôt que de créer un couplage différent pour un seul module. Si elles divergeaient, le symptôme serait une tuile visible menant à un écran vide, ou l'inverse.
- Suppression d'un événement : nettoyage best-effort des blobs Storage des documents ; un échec laisse des fichiers orphelins (sans fuite de données).
- Pas de Realtime sur les documents ni le sondage : rafraîchis au chargement de la page détail.

---

### 6. Contrats (ex-SIM + Signatures)

**Type :** Drive (documents) + signature électronique de PDF. Couleur **olive**, icône `FileSignature`, tuile « Contrats ».

**Concept :** à l'origine (étape 9), espace documentaire privé des associés gérants de la SIM (statuts, PV d'AG, comptabilité, contrats de toutes les entités). **Depuis l'étape 25 (17/11/2026)**, le SIM et le module Signatures sont fusionnés dans le module **Contrats**, ouvert aux quatre rôles médecins : les documents signés y sont rangés automatiquement, et chacun voit **ses propres contrats** sans voir le reste. L'identifiant interne reste `sim` (tables, bucket, routes `/sim`). Le dossier contient de la comptabilité : c'est un espace confidentiel, l'ouverture se fait dossier par dossier.

#### Étape 25 — fusion SIM + Signatures (17/11/2026)

**Qui voit quoi** (cadrage de Matthieu du 17/11/2026) :

| Rôle | Onglets | Ce qu'il voit |
|---|---|---|
| super_admin, associe_gerant | Dossiers · Signatures | Tout le Drive (inchangé). |
| associe | Dossiers · Mes contrats · Signatures | Les dossiers **ouverts aux associés** et leurs sous-dossiers, en **lecture seule** (au 17/11 : « Asso 1901 OMNES MEDECINS » et « Contrat d'exercice en commun ») + ses propres documents. |
| remplacant | Mes contrats · Signatures | Ses propres documents uniquement, jamais l'arborescence. |
| poste_bureau, compte inactif | — | Rien (tuile masquée, RLS). |

- **Dossiers** (script `25A-4`) : « Contrats d'exercice médecins » renommé **« Contrats médecins/SIM »** et réservé aux gérants (les contrats individuels ne doivent pas être vus par les autres associés) ; nouveaux dossiers racine **« Contrat d'exercice en commun »** (ouvert aux associés) et **« Contrats de remplacement »** (gérants ; chacun y voit ses contrats via « Mes contrats »). Le PDF signé du contrat d'exercice en commun passe dans le nouveau dossier.
- **Personnes concernées** : table `sim_fichiers_concernes (fichier_id, profil_id, archive_at, ajoute_par)`. Une personne concernée voit le fichier (et son blob) même sans être membre SIM. Rattacher / détacher : **super_admin seul** (menu ⋮ d'un fichier → « Personnes concernées »). Les signataires d'un document signé sont rattachés automatiquement. `archive_at` = **archivage personnel** (chacun range ses contrats terminés dans « Archivés », sans effet pour les autres). Pourquoi une table plutôt qu'un tableau dans `sim_fichiers` : clés étrangères, index sur la personne (« Mes contrats » est la requête fréquente), RLS ligne par ligne simple.
- **Ouverture aux associés** : colonne `sim_dossiers.ouvert_associes`, héritée par les sous-dossiers (fonction récursive `sim_dossier_ouvert_associes`). Réglage « Rendre visible par les associés » dans le menu ⋮ d'un dossier, **super_admin seul** (déclencheur `sim_dossiers_verrou`).
- **Classement automatique au scellement** : `signature_demandes.sim_dossier_id` (destination choisie dans le formulaire, **obligatoire à l'envoi** — l'Edge Function refuse sinon). Après `signature_sceller`, l'Edge Function **copie** `final.pdf` dans le bucket `sim` sous le nom `{id de la demande}`, puis `signature_classer_sim` (`25A-3`, service_role) crée en une transaction la ligne `sim_fichiers` (id = celui de la demande, auteur = créateur, nom « … - signé.pdf ») et les personnes concernées. Geste séparé du scellement et **rejouable** sans doublon (`signature_sceller` refuse une demande déjà terminée : un classement raté juste après n'aurait sinon jamais pu être relancé) ; bouton « Ranger dans Contrats » sur la demande si besoin. Pourquoi copier plutôt que pointer vers le bucket `signatures` : le PDF classé suit les droits du SIM, et l'original scellé reste intact comme preuve.
- **Document signé verrouillé** : colonne `sim_fichiers.signature_demande_id` (unique). Déclencheur `sim_fichiers_verrou` : seul le serveur classe un document signé, le lien est immuable, renommer / déplacer / supprimer = super_admin seul. Côté fichiers, la policy restrictive `sim_storage_suppression_signe` réserve la suppression du blob signé au super_admin — elle ferme au passage une faille de l'étape 9 : **n'importe quel gérant pouvait supprimer n'importe quel blob** du bucket (la règle de suppression ne regardait que `is_sim_member()`).
- **Seule retouche du moteur de signature** : le verrou `signature_demandes_verrou` tolère, sur une demande close, une modification qui ne touche **que** `sim_dossier_id`. Sans cela, la clé étrangère `on delete set null` aurait rendu impossible, pour toujours, la suppression d'un dossier visé par une demande close.
- **« Faire signer »** (menu ⋮ d'un PDF, super_admin) : ouvre le formulaire de demande prérempli (titre = nom du fichier, destination = son dossier) ; le PDF est **copié** dans le bucket `signatures` (l'original reste dans le Drive). PDF de plus de 20 Mo refusé.
- **Fonctions `SECURITY DEFINER`** (`25A-2`) : `sim_peut_voir_dossier`, `sim_peut_voir_fichier`, `sim_fichier_du_chemin`, `sim_fichier_est_signe`, `sim_profil_medecin`. Elles exigent elles-mêmes un compte actif d'un rôle médecin (double sécurité au-dessus de la couche « compte actif » du chantier D, posée aussi sur la nouvelle table). Une policy ne relit jamais sa propre table (leçon du 28/09).
- **Fil « En attente »** : `get_mon_activite` inchangée (`module = 'signatures'`) ; la pastille est portée par la tuile Contrats, dont le clic ouvre directement l'onglet Signatures s'il y a quelque chose à signer. La pastille du fil est forcée en olive côté React (`ActivityList`), la fonction SQL disant encore « marine ».
- **Code** : `src/features/sim/` gagne `ContratsEntete` (titre + onglets), `useSimGestes` (gestes communs aux deux pages Drive, qui dupliquaient ce code), `ConcernesSheet`, et dans `useSim.js` les hooks `useMesContrats` et `useSimArborescence` ; page `src/pages/MesContrats.jsx` ; `src/features/signatures/useClassement.js`. Helpers `canAccessContrats`, `canVoirDossiersSim`, `canVoirMesContrats`, `canGererAccesSim` dans `permissions.js` ; `canEditSim` / `canDeleteSim` prennent un drapeau `signe`.
- **Routes** : `/sim` (Dossiers ; un remplaçant est renvoyé vers « Mes contrats »), `/sim/mes-contrats`, `/sim/signatures`, `/sim/signatures/:id`, `/sim/:id`. Les anciennes `/signatures` et `/signatures/:id` redirigent (liens déjà envoyés par mail ou push). Mails et push de l'Edge Function pointent désormais vers `/sim/signatures/:id`.
- **Scripts** : `25A-1` structure, `25A-2` droits, `25A-3` classement, `25A-4` dossiers, `25A-5` suite de test (**121 contrôles**, 3 scénarios, transactions annulées, jouable en production), `25A-9` retour arrière complet (refusé dès qu'un document signé est classé). Sur le test : retour arrière joué pour de vrai, empreinte `23-20` identique à celle d'avant, verrou des demandes identique au caractère près à la production. `24A-3` 119/119 inchangée ; `24C-2` étendue au rangement (**47 contrôles**) et rendue compatible avec la clé Resend désormais posée sur le test (elle réutilise le mot de passe des comptes d'essai de `.env.test` au lieu d'en tirer un au hasard).

**Limitations connues de l'étape 25 :**
- **Pas de déplacement de fichier** dans le Drive (ni avant, ni depuis la fusion) : un document rangé au mauvais endroit se télécharge puis se réimporte. Le contrat d'exercice en commun signé (« CONTRAT 01/05/2025 9 associés… ») a été déplacé par script (`25A-4`, accord du 17/11) de « Contrats médecins/SIM » vers « Contrat d'exercice en commun », visible des associés.
- **« Mes contrats » sans recherche ni tri** autre que la date : volume attendu faible (quelques contrats par personne).
- **Les gérants n'ont pas d'onglet « Mes contrats »** : ils voient tout dans Dossiers.
- **Liste des rôles à plusieurs endroits** (fonctions SQL `sim_peut_voir_*`, `modules.js`, `permissions.js`), comme pour les autres modules.
- **Signature : un gérant ne voit que les demandes où il signe** (inchangé, décision du 17/11) ; le résultat signé lui arrive de toute façon dans Dossiers.

**Historique (étape 9) — l'état avant la fusion est décrit ci-dessous.**

#### Tables (Supabase)

`sim_dossiers` — arborescence libre via `parent_id` (self-référence avec `ON DELETE RESTRICT` : un dossier non vide ne peut pas être supprimé).
id          uuid      PK
nom         text      not null
parent_id   uuid      FK sim_dossiers(id) ON DELETE RESTRICT
couleur     text      6 valeurs DS (bleu/gris/jaune/orange/rouge/vert), défaut 'gris'
auteur_id   uuid      FK profiles(id) ON DELETE RESTRICT, NOT NULL
created_at / updated_at  timestamptz

`sim_fichiers` — fichiers rattachés à un dossier ou à la racine. L'`id` UUID sert aussi de nom physique du blob dans le bucket Storage `sim` (pattern flat UUID).
id            uuid      PK = nom du blob dans Storage
nom           text      not null
dossier_id    uuid      FK sim_dossiers(id) ON DELETE RESTRICT (NULL = racine)
taille_octets bigint    CHECK <= 25 Mo
mime_type     text
auteur_id     uuid      FK profiles(id) ON DELETE RESTRICT, NOT NULL
created_at / updated_at  timestamptz

**Fonction `is_sim_member()`** (`SECURITY DEFINER`, étape 9A-3) — répond à « l'utilisateur courant est-il super_admin ou associe_gerant ? ». Pattern identique à `is_board_member` (Discussion) : permet de lire `profiles` sans récursion de policy et sans dépendre des droits SELECT de l'appelant.

**RLS (8 policies + 3 storage, étape 9A-4 et 9A-5) :**
- SELECT / INSERT sur `sim_dossiers` et `sim_fichiers` : conditionnés à `is_sim_member()`. Un non-membre ne voit **aucune ligne**.
- UPDATE / DELETE : `is_sim_member()` ET (`auteur_id = auth.uid()` OU rôle `super_admin`). Le filtrage fin « auteur » est porté au niveau Postgres, pas seulement côté React.
- Storage (bucket `sim`, privé, 25 Mo) : SELECT / INSERT / DELETE conditionnés à `is_sim_member()`. La granularité « auteur » sur la suppression de blob est implicite — le code supprime d'abord la ligne DB (où la RLS « auteur » s'applique), puis le blob dans la foulée.

#### Droits

| Action | super_admin | associe_gerant | associe | remplacant |
|---|:---:|:---:|:---:|:---:|
| Voir et télécharger | ✓ | ✓ | — | — |
| Uploader / créer dossier (n'importe où) | ✓ | ✓ | — | — |
| Modifier / supprimer un dossier | ✓ tous | ✓ les siens | — | — |
| Modifier / supprimer un fichier | ✓ tous | ✓ les siens | — | — |

Conséquence assumée : un dossier créé par un gérant peut contenir des fichiers déposés par d'autres membres. La règle `ON DELETE RESTRICT` empêche alors le créateur de supprimer son propre dossier tant qu'il contient le fichier d'un autre — il faut soit que l'autre membre retire son fichier, soit que le super_admin intervienne.

#### Écrans & routing

- `/sim` — racine : header « SIM » + sous-titre « Société d'Intendance Médicale », toolbar « Nouveau dossier » + « Importer » (CTA olive), barre de recherche, liste dossiers puis fichiers, état vide dédié. Tuile Home câblée.
- `/sim/:id` — vue d'un dossier : breadcrumb à 2 segments `SIM > NomDossier` (le segment `SIM` est cliquable, ramène à la racine). Si l'id n'existe pas (ou a été supprimé entre-temps), redirection vers `/sim`.
- Création de dossier, import, renommage, confirmation de suppression : tous en bottom-sheet via React Portal, animation `animate-slide-up`, calques bottom-sheet sur ceux de Cabinet pratique (boutons de validation en `marine`, danger en `brique`, accent secondaire `canard` dans les états des modales — conformément au DS).

#### Permissions fines (helpers React)

Dans `src/lib/permissions.js` :
- `canAccessSim(role)` — pilote le masquage de la tuile Home (`getVisibleModules` lit `allowedRoles`) et les gardes de page de `/sim` et `/sim/:id`.
- `canEditSim({ role, currentUserId, auteurId })` — true si `super_admin`, ou `associe_gerant` ET auteur de l'élément. Pattern identique à `canEditEntreeAnnuaire`.
- `canDeleteSim(...)` — même règle que `canEditSim`.

Côté UI, chaque dossier/fichier est décoré par `Sim.jsx` et `SimFolder.jsx` avec des champs `canEdit` / `canDelete` / `canMenu` avant d'être passé à `DrivePage`. L'icône « ⋮ » n'apparaît que si au moins une action est possible — un dossier dont on n'est pas l'auteur affiche un simple chevron `>` à la place.

#### Architecture

Dossier `src/features/sim/` : hooks `useSimRoot`, `useSimFolder`, helper de filtrage `filterByTerm` (recherche scopée au dossier courant — différent de Cabinet pratique qui a une recherche globale) ; composants `DrivePage`, `NewFolderModal`, `UploadModal`, `ActionsMenu`, `RenameModal`, `DeleteConfirmModal` ; helper `simStorage.js` (`openSimFile`, `downloadSimFile`, `removeSimBlob`). Pages `src/pages/Sim.jsx` et `src/pages/SimFolder.jsx`.

#### Écarts au plan initial

- Le plan initial donnait la suppression uniquement à `super_admin`. Arbitré en étape 9 : `associe_gerant` peut supprimer (et modifier) **ses propres éléments**, calqué sur l'Annuaire. La matrice des accès du module a été corrigée en conséquence dans la section « Matrice des accès — vue globale ».
- La recherche du Drive SIM est **scopée au dossier courant**, et non globale comme Cabinet pratique. Décision produit assumée : volume documentaire faible et arborescence prévue peu profonde.
- `DrivePage` a été dérivé de la version Cabinet plutôt que partagé : ajout des props `subtitle` et `accent`, et bascule du contrat `canWrite` (global) vers `canMenu` par élément pour porter la logique « auteur ». Une factorisation Cabinet / SIM pourra être envisagée plus tard si une troisième page Drive émerge.

#### Limitations connues

- **Breadcrumb à 2 segments uniquement** (`SIM > NomDossier`). Au-delà du 2e niveau d'imbrication, le contexte intermédiaire n'apparaît pas dans le fil — le retour racine se fait en un clic sur le segment `SIM`. Limitation identique à Cabinet pratique ; un breadcrumb complet (remontée des `parent_id`) pourra être ajouté en transverse sur les deux modules en une étape dédiée si le besoin se confirme.
- **Suppression de fichier** : nettoyage best-effort du blob dans le bucket Storage. Un échec laisse le fichier orphelin (inaccessible, sans fuite de données) — même stratégie qu'en Cabinet pratique et Événements.
- **Suppression d'un dossier non vide** : refusée par la contrainte SQL `ON DELETE RESTRICT`. Le code Postgres 23503 est intercepté et traduit en message utilisateur clair (« Ce dossier n'est pas vide. Supprimez d'abord les éléments qu'il contient. »).
- **Pas de Realtime** : les listes sont rafraîchies au chargement de la page et après chaque mutation locale (`refetch`). Un utilisateur qui consulte un dossier ne voit pas en direct un fichier déposé par un autre membre — il faut un rechargement de la page. Cohérent avec Cabinet pratique.

---

#### Moteur de signature (étape 24, ex-module 9)

> Depuis l'étape 25, Signatures n'est plus un module à part : c'est l'onglet « Signatures » du module Contrats, en olive. Le moteur ci-dessous (tables, fonctions SQL, Edge Function, preuves, journal chaîné) n'a pas changé sur le fond ; seules différences : la colonne `sim_dossier_id` (destination, obligatoire à l'envoi), l'action `classer` de l'Edge Function, et les routes `/sim/signatures` et `/sim/signatures/:id` (les anciennes `/signatures…` redirigent). Le tableau « Écrans & routing » ci-dessous décrit l'état de l'étape 24.

**Type :** demandes de signature électronique de PDF (liste + détail), couleur **marine** (constante `COULEUR_MODULE` de `signaturesLabels.js`, à confirmer), icône `Signature`.

**Concept :** faire signer un PDF à plusieurs médecins sans abonnement externe : avenants au contrat d'exercice en commun, procès-verbaux, feuilles de présence, puis (étape 26) contrats de remplacement. Le moteur est générique : une colonne `type`, des `metadonnees` JSON propres au type, une liste ordonnée de signataires.

**Niveau visé : signature électronique SIMPLE** (articles 1366-1367 du Code civil, règlement eIDAS n° 910/2014) — identification du signataire par son compte personnel **et** un code à usage unique reçu par e-mail, intégrité du document par empreinte SHA-256, traçabilité par un journal chaîné. Ce n'est **pas** une signature avancée ni qualifiée (cf. limitations).

##### Cycle de vie

```
brouillon --(envoi)--> en_cours --(dernier signataire)--> terminee (PDF scellé)
                                \--(annulation motivée)--> annulee
```

1. **Brouillon** (créateur seul) : titre, nature, message, ordre imposé ou non ; dépôt du PDF (20 Mo max, PDF non protégé) ; choix des signataires (ordre de sélection = ordre de signature) et de leur qualité.
2. **Envoi** : le serveur relit le PDF, calcule son **empreinte SHA-256**, fige le document, la liste et l'identité des signataires (nom et e-mail au moment de l'envoi). Mail + push aux signataires attendus.
3. **Signature** : le signataire **ouvre le document** (inscrit au journal ; le bouton « Signer » ne s'active qu'ensuite), lit le texte de consentement fourni par le serveur, coche la case, reçoit un **code à 6 chiffres** par e-mail (10 min, 5 essais, 5 codes par heure au plus), le saisit. Le serveur vérifie le code, **recalcule l'empreinte du PDF stocké** (refus si elle a changé), puis enregistre la signature avec l'horodatage serveur, l'IP, l'appareil, le texte et la version du consentement.
4. **Scellement** : la dernière signature déclenche la fabrication du PDF final — mention « Signé électroniquement par… » en pied de chaque page + **certificat** en dernière page (document, empreinte d'origine, signataires avec date/IP/appareil, texte de consentement, journal, empreinte du dernier maillon du journal, valeur juridique). Mail + push à tous. Si le scellement échoue, un bouton « Finaliser le document signé » le relance.
5. **Refus** (motif obligatoire) : la demande est bloquée, le créateur est prévenu ; il l'annule puis prépare une nouvelle version. **Relance** : une par heure et par signataire au plus. **Annulation** : créateur ou super_admin, motif obligatoire.

##### Tables (Supabase) — scripts `24A-1`, `24A-2`, `24C-1`

- **`signature_demandes`** — `type` (avenant / pv / feuille_presence / contrat_remplacement / autre), `titre`, `description`, `statut`, `ordre_impose`, `source_chemin` (imposé : `{id}/source.pdf`), `source_nom`, `source_taille`, `source_empreinte`, `final_chemin` (`{id}/final.pdf`), `final_empreinte`, `metadonnees` (jsonb), `createur_id` (RESTRICT), `envoyee_at`, `terminee_at`, `annulee_at`, `motif_annulation`. Contraintes de cohérence par statut (un brouillon n'a ni empreinte figée ni document final ; une demande terminée a forcément son PDF scellé…).
- **`signature_signataires`** — `profil_id` (RESTRICT), `ordre`, `qualite`, `statut` (en_attente / signe / refuse), `nom_fige`, `email_fige`, `consulte_at`, preuve (`signe_at`, `ip`, `user_agent`, `consentement_texte`, `consentement_version`, `empreinte_validee`, `code_id`), refus (`refuse_at`, `motif_refus`), relances.
- **`signature_codes`** — HMAC-SHA256 du code (clé secrète de l'Edge Function, jamais le code), e-mail destinataire, identifiant Resend, expiration, essais. **Invisible pour l'appli** (RLS sans policy, aucun droit).
- **`signature_journal`** — **ajout seul** (déclencheurs qui refusent modification, suppression et vidage, même au serveur) et **chaîné** : chaque ligne porte l'empreinte SHA-256 de la précédente. `signature_verifier_journal(demande)` recompte les maillons cassés (0 = intact). Le chaînage ne protège pas contre l'administrateur de la base (qui peut désactiver un déclencheur) : il rend la retouche **détectable** — la suite de test le prouve.

**Verrous (déclencheurs, valables pour tout le monde, Edge Function comprise)** : après l'envoi, le contenu de la demande et la liste des signataires sont figés ; une signature donnée ne bouge plus ; une demande terminée ou annulée ne bouge plus ; seul un brouillon peut être supprimé ; un signataire doit être un compte actif d'un rôle médecin (`poste_bureau` jamais).

##### Sécurité — pourquoi ce découpage

- **L'appli ne prépare que le brouillon** (tables + bucket, sous RLS). Elle ne peut même pas *nommer* les colonnes de statut, d'empreinte ou de preuve : **droits par colonne** (24A-2). Conséquence pour le code : `select('*')` est refusé sur `signature_signataires` et `signature_journal` (IP et appareil illisibles) ; les hooks listent leurs colonnes.
- **Tout geste qui compte passe par l'Edge Function `signature`** (vérifie le jeton, relit le PDF, calcule le HMAC, envoie les mails, fabrique le PDF) et par **une fonction SQL transactionnelle par geste** (`signature_envoyer`, `_preparer_code`, `_confirmer_code`, `_signer`, `_refuser`, `_relancer`, `_annuler`, `_sceller`), réservées à `service_role`, qui verrouillent la ligne de la demande (deux signatures simultanées passent l'une après l'autre) et re-vérifient les droits. Pourquoi pas des écritures directes depuis l'Edge Function : l'API REST n'enchaîne pas plusieurs écritures dans une transaction ; un plantage laisserait une signature sans journal.
- Seule exception appelée par l'appli : `signature_marquer_consulte(demande)` (bornée à `auth.uid()`).
- Policy restrictive « compte actif » du chantier D posée sur les tables du module ; `anon` n'a aucun droit.

| Geste | super_admin | associe_gerant | associe | remplacant | poste_bureau |
|---|:---:|:---:|:---:|:---:|:---:|
| Voir le module | ✓ | ✓ | ✓ | ✓ | — |
| Créer / préparer / envoyer une demande | ✓ | — | — | — | — |
| Voir une demande | toutes | si signataire (hors brouillon) | idem | idem | — |
| Signer / refuser | si signataire | si signataire | si signataire | si signataire | jamais |
| Relancer / annuler | créateur ou tout super_admin | — | — | — | — |

Cadrage du 16/11/2026 : seuls les super_admin créent (Charlotte prépare les contrats, Matthieu les documents de l'association). Fonctions SQL `peut_creer_signature()`, `peut_voir_signature(demande)`, `est_createur_brouillon(demande)` ; miroirs React `canAccessSignatures` / `canCreateSignature` dans `permissions.js`.

##### Storage — script `24B-1`

Bucket **`signatures`** privé, 20 Mo, PDF uniquement. Lecture : mêmes personnes que la demande. Dépôt / remplacement / suppression : le créateur, **en brouillon seulement**, et seulement `{id}/source.pdf`. Dès l'envoi, plus aucune policy n'autorise l'écriture : le document est figé. Le PDF scellé est posé par l'Edge Function. La fonction `signature_demande_du_chemin(name)` lit l'identifiant dans le chemin sans planter sur un nom inattendu.

##### Edge Function `signature` (24C, 24E)

Actions : `consentement`, `envoyer`, `demander_code`, `signer`, `refuser`, `relancer`, `annuler`, `sceller`. Réponses métier en HTTP 200 (`{ ok, erreur }`), messages SQL traduits en français. Déployée avec `--no-verify-jwt` (comme `create-medecin`) : l'authentification est vérifiée dans le code. Dépendance : **pdf-lib 1.17.1** importée via `npm:` dans la fonction uniquement (accord du 16/11/2026) — aucun paquet ajouté au projet. Secrets : `RESEND_API_KEY` (existant), **`SIGNATURE_CODE_SECRET`** (nouveau, 64 caractères aléatoires), `APP_URL` (optionnel). Le texte de consentement et sa version (`v1-2026-11`) vivent dans la fonction : toute modification du texte doit changer la version.

Notifications : mail (Resend) **et** push (via `send-notification`, avec le jeton de l'appelant) à l'envoi, au tour suivant (ordre imposé), à la relance, au refus (créateur), à l'annulation (push seul) et à la fin. Le mail compense la faible adoption des push (2 remplaçants sur 23 au 25/09).

##### Fil « En attente » — script `24F-1`

5e branche de `get_mon_activite` **et** de `get_activite_count` (toujours dupliquées, réécrites ensemble) : les demandes en cours où j'ai à signer, c'est mon tour, et personne n'a refusé. Le type de retour ne pouvant changer sans perdre les droits, la branche réutilise les colonnes : `module = 'signatures'`, `item_type = 'signature'`, `card_id` = identifiant de la **demande**, `board_titre` = nature du document. Pastille sur la tuile Signatures et sur l'icône de l'app.

##### Écrans & routing

| Route | Page | Contenu |
|---|---|---|
| `/signatures` | `Signatures` | Onglets À signer / En cours / Terminées (ouvre sur « À signer » s'il y a quelque chose), CTA « Nouvelle demande » (super_admin), tuiles avec nature, statut, « n/m signatures », date. |
| `/signatures/:id` | `SignatureDetail` | En-tête (nature, statut, titre, préparée par), bandeaux (annulée, refus, terminée), Document (ouvrir le PDF signé / d'origine via `openOrDownload`), bloc « Votre signature est attendue », signataires (avatar, qualité, statut, date, relances), gestes du créateur (déposer, ajouter/retirer/réordonner, modifier, supprimer, envoyer ; puis relancer, annuler, finaliser), historique repliable. |

Feuilles bottom-sheet (`src/features/signatures/`) : `Feuille` (base commune), `DemandeFormModal`, `SignatairesSheet`, `SignerSheet` (consentement puis code, champ `one-time-code` pour le remplissage automatique iOS), `MotifSheet` (refus / annulation). Hooks `useSignatures`, `useSignature` ; accès `signaturesApi.js` ; libellés `signaturesLabels.js`. Les contenus de feuille ne sont montés qu'à l'ouverture (état remis à zéro sans effet, exigence du lint React).

Le PDF s'ouvre dans le lecteur natif (pas de visionneuse PDF dans l'appli, pas de pdf.js) : l'ouverture est inscrite au journal **avant** d'ouvrir le fichier, car sur iPhone l'ouverture fait sortir de la page.

##### Tests

- `docs/sql/24A-3-test-signatures.py` — **119 contrôles** en 5 scénarios, transactions annulées (jouable en production) : droits par rôle, verrous, droits par colonne, code faux puis blocage, document altéré, scellement, journal intact puis falsification détectée, ordre imposé, refus, relance, annulation, suppression de brouillon, fichiers du bucket, fil « En attente ». `OMNES_CIBLE` obligatoire.
- `docs/sql/24C-2-test-edge-signature.py` — essai de bout en bout de l'Edge Function **sur le test uniquement** (34 contrôles) : vrais jetons de connexion, dépôt, envoi, consentement, code, signature, PDF scellé téléchargé et vérifié (empreinte, nombre de pages, journal). Faute de clé Resend sur le test, le code est posé en base avec la clé HMAC de test rangée dans `.env.test`.

##### Limitations connues

- **Signature simple, pas qualifiée.** Sa valeur probatoire est appréciée par le juge au cas par cas ; en cas de contestation, c'est au cabinet de prouver la fiabilité du procédé (journal, certificat, empreintes). **Ne pas utiliser pour des actes avec des tiers** (bail, banque, administration, ordre des médecins quand un formalisme est exigé).
- **Un juriste doit relire** le texte de consentement (`texteConsentement` dans l'Edge Function) et le certificat avant tout usage réel ; toute modification du texte = nouvelle version.
- **Identification par e-mail** : quiconque contrôle à la fois le compte Omnès et la boîte mail d'un médecin peut signer à sa place. Pas de second facteur indépendant (SMS) en V1.
- **Pas d'horodatage qualifié** : l'heure est celle du serveur Supabase, pas d'un tiers horodateur.
- **Le PDF scellé n'est pas signé cryptographiquement** (pas de certificat X.509 dans le fichier) : son intégrité se prouve par l'empreinte enregistrée en base et au journal, pas par un lecteur PDF.
- **Conservation** : les demandes envoyées ne peuvent jamais être supprimées (verrous + journal). Durée de conservation à fixer avec le juriste (proposition : durée de l'acte + 5 ans) ; l'IP est une donnée personnelle.
- **PDF protégés par mot de passe refusés** (impossible de les sceller) ; police standard du PDF : un caractère hors Latin-1 dans un nom est remplacé par « ? » sur le certificat.
- **Fichier orphelin possible** à la suppression d'un brouillon (blob supprimé en best-effort avant la ligne), sans fuite.
- **Liste des rôles autorisés à trois endroits** (fonctions SQL, `modules.js`, `permissions.js`), comme pour SIM, Codes d'accès et Planning.

---

### 7. Immobilier

**Type :** Cartes / tableaux (style Trello) + chat par carte

**Concept :** Suivi des projets immobiliers liés au cabinet (travaux, acquisitions, baux…). Fonctionne comme le module Discussion : tableaux thématiques avec invitation et chat intégré. Module **invisible et inaccessible aux remplaçants** : la tuile est masquée sur la Home, l'URL directe redirige vers `/`, et la RLS exclut leur user_id de l'invitation aux board_members.

#### Tables (Supabase)

`immobilier_boards` — tableaux thématiques.
id               uuid     PK
titre            text     not null
description      text     optionnel
couleur          text     CHECK in (brique, canard, ocre, olive, fuchsia, marine), défaut 'canard'
archive          boolean  défaut false
auteur_id        uuid     FK profiles(id) ON DELETE SET NULL
last_activity_at timestamptz  mis à jour par trigger sur insert message
created_at / updated_at  timestamptz

`immobilier_board_members` — appartenance à un tableau.
board_id      uuid    FK immobilier_boards(id) ON DELETE CASCADE
user_id       uuid    FK profiles(id) ON DELETE CASCADE
role_in_board text    CHECK in ('owner', 'member'), défaut 'member'
last_read_at  timestamptz  utilisé pour le point coloré du tableau
created_at    timestamptz
PRIMARY KEY (board_id, user_id)

`immobilier_cards` — cartes d'un tableau.
id               uuid     PK
board_id         uuid     FK immobilier_boards(id) ON DELETE CASCADE
titre            text     not null
description      text
statut           text     CHECK in ('ouvert', 'clos'), défaut 'ouvert'
archive          boolean  défaut false
auteur_id        uuid     FK profiles(id) ON DELETE SET NULL
last_activity_at timestamptz
created_at / updated_at  timestamptz

`immobilier_messages` — fil de chat d'une carte.
id         uuid     PK
card_id    uuid     FK immobilier_cards(id) ON DELETE CASCADE
auteur_id  uuid     FK profiles(id) ON DELETE SET NULL
contenu    text     not null
edited     boolean  défaut false
created_at / updated_at  timestamptz

`immobilier_attachments` — pièces jointes attachées à une carte. L'`id` UUID sert aussi de nom physique du blob dans le bucket Storage `immobilier-attachments` (pattern flat UUID identique à Cabinet/SIM/Discussion).
id            uuid    PK = nom du blob
card_id       uuid    FK immobilier_cards(id) ON DELETE CASCADE
nom           text    not null
taille_octets bigint  CHECK <= 25 Mo
mime_type     text
auteur_id     uuid    FK profiles(id) ON DELETE SET NULL
created_at    timestamptz

`immobilier_card_reads` — dernière lecture d'une carte par un user (pour le compteur numérique non-lu).
card_id      uuid    FK immobilier_cards(id) ON DELETE CASCADE
user_id      uuid    FK profiles(id) ON DELETE CASCADE
last_read_at timestamptz
PRIMARY KEY (card_id, user_id)

#### Fonctions SECURITY DEFINER

Cinq fonctions dans `public`, toutes en `SECURITY DEFINER` avec `search_path` figé sur `public, pg_temp` :
- `is_immobilier_member()` — true si l'utilisateur courant est super_admin / associe_gerant / associe (exclut remplaçants).
- `is_immobilier_board_member(p_board_id)` — true si l'utilisateur est membre du tableau donné. Sert aux RLS SELECT.
- `is_immobilier_board_owner(p_board_id)` — true si l'utilisateur est `owner` du tableau. Sert aux RLS UPDATE/DELETE/INSERT-members.
- `can_create_immobilier_board()` — true si l'utilisateur est super_admin ou associe_gerant. Différence vs Discussion : l'associé ne peut PAS créer de tableau.
- `mark_immobilier_board_read(p_board_id)` — RPC appelée à l'ouverture d'un tableau ; met à jour le seul champ `last_read_at` de la ligne `immobilier_board_members` de l'appelant. Pattern identique à `mark_board_read` (Discussion 7C).

#### Trigger auto-owner

Trigger `AFTER INSERT` sur `immobilier_boards` qui inscrit automatiquement l'`auteur_id` comme `owner` dans `immobilier_board_members`. Permet à l'INSERT côté client de réussir sans devoir gérer manuellement la ligne d'appartenance après création, et résout un piège RLS où l'INSERT...RETURNING échouait parce que le SELECT du RETURNING ne passait pas la policy SELECT (le créateur n'était pas encore membre au moment de l'évaluation).

#### RLS (21 policies)

| Table | SELECT | INSERT | UPDATE | DELETE |
|---|---|---|---|---|
| `immobilier_boards` | membre | super_admin + associe_gerant, et `auteur_id = auth.uid()` | owner | super_admin uniquement |
| `immobilier_board_members` | membre | owner du tableau, et `user_id` non-remplaçant (sous-requête `profiles`) | — (pas de policy, on passe par RPC `mark_immobilier_board_read`) | owner OU soi-même (quitter) |
| `immobilier_cards` | membre | membre, et `auteur_id = auth.uid()` | créateur carte OU owner OU super_admin | idem UPDATE |
| `immobilier_messages` | membre du board parent | membre du board parent, `auteur_id = auth.uid()`, et statut carte = 'ouvert' | auteur uniquement | auteur uniquement |
| `immobilier_attachments` | membre du board parent | membre du board parent, `auteur_id = auth.uid()` (carte close bloquée côté UI uniquement) | — | auteur uniquement |
| `immobilier_card_reads` | soi-même | soi-même | soi-même | — |

#### Storage

Bucket `immobilier-attachments` (privé, 25 Mo, MIME types non restreints au niveau bucket — la validation des types acceptés est faite côté UI dans `immobilierStorage.js`). 3 policies : SELECT/INSERT/DELETE conditionnées à `is_immobilier_member()`. La granularité fine « auteur uniquement » sur la suppression de blob est portée implicitement : le code supprime d'abord la ligne DB (où la RLS auteur s'applique), puis le blob dans la foulée.

#### Realtime

Activé sur `immobilier_boards`, `immobilier_cards`, `immobilier_messages`, `immobilier_attachments`. Non activé sur `immobilier_board_members` (rechargement de page suffit) ni sur `immobilier_card_reads` (purement local). Les 4 tables relayées ont aussi `REPLICA IDENTITY FULL` pour que les DELETE soient relayés avec leur contenu complet (sans ça, les filtres `card_id=eq.X` côté client n'évaluent pas les DELETE).

#### Droits

| Action | super_admin | associe_gerant | associe | remplacant |
|---|:---:|:---:|:---:|:---:|
| Voir ses tableaux invités | ✓ | ✓ | si invité | — |
| Créer un tableau | ✓ | ✓ | — | — |
| Inviter / désinviter dans son tableau | ✓ tout tableau | ✓ tout tableau | si owner (rare en pratique) | — |
| Créer / modifier une carte | ✓ | ✓ | ✓ si invité | — |
| Commenter (chat) dans une carte | ✓ | ✓ | si invité | — |
| Éditer / supprimer ses propres messages | ✓ | ✓ | ✓ | — |
| Modifier / clore / supprimer une carte | créateur carte + owner + super_admin |
| Archiver un tableau | créateur tableau + super_admin |
| Supprimer dur un tableau | super_admin uniquement |
| Ajouter / supprimer ses propres pièces jointes | ✓ | ✓ | ✓ si membre | — |

#### Écrans & routing

- `/immobilier` — page liste : header sticky (titre canard, recherche locale, filtre Actifs/Archivés), CTA `+ Nouveau` (visible super_admin + associe_gerant), liste de tiles avec point coloré non-lu, état vide adapté au rôle.
- `/immobilier/:boardId` — vue tableau : header (retour, titre, description, avatars membres, menu trois-points), filtre Ouvertes/Closes/Toutes, CTA `+ Carte` teinté couleur tableau, liste de tiles cartes (avec snippet du dernier message + compteur non-lus + badge statut).
- `/immobilier/:boardId/:cardId` — vue carte plein écran (sans AppLayout, sans BottomNav — comportement type messagerie) : header retour + titre + sous-titre tableau + badge statut + menu trois-points, description repliable, section pièces jointes (chips horizontales scrollables), fil de messages temps réel, composer sticky (textarea autosizing, bouton Send teinté couleur tableau, désactivé si carte close).

#### Architecture

Dossier `src/features/immobilier/` :
- Hooks : `useImmobilier.js` (liste tableaux + point non-lu), `useBoard.js` (vue tableau + enrichissement cartes avec dernier message et compteur non-lus), `useBoardOwnerIds` (hook léger pour la vue carte), `useCard.js` (vue carte + messages + attachments + Realtime).
- Composants : `ImmobilierBoardTile`, `CardTile`, `StatusBadge`, `MemberAvatars`, `BoardActionsMenu`, `CardActionsMenu`, `CardMessage`, `CardComposer`, `CardPage`, `CardAttachments`, `AttachmentChip`, `ColorPicker`, `MemberPicker`, modales `CreateBoardModal`, `EditBoardModal`, `CreateCardModal`, `EditCardModal`, `ManageMembersModal`.
- Helpers : `immobilierColors.js` (accent canard + 6 swatches), `immobilierStorage.js` (upload/download/open, validation taille + types).

Pages : `src/pages/Immobilier.jsx`, `ImmobilierBoard.jsx`, `ImmobilierCard.jsx`.

Permissions dans `src/lib/permissions.js` : `canAccessImmobilier`, `canCreateImmobilierBoard`, `isImmobilierBoardOwner`, `canInviteToImmobilierBoard`, `canEditImmobilierBoard`, `canArchiveImmobilierBoard`, `canDeleteImmobilierBoard`, `canCreateImmobilierCard`, `canEditImmobilierCard`, `canDeleteImmobilierCard`, `canCommentImmobilier`, `canEditOwnImmobilierMessage`.

#### Écarts au plan initial

- Décisions de cadrage validées en début d'étape 10 : architecture **copier-adapter** depuis `features/discussion/` (pas de partage de composants), tables séparées préfixées `immobilier_`, accent module **canard** (différent de Discussion qui est `brique`).
- L'`associe` invité peut **créer/modifier ses propres cartes** (la matrice initiale lui donnait juste « commenter »). Arbitré pour pertinence métier.
- **Alignement visuel sur Discussion** (étape 10D-2-bis, sous-étapes a → d) : les écrans Immobilier ont été réharmonisés sur les patterns Discussion tout en préservant trois spécificités assumées : accent module canard (au lieu de brique), déroulement horizontal des pièces jointes, sous-titre du tableau parent dans le header de la vue carte. Décision de portée : on a aligné les composants visuels uniquement ; les hooks Immobilier gardent la convention snake_case (français) au lieu de camelCase (anglais) de Discussion. Cette dette de nommage entre modules est notée pour l'étape 12 bis.

#### Limitations connues

- **Nouveau tableau créé par un autre utilisateur** : visible uniquement après rechargement de `/immobilier` (la table `immobilier_board_members` n'est pas dans la publication Realtime ; une fix simple — ajouter la table à la publication — pourra être faite ultérieurement si l'usage le justifie).
- **Suppression de PJ orpheline** : si la suppression DB réussit mais que la suppression du blob Storage échoue, le blob reste dans le bucket (inaccessible, sans fuite de données). Stratégie best-effort identique à Cabinet pratique, SIM, Événements et Discussion.
- **Pas de breadcrumb riche** sur la vue carte : juste « retour au tableau ». Cohérent avec le pattern Discussion 7C.

---

### 8. Codes d'accès (étape 21)

Mémoire partagée des codes que l'équipe oublie toujours : identifiants de session informatique / logiciel de dossier patient dans les maisons de retraite, digicodes, wifi, boîte à clés du cabinet, digicodes de domiciles de patients. Design calqué sur l'Annuaire (recherche + pills de catégories), couleur olive, icône `KeyRound`.

Organisation : des **lieux** (regroupés par catégorie en texte libre — « Maison de retraite », « Cabinet », « Domicile » suggérées d'office, toute nouvelle catégorie tapée crée un nouvel « onglet » sans migration) portant chacun des **codes** de deux types :
- **commun** (`titulaire_id` NULL) : digicode, wifi, boîte à clés — code du lieu, partagé ;
- **personnel** (`titulaire_id` = un médecin) : session Windows, logiciel patient — un jeu d'identifiants par médecin et par lieu.

#### Tables (Supabase)

- **`lieux`** — `id`, `nom` (NOT NULL), `categorie` (texte libre), `adresse`, `telephone`, `note`, `auteur_id` (FK profiles, ON DELETE SET NULL), timestamps + trigger `set_updated_at`. Index : nom, categorie.
- **`codes_acces`** — `id`, `lieu_id` (FK lieux, **ON DELETE CASCADE** : supprimer un lieu supprime ses codes), `titulaire_id` (FK profiles, **ON DELETE CASCADE** : un médecin qui part emporte ses codes personnels — surtout pas SET NULL, qui les transformerait en « codes communs »), `label` (NOT NULL), `identifiant` (login, nullable), `code` (NOT NULL), `note`, `auteur_id` (SET NULL), timestamps + trigger. Index : lieu_id, titulaire_id.

Scripts : `docs/sql/21A-1-create-tables-lieux-codes-acces.sql`, `docs/sql/21A-2-rls-lieux-codes-acces.sql`.

#### Droits

Deux fonctions `SECURITY DEFINER` en liste blanche (modèle `can_read_compta`, cf. 11A) :
- `can_read_codes()` — super_admin / associe_gerant / associe / **remplacant** (il a parfois besoin des codes d'un titulaire pour se loguer sur place) ;
- `can_write_codes()` — les trois rôles associés uniquement.

8 policies (4 par table) : SELECT via `can_read_codes()` ; INSERT via `can_write_codes()` + `auteur_id = auth.uid()` ; UPDATE/DELETE via `can_write_codes()`. Choix d'équipe assumé : **tout associé peut modifier tout code, y compris le code personnel d'un collègue** (usage collaboratif « le digicode a changé, je le corrige ») ; traçabilité par le méta « Créé par X » de la fiche lieu. Le `poste_bureau` est exclu par construction (liste blanche) : jamais de codes d'accès sur la borne partagée — exclusion à 3 niveaux (tuile masquée, garde de page, RLS).

#### Écrans & routing

| Route | Page | Contenu |
|---|---|---|
| `/codes` | `CodesAcces` | Liste des lieux façon Annuaire : recherche (nom/catégorie/note — jamais les codes), pills de catégories, « N codes » par lieu. Aucune donnée sensible sur cet écran. |
| `/codes/nouveau` | `LieuNouveau` | Création d'un lieu (formulaire `LieuForm`, suggestions de catégories). |
| `/codes/:id` | `LieuDetail` | Fiche : infos pratiques, note, puis codes en 3 sections — Codes communs, Mes codes, Codes des collègues (un panneau par médecin, avatar, **replié par défaut**). Édition/suppression du lieu (réutilise `LieuForm` ; suppression avec avertissement cascade). Bottom-sheet `CodeAccesFormModal` pour ajouter/éditer/supprimer un code (segmenté Commun/Personnel + sélecteur de médecin). |

Composant clé : `CodeRow` — code **masqué par défaut** (`••••••••`), tap sur l'œil pour révéler, **bouton copier qui fonctionne sans révéler** (pattern copie repris de `RibRow`/MedecinCompta). Hooks : `useLieux` (liste + `codes_acces(count)`), `useLieu` (fiche + codes + profils titulaires). Helpers : `canAccessCodes` / `canWriteCodes` (miroirs React des fonctions Postgres).

#### Limitations connues

- **Stockage en clair côté Postgres** (protégé par RLS stricte) : cohérent avec le traitement des RIB. Un chiffrement applicatif n'apporterait rien tant que l'app doit pouvoir afficher les codes (la clé serait accessible à tout compte compromis) ; les durcissements retenus sont côté affichage (masquage par défaut, copie sans révélation, absence des codes dans la liste et la recherche globale).
- **Pas d'historique des modifications** (dernière valeur écrase, comme les RIB).
- **Entrées « Domicile » sensibles** : elles associent l'adresse d'un patient à son digicode. Consigne d'usage : nommage sobre, pas d'information médicale dans les notes.
- **Module hors recherche globale** (`Recherche.jsx` non modifié) : volontaire, pour qu'aucun code ni nom de lieu sensible ne remonte dans une recherche générique.

## Matrice des accès — vue globale

| Module | super_admin | associe_gerant | associe | remplacant | poste_bureau |
|---|:---:|:---:|:---:|:---:|:---:|
| Trombinoscope | ✓ édition complète | ✓ édition complète | ✓ lecture + édition de soi | ✓ lecture restreinte + édition de soi | ✓ lecture restreinte (sans champs sensibles ni RIB) |
| Annuaire | ✓ | ✓ | ✓ | ✓ | ✓ lecture + création |
| Cabinet pratique | ✓ édition | ✓ édition | ✓ lecture | ✓ lecture | ✓ lecture |
| Discussion | ✓ | ✓ | si invité | si invité | invisible |
| Événements | ✓ édition complète | ✓ édition complète | ✓ création + édition de soi | ✓ lecture + sondage | invisible |
| Contrats (ex-SIM, étape 25) | ✓ tout le Drive + création de demandes | ✓ tout le Drive | dossiers ouverts aux associés (lecture) + ses documents + signer | ses documents + signer | invisible |
| Immobilier | ✓ création + gestion complète | ✓ création + gestion complète | ✓ si invité (cartes + chat) | — invisible | invisible |
| Codes d'accès | ✓ édition complète | ✓ édition complète | ✓ édition complète | ✓ lecture seule | invisible |

---

## Notifications push

**Stack :** Firebase Cloud Messaging (FCM)

**Déclencheurs :**
- Création d'un nouveau tableau Discussion ou Immobilier → notification à tous les invités
- Nouveau message dans une carte → notification à tous les participants du tableau
- Format : nom du tableau en titre + aperçu du message (style WhatsApp)
- **Depuis le 05/10/2026 : l'expéditeur est nommé.** Titre « Tableau · Carte », texte « Charlotte : message » (messages Discussion et Immobilier). Sondage Discussion : « Charlotte a lancé un sondage : question ». Sondage de présence : titre « Sondage de présence · Titre de l'événement », texte « Charlotte : merci de répondre ». Le nom est le prénom seul, ou « Prénom N. » si un autre médecin **actif** porte le même prénom (cas des deux Louis au 05/10). Helpers `nomExpediteur`, `titreNotif`, `texteNotif` dans `src/lib/notify.js` ; si le nom ne peut être lu, la notification part sans nom. Inchangés : les invitations à un tableau et les push du Planning (leur titre dit déjà le geste). La ligne « From Omnès Orga » est ajoutée par iOS à toute notification de PWA et ne peut pas être retirée ; un avatar de l'expéditeur a été écarté (iOS affiche toujours l'icône de l'appli, et les photos sont dans un bucket privé).

**Implémentation :**
- Stocker le `fcm_token` dans la table `profiles` à chaque login
- Supabase Edge Function pour déclencher l'envoi FCM côté serveur
- Demander la permission notifications push au premier login sur mobile
- Sur iOS : vérifier que l'utilisateur a installé la PWA avant de proposer l'activation des push

---

## Architecture frontend

### Routing

La navigation utilise **react-router-dom v6**. `main.jsx` enveloppe l'application dans un `<BrowserRouter>`. Les routes sont définies dans `App.jsx` :

| Route | Accès | Page |
|---|---|---|
| `/login` | publique | `Login` |
| `/` | protégée | `Home` |
| `/trombinoscope` | protégée | `Trombinoscope` |
| `/trombinoscope/:id` | protégée | `MedecinDetail` (lecture + édition) |
| `/recherche` | protégée | `Recherche` (recherche globale : Médecins, Annuaire, Discussion, Immobilier) |
| `/profil` | protégée | `Profil` (infos compte + déconnexion ; sera enrichi à l'étape 11) |
| `*` | — | redirect vers `/` |

Mécanique :
- `<ProtectedRoute>` (à `src/components/ProtectedRoute.jsx`) affiche un écran "Chargement…" pendant `useAuth().loading`, redirige vers `/login` si pas d'utilisateur, sinon rend `<Outlet />`. Toutes les routes protégées sont imbriquées sous ce composant.
- `Login.jsx` redirige vers `/` si un utilisateur est déjà connecté (via `useEffect` qui surveille `useAuth().user`).

### Composants réutilisables transverses

- **`src/components/common/ConfirmDialog.jsx`** — modal de confirmation Tailwind générique. Props : `{ open, title, message, onConfirm, onCancel, confirmLabel, cancelLabel, confirmVariant, submitting }`. Variants : `'primary'` (bg-marine) et `'danger'` (bg-brique). A11y : `role="dialog"`, `aria-modal`, `aria-labelledby`. Bloque le scroll du body et capte la touche Escape pendant l'ouverture. Utilisé actuellement pour la désactivation/réactivation Trombinoscope, à réutiliser pour les futures suppressions (événements, entrées d'annuaire, etc.).

- **`src/components/layout/BottomNav.jsx`** — barre de navigation basse fixe (3 onglets : Accueil, Rechercher, Profil). Utilise `<NavLink>` de react-router-dom : navigue par URL et calcule l'état actif via la prop render `({ isActive })`. Aucune prop n'est passée par les pages — la nav est entièrement autonome. L'onglet Accueil utilise `end={true}` pour matching exact (sinon il resterait actif sur toutes les routes).

- **`src/components/common/Pill.jsx`** — composant pill réutilisable pour badges, statuts et catégories. Props : `{ color, variant, size, uppercase, children }`. Variants : `'soft'` (couleur 10-15% + texte couleur) et `'solid'` (couleur pleine + texte blanc, sauf ocre qui passe en texte marine). Couleurs supportées : marine, canard, ocre, olive, brique, fuchsia. Tailles : `'sm'` (11px) et `'md'` (13px). Uppercase tracking 0.12em par défaut. Utilisé pour les rôles dans le Trombinoscope (variant soft canard) et pour les catégories dans l'Annuaire (variant soft ocre, qui exploite la couleur `ocre-fonce` du DS pour le contraste sur fond pastel).

- **`src/components/common/Avatar.jsx`** — composant unique pour afficher l'avatar d'un médecin. Si `profile.photo_url` est défini, charge l'URL signée Supabase via cache mémoire et affiche la photo en `object-cover`. Sinon, affiche les initiales sur fond coloré (palette déterministe via `getAvatarPalette`). Pendant le chargement de l'URL signée : on affiche les initiales (pas de flash blanc). Si l'URL signée expire ou que l'image plante (`onError`) : on retombe sur les initiales (fail-safe silencieux). Props : `profile` (objet avec `prenom`, `nom`, `photo_url`), `size` (en pixels), `className`, `alt` (optionnel, pour MemberAvatars où le nom n'est pas affiché à côté). Centralise un pattern d'affichage qui était dupliqué dans 6+ écrans avant l'étape 16E.

- **`src/components/common/AvatarUploadModal.jsx`** — modale bottom-sheet d'upload de photo de profil, en 3 étapes (sélection → crop → confirmation). Utilise `react-easy-crop` pour le crop carré obligatoire, puis `compressToSquareJpeg` pour la compression (JPEG carré 512×512, qualité 0.85 dégradable, max ~500 Ko). Pattern Portal calqué sur les autres modales bottom-sheet du projet (CreateCardModal Immobilier). Branchée dans Profil et MedecinDetail.

- **`src/components/common/ImageViewerModal.jsx`** (étape 19) — visionneuse d'image plein écran via Portal, affichée dans l'application (pas d'ouverture externe). Zoom maison sans dépendance (double-tap, pincer, glisser). Props : `{ open, src, alt, onClose, onDownload }`. Le `onDownload` sert de repli quand une image ne peut être rendue (HEIC sur certains navigateurs). Utilisée pour toutes les images de l'app : pièces jointes Discussion/Immobilier et documents Cabinet/SIM/Événements.

- **`src/components/common/TexteAvecLiens.jsx`** (05/10/2026) — rend cliquables les adresses web (`https://…`, `http://…`, `www.…`) d'un texte libre ; le reste du texte est rendu tel quel. Props : `{ texte, inverse }`. Ne renvoie que des fragments, à placer dans le `<p>` existant (qui garde sa typo et son `whitespace-pre-wrap`). Lien en `text-canard` souligné, ouvert dans un nouvel onglet ; `inverse` garde la couleur du texte pour les bulles « mes messages » sur fond coloré. La ponctuation collée en fin de phrase est exclue du lien, et `break-all` coupe les URL très longues à la largeur de la bulle. Sécurité : liens construits par React (aucun HTML injecté), seuls http(s) reconnus. Branché sur la description et les messages des cartes Discussion et Immobilier, et sur la description des Événements. Origine : les liens collés par Charlotte dans la carte « choix modèles chaises de bureau / Beaune » n'étaient pas cliquables. Écrit à la main plutôt qu'avec une bibliothèque (pas de dépendance pour une quinzaine de lignes).

- **`src/components/common/MembersSheet.jsx`** (24/09/2026) — feuille bottom-sheet **en lecture seule** listant tous les participants d'un tableau, ouverte en tapant la pile d'avatars du header (Discussion et Immobilier). Répond au fait que le « +N » masquait les membres au-delà du 4e sans aucun moyen de les voir. Props : `{ open, onClose, profiles, ownerIds, currentUserId, accentColor, title, ownerLabel }`. Affiche avatar, nom, spécialité, marqueur « (vous) » et un badge « Créateur » (composant `Pill`, couleur du module) ; tri créateur d'abord puis alphabétique. **Aucune requête ajoutée** : les profils de tous les participants étaient déjà chargés par les hooks `useBoard`, le « +N » n'était qu'un `slice(0, 4)` visuel.

  Pourquoi une bottom-sheet et pas un menu déroulant : le `<header>` des pages tableau est en `overflow-hidden` (filigrane Omnès), ce qui rogne intégralement tout dropdown CSS ouvert depuis lui — c'est le bug déjà rencontré sur `/evenements/:id` (cf. limitations connues). Le Portal sort du stacking context, comme `BoardActionsMenu`.

  Le badge marque **une seule personne** dans les deux modules : celle qui a créé le tableau. Côté Immobilier, `ownerIds` est un tableau et le code parle d'`owner` au pluriel, mais le seul chemin qui écrit ce rôle est le trigger `add_immobilier_board_creator_as_owner` (10B-1), qui inscrit `auteur_id` ; tous les autres chemins écrivent `'member'` et les RPC sont explicitement anti-promotion (10A-2). L'application ne sait pas promouvoir quelqu'un en owner — seule une intervention en base le permettrait.

### Design system

Les tokens couleurs, typographies, radii et shadows sont centralisés dans `tailwind.config.js`. Une couche de classes typo composées est définie dans `src/index.css` via `@layer components`.

**Couleurs de marque** : `marine` (primary/CTA/Cabinet pratique), `canard` (Trombinoscope, Immobilier, liens), `ocre` (Annuaire), `olive` (SIM), `brique` (Discussion, danger), `fuchsia` (Événements). Variante secondaire : `ocre-fonce` (#A06A0E) pour les textes sur fond ocre pastel (pills catégorie, suggestions, empty state Annuaire). Permet un contraste WCAG suffisant que le `ocre` natif n'offre pas sur fond `bg-ocre/15`. **Surfaces** : `fond` (#F5F7F9), `carte` (#FFFFFF). **Opacités du marine** : `ink` (100%), `muted` (55%), `faint` (35%), `border` (8%), `overlay` (40%, pour les fonds de modale).

**Typographies** : préférer les classes composées `.text-h1`, `.text-h2`, `.text-wordmark` (Archivo) et `.text-body-l`, `.text-body-m`, `.text-caption`, `.text-eyebrow`, `.text-tagline`, `.text-field-label`, `.text-button` (Inter) plutôt que de combiner les classes Tailwind à la main. Cela garantit la cohérence des tailles, weights et letter-spacings d'un écran à l'autre.

**Radii** : `rounded-tile` (18px, tuiles modules), `rounded-card` (16px, cartes/dialogs), `rounded-input` (14px, inputs et CTA primary), `rounded-pill` (10px, chips et boutons icônes).

**Shadows** : `shadow-card` (cartes/list items, très subtile), `shadow-button` (CTA primary, plus marquée), `shadow-tile` (tuiles modules colorées). Toutes utilisent une teinte marine plutôt que du noir pur.

**Travailler le design avec Claude Design** (24/09/2026) : `docs/design/prompt-claude-design-planning.md` est un prompt prêt à l'emploi qui décrit à Claude Design les seules briques autorisées (tokens, typo, radii, composants), pour qu'il propose des modifications transposables telles quelles. Écrit pour le module Planning, réutilisable pour les autres modules en changeant la couleur d'accent et la liste des composants. Premier usage : 8P dans `integration-agenda.md`.

### Helpers de permissions

`src/lib/permissions.js` centralise les règles d'accès du Trombinoscope (cf. section "Permissions fines" du module 1). Les pages et composants importent ces helpers plutôt que de tester `role` directement, ce qui rend les règles modifiables d'un seul endroit.

Depuis l'étape 11, `permissions.js` couvre aussi le RIB : `canViewCompta(role)` et `canEditCompta(role)`, miroirs React des fonctions Postgres `can_read_compta()` et `is_super_admin()` (cf. 11A).

Depuis l'étape 21, même pattern pour les Codes d'accès : `canAccessCodes(role)` et `canWriteCodes(role)`, miroirs de `can_read_codes()` et `can_write_codes()` (cf. 21A-2).

### Helpers Storage

`src/lib/storageOpen.js` (introduit en étape 15 bis) centralise la logique d'ouverture des fichiers stockés dans Supabase Storage. Expose `openOrDownload({ supabase, bucket, storagePath, filename, mimeType })` qui choisit dynamiquement la meilleure stratégie selon le type de fichier et le contexte d'exécution :

- Fichier non previewable → téléchargement Blob (préserve les accents et l'encodage UTF-8 du nom de fichier)
- Fichier previewable + PWA installée (iOS standalone) → téléchargement Blob, pour contourner le blocage Safari sur `window.open()` et `<a target="_blank">` après une opération asynchrone (conséquence : les liens d'un PDF ne s'ouvrent pas dans l'aperçu iOS — cf. limitations, et les notes de Cabinet pratique)
- Fichier previewable + navigateur classique → ouverture dans un nouvel onglet via URL signée

Expose aussi `isPreviewable(mimeType)` (factorisé : était dupliqué dans 4 helpers de module) et `isStandaloneMode()` (détection PWA installée combinant `matchMedia('(display-mode: standalone)')` et `navigator.standalone` iOS).

Les 5 helpers de module (`cabinetStorage.js`, `simStorage.js`, `evenementStorage.js`, `discussionStorage.js`, `immobilierStorage.js`) délèguent désormais leur fonction `openXxxFile` ou `openAttachment` à `openOrDownload`. Les signatures publiques sont inchangées — les composants appelants n'ont pas été modifiés.

Depuis l'étape 19, `storageOpen.js` expose aussi `isImage(mimeType)` et `createSignedImageUrl({ supabase, bucket, storagePath, expiresIn })`, utilisés par la visionneuse d'image intégrée. Le hook transverse `src/hooks/useImageViewer.js` orchestre, pour les modules « Drive », le routage « image → visionneuse, autre → ouverture classique » et fournit les props prêtes à étaler sur `ImageViewerModal`.

`src/lib/avatarStorage.js`, `src/lib/avatarCache.js` et `src/lib/imageCompress.js` (introduits en étape 16B) gèrent le pipeline complet des photos de profil. `avatarStorage` : wrappers Supabase Storage pour le bucket `avatars` (upload upsert sur path flat `{userId}.jpg`, delete, génération d'URL signée 2h). `avatarCache` : cache mémoire des URL signées avec TTL 1h, coalescence des Promises concurrentes (50 composants qui demandent le même avatar en même temps → un seul appel Supabase). `imageCompress` : compression canvas API native (pas de dépendance) vers JPEG carré avec dégradation de qualité par paliers si le résultat dépasse la taille cible. Le hook `src/hooks/useAvatarUpload.js` orchestre le pipeline complet (compress → upload → update DB → invalidate cache).

### Composants Branding

`src/components/common/LogoOmnes.jsx` (introduit en étape 15 ter) affiche le mark Omnès Médecins teinté dans n'importe quelle couleur du DS, sans dépendre d'une bibliothèque d'icônes ni d'un SVG. Technique : un seul PNG noir opaque (`public/watermark-mask.png`, ~16 ko) est utilisé en `mask-image` CSS, colorisé via `background-color`. Une seule image, n couleurs. Props : `color` (clé DS ou valeur CSS libre), `width`, `height`, `opacity`, `className`, `style`. Le composant inclut les préfixes `-webkit-mask-*` requis pour Safari/iOS (PWA).

`src/components/common/HeaderWatermark.jsx` (introduit en étape 15 ter) est un wrapper de `LogoOmnes` qui positionne le logo en filigrane dans un header sticky. Le composant est en `position: absolute` à droite, `pointer-events-none`, `select-none` ; il ne capte ni clics ni sélection. Props : `color`, `size` (`sm` / `md` / `lg`), `opacity` (défaut 0.18), `offsetRight` (défaut -10 px pour effet « déborde »), `verticalAlign` (`center` par défaut / `top` pour les headers multi-lignes type BoardPage). Le header parent doit avoir `relative overflow-hidden`, et les éventuels `<div>` enfants doivent avoir `relative z-10` (pattern défensif d'empilement pour que les boutons restent au-dessus du watermark). Depuis l'étape 15 quater, une prop booléenne `fill` fait que le logo épouse toute la hauteur du header (largeur dérivée du ratio via `aspect-ratio`), `offsetRight` servant alors à le recentrer : c'est le réglage `fill offsetRight={64}` désormais utilisé sur tous les headers de l'app. Par ailleurs, `LogoOmnes` est aussi employé en direct comme filigrane de fond derrière les messages dans les vues carte de Discussion et Immobilier, et comme 2e signature en bas à gauche de la Home.

Distinction d'usage entre les deux composants :
- `HeaderWatermark` : filigrane d'arrière-plan dans le header des pages module et utilitaires (Trombinoscope, Annuaire, Cabinet pratique, Discussion, Événements, SIM, Immobilier, Profil, Recherche).
- `LogoOmnes` direct : élément d'identité de marque sur la Home (taille 320×128, opacité 0.07, position custom débordant à droite). Sémantique différente — c'est une signature, pas un filigrane.

---

## Structure du projet

```
omnes-orga/
├── public/
│   ├── favicon.ico
│   ├── apple-touch-icon.png
│   ├── pwa-192x192.png
│   ├── pwa-512x512.png
│   ├── pwa-maskable-512x512.png
│   ├── screenshot-mobile.png
│   ├── screenshot-desktop.png
│   ├── offline.html
│   ├── logo-omnes.webp
│   └── watermark-mask.png          ← masque CSS pour LogoOmnes (étape 15 ter)
├── docs/
│   ├── cabinet-medical-app.md      ← ce fichier
│   ├── integration-agenda.md       ← doc de référence du module Agenda (étape 22)
│   ├── desiderata.yaml             ← contraintes du roulement des associés (référence pour l'import Excel)
│   ├── planning-actuel_2025-12.xlsx / planning-V2_2026-07.xlsx ← jeux de test du parseur de roulement (2 formats)
│   └── sql/                        ← scripts SQL versionnés (4B-1, 4B-2, 5A-1, 5A-2, ..., 11A-1-profiles-compta-rls.sql)
├── src/
│   ├── App.jsx                     ← routing react-router-dom
│   ├── main.jsx                    ← BrowserRouter wrapper
│   ├── index.css                   ← Tailwind directives
│   ├── components/
│   │   ├── ProtectedRoute.jsx
│   │   ├── annuaire/
│   │   │   └── EntreeAnnuaireForm.jsx
│   │   ├── common/
│   │   │   ├── ConfirmDialog.jsx
│   │   │   ├── HeaderWatermark.jsx          ← etape 15 ter
│   │   │   ├── InstallPromptModal.jsx       ← etape 12E
│   │   │   ├── LogoOmnes.jsx                ← etape 15 ter
│   │   │   ├── OfflineBanner.jsx            ← etape 12D-bis
│   │   │   └── Pill.jsx
│   │   ├── home/
│   │   │   ├── HomeHeader.jsx
│   │   │   ├── ModuleTile.jsx
│   │   │   └── ActivityList.jsx
│   │   ├── layout/
│   │   │   ├── AppLayout.jsx
│   │   │   ├── BottomNav.jsx
│   │   │   └── Filigrane.jsx
│   │   └── trombinoscope/
│   │       ├── MedecinCard.jsx
│   │       ├── MedecinForm.jsx
│   │       └── MedecinCompta.jsx            ← etape 11C (section RIB)
│   ├── hooks/
│   │   ├── useAuth.js
│   │   ├── useRole.js
│   │   ├── useMedecins.js          ← liste filtrée actif=true
│   │   ├── useMedecin.js           ← fiche unique, ne filtre pas actif
│   │   ├── useEntreesAnnuaire.js   ← liste annuaire avec auteur joint
│   │   ├── useEntreeAnnuaire.js    ← fiche annuaire unique
│   │   ├── useProfilCompta.js      ← etape 11B (lecture RIB d'un médecin)
│   │   ├── useOnlineStatus.js      ← etape 12D-bis
│   │   └── useInstallPrompt.js     ← etape 12E
│   ├── lib/
│   │   ├── supabaseClient.js
│   │   ├── modules.js              ← ROLES, ROLE_LABELS, MODULES, getVisibleModules
│   │   ├── permissions.js          ← helpers d'autorisation Trombinoscope (+ RIB : canViewCompta / canEditCompta, etape 11B)
│   │   └── storageOpen.js          ← helper transverse d'ouverture/téléchargement de fichiers Supabase Storage (étape 15 bis)
│   ├── modules/
│   │   └── agenda/                 ← module Agenda en TypeScript (étape 22, cf. integration-agenda.md) : App.tsx, 41 composants, lib/supabase.ts = client du projet Planning
│   └── pages/
│       ├── Login.jsx
│       ├── Home.jsx
│       ├── Trombinoscope.jsx
│       ├── MedecinDetail.jsx
│       ├── Recherche.jsx           ← etape 4-bis
│       ├── Profil.jsx              ← etape 4-bis
│       ├── Annuaire.jsx            ← etape 5
│       ├── EntreeAnnuaireDetail.jsx ← etape 5
│       ├── EntreeAnnuaireNouvelle.jsx ← etape 5
│       └── Installer.jsx           ← etape 12E
├── vite.config.js
├── tailwind.config.js
├── .env
├── .env.example
└── README.md
```

**Fichiers à venir (étapes ultérieures)** : hooks `useNotifications` ; lib `firebase.js` (étape 14 — notifications push FCM).

---

## Variables d'environnement requises

```env
VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_ANON_KEY=votre_clé_anon
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_PROJECT_ID=...
VITE_FIREBASE_MESSAGING_SENDER_ID=...
VITE_FIREBASE_APP_ID=...
VITE_FIREBASE_VAPID_KEY=...

# Module Agenda — projet Supabase Planning (temporaire jusqu'à la migration, étape 7 du plan agenda)
VITE_AGENDA_SUPABASE_URL=https://xxxx.supabase.co
VITE_AGENDA_SUPABASE_ANON_KEY=clé_anon_du_projet_planning
```

---

## Plan de développement (ordre recommandé)

1. ✓ **Étape 1 — FAITE** — Init React + Vite + Tailwind avec palette Omnès, polices Google Fonts (Inter + Archivo), mode prudent Claude Code activé.
2. ✓ **Étape 2 — FAITE** (sous-étapes 2A → 2E)
   - 2A : Compte + projet Supabase "OMNES ORGA"
   - 2B : Table `profiles` avec contraintes
   - 2C-1 : Table `profiles_compta` avec contraintes
   - 2C-2 : RLS + 5 policies sur `profiles`
   - 2C-3 : RLS + 7 policies sur `profiles_compta`
   - 2D : Frontend connecté à Supabase via `supabaseClient.js`
   - 2E : Auth complète (signup / signin / signout) + trigger `on_auth_user_created`
3. ✓ **Étape 3 — FAITE** — Home avec grille 7 modules colorés, filigrane SVG décoratif, bottom nav 3 onglets (état local), masquage des modules selon le rôle, mini-écran Profil temporaire.
4. ✓ **Étape 4 — FAITE** (sous-étapes 4A → 4D, sauf création de médecin volontairement reportée)
   - 4A : Routing react-router-dom v6 (BrowserRouter, Routes, ProtectedRoute, Outlet)
   - 4B : Données de test (3 médecins fictifs) + 2 nouveaux champs `jours_disponibles` + `notes_internes` (scripts SQL versionnés `docs/sql/4B-1` et `docs/sql/4B-2`)
   - 4C : Affichage cartes en lecture seule + tri alphabétique + filtre `actif=true`
   - 4C-bis : Visibilité fine (`canViewNotes`, `canViewSchedule`) avec sécurité par défaut
   - 4D-1 : Audit + plan
   - 4D-2 : Hook `useMedecin` + Page `MedecinDetail` (lecture seule)
   - 4D-3 : `MedecinForm` + mode édition (toggle view/edit sur la même page)
   - 4D-4 : `ConfirmDialog` + soft delete (désactiver / réactiver)
   - 4D-5 : Tests fonctionnels + commit
   4-bis. ✓ **Étape 4-bis — FAITE** — Refacto BottomNav + pages /recherche et /profil
  - Migration de la BottomNav vers `<NavLink>` de react-router-dom (fin de la simulation par `useState` local).
  - Création de la page `/profil` (infos compte + déconnexion, déplacés depuis `Home.jsx`).
  - Création de la page `/recherche` (input + filtre du Trombinoscope par nom/prénom/spécialité ; couvrira les autres modules au fil du projet).
  - Allègement de `Home.jsx` (~96 → ~36 lignes).
  - Refacto `AppLayout.jsx` (suppression des props `activeTab` et `onTabChange`, devenues inutiles).
5. ✓ **Étape 5 — FAITE** (sous-étapes 5A → 5H)
   - 5A : Table public.annuaire + RLS (4 policies) + index + trigger updated_at
   - 5B : Hooks useEntreesAnnuaire (liste avec auteur joint) + useEntreeAnnuaire (singulier)
   - 5C : Helpers canEditEntreeAnnuaire + canDeleteEntreeAnnuaire dans permissions.js
   - 5D-1 : Page /annuaire (liste basique) + tuile Home câblée
   - 5D-2 : Recherche texte (nom/catégorie/note) + filtre par catégorie + compteur
   - 5D-3 : Bouton + Ajouter + route /annuaire/nouveau
   - 5E : Composant EntreeAnnuaireForm (création + édition, auto-complete catégorie via datalist)
   - 5F : Page /annuaire/:id (détail + édition + suppression hard) + lignes cliquables
   - 5G : Page /annuaire/nouveau fonctionnelle (INSERT avec auteur_id, redirige vers la fiche créée)
   - 5H : Tests multi-rôles + mise à jour doc
6. **Étape 6** — Module Cabinet pratique (Drive)
   - 6.0. ✓ **FAITE** — Mise à jour design system : ajout des tokens `overlay` (couleur), `pill` (radius), `card`/`button`/`tile` (shadows) dans `tailwind.config.js` ; ajout de 10 classes typo composées dans `src/index.css` via `@layer components` (`.text-wordmark`, `.text-h1`, `.text-h2`, `.text-body-l`, `.text-body-m`, `.text-caption`, `.text-eyebrow`, `.text-tagline`, `.text-field-label`, `.text-button`).
   - 6A. ✓ **FAITE** — Setup Supabase Storage : bucket `cabinet-pratique` (privé, taille max 25 Mo, MIME types non restreints) + 4 Storage policies sur `storage.objects` (lecture pour tous les rôles authentifiés, écriture limitée à `super_admin` + `associe_gerant`) + test d'upload via dashboard. SQL archivé dans `docs/sql/6A-2-cabinet-pratique-storage-policies.sql`.
   - 6B. ✓ **FAITE** — Tables `cabinet_dossiers` (hiérarchie via `parent_id`, couleur symbolique avec CHECK sur 6 valeurs `bleu/gris/jaune/orange/rouge/vert`, `auteur_id` obligatoire, `ON DELETE RESTRICT` sur la self-référence) + `cabinet_fichiers` (id UUID utilisé aussi comme nom physique dans Storage, `taille_octets` ≤ 25 Mo via CHECK, `mime_type` libre) + RLS activé + 8 policies (4 par table, lecture pour tous, écriture pour `super_admin` + `associe_gerant`) + 2 index sur `parent_id` / `dossier_id` + fonction `handle_updated_at()` + 2 triggers `BEFORE UPDATE`. SQL archivé dans `docs/sql/6B-1-cabinet-pratique-create-tables.sql`, `docs/sql/6B-2-cabinet-pratique-rls-policies.sql`, `docs/sql/6B-3-cabinet-pratique-index-triggers.sql`.
   - 6C. ✓ **FAITE** — Hooks `useDossiersEnfants(parentId)` et `useFichiersDossier(dossierId)` dans `src/hooks/`. Pattern aligné sur `useEntreesAnnuaire` (état `data/loading/error`, `refetch` via `reloadKey`, cleanup `let active`, jointure `auteur:profiles!auteur_id(prenom, nom)`). Subtilité : `null`/`undefined` traités comme « racine » via `.is('parent_id', null)` / `.is('dossier_id', null)` (PostgREST n'accepte pas `.eq()` avec `null`).
   - 6D. ✓ **FAITE** — Helpers `canEditCabinet(role)` + `canDeleteCabinet(role)` dans `src/lib/permissions.js`. Signature à un seul paramètre `role` (pas de logique d'auteur, contrairement à Annuaire) : seuls `super_admin` et `associe_gerant` peuvent éditer/supprimer, indépendamment du créateur. Cohérent avec les Storage policies (6A-2) et les RLS policies (6B-2) — les 3 couches (RLS, Storage, helpers React) appliquent la même règle.
   - 6E-1 : Page `/cabinet` racine + tuile Home câblée (affichage des dossiers et fichiers de la racine, sans navigation arborescente pour l'instant).
   - 6E-2 : Navigation arborescente — route `/cabinet/:dossier_id` + breadcrumb (fil d'Ariane), clic sur un dossier descend dedans.
   - 6E-3. ✓ **FAITE** — Recherche dans tout le cabinet (étendu par rapport au plan initial : passé d'une recherche scopée au dossier courant à une recherche globale, avec affichage de l'emplacement de chaque résultat). Hook `useCabinetSearch(term)` dans `useCabinet.js`, normalisation insensible casse + accents via `s.toLowerCase().normalize('NFD').replace(/\u0300-\u036f/g, '')`. Compteur d'éléments par dossier **non implémenté** (déféré : décision produit, pas de besoin actuel).
   - 6E-4. ✓ **FAITE** — Boutons « + Nouveau dossier » et « + Importer » dans la toolbar de `DrivePage`. **Divergence avec le plan** : pas de route dédiée `/cabinet/:dossier_id/nouveau-dossier`, on utilise une modale bottom-sheet `NewFolderModal` rendue via React Portal (UX plus moderne, pas de changement d'URL pour une simple création).
   - 6F. ✓ **FAITE** — `UploadModal` dans `src/features/cabinet/`. Drag & drop + click-to-pick, validation taille ≤ 25 Mo client-side, upload vers `cabinet-pratique` avec UUID comme path flat, INSERT dans `cabinet_fichiers`, rollback automatique de l'orphelin Storage si l'INSERT échoue. Spinner pendant l'envoi (pas de barre de progression réelle — limitation du client Supabase JS).
   - 6F-bis. ✓ **FAITE (bonus, hors plan initial)** — Téléchargement et preview-or-download. Helper `cabinetStorage.js` avec `downloadCabinetFile` (stratégie Blob pour préserver les noms UTF-8 incluant les formes NFD macOS) et `openCabinetFile` (preview dans un nouvel onglet via URL signée si MIME est previewable : PDF, image, video, audio, texte ; téléchargement sinon).
   - 6G. ✓ **FAITE** — Menu fichier (« ⋮ ») via `ActionsMenu` bottom-sheet. Actions : Renommer (`RenameModal`), Télécharger (force le download via `downloadCabinetFile`), Supprimer (`DeleteConfirmModal` avec DELETE en DB + cleanup best-effort du bucket Storage).
   - 6H. ✓ **FAITE** — Menu dossier (« ⋮ ») via le même `ActionsMenu`. Actions : Renommer, Supprimer. Garde-fou non vide géré côté SQL via `ON DELETE RESTRICT` sur les FK ; le code Postgres 23503 (foreign_key_violation) est intercepté et traduit en message utilisateur clair.
   - 6I. ❌ **PARTIEL** — Tests multi-rôles à faire en rôle remplaçant (lecture seule). Cas limites testés : fichier > 25 Mo (rejet client), dossier non vide (refus de suppression avec message clair). Mise à jour doc faite ici.
   - 6 bis. ✓ **FAITE le 17/12/2026** — Notes dans Cabinet pratique (titre + texte libre, liens cliquables), cf. section du module 3. Table `cabinet_notes` créée en prod par `6bis-1`. Essai Mac OK (note Doctolib créée par Matthieu) ; essai iPhone en appli installée après mise en production.
7. **Étape 7** — Module Discussion (tableaux + invitations + chat temps réel)
   - 7A — Fondations : migration SQL (6 tables : `discussion_boards`, `discussion_board_members`, `discussion_cards`, `discussion_messages`, `discussion_attachments`, `discussion_card_reads`), policies RLS via helpers SQL (`is_board_member`, `is_board_owner`, `can_create_discussion_board`), trigger `last_activity_at` sur insert message, bucket Storage `discussion-attachments`, helpers JS de permissions dans `src/lib/permissions.js` (`canCreateBoard`, `canInviteToBoard`, `canCreateCard`, `canEditCard`, `canArchiveBoard`, `canDeleteBoard`), hook `useDiscussion.js` dans `src/features/discussion/`, page `Discussion.jsx` (liste plate des tableaux où je suis membre, recherche, filtre Actifs / Archivés, état vide), création d'un tableau via modale bottom-sheet (titre + description + couleur parmi 6 swatches + invitation de participants multi-sélection depuis l'Annuaire), Realtime sur `discussion_boards` pour rafraîchir la liste.

#### Étape 7B — Vue d'un tableau + cartes (livrée)

**Livré :**
- Route `/discussion/:boardId` : vue d'un tableau, accessible au clic depuis la liste.
- Liste plate des cartes triées par dernière activité, avec onglets de filtre Ouvertes / Closes / Toutes.
- Header de tableau : retour, titre, avatars des membres, bouton « + Nouvelle carte » teinté de la couleur du tableau, menu trois-points (Renommer, Archiver / Désarchiver, Supprimer).
- Cartes : création, modification (titre + description), clôture / réouverture, suppression — via une modale détail légère en bottom-sheet.
- Realtime sur `discussion_cards` : la liste se rafraîchit quand un autre utilisateur ajoute ou modifie une carte.
- États gérés : chargement (skeleton), tableau vide, tableau introuvable / accès refusé, tableau archivé (bandeau).

**Écarts au plan initial :**
- La modale détail de carte est une **version légère sans chat** : elle sera remplacée en 7C par une vue plein écran intégrant le fil de discussion temps réel et les pièces jointes.
- Le menu d'actions d'une carte propose **Modifier / Clore-Rouvrir / Supprimer**, mais **pas Archiver** : la maquette ne prévoit pas de vue « cartes archivées », donc une carte archivée disparaîtrait sans recours. La capacité `archiveCard` existe dans le hook mais n'est pas exposée. « Clore » joue le rôle d'archivage doux (la carte reste consultable dans l'onglet Closes).

**Fichiers ajoutés :**
- Module Discussion : `useBoard.js`, `BoardPage.jsx`, `CardListItem.jsx`, `StatusBadge.jsx`, `CreateCardModal.jsx`, `CardDetailModal.jsx`, `BoardActionsMenu.jsx`, `RenameBoardModal.jsx`, `MemberAvatars.jsx`, `boardColors.js`.
- Transverses : `src/lib/profileFormat.js` (formatName, initials, normalizeForSearch), `src/lib/dateFormat.js` (formatRelativeDate), `src/components/ConfirmModal.jsx` (modale de confirmation générique).
- Permission ajoutée : `canEditBoard` (renommer un tableau).

**Correctifs réalisés au passage :**
- Recherche du Trombinoscope rendue insensible aux accents (réutilise `normalizeForSearch`).
- `Discussion.jsx` : helpers locaux dédupliqués au profit des modules transverses.

**À traiter en 7C :**
- Correctif SQL : ajouter une policy RLS `discussion_board_members_update` (absente du SQL 7A) pour autoriser un utilisateur à mettre à jour son `last_read_at` — prérequis du tracking lu / non-lu.
- Vue carte plein écran, chat temps réel, pièces jointes, passage en lecture seule des cartes closes, tracking lu / non-lu.

   - 7B — Vue tableau + cartes : page `DiscussionBoard.jsx` (route `/discussion/:boardId`), sous-header avec `MemberStack` (4 avatars chevauchés + pastille `+N`) et CTA `+ Nouvelle carte`, filtre segmenté `Ouvertes / Closes / Toutes`, liste plate de cartes avec aperçu (titre, badge statut, dernier message, compteur de non lus), CRUD carte (créer, modifier, archiver, basculer statut), gestion des membres du tableau (modale inviter / désinviter / quitter), archivage du tableau côté créateur + super_admin, Realtime sur `discussion_cards` pour rafraîchir la liste.

#### Étape 7C — Vue carte + chat temps réel (livrée)

**Livré :**
- Route `/discussion/:boardId/:cardId` : vue d'une carte en page plein écran, ouverte au clic depuis la liste des cartes du tableau.
- La vue carte est une page autonome, sans `AppLayout` ni barre de navigation : comportement type écran de conversation de messagerie.
- Fil de discussion temps réel : envoi de messages, édition et suppression de ses propres messages, séparateurs de jour dans le fil.
- Composer : zone de saisie à hauteur automatique, envoi par bouton (la touche Entrée fait un retour à la ligne). Une carte close passe le fil en lecture seule.
- Description de carte repliable, dépliée par défaut.
- Menu d'actions de la carte (modifier, clore / rouvrir, supprimer) accessible depuis la vue carte.
- Suivi lu / non-lu à deux niveaux : compteur de messages non lus par carte sur les tiles du tableau, et point coloré du tableau dans la liste `/discussion` qui s'éteint à l'ouverture du tableau.
- Tile de carte complétée : aperçu du dernier message (« Prénom N. : … »), compteur total de messages, badge de non-lus.

**Côté base de données :**
- Fonction RPC `mark_board_read(p_board_id)` en `SECURITY DEFINER`, qui met à jour le seul champ `last_read_at` de la ligne `discussion_board_members` de l'appelant. Fichier `docs/sql/7C-1-mark-board-read.sql`, appliqué via le dashboard Supabase.

**Écarts au plan initial :**
- La vue carte est une page routée plein écran, et non une vue intégrée à `AppLayout` : choix assumé pour un comportement de type messagerie.
- Le suivi lu / non-lu côté tableau passe par la fonction RPC `mark_board_read` et non par une policy RLS `UPDATE` sur `discussion_board_members` (envisagée en note de fin de 7B). Une policy `UPDATE` aurait laissé un membre modifier son propre champ `role` et donc s'auto-promouvoir owner ; la fonction `SECURITY DEFINER` ne touche que `last_read_at` et écarte ce risque.
- La modale détail légère `CardDetailModal.jsx` (livrée en 7B) est supprimée, remplacée par la vue carte plein écran.
- Pièces jointes : aucune dans les messages. Les pièces jointes de carte sont reportées à une étape 7D dédiée (l'infrastructure SQL et Storage existe déjà depuis 7A).

**Fichiers ajoutés :**
- Module Discussion : `useCard.js`, `CardPage.jsx`, `CardMessage.jsx`, `CardComposer.jsx`, `CardActionsMenu.jsx`, `EditCardModal.jsx`.
- Page : `src/pages/DiscussionCard.jsx`.
- SQL : `docs/sql/7C-1-mark-board-read.sql`.

**Fichiers modifiés :**
- `useBoard.js` : charge les messages et les lectures de chaque carte, calcule les compteurs (messages, non-lus) et l'aperçu du dernier message ; marque le tableau lu via `mark_board_read`.
- `BoardPage.jsx` : alimente les tiles de cartes (aperçu, compteur, badge de non-lus).
- `dateFormat.js` : ajout de `formatTime` et `formatDayLabel`.
- `profileFormat.js` : ajout de `formatShortName` (« Prénom N. »).
- `App.jsx` : route `/discussion/:boardId/:cardId`.
- `DiscussionBoard.jsx` : navigation vers la page carte au lieu de la modale, retrait de `CardDetailModal`.

**Fichier supprimé :**
- `CardDetailModal.jsx`.

**Correctifs réalisés au passage :**
- Couleurs des avatars de membres alignées sur le Trombinoscope : `MemberAvatars` calcule sa couleur à partir du nom du profil, comme `MedecinCard`, et non plus à partir de l'identifiant.
- Titre de carte : ajout de `break-words` pour gérer proprement un titre sans espaces.

**À traiter en 7D :**
- Pièces jointes de carte : upload vers le bucket `discussion-attachments`, helpers `discussionStorage.js` calqués sur `cabinetStorage.js`, affichage en chips sous la description de la carte. L'infrastructure SQL (table `discussion_attachments`, bucket et policies Storage) existe depuis 7A.

   - 7C — Chat dans la carte : ouverture d'une carte en bottom-sheet plein écran (Portal, pattern Cabinet), header avec poignée de drag (swipe-down pour fermer), description collapsible, pièces jointes de carte en chips horizontales scrollables, fil de messages style WhatsApp (bulles asymétriques, mes messages alignés droite en couleur du tableau, autres alignés gauche en `carte` + bordure), séparateurs de date flottants (HIER / AUJOURD'HUI / LUN. 14 AVR.), statut d'envoi (`sending` icône `Clock` / `sent` icône `CheckCheck`), composer sticky avec textarea autosizing + bouton trombone + bouton send, **optimistic UI** sur envoi (insertion locale `sending` → remplacement par version Supabase), Supabase Realtime sur `discussion_messages`, édition / suppression de mes propres messages (menu contextuel), pièces jointes dans message (upload via helper dédié type `discussionStorage.js`, preview / download via Blob), marquage automatique « lu » à l'ouverture (upsert sur `discussion_card_reads`), gestion clavier mobile via `visualViewport.resize` (variable CSS `--keyboard-offset` sur le composer), auto-scroll bas si user en bas (sinon bouton flottant « ↓ N nouveaux messages »).

#### Étape 7D — Pièces jointes de carte (livrée)

**Livré :**
- Section « Pièces jointes » sous la description de chaque carte.
- Ajout de fichiers avec sélection multiple ; suppression de ses propres pièces jointes (avec confirmation inline).
- Ouverture d'une pièce jointe : prévisualisation dans un nouvel onglet pour les types affichables (images, PDF), téléchargement avec nom de fichier propre pour les autres (Word, Excel, PowerPoint, Pages, Numbers, Keynote).
- Formats acceptés : images (jpg, png, gif, webp, heic), PDF, bureautique Microsoft et Apple iWork. Taille maximale de 25 Mo par fichier, validée côté application et côté bucket.
- Realtime : l'ajout ou la suppression d'une pièce jointe se reflète en direct chez les membres consultant la même carte.

**Côté base de données :**
- `discussion_attachments` ajoutée à la publication Realtime ; limite de taille du bucket `discussion-attachments` fixée à 25 Mo. Fichier `docs/sql/7D-1-attachments-realtime.sql`.
- L'infrastructure (table `discussion_attachments`, bucket et policies Storage) existait depuis 7A.

**Décisions :**
- Les pièces jointes sont rattachées aux cartes uniquement, pas aux messages.
- Carte close = lecture seule totale : les pièces jointes restent consultables et téléchargeables, mais on ne peut ni en ajouter ni en supprimer. Ce blocage est appliqué côté interface (la RLS ne l'impose pas pour les pièces jointes).
- La suppression d'une pièce jointe est réservée à celui qui l'a déposée (imposé par la RLS).
- Ouverture des fichiers via une URL signée dans un nouvel onglet plutôt qu'un téléchargement forcé : plus confortable, en particulier sur mobile pour les images et les PDF.

**Fichiers ajoutés :**
- Module Discussion : `discussionStorage.js`, `AttachmentChip.jsx`, `CardAttachments.jsx`.
- SQL : `docs/sql/7D-1-attachments-realtime.sql`.

**Fichiers modifiés :**
- `useCard.js` : chargement des pièces jointes, mutations d'ajout et de suppression, Realtime.
- `CardPage.jsx` : intégration de la section pièces jointes entre la description et le fil.
- `DiscussionCard.jsx` : branchement des pièces jointes sur la vue carte.

**Limitations connues :**
- Ajouter une pièce jointe ne met pas à jour `last_activity_at` de la carte (le trigger SQL ne couvre que les messages) : une pièce jointe ajoutée ne fait pas remonter la carte ni n'allume le point de non-lu.
- À la suppression d'une carte, la cascade SQL efface les lignes `discussion_attachments` mais pas les fichiers du bucket Storage : ces fichiers deviennent orphelins — inaccessibles (sans fuite de données), simplement de l'espace de stockage perdu.

Le module Discussion est désormais complet (étapes 7A à 7D).

   - 7D — Polish : recherche globale étendue à Discussion (titres tableaux + cartes), compteurs de non lus persistants (point coloré niveau tableau via `discussion_board_members.last_read_at`, compteur numérique niveau carte via `discussion_card_reads`), états vides illustrés (liste tableaux vide, tableau sans cartes, filtre Closes vide, chat vide), tests multi-utilisateurs (permissions par rôle, Realtime cross-session, edge cases invitation / désinvitation / carte close).
8. ✓ **Étape 8 — FAITE** — Module Événements (sous-étapes 8A → 8H)
   - 8A : Schéma SQL — tables `evenements`, `evenement_fichiers`, `evenement_reponses` + RLS (10 policies) + index + triggers + Realtime sur `evenements` + bucket Storage `evenements` + 3 storage policies. Colonne `couleur` ajoutée en 8A-5. SQL versionné `docs/sql/8A-1` à `8A-5`.
   - 8B : Helpers de permissions (`canCreateEvenement`, `canEditEvenement`, `canDeleteEvenement`, `canRespondToSondage`) + hooks `useEvenements` / `useEvenement` + helper `evenementStorage.js`.
   - 8C : Page liste `/evenements` (recherche, filtre À venir / Passés, bloc-date coloré, état vide) + tuile Home câblée.
   - 8D : Modale `EvenementFormModal` (création) avec `ColorPicker` et interrupteur sondage.
   - 8E : Page détail `/evenements/:id` (résumé, description, menu trois-points) + édition + suppression (`ConfirmDialog`).
   - 8F : Section documents (hook `useEvenementFichiers`, `EvenementUploadModal`, liste avec icônes par type, téléchargement, suppression).
   - 8G : Sondage de présence (hook `useSondage`, `PollSection` Oui / Non / Peut-être, optimistic UI, résultats).
     - **Correctif du 03/11/2026** : dans la liste des réponses, « + N autres » était un simple texte, donc les noms au-delà du 5e restaient inaccessibles. C'est désormais un bouton qui déroule la liste complète (« Voir moins » pour replier), indépendamment pour chaque groupe Oui / Non / Peut-être (sous-composant `PollGroup`).
   - 8H : Tests multi-rôles + mise à jour doc.
9. ✓ **Étape 9 — FAITE** (sous-étapes 9A → 9G) — Module SIM (Drive restreint)
   - 9A : Fondations SQL — tables `sim_dossiers` + `sim_fichiers`, fonction `is_sim_member()` `SECURITY DEFINER`, RLS + 8 policies (SELECT/INSERT par rôle, UPDATE/DELETE par rôle + auteur), bucket Storage `sim` (privé, 25 Mo) + 3 storage policies. Scripts archivés dans `docs/sql/9A-1` à `9A-5`.
   - 9B : Fondations React — helpers `canAccessSim` / `canEditSim` / `canDeleteSim` dans `permissions.js`, hooks `useSimRoot` / `useSimFolder` + helper `filterByTerm` (`useSim.js`), helper `simStorage.js` (open, download, removeBlob).
   - 9C : Page racine `/sim` — `Sim.jsx` avec garde d'accès et décoration par élément (calcul de `canEdit`/`canDelete`/`canMenu` par dossier et fichier), 6 composants `features/sim/` adaptés de Cabinet pratique (`DrivePage` avec props `subtitle` et `accent`, `NewFolderModal`, `UploadModal`, `ActionsMenu` qui masque les actions interdites, `RenameModal`, `DeleteConfirmModal`). Route `/sim` dans `App.jsx`, navigation de la tuile SIM ajoutée dans `Home.jsx`.
   - 9D : Navigation arborescente — page `SimFolder.jsx` (route `/sim/:id`) calquée sur `CabinetFolder.jsx`, breadcrumb 2 segments, redirection vers `/sim` si dossier introuvable, décoration par auteur identique à la racine.
   - 9G : Tests multi-rôles formels + mise à jour de la documentation.
10. ✓ **Étape 10 — FAITE** (sous-étapes 10A → 10D + alignement visuel 10D-2-bis) — Module Immobilier
    - 10A : Fondations SQL — 6 tables `immobilier_*`, 5 fonctions SECURITY DEFINER (`is_immobilier_member`, `is_immobilier_board_member`, `is_immobilier_board_owner`, `can_create_immobilier_board`, `mark_immobilier_board_read`), trigger auto-owner, RLS + 21 policies, bucket Storage `immobilier-attachments` (privé, 25 Mo), Realtime sur 4 tables, REPLICA IDENTITY FULL. Helpers permissions React + hook racine `useImmobilier`. Stub de route + tuile Home conditionnelle.
    - 10B : Page liste `/immobilier` (recherche, filtre Actifs/Archivés, tile cliquable) + modale création tableau (ColorPicker 6 swatches + MemberPicker filtré non-remplaçants).
    - 10C-1 : Vue tableau `/immobilier/:boardId` (header avec avatars, filtre Ouvertes/Closes/Toutes, CTA `+ Carte` teinté, CRUD cartes via modale d'édition légère).
    - 10C-2a : Menu trois-points tableau (Modifier, Archiver/Désarchiver, Supprimer en super_admin uniquement) + bandeau « tableau archivé » + redirection après suppression.
    - 10C-2b : Modale gestion participants (liste membres avec badge owner, désinvitation, invitation multi-sélect via MemberPicker avec `excludeIds`) + action « Quitter le tableau » + garde-fou dernier owner.
    - 10D-1 : Vue carte plein écran `/immobilier/:boardId/:cardId` (sans AppLayout), fil de messages temps réel via `useCard`, envoi/édition/suppression de ses messages, séparateurs de jour, carte close = lecture seule, tracking lu/non-lu à deux niveaux (compteur par carte, point coloré par tableau), tile carte enrichie (dernier message + compteur).
    - 10D-2a : Pièces jointes — helper `immobilierStorage.js` (validation taille + types calqués sur Discussion 7D), `AttachmentChip` (preview ou download selon MIME), `CardAttachments` (chips horizontales scrollables, bouton d'ajout, suppression auteur uniquement, désactivés si carte close). REPLICA IDENTITY FULL ajouté pour propagation des DELETE en Realtime. Suppressions optimistes côté client pour latence perçue.
    - 10D-2b : Recherche globale `/recherche` étendue à Immobilier (tableaux + cartes) **et à Discussion** (rattrapage d'une dette annoncée en 7D). Affichage par sections (Médecins / Discussion / Immobilier) avec compteur. Normalisation des noms anglais Discussion vers le français côté affichage.
    - 10D-2c : Tests multi-rôles formels + mise à jour de la doc + clôture commit.
    - 10D-2-bis : Alignement visuel sur Discussion en 4 sous-blocs :
      - 10D-2-bis-a : fondations (correction signature helpers profileFormat, MemberAvatars utilise getAvatarPalette centralisé pour cohérence inter-modules — clé `${prenom} ${nom}`).
      - 10D-2-bis-b1 : StatusBadge en dot+label sans fond ; immobilierColors expose les 5 classes (cta, bubble, tileBg, tileText, dot) au lieu de (bg, text, ring).
      - 10D-2-bis-b2 : CardTile refondue (statut+titre+chevron+unread / aperçu / méta avec compteur messages et date), header de tableau en 3 lignes avec onglets et compteurs intégrés, EmptyBoard riche et BoardSkeleton.
      - 10D-2-bis-c1 : header vue carte avec badge statut au-dessus du titre, composer avec bouton Send circulaire + spinner Loader2, plus d'alert() natif. **Fix collatéral** : `useCard.setCardStatus` avec mise à jour optimiste (corrige bug où le composer restait visible après clôture de carte).
      - 10D-2-bis-c2 : refonte CardMessage (retrait avatar latéral, édition inline avec textarea dans la bulle, confirmation suppression inline en zone rouge, mention « modifié · 14:32 », menu actions en texte sous bulle, plus de prompt()/confirm()/alert() natifs). **Fix collatéral** : zone scrollable du fil sur `bg-carte` au lieu de `bg-fond` pour que les bulles `bg-fond` des autres ressortent.
      - 10D-2-bis-c3 : finitions PJ (état vide explicite « Aucune piece jointe. » en italique, suppression via ConfirmModal au lieu de confirm() natif). Nettoyage similaire de la suppression de carte dans CardPage.
      - 10D-2-bis-d : refonte de la page liste `/immobilier` (bouton + rond canard, sous-header « Mes tableaux · N » avec filtre Actifs/Archives discret, tile en item de liste avec icône bulle colorée, divide-y, état vide riche et skeleton). Ajout de `openCardsCount` et `membersCount` dans `useImmobilier`.
    - Spécificités Immobilier préservées : accent canard, déroulement horizontal des PJ, sous-titre du tableau parent dans la vue carte.
11. ✓ **Étape 11 — FAITE** (sous-étapes 11A → 11E) — Page Profil + gestion des RIB (`profiles_compta`)
    - 11A : Réécriture RLS de `profiles_compta`. Abandon du modèle 2C « chacun gère sa propre ligne » au profit d'un modèle centralisé : SELECT pour super_admin / associe_gerant / associe ; INSERT / UPDATE / DELETE pour super_admin uniquement. 2 fonctions SECURITY DEFINER (`is_super_admin()`, `can_read_compta()`) sur le pattern de `is_sim_member()`. 4 policies (une par commande). SQL archivé `docs/sql/11A-1-profiles-compta-rls.sql` (répare au passage l'absence d'archivage SQL de l'étape 2C).
    - 11B : Hook `useProfilCompta(profileId)` (lecture d'une ligne RIB, pattern calqué sur `useEntreeAnnuaire`) + helpers `canViewCompta(role)` / `canEditCompta(role)` dans `permissions.js` (miroirs React des fonctions Postgres).
    - 11C : Section RIB dans la fiche médecin. Composant `MedecinCompta` monté dans `MedecinDetail` (mode lecture), visible si `canViewCompta`. Lecture seule pour associe / associe_gerant, édition inline (ajout / modif / suppression via ConfirmDialog) pour super_admin. Upsert sur la PK `id` (= id médecin, FK profiles). Validation IBAN mod-97 (ISO 13616) sans dépendance externe.
    - 11D : Refonte de la page `/profil` au standard DS (header sticky, bloc identité centré avec avatar/rôle, sections en cartes, classes typo composées). Comportement inchangé (infos compte, lien Installer, déconnexion). Pas de RIB dans Profil — le RIB vit exclusivement dans le Trombinoscope.
    - 11E : Tests multi-rôles + mise à jour doc.
12. ✓ **Étape 12 — FAITE** (sous-étapes 12A → 12F) — Configuration PWA complète
    - 12A : Setup `vite-plugin-pwa` (mode `autoUpdate`, `devOptions.enabled` pour tester en dev) + premier build qui génère `dist/sw.js`, `dist/workbox-*.js` et `dist/manifest.webmanifest`.
    - 12B : Génération des 5 icônes PWA à partir du logo source Omnès Orga (PNG 500×500). Tailles produites : `pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png` (logo centré avec marge 10% pour la safe zone Android), `apple-touch-icon.png` (180×180), `favicon.ico` (multi-sizes 16+32). Toutes déposées dans `public/`.
    - 12C : Manifest complet — `name`, `short_name`, `description`, `theme_color` marine (#1a3a52), `background_color` fond (#F5F7F9), `display: standalone`, `orientation: portrait`, `start_url: /`, `scope: /`, `lang: fr`, `categories: [medical, productivity, business]`, 3 icônes (any + maskable). Balises `<link rel="apple-touch-icon">`, `<meta name="apple-mobile-web-app-capable">` et `<meta name="theme-color">` ajoutées dans `index.html`.
    - 12D : Service worker en stratégie **shell uniquement** via Workbox. `globPatterns` couvre js/css/html/ico/png/svg/webp/woff2. `navigateFallback: index.html` pour le SPA. `navigateFallbackDenylist` exclut `*supabase.co*` et les assets binaires. `runtimeCaching` pour les polices Google (`StaleWhileRevalidate` sur le CSS, `CacheFirst` sur les .woff2, expiration 1 an). `skipWaiting + clientsClaim` pour activation immédiate des nouvelles versions. Page `public/offline.html` autoporteuse (CSS inline, référence `/apple-touch-icon.png`) comme fallback de secours. Au build, 18 entrées précachées (~900 ko).
    - 12D-bis : Bannière hors-ligne — hook `useOnlineStatus` (écoute des événements `online`/`offline` du window), composant `OfflineBanner` (barre brique en haut avec icône `WifiOff`, `env(safe-area-inset-top)` pour les iPhones à encoche, `role="status"` + `aria-live="polite"`). Monté dans `AppLayout` donc visible sur toutes les pages protégées. Limite connue de DevTools : le mode "Network → Offline" ne déclenche pas `navigator.onLine = false`, seul un vrai mode avion ou couper le Wi-Fi le fait. Validé en conditions réelles iPhone.
    - 12E : Install prompt en 4 sous-blocs.
      - 12E-1 : Hook `useInstallPrompt` — détection plateforme (`ios` / `android` / `desktop` / `other`) via UA + `navigator.maxTouchPoints` pour iPad récent ; détection installation (`navigator.standalone` iOS + `matchMedia('(display-mode: standalone)')`) ; capture de l'événement `beforeinstallprompt` (Android) ; gestion du "Plus tard" via `localStorage.installPrompt:dismissedAt` avec délai 7 jours. Expose `triggerInstall()` et `dismiss()`.
      - 12E-2 : Composant `InstallPromptModal` — bottom-sheet via `createPortal(document.body)`, animation `slide-up`, overlay marine/40, fermeture par tap dehors ou bouton `X`. Variantes selon plateforme : Android → bouton "Installer" qui appelle `triggerInstall()` (déclenche le prompt natif Chrome) ; iOS → instructions visuelles en 3 étapes (Partager → Sur l'écran d'accueil → Ajouter) avec icônes `Share` et `Plus` canard. Auto-géré : lit lui-même `useInstallPrompt`, aucune prop à passer.
      - 12E-3 : Page permanente `/installer` — accessible depuis Profil ("Installer l'application" avec icône `Smartphone` canard + chevron). 4 états selon la plateforme détectée : déjà installé (confirmation olive), iOS Safari (3 étapes + bandeau canard "ouvrir dans Safari obligatoire"), Android Chrome (bouton install natif ou instructions menu), desktop/other (message "ouvrez sur votre mobile"). Bloc "Pourquoi installer l'application" en bas avec 3 bénéfices.
      - 12E-4 : Intégration — `InstallPromptModal` monté dans `AppLayout` après `BottomNav`. S'affiche automatiquement sur mobile non-installé non-dismissé, sur toutes les pages protégées (pas sur Login).
    - 12F : Tests + polish + doc en 6 sous-étapes.
      - 12F-1 : Ajout de `webp` au `globPatterns` Workbox pour précacher `logo-omnes.webp` (utilisé sur Login).
      - 12F-2 : Tests fonctionnels Mac validés (bannière offline en coupant le Wi-Fi, modale iOS simulée, dismiss + délai 7j, service worker activé, cache rempli).
      - 12F-3 : Tests iPhone via IP locale (`npm run preview -- --host`). Affichage mobile OK, modale d'installation iOS s'affiche correctement, navigation fluide, bannière offline en mode avion OK. **Confirmé** : sur Safari iOS en HTTP, le raccourci d'installation se crée et le mode standalone s'active, mais le service worker ne s'enregistre **pas** (Safari iOS exige HTTPS sauf sur localhost direct, pas sur IP locale). Test offline réel reporté à l'étape 13 (Vercel = HTTPS).
      - 12F-4 : Audit Lighthouse en navigation privée — **Best Practices 100/100**, **Performance 86/100**. La catégorie "Progressive Web App" a été retirée de Lighthouse fin 2023 ; la validation PWA passe désormais par Application → Manifest dans DevTools.
      - 12F-bonus : Screenshots PWA dans le manifest pour le "Richer PWA Install UI" (`screenshot-mobile.png` 776×1689 `form_factor: narrow`, `screenshot-desktop.png` 1920×1080 `form_factor: wide`). Plus de warnings dans Application → Manifest.
      - 12F-5 : Mise à jour de la documentation projet (ce bloc).
      - 12F-6 : Commit Git final de l'étape 12.
    - ✓ **Étape 12 bis — Alignement du design system** — FAITE (sauf alignement nommage Discussion, reporté). Passe de mise au standard DS des écrans antérieurs à l'étape 6.0, en 3 sous-chantiers :
      - **Shell** : Home (HomeHeader DS + ModuleTile avec icône top-left + shadow-tile), Login (refonte identité marque — wordmark Archivo Black étiré + logo Omnès + filigrane), AppLayout et BottomNav vérifiés au standard. Filigrane unifié (cercle + triangle, opacité 0.05) appliqué à toutes les pages via AppLayout. Chevron retour ajouté sur Discussion / Événements / Annuaire / Immobilier (pages liste) ; harmonisation `ArrowLeft → ChevronLeft` sur Discussion/Immobilier (board + card vues) et sur Recherche. Pages Trombinoscope/Cabinet/SIM gardaient déjà ChevronLeft.
      - **Trombinoscope** : page liste avec header sticky DS + skeletons + empty state riche ; carte médecin refondue (`shadow-card`, typo Inter pour le nom, helper `getAvatarPalette` partagé) ; fiche détail variante "tile centrée" (avatar 108×108 + sections Contact/Disponibilités/Notes + 2 boutons côte à côte Modifier + Désactiver/Réactiver) ; formulaire d'édition refondu (labels `.text-field-label`, inputs `bg-fond`, toggle iOS pour "Compte actif", section admin séparée).
      - **Annuaire** : page liste refondue (header sticky + recherche avec bouton clear + pills catégories scrollables + liste card unique avec divider interne + empty state riche + no-results state) ; fiche détail variante "tile ocre avec initiale" (108×108 + sections Contact/Note + méta auteur/date + bouton Modifier unique) ; formulaire refondu avec suggestions catégorie en pills cliquables ocre pastel (remplace `<datalist>`) + bandeau d'info en création + **zone danger déplacée du détail vers le formulaire d'édition** (pattern UX moderne).
      - **Nouveau composant partagé `Pill.jsx`** (`src/components/common/Pill.jsx`) : variants `soft` et `solid`, 6 couleurs DS + ocre-fonce, tailles `sm` et `md`, uppercase tracking optionnel. Utilisé pour rôles, catégories, statuts. Premier usage en lot annuaire-b (catégories), désormais réutilisable transversalement.
      - **Nouvelle couleur `ocre-fonce` (#A06A0E)** ajoutée à `tailwind.config.js` : permet un texte ocre lisible sur fond ocre pastel (utilisé dans Pill variant ocre, suggestions catégorie, empty state Annuaire).
      - **Reporté** : alignement du nommage Discussion (camelCase EN → snake_case FR pour cohérence avec Immobilier). Non livré dans 12 bis car refacto SQL + RLS + hooks + composants risquée et sans bénéfice utilisateur visible. Traité en 12 ter ou après le déploiement Vercel.
13. ✓ **Étape 13 — FAITE** — Déploiement Vercel + validation PWA réelle iOS
    - 13A : Ajout de `vercel.json` à la racine (`rewrites` SPA : toute requête → `/index.html`) pour que React Router gère les routes profondes (`/installer`, `/trombinoscope/:id`, etc.) au refresh et en accès direct, sans 404 Vercel.
    - 13B : Création du compte Vercel (Sign up GitHub) + import du repo `omnes-orga`. Preset Vite auto-détecté (build `npm run build`, output `dist`). URL de production stable : `https://omnes-orga.vercel.app` (≠ URL de déploiement à hash, qui change à chaque build).
    - 13C : Variables d'environnement Vercel — uniquement les 2 Supabase à cette étape (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`). Les 5 `VITE_FIREBASE_*` volontairement non renseignées (étape 14, aucun code ne les référence encore). Clé `anon` exposée côté client (protégée par RLS) ; `service_role` jamais en `VITE_*`.
    - 13D : Config Supabase Authentication → URL Configuration — Site URL = `https://omnes-orga.vercel.app`, Redirect URLs += `https://omnes-orga.vercel.app/**` (localhost conservé pour le dev local).
    - 13E : Tests réels iPhone (Safari, HTTPS) — login OK ; installation écran d'accueil (apple-touch-icon correct, lancement en mode `standalone` plein écran) OK ; **offline réel en mode avion** OK (shell servi depuis le précache → SW actif et enregistré, bannière « Hors ligne » affichée, modules Supabase en erreur = comportement « shell uniquement » assumé en 12D).
    - **Point 12F-3 levé** : l'enregistrement du service worker, impossible en HTTP sur IP locale (Safari iOS exige HTTPS), est confirmé fonctionnel en HTTPS sur Vercel. Le test offline réel, reporté depuis 12F-3, est validé.
    - **Note exploitation** : SW en `autoUpdate` + `skipWaiting`/`clientsClaim` (12A/12D) → chaque push sur `main` redéploie via Vercel et se propage aux apps installées au prochain chargement, sans réinstallation côté utilisateurs.
14. ✓ **Étape 14 — FAITE** (sous-étapes 14A → 14E) — Audit auth + durcissement + création de médecin depuis l'app
   - 14A : Audit complet de l'auth existante (configuration Supabase, Login.jsx, useAuth.js, ProtectedRoute.jsx, trigger `handle_new_user`). Hygiène : désactivation de "Allow new users to sign up" côté Supabase (fermeture du signup public), suppression d'une URL de redirection obsolète, nettoyage de la fonction `signUp` morte dans `useAuth.js`. Politique de mot de passe Supabase durcie à 10 caractères + 4 classes (lowercase, uppercase, digits, symbols). Validation côté `Login.jsx` volontairement maintenue à 6 caractères minimum pour ne pas bloquer les comptes existants antérieurs au durcissement (la politique stricte ne s'applique qu'à la création/changement, pas à la connexion). Setup compte Resend (sandbox `onboarding@resend.dev`, propriétaire `mcadennes@gmail.com`) et installation locale du Supabase CLI lié au projet. Edge Function `create-medecin` créée et déployée : auth custom (JWT + check rôle super_admin via `SERVICE_ROLE_KEY`), validation des entrées, détection d'email déjà utilisé (cas actif et désactivé distingués), génération de mot de passe sécurisé 12 chars / 4 classes / sans caractères ambigus, création de l'AuthUser, UPDATE `profiles`, rollback automatique en cas d'échec post-création. Testée via 5 scénarios cURL (sans JWT, body invalide, rôle invalide, email déjà existant, création nominale). Reset password livré ultérieurement en étape 15.
   - 14B : Helper `canCreateMedecin(role)` ajouté à `src/lib/permissions.js` (true uniquement pour super_admin). Bouton "+ Nouveau médecin" ajouté à `/trombinoscope` dans le header sticky (rond canard 40×40, icône `Plus`, position à droite, visible super_admin uniquement via la conditionnelle `canCreate &&`). À ce stade le bouton ne fait que logger en console.
   - 14C : Deux modales bottom-sheet via React Portal créées dans `src/components/trombinoscope/`. `CreateMedecinModal` (14C-1) : formulaire à 4 champs (email, prénom, nom, rôle avec dropdown 4 options), validation côté UI (email regex, champs non vides), états `submitting` avec spinner, gestion d'erreur avec bandeau brique, focus auto sur le premier champ après slide-up de 250ms, body scroll lock + touche Escape. `MedecinCreatedModal` (14C-2) : affichage email et mot de passe sur fond canard pastel avec `select-all`, bandeau ocre d'avertissement "ce mot de passe ne sera plus affiché", deux boutons de copie via `navigator.clipboard.writeText` avec feedback olive de 2.5s, fermeture par Escape et overlay volontairement désactivée pour forcer un clic conscient sur "Terminer". Branchement complet (14C-3) : appel à l'Edge Function via `supabase.functions.invoke`, propagation des résultats au parent, refresh automatique du Trombinoscope via `refetch()` du hook `useMedecins`, lecture du message d'erreur métier depuis `invokeError.context.json()` (l'objet `context` étant directement une `Response` dans `supabase-js` v2 sur erreur HTTP non-2xx).
   - 14D : Intégration Resend pour l'envoi optionnel du mot de passe par email. Variable d'environnement `RESEND_API_KEY` stockée côté Supabase via `supabase secrets set`. Edge Function étendue avec un helper `sendTempPasswordEmail` qui appelle l'API Resend en POST sur `/emails` avec un payload HTML + texte brut (sujet "Votre acces a l'application Omnes Medecins", expéditeur `onboarding@resend.dev` en sandbox), envoi non-bloquant (l'échec d'envoi n'annule pas la création). Modale `CreateMedecinModal` complétée avec une case à cocher "Envoyer aussi par email" décochée par défaut, qui passe `sendEmail: true` dans le body. Modale `MedecinCreatedModal` complétée avec un bandeau vert olive "Email envoyé au médecin" si succès, ou bandeau ocre "Envoi par email échoué" avec le détail Resend en cas d'échec.
   - 14E : Tests multi-rôles validés (bouton invisible pour associé / remplaçant, RLS côté Edge Function via cURL en 14A), nettoyage des comptes test créés pendant les phases de test, mise à jour de la documentation projet.

14 bis. ✓ **Étape 14 bis — FAITE** — Vérification du sous-domaine `app.omnesmedecins.fr` dans Resend
   - Audit de la zone DNS OVH (21 records existants, dont MX `mx1/2/3.mail.ovh.net` et SPF `v=spf1 include:mx.ovh.com ~all` à préserver).
   - Création du sous-domaine `app.omnesmedecins.fr` dans Resend (région Frankfurt, eu-west-1 côté infra SES).
   - Ajout de 3 enregistrements DNS dans la zone OVH du domaine `omnesmedecins.fr` : DKIM TXT sur `resend._domainkey.app`, MX `10 feedback-smtp.eu-west-1.amazonses.com.` sur `send.app`, SPF TXT `v=spf1 include:amazonses.com ~all` sur `send.app`. Aucune collision avec les records OVH existants (zone séparée `send.app.*` vs racine `@`).
   - DMARC volontairement non configuré (optionnel côté Resend, à traiter en passe d'hygiène ultérieure avec service de monitoring dédié).
   - Propagation DNS effective en ~15 minutes, vérification Resend automatique.
   - Mise à jour de l'Edge Function `create-medecin` : changement de l'expéditeur `from` de `onboarding@resend.dev` (sandbox) vers `Omnès Médecins <noreply@app.omnesmedecins.fr>` (domaine vérifié). Test d'envoi vers une adresse autre que `mcadennes@gmail.com` pour confirmer la levée de la limite sandbox.

15. ✓ **Étape 15 — FAITE** (sous-étapes 15A → 15D) — Reset password complet (« Mot de passe oublié »)
   - 15A : Configuration de l'infrastructure email. SMTP custom Resend activé dans Supabase (Authentication → SMTP Settings : host `smtp.resend.com`, port `465`, username `resend`, password = clé API Resend dédiée « Supabase SMTP » en `Sending access` sur le domaine `app.omnesmedecins.fr`, sender `noreply@app.omnesmedecins.fr`). Rate limit laissé à 30 emails/heure (largement suffisant pour ~30 médecins). Template « Reset Password » personnalisé en français aux couleurs DS (carte blanche centrée, bouton marine, footer Omnès Médecins), sujet « Réinitialisation de votre mot de passe Omnès Médecins », variable Supabase `{{ .ConfirmationURL }}` injectée par le bouton CTA. Test validé via dashboard Supabase (Authentication → Users → ⋮ → Send password recovery) : email reçu depuis le domaine vérifié, template français correctement rendu.
   - 15B : Page publique `/mot-de-passe-oublie` (`src/pages/MotDePasseOublie.jsx`). Formulaire à un champ (email) avec icône `Mail`, validation regex simple côté UI, appel `supabase.auth.resetPasswordForEmail(email, { redirectTo: ${window.location.origin}/nouveau-mot-de-passe })` (`window.location.origin` s'adapte auto dev/prod, pas besoin de variable d'environnement). **Message anti-énumération** : sur succès, écran de confirmation générique « Si un compte existe avec cet email, vous recevrez un lien dans quelques minutes » affiché peu importe que l'email existe ou pas dans la base — comportement de `resetPasswordForEmail` qui ne renvoie pas d'erreur sur email inconnu (anti découverte de comptes). Gestion d'erreur en double couche (erreur métier Supabase + try/catch réseau). Visuel calqué sur `Login.jsx` (header wordmark Archivo Black étiré + filigrane + carte blanche centrée + footer tagline). Route publique ajoutée dans `App.jsx` au même niveau que `/login`, **hors `ProtectedRoute`**.
   - 15C : Page publique `/nouveau-mot-de-passe` (`src/pages/NouveauMotDePasse.jsx`). C'est la page la plus subtile techniquement de l'étape 15 : quand l'utilisateur clique sur le lien dans l'email, Supabase crée une **session authentifiée temporaire** côté client (token valide pendant 1h) et redirige vers cette page. Trois mécanismes en parallèle convergent vers `recoveryReady=true` pour détecter cet état : (a) `supabase.auth.onAuthStateChange` qui capte les events `PASSWORD_RECOVERY` et `SIGNED_IN`, (b) `supabase.auth.getSession()` au montage pour le cas où l'event est arrivé avant que le `useEffect` se monte (race condition possible), (c) un timer de fallback à 5s qui bascule sur `linkInvalid=true` si rien n'a confirmé la session. Cleanup propre du listener + clearTimeout + flag `cancelled` au démontage. **Politique de mot de passe** alignée sur la politique Supabase durcie en 14A (10 caractères + 4 classes : minuscule, majuscule, chiffre, symbole), avec **indicateur visuel temps réel** : liste de 5 critères avec puces `CheckCircle` olive si rempli / `Circle` faint sinon, transition de couleur sur le texte. Second champ « Confirmer le mot de passe » avec vérification d'égalité inline. Bouton submit désactivé tant que `policy.allOk && passwordsMatch && passwordConfirm.length > 0`. Bouton œil (`Eye`/`EyeOff`) partagé entre les deux champs pour comparer visuellement. Appel `supabase.auth.updateUser({ password })`. Après succès : **pas de déconnexion** (Option B), bouton « Continuer vers l'application » qui fait `navigate('/', { replace: true })` — la session de reset est légitime (token validé par Supabase), pas de raison de la casser. Quatre états visuels gérés par cascade conditionnelle : `linkInvalid` (alerte brique + lien retour vers `/mot-de-passe-oublie`) > `!recoveryReady` (spinner « Vérification du lien… ») > `success` (confirmation olive + bouton continuer) > formulaire. Route publique dans `App.jsx`, hors `ProtectedRoute`.
   - 15D : Lien « Mot de passe oublié ? » sur la page Login (`src/pages/Login.jsx`). Insertion d'un `<Link to="/mot-de-passe-oublie">` discret en couleur canard, aligné à droite (convention universelle Gmail/Outlook/GitHub), positionné entre le bandeau d'erreur conditionnel et le bouton « Se connecter » — emplacement où l'utilisateur en galère cherche naturellement. Import `Link` ajouté à react-router-dom. Tests prod end-to-end validés sur `https://omnes-orga.vercel.app` : email reçu depuis `noreply@app.omnesmedecins.fr`, lien dans l'email pointe bien vers le domaine de prod (pas localhost), flow complet clic email → changement MDP → reconnexion avec le nouveau MDP fonctionne. Ancien MDP correctement refusé après changement.

15 bis. ✓ **Étape 15 bis — FAITE** — Fix PJ non ouvrables en PWA standalone iOS
   - Symptôme : depuis le déploiement Vercel (étape 13), cliquer sur une pièce jointe ne déclenchait rien sur iPhone en app installée, alors que ça marchait sur Mac et en Safari iOS classique. Le menu « ... → Télécharger » continuait à fonctionner (download Blob synchrone).
   - Cause racine : Safari iOS bloque silencieusement `window.open()` et `<a target="_blank">` lorsqu'ils sont appelés après une opération asynchrone (typiquement après le `await` d'un `createSignedUrl`), uniquement en mode `standalone` (PWA installée). Sur Mac et en Safari iOS non-installé, la même chaîne de promesses passait.
   - Solution : nouveau helper transverse `src/lib/storageOpen.js` exposant `openOrDownload(...)` et `isStandaloneMode()`. La détection standalone combine `window.matchMedia('(display-mode: standalone)').matches` (Android/desktop installé) et `window.navigator.standalone === true` (iOS Safari, propriété historique). En mode standalone, on bascule sur un téléchargement Blob systématique (même pour les types previewable). Le fichier s'ouvre alors via la feuille de partage native iOS (Aperçu pour PDF, Photos pour images, etc.).
   - Refactor des 5 helpers de module pour déléguer à `openOrDownload` :
     - `cabinetStorage.openCabinetFile`
     - `simStorage.openSimFile`
     - `evenementStorage.openEvenementFile`
     - `discussionStorage.openAttachment`
     - `immobilierStorage.openAttachment`
   - **Aucun changement de signature** des helpers publics : les composants appelants n'ont pas été modifiés. L'encapsulation reste stable, seul le détail d'implémentation a changé.
   - Gains secondaires :
     - `isPreviewable` factorisé (était dupliqué 5 fois)
     - Immobilier passe de `fetch().blob()` à `supabase.storage.download()` (un round-trip réseau en moins, plus de souci CORS potentiel)
     - `video/mp4` et `audio/*` désormais previewable dans Immobilier (était restreint à 5 types, maintenant aligné sur les 4 autres modules)
   - Compromis UX assumé : sur PWA installée iOS, les images ne s'ouvrent plus directement dans un onglet mais passent par la feuille de partage (tap supplémentaire pour ouvrir dans Aperçu/Photos). Acceptable car c'est le comportement iOS natif standard, prévisible et fiable. Les PDF continuent à s'ouvrir directement (viewer PDF natif iOS). Comportement sur Mac et Safari iOS non-installé totalement inchangé.

15 ter. ✓ **Étape 15 ter — FAITE** — Filigrane logo Omnès teinté par module dans les headers
   - Objectif : remplacer le filigrane décoratif plein écran (cercle + triangle, opacité 0.05) par un filigrane logo Omnès positionné dans le header sticky de chaque page, **teinté de la couleur du module**. Identification visuelle rapide du contexte au coup d'œil, identité de marque renforcée.
   - Asset : `public/watermark-mask.png` — PNG noir opaque (~16 ko) du mark Omnès, fourni par Claude Design. Renommé depuis `logo-omnes-mark-mask.png` pour éviter la confusion avec `logo-omnes.webp` (logo Login). Le PNG est utilisé en `mask-image` CSS, colorisé par `background-color` : une seule image, n couleurs.
   - Composant atomique : `src/components/common/LogoOmnes.jsx`. Affiche le logo dans n'importe quelle couleur DS (`marine`, `canard`, `ocre`, `olive`, `brique`, `fuchsia`) ou n'importe quelle valeur CSS libre (hex, `currentColor`, `var(--…)`). Props : `color`, `width`, `height`, `opacity`, `className`, `style`. Préfixes `-webkit-mask-*` inclus pour Safari/iOS, indispensables pour la PWA.
   - Wrapper filigrane : `src/components/common/HeaderWatermark.jsx`. Positionne `LogoOmnes` en `position: absolute` dans un header parent `relative`, opacité par défaut 0.18, taille `md` (150×60) avec presets `sm` / `md` / `lg`, décalage à droite de -10px par défaut (effet « déborde hors écran »). Props : `color`, `size`, `opacity`, `offsetRight`, `verticalAlign` ('center' par défaut / 'top' pour les headers multi-lignes). Le composant est en `pointer-events-none` + `select-none` : purement décoratif, n'intercepte ni les clics ni la sélection.
   - Pattern d'intégration dans un header : (a) ajouter `relative overflow-hidden` à la className du `<header>`, (b) ajouter `relative z-10` à chaque `<div>` enfant direct contenant des éléments interactifs (pattern défensif d'empilement), (c) placer `<HeaderWatermark color="..." />` comme dernier enfant du `<header>` juste avant la fermeture.
   - Couleurs par module : Trombinoscope canard, Annuaire ocre, Cabinet pratique marine, Discussion brique, Événements fuchsia, SIM olive, Immobilier canard. Home, Profil, Recherche : marine (couleur système, pages BottomNav non-module).
   - Cas particuliers :
     - **Headers à 3 lignes (BoardPage Discussion et Immobilier)** : `verticalAlign="top"` (top: 8px) au lieu du centrage vertical par défaut. Sans ce paramètre, le watermark se positionnait pile à hauteur du bouton « + Nouvelle carte » de la ligne 2 et était entièrement masqué.
     - **Headers non-sticky (`EvenementDetail.jsx`, `Recherche.jsx`)** : watermark intégré quand même, il scrolle avec le contenu — cohérent avec un header non-sticky. Pas de pattern défensif `relative z-10` car ces headers n'ont pas de `<div>` enfant englobant (flex direct sur les boutons et le titre) ; le watermark est pointer-events-none donc ne capte pas les clics.
     - **Vue carte plein écran (`CardPage` Discussion et Immobilier)** : header `shrink-0` (pas sticky) car la page entière est en flex 100vh hors `AppLayout` (pattern messagerie). Watermark intégré pareil. Cas particulièrement utile : c'est l'écran le plus immersif (pas de BottomNav), le filigrane couleur module est un ancrage discret pour rappeler le contexte.
     - **Home** : utilise `LogoOmnes` directement, pas le wrapper `HeaderWatermark`. Sémantiquement différent — c'est un élément d'identité de marque, pas un filigrane d'arrière-plan. Taille 320×128, opacité 0.07, `position: absolute` à droite avec `top: 40` et `right: -30` pour déborder du viewport. Effet « grand logo fond de page ». Le bloc texte « MARDI 2 JUIN » + « Bonjour {prenom} » est en `relative z-10` pour rester au-dessus.
   - `AppLayout.jsx` : retrait de `<Filigrane />` (cercle + triangle plein écran) et de la prop `showFiligrane` désormais inutile. Le composant `src/components/layout/Filigrane.jsx` reste en place car utilisé sur les 3 pages publiques d'authentification (`Login`, `MotDePasseOublie`, `NouveauMotDePasse`) qui gardent leur identité visuelle actuelle (filigrane cercle + triangle conservé, étape 12 bis).
   - Total : 22 fichiers touchés (3 nouveaux + 19 modifiés). Aucune migration SQL, aucun changement de signature publique des composants existants, aucun impact sur les permissions ou la sécurité.

15 quater. ✓ **Étape 15 quater — FAITE** — Filigranes : mode `fill`, fonds de chat, 2e logo Home

Suite de la 15 ter. Trois ajustements visuels autour du filigrane Omnès, sans migration SQL ni changement de sécurité.

- **Nouveau mode `fill` du composant `HeaderWatermark`** : en plus du mode « taille fixe » (sm/md/lg + centrage vertical ou haut), le composant accepte une prop booléenne `fill`. En mode `fill`, le filigrane épouse **toute la hauteur du header** (`top: 0; bottom: 0`) et sa largeur se déduit du ratio du masque (430×172 ≈ 2.5) via `aspect-ratio`. La prop `offsetRight` sert alors à décaler le logo vers le centre pour qu'il ne passe plus sous le bouton « + » (ou le menu « ⋮ »). Les defaults sont inchangés : le mode `fill` est opt-in, aucune régression sur les usages non convertis.
- **Headers passés en `fill offsetRight={64}`** : réglage commun à tous les headers de l'app, qui homogénéise le rendu quelle que soit la hauteur du header (1, 2 ou 3 lignes). Pages concernées : Trombinoscope, Annuaire, Cabinet pratique (`DrivePage`), SIM (`DrivePage`), Discussion (liste + vue tableau `BoardPage` + vue carte `CardPage`), Événements (liste + détail `EvenementDetail`), Immobilier (liste + vue tableau `ImmobilierBoard` + vue carte `CardPage`). Le `verticalAlign="top"` des vues tableau a été retiré (inutile en `fill`). Sur `EvenementDetail`, le header a été restructuré (contenu enveloppé dans un `<div relative z-10>`) pour que le logo, désormais plus grand, reste derrière le titre.
- **Filigrane de fond dans le chat** (Discussion + Immobilier, vues carte) : un `LogoOmnes` discret (couleur du module, opacité 0.05) est posé **en fond derrière les messages**, fixe et centré, les bulles défilant par-dessus (effet « fond d'écran »). Technique : la zone de messages est enveloppée dans un conteneur `relative bg-carte overflow-hidden` qui ne défile pas ; le logo y est en `absolute` centré à `z-0` ; la zone de scroll repasse par-dessus en `absolute inset-0 z-10`, transparente, pour laisser voir le filigrane. Effet de bord assumé sur Immobilier : borner ainsi la zone de messages fige aussi le header et la description (seules les bulles défilent désormais) — jugé préférable (plus « appli »).
- **2e logo sur la Home** : en plus du grand logo en haut à droite (dans `HomeHeader`), un second `LogoOmnes` (marine, 320×128, opacité 0.07) est posé **en bas à gauche** de la page (`bottom: 0`, `left: -100`), en `zIndex: -1` pour rester derrière la grille de modules tout en restant au-dessus du `bg-fond`. Orienté normalement (pas en miroir).

Bilan : le composant `HeaderWatermark` enrichi, une douzaine de pages et composants modifiés, et `Home.jsx`. Aucune migration SQL, aucun impact sur les permissions ou la sécurité.

16. ✓ **Étape 16 — FAITE** (sous-étapes 16A → 16E) — Photos de profil
    - 16A : Fondations Storage — bucket privé `avatars` (500 Ko max, MIME jpeg/png/webp), 4 storage policies sur `storage.objects` (lecture ouverte authentifiés, écriture sur son propre user_id OU super_admin/associe_gerant, via `split_part(name, '.', 1) = auth.uid()::text`). Path flat : un fichier par user, le remplacement écrase. SQL versionné dans `docs/sql/16A-1-avatars-bucket.sql` et `docs/sql/16A-2-avatars-storage-policies.sql`.
    - 16B : Helpers techniques transverses dans `src/lib/` : `avatarStorage.js` (uploadAvatar / deleteAvatar / getAvatarSignedUrl), `avatarCache.js` (Map en mémoire TTL 1h, URL signée 2h, coalescence des Promises pour éviter les requêtes concurrentes redondantes), `imageCompress.js` (compression canvas API native vers JPEG carré 512×512, qualité 0.85 dégradable par paliers de 0.10 jusqu'à 0.55 minimum, validation du crop fourni par `react-easy-crop` ou crop centré par défaut). Installation de `react-easy-crop@5.5.0` (compatible React 19).
    - 16C : Composant `<Avatar>` centralisé dans `src/components/common/Avatar.jsx`. Affiche photo si `photo_url` présent (URL signée via cache), sinon initiales sur fond coloré déterministe (`getAvatarPalette`). Pendant chargement URL : initiales (pas de flash). Gestion `onError` du `<img>` pour fallback initiales si l'URL signée expire. Prop `alt` pour MemberAvatars (sans nom visible à côté). Taille proportionnelle (texte = 37% de la taille du cercle).
    - 16D : Modale d'upload + hook + intégration Profil. `src/components/common/AvatarUploadModal.jsx` : bottom-sheet 3 étapes via Portal (sélection input file natif → crop interactif avec `react-easy-crop` + slider zoom → confirmation preview ronde). `src/hooks/useAvatarUpload.js` : pipeline atomique (compress + upload + update DB + invalidate cache), avec gestion d'erreur best-effort sur le delete Storage. Intégration dans `src/pages/Profil.jsx` : avatar 108×108 + bouton "Modifier ma photo" + modale. Refacto de `useRole.js` : ajout de `photo_url` au retour, ajout d'une méthode `refetch()` pour rafraîchir après upload.
    - 16D-bis : Fix transverse des dépendances `useEffect`. Bug latent découvert pendant les tests : un hoquet réseau (ou un refresh JWT Supabase automatique) déclenchait une boucle de fetch infinie dans `useRole`, `useMedecin`, `useMedecins` parce que l'objet `user` du hook `useAuth` change de référence à chaque event d'auth. Fix : remplacer `[user, ...]` par `[user?.id, ...]` dans les dépendances (et `!user` par `!user?.id` dans les conditions internes). Pattern défensif à appliquer transversalement dans tout futur hook qui consomme `useAuth().user`.
    - 16E : Diffusion de `<Avatar>` dans tous les sites d'affichage (refacto pur, pas de nouvelle fonctionnalité). Sous-étapes :
      - 16E-1 : `MedecinCard` (Trombinoscope liste) — au passage, correction d'un bug latent où `<img src={photo_url}>` essayait de charger le path Storage comme URL directe (avant 16D, `photo_url` n'avait jamais de valeur, donc le bug était dormant).
      - 16E-2 : `MedecinDetail` + ajout du bouton "Modifier ma photo" (wording conditionnel "ma" / "la" selon que ce soit sa propre fiche ou non) + modale `AvatarUploadModal` montée. Visible uniquement en mode 'view' (pas en édition de formulaire) et conditionnée à `canEditMedecin`.
      - 16E-3 : `MemberAvatars` Discussion + Immobilier — petits avatars chevauchés (taille 24-28px), avec `<Avatar>` en interne + bordure blanche pour le chevauchement. Au passage, ajout d'une prop `alt` à `<Avatar>` pour les listes d'avatars sans nom visible.
      - 16E-4 : `CardMessage` Discussion + Immobilier — avatars latéraux 32×32 à gauche des bulles des AUTRES uniquement (pas mes propres bulles, pattern WhatsApp), avec **groupement WhatsApp** : avatar visible uniquement sur le DERNIER message d'une série consécutive du même auteur. Placeholder `w-8 shrink-0` réservé pour les autres bulles du groupe pour préserver l'alignement vertical. Nécessite un calcul de `isLastOfGroup` côté parent (`CardPage`) qui regarde si le message suivant a un auteur différent ou un jour différent. Enrichissement de la jointure profile dans `useCard.js` Immobilier pour ramener `photo_url`.
      - 16E-5 : Nettoyage transverse — retrait de `getAvatarPalette` et `getInitials` désormais inutilisés dans Profil. Refacto de `MemberPicker.jsx` Immobilier (qui affichait tous les avatars en canard uni avant). Mise à jour de la doc projet.

16 bis. ✓ **Étape 16 bis — FAITE** — Retouches UI/UX Trombinoscope + Immobilier

Passe de finitions sur deux modules, sans migration SQL ni changement de permissions/RLS. Cinq modifs indépendantes.

- **Cartes de la liste Trombinoscope uniformisées** (`MedecinCard.jsx`). La carte ne montre plus que l'essentiel : avatar (agrandi 60 → 72 px), nom, spécialité, téléphone — le téléphone est remonté à droite de l'avatar (sous le nom et la spécialité) au lieu d'être en pleine largeur en dessous. Les jours disponibles et les notes internes ne sont plus affichés dans la liste (ils restent sur la fiche détail). Astuce de mise en page : l'avatar à 72 px étant plus haut que le bloc texte, c'est lui qui pilote la hauteur de la carte → toutes les cartes ont la même hauteur (~100 px) quel que soit leur contenu. Les props `canViewNotes` / `canViewSchedule` ne sont plus utilisées par le composant (le parent `Trombinoscope.jsx` les passe encore, silencieusement ignorées — nettoyage parent possible plus tard). Aucune régression de visibilité : ces champs ne sont plus affichés à personne sur la liste ; le filtrage remplaçant reste porté par la fiche détail.

- **Rôle masqué sur la fiche détail** (`MedecinDetail.jsx`). La pastille de rôle (`super_admin` / `associe_gerant` / `associe` / `remplacant`) n'est plus affichée sur `/trombinoscope/:id`. Le rôle n'apparaît désormais **que** sur la page Profil (fiche de l'utilisateur lui-même, cf. étape 11D). Objectif : un remplaçant ne doit pas pouvoir voir le rôle (associé, gérant…) des autres médecins. Le badge « Désactivé » (qui est un statut, pas un rôle) est conservé. Le menu déroulant « rôle » du formulaire d'édition (attribution des rôles par le super_admin) est inchangé. Import `ROLE_LABELS` et calcul `roleLabel` retirés (code devenu mort).

- **Bouton « Ajouter à mes contacts » sur la fiche détail** (nouveau helper `src/lib/vcard.js` + `MedecinDetail.jsx`). Génère une vCard 3.0 (nom, prénom, téléphone, email, spécialité en `TITLE`) et déclenche son téléchargement (`.vcf`). Sur mobile, l'ouverture du fichier propose l'ajout au répertoire natif du téléphone — pratique pour les nouveaux remplaçants. Aucune dépendance externe (construction de chaîne + `Blob` natif). La ligne « Ajouter à mes contacts » est intégrée dans la carte Contact, sous l'email. Comportement iOS : en PWA installée (standalone), le `.vcf` peut passer par la feuille de partage native (un tap supplémentaire), comme les pièces jointes depuis l'étape 15 bis ; en Safari classique et sur Android, l'ajout est direct. Pas de contrôle de permission : la vCard n'utilise que des champs déjà visibles de tous (nom, téléphone, email).

- **Boutons « copier » sur le RIB** (`MedecinCompta.jsx`). En lecture, chaque ligne renseignée du RIB (IBAN, BIC, Titulaire) porte une petite icône de copie. Au clic, `navigator.clipboard.writeText` copie la valeur (l'IBAN est copié **sans les espaces**, format le plus fiable à coller dans une appli bancaire) et l'icône passe en coche olive pendant 2 s. Objectif métier : faciliter l'ajout d'un bénéficiaire pour payer un remplaçant par virement. L'API presse-papiers exige un contexte sécurisé (HTTPS ou `localhost`) ; en contexte non sécurisé (IP locale en HTTP), l'action échoue silencieusement. Disponible aussi en lecture seule pour l'associé, pas réservé à l'édition super_admin.

- **Confirmation avant de quitter un tableau Immobilier** (`ImmobilierBoard.jsx`). L'action « Quitter le tableau » du menu « ⋮ » ouvre désormais une `ConfirmModal` (titre « Quitter ce tableau ? », message avertissant que l'accès aux cartes et aux discussions sera perdu sauf réinvitation) au lieu d'un départ immédiat. La fonction `handleLeaveBoard` est alignée sur `handleDeleteBoard` : elle `throw` l'erreur (affichée dans la modale) au lieu d'un `alert()` natif. Le garde-fou « le dernier propriétaire ne peut pas quitter » est inchangé. Note : les nouveaux textes UI sont accentués alors que les chaînes pré-existantes du module Immobilier ne le sont pas (dette d'accents propre à ce module, à traiter dans une passe dédiée).

16 ter. ✓ **Étape 16 ter — FAITE** — Sondage / vote dans Discussion (phases A → D)
   - A : Schéma SQL — 3 tables `discussion_polls` / `discussion_poll_options` / `discussion_poll_votes` (noms anglais, pas de `updated_at`), 4 fonctions `SECURITY DEFINER` (`can_manage_discussion_card`, `is_discussion_poll_member`, `can_manage_discussion_poll`, `is_discussion_poll_votable`), RLS (12 policies), 3 index. SQL versionné `docs/sql/16ter-1-discussion-polls.sql`.
   - B : Helpers de permissions `canManagePoll` (miroir de `canEditCard`) + `canVotePoll` dans `permissions.js` ; hook `usePoll(cardId, userId)` dans `src/features/discussion/` (chargement sondage + options + votes, mutations de gestion et de vote, optimistic UI sur le vote, pas de Realtime).
   - C : UI — `CreatePollModal` (question + 2 à 10 options, bottom-sheet calqué sur `EditCardModal`) et `PollSection` autonome (affichage, vote nominatif avec barres et noms des votants, gestion clôturer / rouvrir / supprimer, états verrouillés), montée dans `CardPage` entre la description et les pièces jointes. Correctif filigrane (fond `bg-carte` opaque sur description / sondage / pièces jointes).
   - D : Tests multi-rôles + mise à jour de la documentation (ce bloc).

16 quater. ✓ **Étape 16 quater — Sondages Discussion : choix multiple + ajout d'options — EN PRODUCTION le 18/11/2026** (branche `feature/module-agenda`, `main` e2724f7) — cf. module Discussion, « Sondage par carte ». `16quater-1` (colonne `multiple`, contrainte par option, 2 déclencheurs), suite `16quater-2`, retour arrière `16quater-9` ; écrans `CreatePollModal` / `PollSection` / `usePoll`.
   - **Bascule** (18/11, ~15h50) : sauvegarde `23-16` de 15h51 (10,3 Mo) ; `16quater-1` en production ; `16quater-2` **23/23 en production** (transaction annulée) ; sondage « disponibilité jours fériés et ponts / année 2027 (mars à août) » de Charlotte converti en choix multiple (`multiple = true`, 8 options et 4 votes conservés) ; push `main`.
   - ⚠ Entre le passage du SQL et le déploiement Vercel, l'ancien écran (upsert sur `(poll_id, user_id)`, contrainte supprimée) ne pouvait plus voter ; idem pour une PWA restée sur l'ancienne version tant qu'elle n'est pas rechargée.
   - **Pas vérifié à l'écran avant la bascule** (le navigateur intégré n'a pas pu lancer l'appli de test) : premier essai réel = en production.

17. ✓ **Étape 17 — FAITE** (sous-étapes 17A → 17E + correctif iOS) — Notifications push Firebase FCM

Architecture retenue : **un seul service worker** (stratégie `injectManifest` de `vite-plugin-pwa`, en remplacement de `generateSW`) qui héberge à la fois le precache Workbox **et** le handler FCM en arrière-plan. `getToken` réutilise notre SW (paramètre `serviceWorkerRegistration`), donc **pas** de `firebase-messaging-sw.js` séparé. Ce montage est le pattern supporté et fonctionnel sur iOS (push iOS depuis 16.4, via APNs, sans compte Apple Developer ; le SW est bundlé en production donc OK sur Safari iOS).

   - **17A : Console Firebase + variables d'environnement.** Projet Firebase `omnes-orga`, app web, clé VAPID générée. 5 variables **client (non secrètes)** dans `.env` (gitignoré) puis sur Vercel : `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_VAPID_KEY`. Piège rencontré : une valeur `.env` doit tenir sur **une seule ligne** (un saut de ligne collé par erreur corrompt le fichier).
   - **17B : Service worker unique.** `src/sw.js` (Workbox : `precacheAndRoute` + `cleanupOutdatedCaches`, `NavigationRoute` en fallback vers `index.html` avec denylist `[/^\/api/, /supabase\.co/, /\.(?:png|ico|svg|webmanifest)$/]`, cache Google Fonts, `skipWaiting` + `clientsClaim`). `vite.config.js` repassé en `strategies: 'injectManifest'` (`srcDir: 'src'`, `filename: 'sw.js'`, `devOptions.type: 'module'`, `globPatterns` étendus). 6 dépendances dev `workbox-*` en `^7.4.1` (alignées sur Workbox 7 de `vite-plugin-pwa`). Precache ~21 entrées (~1,4 Mo). Enregistrement auto par le plugin (`main.jsx` / `index.html` non touchés).
   - **17C : Client FCM.** Dépendance prod `firebase` (^12). `src/lib/firebase.js` : `initializeApp` + `getMessaging` gardé par `isSupported()`, expose `notificationsSupported()`, `requestNotificationToken()` (permission + `getToken` avec `vapidKey` et `serviceWorkerRegistration` via `navigator.serviceWorker.ready`), `onForegroundMessage()`. Handler ajouté dans `src/sw.js` (`firebase/app` + `firebase/messaging/sw`, `onBackgroundMessage` data-only → `showNotification` icône `/pwa-192x192.png`, plus listener `notificationclick` : focus du client existant ou `openWindow`). Hook `src/hooks/useNotifications.js` (états `supported` / `permission` / `enabling` / `error` ; `enableNotifications()` stocke le token dans `profiles.fcm_token`). Section Notifications dans `src/pages/Profil.jsx` (bouton « Activer les notifications », états détection / indisponible / autorisé / refusé). Affichage en premier plan (`onForegroundMessage`) volontairement **non branché** (optionnel ; le Realtime couvre déjà l'app ouverte).
   - **17D : Envoi côté serveur.** Le **seul secret réel** du projet : le JSON de compte de service Firebase, encodé en base64 et stocké en secret Supabase `FIREBASE_SERVICE_ACCOUNT_B64` (le fichier JSON n'est jamais commité). Edge Function `supabase/functions/send-notification/index.ts` (mêmes conventions que `create-medecin` : imports esm.sh dont `jose@5`, CORS, auth du caller via client anon + client `service_role`). Flux : authentifie l'appelant → lit `{ userIds, title, body, url }` → récupère les `fcm_token` → forge un access token Google (`jose` SignJWT RS256, scope `firebase.messaging`) → POST **data-only** vers l'API FCM v1 (`messages:send`, `webpush` Urgency high) → renvoie `{ success, sent, failed, recipients }`. Note : tout utilisateur authentifié peut l'appeler (acceptable en V1 pour un cabinet de confiance). Testée via `curl` → `{ "success": true, "sent": 1 }`.
   - **17E : Déclencheurs + production.** `src/lib/notify.js` expose `notifyUsers({ userIds, title, body, url })` — wrapper « fire-and-forget » autour de `supabase.functions.invoke('send-notification', …)`, filtre les ids vides, avale les erreurs silencieusement (une notif qui échoue ne doit jamais casser l'action métier). 4 déclencheurs, tous **après insertion réussie** et **excluant l'auteur** : message Discussion (`features/discussion/useCard.js`), message Immobilier (`features/immobilier/useCard.js`), création de tableau Discussion (`useDiscussion.js`), création de tableau Immobilier (`CreateBoardModal.jsx`). 5 variables ajoutées sur Vercel + redéploiement. **Test iPhone réel réussi** : PWA installée sur l'écran d'accueil, notifications activées, push délivré et affiché.
   - **Correctif iOS (post-test) :** sur iOS, une PWA en arrière-plan est « gelée » → la connexion Realtime se coupe et les messages manqués ne sont pas rechargés au retour (au tap sur la notif, le fil apparaissait périmé). Fix : un `useEffect` qui écoute `visibilitychange` et rappelle `refetch()` dès que `document.visibilityState === 'visible'`, ajouté dans `features/discussion/useCard.js` et `features/immobilier/useCard.js`. Bénéficie à tout retour au premier plan, pas seulement aux notifs.

18. ✓ **Étape 18 — FAITE** (sous-étapes 18A → 18C) — Socle « non-lus » : pastilles d'accueil + section « En attente »

Objectif : faire remonter sur la page d'accueil tout ce qui attend l'utilisateur, via un seul socle qui alimente à la fois les pastilles des tuiles et une section « En attente » sous la grille. Périmètre : messages non lus (Discussion + Immobilier), sondages Discussion non votés, et sondages de présence des événements à venir non répondus.

   - **18A : Socle SQL — fonction RPC `get_mon_activite()`.** Une seule fonction `SECURITY DEFINER` (search_path figé sur `public, pg_temp`, même pattern que `is_board_member`), qui renvoie pour `auth.uid()` une liste plate typée. Aucune table créée : on agrège les tables de suivi existantes (`discussion_card_reads`, `immobilier_card_reads`, `discussion_poll_votes`, `evenement_reponses`), rien à maintenir par trigger. Quatre branches en `union all` : (1) messages non lus Discussion et (2) Immobilier — sur cartes ouvertes et non archivées, dans un tableau non archivé où je suis membre, en comptant les messages des autres postérieurs à mon `last_read_at` de la carte (ou tous si je n'ai jamais ouvert la carte) ; (3) sondages Discussion ouverts (`closed = false`) sur carte ouverte où je n'ai pas de ligne de vote ; (4) sondages de présence d'événements avec `sondage_actif = true`, pas encore passés (`coalesce(date_fin, date_debut) >= current_date`) et sans réponse de ma part. Colonnes renvoyées : `item_type` (message/sondage), `module` (discussion/immobilier/evenements), `board_id`, `board_titre`, `card_id`, `evenement_id`, `couleur`, `titre`, `non_lus`, `ref_at`. La fonction normalise au passage les noms anglais Discussion vers une sortie unique (point de normalisation EN→FR centralisé). `execute` révoqué de `public`, accordé à `authenticated`. SQL versionné `docs/sql/18A-1-home-activite-rpc.sql`.
   - **18B : Hook `useMonActivite`** (`src/hooks/useMonActivite.js`). Appelle la RPC via `supabase.rpc('get_mon_activite')` et agrège côté client. Expose `{ items, parModule, loading, error, refetch }` : `items` = la liste triée (feed), `parModule` = compteurs par module sous la forme `{ nonLus, sondages, cartes, total }` (les 3 modules toujours initialisés à zéro pour que l'UI lise sans garde). `total = cartes + sondages` (nombre de choses distinctes à traiter). Conventions alignées sur les autres hooks : dépendance `user?.id` (et non `user`) pour éviter la boucle de fetch au refresh du JWT (leçon 16D-bis), `refetch` via `reloadKey`, et rechargement automatique au retour au premier plan via `visibilitychange` (pattern de l'étape 17, utile car la PWA iOS est gelée en arrière-plan).
   - **18C : UI (pastilles + section « En attente »).** `ModuleTile` supportait déjà une prop `badge` (pastille blanche en haut à droite, teintée de la couleur du module) : elle est simplement branchée depuis `Home.jsx` avec `badge = parModule[key].total` (mappée sur `discussion` / `immobilier` / `evenements` ; les autres tuiles n'ont pas de pastille). `ActivityList.jsx` est réécrit (il n'était qu'un placeholder statique) : il reçoit `items` + `loading` + `onSelect`, et affiche pour chaque ligne une pastille couleur module, le titre (carte / question de sondage / titre d'événement) et une ligne meta (« N nouveaux messages · Tableau », « Sondage à voter · … », « Sondage de présence à répondre »), le tout cliquable. `Home.jsx` gère la navigation : ligne Discussion/Immobilier → `/{module}/:boardId/:cardId`, ligne Événement → `/evenements/:id`. Titre de section « En attente », état vide « Rien en attente pour le moment. ». La liste ne clignote pas lors d'un refetch en arrière-plan (on garde l'affichage tant qu'on a déjà des items).

Décisions :

- Pastille = `total` (cartes avec du nouveau + sondages en attente), un compte « calme » et cohérent sur les 3 modules (pour Événements, c'est le nombre de sondages non répondus). Le hook expose aussi `nonLus` (nombre de messages) si l'on veut plus tard un style « WhatsApp » sur Discussion/Immobilier.
- Messages comptés sur cartes ouvertes et non archivées uniquement, et hors mes propres messages.
- Périmètre « à voter » = sondages Discussion + sondages de présence des événements à venir. Immobilier n'a pas de sondage ; un événement sans sondage ne remonte pas.

Fichiers ajoutés : `docs/sql/18A-1-home-activite-rpc.sql`, `src/hooks/useMonActivite.js`.
Fichiers modifiés : `src/pages/Home.jsx` (branche `useMonActivite`, pastilles, navigation du feed), `src/components/home/ActivityList.jsx` (placeholder → feed réel). `ModuleTile.jsx` inchangé (prop `badge` déjà présente).

   - ✓ **Sous-étape 18D — Pastille d'icône (App Badge) sur la PWA installée.** Affiche le nombre d'éléments « en attente » directement sur l'icône de l'app à l'écran d'accueil (façon Mail / WhatsApp), via l'API Badging (`navigator.setAppBadge` / `clearAppBadge`). Supportée sur iOS/iPadOS 16.4+ pour une PWA **installée**, dès lors que la permission notifications est accordée (étape 17). Le nombre affiché = total « en attente » du compte, **identique** à `items.length` de `get_mon_activite` (donc cohérent avec les pastilles de tuiles et la section « En attente »).

     - **Phase 1 — app au premier plan.** Un effet dans `useMonActivite` pose la pastille (`setAppBadge(items.length)`, ou `clearAppBadge()` si 0) à chaque mise à jour des données. Couvre l'ouverture de l'app et le retour au premier plan (l'effet `visibilitychange` du hook recharge les données). Feature-detection `'setAppBadge' in navigator` → no-op silencieux sur les plateformes non supportées.

     - **Phase 2 — app fermée, à la réception d'un push.** Pour que la pastille bouge même app fermée, c'est le service worker qui la pose à la réception du push :
       - **Fonction SQL `get_activite_count(p_user_id uuid)`** (`docs/sql/18B-1-get-activite-count.sql`) : version paramétrée (par user) de `get_mon_activite`, qui renvoie juste le compteur. `SECURITY DEFINER`, `search_path` figé, `execute` accordé à `service_role` **uniquement** (elle est appelée par l'Edge Function ; l'app n'appelle jamais cette fonction — elle utilise `get_mon_activite`, scopée à `auth.uid()`). Même logique de périmètre que `get_mon_activite`.
       - **Edge Function `send-notification`** : pour chaque destinataire, calcule son compteur via la RPC `get_activite_count` et l'injecte dans le payload `data` sous la clé `badge` (en **chaîne**, car les valeurs `data` FCM doivent être des chaînes). Effet de bord utile : **tout** push recale la pastille sur la valeur exacte du destinataire.
       - **Service worker `src/sw.js`** : la pastille est posée dans un **vrai listener `push`** (`self.addEventListener('push', …)`) enveloppé dans `event.waitUntil(...)`. **Piège iOS résolu ici** : `setAppBadge` appelé à l'intérieur du callback `onBackgroundMessage` de FCM n'est **pas** appliqué par Safari/iOS (bug firebase-js-sdk #8416). On conserve donc `onBackgroundMessage` uniquement pour afficher la notification (`showNotification`, exigé par WebKit pour chaque push), et on pose la pastille séparément dans le listener `push`. Aucun doublon de notification (le listener `push` n'affiche rien).

     **Décisions :**
     - Compteur = nombre de « choses en attente » (cartes avec du nouveau + sondages), identique partout (tuiles, section « En attente », pastille d'icône). Conséquence : 3 messages dans la même carte = « 1 » (une carte avec du nouveau), pas « 3 » — choix de cohérence assumé plutôt qu'un décompte au message près façon WhatsApp strict.
     - Le compteur est calculé **par destinataire au moment du push** (après insertion du message), donc la pastille reste exacte.

     **Fichier ajouté :** `docs/sql/18B-1-get-activite-count.sql`.
     **Fichiers modifiés :** `src/hooks/useMonActivite.js` (effet App Badge — Phase 1), `supabase/functions/send-notification/index.ts` (compteur par destinataire + champ `badge` dans le payload), `src/sw.js` (listener `push` qui pose la pastille).

   - ✓ **Sous-étape 18E — Retouches du système « non-lus » (3 corrections de finition).** Aucune migration SQL, aucune nouvelle infra : ces trois retouches réutilisent les briques existantes.

     - **18E-1 — La pastille d'icône s'efface dès la lecture.** Avant, la pastille n'était recalculée que par `useMonActivite`, monté uniquement sur la Home : il fallait remonter jusqu'à l'accueil pour la voir baisser. Nouveau helper `src/lib/appBadge.js` exposant `refreshAppBadge()` (appelle `get_mon_activite`, compte les lignes, pose/efface la pastille). Appelé juste après le marquage « lu » dans `markCardRead` (Discussion) et `markRead` (Immobilier), donc la pastille reflète l'état réel dès qu'on ouvre une carte, sans repasser par la Home. Feature-detection (no-op silencieux si l'API Badging est absente).

     - **18E-2 — Push (et donc pastille) à la création d'un sondage.** Avant, aucun push ne partait à la création d'un sondage (les déclencheurs de l'étape 17 ne couvraient que les messages et la création de tableau), donc l'icône ne se mettait pas à jour app fermée. Ajout de deux appels `notifyUsers` (fire-and-forget) : à la création d'un **sondage Discussion** (`usePoll.createPoll` → membres du tableau, hors créateur) et à la création d'un **événement avec sondage de présence** (`useEvenements.createEvenement` → tous les comptes actifs, hors créateur). La chaîne existante fait le reste : l'Edge Function recalcule `get_activite_count` par destinataire et le service worker pose la pastille. Décisions assumées : le sondage d'événement notifie **tout le cabinet** (c'est « en attente » pour tout le monde) ; le déclenchement se fait à la **création** (pas si on active le sondage en éditant un événement existant).

     - **18E-3 — Le clic sur une notification ouvre la bonne carte / le bon événement.** Avant, app en arrière-plan, le `notificationclick` faisait `focus()` sans naviguer (on restait sur la page courante / la Home) ; `client.navigate()` s'est révélé peu fiable sur iOS. Solution retenue : le service worker envoie un message `{ type: 'NAVIGATE', url }` à l'app ouverte (`client.postMessage`), et un écouteur monté dans `src/App.jsx` (`ServiceWorkerNavigation`, à l'intérieur du Router) navigue via React Router — **sans rechargement**, fiable sur iOS. App complètement fermée : `openWindow(url)` ouvre directement la bonne URL. Vaut pour les notifs de message comme de sondage.

     **Fichier ajouté :** `src/lib/appBadge.js`.
     **Fichiers modifiés :** `src/features/discussion/useCard.js` et `src/features/immobilier/useCard.js` (recalcul pastille après « lu »), `src/features/discussion/usePoll.js` et `src/features/evenements/useEvenements.js` (push à la création d'un sondage), `src/sw.js` (`notificationclick` → `postMessage`), `src/App.jsx` (écouteur `ServiceWorkerNavigation`).

     **Note multi-plateforme (Android) :** la pastille **numérique** d'icône repose sur l'API Badging, non supportée par Chromium sur Android — à la place, Android affiche automatiquement un **point** sur l'icône tant qu'une notification est non lue dans le volet (géré par l'OS). Les utilisateurs Android ont donc un point de présence plutôt qu'un chiffre ; le compteur exact reste visible dans l'app (tuiles + « En attente »). Nos appels `setAppBadge`/`clearAppBadge` y sont sans effet visible mais sans danger (feature-detection). Push, deep-link, installation et section « En attente » fonctionnent normalement sur Android (souvent mieux que sur iOS).

19. ✓ **Étape 19 — FAITE** (sous-étapes 19A → 19D) — Visionneuse d'image intégrée (pièces jointes & documents)

Problème de départ : cliquer sur une photo en pièce jointe se comportait mal une fois l'app déployée. Sur iPhone en PWA installée, l'image sortait de l'application via la feuille de partage iOS (Aperçu) ; sur Android, les images (testé en JPEG) ne s'ouvraient pas du tout. Les PDF, eux, s'ouvraient correctement sur les deux systèmes.

Cause : depuis l'étape 15 bis, toutes les pièces jointes passaient par `openOrDownload`, qui tente d'**ouvrir** le fichier (nouvel onglet ou téléchargement). Or ces deux voies sont bloquées ou peu fiables sur mobile pour une image.

Solution retenue : pour une image, on ne l'**ouvre** plus — on l'**affiche directement dans l'application**, dans une visionneuse plein écran (un simple `<img>` avec une URL signée). Ce n'est ni un `window.open()` ni un téléchargement, donc les blocages iOS PWA et Android ne s'appliquent pas : un clic, l'image reste dans l'app, sur les deux plateformes. Les autres types (PDF, Word, Excel…) gardent leur comportement existant via `openOrDownload`.

   - **19A : Fondations transverses.** Composant `src/components/common/ImageViewerModal.jsx` — visionneuse plein écran via React Portal (overlay sombre, fermeture au tap/croix/Échap, verrouillage du scroll du body). Zoom maison **sans dépendance externe** : double-tap / double-clic pour basculer x1 / x2.5, pincer pour zoomer finement, glisser pour déplacer quand c'est zoomé (utile pour lire une ordonnance ou un résultat photographié). Filet de sécurité : un bouton « Télécharger » s'affiche si l'image ne peut pas être rendue par le navigateur (cas HEIC sur Android, cf. limitations). Dans `src/lib/storageOpen.js` : ajout de `isImage(mimeType)` et de `createSignedImageUrl({ supabase, bucket, storagePath, expiresIn })` (URL signée d'un bucket privé pour le `src` de l'image).
   - **19B : Immobilier.** La chip ouvrant elle-même les fichiers, le branchement est dans `AttachmentChip.jsx` : si l'attachement est une image → visionneuse ; sinon → `openAttachment` (inchangé). Ajout dans `immobilierStorage.js` de `getAttachmentImageUrl(attachment)` et `downloadAttachment(attachment)` (repli Blob pour le bouton « Télécharger » de la visionneuse).
   - **19C : Discussion.** La chip déléguant l'ouverture via `onOpen`, le branchement est dans la section `CardAttachments.jsx` (la chip n'est pas touchée, l'ouverture des PDF/Word continue de passer par le parent). Ajout dans `discussionStorage.js` de `getAttachmentImageUrl(storagePath)` (le repli téléchargement réutilise `downloadAttachment` déjà présent).
   - **19D : Cabinet pratique, SIM, Événements.** Mutualisé via un hook partagé `src/hooks/useImageViewer.js` : il expose `openFile(id, nom, mimeType)` (image → visionneuse ; sinon → repli) et `viewerProps` (à étaler sur `ImageViewerModal`). Pour Cabinet et SIM, le branchement est dans le composant `DrivePage` de chaque module (les pages `Cabinet.jsx` / `CabinetFolder.jsx` / `Sim.jsx` / `SimFolder.jsx` ne sont **pas** modifiées) : le hook reçoit `onOpenFile` comme repli et `onDownloadFile` comme téléchargement, ce qui préserve la gestion d'erreur existante des pages. Pour Événements, branchement direct dans `EvenementDocuments.jsx`. Ajout d'un `getCabinetImageUrl` / `getSimImageUrl` / `getEvenementImageUrl` dans les helpers Storage respectifs.

Décisions :
- La visionneuse s'applique à **toutes les images de l'app** (pièces jointes de chat + documents des Drive), sur toutes les plateformes (y compris Mac), pour un comportement uniforme.
- Point d'injection choisi au plus près de l'existant module par module (chip pour Immobilier, section pour Discussion, `DrivePage` pour les Drive), ce qui minimise les fichiers touchés et préserve les comportements en place.
- Zoom volontairement minimal mais suffisant pour l'usage médical (lire un document photographié).

Fichiers ajoutés : `src/components/common/ImageViewerModal.jsx`, `src/hooks/useImageViewer.js`.
Fichiers modifiés : `src/lib/storageOpen.js` ; Immobilier `immobilierStorage.js` + `AttachmentChip.jsx` ; Discussion `discussionStorage.js` + `CardAttachments.jsx` ; Cabinet `cabinetStorage.js` + `DrivePage.jsx` ; SIM `simStorage.js` + `DrivePage.jsx` ; Événements `evenementStorage.js` + `EvenementDocuments.jsx`. Aucune migration SQL, aucun changement de permissions/RLS.

---

20. ✓ **Étape 20 — FAITE** (sous-étapes 20A → 20E) — Rôle poste_bureau (borne desktop) + responsive Home

   - **20A :** Ajout de la valeur `poste_bureau` à l'enum `user_role` (`docs/sql/20A-1-add-poste-bureau-enum.sql`, lancé seul hors transaction). Audit des 6 fonctions `SECURITY DEFINER` raisonnant par rôle (`is_super_admin`, `can_read_compta`, `is_sim_member`, `can_create_discussion_board`, `is_immobilier_member`, `can_create_immobilier_board`) : toutes en liste blanche, `poste_bureau` exclu automatiquement de SIM, RIB, création de tableaux Discussion/Immobilier et appartenance Immobilier. Aucun patch de fonction requis.
   - **20B :** `modules.js` — `ROLES.POSTE_BUREAU`, label « Poste bureau », ajouté à `allowedRoles` de trombinoscope / annuaire / cabinet_pratique uniquement. `permissions.js` — `canViewSensitiveFields` passée en liste blanche explicite (exclut désormais poste_bureau comme le remplaçant), ajout du helper `isPosteBureau`. `useMedecins.js` — `.neq('role', 'poste_bureau')` pour ne pas afficher le compte borne comme une fiche. MemberPickers déjà safe (liste blanche de rôles à l'invitation).
   - **20C :** borne UI — masquage du bouton Déconnexion et de la section Notifications (`Profil.jsx`), masquage de la section « En attente » (`Home.jsx`), tous conditionnés à `isPosteBureau(role)`.
   - **20D :** compte borne créé via dashboard Supabase (auth + UPDATE `profiles` role/prenom/nom, `actif = true`). Responsive Home : contenu borné dans une colonne centrée `max-w-md mx-auto` (aspect bouton retrouvé sur desktop), header « Bonjour » sans prénom pour le poste bureau. Pages module inchangées.

Note d'exploitation : compte partagé, session persistante (localStorage). Bouton déconnexion masqué volontairement ; pour délogger un poste, vider les données de site depuis le navigateur (opération d'admin). Création d'autres comptes bureau : dashboard Supabase puis UPDATE du rôle (l'Edge Function `create-medecin` n'accepte pas `poste_bureau` — non patchée, besoin ponctuel).

Limitation connue : autoriser le poste bureau à écrire dans l'Annuaire est une exception assumée à « borne = lecture seule » (module sans donnée sensible). Les entrées créées depuis un poste bureau ont pour auteur le compte partagé.

---

21. ✓ **Étape 21 — FAITE** (sous-étapes 21A → 21D) — Module Codes d'accès (maisons de retraite, cabinet, domiciles)

Besoin de départ : les associés n'arrivent jamais à retrouver leurs codes de session informatique / logiciel de dossier patient en maison de retraite (et les remplaçants en ont parfois besoin pour se loguer). Élargi à la demande de l'équipe : codes du cabinet (wifi, boîte à clés) et digicodes de domiciles de patients, avec des catégories libres extensibles depuis l'app.

   - **21A :** tables `lieux` (nom, categorie libre, adresse, telephone, note) et `codes_acces` (`titulaire_id` NULL = code commun ; FK en CASCADE côté lieu et côté titulaire, cf. section module 8) + RLS stricte via `can_read_codes()` (remplaçant inclus, poste_bureau exclu) et `can_write_codes()` (associés seuls). 8 policies. Scripts `21A-1` / `21A-2`.
   - **21B :** tuile Home « Codes d'accès » (olive, `KeyRound`, masquée au poste_bureau), routes `/codes` + `/codes/nouveau`, liste des lieux calquée sur l'Annuaire (recherche + pills de catégories dérivées des données + compteur « N codes »), formulaire `LieuForm` avec suggestions de catégories (3 par défaut + celles en base), helpers `canAccessCodes` / `canWriteCodes`, garde de page « Accès restreint ».
   - **21C :** route `/codes/:id` — fiche lieu avec codes en 3 sections (Codes communs / Mes codes / Codes des collègues, ces derniers repliés par défaut sous l'avatar de chaque médecin), `CodeRow` avec masquage par défaut + tap-to-reveal + copie sans révélation, bottom-sheet `CodeAccesFormModal` (segmenté Commun/Personnel, sélecteur de médecin via `useMedecins`, suppression avec `ConfirmDialog`). Après création d'un lieu, redirection directe sur sa fiche.
   - **21D :** édition/suppression du lieu depuis sa fiche (réutilise `LieuForm` ; la confirmation de suppression annonce le nombre de codes emportés par la cascade), bandeau lecture seule pour le remplaçant, documentation (section module 8, matrice des accès, limitations).

Fichiers ajoutés : `docs/sql/21A-1`, `docs/sql/21A-2`, `src/hooks/useLieux.js`, `src/hooks/useLieu.js`, `src/pages/CodesAcces.jsx`, `src/pages/LieuNouveau.jsx`, `src/pages/LieuDetail.jsx`, `src/components/codes/LieuForm.jsx`, `src/components/codes/CodeRow.jsx`, `src/components/codes/CodeAccesFormModal.jsx`.
Fichiers modifiés : `src/lib/modules.js`, `src/lib/permissions.js`, `src/pages/Home.jsx`, `src/App.jsx`.

---

22. ⏳ **Étape 22 — EN COURS** — Module Agenda : intégration de l'appli OMNÈS PLANNING (agenda de gardes créé avec Bolt, projet Supabase séparé)

Le module a sa **propre doc de référence** : `docs/integration-agenda.md` (contexte, contraintes, mapping des rôles, plan dédié en 8 étapes, refonte du roulement, import Excel) — la lire avant de travailler sur ce module. Développement sur la branche `feature/module-agenda`. Le code source de l'agenda d'origine est posé en lecture seule dans `reference-agenda/` (exclu de Git et du lint), à ne jamais modifier.

   - **Étape 1/8 du plan agenda — FAITE (23/07/2026)** : squelette `src/modules/agenda/` (50 fichiers TypeScript copiés tels quels, non routés donc invisibles) + second client Supabase `supabaseAgenda` pointant vers le projet Planning (`VITE_AGENDA_SUPABASE_URL` / `VITE_AGENDA_SUPABASE_ANON_KEY`). Détail dans la section « Suivi d'avancement » d'`integration-agenda.md`.

   - **Étape 2/8 du plan agenda — FAITE (23/07/2026)** : colonne `profiles.agenda_beta_access` (script `docs/sql/22-2A`, activée pour les 2 super_admin = le duo de bêta-testeurs), tuile « Planning » sur la grille d'accueil (canard, `CalendarClock`, mécanisme générique `betaFlag` dans `modules.js` — drapeau et mécanisme retirés le 22/09/2026, cf. « Sortie de bêta du Planning »), route `/planning` chargée en `React.lazy` (chunk séparé ~42 kB gzip). Correction au passage de la collision du token Tailwind `fuchsia` (marque vs gamme standard). Détail dans « Suivi d'avancement » d'`integration-agenda.md`.

24. ✓ **Étape 24 — Module Signatures — EN PRODUCTION le 16/11/2026** (branche `feature/module-agenda`) — signature électronique simple de PDF, moteur générique (cf. module 9). 24A schéma + RLS (`24A-1`, `24A-2`, suite `24A-3`), 24B bucket (`24B-1`), 24C fonctions serveur (`24C-1`) + Edge Function `signature`, 24D écrans, 24E scellement (pdf-lib), 24F fil « En attente » (`24F-1`), 24G tests et doc.
   - **Essai réel sur l'environnement de test** (16/11, téléphone de Matthieu, 3 comptes d'essai redirigés vers sa boîte mail) : demande « Statuts » signée par deux comptes, codes reçus par mail, scellement et certificat vérifiés. Bug trouvé et corrigé : au retour de l'appli Mail, la page Safari se rechargeait et la saisie du code repartait de zéro (boucle de codes) ; l'étape « code » est désormais mémorisée 10 minutes dans l'onglet (`sessionStorage`), et le code figure dans l'objet du mail, lisible dans la notification.
   - **Bascule** (16/11, 17h) : sauvegarde `23-16` de 17h16, puis `24A-1`, `24A-2`, `24B-1`, `24C-1`, `24F-1` ; `24A-3` rejouée en production (119/119, transactions annulées) ; compteur « en attente » des 35 comptes actifs identique avant/après ; secret `SIGNATURE_CODE_SECRET` posé (la clé Resend de production est réutilisée) ; fonction `signature` déployée (`--use-api --no-verify-jwt`) ; code publié sur `main`.
   - **Reste ouvert** : relecture juridique du texte de consentement et du certificat **avant le premier vrai document**. (Couleur : réglée par l'étape 25, olive comme le module Contrats.)
   - **Environnement de test** : `23-18` corrigé (schémas effacés avant les comptes), `23-19` découpe ses insertions par taille. ⚠ `23-19` recharge `auth.users` sans `aud` ni `instance_id`, avec des jetons NULL : aucune connexion n'y est possible tant qu'on ne complète pas ces champs (fait par `24C-2` pour ses comptes et pour les 3 comptes d'essai `mcadennes+orga-test-*`).
25. ✓ **Étape 25 — Fusion SIM + Signatures : module Contrats — EN PRODUCTION le 17/11/2026** (branche `feature/module-agenda`) — cf. module 6, sous-section « Étape 25 ». 25A données et droits (`25A-1` à `25A-4`, suite `25A-5`, retour arrière `25A-9`), 25B classement automatique (Edge Function, action `classer`), 25C écrans (tuile Contrats, onglets, Mes contrats, menus ⋮), 25D tests, 25E doc.
   - **Essai réel sur l'environnement de test** (17/11, iPhone de Matthieu, comptes d'essai, version compilée servie sur le réseau local) : import d'un PDF dans « Asso 1901 », « Faire signer », deux signatures avec code par mail, rangement automatique « … - signé.pdf » dans le même dossier, 2 personnes concernées. Bug trouvé et corrigé : l'import tournait sans fin, `crypto.randomUUID()` n'existant pas dans Safari hors contexte sécurisé (`http://` du réseau local) — helper `src/lib/identifiant.js` et message d'erreur au lieu du chargement infini (seul l'import SIM l'utilise ; Cabinet, Événements, Discussion et Immobilier appellent encore `randomUUID`, sans effet en production qui est en https).
   - **Bascule** (17/11, ~13h50) : sauvegarde `23-16` de 13h48 (10,2 Mo), empreinte `23-20` d'avant rangée dans `archives/orga-mesures/prod-avant-25A-2026-11-17.json` ; `25A-1` à `25A-4` en production ; écarts mesurés identiques au test (9 policies ajoutées, 3 remplacées, 0 modifiée, 3 fonctions) ; `25A-5` 121/121 et `24A-3` 119/119 **en production** (transactions annulées, base inchangée : 0 demande, 59 fichiers, 20 dossiers) ; fonction `signature` déployée (`--use-api --no-verify-jwt`) ; push `main`. Comptes d'essai du test : mot de passe remis à celui de l'essai du 16/11 (rangé dans `.env.test`).
26. **Étape 26 — Contrats de remplacement** (à venir) — même moteur, type `contrat_remplacement`, modèle pré-rempli d'après l'annexe 3 du contrat d'exercice en commun (à fournir), champs variables dans `metadonnees` (remplacé, remplaçant, dates, conditions financières), lien éventuel en lecture seule avec le Planning.

---

## Chantier D — sécurité des policies RLS (21/09/2026)

**Le constat.** Le schéma `agenda` vérifie bien `actif` : ses 51 policies
passent toutes par `agenda.peut_acceder()` ou `agenda.est_coordinateur()`,
qui testent `and actif`. Le schéma `public`, lui, l'ignorait totalement :
**aucune** de ses 99 policies ne testait `actif` en mot entier, et les 9
fonctions qui lisent `profiles` (`can_read_codes`, `can_write_codes`,
`can_read_compta`, `is_super_admin`, `current_user_role`, `is_sim_member`,
`is_immobilier_member`, `can_create_discussion_board`,
`can_create_immobilier_board`) filtrent sur `role` et jamais sur `actif`.
Le schéma `storage` non plus : 0 de ses 20 policies.

Mesuré sur l'environnement de test : une fiche désactivée dont le compte
auth n'est pas bloqué voyait **284 lignes**, pouvait insérer dans
l'annuaire, modifier sa propre fiche, et lire 4 buckets de fichiers.
L'exposition est restée **latente** en production — les 7 fiches inactives
ont toutes leur compte bloqué — mais le trou s'ouvre dès qu'un
coordinateur désactive quelqu'un sans le bloquer, ce qui est le geste
naturel.

**Le choix d'architecture : une couche `restrictive`.** Les policies
existantes sont toutes `PERMISSIVE` : elles se combinent avec un **OU**, il
suffit qu'une seule autorise. Une policy `RESTRICTIVE` se combine avec un
**ET** : elle doit être satisfaite *en plus* de tout le reste. On pose donc
un verrou par-dessus, sans toucher à une seule serrure existante.
Corriger les 9 fonctions n'aurait couvert que 30 policies sur 99 ; réécrire
les 69 autres, c'était 69 occasions de casser l'appli en silence. Ici :
**0 policy modifiée**, et le retour arrière est un `DROP POLICY`.
`postgres` et `service_role` ont `rolbypassrls = true` : la couche ne peut
pas enfermer l'administration.

**L'exception sur `profiles`.** La lecture de sa **propre** fiche reste
passante (`id = auth.uid()`). Sans elle, `useRole()` ne recevrait aucune
donnée et resterait bloqué en `loading` : la personne désactivée tomberait
sur un écran blanc. C'est cette ligne qui permet à `ProtectedRoute`
d'afficher l'écran `CompteDesactive`.

**Le trou storage, en plus de `actif`.** `immobilier_storage_select`
n'exigeait que le bucket (`using (bucket_id = 'immobilier-attachments')`) :
tout compte connecté listait et lisait les fichiers du module immobilier,
alors que la table `immobilier_attachments` exige d'être membre du tableau
et que l'écriture dans ce même bucket exige `is_immobilier_member()`. La
porte de derrière était plus ouverte que la porte d'entrée.
Le bucket `avatars` est volontairement laissé tel quel : il est `public`,
ses photos sont servies hors RLS, restreindre la policy ne changerait rien
à leur exposition réelle.

**Les scripts.**

| Script | Rôle | Écrit ? |
|---|---|---|
| `23-20-mesurer-policies.py` | Mesure l'état des policies, empreinte comparable (`--enregistrer` / `--comparer`) | jamais |
| `23-21-exiger-compte-actif.py` | `public.est_actif()` + 29 policies restrictives sur les 27 tables de `public` | `--go` |
| `23-22-test-compte-actif.py` | Les 5 contrôles A→E, transactions annulées | jamais |
| `23-23-cloner-storage-env-test.py` | Clone buckets + policies storage vers le test | test seul |
| `23-24-storage-compte-actif.py` | 2 policies restrictives sur `storage.objects` | `--go` |
| `23-27-profils-recursion-modification.py` | Réécrit la policy 4D d'auto-modification de `profiles` sans relecture de la table (régression du 21/09, trouvée le 28/09) ; 7 contrôles en transactions annulées | `--go` |

Tous : simulation par défaut, `--retour-arriere`, sauvegarde `23-16` de
moins de 6 h exigée mécaniquement avant toute écriture en production.

**Preuves obtenues sur l'environnement de test.** Les 5 rôles actifs voient
exactement le même nombre de lignes qu'avant, table par table (zéro écart).
Les inactifs tombent de 284 à 1 ligne — leur propre fiche —, insertion
refusée, mise à jour sans effet. Côté fichiers : inactifs à zéro, et
`remplacant` / `poste_bureau` perdent le seul bucket immobilier. Le retour
arrière a été joué pour de vrai : état identique à l'empreinte d'origine,
policy par policy et fonction par fonction.

**BASCULÉ EN PRODUCTION le 21/09/2026.** `23-21 --go` puis `23-24 --go`
(dans cet ordre, `23-24` dépend de `est_actif()`), lancés à la main par
Matthieu — le contrôle de permissions de Claude Code refuse ces écritures.
Sauvegarde `23-16` de 17h17 prise juste avant.

Vérifié en base après bascule : **31 policies ajoutées** (29 `public`,
2 `storage`), **0 retirée, 0 modifiée**, les 99 permissives de `public` et
les 20 de `storage` intactes, 27 tables couvertes sur 27. Les 5 rôles
actifs voient exactement le même nombre de lignes qu'avant (336 / 443 /
300 / 307 / 437, inchangés) ; les comptes inactifs passent de 331 et 307
lignes à **1** — leur propre fiche — insertion refusée, mise à jour sans
effet, zéro fichier dans les six buckets.

**Effet de bord voulu** : `remplacant` et `poste_bureau` perdent l'accès
aux fichiers du bucket immobilier. La table `immobilier_attachments` le
leur refusait déjà ; c'est la porte de derrière qui se referme.

**Retour arrière**, dans l'ordre inverse de la pose :
```
python3 docs/sql/23-24-storage-compte-actif.py --retour-arriere --go
python3 docs/sql/23-21-exiger-compte-actif.py --retour-arriere --go
```
Joué pour de vrai sur l'environnement de test avant la bascule : état
identique à l'empreinte d'origine, policy par policy et fonction par
fonction. Empreintes d'avant conservées dans
`~/Documents/claude-projets/archives/orga-mesures/`.

**⚠ Régression trouvée le 28/09/2026, corrigée par `23-27`.** La restrictive
`exiger_compte_actif_lecture` rendait **toute modification de `profiles`
impossible** (`42P17`, récursion infinie) : la policy d'auto-modification de
l'étape 4D, `profiles_update_own_safe_fields`, vérifiait le rôle et le statut
actif en **relisant la table** (`role = (select role from profiles where id =
auth.uid())`), et cette relecture repassait par la nouvelle policy de
lecture. Isolé sur l'environnement de test : sans la restrictive de lecture,
ça passe ; sans celle de modification, ça boucle encore. Effet réel : plus
aucune fiche modifiée du 21/09 à 10h20 au 28/09 — ni jeton de notification,
ni photo, ni édition du Trombinoscope, même par un super_admin. Découvert
parce que Charlotte ne pouvait pas enregistrer son jeton (étape 8R-6 de
l'agenda).

**Correctif** : `docs/sql/23-27-profils-recursion-modification.py`. La
policy 4D est réécrite à **contrôle identique** via deux fonctions
`security definer` existantes, qui lisent la table sans repasser par ses
policies : `role = current_user_role()`, `actif = est_actif()`. Le chantier D
n'est pas touché. Rejoué sur l'environnement de test (correction, retour
arrière au caractère près, correction), puis appliqué en production le 28/09
après la sauvegarde `23-16` de 10h51. **7 contrôles au vert**, en
transactions annulées : son jeton (1 fiche), la fiche d'un autre (0), changer
son rôle (refusé), se désactiver (refusé), compte inactif (0), super_admin sur
sa fiche (1) et sur celle d'un remplaçant (1).

**Leçon** : la suite `23-22` ne testait que la **lecture**. Une couche de
sécurité se teste aussi en écriture, sur chaque commande, avant la bascule.
Et une policy ne doit jamais relire sa propre table : passer par une fonction
`security definer`.

**Reste ouvert.** `anon` dispose des droits DML sur les 27 tables de
`public` — seule la RLS l'arrête, et les 31 policies `to public` ne le
filtrent que par `auth.uid()`. Aucune fuite mesurée, mais la marge est
mince. À traiter en durcissement séparé.

---

## Sortie de bêta du Planning — le rôle à la place du drapeau (22/09/2026)

**Le constat.** Le module Planning est ouvert à tout le cabinet depuis le
17/09, mais l'accès passait toujours par `profiles.agenda_beta_access`, le
drapeau de la phase bêta de juillet. Le script `22-2A` le présentait alors
comme un simple masquage d'icône — « aucune policy RLS ne dépend de cette
colonne ». Ce n'était plus vrai depuis `22-7C-3` : mesuré le 21/09, les
**51** policies du schéma `agenda` passent **toutes** par
`agenda.peut_acceder()` (11) ou `agenda.est_coordinateur()` (41), **zéro**
n'échappe aux deux — et les deux fonctions testaient le drapeau. C'était
donc la vraie barrière de données du module.

**Ce n'était plus une règle, mais un doublon.** Depuis `23-14` (étape 8I,
17/09), le déclencheur `designer_agenda_selon_role` remplit lui-même le
drapeau **à partir du rôle**, à la création d'un compte et à chaque
changement de rôle. La règle « le rôle décide » était déjà écrite, mais en
amont, dans une colonne recopiée, au lieu d'être lue au moment de décider.

**L'équivalence a été mesurée, pas supposée.** Sur les 41 fiches, le drapeau
valait exactement « rôle médecin » : **zéro divergence**. `23-25` refait ce
contrôle en base avant chaque écriture et s'arrête s'il trouve le moindre
écart — il ne prend pas à la place de l'humain une décision qui changerait
l'accès de quelqu'un.

**Le piège : remplacer la ligne, jamais la supprimer.** `peut_acceder()`
portait le commentaire « retirer la ligne ci-dessous pour ouvrir à tous ».
Au pied de la lettre, cela donnait l'accès complet au planning au compte
`poste_bureau` — la borne partagée du cabinet, active, que seul le drapeau
tenait à l'écart. La condition a donc été remplacée par une **liste
blanche** de rôles (`super_admin`, `associe_gerant`, `associe`,
`remplacant`), alignée sur les `allowedRoles` de la tuile : un rôle ajouté
plus tard n'aura rien par défaut. C'est l'oubli qui ferme, pas celui qui
ouvre.

**Ce que la contre-épreuve a montré.** Avant la bascule, poser
`agenda_beta_access = true` sur le compte du poste de bureau lui ouvrait
**les 2511 gardes** (mesuré en transaction annulée sur la production le
21/09). Après, le même geste ne donne rien. Le trou était latent — personne
n'avait de raison de poser ce drapeau — du même genre que celui du chantier
D : il s'ouvrait au premier geste de quelqu'un voulant bien faire.

**Les scripts.**

| Script | Rôle | Écrit ? |
|---|---|---|
| `23-25-agenda-sortie-de-beta.py` | Remplace le corps des 2 fonctions par la liste blanche | `--go` |
| `23-26-agenda-preuve-sortie-de-beta.py` | Les 3 volets de preuve, transactions annulées | jamais |

`23-25` : simulation par défaut, `--retour-arriere`, sauvegarde `23-16` de
moins de 6 h exigée mécaniquement en production, et **refus d'écrire si le
corps trouvé en base ne correspond pas à l'empreinte md5 attendue** — sans
quoi le retour arrière restaurerait une version périmée.

**Preuves obtenues.** Volet **A** : les 41 fiches une par une, chacune sous
son identité — réponse des deux fonctions identique avant et après. Volet
**B** : 7 témoins (un par couple rôle/actif) sous `set local role
authenticated`, comptage sur les 16 tables — **zéro écart sur 112
comptages**. Volet **C** : la contre-épreuve force le drapeau à diverger du
rôle pour établir lequel décide ; ses réponses s'**inversent** entre avant
et après, ce qu'un simple « rien n'a changé » ne prouverait pas. Le retour
arrière a été joué pour de vrai deux fois sur l'environnement de test :
corps d'origine restitué au caractère près.

**BASCULÉ EN PRODUCTION le 22/09/2026 à 11h31**, sauvegarde `23-16` prise
deux minutes avant. Vérifié après : les deux fonctions décident selon le
rôle, les 51 policies intactes, `poste_bureau` et les 7 comptes inactifs à
zéro ligne, les 33 comptes médecins voient leurs 2511 gardes. Code en
production : `canAccessAgenda(role)` dans `permissions.js`, `Agenda.jsx` sur
ce rôle, `modules.js` sans `betaFlag` ni son mécanisme générique.

**Retour arrière** (les deux fonctions, en une transaction) :
```
python3 docs/sql/23-25-agenda-sortie-de-beta.py --retour-arriere --go
```

**Reste ouvert.** La colonne `profiles.agenda_beta_access` **n'est pas
supprimée** : plus personne ne la lit pour décider, mais elle reste en base
et le déclencheur de `23-14` continue de la remplir. Six scripts de
`docs/sql` la lisent (dont les suites de test et `23-12`), et un
`DROP COLUMN` serait irréversible. Sa suppression, avec la reprise de ces
six scripts, est un chantier à part. À noter aussi : la liste des rôles vit
désormais à **trois endroits** (la fonction SQL, `allowedRoles` dans
`modules.js`, `canAccessAgenda` dans `permissions.js`) — duplication que le
projet pratique déjà pour SIM et les Codes d'accès ; les trois commentaires
se citent mutuellement.

---

## Limitations connues

- **Création d'un médecin sans UI dédiée** — RÉSOLU à l'étape 14. Le super_admin peut désormais créer un médecin directement depuis `/trombinoscope` via le bouton "+ Nouveau médecin". La voie dashboard Supabase reste disponible mais n'est plus le chemin nominal.
- **Filtrage des champs sensibles côté frontend** — la RLS `profiles_select_all_authenticated` autorise la lecture de toute la table `profiles` à tout utilisateur authentifié **et actif** (depuis le chantier D, une policy restrictive exige `public.est_actif()` ; la règle `using true`, elle, est inchangée). Le masquage de `jours_disponibles` et `notes_internes` pour les remplaçants se fait côté React. Si on a besoin d'une sécurité forte (les remplaçants ne doivent jamais voir ces données via une requête manuelle), migrer vers une vue PostgreSQL filtrée par rôle.
- **Gestion des RIB centralisée sur le super_admin** — depuis l'étape 11, les RIB (`profiles_compta`) sont saisis et modifiés uniquement par le super_admin, depuis la fiche Trombinoscope de chaque médecin. Les médecins associés (associe / associe_gerant) les consultent en lecture pour payer les remplaçants. Les remplaçants n'ont aucun accès (ni lecture ni écriture). Pas de validation BIC (seul l'IBAN est validé par checksum mod-97). Pas d'historique des modifications de RIB (hard delete, dernière valeur écrase).
- **Immobilier : deux vues des participants** — depuis le 24/09/2026, taper la pile d'avatars ouvre `MembersSheet` (lecture seule, coup d'œil), tandis que le menu trois-points garde `ManageMembersModal` (inviter / retirer / quitter). Répartition volontaire : consultation d'un côté, action de l'autre. Discussion n'a que la première, le module n'ayant pas d'écran de gestion des membres. À revoir si l'usage montre que les médecins cherchent la gestion en tapant les avatars.
- **Badge « Créateur » : libellé unique, sémantique à deux vitesses** — le badge marque `discussion_board_members.role = 'owner'` (Discussion) et `immobilier_board_members.role_in_board = 'owner'` (Immobilier). Dans les deux cas il s'agit en pratique du créateur du tableau, et d'une seule personne (cf. `MembersSheet` dans les composants transverses). Les droits attachés diffèrent pourtant : côté Discussion le créateur peut renommer et archiver (via `board.created_by`, pas via le rôle de membre, qui est purement descriptif) ; côté Immobilier il peut en plus inviter, retirer et éditer les cartes. Un même mot pour deux périmètres — acceptable tant que le créateur reste unique, à réexaminer si on ouvre un jour la promotion en owner.
- **Cohérence du nommage Discussion** — le module Discussion utilise des noms anglais (`title`, `status`, `archived`, `created_by`) en BDD, hooks et composants, alors qu'Immobilier utilise le français (`titre`, `statut`, `archive`, `auteur_id`). Cette dette de nommage transverse rend la lecture du code plus pénible (helpers de normalisation en transit dans `Recherche.jsx`) mais n'a pas d'impact utilisateur. Renommage prévu en étape 12 ter ou après le déploiement Vercel : impacte les colonnes Postgres, les RLS, les fonctions SECURITY DEFINER (`is_board_member`, `is_board_owner`, `mark_board_read`), les hooks (`useDiscussion`, `useBoard`, `useCard`), les composants et la doc. Sous-chantiers prévus : (a) SQL + RLS + fonctions, (b) hooks JS, (c) composants et UI, (d) doc et limitations. Assaini partiellement le 24/09/2026 côté **texte affiché** d'Immobilier : `ManageMembersModal` montrait « Owner » en anglais et quatre messages non accentués (« Desinviter », « seul owner », « Vous etes l'unique owner », `super_admin` affiché brut). Ces libellés sont passés en français accentué et le badge fait main (ocre sur `bg-ocre/10`, entorse au DS qui impose `ocre-fonce` sur ce fond pastel) a été remplacé par le composant `Pill` en canard, identique à celui de `MembersSheet`. Les identifiants de code et les valeurs en base (`owner`, `role_in_board`) sont **inchangés** — c'est bien le renommage de fond qui reste à faire.
- **Breadcrumb des Drives à 2 segments** — les modules Cabinet pratique et SIM affichent un breadcrumb réduit à `Module > NomDossierActuel` quel que soit le niveau d'imbrication. Au-delà du 2e niveau, le contexte intermédiaire n'est pas visible dans le fil ; le retour racine se fait en un clic. Un breadcrumb complet (remontée des `parent_id`) sera ajouté en transverse sur les deux modules si le besoin se confirme avec l'usage.
- **Images : visionneuse intégrée — RÉSOLU (étape 19)** — depuis l'étape 19, cliquer sur une image (pièce jointe de chat ou document d'un Drive) l'affiche dans une visionneuse plein écran **dans l'application**, sur iOS comme sur Android, sans passer par la feuille de partage iOS ni le téléchargement. Le souci d'origine (image sortant de l'app sur iPhone, ne s'ouvrant pas sur Android) est levé pour les images. Les PDF et les autres types continuent de passer par `openOrDownload` (ouverture native / téléchargement), comportement inchangé.
- **HEIC non rendu par certains navigateurs** — une photo iPhone au format HEIC (`image/heic`) peut ne pas s'afficher dans un `<img>`, en particulier sur Android/Chrome (Safari, lui, sait l'afficher). Dans ce cas, la visionneuse détecte l'échec de chargement et propose un bouton « Télécharger » en repli (le fichier s'ouvre alors via l'application native du téléphone). En pratique, l'envoi d'une photo depuis l'iPhone produit souvent un JPEG selon les réglages iOS, donc le cas est rare.
- **Service worker en HTTP iOS** — sur Safari iOS, l'enregistrement du service worker n'est possible **qu'en HTTPS** (sauf sur `localhost` direct, pas sur une IP de réseau local). En conséquence, le test du précache et du mode offline réel n'est pas faisable avant le déploiement Vercel (étape 13). Sur Android Chrome, l'enregistrement marche en HTTP local — non testé puisque la cible principale est iOS. Le shell visuel s'installe correctement sur iPhone même en HTTP (raccourci sur écran d'accueil, mode standalone OK), mais sans le SW, l'app n'est pas utilisable hors ligne. ✓ Résolu en étape 13 : SW enregistré et offline réel validés en HTTPS sur Vercel.
- **`navigator.onLine` non simulable dans DevTools** — la case "Network → Offline" ainsi que la case "Application → Service Workers → Offline" de Chrome DevTools coupent les requêtes mais ne déclenchent **pas** l'événement JS `offline` ni ne changent `navigator.onLine`. La bannière "Hors ligne" se teste donc uniquement en conditions réelles (couper le Wi-Fi du Mac, ou mode avion sur l'iPhone). Validé OK dans les deux modes en 12F.
- **Pas de cache des données Supabase** — choix assumé en 12D ("shell uniquement"). Hors ligne, le shell de l'app s'affiche depuis le précache mais les modules tombent en erreur (pas de Trombinoscope, pas d'Annuaire, etc.) puisque les requêtes Supabase passent par le réseau. La bannière "Hors ligne" signale clairement l'état dégradé. Pour une expérience offline plus riche (lecture seule des données déjà consultées), il faudrait passer en stratégie intermédiaire avec runtime caching côté Supabase, sujet à part qu'on n'a pas voulu mêler à la 12 (risques sur Realtime Discussion/Immobilier, sur les 401 quand la session expire, etc.).
- **Envoi mail Resend en mode sandbox** — RÉSOLU. Le sous-domaine `app.omnesmedecins.fr` a été configuré dans Resend avec DKIM + SPF + MX (3 enregistrements DNS dans la zone OVH du domaine principal `omnesmedecins.fr`, sur `resend._domainkey.app` et `send.app`). L'envoi peut désormais atteindre n'importe quelle adresse. DMARC volontairement non configuré à cette étape (optionnel côté Resend, à traiter dans un second temps).
- **Validation de mot de passe côté Login.jsx légère** — la fonction `validate()` ne contrôle que la longueur minimale à 6 caractères (anti-typo), pas la politique stricte (10 chars + 4 classes) qui est portée côté Supabase. Ceci est intentionnel : la politique stricte ne s'applique qu'à la création/changement de mot de passe, pas à la connexion. Sinon, durcir la politique en cours d'exploitation bloquerait l'accès aux utilisateurs dont le mot de passe a été créé avant le durcissement.
- **Pas de changement forcé de mot de passe à la première connexion** — décision pragmatique (étape 14). Le mot de passe temporaire reste valide tant que le médecin ne le change pas. Les médecins changeront leur mot de passe quand ils en auront besoin (via le reset password livré en étape 15, ou via une future page "Modifier mon mot de passe" dans Profil).
- **Politique Pro Supabase non activée** — les options "Secure password change", "Require current password when updating" et "Prevent use of leaked passwords" (cette dernière nécessite le plan Pro à $25/mois) sont laissées OFF. À reconsidérer si le projet passe sur un plan Pro pour d'autres raisons.
- **Meta tag `apple-mobile-web-app-capable` déprécié** — un warning console signale que cette balise est dépréciée au profit de `mobile-web-app-capable`. À traiter dans une passe d'hygiène ultérieure, sans impact fonctionnel.
- **Zoom automatique d'iOS sur les champs de saisie** — Safari iOS zoome dès qu'on touche un champ dont le texte fait moins de 16 px, et ne dézoome pas après la saisie. Dans le chat (Discussion, Immobilier), le bouton d'envoi sortait ainsi de l'écran après l'envoi : depuis le 05/10/2026, la zone d'écriture des deux modules est en `text-base` (16 px) et l'iPhone ne zoome plus. Le même jour, la zone de fil des deux pages carte est passée en `overflow-x-hidden` : un lien très long (celui de la carte des chaises de Beaune) élargissait le fil et permettait de glisser vers la droite hors de la conversation. Les autres formulaires de l'appli (création de carte, fiches…) zooment sans doute encore, sans masquer de bouton : non traités. Écarté : bloquer le zoom de toute l'appli par la balise viewport (`maximum-scale=1`), qui supprimerait aussi le zoom à deux doigts sur Android.
- **Inconsistance du nom auteur dans Discussion CardMessage** — sur Immobilier, quand un auteur envoie plusieurs messages consécutifs, son nom n'est affiché qu'au-dessus du premier message du groupe (`showAuthor` est false pour les suivants). Sur Discussion, le nom est répété au-dessus de chaque bulle des autres, quel que soit le groupement. Cohérent avec l'inconsistance plus large de nommage entre les deux modules (cf. limitation "Cohérence du nommage Discussion"). À harmoniser en passe ultérieure si pertinent.
- **Cache d'URL signée non partagé entre fenêtres** — le cache `avatarCache` est en mémoire, donc spécifique à l'onglet courant. Un hard refresh (F5) vide le cache et regénère toutes les URL signées au prochain affichage. Pas un problème pratique (généralement transparent côté utilisateur), juste à savoir si on cherche à mesurer les coûts Supabase.
- **Sondage Discussion sans temps réel ni édition (V1)** — depuis l'étape 16 ter, chaque carte de Discussion peut porter un sondage à options personnalisées (choix unique ou, depuis 16 quater, multiple ; vote nominatif ; 20 options au plus). Limites assumées : pas de Realtime (votes vus au rechargement de la carte), pas de remontée `last_activity_at` (créer ou voter n'allume pas le point « non-lu », comme les pièces jointes), question et options existantes non modifiables après création (on peut seulement **ajouter** des options ; supprimer / recréer pour corriger), toujours un seul sondage par carte. Le nommage anglais des 3 tables `discussion_polls*` s'ajoute à la dette de nommage du module Discussion (renommage prévu avec le reste en 12 ter).
- **Push : un seul appareil par utilisateur** — la colonne `profiles.fcm_token` ne stocke qu'un token. Activer les notifications sur un nouvel appareil remplace le précédent (les push iront alors sur le dernier appareil activé). Gérer plusieurs appareils par personne demanderait une table de tokens dédiée. Depuis le 28/09/2026, le Profil propose « Recevoir les notifications sur cet appareil » même quand la permission est déjà accordée : « Activées » ne dit que la permission du navigateur de cet appareil, pas que c'est lui qui reçoit. Sans ce bouton, une personne passée sur un autre appareil voyait « Activées » partout sans rien recevoir, et sans moyen d'y remédier (cas de Charlotte, 8R-6).
- **Push du Planning : l'adoption est le vrai frein** — depuis l'étape 8R de l'agenda, les gestes du Planning notifient les médecins concernés, mais au 25/09/2026 seuls 2 remplaçants actifs sur 23 avaient activé les notifications. Un bandeau dans le Planning les y invite tant que leur fiche n'a pas de jeton ; il faudra suivre ce chiffre, et le relayer par un message au cabinet (installation sur l'écran d'accueil obligatoire sur iPhone).
- **Deep-link des notifications — RÉSOLU (18E-3).** Le clic sur une notification ouvre désormais directement la carte / l'événement concerné, app en arrière-plan comme fermée. Mécanisme : `postMessage` du service worker vers l'app ouverte + navigation via React Router (`ServiceWorkerNavigation` dans `App.jsx`), et `openWindow(url)` si l'app est fermée. L'ancienne approche `client.navigate()` depuis le service worker, peu fiable sur iOS, a été abandonnée.
- **Pastille d'icône numérique : iOS seulement.** Le chiffre sur l'icône (App Badging) s'affiche sur iOS 16.4+ (PWA installée + permission notifications) et sur desktop Chrome/Edge. Sur Android, Chromium ne rend pas le chiffre : l'OS affiche un simple point lié à la présence d'une notification non lue dans le volet (pas au compteur « en attente » exact). Comportement « dégradé » assumé et sans code spécifique.
- **Feed « En attente » : tri mixte des événements** — les lignes sont triées par `ref_at` décroissant. Pour les événements, `ref_at = date_debut` (futur), donc un événement à venir peut remonter au-dessus d'un message récent. Sémantiques de tri volontairement mélangées en V1 (activité récente vs date d'échéance). Ajustable en un point unique dans `useMonActivite` (tri des événements à part, ou sous-section dédiée) si l'usage le justifie.
- **Pas de Realtime sur le socle « non-lus »** — les pastilles et la section « En attente » se rafraîchissent au chargement de la Home et au retour au premier plan (`visibilitychange`), pas en direct. Cohérent avec le reste de l'app (le détail temps réel vit dans les vues carte). Un message reçu pendant qu'on regarde la Home n'apparaît qu'au prochain retour sur l'onglet/app.
- **« À voter » limité à Discussion + présence événements** — seuls les sondages Discussion et les sondages de présence des événements remontent dans « En attente ». Immobilier n'ayant pas de système de sondage, il n'y contribue que par ses messages non lus.
- **Pastille d'icône (App Badge) : conditions et limites** — la pastille n'apparaît que sur la PWA **installée** (écran d'accueil) avec la permission notifications accordée ; jamais dans un onglet Safari. Sur iOS, `setAppBadge` ne fonctionne **pas** depuis le callback `onBackgroundMessage` de FCM (bug firebase-js-sdk #8416), d'où la pose dans un listener `push` brut (cf. 18D). À chaque mise à jour du service worker, iOS exige une **fermeture complète + réouverture** de l'app pour activer la nouvelle version : tant que l'ancien SW tourne, la pastille via push ne s'applique pas. Le compteur reflète un nombre de « choses en attente » (cartes / sondages), pas un décompte de messages. La pastille hérite aussi de la limite « un seul appareil par utilisateur » (un seul `fcm_token`).
- **Duplication de la logique de périmètre « en attente »** — `get_mon_activite` (18A) et `get_activite_count` (18D) répliquent les 4 mêmes sources et filtres (messages non lus Discussion/Immobilier, sondages Discussion, sondages de présence des événements à venir). À garder synchronisées si le périmètre évolue un jour.
- **Liens d'un PDF inactifs sur iPhone en PWA — contourné par les notes (17/12/2026)** — un PDF déposé dans Cabinet pratique (fait avec Pages, lien Doctolib) ouvrait son lien sur Mac et depuis Mail sur iPhone, mais pas dans l'appli installée : en PWA iOS, `openOrDownload` passe par un téléchargement Blob, et l'aperçu iOS qui l'affiche n'ouvre pas les liens. Deux essais pour ouvrir le PDF dans Safari ont échoué sur iPhone et ont été retirés (`07dd5ba`) : fenêtre vide ouverte dès le toucher (`15f5e04`, iOS semble la refuser) ; URL signées préparées à l'avance (`0a0014c`, aperçu toujours là, chargement plus long). **Solution retenue** : mettre le texte et le lien dans une note de Cabinet pratique (étape 6 bis). Les liens des PDF restent inactifs en appli installée sur iPhone.
- **PDF/fichiers en PWA desktop — RÉSOLU** — le contournement « téléchargement Blob systématique en standalone » (étape 15 bis), conçu pour le blocage `window.open()` de Safari iOS, s'appliquait par erreur aux PWA desktop (Mac/PC installées via Chrome), où `matchMedia('(display-mode: standalone)')` est aussi vrai. Conséquence : les PDF se téléchargeaient au lieu de s'ouvrir. Corrigé en resserrant la condition du Cas 2 de `openOrDownload` : ajout des helpers `isIos()` et `isIosStandalone()` dans `storageOpen.js`, et le contournement Blob ne s'applique plus qu'en PWA iOS standalone. Sur desktop installé, les fichiers previewable (PDF inclus) s'ouvrent de nouveau dans un onglet. iPhone inchangé.
- **Codes d'accès en clair côté base (étape 21)** — les codes du module Codes d'accès (sessions EHPAD, digicodes, wifi…) sont stockés en clair dans Postgres, protégés par une RLS stricte (`can_read_codes` / `can_write_codes`), comme les RIB. Quiconque accède au dashboard Supabase ou compromet un compte associé/remplaçant peut les lire. Un chiffrement applicatif a été écarté (la clé devrait rester accessible à l'app, donc à tout compte compromis) au profit de durcissements d'affichage : masquage par défaut avec tap-to-reveal, copie sans révélation, aucun code dans la liste des lieux ni dans la recherche globale, poste_bureau exclu à 3 niveaux. Pas d'historique des modifications. Les entrées « Domicile » associent l'adresse d'un patient à son digicode : nommage sobre recommandé, pas d'information médicale dans les notes.
- **Menu trois-points de la page détail événement invisible — RÉSOLU** — depuis l'ajout du filigrane dans les headers (`overflow-hidden` sur le `<header>`), le dropdown CSS du menu actions de `/evenements/:id` était rendu mais entièrement rogné par le header : le clic semblait ne rien faire (le voile invisible de fermeture, en `position: fixed`, restait lui actif). Événements était le seul module resté sur l'ancien pattern « dropdown dans le header » ; Discussion et Immobilier avaient déjà migré vers la bottom-sheet via Portal pour la même raison. Corrigé en alignant `ActionsMenu` d'`EvenementDetail.jsx` sur ce pattern (Portal vers `document.body`, feuille `animate-slide-up`, Escape + scroll lock, icônes Pencil/Trash2, action Supprimer en brique).

---

## Conseils pour travailler avec Claude Code

- Fournissez ce fichier en début de session : `claude` puis *"Lis ce fichier : docs/cabinet-medical-app.md"*
- Procédez étape par étape, sans sauter d'étapes
- En cas d'erreur, copiez le message exact et demandez : *"J'ai cette erreur, corrige-la"*
- Après chaque étape réussie, faites un commit Git
- Testez sur mobile régulièrement (même réseau Wi-Fi, IP locale du PC)
- Les modules Discussion et Immobilier partagent les mêmes composants (TrelloBoard, ChatThread) — codez-les une seule fois à l'étape 9
- L'aspect PWA et les notifications push sont volontairement placés en fin de plan : ce sont les sujets les plus délicats, à traiter une fois que les fonctionnalités principales fonctionnent

---

## Tests sur mobile pendant le développement

Pendant le développement local (`npm run dev`), pour tester sur ton téléphone :
- Téléphone et ordinateur sur le **même réseau Wi-Fi**
- Récupérer l'IP locale du PC (ex : `192.168.1.42`)
- Lancer Vite avec : `npm run dev -- --host`
- Ouvrir `http://192.168.1.42:5173` sur le téléphone

**Test rapide de la PWA en local** : `npm run build && npm run preview` (port 4173) plutôt que `npm run dev`. Le SW et le précache ne sont actifs qu'en build prod. Pour tester sur iPhone via IP locale, utiliser `npm run preview -- --host` (cf. étape 12F-3). Limite : Safari iOS refuse d'enregistrer le SW en HTTP même sur IP locale ; le test offline réel ne sera possible qu'après le déploiement Vercel.

⚠️ Pour tester l'installation PWA et les push, il faut un **HTTPS réel** : ce ne sera donc possible qu'après déploiement sur Vercel (HTTPS automatique).