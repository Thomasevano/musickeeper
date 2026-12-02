import { AxeBuilder } from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import {
  SPOTIFY_URL,
  failNextListLoad,
  heldRoute,
  listenLaterSeed,
  mockMetadataResponse,
  mockMetadataRoute,
  resultOptions,
  searchResultsRoute,
  seedListenLaterItems,
  settleAnimations,
} from './fixtures.js'

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

// A rule parked here owes an entry in docs/a11y.md saying why, and the node it
// is parked on. Disabling a rule outright waves through every future instance
// of it anywhere in the app, which is the opposite of what an allowlist is for.
// The results popup is the only entry: see the arrow-key test in this file for
// the journey axe cannot see.
const PARKED_RULES: Record<string, string> = {
  'scrollable-region-focusable': '#search-results-scroll',
}

// The acceptance bar is `serious`/`critical`. `moderate` and `minor` findings
// are reported by axe but do not fail the suite: they are mostly best-practice
// hints, and gating on them would make the suite noisy enough to be ignored.
const BLOCKING_IMPACT: Record<string, true> = { serious: true, critical: true }

/**
 * Scans the whole page: what sits behind a dialog is part of what has to hold.
 */
async function expectAccessible(page: Page, surface: string, scope?: string) {
  await settleAnimations(page)

  const builder = new AxeBuilder({ page }).withTags(WCAG_TAGS)
  if (scope) builder.include(scope)

  const { violations } = await builder.analyze()

  // One line per offending node, carrying axe's own reason: a bare rule id and
  // a CSS path leave you re-running the scan by hand to learn the measured
  // contrast or the missing attribute.
  const blocking = violations
    .filter((violation) => BLOCKING_IMPACT[violation.impact ?? ''])
    .flatMap((violation) => {
      const parked = PARKED_RULES[violation.id]
      return violation.nodes
        .filter((node) => !parked || !node.target.join(' ').includes(parked))
        .map(
          (node) =>
            `${violation.id} [${violation.impact}] ${node.target.join(' ')} :: ${[
              ...node.any,
              ...node.all,
            ]
              .map((check) => check.message)
              .join('; ')}`
        )
    })

  expect(blocking, `axe violations on ${surface}`).toEqual([])
}

/**
 * bits-ui leaves a modal's background in the accessibility tree and relies on
 * `aria-modal` plus a focus scope to hold a screen reader inside the dialog.
 * So the scan is scoped to the dialog - measuring the page behind a dimming
 * overlay reports contrast failures on text nobody is meant to read - and the
 * modal contract that makes the background irrelevant is asserted rather than
 * assumed.
 */
async function expectAccessibleDialog(page: Page, surface: string) {
  await expect(page.getByRole('dialog')).toHaveAttribute('aria-modal', 'true')
  await expectAccessible(page, surface, '[role="dialog"]')
}

const addLinkButton = (page: Page) => page.getByRole('button', { name: 'Add', exact: true })

async function openAddDialog(page: Page) {
  await page.getByPlaceholder('Paste a link from Spotify').fill(SPOTIFY_URL)
  await addLinkButton(page).click()
  await expect(page.getByRole('dialog')).toBeVisible()
}

async function isFocusInsideDialog(page: Page) {
  return page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))
}

