<script lang="ts">
  import { mode } from 'mode-watcher'
  import { MediaQuery } from 'svelte/reactivity'

  const isDesktop = new MediaQuery('min-width: 80rem') // Tailwind's xl breakpoint
  const mediaMode = $derived(mode.current === 'dark' ? 'dark' : 'light')
  const savedCaptureAlt = 'To Pimp a Butterfly in the list, marked listened, with platform links.'
</script>

{#snippet themedCapture(
  src: (theme: string) => string,
  alt: string,
  width: number,
  height: number,
  classes: string
)}
  <!-- The initial theme class selects the image before Svelte hydrates. -->
  {#each ['light', 'dark'] as theme}
    <img
      src={src(theme)}
      {alt}
      {width}
      {height}
      loading="lazy"
      class={[classes, theme === 'dark' ? 'hidden dark:block' : 'dark:hidden']}
    />
  {/each}
{/snippet}

<section id="how-it-works" tabindex="-1" class="py-12 xl:py-[72px]">
  <div class="mx-auto flex max-w-[1120px] flex-col gap-5 xl:grid xl:grid-cols-[372px_700px] xl:items-center xl:gap-12">
    <div class="flex flex-col gap-5">
      <h2 class="text-[32px] font-medium leading-[37px] tracking-[-0.8px] xl:text-[40px] xl:leading-[45px] xl:tracking-[-1.4px]">
        A link or a title.<br />That’s all you need.
      </h2>
      <p class="text-[16px] leading-[26px] text-muted-foreground xl:hidden">
        Choose Albums, search by title and artist, then tap the matching item. Mark it listened
        from the item menu when you’re done.
      </p>
      <p class="hidden text-[16px] leading-[26px] text-muted-foreground xl:block">
        Search for an album by title and artist, then click the matching item to add it.
        <br /><br />
        When you’ve listened, mark it from the item menu. Your links stay in the list.
      </p>
      <p class="hidden text-[14px] leading-[22px] text-muted-foreground xl:block">
        Have a music link instead?<br />Paste it to save a specific release.
      </p>
    </div>

    <div class="flex max-w-[342px] flex-col gap-[14px] xl:hidden">
      <p class="text-[12px] text-muted-foreground">To Pimp a Butterfly · Added from search</p>
      {@render themedCapture(
        (theme) => `/landing/tpab-listened-${theme}-mobile.png`,
        savedCaptureAlt,
        716,
        386,
        'h-auto w-full rounded-[5px]'
      )}
      <p class="text-[14px] leading-[22px] text-muted-foreground">
        Your platform links stay available after listening.
      </p>
    </div>

    <div class="hidden flex-col gap-4 xl:flex">
      <p class="text-[13px] text-muted-foreground dark:text-[#D3D4D7]">Search by title and artist · Click the item to save</p>
      {#if isDesktop.current}
        {#key mediaMode}
          <!-- svelte-ignore a11y_media_has_caption (Silent visual demonstration; text equivalent follows.) -->
          <video
            controls
            playsinline
            preload="none"
            poster="/landing/journey-search-{mediaMode}.png"
            width="720"
            height="270"
            aria-label="Searching for and saving To Pimp a Butterfly"
            aria-describedby="journey-video-description"
            class="aspect-[720/270] w-full rounded-[6px]"
          >
            <source src="/landing/journey-search-{mediaMode}.mp4" type="video/mp4" />
          </video>
        {/key}
      {:else}
        {@render themedCapture(
          (theme) => `/landing/journey-search-${theme}.png`,
          'An empty album search.',
          720,
          270,
          'aspect-[720/270] h-auto w-full rounded-[6px]'
        )}
      {/if}
      <p id="journey-video-description" class="sr-only">
        This silent demonstration starts with an empty search. A title and artist are typed,
        search results appear, and the matching result row is clicked to save it as not listened.
      </p>
      <p class="text-[13px] text-muted-foreground dark:text-[#D3D4D7]">Added from search · Marked listened</p>
      {@render themedCapture(
        (theme) => `/landing/tpab-listened-${theme}-desktop.png`,
        savedCaptureAlt,
        1936,
        242,
        'h-auto w-full rounded-lg'
      )}
    </div>
  </div>
</section>
