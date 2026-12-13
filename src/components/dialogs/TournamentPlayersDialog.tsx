import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { rosterKey } from '../../domain/player-identity'
import { withdrawnSuffix } from '../../domain/player-names'
import { BERGER_ADD_BLOCKED, tournamentLockState } from '../../domain/tournament-lock'
import { useAddClub, useClubs, useDeleteClub, useRenameClub } from '../../hooks/useClubs'
import { usePoolPlayers } from '../../hooks/usePlayers'
import { useRounds } from '../../hooks/useRounds'
import { useShiftSelect } from '../../hooks/useShiftSelect'
import { useTableSort } from '../../hooks/useTableSort'
import {
  useAddTournamentPlayer,
  useAddTournamentPlayers,
  useGroupAssignments,
  useRemoveTournamentPlayers,
  useTournamentPlayers,
  useUpdateTournamentPlayer,
} from '../../hooks/useTournamentPlayers'
import { useTournament } from '../../hooks/useTournaments'
import { useTransientSuccess } from '../../hooks/useTransientSuccess'
import { actionErrorMessage } from '../../lib/save-error-bus'
import { sv } from '../../lib/swedish-text'
import type { PlayerDto } from '../../types/api'
import { RoundGuide } from '../RoundGuide'
import { SortableHeader } from '../SortableHeader'
import { useToast } from '../toast/useToast'
import { ConfirmDialog } from './ConfirmDialog'
import { Dialog } from './Dialog'
import { PlayerEditor } from './PlayerEditor'
import { PlayerEntryForm } from './PlayerEntryForm'
import { samePlayer, tournamentLabel } from './playerForm'

interface Props {
  open: boolean
  tournamentId: number
  tournamentName?: string
  onClose: () => void
}

const emptyPlayer: Partial<PlayerDto> = {
  firstName: '',
  lastName: '',
  clubIndex: 0,
  ratingN: 0,
  ratingI: 0,
  ratingQ: 0,
  ratingB: 0,
  ratingK: 0,
  ratingKQ: 0,
  ratingKB: 0,
  title: '',
  sex: '',
  federation: 'SWE',
  fideId: 0,
  ssfId: 0,
  playerGroup: '',
  withdrawnFromRound: -1,
  manualTiebreak: 0,
  protectFromByeInDebut: true,
}