async function tabUntilFocused(page: Page, target: Locator, limit = 40) {
  for (let press = 0; press < limit; press += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`focus never reached the target within ${limit} Tab presses`)
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`axe - ${colorScheme}`, () => {
    test.use({ colorScheme })

    test('home page', async ({ page }) => {
      await page.goto('/')
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expectAccessible(page, `home (${colorScheme})`)
    })

    test('404 page', async ({ page }) => {
      const response = await page.goto('/this-route-does-not-exist')
      expect(response?.status()).toBe(404)
      await expect(page.getByRole('heading', { level: 1, name: '404' })).toBeVisible()
      await expect(page.getByText('This page does not exist.')).toBeVisible()
      await expect(page.getByRole('link', { name: 'Back to home' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'MusicKeeper home' })).toBeVisible()
      await expectAccessible(page, `404 (${colorScheme})`)
    })

    test('500 page', { tag: '@test-only-route' }, async ({ page }) => {
      const response = await page.goto('/__test/error-500')
      expect(response?.status()).toBe(500)
      await expect(
        page.getByRole('heading', { level: 1, name: 'Something went wrong' })
      ).toBeVisible()
      await expect(page.getByRole('link', { name: 'Back to home' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'MusicKeeper home' })).toBeVisible()
      await expectAccessible(page, `500 (${colorScheme})`)
    })

    test('listen later page, empty and populated', async ({ page }) => {
      await page.goto('/library/listen-later')
      const root = page.locator('html')
      if (colorScheme === 'dark') await expect(root).toHaveClass(/dark/)
      else await expect(root).not.toHaveClass(/dark/)
      await expect(page.getByText('Add your first item by searching above')).toBeVisible()
      await expectAccessible(page, `listen later empty (${colorScheme})`)

      await seedListenLaterItems(page, [
        listenLaterSeed({ id: 'seed-listened', title: 'Discovery', hasBeenListened: true }),
        listenLaterSeed({ id: 'seed-pending', title: 'Random Access Memories', addedAt: 2 }),
      ])
      await expect(page.getByRole('row').filter({ hasText: 'Discovery' })).toBeVisible()
      await expectAccessible(page, `listen later table (${colorScheme})`)
    })

    test('search results, skeletons then options', async ({ page }) => {
      const answerSearch = await heldRoute(
        page,
        (url) => url.pathname === '/library/listen-later' && url.searchParams.has('type')
      )

      await page.goto('/library/listen-later')
      await page.getByLabel('Artist name', { exact: true }).fill('Rick Astley')

      await expect(page.getByRole('listbox')).toBeVisible()
      await expectAccessible(page, `search skeletons (${colorScheme})`)

      answerSearch({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ serializedItems: [mockMetadataResponse.musicItem] }),
      })

      await expect(resultOptions(page)).toHaveCount(1)
      await expectAccessible(page, `search results (${colorScheme})`)
    })

    test('the offline alert', async ({ page, context }) => {
      await page.goto('/library/listen-later')
      await context.setOffline(true)

      await expect(page.getByText("You're currently offline")).toBeVisible()
      await expectAccessible(page, `offline alert (${colorScheme})`)
    })

    test('add dialog, then its duplicate state', async ({ page }) => {
      await mockMetadataRoute(page)
      await page.goto('/library/listen-later')

      await openAddDialog(page)
      await expect(page.getByRole('heading', { name: 'Add to Listen Later' })).toBeVisible()
      await expectAccessibleDialog(page, `add dialog (${colorScheme})`)

      await page.getByRole('button', { name: 'Add to List' }).click()
      await expect(page.getByRole('dialog')).not.toBeVisible()

      await openAddDialog(page)
      await expect(page.getByRole('region', { name: 'Existing saved item' })).toBeVisible()
      await expectAccessibleDialog(page, `duplicate dialog (${colorScheme})`)
    })

    test('the add dialog while it loads, then when the link fails', async ({ page }) => {
      const answerMetadata = await heldRoute(
        page,
        (url) => url.pathname === '/api/platform-metadata'
      )

      await page.goto('/library/listen-later')
      await page.getByPlaceholder('Paste a link from Spotify').fill(SPOTIFY_URL)
      await addLinkButton(page).click()

      await expect(page.getByRole('heading', { name: 'Processing Link' })).toBeVisible()
      await expectAccessibleDialog(page, `add dialog loading (${colorScheme})`)

      answerMetadata({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'This link could not be read' }),
      })

      await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible()
      await expectAccessibleDialog(page, `add dialog error (${colorScheme})`)
    })

    test('delete confirmation dialog', async ({ page }) => {
      await page.goto('/library/listen-later')
      await seedListenLaterItems(page, [listenLaterSeed({ id: 'seed-delete', title: 'Discovery' })])

      const row = page.getByRole('row').filter({ hasText: 'Discovery' })
      await row.getByRole('button', { name: 'Open menu' }).click()
      await page.getByRole('menuitem', { name: /^Delete/ }).click()

      await expect(page.getByRole('heading', { name: 'Are you sure?' })).toBeVisible()
      await expectAccessibleDialog(page, `delete dialog (${colorScheme})`)
    })

    test('a visible toast', async ({ page }) => {
      await mockMetadataRoute(page)
      await page.goto('/library/listen-later')

      await openAddDialog(page)
      await page.getByRole('button', { name: 'Add to List' }).click()

      await expect(
        page.getByText('"Never Gonna Give You Up" by Rick Astley added to your list')
      ).toBeVisible()
      await expectAccessible(page, `toast (${colorScheme})`)
    })

    test('an error toast', async ({ page }) => {
      await failNextListLoad(page)

      await expect(page.getByText('Failed to load your list')).toBeVisible()
      await expectAccessible(page, `error toast (${colorScheme})`)
    })
  })

  // Both surfaces only exist below `md`, and contrast differs between schemes
  // exactly as it does on the desktop tree - so a phone gets the same two
  // passes rather than one arbitrary one.
  test.describe(`axe - mobile ${colorScheme}`, () => {
    test.use({ colorScheme, viewport: { width: 390, height: 844 } })

    test('listen later cards and the navigation sheet', async ({ page }) => {
      await page.goto('/library/listen-later')
      await seedListenLaterItems(page, [
        listenLaterSeed({ id: 'seed-mobile', title: 'Discovery', hasBeenListened: true }),
      ])
      await expect(page.getByRole('article').filter({ hasText: 'Discovery' })).toBeVisible()
      await expectAccessible(page, `listen later cards (mobile, ${colorScheme})`)

      await page.getByRole('button', { name: 'Open navigation' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await expectAccessibleDialog(page, `navigation sheet (mobile, ${colorScheme})`)
    })

    test('the add dialog at a phone width', async ({ page }) => {
      await mockMetadataRoute(page)
      await page.goto('/library/listen-later')

      await openAddDialog(page)
      await expect(page.getByRole('heading', { name: 'Add to Listen Later' })).toBeVisible()
      await expectAccessibleDialog(page, `add dialog (mobile, ${colorScheme})`)
    })
  })
}

test('landing theme selection persists and can follow the system again', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  const surface = page.locator('main').locator('..')
  const surfaceLightness = () =>
    surface.evaluate((element) => {
      const channels = getComputedStyle(element).backgroundColor.match(/\d+/g)!.map(Number)
      return (channels[0] + channels[1] + channels[2]) / 3
    })
  const selectTheme = async (name: 'Light' | 'Dark' | 'System') => {
    // Native navigation can paint the SSR page before its dropdown hydrates.
    await page.waitForLoadState('networkidle')
    await page.getByRole('button', { name: 'Toggle theme' }).press('Enter')
    await page.getByRole('menuitem', { name, exact: true }).click()
  }

  await selectTheme('Dark')
  await expect.poll(surfaceLightness).toBeLessThan(128)
  await selectTheme('Light')
  await expect.poll(surfaceLightness).toBeGreaterThan(128)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.reload()
  await expect.poll(surfaceLightness).toBeGreaterThan(128)

  await page.getByRole('link', { name: 'Open app', exact: true }).click()
  await expect(page).toHaveURL(/\/library\/listen-later$/)
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  await page.getByRole('link', { name: 'MusicKeeper home', exact: true }).click()
  await expect.poll(surfaceLightness).toBeGreaterThan(128)
  await selectTheme('System')
  await expect.poll(surfaceLightness).toBeLessThan(128)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect.poll(surfaceLightness).toBeGreaterThan(128)
})

