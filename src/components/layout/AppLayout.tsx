import { Outlet, useNavigate, useSearch } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  downloadBackup,
  downloadEncryptedBackup,
  downloadLegacyBackup,
  EncryptedBackupError,
  restoreBackup,
} from '../../api/backup'
import { publishFile } from '../../api/publish'
import { deleteGame, deleteGames } from '../../api/results'
import { exportTournamentPlayers, importPlayers } from '../../api/tournaments'
import { tournamentLockState } from '../../domain/tournament-lock'
import { useKeyboardShortcuts } from '../../hooks/useKeyboardShortcuts'
import { useLiveStatus } from '../../hooks/useLiveStatus'
import { useRound, useRounds, useUnpairLastRound } from '../../hooks/useRounds'
import { useSettings } from '../../hooks/useSettings'
import { useDeleteTournament, useTournament, useTournaments } from '../../hooks/useTournaments'
import { useTimeline, useUndoActions, useUndoState } from '../../hooks/useUndo'
import { downloadBlob } from '../../lib/download-file'
import { backupFilename, playerExportFilename } from '../../lib/filenames'
import { actionErrorMessage } from '../../lib/save-error-bus'
import { useClientP2PStore } from '../../stores/client-p2p-store'
import { ClientOverlay } from '../ClientOverlay'
import { AddGroupDialog } from '../dialogs/AddGroupDialog'
import { BackupExportDialog } from '../dialogs/BackupExportDialog'
import { BackupRestoreDialog } from '../dialogs/BackupRestoreDialog'
import { ConfirmDialog } from '../dialogs/ConfirmDialog'
import { EditBoardDialog } from '../dialogs/EditBoardDialog'
import { PlayerPoolDialog } from '../dialogs/PlayerPoolDialog'
import { RollbackDialog } from '../dialogs/RollbackDialog'
import { SeedPlayersDialog } from '../dialogs/SeedPlayersDialog'
import { SettingsDialog } from '../dialogs/SettingsDialog'
import { TournamentDialog } from '../dialogs/TournamentDialog'
import { TournamentPlayersDialog } from '../dialogs/TournamentPlayersDialog'
import { RoundGuide } from '../RoundGuide'
import { SpectatorLayout } from '../SpectatorLayout'
import { type ShowToastInput, useToast } from '../toast/useToast'
import { MenuBar } from './MenuBar'
import { StatusBar } from './StatusBar'
import { TabPanel } from './TabPanel'
import { TimelinePanel } from './TimelinePanel'
import { TournamentSelector } from './TournamentSelector'

function importResultToast({
  imported,
  duplicates,
  unreadable,
}: {
  imported: number
  duplicates: number
  unreadable: number
}): ShowToastInput {
  const parts = [
    imported > 0
      ? `${imported} nya spelare tillagda som tillgängliga spelare.`
      : 'Inga nya spelare tillagda.',
  ]
  if (duplicates > 0) {
    parts.push(`${duplicates} ${duplicates === 1 ? 'dubblett' : 'dubbletter'} hoppades över.`)
  }
  if (unreadable > 0) {
    parts.push(`${unreadable} ${unreadable === 1 ? 'rad' : 'rader'} kunde inte läsas.`)
    return { message: parts.join(' '), variant: 'warning' }
  }
  if (imported === 0) return { message: parts.join(' '), variant: 'info', autoDismissMs: 6000 }
  return { message: parts.join(' '), variant: 'success', autoDismissMs: 4000 }
}

const EMPTY_BOARD_SET: Set<number> = new Set()

