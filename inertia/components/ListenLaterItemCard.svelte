<script lang="ts">
  import type { ListenLaterItem } from '../../src/domain/music_item'
  import type { PendingListenLaterItem } from './listen_later_columns'
  import DataTableActions from './data-table/data-table-actions.svelte'
  import DataTableStatusBadge from './data-table/data-table-status-badge.svelte'
  import DataTableTypeBadge from './data-table/data-table-type-badge.svelte'
  import DataTableTitleCell from './data-table/data-table-title-cell.svelte'
  import DataTableLinksCell from './data-table/data-table-links-cell.svelte'
  import CoverArt from './CoverArt.svelte'

  let { item, summary, highlighted, onDelete, onToggleListen }: {
    item: PendingListenLaterItem
    summary: string
    highlighted: boolean
    onDelete: (item: ListenLaterItem) => void
    onToggleListen: (item: ListenLaterItem) => void
  } = $props()
</script>

<article
  id={`mobile-item-${item.id}`}
  tabindex="-1"
  class={[
    'rounded-xl border bg-card p-3 shadow-sm focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
    highlighted ? 'bg-warning/20' : '',
  ].join(' ')}
>
  <span id={`mobile-row-summary-${item.id}`} class="sr-only" aria-hidden="true"
    >{summary}</span
  >
  <div class="flex items-start gap-3">
    <CoverArt
      src={item.coverArt}
      alt={`Cover of ${item.title}`}
      size="sm"
      class="shrink-0"
    />
    <div class="min-w-0 flex-1 leading-tight text-pretty">
      <DataTableTitleCell
        title={item.title}
        albumName={item.itemType === 'track'
          ? (item.albumName ?? null)
          : null}
      />
      <p class="text-muted-foreground mt-1 truncate text-sm text-pretty">
        {item.artists?.join(', ') || 'Unknown artist'}
      </p>
    </div>
    <DataTableActions
      {item}
      describedBy={`mobile-row-summary-${item.id}`}
      {onDelete}
      {onToggleListen}
    />
  </div>
  <div class="mt-3 flex flex-wrap items-center gap-2">
    <DataTableTypeBadge type={item.itemType} />
    <DataTableStatusBadge hasBeenListened={item.hasBeenListened} />
  </div>
  {#if item.externalLinksPending || item.externalLinks?.length}
    <div class="mt-3 border-t pt-3">
      <DataTableLinksCell
        {item}
        describedBy={`mobile-row-summary-${item.id}`}
      />
    </div>
  {/if}
</article>
