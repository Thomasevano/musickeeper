import type { ColumnDef } from '@tanstack/table-core'
import type { ListenLaterItem } from '../../src/domain/music_item'
import { renderComponent } from '$lib/components/ui/data-table/index.js'
import DataTableSortHeader from './data-table/data-table-sort-header.svelte'
import DataTableActions from './data-table/data-table-actions.svelte'
import DataTableStatusBadge from './data-table/data-table-status-badge.svelte'
import DataTableTypeBadge from './data-table/data-table-type-badge.svelte'
import DataTableTitleCell from './data-table/data-table-title-cell.svelte'
import DataTableLinksCell from './data-table/data-table-links-cell.svelte'
import CoverArt from './CoverArt.svelte'

export type PendingListenLaterItem = ListenLaterItem & { externalLinksPending?: boolean }

export function formatDate(value: Date | number | string | null | undefined) {
  if (!value) return '-'
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime())
    ? '-'
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

export const columnLabels: Record<string, string> = {
  cover: 'Cover',
  itemType: 'Type',
  title: 'Title',
  artists: 'Artists',
  addedAt: 'Added',
  releaseDate: 'Released',
  links: 'Links',
}

export function createColumns(
  onDelete: (item: ListenLaterItem) => void,
  onToggleListen: (item: ListenLaterItem) => void
): ColumnDef<PendingListenLaterItem>[] {
  return [
    {
      accessorKey: 'hasBeenListened',
      header: 'Status',
      enableHiding: false,
      enableSorting: false,
      filterFn: (row, _columnId, filterValue) => {
        if (filterValue === 'all') return true
        if (filterValue === 'listened') return row.original.hasBeenListened === true
        if (filterValue === 'not_listened') return row.original.hasBeenListened === false
        return true
      },
      cell: ({ row }) =>
        renderComponent(DataTableStatusBadge, {
          hasBeenListened: row.original.hasBeenListened,
        }),
    },
    {
      id: 'cover',
      header: 'Cover',
      enableSorting: false,
      enableHiding: true,
      cell: ({ row }) =>
        renderComponent(CoverArt, {
          src: row.original.coverArt,
          alt: `Cover of ${row.original.title}`,
          size: 'sm',
          class: 'mx-auto',
        }),
    },
    {
      accessorKey: 'itemType',
      header: 'Type',
      enableSorting: false,
      filterFn: (row, _columnId, filterValue) => {
        if (filterValue === 'all') return true
        return row.original.itemType === filterValue
      },
      cell: ({ row }) =>
        renderComponent(DataTableTypeBadge, {
          type: row.original.itemType,
        }),
    },
    {
      accessorKey: 'title',
      // The title is the row header, so hiding it would leave rows unidentifiable.
      enableHiding: false,
      header: ({ column }) => renderComponent(DataTableSortHeader, { column, label: 'Title' }),
      cell: ({ row }) =>
        renderComponent(DataTableTitleCell, {
          title: row.original.title,
          albumName: row.original.itemType === 'track' ? (row.original.albumName ?? null) : null,
        }),
    },
    {
      id: 'artists',
      header: ({ column }) => renderComponent(DataTableSortHeader, { column, label: 'Artists' }),
      accessorFn: (row) => row.artists?.join(', ') ?? '',
      cell: ({ row }) => row.original.artists?.join(', ') ?? '',
    },
    {
      accessorKey: 'addedAt',
      header: ({ column }) => renderComponent(DataTableSortHeader, { column, label: 'Added' }),
      sortingFn: (a, b) => {
        const aDate =
          a.original.addedAt instanceof Date
            ? a.original.addedAt.getTime()
            : Number(a.original.addedAt)
        const bDate =
          b.original.addedAt instanceof Date
            ? b.original.addedAt.getTime()
            : Number(b.original.addedAt)
        return aDate - bDate
      },
      cell: ({ row }) => formatDate(row.original.addedAt),
    },
    {
      accessorKey: 'releaseDate',
      header: ({ column }) => renderComponent(DataTableSortHeader, { column, label: 'Released' }),
      enableHiding: true,
      sortingFn: (a, b) => {
        const aDate = a.original.releaseDate ? new Date(a.original.releaseDate).getTime() : 0
        const bDate = b.original.releaseDate ? new Date(b.original.releaseDate).getTime() : 0
        return aDate - bDate
      },
      cell: ({ row }) => formatDate(row.original.releaseDate),
    },
    {
      id: 'links',
      header: 'Links',
      enableHiding: true,
      enableSorting: false,
      cell: ({ row }) =>
        renderComponent(DataTableLinksCell, {
          item: row.original,
          describedBy: `row-summary-${row.original.id}`,
        }),
    },
    {
      id: 'actions',
      enableHiding: false,
      enableSorting: false,
      cell: ({ row }) =>
        renderComponent(DataTableActions, {
          item: row.original,
          describedBy: `row-summary-${row.original.id}`,
          onDelete,
          onToggleListen,
        }),
    },
  ]
}
