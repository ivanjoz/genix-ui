<script lang="ts">
  import { useUI } from '../runtime/index.js';
  const ui = useUI();
  import { untrack } from 'svelte'
  import { Agent } from '../agent/registry'
  import { pushAppLog } from '../logs/app-logs.js'

  interface Props {
    title?: string
    show?: boolean
    /** Height left peeking while closed; 0 hides the sheet completely (a modal bottom sheet). */
    closedHeightPx?: number
    /** Size the open sheet to its content (capped at 85vh) instead of filling the screen. */
    fitContent?: boolean
    onToggle?: (nextState: boolean) => void
    /** Replaces the title row below the handle, e.g. an OptionsStrip of tabs. Tapping it opens a
     *  collapsed sheet; only the handle drags. */
    header?: import('svelte').Snippet
    children?: import('svelte').Snippet
  }

  let {
    title = '',
    show = false,
    closedHeightPx = 64,
    fitContent = false,
    onToggle,
    header,
    children,
  }: Props = $props()

  // Keep the interaction explicit so the parent owns the open/close state.
  const toggleLayer = () => {
    onToggle?.(!show)
  }

  // Native-like drag from anywhere on the header (handle, title or a `header` snippet such as tabs):
  // the panel follows the finger and snaps open/closed on release. The header has touch-action:pan-x,
  // so the browser never turns a vertical gesture into scroll or pull-to-refresh.
  // The pointer is only captured once it has moved DRAG_START_PX: until then a press is a tap, and the
  // click still reaches whatever was pressed (a tab button, the handle).
  const DRAG_START_PX = 6
  let panelElement: HTMLDivElement
  let dragOffsetPx = $state<number | null>(null) // null = not dragging
  let dragStartY: number | null = null // null = no pointer pressed on the header
  let dragStartTime = 0
  let panelTravelPx = 0
  let suppressNextClick = false

  const onHeaderPointerDown = (event: PointerEvent) => {
    dragStartY = event.clientY
    dragStartTime = event.timeStamp
    suppressNextClick = false
  }

  const onHeaderPointerMove = (event: PointerEvent) => {
    if (dragStartY === null) { return }
    const movedPx = event.clientY - dragStartY
    if (dragOffsetPx === null) {
      if (Math.abs(movedPx) < DRAG_START_PX) { return }
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
      panelTravelPx = panelElement.offsetHeight - closedHeightPx
    }
    dragOffsetPx = movedPx
  }

  // Snap by flick velocity first, then by distance. A press that never became a drag is left to onclick.
  const onHeaderPointerUp = (event: PointerEvent) => {
    if (dragStartY === null) { return }
    const movedPx = event.clientY - dragStartY
    const wasDragging = dragOffsetPx !== null
    dragStartY = null
    dragOffsetPx = null
    if (!wasDragging) { return }
    suppressNextClick = true
    const velocityPxPerMs = movedPx / Math.max(1, event.timeStamp - dragStartTime)
    const shouldOpen = Math.abs(velocityPxPerMs) > 0.5
      ? velocityPxPerMs < 0
      : show ? movedPx < panelTravelPx / 3 : -movedPx > panelTravelPx / 3
    if (shouldOpen !== show) { onToggle?.(shouldOpen) }
  }

  // Capture phase on the header: a click that ends a drag is swallowed before it reaches the handle or
  // a tab (OptionsStrip handles clicks through Svelte's root delegation, which then never sees it).
  const onHeaderClickCapture = (event: MouseEvent) => {
    if (!suppressNextClick) { return }
    suppressNextClick = false
    event.stopPropagation()
  }

  // While dragging, the transform tracks the finger, clamped between open (0) and closed (travel).
  const dragStyle = $derived.by(() => {
    if (dragOffsetPx === null) { return '' }
    const baseOffsetPx = show ? 0 : panelTravelPx
    const translateYPx = Math.min(panelTravelPx, Math.max(0, baseOffsetPx + dragOffsetPx))
    return `transform:translateY(${translateYPx}px);transition:none;`
  })

  // A fully hidden sheet slides 40px past the bottom edge so its top shadow does not peek in.
  const closedPeekPx = $derived(closedHeightPx || -40)

  let wasPanelOpen = false
  $effect(() => {
    if (show === wasPanelOpen) { return }
    wasPanelOpen = show
    pushAppLog('layer', show ? 'Layer opened' : 'Layer closed', untrack(() => ui.translate(title)))
  })

  const componentID = ui.nextComponentId()

  $effect(() => {
    return Agent.register({
      id: componentID,
      type: "MobileLayerVertical",
      label: title || "",
      open: () => { if (!show) { onToggle?.(true) } },
      close: () => { if (show) { onToggle?.(false) } },
    })
  })
</script>

