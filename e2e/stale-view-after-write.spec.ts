/**
 * ADR-0007 acceptance spec — "stale view after a write".
 *
 * Each case makes one write through the real UI and, WITHOUT reloading, checks
 * that every other view showing that data is up to date. Before ADR-0007 each
 * writer invalidated the query keys it thought of and missed a reader, so these
 * views kept showing the old data until an unrelated write or a reload. The
 * reader under test is kept mounted (or revisited within the 5 s staleTime) so
 * nothing but a data-changed refresh can update it.
 */

import type { Page } from '@playwright/test'
import {
  apiClient,
  createTournament,
  ensureClubs,
  type PlayerInput,
  pairRound,
  waitForApi,
} from './api-helpers'
import { expect, test } from './fixtures'
import { selectTournament } from './helpers'

const PLAYERS: PlayerInput[] = [
  { lastName: 'Svensson', firstName: 'Anna', ratingI: 1800 },
  { lastName: 'Johansson', firstName: 'Erik', ratingI: 1750 },
  { lastName: 'Nilsson', firstName: 'Karl', ratingI: 1700 },
  { lastName: 'Lindberg', firstName: 'Maria', ratingI: 1650 },
]

async function setup(
  page: Page,
  opts: { name: string; chess4?: boolean; clubs?: { name: string; chess4Members?: number }[] },
) {
  await page.goto('/')
  await waitForApi(page)
  const $ = apiClient(page)
  const clubIds = opts.clubs ? await ensureClubs($, opts.clubs) : []
  const players = PLAYERS.map((p, i) =>
    clubIds.length > 0 ? { ...p, clubIndex: clubIds[i % clubIds.length] } : p,
  )
  const { tid, addedPlayers } = await createTournament(
    $,
    {
      name: opts.name,
      pairingSystem: 'Monrad',
      nrOfRounds: 3,
      chess4: opts.chess4,
      pointsPerGame: opts.chess4 ? 4 : 1,
    },
    players,
  )
  const round = await pairRound($, tid)
  await page.reload()
  await waitForApi(page)
  await selectTournament(page, opts.name)
  return { tid, $, round, addedPlayers }
}

async function openTab(page: Page, label: string) {
  await page.getByTestId('tab-headers').getByText(label, { exact: true }).click()
}

async function openTournamentPlayers(page: Page) {
  await page.getByTestId('menu-bar').getByRole('button', { name: 'Spelare' }).click()
  await page
    .getByTestId('menu-dropdown')
    .getByRole('button', { name: 'Turneringsspelare', exact: true })
    .click()
  const dialog = page.getByTestId('dialog-overlay')
  await expect(dialog).toBeVisible()
  return dialog
}

async function closeDialog(page: Page) {
  const dialog = page.getByTestId('dialog-overlay')
  await dialog.getByRole('button', { name: 'Stäng' }).click()
  await expect(dialog).not.toBeVisible()
}

const table = (page: Page) => page.getByTestId('tab-content').getByTestId('data-table')

test('renaming a club refreshes Ställning, Alfabetisk lottning and the player dialog', async ({
  page,
}) => {
  await setup(page, { name: 'Klubbyte', clubs: [{ name: 'SK Gamla' }] })
  await openTab(page, 'Ställning')
  await expect(table(page)).toContainText('SK Gamla')

  const dialog = await openTournamentPlayers(page)
  await dialog.getByTestId('data-table').locator('tbody tr').first().click()
  await dialog.getByRole('button', { name: 'Editera', exact: true }).click()
  page.once('dialog', (d) => d.accept('SK Nya'))
  await dialog.getByTestId('club-rename').click()
  await expect(dialog.getByTestId('club-select')).toContainText('SK Nya')
  await closeDialog(page)

  await expect(table(page)).toContainText('SK Nya')
  await expect(table(page)).not.toContainText('SK Gamla')

  await openTab(page, 'Alfabetisk lottning')
  await expect(table(page)).toContainText('SK Nya')
  await expect(table(page)).not.toContainText('SK Gamla')

  const reopened = await openTournamentPlayers(page)
  await expect(reopened.getByTestId('data-table')).toContainText('SK Nya')
  await expect(reopened.getByTestId('data-table')).not.toContainText('SK Gamla')
})

