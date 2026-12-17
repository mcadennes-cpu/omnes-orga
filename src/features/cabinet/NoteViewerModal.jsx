import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { X, Pencil } from 'lucide-react'
import TexteAvecLiens from '../../components/common/TexteAvecLiens'

/**
 * Bottom-sheet de lecture d'une note de Cabinet pratique (etape 6 bis).
 * Le texte passe par TexteAvecLiens : les adresses web deviennent de vrais
 * liens <a>, qui s'ouvrent aussi sur iPhone en appli installee (contrairement
 * aux liens d'un PDF, cf. essais du 17/12/2026).
 *
 * Props :
 * - note    : { titre, contenu, author, when }
 * - onClose : fermeture
 * - onEdit  : (droit d'ecriture seulement) ouvre NoteFormModal en edition
 */
export default function NoteViewerModal({ note, onClose, onEdit }) {
  // Scroll-lock du body + fermeture sur Echap.
  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = previous
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="note-viewer-title"
      className="fixed inset-0 z-[100] flex items-end justify-center"
      style={{
        background: 'rgba(28,61,82,0.40)',
        backdropFilter: 'blur(4px)',
        WebkitBackdropFilter: 'blur(4px)',
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-h-[88vh] flex flex-col bg-carte rounded-t-2xl animate-slide-up"
        style={{ boxShadow: '0 20px 40px -12px rgba(28,61,82,0.25)' }}
      >
        <div className="flex items-start justify-between gap-2 px-5 pt-4 pb-3 border-b border-border">
          <div className="min-w-0">
            <h2
              id="note-viewer-title"
              className="font-display font-extrabold text-lg text-marine break-words"
            >
              {note.titre}
            </h2>
            {(note.author || note.when) && (
              <p className="font-sans text-xs text-muted mt-0.5">
                {[note.author, note.when].filter(Boolean).join(' · ')}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="h-9 w-9 flex items-center justify-center rounded-full shrink-0"
          >
            <X size={20} className="text-muted" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {note.contenu ? (
            <p className="font-sans text-marine text-[15px] leading-relaxed whitespace-pre-wrap break-words">
              <TexteAvecLiens texte={note.contenu} />
            </p>
          ) : (
            <p className="font-sans text-muted text-[14px] italic">Cette note n'a pas de texte.</p>
          )}
        </div>

        {onEdit && (
          <div className="px-5 pt-1 pb-5">
            <button
              type="button"
              onClick={onEdit}
              className="w-full h-11 rounded-xl bg-carte border border-border text-marine font-sans font-semibold inline-flex items-center justify-center gap-2"
            >
              <Pencil size={16} strokeWidth={2} />
              Modifier
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}
