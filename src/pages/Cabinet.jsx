import { useNavigate } from 'react-router-dom'
import AppLayout from '../components/layout/AppLayout'
import DrivePage from '../features/cabinet/DrivePage'
import { useState } from 'react'
import NewFolderModal from '../features/cabinet/NewFolderModal'
import UploadModal from '../features/cabinet/UploadModal'
import ActionsMenu from '../features/cabinet/ActionsMenu'
import RenameModal from '../features/cabinet/RenameModal'
import DeleteConfirmModal from '../features/cabinet/DeleteConfirmModal'
import NoteFormModal from '../features/cabinet/NoteFormModal'
import NoteViewerModal from '../features/cabinet/NoteViewerModal'
import { downloadCabinetFile, openCabinetFile } from '../features/cabinet/cabinetStorage'
import { useCabinetRoot, useCabinetSearch } from '../features/cabinet/useCabinet'
import { useRole } from '../hooks/useRole'
import { canEditCabinet } from '../lib/permissions'

export default function Cabinet() {
  const navigate = useNavigate()
  const { role, loading: roleLoading } = useRole()
  const { folders, files, notes, loading: dataLoading, error, refetch } = useCabinetRoot()
  const [search, setSearch] = useState('')
  const searchResults = useCabinetSearch(search)
  const isSearching = searchResults.isActive
  const [isNewFolderOpen, setNewFolderOpen] = useState(false)
  const [isUploadOpen, setUploadOpen] = useState(false)
  const [actionsTarget, setActionsTarget] = useState(null)
  const [renameTarget, setRenameTarget] = useState(null)
  const [deleteTarget, setDeleteTarget] = useState(null)
  // Notes (etape 6 bis) : note lue, et formulaire ({ note } en edition, {} en creation)
  const [viewedNote, setViewedNote] = useState(null)
  const [noteForm, setNoteForm] = useState(null)

  const loading = roleLoading || dataLoading

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-fond">
        <p className="text-muted">Chargement…</p>
      </div>
    )
  }

  if (error) {
    return (
      <AppLayout>
        <p className="text-center text-brique py-12 px-5">
          Impossible de charger le contenu du cabinet.
        </p>
      </AppLayout>
    )
  }

  const canWrite = canEditCabinet(role)

  const handleFileDownload = async (id, nom) => {
    try {
      await downloadCabinetFile(id, nom)
    } catch (e) {
      console.error('Telechargement echoue', e)
      alert('Erreur lors du téléchargement.')
    }
  }

  const handleFileOpen = async (id, nom, mimeType) => {
    try {
      await openCabinetFile(id, nom, mimeType)
    } catch (e) {
      console.error('Ouverture echouee', e)
      alert("Erreur lors de l'ouverture du fichier.")
    }
  }

  const handleMenuFolder = (id, name) => {
    setActionsTarget({ kind: 'folder', id, name })
  }

  const handleMenuFile = (id, name, mimeType) => {
    setActionsTarget({ kind: 'file', id, name, mimeType })
  }

  const handleMenuNote = (note) => {
    setActionsTarget({ kind: 'note', id: note.id, name: note.titre, note })
  }

  const goToRename = () => {
    // Pour une note, "Modifier" ouvre le formulaire complet (titre + texte)
    if (actionsTarget?.kind === 'note') setNoteForm({ note: actionsTarget.note })
    else setRenameTarget(actionsTarget)
    setActionsTarget(null)
  }

  const goToDelete = () => {
    setDeleteTarget(actionsTarget)
    setActionsTarget(null)
  }

  const goToDownloadFromMenu = async () => {
    if (!actionsTarget || actionsTarget.kind !== 'file') return
    const t = actionsTarget
    setActionsTarget(null)
    await handleFileDownload(t.id, t.name)
  }

  return (
    <AppLayout>
      <DrivePage
        trail={['Cabinet pratique']}
        accent="#1C3D52"
        folders={isSearching ? searchResults.folders : folders}
        files={isSearching ? searchResults.files : files}
        search={search}
        onSearchChange={setSearch}
        isSearching={isSearching}
        canWrite={canWrite}
        compact
        onBack={() => navigate('/')}
        onOpenFolder={(id) => navigate(`/cabinet/${id}`)}
        onOpenFile={handleFileOpen}
        onDownloadFile={handleFileDownload}
        onMenuFolder={handleMenuFolder}
        onMenuFile={handleMenuFile}
        notes={isSearching ? searchResults.notes : notes}
        onOpenNote={setViewedNote}
        onMenuNote={handleMenuNote}
        onNewNote={() => setNoteForm({})}
        onUpload={() => setUploadOpen(true)}
        onNewFolder={() => setNewFolderOpen(true)}
      />
      {isNewFolderOpen && (
        <NewFolderModal
          parentId={null}
          onClose={() => setNewFolderOpen(false)}
          onCreated={() => { setNewFolderOpen(false); refetch() }}
        />
      )}
      {isUploadOpen && (
        <UploadModal
          dossierId={null}
          dossierName={null}
          onClose={() => setUploadOpen(false)}
          onUploaded={() => { setUploadOpen(false); refetch() }}
        />
      )}
      {actionsTarget && (
        <ActionsMenu
          kind={actionsTarget.kind}
          name={actionsTarget.name}
          onClose={() => setActionsTarget(null)}
          onRename={goToRename}
          onDownload={actionsTarget.kind === 'file' ? goToDownloadFromMenu : undefined}
          onDelete={goToDelete}
        />
      )}
      {viewedNote && (
        <NoteViewerModal
          note={viewedNote}
          onClose={() => setViewedNote(null)}
          onEdit={canWrite ? () => { setNoteForm({ note: viewedNote }); setViewedNote(null) } : undefined}
        />
      )}
      {noteForm && (
        <NoteFormModal
          dossierId={null}
          note={noteForm.note}
          onClose={() => setNoteForm(null)}
          onSaved={() => { setNoteForm(null); refetch(); searchResults.refetch() }}
        />
      )}
      {renameTarget && (
        <RenameModal
          kind={renameTarget.kind}
          id={renameTarget.id}
          currentName={renameTarget.name}
          onClose={() => setRenameTarget(null)}
          onRenamed={() => { setRenameTarget(null); refetch() }}
        />
      )}
      {deleteTarget && (
        <DeleteConfirmModal
          kind={deleteTarget.kind}
          id={deleteTarget.id}
          name={deleteTarget.name}
          onClose={() => setDeleteTarget(null)}
          onDeleted={() => { setDeleteTarget(null); refetch(); searchResults.refetch() }}
        />
      )}
    </AppLayout>
  )
}