export function TournamentPlayersDialog({ open, tournamentId, tournamentName, onClose }: Props) {
  const { data: tournamentPlayers } = useTournamentPlayers(tournamentId)
  const { data: tournament } = useTournament(tournamentId)
  const { data: rounds } = useRounds(tournamentId)
  // "Utgå från rond" default: the next round to pair; Berger pairs every round
  // up front, so there it is the current round (first without all results, as
  // in Java Lotta), else the last round.
  const defaultWithdrawRound =
    tournament?.pairingSystem === 'Berger'
      ? (rounds?.find((r) => !r.hasAllResults)?.roundNr ?? tournament.nrOfRounds)
      : (tournament?.roundsPlayed ?? 0) + 1
  const { data: poolPlayers } = usePoolPlayers()
  const { data: clubs } = useClubs()
  // While `tournament` is loading, treat the gate as engaged so the destructive
  // button stays disabled rather than briefly flashing enabled before resolving.
  const lockState = tournament
    ? tournamentLockState({
        roundsPlayed: tournament.roundsPlayed,
        hasRecordedResults: tournament.hasRecordedResults,
        nrOfRounds: tournament.nrOfRounds,
      })
    : null
  const removeBlocked = lockState === null || lockState !== 'draft'
  const pastDraft = lockState !== null && lockState !== 'draft'
  // Berger pairs every round up front, so the repository refuses late additions.
  const bergerAddBlocked = !!tournament && tournament.pairingSystem === 'Berger' && pastDraft
  const formId = useId()
  const [alsoPool, setAlsoPool] = useState(false)
  const addPlayer = useAddTournamentPlayer(tournamentId, alsoPool)
  const addPlayers = useAddTournamentPlayers(tournamentId)
  const updatePlayer = useUpdateTournamentPlayer(tournamentId)
  // Hold this dialog's "Uppdatera uppgifter" confirmation visible long enough
  // to read — 2s feels like a status flash, the 1.5s default reads as a wink.
  const updateSaved = useTransientSuccess(updatePlayer.isSuccess, 2000)
  const removePlayers = useRemoveTournamentPlayers(tournamentId)
  const addClub = useAddClub()
  const renameClub = useRenameClub()
  const deleteClub = useDeleteClub()

  const [selectedTournamentPlayers, setSelectedTournamentPlayers] = useState<Set<number>>(new Set())
  const [selectedPoolPlayers, setSelectedPoolPlayers] = useState<Set<number>>(new Set())
  const [editPlayer, setEditPlayer] = useState<Partial<PlayerDto>>({ ...emptyPlayer })
  const [baseline, setBaseline] = useState<Partial<PlayerDto>>({ ...emptyPlayer })
  const [isNew, setIsNew] = useState(true)
  const [activeTab, setActiveTab] = useState<'edit' | 'tournament' | 'pool'>('tournament')
  const [onlyFree, setOnlyFree] = useState(false)
  const [confirmGroup, setConfirmGroup] = useState(false)
  const { multiple, loading, error, assignedTo } = useGroupAssignments(
    tournamentId,
    open && (activeTab === 'pool' || (activeTab === 'edit' && isNew)),
  )
  const [nameError, setNameError] = useState('')
  const [pendingPlayer, setPendingPlayer] = useState<PlayerDto | null>(null)
  const { show: showToast } = useToast()

  const isDirty = !samePlayer(editPlayer, baseline)

  const showAddError = (err: unknown) => {
    const message = actionErrorMessage(err)
    if (message) showToast({ message, variant: 'error' })
  }

  // Edit-mode reveal: the protect-from-bye toggle is only meaningful for
  // late-added players whose debut round (addedAtRound + 1) has not yet been
  // paired. Once their debut is on the board, flipping the flag has no effect.
  const editingLateBeforeDebut =
    !!tournament &&
    (editPlayer.addedAtRound ?? 0) > 0 &&
    (editPlayer.addedAtRound ?? 0) >= tournament.roundsPlayed

  const wasOpen = useRef(open)
  useEffect(() => {
    if (open && !wasOpen.current) {
      setSelectedTournamentPlayers(new Set())
      setSelectedPoolPlayers(new Set())
      setEditPlayer({ ...emptyPlayer })
      setBaseline({ ...emptyPlayer })
      setIsNew(true)
      setActiveTab('tournament')
      setNameError('')
      setOnlyFree(false)
      setConfirmGroup(false)
      setAlsoPool(false)
      setPendingPlayer(null)
    }
    wasOpen.current = open
  }, [open])

  const registered = new Set(tournamentPlayers?.map(rosterKey))
  const available = (poolPlayers ?? []).filter(
    (p) => !registered.has(rosterKey(p)) && (!multiple || !onlyFree || !assignedTo(p)),
  )
  const selected = available.filter((p) => selectedPoolPlayers.has(p.id))
  const duplicates = selected.filter((p) => assignedTo(p))
  const groupName = tournament?.group?.trim()
  const target = !groupName
    ? 'gruppen utan namn'
    : /^grupp\s/i.test(groupName)
      ? groupName
      : `grupp ${groupName}`

  const getValue = useCallback((p: PlayerDto, col: string): string | number | null => {
    if (col === 'name') return `${p.firstName}, ${p.lastName}`
    if (col === 'club') return p.club
    if (col === 'group') return p.playerGroup
    if (col === 'rating') return p.ratingI
    return null
  }, [])

  const {
    sorted: sortedTournament,
    sort: sortT,
    toggleSort: toggleSortT,
  } = useTableSort(tournamentPlayers || [], { column: 'name', direction: 'asc' }, getValue)

  const {
    sorted: sortedAvailable,
    sort: sortA,
    toggleSort: toggleSortA,
  } = useTableSort(available, { column: 'name', direction: 'asc' }, (p, column) =>
    column === 'assignment' ? assignedTo(p) : getValue(p, column),
  )

  const tournamentShiftSelect = useShiftSelect(sortedTournament, setSelectedTournamentPlayers)
  const poolShiftSelect = useShiftSelect(sortedAvailable, setSelectedPoolPlayers)

  const handleSelectTournamentPlayer = (p: PlayerDto, event: React.MouseEvent) => {
    tournamentShiftSelect.handleClick(p.id, event)
    setSelectedPoolPlayers(new Set())
    setEditPlayer({ ...p })
    setBaseline({ ...p })
    setIsNew(false)
  }

  const handleSelectPoolPlayer = (id: number, event: React.MouseEvent) => {
    poolShiftSelect.handleClick(id, event)
    setSelectedTournamentPlayers(new Set())
  }

  const handleNew = () => {
    setSelectedTournamentPlayers(new Set())
    setEditPlayer({ ...emptyPlayer })
    setBaseline({ ...emptyPlayer })
    setIsNew(true)
  }

  const canAdd = isNew && !bergerAddBlocked && !loading
  const currentGroup = tournament?.name ? tournamentLabel(tournament) : tournamentName
  const destination = `${currentGroup ?? 'turneringen'}${alsoPool ? ' och spelarpoolen' : ''}`

  const handleUpdate = () => {
    const singleSelected =
      selectedTournamentPlayers.size === 1 ? [...selectedTournamentPlayers][0] : null
    if (singleSelected != null) {
      if (editPlayer.firstName || editPlayer.lastName) {
        setNameError('')
        updatePlayer.mutate(
          { playerId: singleSelected, dto: editPlayer },
          {
            onSuccess: () => setBaseline({ ...editPlayer }),
            onError: () => showToast({ message: sv.player.saveFailed, variant: 'error' }),
          },
        )
      } else {
        setNameError(sv.player.nameRequired)
      }
    }
  }

  const addSelected = () => {
    setConfirmGroup(false)
    if (!selected.length || bergerAddBlocked || addPlayers.isPending || loading) return
    addPlayers.mutate(selected, {
      onSuccess: () => {
        setSelectedPoolPlayers(new Set())
        setActiveTab('tournament')
      },
      onError: showAddError,
    })
  }

  const handleRemove = () => {
    if (selectedTournamentPlayers.size > 0) {
      removePlayers.mutate([...selectedTournamentPlayers], {
        onSuccess: () => handleNew(),
      })
    }
  }

  const title = currentGroup
    ? `${sv.player.editTournamentPlayersTitle} ${currentGroup}`
    : sv.player.editTournamentPlayersTitle

  return (
    <>
      <Dialog
        title={title}
        open={open}
        onClose={onClose}
        width={800}
        height={520}
        noPadding
        isDirty={isDirty}
        footer={
          <>
            {activeTab === 'edit' && (
              <>
                <button className="btn" onClick={handleNew}>
                  {sv.player.reset}
                </button>
                <button
                  className="btn btn-primary"
                  data-testid="add-player"
                  type="submit"
                  form={formId}
                  disabled={!canAdd || addPlayer.isPending}
                  title={bergerAddBlocked ? BERGER_ADD_BLOCKED : undefined}
                  aria-keyshortcuts="Enter"
                >
                  {sv.common.add}
                </button>
                <button
                  className="btn"
                  data-testid="update-player"
                  onClick={handleUpdate}
                  disabled={isNew || updateSaved}
                >
                  <span className="btn-label-stack">
                    <span aria-hidden={updateSaved}>{sv.player.updateData}</span>
                    <span aria-hidden={!updateSaved}>{sv.player.updateDataSaved}</span>
                  </span>
                </button>
                <div className="player-edit-spacer" />
              </>
            )}
            {activeTab === 'tournament' && (
              <>
                <span className="footer-count">
                  {tournamentPlayers?.length || 0} {sv.player.playersRegistered}
                </span>
                <button
                  className="btn"
                  onClick={() => setActiveTab('edit')}
                  disabled={selectedTournamentPlayers.size !== 1}
                >
                  Editera
                </button>
                <button
                  className="btn btn-danger"
                  data-testid="remove-player"
                  onClick={handleRemove}
                  disabled={selectedTournamentPlayers.size === 0 || removeBlocked}
                  title={removeBlocked ? sv.player.removeBlockedUseWithdraw : undefined}
                >
                  {sv.common.delete}
                </button>
                <div style={{ flex: 1 }} />
              </>
            )}
            {activeTab === 'pool' && (
              <>
                <button
                  className="btn btn-primary"
                  data-testid="add-from-pool"
                  onClick={() => (duplicates.length ? setConfirmGroup(true) : addSelected())}
                  disabled={
                    !selected.length ||
                    bergerAddBlocked ||
                    loading ||
                    addPlayers.isPending ||
                    (error && onlyFree)
                  }
                  title={bergerAddBlocked ? BERGER_ADD_BLOCKED : undefined}
                >
                  {multiple ? `Lägg till i ${target}` : sv.common.addToTournament}
                </button>
                <div style={{ flex: 1 }} />
              </>
            )}
            <button className="btn" onClick={onClose}>
              {sv.common.close}
            </button>
          </>
        }
      >
        <div className="dialog-tabs">
          <button
            className={`dialog-tab ${activeTab === 'edit' ? 'active' : ''}`}
            onClick={() => setActiveTab('edit')}
          >
            {sv.player.createOrEdit}
          </button>
          <button
            aria-label={sv.menu.tournamentPlayers}
            aria-description={`${tournamentPlayers?.length ?? 0} spelare`}
            className={`dialog-tab ${activeTab === 'tournament' ? 'active' : ''}`}
            onClick={() => setActiveTab('tournament')}
          >
            {sv.menu.tournamentPlayers} <span>({tournamentPlayers?.length ?? 0})</span>
          </button>
          <button
            aria-label={sv.menu.playerPool}
            aria-description={`${poolPlayers?.length ?? 0} spelare`}
            className={`dialog-tab ${activeTab === 'pool' ? 'active' : ''}`}
            onClick={() => setActiveTab('pool')}
          >
            {sv.menu.playerPool} <span>({poolPlayers?.length ?? 0})</span>
          </button>
          {tournament && !pastDraft && <RoundGuide tournament={tournament} />}
        </div>

        {activeTab === 'edit' && (
          <PlayerEntryForm
            id={formId}
            player={editPlayer}
            enabled={canAdd}
            pending={addPlayer.isPending}
            setNameError={setNameError}
            destination={destination}
            otherGroups={assignedTo(editPlayer)}
            save={(callbacks) => addPlayer.mutate(editPlayer, callbacks)}
            onAdded={(quick) => {
              handleNew()
              if (!quick) setActiveTab('tournament')
            }}
          >
            {isNew && (
              <label className="player-entry-choice">
                <input
                  type="checkbox"
                  checked={alsoPool}
                  disabled={bergerAddBlocked}
                  onChange={(e) => setAlsoPool(e.target.checked)}
                />
                Spara även i spelarpoolen
              </label>
            )}
            <PlayerEditor
              player={editPlayer}
              clubs={clubs || []}
              onChange={(p) => {
                setEditPlayer(p)
                if (nameError) setNameError('')
              }}
              nameError={nameError}
              showTournamentFields
              defaultWithdrawRound={defaultWithdrawRound}
              onAddClub={async (name) => {
                try {
                  const club = await addClub.mutateAsync({ name })
                  return club.id
                } catch {
                  return undefined
                }
              }}
              onRenameClub={(id, name) => renameClub.mutate({ id, dto: { name } })}
              onDeleteClub={async (id) => {
                try {
                  await deleteClub.mutateAsync(id)
                  return true
                } catch (e) {
                  const message = actionErrorMessage(e)
                  if (message) showToast({ message, variant: 'error' })
                  return false
                }
              }}
            />
            {((isNew && pastDraft) || (!isNew && editingLateBeforeDebut)) && (
              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  margin: '8px 0',
                }}
              >
                <input
                  data-testid="protect-from-bye-checkbox"
                  type="checkbox"
                  checked={editPlayer.protectFromByeInDebut ?? true}
                  onChange={(e) =>
                    setEditPlayer({ ...editPlayer, protectFromByeInDebut: e.target.checked })
                  }
                />
                {sv.player.protectFromByeInDebut}
              </label>
            )}
            <div
              style={{
                fontSize: 'var(--font-size-small)',
                color: 'var(--color-text-muted)',
                margin: '8px 0',
                lineHeight: 1.4,
              }}
            >
              {sv.player.poolNote}
            </div>
          </PlayerEntryForm>
        )}

        {activeTab === 'tournament' && (
          <>
            <table className="data-table" data-testid="data-table">
              <thead>
                <tr>
                  <th style={{ width: 30 }}>Nr</th>
                  <SortableHeader
                    column="name"
                    label={sv.columns.name}
                    sort={sortT}
                    onToggle={toggleSortT}
                  />
                  <SortableHeader
                    column="group"
                    label={sv.columns.group}
                    sort={sortT}
                    onToggle={toggleSortT}
                  />
                  <SortableHeader
                    column="club"
                    label={sv.columns.club}
                    sort={sortT}
                    onToggle={toggleSortT}
                  />
                  <SortableHeader
                    column="rating"
                    label={sv.columns.rating}
                    sort={sortT}
                    onToggle={toggleSortT}
                  />
                </tr>
              </thead>
              <tbody>
                {sortedTournament.map((p, i) => (
                  <tr
                    key={p.id}
                    className={selectedTournamentPlayers.has(p.id) ? 'selected' : ''}
                    onMouseDown={tournamentShiftSelect.handleMouseDown}
                    onClick={(e) => handleSelectTournamentPlayer(p, e)}
                    onDoubleClick={(e) => {
                      if (isDirty && !selectedTournamentPlayers.has(p.id)) {
                        setPendingPlayer(p)
                        return
                      }
                      handleSelectTournamentPlayer(p, e)
                      setActiveTab('edit')
                    }}
                    style={{ cursor: 'pointer' }}
                  >
                    <td className="number-cell">{i + 1}</td>
                    <td>
                      {p.firstName} {p.lastName}
                      {withdrawnSuffix(p.withdrawnFromRound)}
                    </td>
                    <td>{p.playerGroup || ''}</td>
                    <td>{p.club || ''}</td>
                    <td className="number-cell">{p.ratingI || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        {activeTab === 'pool' && (
          <>
            {multiple && (
              <label className="list-filter">
                <input
                  type="checkbox"
                  checked={onlyFree}
                  disabled={loading || (error && !onlyFree)}
                  onChange={(e) => {
                    setOnlyFree(e.target.checked)
                    setSelectedPoolPlayers(new Set())
                  }}
                />
                Visa bara spelare utan grupp
                {loading && <span role="status">Hämtar grupper</span>}
                {error && <span role="alert">Kunde inte kontrollera alla grupper.</span>}
              </label>
            )}
            <table className="data-table" data-testid="data-table">
              <thead>
                <tr>
                  <th style={{ width: 30 }}>Nr</th>
                  <SortableHeader
                    column="name"
                    label={sv.columns.name}
                    sort={sortA}
                    onToggle={toggleSortA}
                  />
                  {multiple && (
                    <SortableHeader
                      className="pool-assignment"
                      column="assignment"
                      label="Anmäld i"
                      sort={sortA}
                      onToggle={toggleSortA}
                    />
                  )}
                  <SortableHeader
                    column="group"
                    label={multiple ? 'Spelargrupp' : sv.columns.group}
                    sort={sortA}
                    onToggle={toggleSortA}
                  />
                  <SortableHeader
                    column="club"
                    label={sv.columns.club}
                    sort={sortA}
                    onToggle={toggleSortA}
                  />
                  <SortableHeader
                    column="rating"
                    label={sv.columns.rating}
                    sort={sortA}
                    onToggle={toggleSortA}
                  />
                </tr>
              </thead>
              <tbody>
                {sortedAvailable.map((p, i) => (
                  <tr
                    key={p.id}
                    className={selectedPoolPlayers.has(p.id) ? 'selected' : ''}
                    onMouseDown={poolShiftSelect.handleMouseDown}
                    onClick={(e) => handleSelectPoolPlayer(p.id, e)}
                    style={{ cursor: 'pointer' }}
                  >
                    <td className="number-cell">{i + 1}</td>
                    <td>
                      {p.firstName} {p.lastName}
                      {multiple && assignedTo(p) && (
                        <span className="pool-assignment-inline">Anmäld i {assignedTo(p)}</span>
                      )}
                    </td>
                    {multiple && <td className="pool-assignment">{assignedTo(p)}</td>}
                    <td>{p.playerGroup || ''}</td>
                    <td>{p.club || ''}</td>
                    <td className="number-cell">{p.ratingI || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        <ConfirmDialog
          open={confirmGroup && open}
          title={`Lägg till i ${target} också?`}
          message={`Redan anmälda: ${duplicates.map((p) => `${p.firstName} ${p.lastName} (${assignedTo(p)})`).join(', ')}. Befintliga anmälningar finns kvar.`}
          confirmLabel="Lägg till ändå"
          onConfirm={addSelected}
          onCancel={() => setConfirmGroup(false)}
        />
        <ConfirmDialog
          open={pendingPlayer !== null}
          title={sv.player.discardChangesTitle}
          message={sv.player.discardChangesMessage}
          onConfirm={() => {
            if (pendingPlayer) {
              setSelectedTournamentPlayers(new Set([pendingPlayer.id]))
              setSelectedPoolPlayers(new Set())
              setEditPlayer({ ...pendingPlayer })
              setBaseline({ ...pendingPlayer })
              setIsNew(false)
              setActiveTab('edit')
              setNameError('')
            }
            setPendingPlayer(null)
          }}
          onCancel={() => setPendingPlayer(null)}
        />
      </Dialog>
    </>
  )
}
