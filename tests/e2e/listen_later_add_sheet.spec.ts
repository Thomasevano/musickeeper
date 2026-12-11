import { expect, test, type Page } from '@playwright/test'
import {
  discoveryAlbum,
  heldRoute,
  holdListWrites,
  openSearch,
  searchResults,
  searchResultsRoute,
  seedListenLaterItems,
  settleAnimations,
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

async function expectUncoveredView(page: Page, text = confirmation(page)) {
  const toast = page.locator('[data-sonner-toast]').filter({ has: text })
  await expect(toast).toBeInViewport()
  await settleAnimations(page)
  const message = (await toast.boundingBox())!
  const action = (await view(page).boundingBox())!
  expect(message.y + message.height).toBeLessThanOrEqual(action.y)
}

async function enterDiscovery(page: Page) {
  await openSearch(page)
  await searchType(page).selectOption('album')
  await title(page).fill('Discovery')
  await artist(page).fill('Daft Punk')
  await expect(add(page)).toBeVisible()
}

test.use({ serviceWorkers: 'block', isMobile: true, hasTouch: true, reducedMotion: 'reduce' })

for (const width of [320, 390]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`${width}px in ${colorScheme}: list first, then save in the add sheet`, async ({
      page,
    }) => {
      const viewport = { width, height: width === 320 ? 640 : 844 }
      await page.setViewportSize(viewport)
      await page.emulateMedia({ colorScheme })
      await searchResultsRoute(page, [discoveryAlbum])
      const resolveLinks = await heldRoute(page, (url) => url.pathname === '/api/links')
      await page.goto(path)
      await seedListenLaterItems(page, samples)
      const addMusic = page.getByRole('button', { name: 'Add music', exact: true })
      const sheet = page.getByRole('dialog', { name: 'Add music' })
      await expect(page.getByRole('article').first()).toContainText('Album 01')
      await expect(sheet).toHaveCount(0)
      await expect(page.getByLabel('Music link URL')).toHaveCount(0)
      await addMusic.tap()
      await expect(sheet).toBeFocused()
      await enterDiscovery(page)
      await expect(artist(page)).toBeFocused()
      await expect(artist(page)).toHaveCSS('font-size', '16px')
      await expect(title(page)).toHaveCSS('font-size', '16px')
      if (width === 320) {
        // Simulate the smaller viewport of a phone with its software keyboard visible.
        await page.setViewportSize({ width, height: 405 })
        await expect(artist(page)).toBeFocused()
      }
      await add(page).scrollIntoViewIfNeeded()
      await expect(add(page)).toBeInViewport()
      await expect(searchResults(page).getByText('Daft Punk · 2001-03-12')).toBeInViewport()
      const target = (await add(page).boundingBox())!
      expect(target.width).toBeGreaterThanOrEqual(44)
      expect(target.height).toBeGreaterThanOrEqual(44)
      expect(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      await add(page).tap()
      await expect(confirmation(page)).toHaveCount(1)
      await expect(sheet).toBeVisible()
      await expect(view(page)).toBeVisible()
      await expectUncoveredView(page)
      const close = (await sheet.getByRole('button', { name: 'Close' }).boundingBox())!
      const toast = (await page.locator('[data-sonner-toast]').boundingBox())!
      expect(toast.x + toast.width).toBeLessThanOrEqual(close.x)
      await page.setViewportSize(viewport)
      await view(page).tap()
      const card = page.getByRole('article').filter({ hasText: 'Discovery' })
      await expect(sheet).not.toBeVisible()
      await expect(card).toBeFocused()
      resolveLinks(spotifyLinkResponse)
      await expect(card.getByRole('link', { name: 'Spotify' })).toBeVisible()
      await expect(card).toBeFocused()
      await expect(card).toBeInViewport()
      await expect(page.getByText('Page 2 of 2')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Previous' })).toBeEnabled()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)

      await addMusic.tap()
      await expect(artist(page)).toHaveValue('Daft Punk')
      await expect(view(page)).toBeVisible()
      await artist(page).press('Escape')
      await expect(artist(page)).toBeFocused()
      await expect(searchResults(page)).toHaveCount(0)
      await artist(page).press('Escape')
      await expect(addMusic).toBeFocused()
      await page.reload()
      await page.getByRole('button', { name: 'Next', exact: true }).click()
      await expect(card).toHaveCount(1)
    })
  }
}

test('a long save confirmation leaves a scrolled result visible at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  const album = {
    ...discoveryAlbum,
    title: 'Discovery (Anniversary Edition)',
    artists: ['Daft Punk', 'Pharrell Williams', 'Nile Rodgers'],
  }
  await searchResultsRoute(page, [album, ...samples.slice(0, 7)])
  await page.route('**/api/links?*', (route) => route.fulfill(spotifyLinkResponse))
  await page.goto(path)
  await seedListenLaterItems(page, samples.slice(-1))
  await page.getByRole('button', { name: 'Add music', exact: true }).tap()
  await enterDiscovery(page)
  await add(page).evaluate((button) => button.scrollIntoView({ block: 'start' }))
  await add(page).tap()
  const fullMessage = page.getByText(
    'Added Discovery (Anniversary Edition) by Daft Punk, Pharrell Williams, Nile Rodgers to Listen Later.'
  )
  await expectUncoveredView(page, fullMessage)
  await view(page).tap()
  await expect(page.getByRole('article').filter({ hasText: album.title })).toBeFocused()
})

