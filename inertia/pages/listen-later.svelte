<script lang="ts">
  import { tick } from 'svelte'
  import { MediaQuery } from 'svelte/reactivity'
  import { Select } from '$lib/components/ui/select/index.js'
  import * as Alert from '$lib/components/ui/alert/index.js'
  import * as Dialog from '$lib/components/ui/dialog/index.js'
  import * as Sheet from '$lib/components/ui/sheet/index.js'
  import { CornerDownLeft, Link2, Plus, Search, TriangleAlert, WifiOff } from '@lucide/svelte'
  import ConfirmMusicDialog from '~/components/ConfirmMusicDialog.svelte'
  import ListenLaterAddSheet from '~/components/ListenLaterAddSheet.svelte'
  import ListenLaterListTable from '~/components/ListenLaterListTable.svelte'
  import ListenLaterSearch from '~/components/ListenLaterSearch.svelte'
  import Button from '~/lib/components/ui/button/button.svelte'
  import Input from '~/lib/components/ui/input/input.svelte'
  import { createListManager } from '~/lib/list_manager.svelte'
  import { LinkPaste } from '~/lib/use_link_paste.svelte'
  import { registerUnsavedWork } from '~/lib/reload_guard'
  import { type ListenLaterItem, musicItemName } from '../../src/domain/music_item'
  import { library } from '~/lib/listen_later.svelte'
  import LibraryLayout from '../layouts/libraryLayout.svelte'

  let { title }: { title: string } = $props()
  const list = createListManager()
  const paste = new LinkPaste(list)
  const mobile = new MediaQuery('(width < 48rem)')
  let firstAdd = $state(false)
  let recovering = $state(false)
  const inlineAdd = $derived(firstAdd || recovering || (library.access === 'outdated' && !list.items.length))
  let sheetOpen = $state(false)
  let addMusicButton = $state<HTMLButtonElement | null>(null)
  let revealing = false
  let listTable = $state<ReturnType<typeof ListenLaterListTable>>()
  let listHeading = $state<HTMLHeadingElement>()
  let deleteTarget = $state<ListenLaterItem | null>(null)
  const deleteTargetName = $derived(deleteTarget ? musicItemName(deleteTarget) : '')

  let addMethod = $state<'paste' | 'search'>('paste')
  let draft = $state({ title: '', artist: '', type: 'track', origin: 'search-title' })
  let search = $state<ReturnType<typeof ListenLaterSearch>>()
  let searchGroup = $state<HTMLDivElement>()
  let isOffline = $state(typeof navigator !== 'undefined' ? !navigator.onLine : false)

  $effect(() => { void list.load() })

  $effect(() => {
    if (mobile.current && list.ready && !list.items.length) firstAdd = true
    if (mobile.current && library.access === 'blocked') recovering = true
  })

  $effect.pre(() => {
    const inline = !mobile.current || inlineAdd
    if (inline) {
      sheetOpen = false
      revealing = false
    }

    // Capture focus before the inline form and the sheet replace one another.
    const focused = document.activeElement
    if (!(focused instanceof HTMLElement) ||
      !(focused.closest('.add-form, .add-music-sheet') || focused === addMusicButton)) return
    void tick().then(() => {
      if (focused.isConnected || document.activeElement !== document.body) return
      if (!inline) {
        addMusicButton?.focus()
        return
      }
      const target = document.getElementById(focused.id) ??
        searchGroup?.querySelector<HTMLElement>('[aria-pressed="true"]')
      target?.focus()
    })
  })

  $effect(() => registerUnsavedWork(() => !!(draft.title || draft.artist || paste.hasUnsavedWork)))

  function closeAdd() {
    firstAdd = false
    recovering = false
    if (sheetOpen) {
      revealing = true
      sheetOpen = false
    }
  }

  async function revealSaved(id: string) {
    closeAdd()
    await tick()
    return listTable?.revealItem(id)
  }

  async function viewSaved(item: ListenLaterItem) {
    const target = await revealSaved(item.id)
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'center' })
  }
</script>

<svelte:window
  ononline={() => (isOffline = false)}
  onoffline={() => (isOffline = true)}
