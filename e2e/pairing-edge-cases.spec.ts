import {
  apiClient,
  createTournament,
  type PlayerInput,
  pairRound,
  setResultsFromScript,
  waitForApi,
} from './api-helpers'
import { expect, test } from './fixtures'
import { BERGER_3P, BERGER_5P, MONRAD_COLOR, NS_COLOR } from './pairing-edge-cases-snapshots'

function findByeRecipient(round: any): string | null {
  for (const g of round.games) {
    if (!g.whitePlayer) return g.blackPlayer?.name ?? null
    if (!g.blackPlayer) return g.whitePlayer?.name ?? null
  }
  return null
}

test.describe('Pairing edge cases', () => {
  test('Berger 3-player round-robin', async ({ page }) => {
    await page.goto('/')
    await waitForApi(page)
    const $ = apiClient(page)
    const players: PlayerInput[] = [
      { lastName: 'Alfa', firstName: 'A', ratingI: 2000 },
      { lastName: 'Beta', firstName: 'B', ratingI: 1900 },
      { lastName: 'Gamma', firstName: 'C', ratingI: 1800 },
    ]

    const { tid } = await createTournament(
      $,
      {
        name: 'Berger-3p',
        pairingSystem: 'Berger',
        nrOfRounds: 3,
      },
      players,
    )

    // Berger pairs all rounds at once
    await $.post(`/api/tournaments/${tid}/pair?confirm=true`)
    const allRounds = await $.get(`/api/tournaments/${tid}/rounds`)

    const snapshot = allRounds.map((r: any) => ({
      roundNr: r.roundNr,
      pairings: r.games.map((g: any) => ({
        boardNr: g.boardNr,
        white: g.whitePlayer?.name ?? '(bye)',
        black: g.blackPlayer?.name ?? '(bye)',
      })),
      byeRecipient: findByeRecipient(r),
    }))

    expect(snapshot).toEqual(BERGER_3P)
  })

  test('Berger 5-player round-robin', async ({ page }) => {
    await page.goto('/')
    await waitForApi(page)
    const $ = apiClient(page)
    const players: PlayerInput[] = [
      { lastName: 'Alfa', firstName: 'A', ratingI: 2200 },
      { lastName: 'Beta', firstName: 'B', ratingI: 2100 },
      { lastName: 'Gamma', firstName: 'C', ratingI: 2000 },
      { lastName: 'Delta', firstName: 'D', ratingI: 1900 },
      { lastName: 'Epsilon', firstName: 'E', ratingI: 1800 },
    ]

    const { tid } = await createTournament(
      $,
      {
        name: 'Berger-5p',
        pairingSystem: 'Berger',
        nrOfRounds: 5,
      },
      players,
    )

    await $.post(`/api/tournaments/${tid}/pair?confirm=true`)
    const allRounds = await $.get(`/api/tournaments/${tid}/rounds`)

    const snapshot = allRounds.map((r: any) => ({
      roundNr: r.roundNr,
      pairings: r.games.map((g: any) => ({
        boardNr: g.boardNr,
        white: g.whitePlayer?.name ?? '(bye)',
        black: g.blackPlayer?.name ?? '(bye)',
      })),
      byeRecipient: findByeRecipient(r),
    }))

    expect(snapshot).toEqual(BERGER_5P)
  })

  test('Monrad color balance', async ({ page }) => {
    await page.goto('/')
    await waitForApi(page)
    const $ = apiClient(page)
    const players: PlayerInput[] = [
      { lastName: 'Alfa', firstName: 'A', ratingI: 2200 },
      { lastName: 'Beta', firstName: 'B', ratingI: 2100 },
      { lastName: 'Gamma', firstName: 'C', ratingI: 2000 },
      { lastName: 'Delta', firstName: 'D', ratingI: 1900 },
      { lastName: 'Epsilon', firstName: 'E', ratingI: 1800 },
      { lastName: 'Zeta', firstName: 'F', ratingI: 1700 },
      { lastName: 'Eta', firstName: 'G', ratingI: 1600 },
      { lastName: 'Theta', firstName: 'H', ratingI: 1500 },
    ]

    const { tid } = await createTournament(
      $,
      {
        name: 'Monrad-color-balance',
        pairingSystem: 'Monrad',
        nrOfRounds: 7,
      },
      players,
    )

    const script: Record<number, Record<number, string>> = {
      1: { 1: 'WHITE_WIN', 2: 'BLACK_WIN', 3: 'DRAW', 4: 'WHITE_WIN' },
      2: { 1: 'BLACK_WIN', 2: 'WHITE_WIN', 3: 'BLACK_WIN', 4: 'DRAW' },
      3: { 1: 'WHITE_WIN', 2: 'DRAW', 3: 'WHITE_WIN', 4: 'BLACK_WIN' },
      4: { 1: 'DRAW', 2: 'BLACK_WIN', 3: 'WHITE_WIN', 4: 'WHITE_WIN' },
      5: { 1: 'BLACK_WIN', 2: 'WHITE_WIN', 3: 'DRAW', 4: 'BLACK_WIN' },
      6: { 1: 'WHITE_WIN', 2: 'BLACK_WIN', 3: 'BLACK_WIN', 4: 'DRAW' },
      7: { 1: 'DRAW', 2: 'WHITE_WIN', 3: 'WHITE_WIN', 4: 'BLACK_WIN' },
    }

    for (let r = 1; r <= 7; r++) {
      const round = await pairRound($, tid)
      expect(round.roundNr).toBe(r)
      await setResultsFromScript($, tid, r, round.games, script[r])
    }

    // Count whites/blacks per player across all rounds
    const allRounds = await $.get(`/api/tournaments/${tid}/rounds`)
    const colorCounts: Record<string, { whites: number; blacks: number }> = {}

    for (const r of allRounds) {
      for (const g of r.games) {
        if (!g.whitePlayer || !g.blackPlayer) continue
        const wn = g.whitePlayer.name
        const bn = g.blackPlayer.name
        if (!colorCounts[wn]) colorCounts[wn] = { whites: 0, blacks: 0 }
        if (!colorCounts[bn]) colorCounts[bn] = { whites: 0, blacks: 0 }
        colorCounts[wn].whites++
        colorCounts[bn].blacks++
      }
    }

    const snapshot = Object.entries(colorCounts)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, counts]) => ({ name, whites: counts.whites, blacks: counts.blacks }))

    // Structural assert: |whites - blacks| <= 1
    for (const { name, whites, blacks } of snapshot) {
      expect(
        Math.abs(whites - blacks),
        `Color imbalance for ${name}: ${whites}W ${blacks}B`,
      ).toBeLessThanOrEqual(1)
    }
    expect(snapshot).toEqual(MONRAD_COLOR)
  })

  test('NordicSchweizer color balance', async ({ page }) => {
    await page.goto('/')
    await waitForApi(page)
    const $ = apiClient(page)
    const players: PlayerInput[] = [
      { lastName: 'Alfa', firstName: 'A', ratingI: 2200 },
      { lastName: 'Beta', firstName: 'B', ratingI: 2100 },
      { lastName: 'Gamma', firstName: 'C', ratingI: 2000 },
      { lastName: 'Delta', firstName: 'D', ratingI: 1900 },
      { lastName: 'Epsilon', firstName: 'E', ratingI: 1800 },
      { lastName: 'Zeta', firstName: 'F', ratingI: 1700 },
      { lastName: 'Eta', firstName: 'G', ratingI: 1600 },
      { lastName: 'Theta', firstName: 'H', ratingI: 1500 },
    ]

    const { tid } = await createTournament(
      $,
      {
        name: 'NS-color-balance',
        pairingSystem: 'Nordisk Schweizer',
        nrOfRounds: 7,
      },
      players,
    )

    const script: Record<number, Record<number, string>> = {
      1: { 1: 'WHITE_WIN', 2: 'BLACK_WIN', 3: 'DRAW', 4: 'WHITE_WIN' },
      2: { 1: 'BLACK_WIN', 2: 'WHITE_WIN', 3: 'BLACK_WIN', 4: 'DRAW' },
      3: { 1: 'WHITE_WIN', 2: 'DRAW', 3: 'WHITE_WIN', 4: 'BLACK_WIN' },
      4: { 1: 'DRAW', 2: 'BLACK_WIN', 3: 'WHITE_WIN', 4: 'WHITE_WIN' },
      5: { 1: 'BLACK_WIN', 2: 'WHITE_WIN', 3: 'DRAW', 4: 'BLACK_WIN' },
      6: { 1: 'WHITE_WIN', 2: 'BLACK_WIN', 3: 'BLACK_WIN', 4: 'DRAW' },
      7: { 1: 'DRAW', 2: 'WHITE_WIN', 3: 'WHITE_WIN', 4: 'BLACK_WIN' },
    }

    for (let r = 1; r <= 7; r++) {
      const round = await pairRound($, tid)
      expect(round.roundNr).toBe(r)
      await setResultsFromScript($, tid, r, round.games, script[r])
    }

    const allRounds = await $.get(`/api/tournaments/${tid}/rounds`)
    const colorCounts: Record<string, { whites: number; blacks: number }> = {}

    for (const r of allRounds) {
      for (const g of r.games) {
        if (!g.whitePlayer || !g.blackPlayer) continue
        const wn = g.whitePlayer.name
        const bn = g.blackPlayer.name
        if (!colorCounts[wn]) colorCounts[wn] = { whites: 0, blacks: 0 }
        if (!colorCounts[bn]) colorCounts[bn] = { whites: 0, blacks: 0 }
        colorCounts[wn].whites++
        colorCounts[bn].blacks++
      }
    }

    const snapshot = Object.entries(colorCounts)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, counts]) => ({ name, whites: counts.whites, blacks: counts.blacks }))

    for (const { name, whites, blacks } of snapshot) {
      expect(
        Math.abs(whites - blacks),
        `Color imbalance for ${name}: ${whites}W ${blacks}B`,
      ).toBeLessThanOrEqual(1)
    }
    expect(snapshot).toEqual(NS_COLOR)
  })
})

