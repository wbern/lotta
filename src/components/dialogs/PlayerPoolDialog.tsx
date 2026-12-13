import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { BERGER_ADD_BLOCKED } from '../../domain/tournament-lock'
import { useAddClub, useClubs, useDeleteClub, useRenameClub } from '../../hooks/useClubs'
import {
  useAddPoolPlayer,
  useDeletePoolPlayers,
  usePoolPlayers,
  useUpdatePoolPlayer,
} from '../../hooks/usePlayers'
import { useShiftSelect } from '../../hooks/useShiftSelect'
import { useTableSort } from '../../hooks/useTableSort'
import { useGroupAssignments } from '../../hooks/useTournamentPlayers'
import { actionErrorMessage } from '../../lib/save-error-bus'
import { sv } from '../../lib/swedish-text'
import type { PlayerDto, TournamentDto } from '../../types/api'
import { SortableHeader } from '../SortableHeader'
import { useToast } from '../toast/useToast'
import { ConfirmDialog } from './ConfirmDialog'
import { Dialog } from './Dialog'
import { PlayerEditor } from './PlayerEditor'
import { PlayerEntryForm } from './PlayerEntryForm'
import { samePlayer, tournamentLabel } from './playerForm'

interface Props {
  tournament?: TournamentDto
  open: boolean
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
}

