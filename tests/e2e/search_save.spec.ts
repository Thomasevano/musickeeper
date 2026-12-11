import { expect, test } from '@playwright/test'
import { DB_CONFIG } from '../../src/infrastructure/storage/listen_later_storage.js'
import {
  discoveryAlbum,
  listenLaterSeed,
  mockMetadataResponse,
  openSearch,
  resultActions,
  searchResultsRoute,
  seedListenLaterItems,
} from './fixtures.js'

async function deleteRow(page: import('@playwright/test').Page, title: string) {
  const row = page.getByRole('row').filter({ hasText: title })
  await row.getByRole('button', { name: /^Open menu/ }).click()
  await page.getByRole('menuitem', { name: /^Delete/ }).click()
  await page.getByRole('button', { name: /^Confirm/ }).click()
}

test.use({ serviceWorkers: 'block' })

test('the save confirmation uses just the title when no artist is credited', async ({ page }) => {
  await searchResultsRoute(page, [{ id: 'uncredited', title: 'Field Recording', artists: [] }])
  await page.route('**/api/links?*', (route) => route.fulfill({ json: { externalLinks: [] } }))
  await page.goto('/library/listen-later')
  await openSearch(page)
  await page.getByLabel('Song or album title').fill('Field Recording')
  await resultActions(page).click()
  await expect(
    page.getByText('Added Field Recording to Listen Later.', { exact: true })
  ).toBeVisible()
})