test('landing journey shows saved Dark before hydration', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.addInitScript(() => localStorage.setItem('mode-watcher-mode', 'dark'))
  const appEntry = /\/assets\/app-[^/]+\.js$/
  await page.route(appEntry, (route) => route.abort())
  for (const [width, layout] of [
    [390, 'mobile'],
    [1440, 'desktop'],
  ] as const) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/#how-it-works')
    test.skip(
      !(await page.locator('script[src^="/assets/app-"]').count()),
      'The dev server loads CSS through JavaScript; this check needs production assets.'
    )
    const journey = page.locator('#how-it-works')
    const capture = journey.getByRole('img', { name: /To Pimp a Butterfly in the list/ })
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await expect(capture).toHaveAttribute('src', `/landing/tpab-listened-dark-${layout}.png`)
    await expect(capture).toBeInViewport()
    await expect
      .poll(() => capture.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0)
    await expect(journey.locator('video')).toHaveCount(0)
    if (layout === 'desktop') {
      const poster = journey.getByRole('img', { name: 'An empty album search.' })
      await expect(poster).toHaveAttribute('src', '/landing/journey-search-dark.png')
      await expect(poster).toBeInViewport()
      await expect
        .poll(() => poster.evaluate((image: HTMLImageElement) => image.naturalWidth))
        .toBeGreaterThan(0)
    }
  }
})

const largeFontTest = test.extend({
  launchOptions: async ({ launchOptions }, use) => {
    await use({
      ...launchOptions,
      args: [...(launchOptions.args ?? []), '--blink-settings=defaultFontSize=20'],
    })
  },
})

largeFontTest('landing journey removes the video at the layout breakpoint', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.goto('/#how-it-works')
  const video = page.locator('#how-it-works video')
  await video.focus()
  await page.keyboard.press('Space')
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(false)
  const player = await video.elementHandle()
  if (!player) throw new Error('Journey video was not mounted')

  // With 20px default text, xl starts at 1600px, not 1280px.
  await page.setViewportSize({ width: 1599, height: 900 })
  await expect(video).toHaveCount(0)
  await expect
    .poll(() => player.evaluate((element) => (element as HTMLVideoElement).paused))
    .toBe(true)
})

test('landing journey changes media without continuing playback across themes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const imagePath = '/landing/tpab-listened-light-mobile.png'
  const isLightMobileImage = (url: string) => new URL(url).pathname === imagePath
  const logImage = (event: string, details?: unknown) =>
    console.log('[landing-light-mobile]', event, details ?? '')

  page.on('request', (request) => {
    if (isLightMobileImage(request.url())) logImage('started')
  })
  page.on('response', (response) => {
    if (isLightMobileImage(response.url())) {
      logImage('headers', {
        status: response.status(),
        fromServiceWorker: response.fromServiceWorker(),
      })
    }
  })
  page.on('requestfinished', (request) => {
    if (isLightMobileImage(request.url())) {
      logImage('finished', { durationMs: Math.round(request.timing().responseEnd) })
    }
  })
  page.on('requestfailed', (request) => {
    if (isLightMobileImage(request.url())) logImage('failed', request.failure()?.errorText)
  })

  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' })
  await page.goto('/')
  await page.waitForLoadState('networkidle')

  const journey = page.locator('#how-it-works')
  const video = journey.locator('video')
  const savedImage = journey.getByRole('img', {
    name: 'To Pimp a Butterfly in the list, marked listened, with platform links.',
    exact: true,
  })
  const selectTheme = async (name: 'Light' | 'Dark' | 'System') => {
    await page.getByRole('button', { name: 'Toggle theme' }).press('Enter')
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  const loadedImage = async (image: Locator, suffix: string) => {
    await expect
      .poll(() =>
        image.evaluate((element, expectedSuffix) => {
          const img = element as HTMLImageElement
          return (
            img.complete &&
            img.naturalWidth > 0 &&
            new URL(img.currentSrc).pathname.endsWith(expectedSuffix)
          )
        }, suffix)
      )
      .toBe(true)
  }

  await expect(video).toHaveCount(1)
  await expect(video).not.toHaveAttribute('autoplay')
  await expect(video).not.toHaveAttribute('loop')
  await expect
    .poll(() => video.evaluate((element) => (element as HTMLVideoElement).paused))
    .toBe(true)
  await loadedImage(savedImage, '-light-desktop.png')
  await video.click()
  await video.evaluate(async (element) => {
    const media = element as HTMLVideoElement
    media.muted = true
    await media.play()
  })
  await expect
    .poll(() => video.evaluate((element) => !(element as HTMLVideoElement).paused))
    .toBe(true)
  const oldVideo = await video.elementHandle()
  if (!oldVideo) throw new Error('Journey video was not mounted')
  const oldPoster = await video.getAttribute('poster')

  await selectTheme('Dark')
  await expect
    .poll(() => oldVideo.evaluate((element) => (element as HTMLVideoElement).paused))
    .toBe(true)
  await expect(video).not.toHaveAttribute('poster', oldPoster!)
  await expect(video).toHaveAttribute('poster', /journey-search-dark\.png$/)
  await expect
    .poll(() => video.evaluate((element) => (element as HTMLVideoElement).paused))
    .toBe(true)
  await video.evaluate((element) => (element as HTMLVideoElement).load())
  await expect
    .poll(() =>
      video.evaluate((element) => {
        const media = element as HTMLVideoElement
        return media.readyState >= HTMLMediaElement.HAVE_METADATA && media.videoWidth > 0
          ? new URL(media.currentSrc).pathname
          : ''
      })
    )
    .toBe('/landing/journey-search-dark.mp4')
  await expect
    .poll(() => video.evaluate((element) => (element as HTMLVideoElement).paused))
    .toBe(true)
  await loadedImage(savedImage, '-dark-desktop.png')

  await page.reload({ waitUntil: 'networkidle' })
  await loadedImage(savedImage, '-dark-desktop.png')
  await expect(video).toHaveAttribute('poster', /journey-search-dark\.png$/)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload({ waitUntil: 'networkidle' })
  await loadedImage(savedImage, '-dark-mobile.png')
  await expect(video).toHaveCount(0)
  await page.setViewportSize({ width: 1440, height: 900 })

  await selectTheme('System')
  await expect(video).toHaveAttribute('poster', /journey-search-light\.png$/)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(video).toHaveAttribute('poster', /journey-search-dark\.png$/)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(video).toHaveCount(0)
  await loadedImage(savedImage, '-dark-mobile.png')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect
    .poll(() =>
      savedImage.evaluate((element) => {
        const img = element as HTMLImageElement
        return {
          complete: img.complete,
          loaded: img.naturalWidth > 0,
          path: img.currentSrc ? new URL(img.currentSrc).pathname : '',
        }
      })
    )
    .toEqual({ complete: true, loaded: true, path: imagePath })
  await expect(video).toHaveCount(0)
})

