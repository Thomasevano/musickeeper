import type { IRecordingMatch } from 'musicbrainz-api'
import { SearchPort, type SearchArtistFilter } from '#application/ports/search.port.js'
import { musicbrainzApi } from './musicbrainz_client.js'
import { type MusicItem, SearchType } from '#domain/music_item.js'
import { serializeMusicBrainzSearchResults } from '#infrastructure/serializers/musicbrainz/search_results_serializer.js'

function phrase(value: string): string {
  return `"${value.replace(/["\\]/g, '\\$&')}"`
}

function matchPriority(recording: IRecordingMatch, title: string, artists: SearchArtistFilter) {
  const requestedTitle = title.trim().toLowerCase()
  if (recording.title.toLowerCase() !== requestedTitle) return 0
  const version = recording.disambiguation
    ?.toLowerCase()
    .match(/\b(dj[\s\p{Pd}]*mix|megamix|excerpt|remix|instrumental|live)\b/u)?.[0]
  if (version && !requestedTitle.includes(version)) return 0
  const credits = recording['artist-credit'] ?? []
  const names = credits.flatMap((credit) => [
    (credit.name ?? credit.artist.name).toLowerCase(),
    credit.artist.name.toLowerCase(),
  ])
  const displayCredit = credits
    .map((credit) => (credit.name ?? credit.artist.name) + (credit.joinphrase ?? ''))
    .join('')
    .toLowerCase()
  const matchesArtist =
    typeof artists === 'string'
      ? names.includes(artists.toLowerCase()) || displayCredit === artists.toLowerCase()
      : artists.every((artist) => names.includes(artist.toLowerCase()))
  if (!matchesArtist) return 0

  // A compilation appearance does not invalidate a single linked to the same recording.
  const firstDate = recording['first-release-date']
  const hasSingle =
    !recording.video &&
    !recording.disambiguation &&
    firstDate &&
    recording.releases?.some(
      (release) =>
        release.status === 'Official' &&
        release.date === firstDate &&
        release.title.toLowerCase() === requestedTitle &&
        release['release-group']?.['primary-type'] === 'Single'
    )
  return hasSingle ? 2 : 1
}

export class MusicBrainzSearchAdapter extends SearchPort {
  constructor(private readonly mode: 'interactive' | 'automatic') {
    super()
  }

  async searchItem(
    query: string,
    type: SearchType,
    artist?: SearchArtistFilter
  ): Promise<MusicItem[]> {
    const titleField = type === SearchType.album ? 'release' : 'recording'
    const artistQuery =
      typeof artist === 'string'
        ? artist.trim() && `artist:${phrase(artist)}`
        : artist?.map((credit) => `artistname:${phrase(credit)}`).join(' AND ')
    const searchQuery =
      artistQuery && query.trim()
        ? `${titleField}:${phrase(query)} AND ${artistQuery}`
        : artistQuery || query

    const options = { query: searchQuery, limit: 10 }
    if (
      this.mode === 'interactive' &&
      titleField === 'recording' &&
      query.trim() &&
      artistQuery &&
      artist
    ) {
      options.query = `(${searchQuery}) OR (${searchQuery} AND isrc:[* TO *])^4`
      const response = await musicbrainzApi.search('recording', options)
      const seen = new Set<string>()
      const ranked = response.recordings
        .filter((recording) => {
          if (seen.has(recording.id)) return false
          seen.add(recording.id)
          return true
        })
        .map((recording) => ({ recording, priority: matchPriority(recording, query, artist) }))
      ranked.sort((a, b) => b.priority - a.priority)
      return serializeMusicBrainzSearchResults({
        ...response,
        recordings: ranked.slice(0, 10).map(({ recording }) => recording),
      })
    }

    const response =
      titleField === 'release'
        ? await musicbrainzApi.search('release', options)
        : await musicbrainzApi.search('recording', options)

    return serializeMusicBrainzSearchResults(response)
  }
}
