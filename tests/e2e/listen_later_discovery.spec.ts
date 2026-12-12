import { expect, test } from '@playwright/test'
import {
  discoveryAlbum,
  heldRoute,
  openSearch,
  searchResults,
  searchResultsRoute,
  seedListenLaterItems,
  SPOTIFY_URL,
} from './fixtures.js'
import {
  add,
  artist,
  confirmation,
  path,
  samples,
  spotifyLinkResponse,
  title,
  searchType,
  view,
} from './discovery_fixtures.js'

const discoveryResponse = { json: { serializedItems: [discoveryAlbum] } }

test.use({ serviceWorkers: 'block' })

test('desktop retains both drafts, anchors Discovery results, and reveals the saved local row', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1320, height: 1080 })
  const queries: URLSearchParams[] = []
  await page.route(
    (url) => url.pathname === path && url.searchParams.has('type'),
    (route) => {
      const query = new URL(route.request().url()).searchParams
      queries.push(query)
      return route.fulfill(
        query.get('type') === 'album' ? discoveryResponse : { json: { serializedItems: [] } }
      )
    }
  )
  const resolveLinks = await heldRoute(page, (url) => url.pathname === '/api/links')
  await page.goto(path)
  await seedListenLaterItems(page, samples)
  const url = page.getByLabel('Music link URL')
  await url.fill(SPOTIFY_URL)
  const searchMethod = page.getByRole('button', { name: 'Search title or artist', exact: true })
  await searchMethod.press('Enter')
  await expect(searchMethod).toBeFocused()
  await expect(url).toHaveCount(0)
  await expect(searchType(page)).toHaveValue('track')
  await expect(searchType(page).locator('option')).toHaveText(['Tracks', 'Albums'])
  await searchType(page).selectOption('album')
  expect(queries).toHaveLength(0)

  const titleColumn = page.getByRole('columnheader', { name: 'Title' })
  await titleColumn.getByRole('button').click()
  await expect(titleColumn).toHaveAttribute('aria-sort', 'ascending')
  const table = page.getByRole('table')
  const before = await table.boundingBox()
  const columnBefore = await titleColumn.boundingBox()

  await title(page).fill('Discovery')
  await artist(page).fill('Daft Punk')
  const panel = searchResults(page)
  await expect(panel).toContainText('1 album')
  await expect(panel.getByText('Daft Punk · 2001-03-12', { exact: true })).toBeVisible()
  await expect(add(page)).toHaveAccessibleName(/^Add\s*: Discovery by Daft Punk, 2001-03-12$/)
  expect(queries.at(-1)?.toString()).toBe('type=album&q=Discovery&artist=Daft+Punk')
  const fields = [(await title(page).boundingBox())!, (await artist(page).boundingBox())!]
  const resultsBox = (await panel.boundingBox())!
  expect(resultsBox.y).toBeGreaterThanOrEqual(fields[1].y + fields[1].height)
  expect(resultsBox.x).toBe(fields[0].x)
  expect(resultsBox.x + resultsBox.width).toBeCloseTo(fields[1].x + fields[1].width)
  expect(await table.boundingBox()).toEqual(before)
  expect(await titleColumn.boundingBox()).toEqual(columnBefore)

  await searchType(page).selectOption('track')
  await expect(panel).toContainText('No results found')
  await expect(title(page)).toHaveValue('Discovery')
  await expect(artist(page)).toHaveValue('Daft Punk')
  await searchType(page).selectOption('album')
  await page.getByRole('button', { name: 'Paste link', exact: true }).click()
  await expect(url).toHaveValue(SPOTIFY_URL)
  await expect(title(page)).toHaveCount(0)
  await openSearch(page)
  await expect(searchType(page)).toHaveValue('album')
  await expect(artist(page)).toHaveValue('Daft Punk')

  await add(page).click()
  await expect(confirmation(page)).toHaveCount(1)
  await expect(view(page)).toBeFocused()
  await view(page).press('Escape')
  await expect(artist(page)).toBeFocused()
  await expect(panel).toHaveCount(0)
  await page.getByRole('button', { name: 'Show results', exact: true }).click()
  await expect(title(page)).toHaveValue('Discovery')
  await view(page).click()
  const row = page.getByRole('row').filter({ hasText: 'Discovery' })
  await expect(row).toBeFocused()
  await expect(row).toBeInViewport()
  await expect(page.getByText('Page 2 of 2')).toBeVisible()
  await expect(titleColumn).toHaveAttribute('aria-sort', 'ascending')
  const localRowId = await row.getAttribute('id')
  expect(localRowId).not.toBe(`item-${discoveryAlbum.id}`)
  resolveLinks(spotifyLinkResponse)
  await expect(row.getByRole('link', { name: 'Spotify' })).toBeVisible()
  await expect(row).toBeFocused()
  await page.reload()
  await page.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(row).toHaveAttribute('id', localRowId!)
  await expect(row.getByRole('link', { name: 'Spotify' })).toBeVisible()
})

