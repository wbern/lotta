import { useState } from 'react'
import { useVersions, type VersionEntry } from '../../hooks/useVersions'
import { ConfirmDialog } from './ConfirmDialog'
import { Dialog } from './Dialog'

interface Props {
  open: boolean
  onClose: () => void
  onSwitch: (version: string) => void
}

function formatHash(entry: VersionEntry) {
  return entry.schemaHash && /^[a-f0-9]{64}$/.test(entry.schemaHash) ? entry.schemaHash : null
}

export function RollbackDialog({ open, onClose, onSwitch }: Props) {
  const { data: versions, isLoading } = useVersions()
  const [pending, setPending] = useState<VersionEntry | null>(null)

  return (
    <>
      <Dialog
        title="Byt till tidigare version"
        open={open}
        onClose={onClose}
        isDirty={pending !== null}
        width={570}
        footer={
          <button className="btn" onClick={onClose}>
            Stäng
          </button>
        }
      >
        {isLoading && <p data-testid="rollback-loading">Läser in tillgängliga versioner…</p>}
        {!isLoading && (!versions || versions.length === 0) && (
          <p data-testid="rollback-empty">
            Inga tidigare versioner tillgängliga. Äldre versioner dyker upp här när nya versioner
            publiceras.
          </p>
        )}
        {!isLoading && versions && versions.length > 0 && (
          <>
            <div className="rollback-warning" data-testid="rollback-warning">
              <p>Varje version har en egen databas. Dina turneringar ligger kvar här.</p>
              <p>
                För att flytta turneringar, importera en vanlig säkerhetskopia utan Java-anpassning.
                Äldre versioner kan tolka uppgifter annorlunda även med samma format.
              </p>
              <p>
                Nuvarande databasformat <code>{__SCHEMA_HASH__.slice(0, 8)}</code>
              </p>
            </div>
            <ul className="rollback-version-list">
              {versions.map((v) => {
                const hash = formatHash(v)
                const same = hash === __SCHEMA_HASH__
                return (
                  <li
                    key={v.version}
                    className="rollback-version-row"
                    data-testid={`rollback-version-${v.version}`}
                  >
                    <div>
                      <span className="rollback-version-label">v{v.version}</span>{' '}
                      {v.date && <span className="rollback-version-date">{v.date}</span>}
                      <div className="rollback-format">
                        {same ? (
                          'Samma format'
                        ) : (
                          <strong>{hash ? 'Annat format' : 'Okänt format'}</strong>
                        )}{' '}
                        {hash && <code>{hash.slice(0, 8)}</code>}
                      </div>
                    </div>
                    <button
                      className="btn btn-primary"
                      data-testid={`rollback-switch-${v.version}`}
                      onClick={() => (same ? onSwitch(v.version) : setPending(v))}
                    >
                      Byt till v{v.version}
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </Dialog>
      {pending && open && (
        <ConfirmDialog
          open
          width={460}
          title={`Byt till v${pending.version}?`}
          message={`${formatHash(pending) ? 'Versionen har ett annat databasformat.' : 'Databasformatet är okänt.'} v${pending.version} kanske inte kan läsa din säkerhetskopia korrekt. Dina turneringar ligger kvar här.`}
          confirmLabel="Byt ändå"
          onCancel={() => setPending(null)}
          onConfirm={() => {
            setPending(null)
            onSwitch(pending.version)
          }}
        />
      )}
    </>
  )
}
