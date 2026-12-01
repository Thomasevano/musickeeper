import { expect, test } from '@playwright/test'
import { listenLaterSeed, seedListenLaterItems } from './fixtures.js'

test.describe.configure({ timeout: 120_000 })

test.skip(
  process.env.PLAYWRIGHT_BUILT_SERVER !== 'true' && !process.env.PLAYWRIGHT_BASE_URL,
  'Requires a production build'
)

test('production worker precaches client assets and starts the home page offline', async ({
  page,
  context,
}) => {
  await page.goto('/')
  await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
  const paths = await page.evaluate(async () => {
    const names = await caches.keys()
    const name = names.find((key) => key.startsWith('workbox-precache-'))
    if (!name) return []
    const cache = await caches.open(name)
    const requests = await cache.keys()
    return requests.map((request) => new URL(request.url).pathname)
  })
  const bundles = paths.filter((url) => url.startsWith('/assets/'))
  for (const ext of ['.js', '.css', '.woff', '.woff2']) {
    expect(
      bundles.some((path) => path.endsWith(ext)),
      `missing ${ext} in precache`
    ).toBe(true)
  }
  for (const path of bundles) expect(path).toMatch(/^\/assets\/[^/]+\.(js|css|woff2?)$/)

  await page.close()
  await context.setOffline(true)
  const offline = await context.newPage()
  await offline.setViewportSize({ width: 390, height: 844 })
  const navigation = await offline.goto('/')
  expect(navigation?.fromServiceWorker()).toBe(true)
  // Fetch even the lazy images and icons Chromium did not request at this viewport.
  const missing = await offline.evaluate(async () => {
    const links = document.querySelectorAll<HTMLLinkElement>(
      'link[as="font"], link[rel="manifest"], link[rel~="icon"], link[rel="apple-touch-icon"]'
    )
    const urls = new Set([
      ...Array.from(links, (link) => link.href),
      ...Array.from(document.images, (img) => img.src),
    ])
    const failed: string[] = []
    for (const url of urls) {
      if (new URL(url).origin !== location.origin) continue
      const response = await fetch(url, { cache: 'no-store' }).catch(() => null)
      if (!response?.ok) failed.push(new URL(url).pathname)
    }
    return failed
  })
  expect(missing).toEqual([])
  await offline.getByRole('button', { name: 'Toggle theme' }).click()
  await expect(offline.getByRole('menuitem', { name: 'Dark' })).toBeVisible()
})

for (const library of ['saved album', 'empty list']) {
  test(`first offline visit to Listen Later from Home and reload: ${library}`, async ({
    page,
    context,
  }) => {
    await page.goto('/')
    await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated')
    if (library === 'saved album') {
      await seedListenLaterItems(page, [
        listenLaterSeed({ id: 'offline-album', title: 'Discovery', artists: ['Daft Punk'] }),
      ])
    }
    await context.setOffline(true)
    await page.getByRole('navigation').getByRole('link', { name: 'Open MusicKeeper' }).click()
    const album = page.getByRole('row').filter({ hasText: 'Discovery' })
    const content =
      library === 'saved album'
        ? album.getByRole('cell', { name: 'Daft Punk', exact: true })
        : page.getByText('Add your first item', { exact: false })
    await expect(content).toBeVisible()
    await page.reload()
    await expect(content).toBeVisible()
    if (library === 'saved album') {
      const cover = album.getByRole('img', { name: 'Cover of Discovery' })
      await expect(cover).not.toHaveJSProperty('naturalWidth', 0)
    }
  })
}
