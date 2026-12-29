import { expect, test } from '@playwright/test'
import { resultOptions, searchResultsRoute } from './fixtures.js'

const searchRoute = '**/library/listen-later?**'

test('successive title searches announce the same count again, then no matches', async ({
  page,
}) => {
  await searchResultsRoute(page, [{ id: 'one' }, { id: 'two' }])
  await page.goto('/library/listen-later')
  const title = page.getByLabel('Song or album title', { exact: true })
  const status = page.locator('#search-announcement')
  await expect(status).toHaveText('')

  for (const query of ['Never', 'Never gonna']) {
    const { promise: held, resolve: release } = Promise.withResolvers<void>()
    await page.route(
      searchRoute,
      async (route) => {
        await held
        await route.fallback()
      },
      { times: 1 }
    )
    const requested = page.waitForRequest(searchRoute)
    await title.fill(query)
    await requested
    await expect(status).toHaveText('Searching for music…')
    release()
    await expect(status).toHaveText('2 results found.')
    await expect(resultOptions(page)).toHaveCount(2)
    await expect(title).toBeFocused()
  }

  await searchResultsRoute(page, [])
  await title.fill('No matches')
  await expect(status).toHaveText('No results found.')
  await expect(resultOptions(page)).toHaveCount(0)
  await expect(title).toBeFocused()
  await title.clear()
  await expect(status).toHaveText('')
})

test('a failed artist search is distinct from no matches and can be retried', async ({ page }) => {
  await searchResultsRoute(page, [{ id: 'retry' }])
  await page.route(searchRoute, (route) => route.fulfill({ status: 503 }), { times: 1 })
  await page.goto('/library/listen-later')
  const artist = page.getByLabel('Artist name', { exact: true })
  const status = page.locator('#search-announcement')
  await artist.fill('Rick Astley')
  await expect(status).toHaveText('Search failed. Try again.')
  await expect(artist).toBeFocused()

  await artist.clear()
  await expect(status).toHaveText('')
  await artist.fill('Rick Astley')
  await expect(status).toHaveText('1 result found.')
  await expect(artist).toBeFocused()
})

test('a superseded search cannot announce a late failure over a newer result', async ({ page }) => {
  await searchResultsRoute(page, [{ id: 'new' }])
  const { promise: held, resolve: release } = Promise.withResolvers<void>()
  const { promise: handled, resolve: completed } = Promise.withResolvers<void>()
  await page.route(
    (url) => url.searchParams.get('q') === 'Old',
    async (route) => {
      await held
      await route.fulfill({ status: 503 })
      completed()
    }
  )
  await page.goto('/library/listen-later')
  const title = page.getByLabel('Song or album title', { exact: true })
  const status = page.locator('#search-announcement')
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'))
  const started = page.waitForRequest(searchRoute)
  await title.fill('Old')
  await page.clock.runFor(300)
  const old = await started
  const cancelled = page.waitForEvent('requestfailed', (request) => request === old)
  await title.fill('New')
  await cancelled
  await expect(status).toHaveText('Searching for music…')
  await page.clock.runFor(300)
  await expect(status).toHaveText('1 result found.')
  release()
  await handled
  await expect(status).toHaveText('1 result found.')
  await expect(title).toBeFocused()
})