/>

{#snippet addForm()}
  <div bind:this={searchGroup} class="add-form min-w-0 space-y-3 pointer-coarse:[&_:is(button,input,select)]:min-h-11 pointer-coarse:[&_select]:text-base">
    <div class="flex flex-col gap-3 md:flex-row md:items-center md:gap-10">
      <div role="group" aria-label="Add method" class="flex rounded-md bg-muted p-0.5 md:w-fit">
        <Button
          variant="ghost"
          aria-pressed={addMethod === 'paste'}
          class="shrink-0 text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
          onclick={() => (addMethod = 'paste')}
        >
          <Link2 class="hidden md:block" aria-hidden="true" /> Paste link
        </Button>
        <Button
          variant="ghost"
          aria-pressed={addMethod === 'search'}
          class="min-w-0 flex-1 whitespace-normal text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
          onclick={() => (addMethod = 'search')}
        >
          <Search class="hidden md:block" aria-hidden="true" /> Search title or artist
        </Button>
      </div>
      {#if addMethod === 'search'}
        <div class="flex items-center gap-3">
          <label for="search-type" class="text-sm font-medium">Type</label>
          <Select id="search-type" bind:value={draft.type} onchange={() => search?.queryChanged()} disabled={isOffline || !list.ready}>
            <option value="track">Tracks</option>
            <option value="album">Albums</option>
          </Select>
        </div>
      {/if}
    </div>
    {#if addMethod === 'search'}
      <ListenLaterSearch bind:this={search} bind:draft {searchGroup} {isOffline} mobile={mobile.current} onView={viewSaved} />
    {:else}
      <form novalidate onsubmit={(event) => { event.preventDefault(); void paste.start() }}>
        <label for="link-url" class="mb-1.5 block text-sm font-medium">Music link URL</label>
        <div class="flex flex-col gap-3 md:flex-row">
          <Input
            id="link-url"
            type="url"
            autocomplete="off"
            bind:value={paste.url}
            placeholder="Paste a link from Spotify, YouTube, Apple Music, or SoundCloud…"
            class="h-11 min-w-0 md:flex-1 md:text-base"
            readonly={paste.loading}
            aria-describedby={paste.inputError ? 'link-url-error' : undefined}
            aria-invalid={paste.inputError ? 'true' : undefined}
          />
          <Button
            type="submit"
            class="h-11 md:min-w-40 aria-disabled:opacity-50"
            disabled={!paste.url.trim() || list.status !== 'loaded'}
            aria-disabled={library.access === 'outdated' || undefined}
            aria-busy={paste.loading}
          >
            {paste.loading ? 'Processing…' : 'Review link'} <CornerDownLeft aria-hidden="true" />
          </Button>
        </div>
        {#if paste.inputError}
          <p id="link-url-error" class="mt-2 text-sm text-destructive" role="alert">{paste.inputError}</p>
        {/if}
      </form>
    {/if}
  </div>
{/snippet}

{#snippet offlineNotice()}
  <Alert.Root variant="info" class="mb-4">
    <WifiOff />
    <Alert.Title>You're currently offline</Alert.Title>
    <Alert.Description>{library.access === 'outdated' ? 'Reconnect, then reload this tab to search again.' : 'Search is disabled until you reconnect.'}</Alert.Description>
  </Alert.Root>
{/snippet}

<LibraryLayout data={list.items} {title}>
  <div class="mx-auto w-full max-w-screen-2xl px-5 py-7 md:px-10 md:py-10">
    <h1 class="mb-5 text-2xl font-semibold md:mb-6 md:text-[2rem]">Listen Later</h1>
    {#if isOffline && !sheetOpen}
      {@render offlineNotice()}
    {/if}
    {#if !mobile.current || inlineAdd}
      {#if mobile.current && firstAdd}
        <p class="mb-4 text-sm text-muted-foreground">Your list is stored in this browser.</p>
      {/if}
      {@render addForm()}
      {#if mobile.current && list.items.length}
        <Button variant="outline" class="mt-4 w-full" onclick={async () => {
          closeAdd()
          await tick()
          listHeading?.focus()
        }}>Back to list</Button>
      {/if}
    {:else if list.items.length}
      <Sheet.Root bind:open={sheetOpen}>
        <Sheet.Trigger>
          {#snippet child({ props })}
            <Button {...props} bind:ref={addMusicButton} class="mb-3 w-full"><Plus aria-hidden="true" /> Add music</Button>
          {/snippet}
        </Sheet.Trigger>
        <ListenLaterAddSheet open={sheetOpen} onEscapeKeydown={(event) => search?.dismissResults(event)} onCloseAutoFocus={(event) => {
          event.preventDefault()
          if (!revealing) addMusicButton?.focus()
          revealing = false
        }}>
          {#if sheetOpen}
            {#if isOffline}{@render offlineNotice()}{/if}
            {@render addForm()}
          {/if}
        </ListenLaterAddSheet>
      </Sheet.Root>
    {/if}

    <div class="md:mt-9" class:hidden={mobile.current && inlineAdd && list.ready}>
      {#if library.access === 'blocked'}
        <Alert.Root variant="warning">
          <TriangleAlert aria-hidden="true" />
          <Alert.Title>Another tab is blocking your list</Alert.Title>
          <Alert.Description>
            Finish any edits in your other MusicKeeper tabs, then close or reload them.
            Your list will appear here automatically.
          </Alert.Description>
        </Alert.Root>
      {/if}
      {#if list.items.length > 0}
        <h2 bind:this={listHeading} tabindex="-1" class="sr-only focus:not-sr-only">Listen Later List</h2>
        <ListenLaterListTable
          bind:this={listTable}
          items={list.items}
          onDelete={(item) => (deleteTarget = item)}
          onToggleListen={list.toggleListened}
        />
      {:else if list.ready}
        <div class="flex h-64 items-center justify-center">
          <p class="text-pretty text-center text-sm text-muted-foreground">
            Add your first item by searching above or pasting a link from Spotify, YouTube, Apple
            Music, or SoundCloud.
          </p>
        </div>
      {:else if list.status === 'loading' && library.access !== 'blocked'}
        <p class="text-sm text-muted-foreground" role="status">Loading your list…</p>
      {:else if list.status === 'failed'}
        <p class="text-sm text-muted-foreground">Reload this page to try loading your list again.</p>
      {/if}
    </div>
  </div>
</LibraryLayout>

<ConfirmMusicDialog
  bind:open={paste.open}
  isLoading={paste.loading}
  error={paste.error}
  musicItem={paste.item}
  isSaving={paste.saving}
  listenLaterItems={list.items}
  onConfirm={async (item, mbid) => {
    await paste.confirm(item, mbid)
    if (mobile.current && !paste.open) {
      closeAdd()
      await tick()
      listHeading?.focus()
    }
  }}
  onCancel={paste.cancel}
  onViewExisting={revealSaved}
  onRetry={paste.fetchMetadata}
/>

<Dialog.Root
  open={!!deleteTarget}
  onOpenChange={(open) => {
    if (!open) deleteTarget = null
  }}
>
  <Dialog.Content interactOutsideBehavior="close" showCloseButton={false}>
    <Dialog.Header>
      <Dialog.Title>Are you sure?</Dialog.Title>
      <Dialog.Description>
        {deleteTargetName} will be permanently removed from your listen later list.
      </Dialog.Description>
    </Dialog.Header>
    {#if library.access === 'outdated'}
      <p role="alert" class="text-sm">This tab can no longer delete items. Cancel and reload to make changes.</p>
    {/if}
    <Dialog.Footer>
      <Button variant="outline" class="cursor-pointer" onclick={() => (deleteTarget = null)}
        >Cancel</Button
      >
      <Button
        variant="destructive"
        disabled={!list.ready}
        class="cursor-pointer"
        onclick={() => {
          if (deleteTarget) {
            void list.remove(deleteTarget)
            deleteTarget = null
          }
        }}
      >
        Confirm<span class="sr-only">, permanently remove {deleteTargetName}</span>
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