test('an earlier search save cannot replace links after removing and saving the same result again', async ({
  page,
}) => {
  const recording = { id: '12345678-1234-4234-8234-123456789abc', title: 'Same Recording' }
  const oldLink = {
    platform: 'spotify',
    label: 'Spotify',
    url: 'https://open.spotify.com/track/first',
    category: 'stream',
  }
  const newLink = {
    platform: 'apple-music',
    label: 'Apple Music',
    url: 'https://music.apple.com/us/song/second/123',
    category: 'stream',
  }
  const releaseFirstLookup = Promise.withResolvers<void>()
  const linksEndpoint = '**/api/links?*'
  let lookups = 0
  await page.route(linksEndpoint, async (route) => {
    if (++lookups === 1) {
      await releaseFirstLookup.promise
      return route.fulfill({ json: { externalLinks: [oldLink] } })
    }
    return route.fulfill({
      json: { externalLinks: [newLink] },
      headers: { 'X-App-Version': 'search-save-regression-next-build' },
    })
  })
  await searchResultsRoute(page, [recording])
  await page.goto('/library/listen-later')
  await openSearch(page)
  await page.getByLabel('Song or album title', { exact: true }).fill(recording.title)

  const result = resultActions(page)
  const row = page.getByRole('row').filter({ hasText: recording.title })
  const firstLookup = page.waitForRequest(linksEndpoint)
  await result.click()
  const firstRequest = await firstLookup
  expect(new URL(firstRequest.url()).searchParams.get('mbid')).toBe(recording.id)
  await expect(row.getByText('Fetching links…')).toBeVisible()
  const firstRowId = await row.evaluate((element) => element.id)

  // Reveal the saved row, then delete it from the collection before saving again.
  await expect(result).toHaveAccessibleName(/^View in list/)
  await result.click()
  await expect(row).toBeFocused()
  await deleteRow(page, recording.title)
  await expect(row).toHaveCount(0)
  await page.getByRole('button', { name: 'Show results', exact: true }).click()
  const secondLookup = page.waitForRequest(linksEndpoint)
  await result.click()
  const secondRequest = await secondLookup
  expect(new URL(secondRequest.url()).searchParams.get('mbid')).toBe(recording.id)
  const currentLink = row.getByRole('link', { name: newLink.label })
  await expect(currentLink).toHaveAttribute('href', newLink.url)

  // The reload guard drains both lookups before asking whether to discard the
  // search text. Dismiss that dialog to check the live UI before reloading.
  await page.getByRole('button', { name: 'Reload to update', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Preparing update…', exact: true })).toBeVisible()
  releaseFirstLookup.resolve()
  await page.getByRole('button', { name: 'Keep editing', exact: true }).click()

  await expect(row).toHaveCount(1)
  await expect(currentLink).toHaveAttribute('href', newLink.url)
  await expect(row.getByRole('link', { name: oldLink.label })).toHaveCount(0)
  const secondRowId = await row.evaluate((element) => element.id)
  expect(secondRowId).not.toBe(`item-${recording.id}`)
  expect(firstRowId).not.toBe(`item-${recording.id}`)
  expect(secondRowId).not.toBe(firstRowId)

  await page.reload()
  await expect(row).toHaveAttribute('id', secondRowId)
  await expect(currentLink).toHaveAttribute('href', newLink.url)
  await expect(row.getByRole('link', { name: oldLink.label })).toHaveCount(0)
})

test('keyboard and click saves of a remounted result persist just one row', async ({ page }) => {
  const recording = { id: '12345678-1234-4234-8234-123456789abc', title: 'Same Recording' }
  const other = { id: '12345678-1234-4234-8234-123456789def', title: 'Another Recording' }
  await searchResultsRoute(page, [recording, other])
  await page.route('**/api/links?*', (route) => route.fulfill({ json: { externalLinks: [] } }))
  await page.goto('/library/listen-later')
  await openSearch(page)

  const titleInput = page.getByLabel('Song or album title', { exact: true })
  const result = resultActions(page).filter({ hasText: recording.title })
  const row = page.getByRole('row').filter({ hasText: recording.title })
  const otherRow = page.getByRole('row').filter({ hasText: other.title })
  await titleInput.fill('Recording')
  await expect(result).toBeVisible()

  // Queue app writes behind a real readwrite transaction without changing the
  // application's storage methods. Requests keep the lock alive across inputs.
  const releaseWrites = await page.evaluateHandle(async ({ name, version, storeName }) => {
    const open = indexedDB.open(name, version)
    const opened = Promise.withResolvers<IDBDatabase>()
    open.onsuccess = () => opened.resolve(open.result)
    open.onerror = () => opened.reject(open.error)
    const db = await opened.promise
    const store = db.transaction(storeName, 'readwrite').objectStore(storeName)
    let holding = true
    const keepAlive = () => {
      if (holding) store.count().onsuccess = keepAlive
    }
    keepAlive()

    return async () => {
      // Drain any queued writes before asserting page state or reloading.
      const drained = Promise.withResolvers<void>()
      const read = db.transaction(storeName)
      read.objectStore(storeName).count()
      read.oncomplete = () => drained.resolve()
      read.onabort = () => drained.reject(read.error)
      holding = false
      await drained.promise
      db.close()
    }
  }, DB_CONFIG)

  await titleInput.press('ArrowDown')
  await expect(result).toBeFocused()
  await page.keyboard.press('Enter')
  await titleInput.clear()
  await expect(result).toHaveCount(0)
  await titleInput.fill('Recording')
  await expect(result).toHaveAccessibleName(/^Saving…/)
  await expect(result).toBeDisabled()
  // Dispatch a repeat click even though assistive technology marks this action busy.
  await result.dispatchEvent('click')
  await resultActions(page).filter({ hasText: other.title }).click()
  await expect(row).toHaveCount(0)
  await expect(page.locator('[data-sonner-toast][data-type="success"]')).toHaveCount(0)
  await releaseWrites.evaluate((release) => release())

  await expect(row).toHaveCount(1)
  await expect(otherRow).toHaveCount(1)
  await page.reload()
  await expect(row).toHaveCount(1)
  await expect(otherRow).toHaveCount(1)
})

test('an aborted Discovery save keeps the draft and can be retried', async ({ page }) => {
  await searchResultsRoute(page, [discoveryAlbum])
  let linkLookups = 0
  await page.route('**/api/links?*', (route) => {
    linkLookups += 1
    return route.fulfill({ status: 503 })
  })
  await page.goto('/library/listen-later')
  await openSearch(page)
  await page.locator('#search-type').selectOption('album')
  const title = page.getByLabel('Song or album title', { exact: true })
  await title.fill(discoveryAlbum.title)
  const result = resultActions(page)
  const row = page.getByRole('row').filter({ hasText: discoveryAlbum.title })
  await expect(result).toBeVisible()

  await page.evaluate(() => {
    const add = IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add = function (...args) {
      IDBObjectStore.prototype.add = add
      const request = add.apply(this, args)
      this.transaction.abort()
      return request
    }
  })

  await result.click()
  await expect(page.getByText('Could not add "Discovery" by Daft Punk')).toBeVisible()
  await expect(page.getByRole('row')).toHaveCount(0)
  await expect(page.getByText('Added Discovery by Daft Punk to Listen Later.')).toHaveCount(0)
  await expect(title).toHaveValue(discoveryAlbum.title)
  await expect(page.getByRole('region', { name: 'Search results' })).toContainText('1 album')
  expect(linkLookups).toBe(0)

  await result.click()
  await expect(row).toHaveCount(1)
  await expect(result).toHaveAccessibleName(/^View in list/)
  await expect.poll(() => linkLookups).toBe(1)
  await expect(row.getByText('Fetching links…')).toHaveCount(0)
  await page.reload()
  await expect(row).toHaveCount(1)
})

test.describe('search results - save and reveal', () => {
  test.use({ serviceWorkers: 'allow' })

  test('opens the list instead of deleting one of two copies with the same match', async ({
    page,
  }) => {
    const recording = { id: '12345678-1234-4234-8234-123456789abc', title: 'One', artists: ['U2'] }
    const copies = ['spotify', 'youtube'].map((platform) => ({
      ...listenLaterSeed({ ...recording, id: platform, itemType: 'track' }),
      musicBrainzId: recording.id,
      externalLinks: [
        {
          platform,
          label: platform,
          url: `https://example.com/${platform}`,
          category: 'stream' as const,
        },
      ],
    }))
    await searchResultsRoute(page, [recording])
    await page.goto('/library/listen-later')
    await seedListenLaterItems(page, copies)
    await openSearch(page)
    const search = page.getByLabel('Artist name', { exact: true })
    await search.fill('U2')
    const result = resultActions(page)
    await expect(result).toContainText('View in list')
    await search.press('ArrowDown')
    await expect(result).toBeFocused()
    await result.press('Enter')
    const copy = (platform: string) =>
      page.getByRole('row').filter({
        has: page.getByRole('link', { name: platform, exact: true }),
      })
    await expect(copy('spotify')).toBeFocused()
    await expect(copy('youtube')).toBeVisible()
    await copy('youtube').getByRole('button', { name: 'Open menu' }).click()
    await page.getByRole('menuitem', { name: /^Delete/ }).click()
    await page.getByRole('button', { name: 'Confirm' }).click()
    await expect(copy('youtube')).toHaveCount(0)
    await page.reload()
    await expect(copy('spotify')).toBeVisible()
    await expect(copy('youtube')).toHaveCount(0)
  })

  test('saving from search and removing through the row menu updates the list', async ({
    page,
  }) => {
    await page.route('**/api/links*', (route) => {
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ externalLinks: [] }),
      })
    })

    await page.route('**/library/listen-later*', async (route) => {
      const url = new URL(route.request().url())

      if (!url.searchParams.has('type')) {
        await route.continue()
        return
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ serializedItems: [mockMetadataResponse.musicItem] }),
      })
    })

    await page.goto('/library/listen-later')
    await openSearch(page)
    await page.getByLabel('Artist name', { exact: true }).fill('Rick Astley')

    const searchResult = resultActions(page)
    await searchResult.click()

    await expect(
      page.getByText('Added Never Gonna Give You Up by Rick Astley to Listen Later.')
    ).toBeVisible()

    const itemRow = page.getByRole('row').filter({ hasText: 'Never Gonna Give You Up' })
    await expect(itemRow).toBeVisible()

    await searchResult.click()
    await expect(itemRow).toBeFocused()
    await itemRow.getByRole('button', { name: /^Open menu/ }).click()
    await page.getByRole('menuitem', { name: /^Delete/ }).click()
    await page.getByRole('button', { name: /^Confirm/ }).click()

    await expect(
      page.getByText('"Never Gonna Give You Up" by Rick Astley removed from your list')
    ).toBeVisible()
    await expect(itemRow).not.toBeVisible()
  })
})