export function AppLayout() {
  const search = useSearch({ strict: false }) as {
    tournamentId?: number
    round?: number
    tab?: string
  }
  const navigate = useNavigate()

  const { data: tournaments } = useTournaments()
  const tournamentId = search.tournamentId
  const { data: tournament } = useTournament(tournamentId)
  const { data: rounds, isFetching: refreshingRounds } = useRounds(tournamentId)
  const deleteTournament = useDeleteTournament()
  const unpairMutation = useUnpairLastRound(tournamentId)
  const { data: settings } = useSettings()
  const { canUndo, canRedo } = useUndoState()
  const { performUndo, performRedo, restoreToPoint } = useUndoActions()
  const { timeline, currentSnapshotIndex } = useTimeline()
  const [showTimeline, setShowTimeline] = useState(false)
  const liveStatus = useLiveStatus()
  const { shareMode } = useClientP2PStore()

  const handleUndo = useCallback(() => {
    void performUndo()
  }, [performUndo])

  const handleRedo = useCallback(() => {
    void performRedo()
  }, [performRedo])

  const handleRestoreToPoint = useCallback(
    (snapshotIndex: number) => {
      void restoreToPoint(snapshotIndex)
    },
    [restoreToPoint],
  )

  useKeyboardShortcuts({ onUndo: handleUndo, onRedo: handleRedo })

  const currentRound = search.round
  const currentTab = search.tab === 'domare' ? 'live' : search.tab || 'pairings'

  // Derive the active round, validated against the rounds that actually exist
  // (ADR-0002). A ?round that points at a non-existent round (after switching
  // tournaments, unpairing, or undo/redo/restore) falls back to the latest round.
  const latestRoundNr = rounds && rounds.length > 0 ? rounds[rounds.length - 1].roundNr : undefined
  const roundExists =
    currentRound != null && (rounds?.some((r) => r.roundNr === currentRound) ?? false)
  // Berger schedules every round up front. Start at the first missing result.
  const openingBergerRound =
    currentRound == null && tournament?.pairingSystem === 'Berger'
      ? rounds?.find((round) => !round.hasAllResults)?.roundNr
      : undefined
  const activeRound = roundExists ? currentRound : (openingBergerRound ?? latestRoundNr)

  // Board selection in the pairings table. AppLayout owns it so the Lotta menu
  // (Editera/Ta bort bord) and the table's Delete key act on the same boards.
  // It is derived against the shown round's games (ADR-0002): switching round or
  // tournament, or a board disappearing (undo, another client), empties it.
  const [boardSelection, setBoardSelection] = useState<{
    tournamentId: number
    roundNr: number
    boardNrs: Set<number>
  } | null>(null)
  const { data: activeRoundData } = useRound(tournamentId, activeRound)
  const selectedBoardNrs = useMemo(() => {
    if (
      boardSelection == null ||
      boardSelection.tournamentId !== tournamentId ||
      boardSelection.roundNr !== activeRound
    ) {
      return EMPTY_BOARD_SET
    }
    const games = activeRoundData?.games ?? []
    return new Set([...boardSelection.boardNrs].filter((n) => games.some((g) => g.boardNr === n)))
  }, [boardSelection, tournamentId, activeRound, activeRoundData])
  const updateBoardSelection = useCallback(
    (updater: (prev: Set<number>) => Set<number>) => {
      if (tournamentId == null || activeRound == null) return
      setBoardSelection((prev) => ({
        tournamentId,
        roundNr: activeRound,
        boardNrs: updater(
          prev?.tournamentId === tournamentId && prev.roundNr === activeRound
            ? prev.boardNrs
            : new Set(),
        ),
      }))
    },
    [tournamentId, activeRound],
  )

  // Wait for fresh scores before pinning a round from cached games.
  // Also pin the opening Berger round so entering its last score doesn't
  // switch the board under the arbiter.
  useEffect(() => {
    if (tournamentId == null || rounds == null || refreshingRounds) return
    if (openingBergerRound != null || (currentRound != null && !roundExists)) {
      navigate({
        to: '/',
        replace: true,
        search: { tournamentId, round: activeRound, tab: currentTab },
      })
    }
  }, [
    tournamentId,
    rounds,
    refreshingRounds,
    currentRound,
    activeRound,
    currentTab,
    navigate,
    openingBergerRound,
    roundExists,
  ])

  // Dialog state
  const [showTournamentDialog, setShowTournamentDialog] = useState(false)
  const [tournamentDialogEditId, setTournamentDialogEditId] = useState<number | undefined>()
  const [tournamentDialogInitialName, setTournamentDialogInitialName] = useState<
    string | undefined
  >()
  const [tournamentDialogPresetFromId, setTournamentDialogPresetFromId] = useState<
    number | undefined
  >()
  const [showAddGroupDialog, setShowAddGroupDialog] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [showPlayerPool, setShowPlayerPool] = useState(false)
  const [showTournamentPlayers, setShowTournamentPlayers] = useState(false)
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
  const [showUnpairConfirm, setShowUnpairConfirm] = useState(false)
  const [showEditBoard, setShowEditBoard] = useState(false)
  const [editBoardMode, setEditBoardMode] = useState<'add' | 'edit'>('add')
  const [editBoardNr, setEditBoardNr] = useState<number | undefined>()
  const { show: showToast } = useToast()
  const showActionError = useCallback(
    (message: string) => {
      showToast({ message, variant: 'error' })
    },
    [showToast],
  )
  const [showBackupExport, setShowBackupExport] = useState(false)
  const [showBackupRestore, setShowBackupRestore] = useState(false)
  const [showSeedPlayers, setShowSeedPlayers] = useState(false)
  const [showRollbackDialog, setShowRollbackDialog] = useState(false)
  const [restoreError, setRestoreError] = useState('')
  const [pendingRestoreFile, setPendingRestoreFile] = useState<File | null>(null)
  const [showRestoreConfirm, setShowRestoreConfirm] = useState(false)
  const importFileRef = useRef<HTMLInputElement>(null)

  const setTournamentId = (id: number | undefined) => {
    navigate({
      to: '/',
      search: {
        tournamentId: id,
        round: id === tournamentId ? currentRound : undefined,
        tab: currentTab,
      },
    })
  }

  const setRound = (round: number | undefined) => {
    navigate({ to: '/', search: { tournamentId, round, tab: currentTab } })
  }

  const setTab = (tab: string) => {
    navigate({ to: '/', search: { tournamentId, round: currentRound, tab } })
  }

  const handleNewTournament = () => {
    setTournamentDialogEditId(undefined)
    setTournamentDialogInitialName(undefined)
    setTournamentDialogPresetFromId(undefined)
    setShowTournamentDialog(true)
  }

  const handleEditTournament = () => {
    setTournamentDialogEditId(tournamentId)
    setTournamentDialogInitialName(undefined)
    setTournamentDialogPresetFromId(undefined)
    setShowTournamentDialog(true)
  }

  const handleAddGroup = () => {
    setShowAddGroupDialog(true)
  }

  const handleAddGroupConfirm = ({
    name,
    presetFromId,
  }: {
    name: string
    presetFromId: number | undefined
  }) => {
    setShowAddGroupDialog(false)
    setTournamentDialogEditId(undefined)
    setTournamentDialogInitialName(name)
    setTournamentDialogPresetFromId(presetFromId)
    setShowTournamentDialog(true)
  }

  const handleDeleteTournament = () => {
    setShowDeleteConfirm(true)
  }

  const confirmDelete = () => {
    if (tournamentId != null) {
      deleteTournament.mutate(tournamentId, {
        onSuccess: () => {
          setShowDeleteConfirm(false)
          navigate({
            to: '/',
            search: { tournamentId: undefined, round: undefined, tab: currentTab },
          })
        },
      })
    }
  }

  const tournamentFullName = tournament
    ? `${tournament.name}${tournament.group ? ' ' + tournament.group : ''}`
    : ''
  const tournamentIsLocked = !!tournament && tournamentLockState(tournament) !== 'draft'

  const [alphaPrintOptions, setAlphaPrintOptions] = useState({
    groupByClass: true,
    compact: false,
    hideOpponentLastName: false,
  })

  const handlePrint = (what: string) => {
    const [baseName, query = ''] = what.split('?')
    if (baseName === 'alphabetical') {
      const params = new URLSearchParams(query)
      setAlphaPrintOptions({
        groupByClass: params.get('groupByClass') !== '0',
        compact: params.get('compact') === '1',
        hideOpponentLastName: params.get('hideOppLast') === '1',
      })
    }

    // Switch to the appropriate tab first, then print
    const tabMap: Record<string, string> = {
      pairings: 'pairings',
      standings: 'standings',
      players: 'players',
      alphabetical: 'alphabetical',
      'club-standings': 'club-standings',
      'chess4-standings': 'chess4-standings',
    }
    const tab = tabMap[baseName]
    if (tab && tab !== currentTab) {
      navigate({ to: '/', search: { tournamentId, round: currentRound, tab } })
      // Small delay to let the tab render before printing
      setTimeout(() => window.print(), 200)
    } else if (baseName === 'alphabetical') {
      // Alphabetical prints read alphaPrintOptions, which we just scheduled
      // an update for. Defer so React commits the state before window.print
      // snapshots the DOM — otherwise the preview shows the previous options.
      setTimeout(() => window.print(), 50)
    } else {
      window.print()
    }
  }

  const handleAddBoard = () => {
    setEditBoardMode('add')
    setEditBoardNr(undefined)
    setShowEditBoard(true)
  }

  const handleEditBoard = () => {
    if (selectedBoardNrs.size !== 1) return
    setEditBoardMode('edit')
    setEditBoardNr([...selectedBoardNrs][0])
    setShowEditBoard(true)
  }

  const handleEditBoardByNr = (boardNr: number) => {
    setEditBoardMode('edit')
    setEditBoardNr(boardNr)
    setShowEditBoard(true)
  }

  // Shared by the Lotta menu's Ta bort bord and the pairings table's Delete key.
  const handleDeleteSelectedBoards = async () => {
    if (selectedBoardNrs.size === 0 || tournamentId == null || activeRound == null) return
    const boardNrs = [...selectedBoardNrs].sort((a, b) => a - b)
    // Name the boards and round: the selection survives a tab switch, so the user
    // may not be looking at the highlighted rows when confirming.
    const boardList =
      boardNrs.length === 1
        ? `${boardNrs[0]}`
        : `${boardNrs.slice(0, -1).join(', ')} och ${boardNrs[boardNrs.length - 1]}`
    const msg = `Är du säker på att du vill ta bort bord ${boardList} i rond ${activeRound}?`
    if (!confirm(msg)) return
    try {
      if (boardNrs.length === 1) {
        await deleteGame(tournamentId, activeRound, boardNrs[0])
      } else {
        await deleteGames(tournamentId, activeRound, boardNrs)
      }
      setBoardSelection(null)
    } catch (e) {
      // Persistence failures are already toasted by SaveErrorToaster (ADR-0001).
      const message = actionErrorMessage(e)
      if (message) showActionError(message)
    }
  }

  const saveFile = (blob: Blob, filename: string) => {
    downloadBlob(blob, filename)
    showToast({ message: `Fil sparad: ${filename}`, variant: 'success', autoDismissMs: 4000 })
  }

  const handleExportPlayers = async () => {
    if (tournamentId == null) return
    try {
      const blob = await exportTournamentPlayers(tournamentId)
      saveFile(blob, playerExportFilename(tournament?.name ?? '', tournament?.group ?? ''))
    } catch (e) {
      showActionError('Exportfel: ' + (e instanceof Error ? e.message : String(e)))
    }
  }

  const handlePublish = async (what: string) => {
    if (tournamentId == null) return
    try {
      const { blob, filename } = await publishFile(tournamentId, what, activeRound ?? undefined)
      saveFile(blob, filename)
    } catch (e) {
      showActionError('Publiceringsfel: ' + (e instanceof Error ? e.message : String(e)))
    }
  }

  const handleImportPlayers = () => {
    importFileRef.current?.click()
  }

  const handleCheckUpdates = useCallback(async () => {
    if (!('serviceWorker' in navigator)) {
      showToast({
        message: 'Den här webbläsaren stöder inte uppdateringar.',
        variant: 'error',
      })
      return
    }
    const dismissSearching = showToast({
      message: 'Söker efter uppdateringar…',
      variant: 'info',
    })
    try {
      const reg = await navigator.serviceWorker.getRegistration()
      dismissSearching()
      if (!reg) {
        showToast({ message: 'Ingen uppdateringstjänst registrerad ännu.', variant: 'info' })
        return
      }
      await reg.update()
      if (reg.installing || reg.waiting) {
        showToast({
          message: 'Ny version hittades. Uppdateringen visas strax.',
          variant: 'success',
        })
      } else {
        showToast({ message: 'Appen är redan uppdaterad.', variant: 'success' })
      }
    } catch {
      dismissSearching()
      showToast({ message: 'Kunde inte söka efter uppdateringar.', variant: 'error' })
    }
  }, [showToast])

  const backupFileRef = useRef<HTMLInputElement>(null)

  const handleBackup = () => {
    setShowBackupExport(true)
  }

  const handleExport = async (password: string | undefined, legacyCompat: boolean) => {
    try {
      let blob: Blob
      if (password) {
        blob = await downloadEncryptedBackup(password, legacyCompat)
      } else if (legacyCompat) {
        blob = await downloadLegacyBackup()
      } else {
        blob = await downloadBackup()
      }
      saveFile(blob, backupFilename(new Date(), { legacy: legacyCompat, encrypted: !!password }))
    } catch (e) {
      showActionError('Säkerhetskopieringsfel: ' + (e instanceof Error ? e.message : String(e)))
    }
  }

  const handleRestore = () => {
    setShowRestoreConfirm(true)
  }

  // The file picker must open synchronously inside the click handler: Safari
  // drops the user activation across setTimeout/effects and silently refuses.
  const handleRestoreConfirmed = () => {
    setShowRestoreConfirm(false)
    backupFileRef.current?.click()
  }

  const handleRollbackSwitch = (version: string) => {
    window.location.assign(`${import.meta.env.BASE_URL}v/${version}/`)
  }

  const handleRestoreFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''
    try {
      await restoreBackup(file)
      navigate({ to: '/', search: { tournamentId: undefined, round: undefined, tab: currentTab } })
    } catch (err) {
      if (err instanceof EncryptedBackupError) {
        setPendingRestoreFile(file)
        setRestoreError('')
        setShowBackupRestore(true)
      } else {
        const message = actionErrorMessage(err)
        if (message) showActionError(`Återställningsfel. ${message}`)
      }
    }
  }

  const handleRestoreWithPassword = async (password: string) => {
    if (!pendingRestoreFile) return
    try {
      await restoreBackup(pendingRestoreFile, password)
      setShowBackupRestore(false)
      setPendingRestoreFile(null)
      setRestoreError('')
      navigate({ to: '/', search: { tournamentId: undefined, round: undefined, tab: currentTab } })
    } catch (err) {
      setRestoreError(
        actionErrorMessage(err) === null
          ? 'Återställningen kunde inte sparas.'
          : 'Fel lösenord eller skadad fil',
      )
    }
  }

  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      showToast(importResultToast(await importPlayers(file)))
    } catch (err) {
      showActionError('Fel vid import: ' + (err instanceof Error ? err.message : String(err)))
    }
    // Reset file input so same file can be selected again
    e.target.value = ''
  }

  if (shareMode === 'view') {
    return (
      <div className="app-layout">
        <SpectatorLayout />
        <StatusBar
          tournament={undefined}
          round={undefined}
          liveState={liveStatus?.state}
          liveRole={liveStatus?.role}
          livePeerCount={liveStatus?.peerCount}
          livePendingCount={liveStatus?.pendingCount}
        />
        <ClientOverlay />
      </div>
    )
  }

  return (
    <div className="app-layout">
      <MenuBar
        tournamentId={tournamentId}
        roundNr={activeRound}
        chess4={tournament?.chess4}
        isP2PClient={liveStatus?.role === 'client'}
        canUndo={canUndo}
        canRedo={canRedo}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onShowTimeline={() => setShowTimeline(true)}
        onNewTournament={handleNewTournament}
        onEditTournament={handleEditTournament}
        onAddGroup={handleAddGroup}
        onDeleteTournament={handleDeleteTournament}
        onPlayerPool={() => setShowPlayerPool(true)}
        onTournamentPlayers={() => setShowTournamentPlayers(true)}
        onSettings={() => setShowSettings(true)}
        onBackup={handleBackup}
        onRestore={handleRestore}
        onAddBoard={handleAddBoard}
        onEditBoard={handleEditBoard}
        onDeleteBoard={handleDeleteSelectedBoards}
        canEditBoard={selectedBoardNrs.size === 1}
        canDeleteBoard={selectedBoardNrs.size >= 1}
        onPrint={handlePrint}
        onExportPlayers={handleExportPlayers}
        onImportPlayers={handleImportPlayers}
        onSeedPlayers={() => setShowSeedPlayers(true)}
        onPublish={handlePublish}
        onUnpair={() => setShowUnpairConfirm(true)}
        onCheckUpdates={handleCheckUpdates}
        onRollback={() => setShowRollbackDialog(true)}
        onPaired={(roundNr) =>
          navigate({ to: '/', search: { tournamentId, round: roundNr, tab: 'pairings' } })
        }
      />
      <TournamentSelector
        tournaments={tournaments || []}
        selectedTournamentId={tournamentId}
        onSelectTournament={setTournamentId}
        rounds={rounds || []}
        selectedRound={activeRound}
        onSelectRound={setRound}
      />
      <TabPanel
        roundGuide={
          tournament && !tournament.roundsPlayed ? (
            <RoundGuide key={tournament.id} tournament={tournament} onEdit={handleEditTournament} />
          ) : null
        }
        activeTab={currentTab}
        onTabChange={setTab}
        tournamentId={tournamentId}
        tournamentName={tournament?.name}
        round={activeRound}
        onSelectRound={setRound}
        rounds={rounds || []}
        selectedBoards={selectedBoardNrs}
        onSelectedBoardsChange={updateBoardSelection}
        onDeleteSelected={handleDeleteSelectedBoards}
        onEditBoard={handleEditBoardByNr}
        chess4={tournament?.chess4}
        showELO={tournament?.showELO}
        ratingChoice={tournament?.ratingChoice}
        showGroup={tournament?.showGroup}
        pointsPerGame={tournament?.pointsPerGame}
        maxPointsForWin={tournament?.maxPointsForWin}
        maxPointsImmediately={settings?.maxPointsImmediately}
        alphaPrintGroupByClass={alphaPrintOptions.groupByClass}
        alphaPrintCompact={alphaPrintOptions.compact}
        alphaPrintHideOpponentLastName={alphaPrintOptions.hideOpponentLastName}
      />
      <StatusBar
        tournament={tournament}
        round={activeRound}
        liveState={liveStatus?.state}
        liveRole={liveStatus?.role}
        livePeerCount={liveStatus?.peerCount}
        livePendingCount={liveStatus?.pendingCount}
        onLiveClick={() =>
          navigate({
            to: '/',
            search: { tournamentId, round: currentRound, tab: 'live' },
          })
        }
      />
      {liveStatus?.role === 'client' && <ClientOverlay />}
      <Outlet />

      {/* Dialogs */}
      <TournamentDialog
        open={showTournamentDialog}
        tournamentId={tournamentDialogEditId}
        initialName={tournamentDialogInitialName}
        presetFromTournamentId={tournamentDialogPresetFromId}
        onClose={() => setShowTournamentDialog(false)}
        onCreated={(id) => setTournamentId(id)}
      />
      <AddGroupDialog
        open={showAddGroupDialog}
        tournaments={tournaments || []}
        currentTournamentId={tournamentId}
        onClose={() => setShowAddGroupDialog(false)}
        onConfirm={handleAddGroupConfirm}
      />
      <SettingsDialog open={showSettings} onClose={() => setShowSettings(false)} />
      <PlayerPoolDialog
        key={`pool-${tournamentId}`}
        tournament={tournament}
        open={showPlayerPool}
        onClose={() => setShowPlayerPool(false)}
      />
      {tournamentId != null && (
        <TournamentPlayersDialog
          key={`players-${tournamentId}`}
          open={showTournamentPlayers}
          tournamentId={tournamentId}
          tournamentName={tournament?.name}
          onClose={() => setShowTournamentPlayers(false)}
        />
      )}
      <ConfirmDialog
        open={showDeleteConfirm}
        title="Radera turnering"
        message={
          tournamentIsLocked
            ? `Turneringen ${tournamentFullName} är lottad. All data (lottningar, resultat, spelare) raderas permanent och kan inte återställas.`
            : `Är du säker på att du vill ta bort turneringen ${tournamentFullName}?`
        }
        confirmText={tournamentIsLocked ? tournamentFullName : undefined}
        onConfirm={confirmDelete}
        onCancel={() => setShowDeleteConfirm(false)}
      />
      <ConfirmDialog
        open={showUnpairConfirm}
        title="Ångra lottning"
        message={
          tournament?.pairingSystem === 'Berger'
            ? 'Är du säker på att du vill ångra lottningen? I en Berger-turnering tas alla lottade ronder bort. Om resultat finns så kommer de att tas bort.'
            : 'Är du säker på att du vill ångra lottningen för den senaste ronden? Om resultat finns så kommer de att tas bort.'
        }
        onConfirm={() => {
          unpairMutation.mutate(undefined, {
            onSuccess: () => setShowUnpairConfirm(false),
            onError: (err) => {
              setShowUnpairConfirm(false)
              showActionError(err.message)
            },
          })
        }}
        onCancel={() => setShowUnpairConfirm(false)}
      />
      {tournamentId != null && activeRound != null && (
        <EditBoardDialog
          open={showEditBoard}
          tournamentId={tournamentId}
          roundNr={activeRound}
          mode={editBoardMode}
          boardNr={editBoardNr}
          onClose={() => setShowEditBoard(false)}
        />
      )}
      <BackupExportDialog
        open={showBackupExport}
        onClose={() => setShowBackupExport(false)}
        onExport={handleExport}
      />
      <ConfirmDialog
        open={showRestoreConfirm}
        title="Återställ databas"
        message="Återställning ersätter ALLA turneringar, spelare och resultat i den här webbläsaren med innehållet i filen. Ta en säkerhetskopia först om du är osäker. Återställningen kan ångras via Redigera → Historik."
        confirmLabel="Välj fil…"
        cancelLabel="Avbryt"
        onConfirm={handleRestoreConfirmed}
        onCancel={() => setShowRestoreConfirm(false)}
      />
      <BackupRestoreDialog
        open={showBackupRestore}
        onClose={() => {
          setShowBackupRestore(false)
          setPendingRestoreFile(null)
          setRestoreError('')
        }}
        onSubmit={handleRestoreWithPassword}
        error={restoreError}
      />
      <SeedPlayersDialog
        open={showSeedPlayers}
        onClose={() => setShowSeedPlayers(false)}
        tournamentId={tournamentId}
      />
      <RollbackDialog
        open={showRollbackDialog}
        onClose={() => setShowRollbackDialog(false)}
        onSwitch={handleRollbackSwitch}
      />
      <input
        ref={importFileRef}
        type="file"
        accept=".tsv,.txt,.csv"
        style={{ display: 'none' }}
        onChange={handleImportFileChange}
      />
      <input
        ref={backupFileRef}
        type="file"
        accept=".sqlite,.db,.enc"
        style={{ display: 'none' }}
        onChange={handleRestoreFileChange}
      />
      <TimelinePanel
        open={showTimeline}
        onClose={() => setShowTimeline(false)}
        entries={timeline}
        currentSnapshotIndex={currentSnapshotIndex}
        onRestoreToPoint={handleRestoreToPoint}
      />
    </div>
  )
}
