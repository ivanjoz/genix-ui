<script lang="ts" generics="TOption">
  // Pill-shaped switch between a few views ("Month | 4 weeks"): a solid accent track where a light
  // thumb slides under the selected option. Every option takes the same width, so the thumb is one
  // column wide and moves by translating a whole number of its own widths.
  import T from '../misc/T.svelte';
  import { Agent } from '../agent/registry';
  import { pushAppLog } from '../logs/app-logs.js';
  import { useUI } from '../runtime/index.js';
  import { ifcss } from '../utilities/css.js';

  const ui = useUI()

  let { options, selected, keyId, keyName, onSelect, css, optionCss, isLight = false }: {
    /** [id, label] tuples, or records read through keyId / keyName. */
    options: TOption[]
    selected: any
    keyId?: keyof TOption
    keyName?: keyof TOption
    onSelect: (option: TOption) => void
    /** Classes for the track: its height (h-40 by default) and margins. */
    css?: string
    /** Classes added to every option: its padding (px-16 by default) and min width. */
    optionCss?: string
    /** Inverted colors: a light track with a border, and a solid accent thumb under the selected option. */
    isLight?: boolean
  } = $props()

  // The two color schemes: the track's fill, the thumb's fill, and the text over each of them.
  const trackColorCss = $derived(isLight ? 'bg-surface-raised border border-line-strong' : 'bg-accent-solid')
  const thumbColorCss = $derived(isLight ? 'bg-accent-solid' : 'bg-surface-raised')
  const selectedTextCss = $derived(isLight ? 'text-white' : 'text-accent-fg')
  const unselectedTextCss = $derived(isLight ? 'text-accent-fg' : 'text-white')

  const optionIdOf = (option: TOption): string | number => {
    if (Array.isArray(option)) { return option[0] }
    return (keyId ? option[keyId] : option) as string | number
  }
  const optionNameOf = (option: TOption): string => {
    if (Array.isArray(option)) { return String(option[1] ?? '') }
    return keyName ? String(option[keyName] ?? '') : ''
  }

  const selectedIndex = $derived(options.findIndex((option) => optionIdOf(option) === selected))

  const selectOption = (option: TOption) => {
    pushAppLog('tab', 'Tab', ui.translate(optionNameOf(option)))
    onSelect(option)
  }

  const componentID = ui.nextComponentId()

  $effect(() => {
    return Agent.register({
      id: componentID,
      type: "SegmentedSwitch",
      label: "",
      select: (...ids) => {
        if (ids.length === 0) { return }
        const targetId = String(ids[0])
        const matched = options.find((option) => String(optionIdOf(option)) === targetId)
        if (matched) { selectOption(matched) }
      },
    })
  })
</script>

<div data-id="SegmentedSwitch:{componentID}" role="group"
  class={ifcss(css, "h-40 p-4 relative inline-grid grid-flow-col auto-cols-fr shrink-0 rounded-full select-none " + trackColorCss)}>
  {#if selectedIndex >= 0}
    <!-- The thumb: one column wide (the track's width minus its 4px padding, split by the options). -->
    <span class="absolute top-4 bottom-4 left-4 rounded-full {thumbColorCss} shadow-sm transition-transform duration-200 ease-out"
      style:width="calc((100% - 8px) / {options.length})" style:transform="translateX({selectedIndex * 100}%)"></span>
  {/if}
  {#each options as option (optionIdOf(option))}
    {@const isSelected = optionIdOf(option) === selected}
    <button type="button" data-id="Option:{optionIdOf(option)}" data-selected={isSelected ? "true" : undefined}
      aria-pressed={isSelected}
      class={ifcss(optionCss, `px-16 relative z-10 flex items-center justify-center whitespace-nowrap rounded-full ff-bold leading-none transition-colors duration-200 ${isSelected ? `${selectedTextCss} cursor-default` : `${unselectedTextCss} cursor-pointer hover:opacity-80`}`)}
      onclick={() => { if (!isSelected) { selectOption(option) } }}>
      <T text={optionNameOf(option)} />
    </button>
  {/each}
</div>