<div data-id="MobileLayerVertical:{componentID}"
  data-value={show ? "open" : "closed"}
  class="mobile-layer-shell" aria-hidden={!show}>
  <button
    class="mobile-layer-backdrop"
    class:is-visible={show}
    aria-label={ui.translate("Close panel|Cerrar panel")}
    onclick={toggleLayer}
  ></button>

  <div
    bind:this={panelElement}
    class="mobile-layer-panel"
    class:is-open={show}
    class:is-fit-content={fitContent}
    style={`--mobile-layer-closed-height:${closedPeekPx}px;${dragStyle}`}
  >
    <!-- The whole header drags; the handle button only toggles on tap. A `header` snippet holds its own
         buttons, so it sits beside the handle button rather than inside it. -->
    <div class="mobile-layer-header" role="presentation"
      onclickcapture={onHeaderClickCapture}
      onpointerdown={onHeaderPointerDown}
      onpointermove={onHeaderPointerMove}
      onpointerup={onHeaderPointerUp}
      onpointercancel={() => { dragStartY = null; dragOffsetPx = null }}
    >
      <button
        class="mobile-layer-drag-area"
        aria-expanded={show}
        aria-label={show ? ui.translate('Hide panel|Ocultar panel') : ui.translate('Show panel|Mostrar panel')}
        onclick={toggleLayer}
      >
        <div class="mobile-layer-handle"></div>
        {#if !header}
          <div class="mobile-layer-title-row">
            <span class="mobile-layer-title">{ui.translate(title)}</span>
            <i class={`icon-${show ? 'down-open' : 'up-open'} mobile-layer-icon`}></i>
          </div>
        {/if}
      </button>
      {#if header}
        <!-- Capture phase: OptionsStrip stops its clicks' propagation, so a bubbling handler would miss them. -->
        <div onclickcapture={() => { if (!show) { onToggle?.(true) } }}>
          {@render header()}
        </div>
      {/if}
    </div>

    <div class="mobile-layer-body">
      {@render children?.()}
    </div>
  </div>
</div>

<style>
  .mobile-layer-shell {
    position: fixed;
    inset: 0;
    z-index: var(--layer-zindex);
    pointer-events: none;
  }

  .mobile-layer-backdrop {
    position: absolute;
    inset: 0;
    border: none;
    background: var(--overlay);
    opacity: 0;
    transition: opacity 220ms ease;
    pointer-events: none;
  }

  .mobile-layer-backdrop.is-visible {
    opacity: 1;
    pointer-events: auto;
  }

  .mobile-layer-panel {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: calc(100vh - var(--header-height) - 8px);
    display: flex;
    flex-direction: column;
    --surface: var(--panel-surface);
    background: var(--surface);
    border-radius: 18px 18px 0 0;
    box-shadow: 0 -10px 26px rgb(15 23 42 / 0.22), 0 0 0 1px var(--layer-edge);
    overflow: hidden;
    pointer-events: auto;
    transform: translateY(calc(100% - var(--mobile-layer-closed-height)));
    transition: transform 320ms cubic-bezier(.23,.21,.64,.97);
    will-change: transform;
  }

  .mobile-layer-panel.is-open {
    transform: translateY(0);
  }

  .mobile-layer-panel.is-fit-content {
    height: auto;
    max-height: 85vh;
  }

  .mobile-layer-header {
    flex-shrink: 0;
    padding: 0 8px 8px;
    border-bottom: 1px solid var(--line);
    background: linear-gradient(180deg, var(--surface-soft) 0%, var(--surface) 100%);
  }

  /* Set on every descendant too: a scroll container (OptionsStrip is overflow-x:auto) resets the
     inherited touch-action, and a vertical pan starting there would scroll the page instead of
     dragging. pan-x keeps a wide strip horizontally scrollable. */
  .mobile-layer-header,
  .mobile-layer-header :global(*) {
    touch-action: pan-x;
    user-select: none;
  }

  .mobile-layer-drag-area {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 0 0;
    border: none;
    background: none;
    text-align: left;
  }

  /* With a header snippet the handle is the only drag target: pad it to a usable touch height. */
  .mobile-layer-drag-area:not(:only-child) {
    padding-bottom: 8px;
  }

  .mobile-layer-handle {
    width: 44px;
    height: 5px;
    margin: 0 auto;
    border-radius: 999px;
    background: var(--fg-subtle);
  }

  .mobile-layer-title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .mobile-layer-title {
    font-size: 15px;
    font-weight: 700;
    color: var(--fg-soft);
  }

  .mobile-layer-icon {
    font-size: 16px;
    color: var(--fg-muted);
  }

  .mobile-layer-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    /* Scroll stops at the cart's edges instead of chaining to the page (and triggering pull-to-refresh). */
    overscroll-behavior: contain;
    background: var(--surface);
  }

  @media (min-width: 750px) {
    .mobile-layer-shell {
      display: none;
    }
  }
</style>
