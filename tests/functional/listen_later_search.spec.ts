import app from '@adonisjs/core/services/app'
import { SearchPort } from '#application/ports/search.port.js'
import { test } from '@japa/runner'
import { mock } from 'node:test'
import { musicbrainzApi } from '#infrastructure/adapters/musicbrainz/musicbrainz_client.js'
import { MusicItem, SearchType } from '#domain/music_item.js'
import { GetExternalLinksUseCase } from '#application/use-cases/get_external_links.use_case.js'
import { MusicBrainzExternalLinksPort } from '#application/ports/musicbrainz_external_links.port.js'
import { PlatformSearchPort } from '#application/ports/platform_search.port.js'

async function withSearchStub(
  run: (calls: Parameters<SearchPort['searchItem']>[]) => Promise<void>
) {
  const calls: Parameters<SearchPort['searchItem']>[] = []
  app.container.swap(SearchPort, () => ({
    async searchItem(...args: Parameters<SearchPort['searchItem']>) {
      calls.push(args)
      return []
    },
  }))

  try {
    await run(calls)
  } finally {
    app.container.restore(SearchPort)
  }
}

test.group('Listen later search', () => {
  for (const { name, query, expected } of [
    {
      name: 'a title and short artist',
      query: { q: 'With or Without You', artist: 'U2' },
      expected: ['With or Without You', SearchType.track, 'U2'],
    },
    {
      name: 'a short title and artist with an explicit type',
      query: { q: 'Go', artist: 'The Chemical Brothers', type: 'album' },
      expected: ['Go', SearchType.album, 'The Chemical Brothers'],
    },
    {
      name: 'an artist only',
      query: { artist: 'U2' },
      expected: ['', SearchType.track, 'U2'],
    },
    {
      name: 'a title only',
      query: { q: 'Go' },
      expected: ['Go', SearchType.track, undefined],
    },
    {
      name: 'one-character title and artist',
      query: { q: 'X', artist: 'Y', type: 'track' },
      expected: ['X', SearchType.track, 'Y'],
    },
    {
      name: 'trimmed title and artist',
      query: { q: '  Go  ', artist: '  U2  ' },
      expected: ['Go', SearchType.track, 'U2'],
    },
  ]) {
    test(`searches with ${name}`, async ({ client, assert }) => {
      await withSearchStub(async (calls) => {
        const response = await client
          .get('/library/listen-later')
          .header('Accept', 'application/json')
          .qs(query)

        response.assertStatus(200)
        response.assertBodyContains({ serializedItems: [] })
        assert.deepEqual(calls, [expected])
      })
    })
  }

  test('searches each artist row as a separate MusicBrainz clause, not a display credit', async ({
    client,
    assert,
  }) => {
    const requests: Array<[string, string | null, string | null]> = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input.toString())
      if (url.hostname !== 'musicbrainz.org') return originalFetch(input, init)

      requests.push([url.pathname, url.searchParams.get('query'), url.searchParams.get('limit')])
      return Response.json(
        url.pathname === '/ws/2/release/' ? { releases: [] } : { recordings: [] }
      )
    }

    const title = 'A "quoted" song'
    const twoCredits = new URLSearchParams({ q: title })
    twoCredits.append('artists[]', '  Tyler  ')
    twoCredits.append('artists[]', ' The Creator ')
    const commaName = new URLSearchParams({ 'q': title, 'artists[]': 'Tyler, The Creator' })
    const scalar = new URLSearchParams({ q: title, artist: 'Tyler, The Creator' })
    const albumArtistOnly = new URLSearchParams({
      'type': 'album',
      'artists[]': String.raw`A "quoted" \ name`,
    })

    try {
      for (const query of [twoCredits, commaName, scalar, albumArtistOnly, twoCredits]) {
        const response = await client.get(`/library/listen-later?${query}`)
        response.assertStatus(200)
        response.assertBodyContains({ serializedItems: [] })
      }

      const trackBaselines = [
        String.raw`recording:"A \"quoted\" song" AND artistname:"Tyler" AND artistname:"The Creator"`,
        String.raw`recording:"A \"quoted\" song" AND artistname:"Tyler, The Creator"`,
        String.raw`recording:"A \"quoted\" song" AND artist:"Tyler, The Creator"`,
      ]
      assert.deepEqual(requests, [
        ...trackBaselines.map((baseline) => [
          '/ws/2/recording/',
          `(${baseline}) OR (${baseline} AND isrc:[* TO *])^4`,
          '10',
        ]),
        ['/ws/2/release/', String.raw`artistname:"A \"quoted\" \\ name"`, '10'],
      ])
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  test('ranks the studio track without hiding other MusicBrainz recordings', async ({
    client,
    assert,
    cleanup,
  }) => {
    const artist = 'The Chemical Brothers'
    const asMbid = (id: number) => `1f3aafe7-8ba2-4cf5-88ec-${String(id).padStart(12, '0')}`
    const release = (
      id: number,
      title: string,
      type: string,
      date: string,
      secondaryTypes: string[] = []
    ) => ({
      'id': asMbid(id),
      title,
      date,
      'status': 'Official',
      'release-group': {
        'id': asMbid(id + 100),
        'title': title,
        'primary-type': type,
        'secondary-types': secondaryTypes,
      },
    })
    const base = {
      'title': 'Go',
      'score': 95,
      'artist-credit': [{ name: artist, artist: { name: artist, id: asMbid(100) } }],
    }
    const excerpt = {
      ...base,
      'id': asMbid(1),
      'score': 100,
      'length': 84000,
      'disambiguation': 'DJ mix excerpt',
      'first-release-date': '2015-06-01',
      'releases': [
        release(11, 'Dance Session 2015', 'Album', '2015-06-01', ['Compilation', 'DJ-mix']),
        release(12, 'Go', 'Single', '2016-02-01'),
      ],
    }
    const studio = {
      ...base,
      'id': asMbid(2),
      'length': 260000,
      'isrcs': ['GBUM71501691'],
      'first-release-date': '2015-05-04',
      'releases': [
        release(13, 'Born in the Echoes', 'Album', '2015-07-17'),
        release(14, 'Go', 'Single', '2015-05-04'),
      ],
    }
    const firstTie = { ...base, id: asMbid(4) }
    const secondTie = { ...base, id: asMbid(3) }
    const candidates = [excerpt, studio, firstTie, secondTie]
    const cakeMix = {
      ...excerpt,
      id: asMbid(5),
      title: 'Go (Cake Mix)',
      disambiguation: 'Cake Mix',
      releases: [release(15, 'Go Remixes', 'EP', '2015-06-01')],
    }
    const albumTrack = {
      ...studio,
      'id': asMbid(6),
      'title': 'I’ll See You There',
      'isrcs': [],
      'releases': studio.releases.slice(0, 1),
      'first-release-date': '2015-07-17',
    }

    const upstream = mock.method(
      musicbrainzApi,
      'search',
      async (entity: string, { query, limit }: { query: string; limit: number }) => {
        assert.equal(entity, 'recording')
        assert.equal(limit, 10)
        const recordings = query.includes(cakeMix.title)
          ? [studio, cakeMix]
          : query.includes(albumTrack.title)
            ? [albumTrack]
            : query.includes('isrc:')
              ? [...candidates, studio]
              : candidates
        return { count: recordings.length, offset: 0, recordings }
      }
    )
    cleanup(() => upstream.mock.restore())

    async function search(query: Record<string, string>) {
      const response = await client.get(`/library/listen-later?${new URLSearchParams(query)}`)
      response.assertStatus(200)
      const items: Array<{ id: string }> = response.body().serializedItems
      return items.map(({ id }) => id)
    }

    const upstreamIds = candidates.map(({ id }) => id)
    assert.deepEqual(await search({ q: 'Go' }), upstreamIds)
    assert.deepEqual(await search({ artist }), upstreamIds)

    for (const field of ['artist', 'artists[]']) {
      const ids = await search({ q: 'Go', [field]: artist })
      assert.deepEqual(ids, [studio.id, firstTie.id, secondTie.id, excerpt.id])
    }

    assert.deepEqual(await search({ q: cakeMix.title, artist }), [cakeMix.id, studio.id])
    assert.deepEqual(await search({ q: albumTrack.title, artist }), [albumTrack.id])
  })

  for (const field of ['q', 'artist', 'artists[]'] as const) {
    for (const value of ['', '   ']) {
      test(`rejects ${value ? 'whitespace-only' : 'blank'} ${field}`, async ({
        client,
        assert,
      }) => {
        await withSearchStub(async (calls) => {
          const response = await client
            .get(`/library/listen-later?${new URLSearchParams({ [field]: value })}`)
            .header('Accept', 'application/json')

          response.assertStatus(422)
          assert.deepEqual(calls, [])
        })
      })
    }
  }

  test('renders the initial page without searching', async ({ client, assert }) => {
    await withSearchStub(async (calls) => {
      const response = await client.get('/library/listen-later')

      response.assertStatus(200)
      assert.deepEqual(calls, [])
    })
  })

  test('rejects an unsupported search type before searching', async ({ client }) => {
    const response = await client
      .get('/library/listen-later')
      .header('Accept', 'application/json')
      .qs({
        q: 'Song',
        type: 'invalid',
      })

    response.assertStatus(422)
    response.assertBodyContains({
      errors: [{ field: 'type', rule: 'enum' }],
    })
  })

  test('returns all candidate recordings without selecting one', async ({
    client,
    cleanup,
    assert,
  }) => {
    const items = ['First recording', 'Second recording'].map(
      (title, index) =>
        new MusicItem({
          id: 'recording-' + index,
          title,
          artists: ['Artist'],
          releaseDate: '',
          itemType: SearchType.track,
        })
    )
    class Candidates extends SearchPort {
      async searchItem() {
        return items
      }
    }
    app.container.swap(SearchPort, () => new Candidates())
    cleanup(() => app.container.restore(SearchPort))
    const response = await client.get('/library/listen-later').qs({ q: 'Song', type: 'track' })
    response.assertStatus(200)
    assert.deepEqual(
      response.body().serializedItems.map((item: { id: string; title: string }) => ({
        id: item.id,
        title: item.title,
      })),
      [
        { id: 'recording-0', title: 'First recording' },
        { id: 'recording-1', title: 'Second recording' },
      ]
    )
  })
})

test.group('External links', () => {
  test('rejects a malformed provided MusicBrainz association', async ({ client }) => {
    const response = await client.get('/api/links').qs({
      mbid: 'not-a-musicbrainz-id',
      type: 'track',
    })

    response.assertStatus(422)
    response.assertBodyContains({
      errors: [{ field: 'mbid', rule: 'uuid' }],
    })
  })

  test('rejects an artist map instead of an artist credit or array', async ({ client }) => {
    const query = new URLSearchParams({ 'type': 'track', 'artists[name]': 'Tyler, the Creator' })
    const response = await client.get(`/api/links?${query}`)

    response.assertStatus(422)
    response.assertBodyContains({
      errors: [{ field: 'artists', rule: 'unionOfTypes' }],
    })
  })

  test('matches legacy scalar and array collaborations without splitting a literal array credit', async ({
    client,
    assert,
    cleanup,
  }) => {
    const sourceUrl = 'https://open.spotify.com/track/original'
    const deezerUrl = 'https://www.deezer.com/track/1'
    const originalFetch = globalThis.fetch
    let musicBrainzCalls = 0
    globalThis.fetch = async (input) => {
      const url = new URL(input instanceof Request ? input.url : input.toString())
      if (url.hostname === 'musicbrainz.org') musicBrainzCalls++
      if (url.hostname === 'api.deezer.com' && url.pathname === '/search') {
        return Response.json({
          data: [{ title: 'Song', artist: { name: 'DJ The Creator' }, link: deezerUrl }],
        })
      }
      return new Response(null, { status: 404 })
    }
    cleanup(() => {
      globalThis.fetch = originalFetch
    })

    const scalar = new URLSearchParams({ artists: 'Tyler, The Creator' })
    const collaboration = new URLSearchParams([
      ['artists[]', 'Tyler'],
      ['artists[]', 'The Creator'],
    ])
    const literal = new URLSearchParams({ 'artists[]': 'Tyler, The Creator' })

    for (const { query, expectedUrls } of [
      { query: scalar, expectedUrls: [sourceUrl, deezerUrl] },
      { query: collaboration, expectedUrls: [sourceUrl, deezerUrl] },
      { query: literal, expectedUrls: [sourceUrl] },
    ]) {
      query.set('type', 'track')
      query.set('title', 'Song')
      query.set('sourceUrl', sourceUrl)
      const response = await client.get(`/api/links?${query}`)
      response.assertStatus(200)
      assert.sameMembers(
        response.body().externalLinks.map((link: { url: string }) => link.url),
        expectedUrls,
        query.toString()
      )
    }
    assert.equal(musicBrainzCalls, 0)
  })

  test('matched links retain distinct same-platform links and pass each artist credit intact', async ({
    client,
    assert,
    cleanup,
  }) => {
    const mbid = '12345678-1234-4234-8234-123456789abc'
    const sourceUrl = 'https://open.spotify.com/track/original'
    const catalogUrl = 'https://open.spotify.com/track/matched'
    let requestedId: string | undefined
    let requestedArtists: string[] | undefined
    class Catalog extends MusicBrainzExternalLinksPort {
      async fetchExternalLinks(id: string) {
        requestedId = id
        return [
          {
            platform: 'spotify',
            label: 'Spotify',
            category: 'stream' as const,
            url: catalogUrl,
            source: 'musicbrainz' as const,
          },
        ]
      }
    }
    class Platforms extends PlatformSearchPort {
      async search(artists: string[]) {
        requestedArtists = artists
        return []
      }
    }
    app.container.swap(
      GetExternalLinksUseCase,
      () => new GetExternalLinksUseCase(new Catalog(), new Platforms())
    )
    cleanup(() => app.container.restore(GetExternalLinksUseCase))
    const query = new URLSearchParams({ mbid, type: 'track', title: 'Song', sourceUrl })
    query.append('artists[]', 'Tyler, the Creator')
    query.append('artists[]', 'Earth, Wind & Fire')
    const response = await client.get(`/api/links?${query}`)
    response.assertStatus(200)
    assert.equal(requestedId, mbid)
    assert.deepEqual(requestedArtists, ['Tyler, the Creator', 'Earth, Wind & Fire'])
    assert.sameDeepMembers(
      response.body().externalLinks.map((link: { url: string }) => link.url),
      [sourceUrl, catalogUrl]
    )
  })
})
