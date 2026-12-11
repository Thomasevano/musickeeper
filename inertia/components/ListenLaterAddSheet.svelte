<script lang="ts">
  import type { Snippet } from 'svelte'
  import * as Sheet from '$lib/components/ui/sheet/index.js'

  let { children, open, onEscapeKeydown, onCloseAutoFocus }: {
    children: Snippet
    open: boolean
    onEscapeKeydown: (event: KeyboardEvent) => void
    onCloseAutoFocus: (event: Event) => void
  } = $props()

  let sheet = $state<HTMLDivElement | null>(null)
  let layer = $state<HTMLDivElement>()

  $effect(() => {
    const content = sheet
    const viewport = window.visualViewport
    if (!open || !viewport || !content) return
    // Safari can resize only the visual viewport when its keyboard opens.
    function fitViewport() {
      if (!content || !viewport) return
      if (viewport.scale === 1) {
        content.style.setProperty('--add-viewport-height', `${viewport.height}px`)
        content.style.setProperty('--add-viewport-top', `${viewport.offsetTop}px`)
      } else {
        content.style.removeProperty('--add-viewport-height')
        content.style.removeProperty('--add-viewport-top')
      }
    }
    fitViewport()
    viewport.addEventListener('resize', fitViewport)
    viewport.addEventListener('scroll', fitViewport)
    return () => {
      viewport.removeEventListener('resize', fitViewport)
      viewport.removeEventListener('scroll', fitViewport)
    }
  })
</script>

<!-- Keep both sheet layers below the existing paste review dialog. -->
<div bind:this={layer} class="relative z-40"></div>
<Sheet.Content
  side="bottom"
  portalProps={{ to: layer }}
  bind:ref={sheet}
  class="add-music-sheet flex flex-col gap-0 rounded-t-2xl p-0"
  {onEscapeKeydown}
  onkeydown={(event) => {
    // Let the input method handle Escape before the dialog's document listener sees it.
    if (event.isComposing && event.key === 'Escape') event.stopPropagation()
  }}
  {onCloseAutoFocus}
  onOpenAutoFocus={(event) => {
    event.preventDefault()
    sheet?.focus()
  }}
>
  <Sheet.Header class="shrink-0 px-5 pb-4 pt-6 pe-16 text-start">
    <Sheet.Title class="text-2xl">Add music</Sheet.Title>
    <Sheet.Description class="sr-only">Paste a link or search for a track or album.</Sheet.Description>
  </Sheet.Header>
  <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
    {@render children()}
  </div>
</Sheet.Content>

<style>
  :global(.add-music-sheet) {
    --sheet-gap: calc(2.25rem + env(safe-area-inset-top));
    top: calc(var(--add-viewport-top, 0px) + var(--sheet-gap));
    bottom: auto;
    height: calc(var(--add-viewport-height, 100dvh) - var(--sheet-gap));
    padding-inline: env(safe-area-inset-left) env(safe-area-inset-right);
  }

  /* Keep the 44px Close button and the first visible result clear of confirmations. */
  :global(body:has(.add-music-sheet) [data-sonner-toast][data-y-position='top']) {
    max-width: calc(100vw - 5.25rem - env(safe-area-inset-right));
  }

  :global(body:has(.add-music-sheet) [data-sonner-toast][data-y-position='top'] [data-title]) {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow: hidden;
  }
</style>