test('the sheet explains offline search, respects composing Escape, and restores its opener', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await searchResultsRoute(page, [discoveryAlbum])
  await page.goto(path)
  await seedListenLaterItems(page, samples.slice(0, 1))
  const opener = page.getByRole('button', { name: 'Add music', exact: true })
  const sheet = page.getByRole('dialog', { name: 'Add music' })
  await page.getByRole('button', { name: 'Open navigation' }).focus()
  // Some pointer and assistive activations do not move focus to the trigger.
  await opener.evaluate((button: HTMLButtonElement) => button.click())
  await enterDiscovery(page)
  const allowed = await artist(page).evaluate((input) =>
    input.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        isComposing: true,
        bubbles: true,
        cancelable: true,
      })
    )
  )
  expect(allowed).toBe(true)
  await expect(add(page)).toBeVisible()
  await context.setOffline(true)
  await expect(sheet.getByRole('alert')).toContainText('Search is disabled until you reconnect.')
  await expect(artist(page)).toBeDisabled()
  await context.setOffline(false)
  await expect(add(page)).toBeVisible()
  await sheet.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(sheet).not.toBeVisible()
  await expect(opener).toBeFocused()
})

test('an empty 320px library goes directly to first-add and stays there after saving', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await searchResultsRoute(page, [discoveryAlbum])
  await page.route('**/api/links?*', (route) => route.fulfill({ json: { externalLinks: [] } }))
  await page.goto(path)
  await expect(page.getByText('Your list is stored in this browser.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add music', exact: true })).toHaveCount(0)
  await expect(page.getByLabel('Music link URL')).toBeVisible()
  await enterDiscovery(page)
  await add(page).tap()
  await expect(view(page)).toBeVisible()
  await expect(artist(page)).toHaveValue('Daft Punk')
  await expectUncoveredView(page)
  await view(page).tap()
  await expect(page.getByRole('article').filter({ hasText: 'Discovery' })).toBeFocused()
})

test('switching layouts hands focus between the sheet, inline field and opener', async ({
  page,
}) => {
  const phone = { width: 390, height: 844 }
  await page.setViewportSize(phone)
  await searchResultsRoute(page, [discoveryAlbum])
  await page.goto(path)
  await seedListenLaterItems(page, samples.slice(0, 1))
  const opener = page.getByRole('button', { name: 'Add music', exact: true })
  await opener.tap()
  await enterDiscovery(page)
  await expect(artist(page)).toBeFocused()
  await page.setViewportSize({ width: 844, height: 390 })
  await expect(artist(page)).toBeFocused()
  await expect(artist(page)).toHaveValue('Daft Punk')
  await page.setViewportSize(phone)
  await expect(opener).toBeFocused()
  await opener.press('Enter')
  await expect(title(page)).toHaveValue('Discovery')
})

test('touch tablets keep full-size add controls at desktop widths', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  await searchResultsRoute(page, [discoveryAlbum])
  await page.goto(path)
  await enterDiscovery(page)
  for (const control of [searchType(page), title(page), artist(page), add(page)]) {
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
  await expect(searchType(page)).toHaveCSS('font-size', '16px')
})

