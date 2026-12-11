import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { DB_CONFIG } from '../../src/infrastructure/storage/listen_later_storage.js'
import {
  heldRoute,
  listenLaterSeed,
  mockMetadataResponse,
  mockMetadataRoute,
  openSearch,
  resultActions,
  searchResults,
  searchResultsRoute,
  seedListenLaterItems,
  SPOTIFY_URL,
} from './fixtures.js'

test.use({ serviceWorkers: 'block' })

const banner = (page: Page) => page.getByRole('region', { name: 'Application update' })
const reloadButton = (page: Page) => banner(page).getByRole('button')
const changedVersion = '11111111111111111111111111111111'

async function openLegacyLibrary(oldTab: Page) {
  await oldTab.goto('/')
  await oldTab.evaluate(
    ({ name, storeName, item }) =>
      new Promise<void>((resolve, reject) => {
        // Model the deployed v3 tab: it keeps its connection open until the tab closes.
        const request = indexedDB.open(name, 3)
        request.onupgradeneeded = () => {
          request.result
            .createObjectStore(storeName, { keyPath: 'id', autoIncrement: true })
            .add(item)
        }
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          // Retain the connection for the lifetime of the old tab.
          Reflect.set(window, 'legacyDatabase', request.result)
          resolve()
        }
      }),
    { ...DB_CONFIG, item: listenLaterSeed({ id: 'legacy-release', title: 'Discovery' }) }
  )
}

for (const width of [390, 1280]) {
  test(`blocked library upgrade preserves the paste field at ${width}px`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    const oldTab = await context.newPage()
    await openLegacyLibrary(oldTab)
    await page.goto('/library/listen-later')
    const notice = page.getByRole('alert').filter({ hasText: 'Another tab is blocking your list' })
    await expect(notice).toContainText('close or reload them')
    await expect(page.getByText('Add your first item by searching above')).toHaveCount(0)

    const url = page.getByRole('textbox', { name: 'Music link URL' })
    const add = page.getByRole('button', { name: 'Review link', exact: true })
    await url.fill(SPOTIFY_URL)
    await expect(add).toBeDisabled()
    const before = await url.boundingBox()
    await oldTab.close()
    await expect(notice).toHaveCount(0)
    await expect(add).toBeEnabled()
    await expect(url).toHaveValue(SPOTIFY_URL)
    await expect(url).toBeFocused()
    expect(await url.boundingBox()).toEqual(before)
    if (width === 390) await page.getByRole('button', { name: 'Back to list' }).click()
    await expect(
      page.getByRole(width === 390 ? 'article' : 'row').filter({ hasText: 'Discovery' })
    ).toBeVisible()
  })

  for (const label of ['Song or album title', 'Artist name']) {
    test(`an upgrade preserves focus in ${label} at ${width}px`, async ({ page, context }) => {
      await page.setViewportSize({ width, height: 844 })
      await searchResultsRoute(page, [{ id: 'one', title: 'One', artists: ['U2'] }])
      await page.goto('/library/listen-later')
      await openSearch(page)
      const field = page.getByLabel(label, { exact: true })
      const query = label === 'Artist name' ? 'U2' : 'One'
      await field.fill(query)
      await expect(resultActions(page)).toBeVisible()

      await upgradeFrom(await context.newPage())
      await expect(banner(page)).toBeVisible()
      await expect(field).toBeFocused()
      await expect(field).not.toBeEditable()
      await expect(field).toHaveAccessibleDescription(/reload to search again/i)
      await page.keyboard.press('ArrowDown')
      await page.keyboard.type('x')
      await expect(field).toBeFocused()
      await expect(field).toHaveValue(query)
      await expect(searchResults(page)).toHaveCount(0)
    })
  }
}

async function upgradeFrom(nextTab: Page) {
  await nextTab.goto('/')
  await nextTab.evaluate(
    ({ name, version }) =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(name, version + 1)
        request.onblocked = () => reject(new Error('Open library tab blocked the upgrade'))
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          request.result.close()
          resolve()
        }
      }),
    DB_CONFIG
  )
}