test('switching Namnvisning reorders names in Lottning and Ställning', async ({ page }) => {
  await setup(page, { name: 'Namnvisning' })
  await expect(table(page)).toContainText('Anna Svensson')

  await page.getByTestId('menu-bar').getByRole('button', { name: 'Inställningar' }).click()
  await page.getByTestId('menu-dropdown').getByText('Inställningar').click()
  const dialog = page.getByTestId('dialog-overlay')
  await dialog.getByTestId('name-presentation-select').selectOption('LAST_FIRST')
  await dialog.getByRole('button', { name: 'OK' }).click()
  await expect(dialog).not.toBeVisible()

  await expect(table(page)).toContainText('Svensson Anna')
  await openTab(page, 'Ställning')
  await expect(table(page)).toContainText('Svensson Anna')
})

test('deleting every board of the only round clears the round from the status bar and unblocks player removal', async ({
  page,
}) => {
  await setup(page, { name: 'Tomma ronden' })
  await expect(page.getByTestId('status-bar')).toContainText('Rond 1/3')

  // Select both boards (shift-click), then Lotta → Ta bort bord.
  await page.locator('tr[data-board-nr="1"]').first().locator('td').first().click()
  await page
    .locator('tr[data-board-nr="2"]')
    .first()
    .locator('td')
    .first()
    .click({
      modifiers: ['Shift'],
    })
  await expect(page.locator('tr[data-board-nr].selected')).toHaveCount(2)
  page.once('dialog', (d) => d.accept())
  await page.getByTestId('menu-bar').getByRole('button', { name: 'Lotta', exact: true }).click()
  await page.getByTestId('menu-dropdown').getByText('Ta bort bord').click()
  await expect(page.locator('tr[data-board-nr]')).toHaveCount(0)

  await expect(page.getByTestId('status-bar')).not.toContainText('Rond 1/3')

  const dialog = await openTournamentPlayers(page)
  await dialog.getByTestId('data-table').locator('tbody tr').first().click()
  await expect(dialog.getByTestId('remove-player')).toBeEnabled()
})

test('swapping colours can preserve player points or clear them from Ställning', async ({
  page,
}) => {
  const { tid, $, round } = await setup(page, { name: 'Färgbyte' })
  const board1 = round.games.find((g: { boardNr: number }) => g.boardNr === 1)
  const white = board1.whitePlayer
  const black = board1.blackPlayer
  const resultPath = `/api/tournaments/${tid}/rounds/1/games/1/result`
  await $.put(resultPath, { resultType: 'WHITE_WIN_WO' })
  await page.reload()
  await waitForApi(page)
  await selectTournament(page, 'Färgbyte')

  // The selection survives a tab switch, so Ställning stays mounted while the
  // board is edited.
  await page.locator('tr[data-board-nr="1"]').first().locator('td').first().click()
  await openTab(page, 'Ställning')
  const whiteScore = table(page)
    .locator('tbody tr')
    .filter({ hasText: white.name })
    .locator('td.score-cell')
    .first()
  await expect(whiteScore).toHaveText('1')

  const dialog = page.getByTestId('dialog-overlay')
  async function beginSwap() {
    await page.getByTestId('menu-bar').getByRole('button', { name: 'Lotta', exact: true }).click()
    await page.getByTestId('menu-dropdown').getByText('Editera bord').click()
    await dialog.getByRole('button', { name: 'Byt färg' }).click()
    await dialog.getByRole('button', { name: 'Ok' }).click()
  }

  await beginSwap()
  await dialog.getByRole('button', { name: 'Behåll spelarnas poäng' }).click()
  await expect(dialog).not.toBeVisible()
  const afterSwap = await $.get(`/api/tournaments/${tid}/rounds/1`)
  expect(afterSwap.games[0]).toMatchObject({
    whitePlayer: { id: black.id, lotNr: black.lotNr },
    blackPlayer: { id: white.id, lotNr: white.lotNr },
    resultType: 'BLACK_WIN_WO',
    whiteScore: 0,
    blackScore: 1,
  })
  await expect(whiteScore).toHaveText('1')

  await beginSwap()
  await dialog.getByRole('button', { name: 'Nollställ resultatet' }).click()
  await expect(dialog).not.toBeVisible()
  await expect(whiteScore).toHaveText('0')
})

