import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { supabase } from '../../lib/supabaseClient'
import { useAuth } from '../../hooks/useAuth'

// Limites alignees sur les CHECK de cabinet_notes (6bis-1).
const TITRE_MAX = 200
const CONTENU_MAX = 20000

/**
 * Bottom-sheet de creation / modification d'une note de Cabinet pratique
 * (etape 6 bis). Une note = un titre + un texte libre ; a la lecture, les
 * adresses web du texte deviennent des liens cliquables (NoteViewerModal).
 *
 * Props :
 * - dossierId : dossier de la note a creer (null = racine). Ignore en edition.
 * - note      : note a modifier ({ id, titre, contenu }) ; absente = creation.
 * - onClose   : fermeture sans action
 * - onSaved   : callback de succes (fermeture + refetch cote parent)
 */
export default function NoteFormModal({ dossierId = null, note = null, onClose, onSaved }) {
  const { user } = useAuth()
  const isEdit = Boolean(note)
  const [titre, setTitre] = useState(note?.titre ?? '')
  const [contenu, setContenu] = useState(note?.contenu ?? '')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)

  const canSubmit = titre.trim().length > 0 && !submitting

  // Scroll-lock du body + fermeture sur Echap (sauf pendant l'envoi).
  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e) => { if (e.key === 'Escape' && !submitting) onClose() }
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = previous
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose, submitting])

  async function handleSubmit(e) {
    e.preventDefault()
    if (!canSubmit) return

    setSubmitting(true)
    setError(null)

    const valeurs = { titre: titre.trim(), contenu: contenu.trim() }
    const { error: saveError } = isEdit
      ? await supabase.from('cabinet_notes').update(valeurs).eq('id', note.id)
      : await supabase.from('cabinet_notes').insert({
          ...valeurs,
          dossier_id: dossierId, // null en racine
          auteur_id: user?.id ?? null,
        })

    setSubmitting(false)

    if (saveError) {
      setError(saveError.message || "Erreur lors de l'enregistrement.")
      return
    }

    onSaved()
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="note-form-title"
      className="fixed inset-0 z-[100] flex items-end justify-center"
      style={{
        background: 'rgba(28,61,82,0.40)',
        backdropFilter: 'blur(4px)',
        WebkitBackdropFilter: 'blur(4px)',
      }}
      onClick={() => !submitting && onClose()}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-h-[92vh] overflow-y-auto bg-carte rounded-t-2xl p-5 pt-4 animate-slide-up"
        style={{ boxShadow: '0 20px 40px -12px rgba(28,61,82,0.25)' }}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 id="note-form-title" className="font-display font-extrabold text-lg text-marine">
            {isEdit ? 'Modifier la note' : 'Nouvelle note'}
          </h2>
          <button
            type="button"
            onClick={() => !submitting && onClose()}
            aria-label="Fermer"
            className="h-9 w-9 flex items-center justify-center rounded-full shrink-0"
          >
            <X size={20} className="text-muted" />
          </button>
        </div>

        <label
          htmlFor="note-titre"
          className="block mb-1.5 text-faint text-[11px] font-semibold uppercase tracking-[0.14em]"
        >
          Titre
        </label>
        <input
          id="note-titre"
          type="text"
          value={titre}
          onChange={(e) => setTitre(e.target.value)}
          required
          maxLength={TITRE_MAX}
          autoFocus={!isEdit}
          autoComplete="off"
          placeholder="Ex. Facturation Doctolib remplaçant"
          className="w-full h-11 px-3 rounded-input border border-border bg-carte font-sans text-[15px] text-marine placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-canard"
        />

        <label
          htmlFor="note-contenu"
          className="block mt-4 mb-1.5 text-faint text-[11px] font-semibold uppercase tracking-[0.14em]"
        >
          Texte
        </label>
        <textarea
          id="note-contenu"
          value={contenu}
          onChange={(e) => setContenu(e.target.value)}
          maxLength={CONTENU_MAX}
          rows={9}
          placeholder="Écrivez ou collez votre texte. Les adresses web (https://…) deviendront des liens cliquables."
          className="w-full px-3 py-2.5 rounded-input border border-border bg-carte font-sans text-[15px] leading-relaxed text-marine placeholder:text-faint focus:outline-none focus:ring-2 focus:ring-canard resize-y"
        />

        {error && (
          <p className="mt-3 text-brique text-sm">{error}</p>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          className="w-full mt-5 h-11 rounded-xl bg-marine text-white font-sans font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {submitting ? 'Enregistrement…' : isEdit ? 'Enregistrer' : 'Créer la note'}
        </button>
      </form>
    </div>,
    document.body
  )
}
