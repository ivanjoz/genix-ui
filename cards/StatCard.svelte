<script lang="ts" module>
  // One canvas for every card: measuring text there needs no layout pass.
  let measureContext: CanvasRenderingContext2D | null = null;

  // A measure taken before the web font loads uses the wider fallback font; bumping this when any
  // font finishes loading makes every card measure again.
  let fontLoads = $state(0);
  if (typeof document !== 'undefined') {
    document.fonts.addEventListener('loadingdone', () => { fontLoads++; });
  }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import { useUI } from '../runtime/index.js';
  import { splitInTwoBalancedLines } from '../utilities/string.js';
  const ui = useUI();

  // A KPI card: a title and a big value. The explanation of the value lives in a tooltip that CSS
  // alone shows above the card on hover (and on keyboard focus when it is a button), so the card
  // stays two lines tall.
  interface Props {
    title: string;
    /** The big value; `children` replaces it when the value needs markup (an icon, say). */
    value?: string;
    valueCss?: string;
    /** Shown on hover, at most 2 lines. Bilingual "EN|ES" or already translated. */
    tooltip?: string;
    /** Turns the card into a button. */
    onClick?: () => void;
    children?: Snippet;
  }

  const { title, value = '', valueCss = '', tooltip = '', onClick, children }: Props = $props();

  let cardWidth = $state(0);
  let tooltipElement = $state<HTMLDivElement>();

  // A text too long for one line goes on two balanced lines, so the box hugs them instead of
  // spanning the card. Recomputed when the card resizes (bind:clientWidth observes it) or a font loads.
  const tooltipLines = $derived.by((): string[] => {
    void fontLoads;
    const tooltipText = ui.translate(tooltip);
    if (!tooltipElement || !cardWidth) return [tooltipText];
    const tooltipStyle = getComputedStyle(tooltipElement);
    measureContext ??= document.createElement('canvas').getContext('2d');
    if (!measureContext) return [tooltipText];
    measureContext.font = tooltipStyle.font;
    const maxTextWidth = cardWidth - parseFloat(tooltipStyle.paddingLeft) - parseFloat(tooltipStyle.paddingRight);
    return splitInTwoBalancedLines(tooltipText, maxTextWidth, (line) => measureContext!.measureText(line).width);
  });
</script>

{#snippet cardContent()}
  <div class="text-fg-muted whitespace-nowrap overflow-hidden text-ellipsis">{ui.translate(title)}</div>
  <div class="text-[22px] ff-bold mt-2 {valueCss}">
    {#if children}{@render children()}{:else}{value}{/if}
  </div>
  {#if tooltip}
    <!-- Centered over the card and never wider than it. The ::after border trick draws an 8px arrow
         whose tip sinks 6px into the card: 8px arrow - 6px = 2px above the edge, + 1px because
         `bottom` counts from inside the card's border. Each line is
         unbreakable, so 2 lines is the maximum; one too wide for the card ends in an ellipsis. -->
    <div role="tooltip" bind:this={tooltipElement}
      class="pointer-events-none invisible opacity-0 group-hover:visible group-hover:opacity-100 group-focus-visible:visible group-focus-visible:opacity-100
        transition-opacity duration-150 absolute z-20 left-1/2 -translate-x-1/2 bottom-[calc(100%+3px)] w-max max-w-full
        rounded-[6px] bg-neutral-900 px-10 py-6 text-[14px] text-white text-center shadow-md
        after:content-[''] after:absolute after:top-full after:left-1/2 after:-translate-x-1/2
        after:border-[8px] after:border-transparent after:border-t-neutral-900">
      {#each tooltipLines as tooltipLine}
        <span class="block whitespace-nowrap overflow-hidden text-ellipsis">{tooltipLine}</span>
      {/each}
    </div>
  {/if}
{/snippet}

{#if onClick}
  <button type="button" onclick={onClick} bind:clientWidth={cardWidth}
    class="group relative rounded-[10px] border border-line bg-surface px-14 py-10 text-left cursor-pointer hover:bg-surface-soft">
    {@render cardContent()}
  </button>
{:else}
  <div class="group relative rounded-[10px] border border-line bg-surface px-14 py-10" bind:clientWidth={cardWidth}>
    {@render cardContent()}
  </div>
{/if}
