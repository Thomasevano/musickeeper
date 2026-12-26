<script lang="ts">
  import { tick } from 'svelte'
  import ChevronDownIcon from '@lucide/svelte/icons/chevron-down'
  import {
    type ColumnFiltersState,
    type PaginationState,
    type SortingState,
    type VisibilityState,
    getCoreRowModel,
    getFilteredRowModel,
    getPaginationRowModel,
    getSortedRowModel,
  } from '@tanstack/table-core'
  import { rowIn, rowOut } from './data-table/data_table_row_transitions.js'
  import ListenLaterItemCard from './ListenLaterItemCard.svelte'
  import { columnLabels, createColumns, formatDate, type PendingListenLaterItem } from './listen_later_columns'
  import * as Table from '$lib/components/ui/table/index.js'
  import { Button } from '$lib/components/ui/button/index.js'
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js'
  import { Select } from '$lib/components/ui/select/index.js'
  import { FlexRender, createSvelteTable } from '$lib/components/ui/data-table/index.js'
  import type { ListenLaterItem } from '../../src/domain/music_item'

  let {
    items,
    onDelete,
    onToggleListen,
  }: {
    items: PendingListenLaterItem[]
    onDelete: (item: ListenLaterItem) => void
    onToggleListen: (item: ListenLaterItem) => void
  } = $props()

  const statusFilterOptions = [
    { value: 'all', label: 'All' },
    { value: 'listened', label: 'Listened' },
    { value: 'not_listened', label: 'Not listened' },
  ]

  const typeFilterOptions = [
    { value: 'all', label: 'All' },
    { value: 'track', label: 'Tracks' },
    { value: 'album', label: 'Albums' },
  ]

  type MobileSort = 'artists_desc' | 'artists_asc' | 'added_desc' | 'added_asc'

  const mobileSortOptions: { value: MobileSort; label: string; sorting: SortingState }[] = [
    { value: 'artists_desc', label: 'Artists (Z–A)', sorting: [{ id: 'artists', desc: true }] },
    { value: 'artists_asc', label: 'Artists (A–Z)', sorting: [{ id: 'artists', desc: false }] },
    { value: 'added_desc', label: 'Added (newest)', sorting: [{ id: 'addedAt', desc: true }] },
    { value: 'added_asc', label: 'Added (oldest)', sorting: [{ id: 'addedAt', desc: false }] },
  ]

  /**
   * A row's only tab stops are its links and its menu, and a link names its
   * platform and nothing else: "Spotify" never says which recording it streams,
   * and the status, type, artists and date live in cells Tab jumps straight
   * over. Every control in a row is described by this, so the row arrives with
   * the control that belongs to it.
   */
  function rowSummary(item: ListenLaterItem) {
    const album = item.itemType === 'track' && item.albumName ? ` from ${item.albumName}` : ''
    return [
      `${item.title}${album}`,
      `${item.itemType} by ${item.artists?.join(', ') || 'Unknown artist'}`,
      item.hasBeenListened ? 'listened' : 'not listened',
      `added ${formatDate(item.addedAt)}`,
    ].join(', ')
  }

  const columns = createColumns((item) => onDelete(item), (item) => onToggleListen(item))

  let pagination = $state<PaginationState>({ pageIndex: 0, pageSize: 20 })
  let sorting = $state<SortingState>([])
  let columnFilters = $state<ColumnFiltersState>([])
  let columnVisibility = $state<VisibilityState>({ releaseDate: false })
  let highlightedItemId = $state<string | null>(null)

  $effect(() => {
    if (!highlightedItemId) return
    const timeout = setTimeout(() => {
      highlightedItemId = null
    }, 3000)
    return () => clearTimeout(timeout)
  })

  const statusFilter = $derived(
    (columnFilters.find((filter) => filter.id === 'hasBeenListened')?.value as string | undefined) ??
      'all'
  )
  const typeFilter = $derived(
    (columnFilters.find((filter) => filter.id === 'itemType')?.value as string | undefined) ?? 'all'
  )

  const table = createSvelteTable({
    get data() {
      return items
    },
    columns,
    // Link backfill must not move the page after revealItem has focused a row.
    autoResetPageIndex: false,
    state: {
      get pagination() {
        return pagination
      },
      get sorting() {
        return sorting
      },
      get columnVisibility() {
        return columnVisibility
      },
      get columnFilters() {
        return columnFilters
      },
    },
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    onPaginationChange: (updater) => {
      if (typeof updater === 'function') {
        pagination = updater(pagination)
      } else {
        pagination = updater
      }
    },
    onSortingChange: (updater) => {
      if (typeof updater === 'function') {
        sorting = updater(sorting)
      } else {
        sorting = updater
      }
      table.setPageIndex(0)
    },
    onColumnFiltersChange: (updater) => {
      if (typeof updater === 'function') {
        columnFilters = updater(columnFilters)
      } else {
        columnFilters = updater
      }
      table.setPageIndex(0)
    },
    onColumnVisibilityChange: (updater) => {
      if (typeof updater === 'function') {
        columnVisibility = updater(columnVisibility)
      } else {
        columnVisibility = updater
      }
    },
  })

  $effect(() => {
    const lastPage = Math.max(0, table.getPageCount() - 1)
    if (pagination.pageIndex > lastPage) table.setPageIndex(lastPage)
  })

  export async function revealItem(id: string) {
    const position = () =>
      table.getPrePaginationRowModel().rows.findIndex((row) => row.original.id === id)
    let index = position()
    if (index < 0) {
      const row = table.getCoreRowModel().rows.find((entry) => entry.original.id === id)
      if (!row) return null
      table.setColumnFilters((filters) =>
        filters.filter((filter) => row.columnFilters[filter.id] !== false)
      )
      index = position()
    }
    if (index < 0) return null
    table.setPageIndex(Math.floor(index / pagination.pageSize))
    highlightedItemId = id
    await tick()

    const card = document.getElementById(`mobile-item-${id}`)
    return card?.getClientRects().length ? card : document.getElementById(`item-${id}`)
  }

  function handleStatusFilterChange(value: string) {
    if (value === 'all') {
      table.getColumn('hasBeenListened')?.setFilterValue(undefined)
    } else {
      table.getColumn('hasBeenListened')?.setFilterValue(value)
    }
  }

  function handleTypeFilterChange(value: string) {
    if (value === 'all') {
      table.getColumn('itemType')?.setFilterValue(undefined)
    } else {
      table.getColumn('itemType')?.setFilterValue(value)
    }
  }

  function handleMobileSortChange(value: string) {
    const selectedOption = mobileSortOptions.find((option) => option.value === value)
    if (!selectedOption) return
    table.setSorting(selectedOption.sorting)
  }

  const selectedMobileSortOption = $derived(
    mobileSortOptions.find(
      (option) =>
        option.sorting.length === sorting.length &&
        option.sorting.every(
          (entry, index) => entry.id === sorting[index]?.id && entry.desc === sorting[index]?.desc
        )
    )
  )

  const mobileSort = $derived<MobileSort | 'custom'>(
    sorting.length === 0 ? 'added_asc' : (selectedMobileSortOption?.value ?? 'custom')
  )

  const mobileSortLabel = $derived(
    mobileSortOptions.find((option) => option.value === mobileSort)?.label ??
      sorting
        .map(
          (entry) =>
            `${columnLabels[entry.id] ?? entry.id} (${entry.desc ? 'descending' : 'ascending'})`
        )
        .join(', ')
  )

  // Sorting rewrites the row order under the reader with no focus change, so the
  // new order has to be spoken. Empty until the first sort: a live region that
  // arrives already full announces nothing anyway.
  const sortAnnouncement = $derived(
    sorting
      .map(
        (entry) =>
          `Sorted by ${columnLabels[entry.id] ?? entry.id}, ${
            entry.desc ? 'descending' : 'ascending'
          }`
      )
      .join(', ')
  )
