<script lang="ts">
  import type { ListenLaterItem, MusicItem } from '../../src/domain/music_item.js'
  import CoverArt from '~/components/CoverArt.svelte'
  import Button from '~/lib/components/ui/button/button.svelte'
  import { getListManager } from '~/lib/list_manager.svelte.js'

  let { item, onView, onkeydown }: {
    item: MusicItem
    onView: (saved: ListenLaterItem) => void
    onkeydown: (event: KeyboardEvent) => void
  } = $props()

  const list = getListManager()
  const saved = $derived(list.findSavedResult(item))
  const saving = $derived(list.isSavingResult(item.id))
  const action = $derived(saved ? 'View in list' : saving ? 'Saving…' : 'Add')
  const credits = $derived(item.artists.join(', ') || 'Unknown artist')
  const release = $derived([
    item.itemType === 'track' && item.albumName,
    item.releaseDate,
  ].filter(Boolean).join(' · '))
</script>

<li class="flex min-w-0 items-center gap-2.5 rounded-sm py-3 has-focus-visible:bg-accent has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-ring md:px-2">
  <CoverArt src={item.coverArt} alt="" size="xs" class="shrink-0" />
  <div class="min-w-0 flex-1 [overflow-wrap:anywhere]">
    <p class="font-semibold leading-tight">{item.title}</p>
    <p class="mt-1 text-sm leading-tight text-muted-foreground">
      {release ? `${credits} · ${release}` : credits}
    </p>
  </div>
  <Button
    variant="outline"
    size="sm"
    class="min-w-11 shrink-0 focus-visible:ring-0 focus-visible:ring-offset-0 aria-disabled:opacity-50"
    aria-disabled={saving || undefined}
    aria-busy={saving || undefined}
    data-search-action
    {onkeydown}
    onclick={() => saved ? onView(saved) : void list.addFromSearch(item)}
  >
    {action}<span class="sr-only">: {item.title} by {credits}{#if item.itemType === 'track' && item.albumName}, {item.albumName}{/if}{#if item.releaseDate}, {item.releaseDate}{/if}</span>
  </Button>
</li>