test('round guidance and explicit confirmation of a single rematch', async ({ page }) => {
  await page.goto('/')
  await waitForApi(page)
  const $ = apiClient(page)
  const { tid } = await createTournament(
    $,
    { name: 'Romelanda', group: 'B', pairingSystem: 'Nordisk Schweizer', nrOfRounds: 9 },
    Array.from({ length: 6 }, (_, i) => ({
      firstName: 'Test',
      lastName: String(i + 1),
      ratingI: 1800 - 50 * i,
    })),
  )
  await page.reload()
  await page
    .getByTestId('tournament-selector')
    .locator('select')
    .first()
    .selectOption({ label: 'Romelanda' })
  const menu = page.getByTestId('menu-bar')
  const guide = page.getByRole('button', { name: 'Max 5 ronder utan returmöten' })
  await guide.click()
  await expect(guide).toHaveText('Max 5 ronder')
  await expect(page.getByText('Högst 5 ronder')).toHaveCount(2)
  await expect(page.getByRole('radio', { name: /Nordisk Schweizer/ })).toBeChecked()
  await page.keyboard.press('Escape')
  await menu.getByRole('button', { name: 'Spelare', exact: true }).click()
  await page.getByTestId('menu-dropdown').getByText('Turneringsspelare', { exact: true }).click()
  const dialog = page.getByTestId('dialog-overlay')
  const badge = dialog.getByRole('button', { name: 'Max 5 ronder utan returmöten' })
  const tournament = () => $.get(`/api/tournaments/${tid}`)
  await expect(badge).toHaveClass(/warning/)
  await badge.click()
  await dialog.getByRole('radio', { name: /Berger/ }).check()
  await dialog.getByText('Spara 5 ronder').click()
  await expect(dialog.getByRole('group', { name: 'Lottningssystem' })).toBeHidden()
  await expect(badge).not.toHaveClass(/warning/)
  expect(await tournament()).toMatchObject({
    pairingSystem: 'Berger',
    nrOfRounds: 5,
    roundsPlayed: 0,
  })
  for (const system of ['Monrad', 'Nordisk Schweizer']) {
    await badge.click()
    await dialog.getByRole('radio', { name: new RegExp(system) }).check()
    await dialog.getByText('Spara 5 ronder').click()
    await expect(dialog.getByRole('group', { name: 'Lottningssystem' })).toBeHidden()
    expect(await tournament()).toMatchObject({ pairingSystem: system, nrOfRounds: 5 })
  }
  await badge.click()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  for (let i = 1; i <= 3; i++) {
    const round = await pairRound($, tid)
    await setResultsFromScript($, tid, i, round.games, { 1: 'DRAW', 2: 'DRAW', 3: 'DRAW' })
  }
  await expect(guide).toHaveCount(0)
  async function tryPair() {
    await menu.getByRole('button', { name: 'Lotta', exact: true }).click()
    await menu.getByText('Lotta nästa rond').click()
    await expect(page.getByTestId('pair-error')).toContainText('1 returmöte')
  }
  await tryPair()
  await dialog.getByText('Avbryt').click()
  await tryPair()
  await dialog.getByText('Använd förslaget').click()
  const rounds = () => $.get(`/api/tournaments/${tid}/rounds`)
  expect(await rounds()).toHaveLength(3)
  await dialog.getByText('Bekräfta lottning').click()
  await expect.poll(rounds).toHaveLength(4)
})
