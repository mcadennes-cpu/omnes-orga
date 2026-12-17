import { useEffect } from 'react'
import { supabase } from '../lib/supabaseClient'
import {
  isImage,
  isIosStandalone,
  isPreviewable,
  prefetchSignedUrls,
} from '../lib/storageOpen'

// Renouvellement : les URL durent 10 min (PREFETCH_EXPIRES_IN) et ne sont
// plus proposees a moins de 2 min de leur fin ; on les refait toutes les
// 5 min tant que la liste reste affichee.
const REFRESH_MS = 5 * 60 * 1000

/**
 * Prepare a l'avance les URL signees des fichiers affiches, pour que
 * openOrDownload puisse les ouvrir sans await en PWA iOS (Safari, liens PDF
 * cliquables). Ne fait rien ailleurs (desktop, Safari classique, Android),
 * ou l'ouverture classique marche deja.
 *
 * Seuls les fichiers affichables hors images sont concernes (PDF, texte,
 * video...) : les images vont dans la visionneuse integree, les autres types
 * sont telecharges.
 *
 * @param {string} bucket  Bucket Storage du module
 * @param {Array<{id: string, mimeType: string}>} files  fichiers affiches
 *        (id = cle Storage, comme dans Cabinet pratique et SIM)
 */
export function usePrefetchSignedUrls(bucket, files) {
  const key = (files || [])
    .filter((f) => f?.id && isPreviewable(f.mimeType) && !isImage(f.mimeType))
    .map((f) => f.id)
    .join(',')

  useEffect(() => {
    if (!key || !isIosStandalone()) return undefined
    const storagePaths = key.split(',')
    const run = () => prefetchSignedUrls({ supabase, bucket, storagePaths })
    run()
    const timer = setInterval(run, REFRESH_MS)
    // Au retour dans l'appli (iOS suspend les minuteries en arriere-plan),
    // on refait les URL tout de suite plutot que d'attendre le prochain tour.
    const onVisible = () => { if (document.visibilityState === 'visible') run() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [bucket, key])
}
