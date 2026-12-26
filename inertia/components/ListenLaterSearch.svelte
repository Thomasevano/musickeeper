<script lang="ts">
  import { untrack } from 'svelte'
  import Skeleton from '$lib/components/ui/skeleton/skeleton.svelte'
  import TrackItem from '~/components/trackItem.svelte'
  import Button from '~/lib/components/ui/button/button.svelte'
  import Input from '~/lib/components/ui/input/input.svelte'
  import { appFetch } from '~/lib/app_update.svelte'
  import { library } from '~/lib/listen_later.svelte'
  import { getListManager } from '~/lib/list_manager.svelte'
  import type { ListenLaterItem, MusicItem } from '../../src/domain/music_item'

  let { draft = $bindable(), isOffline, mobile, searchGroup, onView }: {
    draft: { title: string; artist: string; type: string; origin: string; results?: MusicItem[] }
    isOffline: boolean
    mobile: boolean
    searchGroup: HTMLDivElement | undefined
    onView: (item: ListenLaterItem) => void
  } = $props()

  const list = getListManager()
  const results = $derived(draft.results ?? [])
  let failed = $state(false)
  const searchStatus = $derived(draft.results ? 'done' : failed ? 'failed' : 'pending')
  let dismissed = $state(false)
  let retry = $state(0)
  const searchRequest = $derived({ q: draft.title.trim(), artist: draft.artist.trim(), type: draft.type, retry })
  let resultsList = $state<HTMLUListElement>()
  const searchReadOnly = $derived(library.access === 'outdated')
  const searchDisabled = $derived(!searchReadOnly && (isOffline || !list.ready))
  const aboveThreshold = $derived(draft.title.trim().length >= 2 || draft.artist.trim().length >= 2)
  const localMatches = $derived(results.filter((item) => list.isSavingResult(item.id) || list.findSavedResult(item)))
  const matches = $derived(isOffline ? localMatches : results)
  const canShowResults = $derived(list.ready && aboveThreshold && (!isOffline || matches.length > 0))
  const panelOpen = $derived(canShowResults && !dismissed)
  const resultKind = $derived(draft.type === 'album' ? 'album' : 'track')
  const resultCount = $derived(`${matches.length} ${resultKind}${matches.length === 1 ? '' : 's'}`)
  const searchMessage = $derived(
    searchStatus === 'pending' ? 'Searching…' : searchStatus === 'failed' ? 'Search failed.' :
      matches.length ? resultCount : 'No results found for your search.'
  )
  const searchHint = $derived(searchReadOnly
    ? 'Reload to search again. You can still copy your search text.'
    : 'Enter at least 2 characters in either field. Press the down arrow key to reach results.')

  $effect(() => {
    if (isOffline || !panelOpen) return
    const { q, artist, type } = searchRequest
    // Keep local actions on reconnect or remount. Results and saves must not trigger searches.
    if (untrack(() => localMatches.length)) return
    draft.results = undefined
    failed = false
    const query = new URLSearchParams({ type })
    if (q) query.set('q', q)
    if (artist) query.set('artist', artist)
    const controller = new AbortController()
    const timer = setTimeout(() => void fetchResults(query, controller.signal), 300)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  })

  async function fetchResults(query: URLSearchParams, signal: AbortSignal) {
    try {
      const response = await appFetch(`/library/listen-later?${query}`, {
        signal,
        headers: { Accept: 'application/json' },
      })
      if (!response.ok) throw new Error('Search failed')
      const data = await response.json()
      if (signal.aborted) return
      draft.results = data.serializedItems
    } catch (error) {
      if (signal.aborted) return
      console.error('Error fetching data from music provider:', error)
      failed = true
    }
  }

  export function queryChanged() {
    draft.results = undefined
    dismissed = false
  }

  function focusOrigin() {
    const selector = isOffline ? '[aria-pressed="true"]' : `#${draft.origin}`
    searchGroup?.querySelector<HTMLElement>(selector)?.focus()
  }

  export function dismissResults(event: KeyboardEvent) {
    if (!panelOpen || event.isComposing) return
    event.preventDefault()
    dismissed = true
    focusOrigin()
  }

  function dismissOutside(event: Event) {
    if (!mobile && panelOpen && event.target instanceof Node && !searchGroup?.contains(event.target)) {
      dismissed = true
    }
  }

  function resultActions() {
    return Array.from(resultsList?.querySelectorAll<HTMLButtonElement>('[data-search-action]') ?? [])
  }

  function handleInputKeydown(event: KeyboardEvent) {
    if (event.isComposing) return
    if (event.key !== 'ArrowDown' || !aboveThreshold || !list.ready || isOffline) return
    const first = resultActions()[0]
    if (dismissed || first) {
      event.preventDefault()
      if (dismissed) dismissed = false
      else first?.focus()
    }
  }

  function handleResultKeydown(event: KeyboardEvent) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    event.preventDefault()
    const buttons = resultActions()
    const index = buttons.findIndex((button) => button === event.currentTarget)
    if (event.key === 'ArrowUp' && index === 0) {
      focusOrigin()
    } else {
      buttons[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus()
    }
  }
