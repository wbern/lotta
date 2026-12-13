// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RollbackDialog } from './RollbackDialog'

function renderDialog(props: Partial<React.ComponentProps<typeof RollbackDialog>> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <RollbackDialog open onClose={() => {}} onSwitch={() => {}} {...props} />
    </QueryClientProvider>,
  )
}

describe('RollbackDialog', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    globalThis.fetch = vi.fn()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    cleanup()
  })

  it('shows an empty-state message when no versions are available', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      new Response(JSON.stringify({ versions: [] }), { status: 200 }),
    )
    renderDialog()
    expect(await screen.findByTestId('rollback-empty')).toBeDefined()
  })

  it('renders a row per available version with the version string', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          versions: [
            { version: '1.2.0', date: '2026-03-01', hash: 'abc' },
            { version: '1.1.0', date: '2026-02-01', hash: 'def' },
          ],
        }),
        { status: 200 },
      ),
    )
    renderDialog()
    expect(await screen.findByTestId('rollback-version-1.2.0')).toBeDefined()
    expect(screen.getByTestId('rollback-version-1.1.0')).toBeDefined()
  })

  it('renders a warning that explains the per-version DB isolation and the backup-and-import path', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      new Response(JSON.stringify({ versions: [{ version: '1.0.0', date: null, hash: null }] }), {
        status: 200,
      }),
    )
    renderDialog()
    const warning = await screen.findByTestId('rollback-warning')
    expect(warning).toBeDefined()
    // The older version runs against its own IDB, so the warning should tell
    // the user their current data is untouched but also invisible from there.
    expect(warning.textContent).toMatch(/egen databas/i)
    // And point them at the backup → import escape hatch if they want to
    // bring data across, with a caveat even for matching schemas.
    expect(warning.textContent).toMatch(/säkerhetskopia/i)
    expect(warning.textContent).toMatch(/importera/i)
    expect(warning.textContent).toMatch(/tolka uppgifter annorlunda/i)
    expect(warning.textContent).toContain(__SCHEMA_HASH__.slice(0, 8))
  })

  it('switches directly when the full schema hashes match', async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      Response.json({ versions: [{ version: '1.2.0', hash: 'abc', schemaHash: __SCHEMA_HASH__ }] }),
    )
    const onSwitch = vi.fn()
    renderDialog({ onSwitch })
    const row = await screen.findByTestId('rollback-version-1.2.0')
    expect(row.textContent).toContain('Samma format')
    expect(row.textContent).toContain(__SCHEMA_HASH__.slice(0, 8))
    fireEvent.click(screen.getByTestId('rollback-switch-1.2.0'))
    expect(onSwitch).toHaveBeenCalledWith('1.2.0')
  })

  it.each([
    [undefined, 'Okänt format'],
    ['broken', 'Okänt format'],
    [__SCHEMA_HASH__.slice(0, 8) + '0'.repeat(56), 'Annat format'],
  ])('asks before switching to schema %s and lets the user cancel', async (schemaHash, label) => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      Response.json({ versions: [{ version: '1.0.0', hash: __SCHEMA_HASH__, schemaHash }] }),
    )
    const onSwitch = vi.fn()
    const onClose = vi.fn()
    renderDialog({ onSwitch, onClose })
    const row = await screen.findByTestId('rollback-version-1.0.0')
    expect(row.textContent).toContain(label)
    const button = screen.getByTestId('rollback-switch-1.0.0')
    fireEvent.click(button)
    expect(onSwitch).not.toHaveBeenCalled()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.queryByText('Byt ändå')).toBeNull()
    fireEvent.click(button)
    fireEvent.click(screen.getByText('Byt ändå'))
    expect(onSwitch).toHaveBeenCalledExactlyOnceWith('1.0.0')
  })
})
