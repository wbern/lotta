import { type ReactNode, useEffect, useRef, useState } from 'react'
import { hasPlayerName } from '../../domain/validation'
import { actionErrorMessage } from '../../lib/save-error-bus'
import { sv } from '../../lib/swedish-text'
import type { PlayerDto } from '../../types/api'
import { useToast } from '../toast/useToast'
import { Dialog } from './Dialog'

const skipKey = 'lotta:skip-player-enter-confirmation'

function skipConfirmation() {
  try {
    return localStorage.getItem(skipKey) === '1'
  } catch {
    return false
  }
}

interface Props {
  id: string
  player: Partial<PlayerDto>
  enabled: boolean
  pending: boolean
  destination: string
  otherGroups?: string
  setNameError: (message: string) => void
  save: (callbacks: { onSuccess: () => void; onError: (error: unknown) => void }) => void
  onAdded: (quickEntry: boolean) => void
  children: ReactNode
}

export function PlayerEntryForm({
  id,
  player,
  enabled,
  pending,
  destination,
  otherGroups,
  setNameError,
  save,
  onAdded,
  children,
}: Props) {
  const [confirmation, setConfirmation] = useState<{ keyboard: boolean; remember: boolean } | null>(
    null,
  )
  const [entry, setEntry] = useState(0)
  const form = useRef<HTMLFormElement>(null)
  const confirmButton = useRef<HTMLButtonElement>(null)
  const { show } = useToast()
  const name = [player.firstName, player.lastName].filter(Boolean).join(' ').trim()

  useEffect(() => {
    if (entry > 0) form.current?.querySelector<HTMLInputElement>('input[type="text"]')?.focus()
  }, [entry])

  const confirming = confirmation != null
  useEffect(() => {
    if (confirming) confirmButton.current?.focus()
  }, [confirming])

  function submit(keyboard: boolean, remember = false) {
    if (!enabled || pending) return
    setConfirmation(null)
    save({
      onSuccess: () => {
        if (remember) {
          try {
            localStorage.setItem(skipKey, '1')
          } catch {
            // Saving the preference is optional in private browsing.
          }
        }
        onAdded(keyboard)
        if (keyboard) {
          setEntry((n) => n + 1)
          show({
            id: 'player-added',
            message: `${name} tillagd`,
            variant: 'success',
            autoDismissMs: 1800,
          })
        }
      },
      onError: (error) => {
        const message = actionErrorMessage(error)
        if (message) show({ message, variant: 'error' })
      },
    })
  }

  function requestAdd(keyboard: boolean) {
    if (!enabled || pending || confirmation) return
    if (!hasPlayerName(player.firstName, player.lastName)) {
      setNameError(sv.player.nameRequired)
      return
    }
    setNameError('')
    if (otherGroups || (keyboard && !skipConfirmation())) {
      setConfirmation({ keyboard, remember: false })
    } else submit(keyboard)
  }

  return (
    <>
      <form
        id={id}
        ref={form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          requestAdd(false)
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return
          if (event.nativeEvent.isComposing) return
          event.preventDefault()
          if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
            return
          if (event.target.type === 'text' || event.target.type === 'number') requestAdd(true)
        }}
      >
        <fieldset key={entry} className="player-entry-fields" disabled={pending}>
          {children}
        </fieldset>
      </form>
      {confirmation && (
        <Dialog
          open
          title={otherGroups ? 'Anmäl i ytterligare en grupp?' : 'Lägg till spelare?'}
          onClose={() => setConfirmation(null)}
          footer={
            <>
              <button className="btn" onClick={() => setConfirmation(null)}>
                Avbryt
              </button>
              <button
                ref={confirmButton}
                className="btn btn-primary"
                disabled={pending || !enabled}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && event.repeat) event.preventDefault()
                }}
                onClick={() => submit(confirmation.keyboard, confirmation.remember)}
              >
                {otherGroups ? 'Lägg till ändå' : 'Lägg till'}
              </button>
            </>
          }
        >
          <p>
            {name} läggs till i {destination}.
          </p>
          {otherGroups ? (
            <p>Redan anmäld i {otherGroups}. Befintliga anmälningar finns kvar.</p>
          ) : (
            <label className="player-entry-choice">
              <input
                type="checkbox"
                checked={confirmation.remember}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.repeat) {
                    event.preventDefault()
                    confirmButton.current?.click()
                  }
                }}
                onChange={(event) =>
                  setConfirmation({ ...confirmation, remember: event.target.checked })
                }
              />
              Visa inte igen
            </label>
          )}
        </Dialog>
      )}
    </>
  )
}
