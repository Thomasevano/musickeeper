import type { Page } from '@playwright/test'
import { DB_CONFIG } from '../../src/infrastructure/storage/listen_later_storage.js'

export const SPOTIFY_URL = 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC'

export const openSearch = (page: Page) =>
  page.getByRole('button', { name: 'Search title or artist', exact: true }).click()

export const searchResults = (page: Page) => page.getByRole('region', { name: 'Search results' })
export const resultActions = (page: Page) =>
  searchResults(page).getByRole('button', { name: /^(Add|Saving…|View in list)\s*:/ })

export const discoveryAlbum = {
  id: 'af80312f-2e08-49c0-b02d-8683513f25f5',
  title: 'Discovery',
  releaseDate: '2001-03-12',
  artists: ['Daft Punk'],
  albumName: '',
  itemType: 'album',
  coverArt: '/blank-album.svg',
}

export const musicReview = (page: Page) =>
  page.getByRole('dialog').and(page.locator('[data-slot="dialog-content"]'))

export const mockMetadataResponse = {
  musicItem: {
    id: 'mb-track-456',
    title: 'Never Gonna Give You Up',
    releaseDate: '2023-06-15',
    length: 180000,
    artists: ['Rick Astley'],
    albumName: 'Whenever You Need Somebody',
    itemType: 'track',
    coverArt: 'https://coverartarchive.org/test-cover.jpg',
  },
  source: 'link',
  linkMetadata: {
    title: 'Never Gonna Give You Up',
    artist: 'Rick Astley',
    type: 'track',
    thumbnailUrl:
      'https://image-cdn-fa.spotifycdn.com/image/ab67616d00001e02255e131abc1410833be95673',
    originalUrl: SPOTIFY_URL,
    albumName: 'Whenever You Need Somebody',
  },
}

export interface ListenLaterItemSeed {
  id: string
  title: string
  releaseDate?: string
  artists: string[]
  itemType: 'track' | 'album'
  hasBeenListened: boolean
  addedAt: number
  externalLinks?: {
    platform: string
    label: string
    url: string
    category: 'stream' | 'buy'
  }[]
}

type ListenLaterSeedOverrides = Pick<ListenLaterItemSeed, 'id' | 'title'> &
  Partial<Omit<ListenLaterItemSeed, 'id' | 'title'>>

export function listenLaterSeed(overrides: ListenLaterSeedOverrides): ListenLaterItemSeed {
  return {
    artists: ['Artist'],
    itemType: 'album',
    hasBeenListened: false,
    addedAt: 1,
    ...overrides,
  }
}

export async function mockMetadataRoute(page: Page, sourceUrl = SPOTIFY_URL) {
  await page.route('**/api/platform-metadata', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...mockMetadataResponse,
        linkMetadata: { ...mockMetadataResponse.linkMetadata, originalUrl: sourceUrl },
      }),
    })
  )
}

/**
 * Answers the live search request, with results built on top of
 * `mockMetadataResponse.musicItem` so only what a test cares about is spelled out.
 */
export async function searchResultsRoute(
  page: Page,
  items: Array<Partial<(typeof mockMetadataResponse)['musicItem']> & { id: string }>
) {
  await page.route(
    (url) => url.pathname === '/library/listen-later' && url.searchParams.has('type'),
    (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          serializedItems: items.map((item) => ({ ...mockMetadataResponse.musicItem, ...item })),
        }),
      })
  )
}

export async function holdListWrites(page: Page) {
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
  return () => releaseWrites.evaluate((release) => release())
}

export async function seedListenLaterItems(page: Page, items: ListenLaterItemSeed[]) {
  // The evaluate body runs in the browser and cannot import the store, so the
  // schema is passed in: DB_CONFIG stays the single source of the name and
  // version, and a bump cannot leave this seed opening an older database.
  await page.evaluate(
    async ({ config, seed }) => {
      const opening = Promise.withResolvers<IDBDatabase>()
      const request = indexedDB.open(config.name, config.version)
      request.onupgradeneeded = () => {
        const database = request.result
        if (!database.objectStoreNames.contains(config.storeName)) {
          database.createObjectStore(config.storeName, { keyPath: 'id', autoIncrement: true })
        }
      }
      request.onsuccess = () => opening.resolve(request.result)
      request.onerror = () => opening.reject(request.error)
      const db = await opening.promise

      const writing = Promise.withResolvers<void>()
      const transaction = db.transaction(config.storeName, 'readwrite')
      const store = transaction.objectStore(config.storeName)
      store.clear()
      for (const item of seed) store.add(item)
      transaction.oncomplete = () => writing.resolve()
      transaction.onerror = () => writing.reject(transaction.error)
      await writing.promise

      db.close()
    },
    { config: DB_CONFIG, seed: items }
  )
  await page.reload()
}

/**
 * Leaves the database one version ahead of the app, the way a downgrade would,
 * so the next load of the list fails with a VersionError. Raising the version
 * needs every other connection closed, so the bump runs from the home page —
 * it never opens the store — and the caller lands on the list afterwards.
 */
export async function failNextListLoad(page: Page) {
  await page.goto('/')
  await page.evaluate(async (config) => {
    const opening = Promise.withResolvers<void>()
    const request = indexedDB.open(config.name, config.version + 1)
    request.onsuccess = () => {
      request.result.close()
      opening.resolve()
    }
    request.onerror = () => opening.reject(request.error)
    await opening.promise
  }, DB_CONFIG)
  await page.goto('/library/listen-later')
}

/**
 * Resolves once every finite animation has finished. Anything measured while a
 * surface is still moving — a contrast ratio, a recorded transform — describes
 * a frame that lasts 200ms rather than the state the user is left with.
 * Infinite animations, the skeleton pulse, are excluded: they never settle.
 */
export const settleAnimations = (page: Page) =>
  page.waitForFunction(() =>
    document
      .getAnimations()
      .filter(
        (animation) => animation.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY
      )
      .every((animation) => animation.playState === 'finished')
  )

type StubResponse = { status: number; contentType: string; body: string }

/**
 * Registers a route that stays pending until the returned function answers it,
 * so the loading state it holds the page in can be observed before the response
 * lands and replaces it.
 */
export async function heldRoute(page: Page, matches: (url: URL) => boolean) {
  let answer: (response: StubResponse) => void = () => {}
  const answered = new Promise<StubResponse>((resolve) => {
    answer = resolve
  })

  await page.route(matches, async (route) => route.fulfill(await answered))

  return (response: StubResponse) => answer(response)
}