test('an empty outdated tab keeps its draft accessible at phone width', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 1320, height: 800 })
  await page.goto('/library/listen-later')
  await openSearch(page)
  const artist = page.getByRole('textbox', { name: 'Artist name' })
  await artist.fill('D')
  await upgradeFrom(await context.newPage())
  await expect(banner(page)).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(artist).toBeVisible()
  await expect(artist).toHaveValue('D')
  await expect(artist).not.toBeEditable()
  await expect(artist).toHaveAccessibleDescription(/copy your search text/i)
  await context.setOffline(true)
  await expect(page.getByRole('alert')).toContainText('Reconnect, then reload this tab')
  await expect(page.locator('#search-hint')).not.toHaveClass(/sr-only/)
})

test('an outdated tab keeps the draft, blocks writes and guards reload', async ({
  page,
  context,
}) => {
  await page.goto('/library/listen-later')
  await seedListenLaterItems(page, [listenLaterSeed({ id: 'saved', title: 'Discovery' })])
  await mockMetadataRoute(page)
  const url = page.getByRole('textbox', { name: 'Music link URL' })
  const add = page.getByRole('button', { name: 'Review link', exact: true })
  await url.fill(SPOTIFY_URL)
  await add.click()
  const dialog = page.getByRole('dialog')
  const title = dialog.getByRole('textbox', { name: 'Title', exact: true })
  await title.fill('My unfinished edit')
  await upgradeFrom(await context.newPage())
  await expect(dialog.getByRole('alert')).toContainText('can no longer save')
  await expect(title).toHaveValue('My unfinished edit')
  await expect(dialog.getByRole('button', { name: 'Add to List' })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  await expect(banner(page)).toContainText('Reload to make changes')
  await expect(add).toBeDisabled()
  await expect(add).toBeFocused()
  await add.press('Enter')
  await expect(dialog).not.toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: 'Discovery' })).toBeVisible()
  await page.getByRole('button', { name: /Open menu for.*Discovery/ }).click()
  await expect(page.getByRole('menuitem', { name: /Mark.*as listened/ })).toBeDisabled()
  await expect(page.getByRole('menuitem', { name: /Delete/ })).toBeDisabled()
  await page.keyboard.press('Escape')
  await reloadButton(page).click()
  await dialog.getByRole('button', { name: 'Keep editing' }).click()
  await expect(url).toHaveValue(SPOTIFY_URL)
  await expect(reloadButton(page)).toBeFocused()
})

test('a pending delete cannot run after another tab upgrades the list', async ({
  page,
  context,
}) => {
  await page.goto('/library/listen-later')
  await seedListenLaterItems(page, [listenLaterSeed({ id: 'saved', title: 'Discovery' })])
  await page.getByRole('button', { name: /Open menu for.*Discovery/ }).click()
  await page.getByRole('menuitem', { name: /Delete/ }).click()
  const dialog = page.getByRole('dialog')
  const confirm = dialog.getByRole('button', { name: /Confirm/ })
  await expect(confirm).toBeEnabled()
  await upgradeFrom(await context.newPage())
  await expect(confirm).toBeDisabled()
  await expect(dialog.getByRole('alert')).toContainText('can no longer delete')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('row').filter({ hasText: 'Discovery' })).toBeVisible()
})

async function detectUpdate(page: Page) {
  await page.route('**/app-version', (route) =>
    route.fulfill({ json: { version: changedVersion } })
  )
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(banner(page)).toBeVisible()
}

// Hold a real write transaction after its put succeeds: request success is not commit.
async function holdNextWrite(page: Page) {
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      IDBObjectStore.prototype.put = original
      const request = original.apply(this, args)
      const transaction = this.transaction
      let held = true
      Object.assign(window, {
        releaseWrite: (abort: boolean) => {
          held = false
          if (abort) transaction.abort()
        },
      })
      request.addEventListener('success', () => {
        Object.assign(window, { writeHeld: true })
        const keepAlive = () => {
          if (held) this.get('__hold__').onsuccess = keepAlive
        }
        keepAlive()
      })
      return request
    }
  })
}

test('a frontend change during search offers reload without losing input or focus', async ({
  page,
}) => {
  await page.route(
    (url) => url.pathname === '/library/listen-later' && url.searchParams.has('type'),
    (route) =>
      route.fulfill({
        json: { serializedItems: [] },
        headers: { 'X-App-Version': changedVersion },
      })
  )
  await page.goto('/library/listen-later')
  await openSearch(page)
  const title = page.getByRole('textbox', { name: 'Song or album title' })
  await title.fill('Nightcall')
  await expect(reloadButton(page)).toBeVisible()
  await expect(title).toHaveValue('Nightcall')
  await expect(title).toBeFocused()
})