export function PlayerPoolDialog({ open, onClose, tournament }: Props) {
  const { data: players } = usePoolPlayers()
  const { data: clubs } = useClubs()
  const formId = useId()
  const [alsoRegister, setAlsoRegister] = useState(false)
  const locked = tournament?.pairingSystem === 'Berger' && tournament.roundsPlayed > 0
  const addPlayer = useAddPoolPlayer(alsoRegister ? tournament?.id : undefined)
  const { assignedTo, loading } = useGroupAssignments(tournament?.id, open && alsoRegister)
  const updatePlayer = useUpdatePoolPlayer()
  const deletePlayers = useDeletePoolPlayers()
  const addClub = useAddClub()
  const renameClub = useRenameClub()
  const deleteClub = useDeleteClub()
  const { show: showToast } = useToast()

  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set())
  const [editPlayer, setEditPlayer] = useState<Partial<PlayerDto>>({ ...emptyPlayer })
  const [baseline, setBaseline] = useState<Partial<PlayerDto>>({ ...emptyPlayer })
  const [isNew, setIsNew] = useState(true)
  const [activeTab, setActiveTab] = useState<'edit' | 'pool'>('pool')
  const [nameError, setNameError] = useState('')
  const [pendingPlayer, setPendingPlayer] = useState<PlayerDto | null>(null)

  const isDirty = !samePlayer(editPlayer, baseline)

  const wasOpen = useRef(open)
  useEffect(() => {
    if (open && !wasOpen.current) {
      setSelectedIds(new Set())
      setEditPlayer({ ...emptyPlayer })
      setBaseline({ ...emptyPlayer })
      setIsNew(true)
      setActiveTab('pool')
      setNameError('')
      setAlsoRegister(false)
      setPendingPlayer(null)
    }
    wasOpen.current = open
  }, [open])

  const getValue = useCallback((p: PlayerDto, col: string): string | number | null => {
    if (col === 'name') return `${p.firstName}, ${p.lastName}`
    if (col === 'club') return p.club
    if (col === 'group') return p.playerGroup
    if (col === 'rating') return p.ratingI
    return null
  }, [])

  const { sorted, sort, toggleSort } = useTableSort(
    players || [],
    { column: 'name', direction: 'asc' },
    getValue,
  )

  const { handleClick: shiftSelectClick, handleMouseDown: shiftSelectMouseDown } = useShiftSelect(
    sorted,
    setSelectedIds,
  )

  const handleSelectPlayer = (p: PlayerDto, event: React.MouseEvent) => {
    shiftSelectClick(p.id, event)
    setEditPlayer({ ...p })
    setBaseline({ ...p })
    setIsNew(false)
  }

  const handleNew = () => {
    setSelectedIds(new Set())
    setEditPlayer({ ...emptyPlayer })
    setBaseline({ ...emptyPlayer })
    setIsNew(true)
  }

  const canAdd = isNew && (!alsoRegister || (!!tournament && !locked && !loading))
  const destination =
    alsoRegister && tournament ? `spelarpoolen och ${tournamentLabel(tournament)}` : 'spelarpoolen'

  const handleUpdate = () => {
    const singleSelected = selectedIds.size === 1 ? [...selectedIds][0] : null
    if (singleSelected != null) {
      if (editPlayer.firstName || editPlayer.lastName) {
        setNameError('')
        updatePlayer.mutate(
          { id: singleSelected, dto: editPlayer },
          { onSuccess: () => setBaseline({ ...editPlayer }) },
        )
      } else {
        setNameError(sv.player.nameRequired)
      }
    }
  }

  const handleDelete = () => {
    if (selectedIds.size > 0) {
      deletePlayers.mutate([...selectedIds], { onSuccess: () => handleNew() })
    }
  }

  return (
    <Dialog
      title={sv.player.editPoolTitle}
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
                data-testid="pool-add-player"
                type="submit"
                form={formId}
                aria-keyshortcuts="Enter"
                disabled={!canAdd || addPlayer.isPending}
              >
                {sv.common.add}
              </button>
              <button
                className="btn"
                data-testid="update-player"
                onClick={handleUpdate}
                disabled={isNew || selectedIds.size !== 1}
              >
                {sv.common.change}
              </button>
              <div className="player-edit-spacer" />
            </>
          )}
          {activeTab === 'pool' && (
            <>
              <span className="footer-count">
                {players?.length || 0} {sv.player.playersInPool}
              </span>
              <button
                className="btn"
                onClick={() => setActiveTab('edit')}
                disabled={selectedIds.size !== 1}
              >
                Editera
              </button>
              <button
                className="btn btn-danger"
                data-testid="delete-from-pool"
                onClick={handleDelete}
                disabled={selectedIds.size === 0}
              >
                {sv.common.delete}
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
          aria-label={sv.menu.playerPool}
          aria-description={`${players?.length ?? 0} spelare`}
          className={`dialog-tab ${activeTab === 'pool' ? 'active' : ''}`}
          onClick={() => setActiveTab('pool')}
        >
          {sv.menu.playerPool} <span>({players?.length ?? 0})</span>
        </button>
      </div>

      {activeTab === 'edit' && (
        <PlayerEntryForm
          id={formId}
          player={editPlayer}
          enabled={canAdd}
          pending={addPlayer.isPending}
          setNameError={setNameError}
          destination={destination}
          otherGroups={alsoRegister ? assignedTo(editPlayer) : undefined}
          save={(callbacks) => addPlayer.mutate(editPlayer, callbacks)}
          onAdded={(quick) => {
            handleNew()
            if (!quick) setActiveTab('pool')
          }}
        >
          {isNew && tournament && (
            <label className="player-entry-choice" title={locked ? BERGER_ADD_BLOCKED : undefined}>
              <input
                type="checkbox"
                checked={alsoRegister}
                disabled={locked && !alsoRegister}
                onChange={(e) => setAlsoRegister(e.target.checked)}
              />
              Anmäl även till {tournamentLabel(tournament)}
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

      {activeTab === 'pool' && (
        <table className="data-table" data-testid="data-table">
          <thead>
            <tr>
              <th style={{ width: 30 }}>Nr</th>
              <SortableHeader
                column="name"
                label={sv.columns.name}
                sort={sort}
                onToggle={toggleSort}
              />
              <SortableHeader
                column="group"
                label={sv.columns.group}
                sort={sort}
                onToggle={toggleSort}
              />
              <SortableHeader
                column="club"
                label={sv.columns.club}
                sort={sort}
                onToggle={toggleSort}
              />
              <SortableHeader
                column="rating"
                label={sv.columns.rating}
                sort={sort}
                onToggle={toggleSort}
              />
            </tr>
          </thead>
          <tbody>
            {sorted.map((p, i) => (
              <tr
                key={p.id}
                className={selectedIds.has(p.id) ? 'selected' : ''}
                onMouseDown={shiftSelectMouseDown}
                onClick={(e) => handleSelectPlayer(p, e)}
                onDoubleClick={(e) => {
                  if (isDirty && !selectedIds.has(p.id)) {
                    setPendingPlayer(p)
                    return
                  }
                  handleSelectPlayer(p, e)
                  setActiveTab('edit')
                }}
                style={{ cursor: 'pointer' }}
              >
                <td className="number-cell">{i + 1}</td>
                <td>
                  {p.firstName} {p.lastName}
                </td>
                <td>{p.playerGroup || ''}</td>
                <td>{p.club || ''}</td>
                <td className="number-cell">{p.ratingI || ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ConfirmDialog
        open={pendingPlayer !== null}
        title={sv.player.discardChangesTitle}
        message={sv.player.discardChangesMessage}
        onConfirm={() => {
          if (pendingPlayer) {
            setSelectedIds(new Set([pendingPlayer.id]))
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
  )
}