test('changing type after Escape searches again and renders albums with no date', async ({
  page,
}) => {
  const undated = { ...discoveryAlbum, releaseDate: undefined }
  await page.route(
    (url) => url.pathname === path && url.searchParams.has('type'),
    (route) =>
      route.fulfill({
        json: {
          serializedItems:
            new URL(route.request().url()).searchParams.get('type') === 'album' ? [undated] : [],
        },
      })
  )
  await page.goto(path)
  await openSearch(page)
  await title(page).fill('Discovery')
  await expect(searchResults(page)).toContainText('No results found')
  await title(page).press('Escape')
  await expect(searchResults(page)).toHaveCount(0)
  await searchType(page).selectOption('album')
  await expect(add(page)).toBeEnabled()
  await expect(searchResults(page).getByText('Daft Punk', { exact: true })).toBeVisible()
  await expect(title(page)).toHaveValue('Discovery')
})

test('partial album dates keep only the month or year supplied', async ({ page }) => {
  await searchResultsRoute(
    page,
    ['2001-03', '2001'].map((releaseDate) => ({
      ...discoveryAlbum,
      id: `edition-${releaseDate}`,
      releaseDate,
    }))
  )
  await page.goto(path)
  await openSearch(page)
  await searchType(page).selectOption('album')
  await title(page).fill('Discovery')
  for (const date of ['2001-03', '2001']) {
    await expect(
      searchResults(page).getByText(`Daft Punk · ${date}`, { exact: true })
    ).toBeVisible()
  }
})

test('a stale response cannot replace newer results or reopen a dismissed search', async ({
  page,
}) => {
  let attempts = 0
  await page.route(
    (url) => url.pathname === path && url.searchParams.has('type'),
    (route) => {
      const query = new URL(route.request().url()).searchParams
      if (!query.has('artist')) return route.fulfill({ json: { serializedItems: [] } })
      return route.fulfill(++attempts === 1 ? { status: 503 } : discoveryResponse)
    }
  )
  const response = {
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(discoveryResponse.json),
  }
  const releaseStale = await heldRoute(page, (url) => url.searchParams.get('q') === 'Dis')
  const matchesDismissed = (url: URL) => url.searchParams.get('artist') === 'Daft Punk'
  const releaseDismissed = await heldRoute(page, matchesDismissed)
  await page.goto(path)
  await openSearch(page)
  await searchType(page).selectOption('album')

  const stale = page.waitForRequest(
    (request) => new URL(request.url()).searchParams.get('q') === 'Dis'
  )
  await title(page).fill('Dis')
  const staleRequest = await stale
  await expect(searchResults(page)).toContainText('Searching…')
  const cancelledStale = page.waitForEvent('requestfailed', {
    predicate: (request) => request === staleRequest,
  })
  await title(page).fill('Discovery')
  await cancelledStale
  await expect(searchResults(page)).toContainText('No results found')
  releaseStale(response)
  await expect(add(page)).toHaveCount(0)

  const waiting = page.waitForRequest(
    (request) => new URL(request.url()).searchParams.get('artist') === 'Daft Punk'
  )
  await artist(page).fill('Daft Punk')
  const dismissedRequest = await waiting
  const cancelledDismissed = page.waitForEvent('requestfailed', {
    predicate: (request) => request === dismissedRequest,
  })
  await artist(page).press('Escape')
  await cancelledDismissed
  releaseDismissed(response)
  await page.unroute(matchesDismissed)
  await expect(searchResults(page)).toHaveCount(0)
  await expect(artist(page)).toBeFocused()
  await expect(artist(page)).toHaveValue('Daft Punk')
  await page.getByRole('button', { name: 'Show results', exact: true }).click()
  await expect(searchResults(page)).toContainText('Search failed.')
  await searchResults(page).getByRole('button', { name: 'Retry search' }).click()
  await expect(add(page)).toBeVisible()
  await expect(title(page)).toHaveValue('Discovery')
  await expect(artist(page)).toHaveValue('Daft Punk')
})
