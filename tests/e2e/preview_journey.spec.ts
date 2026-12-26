import { expect, test } from '@playwright/test'

test.skip(
  !process.env.PLAYWRIGHT_BASE_URL,
  'Requires PLAYWRIGHT_BASE_URL and live Apple Music data'
)
test.describe.configure({ retries: 0 })

test('saves an album from a real link on the preview and keeps it after reload', async ({
  page,
  baseURL,
}) => {
  const sourceUrl = 'https://music.apple.com/us/album/midnights/1649434004'
  const title = 'Midnights'
  const artist = 'Taylor Swift'
  const metadataUrl = new URL('/api/platform-metadata', baseURL).href

  const home = await page.goto('/')
  expect(home?.status()).toBe(200)
  await page.getByRole('navigation').getByRole('link', { name: 'Open MusicKeeper' }).click()
  await expect(page).toHaveURL(new URL('/library/listen-later', baseURL).href)
  await expect(page.getByText('Add your first item')).toBeVisible()

  await page.getByRole('textbox', { name: 'Music link URL' }).fill(sourceUrl)
  const [metadata] = await Promise.all([
    page.waitForResponse(
      (response) => response.url() === metadataUrl && response.request().method() === 'POST'
    ),
    page.getByRole('button', { name: 'Add', exact: true }).click(),
  ])
  expect(metadata.fromServiceWorker()).toBe(false)
  expect(metadata.status(), 'POST /api/platform-metadata for Apple Music').toBe(200)
  expect(await metadata.json()).toMatchObject({
    linkMetadata: { originalUrl: sourceUrl },
    musicItem: { title, artists: [artist], itemType: 'album' },
  })

  const dialog = page.getByRole('dialog', { name: 'Add to Listen Later' })
  await expect(dialog.getByRole('textbox', { name: 'Title', exact: true })).toHaveValue(title)
  await expect(dialog.getByRole('textbox', { name: 'Artist', exact: true })).toHaveValue(artist)
  await dialog.getByRole('button', { name: 'Add to List' }).click()
  await expect(dialog).not.toBeVisible()

  const item = page.getByRole('row').filter({ hasText: title })
  const itemArtist = item.getByRole('cell', { name: artist, exact: true })
  await expect(itemArtist).toBeVisible()
  await page.reload()
  await expect(itemArtist).toBeVisible()
})