test('changing a Schack4an class size updates Schack4an-ställning', async ({ page }) => {
  await setup(page, {
    name: 'Klasstorlek',
    chess4: true,
    clubs: [
      { name: 'Klass 4A', chess4Members: 20 },
      { name: 'Klass 4B', chess4Members: 20 },
    ],
  })
  await openTab(page, 'Schack4an ställning')
  const row = table(page).locator('tbody tr', { hasText: 'Klass 4A' })
  await expect(row).toContainText('20')

  await openTab(page, 'Schack4an inställningar klasstorlek')
  const input = table(page).locator('tbody tr', { hasText: 'Klass 4A' }).locator('input')
  await input.fill('25')
  await input.press('Enter')

  await openTab(page, 'Schack4an ställning')
  await expect(row.locator('td').nth(3)).toHaveText('25')
})

test('the Alfabetisk lottning print view shows a renamed player while the tab is open', async ({
  page,
}) => {
  const { tid } = await setup(page, { name: 'Utskrift' })
  await openTab(page, 'Alfabetisk lottning')
  const print = page.getByTestId('alphabetical-print')
  await expect(print).toContainText('Anna Svensson')

  const dialog = await openTournamentPlayers(page)
  await dialog.getByTestId('data-table').locator('tbody tr', { hasText: 'Anna' }).click()
  await dialog.getByRole('button', { name: 'Editera', exact: true }).click()
  await dialog.getByTestId('first-name-input').fill('Annika')
  await dialog.getByTestId('update-player').click()
  await expect
    .poll(async () => {
      const players = await apiClient(page).get(`/api/tournaments/${tid}/players`)
      return players.some((p: { firstName: string }) => p.firstName === 'Annika')
    })
    .toBe(true)
  await closeDialog(page)

  await expect(table(page)).toContainText('Annika Svensson')
  await expect(print).toContainText('Annika Svensson')
})

// Refetching every view after every write must not cost the arbiter anything
// at keyboard speed: background refetches keep the old data (no "Laddar..."
// flash), and selection/focus/auto-advance survive the refreshes.
test('rapid keyboard result entry keeps auto-advance and never flashes a loading state', async ({
  page,
}) => {
  await page.goto('/')
  await waitForApi(page)
  const $ = apiClient(page)
  const players: PlayerInput[] = [
    ...PLAYERS,
    { lastName: 'Ek', firstName: 'Olle', ratingI: 1600 },
    { lastName: 'Ask', firstName: 'Pia', ratingI: 1550 },
    { lastName: 'Lind', firstName: 'Rut', ratingI: 1500 },
    { lastName: 'Alm', firstName: 'Sven', ratingI: 1450 },
  ]
  const { tid } = await createTournament(
    $,
    { name: 'Snabbinmatning', pairingSystem: 'Monrad', nrOfRounds: 3 },
    players,
  )
  await pairRound($, tid)
  await page.reload()
  await waitForApi(page)
  await selectTournament(page, 'Snabbinmatning')
  // Visit Ställning once so its first load (a legitimate "Laddar...") is over.
  await openTab(page, 'Ställning')
  await expect(table(page)).toContainText('Svensson')
  await openTab(page, 'Lottning & resultat')
  await page.evaluate(() => {
    const w = window as unknown as { __sawLoading: boolean }
    w.__sawLoading = false
    new MutationObserver(() => {
      if (document.body.textContent?.includes('Laddar')) w.__sawLoading = true
    }).observe(document.body, { childList: true, subtree: true, characterData: true })
  })

  await page.locator('tr[data-board-nr="1"]').first().locator('td').first().click()
  for (let i = 0; i < 4; i++) await page.keyboard.press('v')

  for (const board of [1, 2, 3, 4]) {
    await expect(page.getByTestId(`result-dropdown-${board}`)).toContainText('1-0')
  }
  await expect(page.locator('tr[data-board-nr="4"]')).toHaveClass(/selected/)
  await expect(page.locator('tr[data-board-nr="4"]')).toBeFocused()

  await openTab(page, 'Ställning')
  // Four winners on 1 point, four losers on 0 (points are the last column).
  await expect(table(page).locator('tbody tr td:last-child', { hasText: /^1$/ })).toHaveCount(4)
  expect(
    await page.evaluate(() => (window as unknown as { __sawLoading: boolean }).__sawLoading),
  ).toBe(false)
})