test('reopening an empty search and reconnecting after failure refresh the draft', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  let requests = 0
  await page.route('**/library/listen-later?*', (route) => {
    requests++
    if (requests === 2) return route.fulfill({ status: 503 })
    return route.fulfill({ json: { serializedItems: requests === 1 ? [] : [discoveryAlbum] } })
  })
  await page.goto(path)
  await seedListenLaterItems(page, samples.slice(0, 1))
  const opener = page.getByRole('button', { name: 'Add music', exact: true })
  await opener.tap()
  await openSearch(page)
  await searchType(page).selectOption('album')
  await title(page).fill('Discovery')
  await expect(searchResults(page)).toContainText('No results found')
  await page.getByRole('button', { name: 'Close', exact: true }).tap()
  await opener.tap()
  await expect(searchResults(page)).toContainText('Search failed.')
  await context.setOffline(true)
  await expect(title(page)).toBeDisabled()
  await context.setOffline(false)
  await expect(add(page)).toBeVisible()
  expect(requests).toBe(3)
})

async function startOfflineSave(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 })
  await searchResultsRoute(page, [discoveryAlbum, { id: 'other', title: 'Other album' }])
  await page.route('**/api/links?*', (route) => route.abort())
  await page.goto(path)
  await seedListenLaterItems(page, samples.slice(0, 1))
  await page.getByRole('button', { name: 'Add music', exact: true }).tap()
  await enterDiscovery(page)
  const release = await holdListWrites(page)
  await add(page).tap()
  await expect(searchResults(page).getByRole('button', { name: /^Saving…/ })).toBeVisible()
  await page.context().setOffline(true)
  await expect(artist(page)).toBeDisabled()
  return release
}

test('a save that finishes offline still reveals the local copy', async ({ page }) => {
  const release = await startOfflineSave(page)
  await release()
  await expect(confirmation(page)).toHaveCount(1)
  await expect(searchResults(page).getByRole('button')).toHaveCount(1)
  await view(page).tap()
  await expect(page.getByRole('article').filter({ hasText: 'Discovery' })).toBeFocused()
})

test('rotating during an offline save keeps the local action in the inline form', async ({
  page,
}) => {
  const release = await startOfflineSave(page)
  await page.setViewportSize({ width: 844, height: 390 })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await release()
  await expect(confirmation(page)).toHaveCount(1)
  await view(page).tap()
  await expect(page.getByRole('row').filter({ hasText: 'Discovery' })).toBeFocused()
})

test('reconnecting keeps the focused local action without another search', async ({ page }) => {
  const release = await startOfflineSave(page)
  await release()
  await view(page).press('Escape')
  await expect(page.getByRole('button', { name: 'Search title or artist' })).toBeFocused()
  await page.getByRole('button', { name: 'Show results' }).click()
  await view(page).focus()
  await page.route('**/library/listen-later?*', (route) => route.fulfill({ status: 503 }))
  await page.context().setOffline(false)
  await expect(artist(page)).toBeEnabled()
  await expect(searchResults(page).getByRole('button')).toHaveCount(2)
  await expect(view(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('article').filter({ hasText: 'Discovery' })).toBeFocused()
})

test('a delayed last deletion resets the sheet before the next dismissal', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await searchResultsRoute(page, [discoveryAlbum])
  await page.route('**/api/links?*', (route) => route.fulfill({ json: { externalLinks: [] } }))
  await page.goto(path)
  await seedListenLaterItems(page, samples.slice(0, 1))
  const opener = page.getByRole('button', { name: 'Add music', exact: true })
  await page.getByRole('button', { name: /^Open menu/ }).tap()
  await page.getByRole('menuitem', { name: /^Delete/ }).tap()
  const release = await holdListWrites(page)
  await page.getByRole('button', { name: /^Confirm/ }).tap()
  await opener.tap()
  await expect(page.getByRole('dialog', { name: 'Add music' })).toBeVisible()
  await release()
  await expect(page.getByText('Your list is stored in this browser.')).toBeVisible()
  await enterDiscovery(page)
  await add(page).tap()
  await page.getByRole('button', { name: 'Back to list' }).tap()
  await opener.tap()
  await page.getByRole('button', { name: 'Close', exact: true }).tap()
  await expect(opener).toBeFocused()
})