test.describe('mobile keyboard', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('the navigation sheet traps focus and gives it back', async ({ page }) => {
    await page.goto('/library/listen-later')

    const trigger = page.getByRole('button', { name: 'Open navigation' })
    await trigger.click()
    await expect(page.getByRole('dialog')).toBeVisible()

    for (let press = 0; press < 15; press += 1) {
      await page.keyboard.press('Tab')
      expect(await isFocusInsideDialog(page)).toBe(true)
    }

    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).not.toBeVisible()
    await expect(trigger).toBeFocused()
  })
})

test.describe('keyboard', () => {
  test('the paste-link journey completes without a mouse', async ({ page }) => {
    await mockMetadataRoute(page)
    await page.goto('/library/listen-later')

    const linkInput = page.getByPlaceholder('Paste a link from Spotify')
    await tabUntilFocused(page, linkInput)
    await page.keyboard.type(SPOTIFY_URL)

    await tabUntilFocused(page, addLinkButton(page))
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'Add to Listen Later' })).toBeVisible()

    await tabUntilFocused(page, page.getByRole('button', { name: 'Add to List' }))
    await page.keyboard.press('Enter')

    await expect(page.getByRole('dialog')).not.toBeVisible()
    await expect(page.getByRole('row').filter({ hasText: 'Never Gonna Give You Up' })).toBeVisible()
  })

  // The other half of the journey #36 asks for: both row actions are icon-only
  // buttons behind a menu, and both have to complete with no pointer at all.
  // Every step here is a real keystroke - `locator.press()` would focus the
  // target itself and prove nothing about reaching it.
  test('an item is marked listened and then deleted without a mouse', async ({ page }) => {
    await page.goto('/library/listen-later')
    await seedListenLaterItems(page, [
      listenLaterSeed({ id: 'seed-keyboard', title: 'Discovery', artists: ['Daft Punk'] }),
    ])

    const row = page.getByRole('row').filter({ hasText: 'Discovery' })
    const rowMenu = row.getByRole('button', { name: 'Open menu' })

    await tabUntilFocused(page, rowMenu)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('menuitem', { name: /as listened$/ })).toBeFocused()
    await page.keyboard.press('Enter')

    await expect(page.getByText('"Discovery" by Daft Punk marked as listened')).toBeVisible()
    await expect(rowMenu).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(page.getByRole('menuitem', { name: /as not listened$/ })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('menuitem', { name: /^Delete/ })).toBeFocused()
    await page.keyboard.press('Enter')

    const confirm = page.getByRole('button', { name: /^Confirm/ })
    await expect(page.getByRole('heading', { name: 'Are you sure?' })).toBeVisible()
    await tabUntilFocused(page, confirm)
    await page.keyboard.press('Enter')

    await expect(page.getByRole('dialog')).not.toBeVisible()
    await expect(row).toHaveCount(0)
  })

  // #36 asks for a visible focus indicator, and `--ring` existing in the theme
  // is not the same as it reaching the element. Measured, not eyeballed: the
  // ring is a box-shadow and the fallback an outline, so anything that paints
  // counts as long as the resting state does not already paint it.
  test('keyboard focus paints a visible indicator', async ({ page }) => {
    await page.goto('/library/listen-later')
    await seedListenLaterItems(page, [listenLaterSeed({ id: 'seed-ring', title: 'Discovery' })])

    // The ring is a box-shadow and the fallback an outline, and either can be
    // `none` while the other paints, so both are read and normalised together.
    const paint = (element: Element) => {
      const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(element)
      const outline = outlineStyle === 'none' ? '' : `${outlineStyle} ${outlineWidth}`
      return `${outline}|${boxShadow === 'none' ? '' : boxShadow}`
    }

    // The Add button is disabled until the link field holds something, and a
    // disabled button takes no focus at all - so the field is filled first,
    // then left, before anything is measured.
    const linkField = page.getByPlaceholder('Paste a link from Spotify')
    await tabUntilFocused(page, linkField)
    await page.keyboard.type(SPOTIFY_URL)
    await page.keyboard.press('Shift+Tab')

    // One of each shape a keyboard meets on this page, in tab order: a text
    // field, a plain button, and the icon-only trigger inside a row.
    const controls: [string, Locator][] = [
      ['the link field', linkField],
      ['the Add button', addLinkButton(page)],
      [
        'a row menu',
        page
          .getByRole('row')
          .filter({ hasText: 'Discovery' })
          .getByRole('button', { name: 'Open menu' }),
      ],
    ]

    for (const [label, control] of controls) {
      const resting = await control.evaluate(paint)
      await tabUntilFocused(page, control)
      const focused = await control.evaluate(paint)

      expect(focused, `keyboard focus paints nothing on ${label}`).not.toBe('|')
      expect(focused, `focus is indistinguishable from rest on ${label}`).not.toBe(resting)
    }
  })

  test('the add dialog traps focus, closes on Escape, and restores focus', async ({ page }) => {
    await mockMetadataRoute(page)
    await page.goto('/library/listen-later')

    await openAddDialog(page)
    expect(await isFocusInsideDialog(page)).toBe(true)

    for (let press = 0; press < 25; press += 1) {
      await page.keyboard.press('Tab')
      expect(await isFocusInsideDialog(page)).toBe(true)
    }

    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).not.toBeVisible()
    await expect(addLinkButton(page)).toBeFocused()
  })

  test('the delete dialog closes on Escape and restores focus to the row menu', async ({
    page,
  }) => {
    await page.goto('/library/listen-later')
    await seedListenLaterItems(page, [listenLaterSeed({ id: 'seed-escape', title: 'Discovery' })])

    const row = page.getByRole('row').filter({ hasText: 'Discovery' })
    const rowMenu = row.getByRole('button', { name: 'Open menu' })
    await rowMenu.click()
    await page.getByRole('menuitem', { name: /^Delete/ }).click()
    await expect(page.getByRole('heading', { name: 'Are you sure?' })).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).not.toBeVisible()
    await expect(rowMenu).toBeFocused()
    await expect(row).toBeVisible()
  })

  test('the row menu focuses its first item only once the menu is on screen', async ({ page }) => {
    await page.goto('/library/listen-later')
    await seedListenLaterItems(page, [listenLaterSeed({ id: 'seed-focus', title: 'Discovery' })])

    // Focus that arrives in the frame the menu is inserted is a move VoiceOver
    // drops: it reads the menu appearing and never says the item focus landed
    // on, so the first action of every row opens silent while the ones reached
    // by an arrow key afterwards all read correctly.
    const opacityAtFocus = page.evaluate(
      () =>
        new Promise<string>((resolve) => {
          document.addEventListener(
            'focusin',
            (event) => {
              const item = event.target as HTMLElement
              if (item.getAttribute('role') !== 'menuitem') return
              const menu = item.closest('[role="menu"]')
              if (!menu) throw new Error('a menu item outside a menu')
              resolve(getComputedStyle(menu).opacity)
            },
            { capture: true }
          )
        })
    )

    await page.getByRole('button', { name: 'Open menu' }).press('Enter')
    expect(await opacityAtFocus).toBe('1')
  })

  test('ticking a column keeps the menu open and the item focused', async ({ page }) => {
    await page.goto('/library/listen-later')
    await seedListenLaterItems(page, [listenLaterSeed({ id: 'seed-columns', title: 'Discovery' })])

    await page.getByRole('button', { name: 'Columns' }).click()
    const cover = page.getByRole('menuitemcheckbox', { name: 'Cover' })
    await expect(cover).toHaveAttribute('aria-checked', 'true')

    // A menu that closes on the tick destroys the thing that changed: focus
    // lands back on the trigger and the new state is never spoken. Held open,
    // `aria-checked` flips under the reader's cursor and is read as it flips.
    await page.keyboard.press('ArrowDown')
    await expect(cover).toBeFocused()
    await page.keyboard.press('Enter')

    await expect(cover).toBeFocused()
    await expect(cover).toHaveAttribute('aria-checked', 'false')
  })

  // axe reports the results popup as a scroll region without tabbable content.
  // The options are reachable, just not with Tab: this is the journey axe cannot
  // see, and the reason `scrollable-region-focusable` is parked in docs/a11y.md.
  test('arrow keys reach and scroll the search results', async ({ page }) => {
    await searchResultsRoute(
      page,
      ['one', 'two', 'three', 'four'].map((suffix, index) => ({
        id: `result-${suffix}`,
        title: `Result ${index + 1}`,
      }))
    )

    await page.goto('/library/listen-later')
    const combobox = page.getByLabel('Song or album title', { exact: true })
    await combobox.fill('Result')
    await expect(resultOptions(page)).toHaveCount(4)

    await combobox.press('ArrowDown')
    await expect(resultOptions(page).first()).toBeFocused()

    const last = resultOptions(page).last()
    for (let press = 0; press < 3; press += 1) await page.keyboard.press('ArrowDown')
    await expect(last).toBeFocused()

    // The scroll region followed the focus, which is what the axe rule is asking
    // about: a keyboard user can see every option without a pointer.
    const reach = await last.evaluate((option) => {
      const region = option.closest('[role="listbox"]')?.parentElement
      if (!region) throw new Error('the results list is not inside a scroll region')
      const optionBox = option.getBoundingClientRect()
      const regionBox = region.getBoundingClientRect()
      return {
        scrolled: region.scrollTop > 0,
        inView: optionBox.top >= regionBox.top - 1 && optionBox.bottom <= regionBox.bottom + 1,
      }
    })
    expect(reach).toEqual({ scrolled: true, inView: true })
  })

  // The artist field feeds the same listbox as the title field. Left without a
  // key handler it was a dead end: results appeared, and no key reached them.
  test('arrow keys reach the results from the artist field too', async ({ page }) => {
    await searchResultsRoute(page, [{ id: 'result-one', title: 'Result 1' }])

    await page.goto('/library/listen-later')
    const artist = page.getByLabel('Artist name', { exact: true })
    await artist.fill('Kavinsky')
    await expect(resultOptions(page)).toHaveCount(1)

    await artist.press('ArrowDown')
    await expect(resultOptions(page).first()).toBeFocused()
  })
})