</script>

<div class="w-full">
  <p id="sort-announcement" class="sr-only" role="status">{sortAnnouncement}</p>
  <p class="sr-only" role="status" aria-atomic="true">
    {items.some((item) => item.externalLinksPending) ? 'Fetching links…' : ''}
  </p>
  <div class="flex flex-wrap items-center gap-2 py-4">
    <!-- Status filter -->
    <label class="flex w-full items-center gap-2 md:w-[190px]">
      <span class="text-sm font-medium">Status</span>
      <Select
        class="min-w-0 flex-1"
        value={statusFilter}
        onchange={(event) => handleStatusFilterChange(event.currentTarget.value)}
      >
        {#each statusFilterOptions as option (option.value)}
          <option value={option.value}>{option.label}</option>
        {/each}
      </Select>
    </label>

    <!-- Type filter -->
    <label class="flex w-full items-center gap-2 md:w-[180px]">
      <span class="text-sm font-medium">Type</span>
      <Select
        class="min-w-0 flex-1"
        value={typeFilter}
        onchange={(event) => handleTypeFilterChange(event.currentTarget.value)}
      >
        {#each typeFilterOptions as option (option.value)}
          <option value={option.value}>{option.label}</option>
        {/each}
      </Select>
    </label>

    <!-- Mobile sort -->
    <label class="flex w-full items-center gap-2 md:hidden">
      <span class="text-sm font-medium">Sort</span>
      <Select
        class="min-w-0 flex-1"
        value={mobileSort}
        onchange={(event) => handleMobileSortChange(event.currentTarget.value)}
      >
        {#if mobileSort === 'custom'}
          <!-- The desktop table can sort by a column the phone offers no option
               for. Naming that order keeps the control honest; disabled because
               choosing it again would change nothing. -->
          <option value="custom" disabled>{mobileSortLabel}</option>
        {/if}
        {#each mobileSortOptions as option (option.value)}
          <option value={option.value}>{option.label}</option>
        {/each}
      </Select>
    </label>

    <!-- Column visibility toggle (desktop table only; mobile cards ignore column visibility) -->
    <div class="hidden md:ml-auto md:block">
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <Button {...props} variant="outline">
              Columns <ChevronDownIcon class="ml-2 size-4" />
            </Button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end">
          {#each table.getAllColumns().filter((col) => col.getCanHide()) as column (column.id)}
            <DropdownMenu.CheckboxItem
              class="capitalize"
              closeOnSelect={false}
              bind:checked={() => column.getIsVisible(), (v) => column.toggleVisibility(!!v)}
            >
              {columnLabels[column.id] ?? column.id}
            </DropdownMenu.CheckboxItem>
          {/each}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
    </div>
  </div>

  <div class="hidden overflow-x-auto rounded-md border md:block">
    <Table.Root>
      <Table.Header>
        {#each table.getHeaderGroups() as headerGroup (headerGroup.id)}
          <Table.Row>
            {#each headerGroup.headers as header (header.id)}
              <Table.Head
                aria-sort={header.column.getCanSort()
                  ? header.column.getIsSorted() === 'asc'
                    ? 'ascending'
                    : header.column.getIsSorted() === 'desc'
                      ? 'descending'
                      : 'none'
                  : undefined}
              >
                {#if !header.isPlaceholder}
                  <FlexRender
                    content={header.column.columnDef.header}
                    context={header.getContext()}
                  />
                {/if}
              </Table.Head>
            {/each}
          </Table.Row>
        {/each}
      </Table.Header>
      <!-- A page/filter change replaces the view. Only changes within that view should
           animate rows: outgoing rows must not displace the row we're about to focus. -->
      {#key `${pagination.pageIndex}:${statusFilter}:${typeFilter}`}
        <Table.Body>
          {#each table.getRowModel().rows as row (row.original.id)}
            <!-- Raw <tr> instead of <Table.Row>: Svelte transition directives (in:/out:) only work on
                 HTML elements, not components. Classes mirror table-row.svelte exactly. -->
            <tr
              id={`item-${row.original.id}`}
              tabindex="-1"
              data-slot="table-row"
              data-state={highlightedItemId === row.original.id ? 'highlighted' : undefined}
              class={[
                'hover:bg-muted/50 data-[state=selected]:bg-muted border-b transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
                highlightedItemId === row.original.id ? 'bg-warning/20' : '',
              ].join(' ')}
              in:rowIn
              out:rowOut
            >
              {#each row.getVisibleCells() as cell (cell.id)}
                {#if cell.column.id === 'title'}
                  <!-- Raw <th scope="row"> instead of <Table.Cell>: the title is what names the
                       row, so reading down any other column announces it first. Classes mirror
                       table-cell.svelte, plus the font-normal that undoes a <th>'s default bold. -->
                  <th
                    scope="row"
                    data-slot="table-cell"
                    class="p-2 text-left align-middle font-normal whitespace-nowrap"
                  >
                    <!-- Hidden from the reading order but reachable by id: every control in the
                         row points at it with aria-describedby, and a description target is
                         still read when it is aria-hidden. Left in the order it would say the
                         row twice to anyone walking the cells. -->
                    <span id={`row-summary-${row.original.id}`} class="sr-only" aria-hidden="true"
                      >{rowSummary(row.original)}</span
                    >
                    <FlexRender content={cell.column.columnDef.cell} context={cell.getContext()} />
                  </th>
                {:else}
                  <Table.Cell>
                    <FlexRender content={cell.column.columnDef.cell} context={cell.getContext()} />
                  </Table.Cell>
                {/if}
              {/each}
            </tr>
          {:else}
            <Table.Row>
              <Table.Cell colspan={columns.length} class="h-24 text-center">No results.</Table.Cell>
            </Table.Row>
          {/each}
        </Table.Body>
      {/key}
    </Table.Root>
  </div>

  <div class="space-y-3 md:hidden">
    {#each table.getRowModel().rows as row (row.original.id)}
      <ListenLaterItemCard
        item={row.original}
        summary={rowSummary(row.original)}
        highlighted={highlightedItemId === row.original.id}
        {onDelete}
        {onToggleListen}
      />
    {:else}
      <div class="rounded-lg border p-6 text-center text-sm text-muted-foreground">No results.</div>
    {/each}
  </div>

  <div class="flex items-center justify-end space-x-2 pt-4">
    <div class="text-muted-foreground flex-1 text-sm tabular-nums">
      {table.getFilteredRowModel().rows.length} item(s)
    </div>
    <div class="flex items-center gap-3">
      <span class="text-muted-foreground text-sm tabular-nums">
        Page {table.getState().pagination.pageIndex + 1} of {table.getPageCount()}
      </span>
      <div class="space-x-2">
        <Button
          variant="outline"
          size="sm"
          onclick={() => table.previousPage()}
          disabled={!table.getCanPreviousPage()}
        >
          Previous
        </Button>
        <Button
          variant="outline"
          size="sm"
          onclick={() => table.nextPage()}
          disabled={!table.getCanNextPage()}
        >
          Next
        </Button>
      </div>
    </div>
  </div>
</div>