test('cancelling a keyboard-requested reload retains unfinished input and restores focus', async ({
  page,
}) => {
  await page.goto('/library/listen-later')
  const input = page.getByRole('textbox', { name: 'Music link URL' })
  await input.fill(SPOTIFY_URL)
  await detectUpdate(page)
  await reloadButton(page).focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: 'Keep editing' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(dialog).not.toBeVisible()
  await expect(input).toHaveValue(SPOTIFY_URL)
  await expect(reloadButton(page)).toBeFocused()
  await expect(banner(page)).toBeVisible()
})

test('metadata detection respects the open addition dialog', async ({ page }) => {
  await page.route('**/api/platform-metadata', (route) =>
    route.fulfill({
      json: mockMetadataResponse,
      headers: { 'X-App-Version': changedVersion },
    })
  )
  await page.goto('/library/listen-later')
  await page.getByRole('textbox', { name: 'Music link URL' }).fill(SPOTIFY_URL)
  await page.getByRole('button', { name: 'Review link', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(
    mockMetadataResponse.musicItem.title
  )
  await expect(banner(page)).toBeVisible()
  await expect(dialog).toHaveAttribute('aria-modal', 'true')
  for (let index = 0; index < 12; index++) {
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(
      true
    )
  }
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(reloadButton(page)).toBeVisible()
})

test('guarded reload waits for pasted item links without delaying Save', async ({ page }) => {
  await page.route('**/api/platform-metadata', (route) =>
    route.fulfill({ json: mockMetadataResponse })
  )
  const finishLinks = await heldRoute(page, (url) => url.pathname === '/api/links')
  await page.goto('/library/listen-later')
  await detectUpdate(page)
  await page.getByRole('textbox', { name: 'Music link URL' }).fill(SPOTIFY_URL)
  await page.getByRole('button', { name: 'Review link', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Add to List' }).click()
  const item = page.getByRole('row').filter({ hasText: mockMetadataResponse.musicItem.title })
  await expect(item).toBeVisible()
  await reloadButton(page).click()
  await expect(page.getByRole('button', { name: 'Preparing update…', exact: true })).toBeVisible()

  const url = 'https://music.apple.com/us/album/example/123'
  const navigation = page.waitForEvent(
    'framenavigated',
    (frame) => frame === page.mainFrame() && new URL(frame.url()).searchParams.has('__mk_update')
  )
  finishLinks({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({
      externalLinks: [{ platform: 'apple-music', category: 'stream', label: 'Apple Music', url }],
    }),
  })
  await navigation
  await expect(item.getByRole('link', { name: 'Apple Music' })).toHaveAttribute('href', url)
})

test('guarded reload keeps the saved source when the External Links lookup stalls', async ({
  page,
}) => {
  await mockMetadataRoute(page)
  // Leave this request unanswered, even after the user asks to reload.
  await page.route('**/api/links?**', () => {})
  await page.goto('/library/listen-later')
  await detectUpdate(page)
  await page.getByRole('textbox', { name: 'Music link URL' }).fill(SPOTIFY_URL)
  await page.getByRole('button', { name: 'Review link', exact: true }).click()
  const lookup = page.waitForRequest((request) => new URL(request.url()).pathname === '/api/links')
  await page.getByRole('button', { name: 'Add to List' }).click()
  await lookup
  const item = page.getByRole('row').filter({ hasText: mockMetadataResponse.musicItem.title })
  await expect(item).toBeVisible()
  await reloadButton(page).click()
  await page.waitForURL((url) => url.searchParams.has('__mk_update'), { timeout: 15_000 })
  await expect(item.getByRole('link', { name: 'Spotify' })).toHaveAttribute('href', SPOTIFY_URL)
})

test('a pending transaction must commit before reload confirmation can proceed', async ({
  page,
}) => {
  await page.goto('/library/listen-later')
  await seedListenLaterItems(page, [listenLaterSeed({ id: 'held', title: 'Discovery' })])
  await page.getByRole('textbox', { name: 'Music link URL' }).fill(SPOTIFY_URL)
  await detectUpdate(page)
  await holdNextWrite(page)
  await page.getByRole('button', { name: 'Open menu' }).click()
  await page.getByRole('menuitem', { name: /as listened$/ }).click()
  await page.waitForFunction(() => Reflect.get(window, 'writeHeld'))
  await reloadButton(page).click()
  await expect(page.getByRole('button', { name: 'Preparing update…', exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await page.evaluate(() => Reflect.get(window, 'releaseWrite')(false))
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await page.reload()
  await expect(page.getByRole('row').filter({ hasText: 'Discovery' })).toContainText('Listened')
})

test('an aborted pending transaction keeps its error instead of reloading', async ({ page }) => {
  await page.goto('/library/listen-later')
  await seedListenLaterItems(page, [listenLaterSeed({ id: 'aborted', title: 'Discovery' })])
  await detectUpdate(page)
  await holdNextWrite(page)
  await page.getByRole('button', { name: 'Open menu' }).click()
  await page.getByRole('menuitem', { name: /as listened$/ }).click()
  await page.waitForFunction(() => Reflect.get(window, 'writeHeld'))
  await reloadButton(page).click()
  await expect(page.getByRole('button', { name: 'Preparing update…', exact: true })).toBeVisible()
  await page.evaluate(() => Reflect.get(window, 'releaseWrite')(true))
  await expect(banner(page).getByRole('alert')).toBeVisible()
  await expect(page.getByText(/Could not update.*Discovery/)).toBeVisible()
  await expect(
    page
      .getByRole('row')
      .filter({ hasText: 'Discovery' })
      .getByText('Not listened', { exact: true })
  ).toBeVisible()
  await expect(banner(page)).toBeVisible()
})

test('update navigation prevents new input while its document response is pending', async ({
  page,
}) => {
  await page.goto('/library/listen-later')
  await detectUpdate(page)
  const input = page.getByRole('textbox', { name: 'Music link URL' })
  const bounds = await input.boundingBox()
  if (!bounds) throw new Error('Source URL input is not visible')
  await input.evaluate((element) => {
    element.addEventListener('input', () => {
      sessionStorage.setItem('inputDuringUpdate', (element as HTMLInputElement).value)
    })
  })
  const requested = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await page.route(
    (url) => url.searchParams.has('__mk_update'),
    async (route) => {
      requested.resolve()
      await release.promise
      await route.continue()
    }
  )
  await reloadButton(page).click({ noWaitAfter: true })
  await requested.promise
  // Raw input does not wait for the pending navigation like locator actions do.
  await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.keyboard.type('https://example.com/unfinished')
  const navigation = page.waitForNavigation()
  release.resolve()
  await navigation
  await page.waitForURL((url) => !url.searchParams.has('__mk_update'))
  await expect(page.getByRole('heading', { name: 'Listen Later', exact: true })).toBeVisible()
  expect(await page.evaluate(() => sessionStorage.getItem('inputDuringUpdate'))).toBeNull()
})

test('cancelling a stalled update stops navigation before editing resumes', async ({ page }) => {
  await page.goto('/library/listen-later')
  const input = page.getByRole('textbox', { name: 'Music link URL' })
  await input.fill(SPOTIFY_URL)
  await detectUpdate(page)
  const requested = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await page.route(
    (url) => url.searchParams.has('__mk_update'),
    async (route) => {
      requested.resolve()
      await release.promise
      await route.continue()
    }
  )
  await reloadButton(page).click()
  await page
    .getByRole('button', { name: 'Discard changes and reload' })
    .click({ noWaitAfter: true })
  await requested.promise
  // Escape cannot unlock the page while its navigation is still active.
  await page.keyboard.press('Escape')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await expect(input).toHaveValue(SPOTIFY_URL)
  await expect(reloadButton(page)).toBeFocused()
  await input.fill('https://example.com/kept-after-cancel')
  release.resolve()
  await expect(input).toHaveValue('https://example.com/kept-after-cancel')
  expect(page.url()).not.toContain('__mk_update')
})

test('foreground checks coalesce without polling and stale signals cannot dismiss an update', async ({
  page,
}) => {
  const deployed = await page.request.get('/app-version')
  const { version: currentVersion } = await deployed.json()
  const answer = Promise.withResolvers<void>()
  let checks = 0
  let version = currentVersion
  await page.route('**/app-version', async (route) => {
    checks++
    await answer.promise
    await route.fulfill({ json: { version } })
  })
  await page.goto('/library/listen-later')
  await page.clock.install()
  await page.clock.fastForward(600_000)
  expect(checks).toBe(0)
  await expect(banner(page)).not.toBeVisible()
  await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('online'))
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect.poll(() => checks).toBe(1)
  const received = page.waitForResponse('**/app-version')
  answer.resolve()
  await received
  await expect(banner(page)).not.toBeVisible()
  version = '0'
  await page.clock.fastForward(1_001)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(banner(page)).toBeVisible()
  version = currentVersion
  await page.clock.fastForward(1_001)
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => checks).toBe(3)
  await expect(banner(page)).toHaveCount(1)
  await expect(banner(page)).toBeVisible()
})

test('failed or invalid checks are inconclusive and offline reload preserves input', async ({
  page,
}) => {
  let response: { status: number; json: unknown } = { status: 503, json: {} }
  await page.route('**/app-version', async (route) => {
    await route.fulfill(response)
  })
  await page.goto('/library/listen-later')
  await page.clock.install()
  for (const inconclusive of [
    { status: 503, json: {} },
    { status: 200, json: {} },
    { status: 200, json: { version: '' } },
    { status: 200, json: { version: { hash: changedVersion } } },
  ]) {
    response = inconclusive
    const received = page.waitForResponse('**/app-version')
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await received
    await page.clock.fastForward(1_001)
    await expect(banner(page)).not.toBeVisible()
  }
  response = { status: 200, json: { version: changedVersion } }
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(banner(page)).toBeVisible()
  const input = page.getByRole('textbox', { name: 'Music link URL' })
  await input.fill(SPOTIFY_URL)
  await page.route('**/app-version', (route) => route.abort('internetdisconnected'))
  await reloadButton(page).click()
  await page.getByRole('button', { name: 'Discard changes and reload' }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible()
  await page.getByRole('button', { name: 'Keep editing' }).click()
  await expect(input).toHaveValue(SPOTIFY_URL)
  await expect(banner(page)).toBeVisible()
})

test('Inertia version conflicts leave the running page and unfinished input intact', async ({
  page,
}) => {
  await page.goto('/library/listen-later')
  const input = page.getByRole('textbox', { name: 'Music link URL' })
  await input.fill(SPOTIFY_URL)
  // Public cancelable Inertia event; today's navigation links are ordinary anchors.
  const allowed = await page.evaluate(() =>
    document.dispatchEvent(
      new CustomEvent('inertia:location', {
        cancelable: true,
        detail: { url: new URL('/', location.href), versionChange: true },
      })
    )
  )
  expect(allowed).toBe(false)
  await expect(banner(page)).toBeVisible()
  await expect(page).toHaveURL(/\/library\/listen-later$/)
  await expect(input).toHaveValue(SPOTIFY_URL)
})

test('a write failing during reload preparation must not be hidden by navigation', async ({
  page,
}) => {
  await page.goto('/library/listen-later')
  await seedListenLaterItems(page, [listenLaterSeed({ id: 'late-failure', title: 'Discovery' })])
  await detectUpdate(page)
  const answer = Promise.withResolvers<void>()
  const requested = Promise.withResolvers<void>()
  await page.route('**/app-version', async (route) => {
    requested.resolve()
    await answer.promise
    await route.fulfill({ json: { version: changedVersion } })
  })
  await reloadButton(page).click()
  await requested.promise
  await holdNextWrite(page)
  await page.getByRole('button', { name: 'Open menu' }).click()
  await page.getByRole('menuitem', { name: /as listened$/ }).click()
  await page.waitForFunction(() => Reflect.get(window, 'writeHeld'))
  await page.evaluate(() => Reflect.get(window, 'releaseWrite')(true))
  await expect(page.getByText(/Could not update.*Discovery/)).toBeVisible()
  answer.resolve()
  await expect(banner(page).getByRole('alert')).toBeVisible()
  await expect(page.getByText(/Could not update.*Discovery/)).toBeVisible()
})

test('offline status prevents leaving the page even if a version response remains reachable', async ({
  page,
  context,
}) => {
  await page.goto('/library/listen-later')
  await detectUpdate(page)
  await context.setOffline(true)
  await reloadButton(page).click()
  await expect(banner(page).getByRole('alert')).toBeVisible()
  await expect(page).toHaveURL(/\/library\/listen-later$/)
  await expect(page.getByRole('heading', { name: 'Listen Later', exact: true })).toBeVisible()
})

test('reconnection is not suppressed by a foreground check that just failed', async ({ page }) => {
  let checks = 0
  await page.route('**/app-version', (route) => {
    checks++
    return checks === 1
      ? route.abort('internetdisconnected')
      : route.fulfill({ json: { version: changedVersion } })
  })
  await page.goto('/library/listen-later')
  await page.clock.install()
  await page.clock.pauseAt(new Date())
  const failed = page.waitForEvent('requestfailed', (request) =>
    request.url().endsWith('/app-version')
  )
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await failed
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(banner(page)).toBeVisible()
  expect(checks).toBe(2)
})

test('reconnection survives a foreground check that fails after the online event', async ({
  page,
}) => {
  const answer = Promise.withResolvers<void>()
  const requested = Promise.withResolvers<void>()
  let checks = 0
  await page.route('**/app-version', async (route) => {
    checks++
    if (checks === 1) {
      requested.resolve()
      await answer.promise
      await route.abort('internetdisconnected')
    } else {
      await route.fulfill({ json: { version: changedVersion } })
    }
  })
  await page.goto('/library/listen-later')
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await requested.promise
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  answer.resolve()
  await expect(banner(page)).toBeVisible()
  expect(checks).toBe(2)
})

test('a reload superseded by another deployment does not report a false failure', async ({
  page,
}) => {
  const deployed = await page.request.get('/app-version')
  const { version: currentVersion } = await deployed.json()
  let reloaded = false
  await page.route('**/app-version', (route) =>
    route.fulfill({ json: { version: reloaded ? currentVersion : changedVersion } })
  )
  await page.route(
    (url) => url.searchParams.has('__mk_update'),
    async (route) => {
      reloaded = true
      await route.continue()
    }
  )
  await page.goto('/library/listen-later')
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(banner(page)).toBeVisible()
  const reconciled = page.waitForResponse(
    (response) => response.url().endsWith('/app-version') && reloaded
  )
  await reloadButton(page).click()
  await reconciled
  await page.waitForURL((url) => !url.searchParams.has('__mk_update'))
  await expect.poll(() => reloaded).toBe(true)
  await expect(page.getByRole('heading', { name: 'Listen Later', exact: true })).toBeVisible()
  await expect(banner(page)).not.toBeVisible()
})

test('a marked reload still warns when a fresh check confirms the loaded frontend is old', async ({
  page,
}) => {
  await page.route('**/app-version', (route) =>
    route.fulfill({ json: { version: changedVersion } })
  )
  await page.goto(`/library/listen-later?__mk_update=${changedVersion}`)
  await expect(banner(page)).toBeVisible()
  await expect(banner(page).getByRole('alert')).toBeVisible()
  await expect(page).toHaveURL(/\/library\/listen-later$/)
})

test('a failed marked-reload reconciliation makes no update claim', async ({ page }) => {
  await page.route('**/app-version', (route) => route.fulfill({ status: 503, body: '' }))
  const checked = page.waitForResponse('**/app-version')
  await page.goto(`/library/listen-later?__mk_update=${changedVersion}`)
  await checked
  await expect(page.getByRole('heading', { name: 'Listen Later', exact: true })).toBeVisible()
  await expect(banner(page)).not.toBeVisible()
  await expect(page).toHaveURL(/\/library\/listen-later$/)
})

test('a deferred reconnection check does not retry again without another event', async ({
  page,
}) => {
  const answer = Promise.withResolvers<void>()
  const requested = Promise.withResolvers<void>()
  let checks = 0
  await page.route('**/app-version', async (route) => {
    checks++
    if (checks === 1) {
      requested.resolve()
      await answer.promise
    }
    await route.abort('internetdisconnected')
  })
  await page.goto('/library/listen-later')
  await page.clock.install()
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await requested.promise
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  const failed = page.waitForEvent(
    'requestfailed',
    (request) => request.url().endsWith('/app-version') && checks === 2
  )
  answer.resolve()
  await failed
  await page.clock.fastForward(600_000)
  expect(checks).toBe(2)
  await expect(banner(page)).not.toBeVisible()
})