test.describe('announcements', () => {
  // The page title is announced on arrival for the dullest reason available:
  // nothing here navigates client-side, so the browser loads a document and
  // says its title the way it does on any other site. The day a link takes
  // `use:inertia` the title starts swapping under the reader in silence, and
  // an announcement has to be built by hand. This is the tripwire for that day.
  test('changing page loads a document, which is what speaks the title', async ({ page }) => {
    await page.goto('/library/listen-later')
    await expect(page).toHaveTitle('Listen Later - MusicKeeper')

    await page.evaluate(() => {
      ;(window as unknown as Record<string, boolean>).sameDocument = true
    })

    await page.getByRole('link', { name: 'MusicKeeper home' }).click()
    await expect(page).toHaveTitle('MusicKeeper — Save music for later')

    const sameDocument = await page.evaluate(
      () => (window as unknown as Record<string, boolean>).sameDocument ?? false
    )
    expect(sameDocument, 'the navigation reused the document').toBe(false)
  })

  test('a toast lands in a named live region', async ({ page }) => {
    await mockMetadataRoute(page)
    await page.goto('/library/listen-later')

    // svelte-sonner marks each toast `aria-live` itself rather than giving it
    // `role="status"`, so the announcement is asserted on the live region that
    // actually carries it.
    const notifications = page.getByRole('region', { name: /^Notifications/ })
    await expect(notifications).toBeAttached()

    await openAddDialog(page)
    await page.getByRole('button', { name: 'Add to List' }).click()

    const toast = notifications.locator('[data-sonner-toast][aria-live="polite"]', {
      hasText: '"Never Gonna Give You Up" by Rick Astley added to your list',
    })
    await expect(toast).toBeVisible()
  })

  test('the dialog itself takes focus and has an accessible name', async ({ page }) => {
    await mockMetadataRoute(page)
    await page.goto('/library/listen-later')
    await openAddDialog(page)

    // Left to bits-ui, focus lands on the first tabbable child and a screen
    // reader opens with "Title, edit text" - the dialog's own name and
    // description are never spoken. Only the container carries both.
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeFocused()
    await expect(dialog).toHaveAccessibleName('Add to Listen Later')
  })

  test('the duplicate state is announced after the dialog has opened', async ({ page }) => {
    await mockMetadataRoute(page)
    await page.goto('/library/listen-later')

    await openAddDialog(page)
    await page.getByRole('button', { name: 'Add to List' }).click()
    await expect(page.getByRole('dialog')).not.toBeVisible()

    // The dialog opens on "Processing Link" and its title is rewritten when the
    // fetch lands. A dialog name is spoken once, on focus, so without a live
    // region the reader is still holding the loading state.
    await openAddDialog(page)
    await expect(
      page.getByRole('dialog').getByRole('status').filter({ hasText: 'Duplicate found' })
    ).toBeVisible()
  })

  test('a sort change is announced', async ({ page }) => {
    await page.goto('/library/listen-later')
    await seedListenLaterItems(page, [
      listenLaterSeed({ id: 'sort-a', title: 'Discovery' }),
      listenLaterSeed({ id: 'sort-b', title: 'Homework' }),
    ])

    // Sorting rewrites the row order with no focus change, so nothing else
    // would tell a reader the list it is standing in has been rearranged.
    const announcement = page.locator('#sort-announcement')
    await expect(announcement).toHaveText('')

    await page.getByRole('button', { name: 'Title, not sorted' }).click()
    await expect(announcement).toHaveText('Sorted by Title, ascending')

    await page.getByRole('button', { name: 'Title, sorted ascending' }).click()
    await expect(announcement).toHaveText('Sorted by Title, descending')
  })
})
test('marking an item listened says so out loud', async ({ page }) => {
  await page.goto('/library/listen-later')
  await seedListenLaterItems(page, [
    listenLaterSeed({ id: 'listened-item', title: 'Discovery', artists: ['Daft Punk'] }),
  ])

  // The write only repaints a badge on a row the reader has already passed.
  await page.getByRole('button', { name: 'Open menu' }).click()
  await page.getByRole('menuitem', { name: /as listened$/ }).click()

  await expect(page.getByText('"Discovery" by Daft Punk marked as listened')).toBeVisible()
})

