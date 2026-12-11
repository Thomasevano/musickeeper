import type { Page } from '@playwright/test'
import { listenLaterSeed, searchResults, SPOTIFY_URL } from './fixtures.js'

export const path = '/library/listen-later'
export const spotifyLinkResponse = {
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify({
    externalLinks: [
      {
        platform: 'spotify',
        label: 'Spotify',
        url: SPOTIFY_URL,
        category: 'stream',
        source: 'musicbrainz',
      },
    ],
  }),
}
export const title = (page: Page) => page.getByLabel('Song or album title', { exact: true })
export const artist = (page: Page) => page.getByLabel('Artist name', { exact: true })
export const searchType = (page: Page) => page.locator('#search-type')
export const add = (page: Page) =>
  searchResults(page).getByRole('button', { name: /^Add\s*: Discovery/ })
export const view = (page: Page) =>
  searchResults(page).getByRole('button', { name: /^View in list\s*: Discovery/ })
export const confirmation = (page: Page) =>
  page.getByText('Added Discovery by Daft Punk to Listen Later.', { exact: true })
export const samples = Array.from({ length: 20 }, (_, index) =>
  listenLaterSeed({ id: `seed-${index}`, title: `Album ${String(index + 1).padStart(2, '0')}` })
)