</script>

<svelte:window
  onpointerdown={dismissOutside}
  onfocusin={dismissOutside}
  onkeydown={(event) => {
    if (event.key === 'Escape' && event.target instanceof Node && searchGroup?.contains(event.target)) {
      dismissResults(event)
    }
  }}
/>

<div class="relative">
  <div class="grid gap-4 md:grid-cols-2">
    <div class="min-w-0">
      <label for="search-title" class="mb-1.5 block text-sm font-medium">Song or album title</label>
      <Input
        id="search-title"
        bind:value={draft.title}
        placeholder="Song or album title"
        autocomplete="off"
        disabled={searchDisabled}
        readonly={searchReadOnly}
        aria-describedby="search-hint"
        onfocus={() => (draft.origin = 'search-title')}
        oninput={queryChanged}
        onkeydown={handleInputKeydown}
        class="h-11 md:text-base"
      />
    </div>
    <div class="min-w-0">
      <label for="search-artist" class="mb-1.5 block text-sm font-medium">Artist name</label>
      <Input
        id="search-artist"
        bind:value={draft.artist}
        placeholder="Artist name"
        autocomplete="off"
        disabled={searchDisabled}
        readonly={searchReadOnly}
        aria-describedby="search-hint"
        onfocus={() => (draft.origin = 'search-artist')}
        oninput={queryChanged}
        onkeydown={handleInputKeydown}
        class="h-11 md:text-base"
      />
    </div>
  </div>
  <p class="sr-only" role="status">{panelOpen ? searchMessage : ''}</p>
  {#if panelOpen}
    <div
      id="search-results-scroll"
      role="region"
      aria-label="Search results"
      class="mt-3 min-w-0 scroll-py-2 md:absolute md:inset-x-0 md:top-full md:z-10 md:mt-1.5 md:max-h-[min(22rem,55dvh)] md:overflow-y-auto md:rounded-lg md:border md:bg-popover md:px-4 md:shadow-lg"
    >
      <div class="flex flex-wrap items-center justify-between gap-2 py-3 text-sm text-muted-foreground">
        <p>{searchMessage}</p>
        {#if searchStatus === 'failed'}
          <Button size="sm" variant="outline" onclick={() => {
            focusOrigin()
            retry += 1
          }}>Retry search</Button>
        {/if}
      </div>
      {#if searchStatus === 'pending'}
        <div aria-hidden="true" class="flex items-center gap-3 border-t py-3 md:px-2">
          <Skeleton class="size-10 shrink-0 motion-reduce:animate-none" />
          <Skeleton class="h-5 w-36 max-w-full motion-reduce:animate-none" />
        </div>
      {:else if matches.length}
        <ul id="search-results-list" bind:this={resultsList} aria-label="Matches" class="divide-y border-t md:mb-1 md:border-t-0">
          {#each matches as item (item.id)}
            <TrackItem {item} onView={(saved) => { dismissed = true; onView(saved) }} onkeydown={handleResultKeydown} />
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</div>
<div class="md:h-6">
  <p id="search-hint" class="text-sm text-muted-foreground" class:sr-only={!searchReadOnly && (isOffline || aboveThreshold)}>
    {isOffline && !searchReadOnly ? 'Search is disabled until you reconnect.' : searchHint}
  </p>
  {#if canShowResults && dismissed}
    <Button variant="link" size="sm" class="relative z-10 p-0 md:h-6" onclick={() => {
      focusOrigin()
      dismissed = false
    }}>Show results</Button>
  {/if}
</div>