test.describe('accessible names', () => {
  // A native select carries its value in the accessibility tree, so its label
  // only has to say what is being chosen. The pairing is the platform's; what
  // is worth gating is that the label reaches the control at all.
  test('a select is named by its label and exposes its value', async ({ page }) => {
    await mockMetadataRoute(page)
    await page.goto('/library/listen-later')

    const searchType = page.getByRole('combobox', { name: 'Type:', exact: true })
    await expect(searchType).toHaveAccessibleName('Type:')
    await expect(searchType).toHaveValue('track')

    // The filters only exist once the table does.
    await seedListenLaterItems(page, [listenLaterSeed({ id: 'named-select', title: 'Discovery' })])
    for (const name of ['Status', 'Type']) {
      await expect(page.getByRole('combobox', { name, exact: true })).toHaveValue('all')
    }

    await openAddDialog(page)
    await expect(page.locator('#item-type')).toHaveAccessibleName('Item Type:')
  })

  test('a result option is named by everything it shows', async ({ page }) => {
    await searchResultsRoute(page, [
      { id: 'result-solo', title: 'Nightcall', artists: ['Kavinsky'] },
      { id: 'result-guests', title: 'Nightcall', artists: ['Kavinsky', 'Angèle', 'Phoenix'] },
    ])

    await page.goto('/library/listen-later')
    await page.getByLabel('Song or album title', { exact: true }).fill('Nightcall')
    await expect(resultOptions(page)).toHaveCount(2)

    // An `aria-label` here replaced the four lines the option prints with a
    // summary of two of them, so the album and the release date were on screen
    // and unreadable. Another Version shares the title, so the artists decide.
    await expect(resultOptions(page).first()).toHaveAccessibleName(
      'Title: Nightcall Artists: Kavinsky Album: Whenever You Need Somebody Release Date: 2023-06-15'
    )
    await expect(resultOptions(page).last()).toHaveAccessibleName(
      'Title: Nightcall Artists: Kavinsky, Angèle, Phoenix Album: Whenever You Need Somebody Release Date: 2023-06-15'
    )
  })

  test('a result option says what Enter will do, before and after adding', async ({ page }) => {
    await searchResultsRoute(page, [{ id: 'result-one', title: 'Nightcall' }])

    await page.goto('/library/listen-later')
    await page.getByLabel('Song or album title', { exact: true }).fill('Nightcall')

    // A tick is the whole difference between the two states on screen, and
    // `aria-selected` renders it as "selected" - true of nothing else here.
    const option = resultOptions(page)
    await expect(option).toHaveAccessibleDescription('Press Enter to add it to your list.')

    await option.click()
    await expect(page.getByText('"Nightcall" by Rick Astley added to your list')).toBeVisible()
    await expect(option).toHaveAccessibleDescription(
      'In your list already. Press Enter to remove it.'
    )
  })

  test('a row menu names the item its actions will act on', async ({ page }) => {
    await page.goto('/library/listen-later')
    await seedListenLaterItems(page, [
      listenLaterSeed({ id: 'menu-row', title: 'Discovery', artists: ['Daft Punk'] }),
    ])

    await page.getByRole('button', { name: 'Open menu' }).click()

    // The menu floats away from its row, so by the time it is read the row it
    // belongs to is out of the reading order and cannot supply the name.
    await expect(page.getByRole('menuitem').first()).toHaveAccessibleName(
      'Mark "Discovery" by Daft Punk as listened'
    )
    await expect(page.getByRole('menuitem').last()).toHaveAccessibleName(
      'Delete "Discovery" by Daft Punk'
    )
  })

  test('every control in a row carries the row it belongs to', async ({ page }) => {
    await page.goto('/library/listen-later')
    await seedListenLaterItems(page, [
      listenLaterSeed({
        id: 'described-row',
        title: 'Discovery',
        artists: ['Daft Punk'],
        externalLinks: [
          { platform: 'spotify', label: 'Spotify', url: SPOTIFY_URL, category: 'stream' },
        ],
      }),
    ])

    // Tab stops at the links and the menu and nowhere else in a row: the cover,
    // status, type, artists and date sit in cells it jumps straight over, and
    // "Spotify" never says which recording it streams. The date format follows
    // the browser locale, so only its shape is pinned here.
    const summary = /^Discovery, album by Daft Punk, not listened, added .+\d{4}$/

    await expect(page.getByRole('link', { name: 'Spotify' })).toHaveAccessibleDescription(summary)
    await expect(page.getByRole('button', { name: 'Open menu' })).toHaveAccessibleDescription(
      summary
    )

    // The cards are a second copy of every row, with a second set of ids.
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByRole('link', { name: 'Spotify' })).toHaveAccessibleDescription(summary)
    await expect(page.getByRole('button', { name: 'Open menu' })).toHaveAccessibleDescription(
      summary
    )
  })

  test('every column header says which column it heads', async ({ page }) => {
    await page.goto('/library/listen-later')
    await seedListenLaterItems(page, [
      listenLaterSeed({ id: 'scope-row', title: 'Discovery', artists: ['Daft Punk'] }),
    ])

    // `scope` is what pairs a value with its field name. Without it the reader
    // walking a row reads "Daft Punk" and never says which column that was, and
    // no accessibility-tree query exposes the pairing - only the markup does.
    await expect(page.locator('table thead th:not([scope="col"])')).toHaveCount(0)
    await expect(page.locator('table tbody th:not([scope="row"])')).toHaveCount(0)
  })

  test('no icon in a row is read as a picture', async ({ page }) => {
    await page.goto('/library/listen-later')
    // One row per icon in the table: the type badge branches on `itemType`, the
    // status badge on `hasBeenListened`, and the links cell renders nothing
    // without a link.
    await seedListenLaterItems(page, [
      listenLaterSeed({
        id: 'icon-track',
        title: 'Discovery',
        itemType: 'track',
        hasBeenListened: true,
        externalLinks: [
          { platform: 'spotify', label: 'Spotify', url: 'https://x.test', category: 'stream' },
        ],
      }),
      listenLaterSeed({ id: 'icon-album', title: 'Homework', itemType: 'album' }),
    ])
    // The badges pair an icon with the word it stands for, so the icon adds
    // nothing but an "image" between the reader and the value. The cover is the
    // exception - it is the only thing in its column, and carries the alt text.
    await expect(page.locator('table tbody svg:not([aria-hidden="true"])')).toHaveCount(0)
  })

  test('the results listbox owns its options directly', async ({ page }) => {
    await searchResultsRoute(page, [{ id: 'result-one', title: 'Result 1' }])

    await page.goto('/library/listen-later')
    await page.getByLabel('Song or album title', { exact: true }).fill('Result')
    await expect(resultOptions(page)).toHaveCount(1)

    // `listbox` may only own `option` children. A wrapper in between - the
    // loading skeleton used to leave two divs there - costs the option its
    // position in the set and VoiceOver reads it as an unnamed selectable.
    const strays = await page.getByRole('listbox').evaluate((list) =>
      Array.from(list.children)
        .filter((child) => child.getAttribute('role') !== 'option')
        .map((child) => child.tagName.toLowerCase())
    )
    expect(strays).toEqual([])
  })

  test('a row action trigger is named after its item', async ({ page }) => {
    await page.goto('/library/listen-later')
    await seedListenLaterItems(page, [
      listenLaterSeed({ id: 'row-a', title: 'Discovery', artists: ['Daft Punk'] }),
      listenLaterSeed({ id: 'row-b', title: 'Homework', artists: ['Daft Punk'] }),
    ])

    // Every row carried the same "Open menu". Out of the table's reading order
    // - the rotor lists them all - identical names name nothing.
    await expect(
      page.getByRole('button', { name: 'Open menu for "Discovery" by Daft Punk' })
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Open menu for "Homework" by Daft Punk' })
    ).toBeVisible()
  })
})
test('the title cell heads its row', async ({ page }) => {
  await page.goto('/library/listen-later')
  await seedListenLaterItems(page, [
    listenLaterSeed({ id: 'header-row', title: 'Discovery', artists: ['Daft Punk'] }),
  ])

  // Reading across a row, a screen reader prefixes each cell with its row
  // header. Without one the cells arrive unattached to anything.
  await expect(page.getByRole('rowheader', { name: 'Discovery' })).toBeVisible()
})
test('the delete confirmation names what it will remove', async ({ page }) => {
  await page.goto('/library/listen-later')
  await seedListenLaterItems(page, [
    listenLaterSeed({ id: 'delete-target', title: 'Discovery', artists: ['Daft Punk'] }),
  ])

  await page.getByRole('button', { name: 'Open menu' }).click()
  await page.getByRole('menuitem', { name: /^Delete/ }).click()

  // "Are you sure?" and "Confirm" describe nothing on their own, and the
  // dialog is the one place the item being destroyed has to be stated.
  await expect(page.getByRole('dialog')).toHaveAccessibleDescription(
    '"Discovery" by Daft Punk will be permanently removed from your listen later list.'
  )
  await expect(page.getByRole('button', { name: /^Confirm/ })).toHaveAccessibleName(
    'Confirm , permanently remove "Discovery" by Daft Punk'
  )
})
test('both search fields point at the arrow-key hint', async ({ page }) => {
  await page.goto('/library/listen-later')

  // Nothing on screen says which key reaches the results.
  const hint =
    'Results appear after at least two characters in either field. Press the down arrow key to reach them.'
  await expect(page.getByLabel('Song or album title', { exact: true })).toHaveAccessibleDescription(
    hint
  )
  await expect(page.getByLabel('Artist name', { exact: true })).toHaveAccessibleDescription(hint)
})

for (const scheme of ['light', 'dark'] as const) {
  test(
    'candidate review remains accessible on a phone in ' + scheme + ' mode',
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 })
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
      await mockMetadataRoute(page)
      await searchResultsRoute(page, [
        {
          id: '12345678-1234-4234-8234-123456789abc',
          title: 'Alternative recording',
          artists: ['Other artist'],
        },
      ])
      await page.goto('/library/listen-later')
      await openAddDialog(page)
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('button', { name: 'Find MusicBrainz matches' }).click()
      await dialog.getByRole('button', { name: /Alternative recording/ }).click()
      await expect(dialog.getByRole('region', { name: 'Proposed corrections' })).toBeVisible()
      await expectAccessibleDialog(page, 'candidate corrections ' + scheme)
    }
  )
}
