<script lang="ts" module>
  // One series of a Chart: its values, one per label (null = no value).
  export interface IChartSeries {
    name: string
    color: string
    values: Array<number | null>
    // A line of a bar chart's `lines` filled down to zero, drawn behind the bars.
    area?: boolean
  }
</script>

<script lang="ts">
  // A thin layer over chartist (https://chartist.dev) that draws bars or lines with the caller's
  // colors, a legend and a hover tooltip. Chartist's own legend and tooltip plugins are 1.x plugins
  // that need its global build, so both are drawn here in Svelte.
  // The legend: hovering an entry fades every other series; clicking it shows only that series (the
  // value axis rescales to it), and clicking it again shows every series.
  import { barChart, barChartConfig, chart as drawChart, line, lineChart, type ChartPlugin, type Label } from 'chartist';
  import 'chartist/styles.css';
  import Card from '../cards/Card.svelte';
  import { useUI } from '../runtime/index.js';

  const ui = useUI()

  interface Props {
    type?: 'bar' | 'line'
    series: IChartSeries[]
    // Bar charts only: series drawn as lines over the bars, on the same value axis.
    lines?: IChartSeries[]
    labels: Array<string | number>
    height?: number
    // Bars of a label on top of each other instead of side by side; negative values stack down from
    // zero, apart from the positive ones.
    stacked?: boolean
    // One axis label every labelEvery labels: a long axis would overlap them. When absent, every
    // label that fits the chart's width is drawn.
    labelEvery?: number
    onlyIntegers?: boolean
    formatLabel?: (label: string | number) => string
    // The tooltip's title; formatLabel when absent.
    formatTooltipLabel?: (label: string | number) => string
    // The value axis and the tooltip.
    formatValue?: (value: number) => string
    showLegend?: boolean
  }

  const {
    type = 'bar', series, lines = [], labels, height = 240, stacked = false, labelEvery, onlyIntegers = false,
    formatLabel = (label) => String(label), formatTooltipLabel, formatValue = (value) => String(value), showLegend = true,
  }: Props = $props()

  // A 14px axis digit is ~8px wide; chartist gives the y labels the axis width minus 10px.
  const AXIS_CHAR_WIDTH = 8
  const BAR_SHARE_OF_SLOT = 0.7
  const FADED_SERIES_OPACITY = 0.2

  let chartElement = $state<HTMLDivElement>()
  let chartWidth = $state(0)
  let isolatedSeriesName = $state('')
  let hoveredSeriesName = $state('')
  // The legend lists the bars, then the lines.
  const legendSeries = $derived([...series, ...lines])
  // A series that is no longer in the data (another period) shows them all again.
  const isIsolating = $derived(legendSeries.some((chartSeries) => chartSeries.name === isolatedSeriesName))
  const shownSeries = $derived(isIsolating ? series.filter((chartSeries) => chartSeries.name === isolatedSeriesName) : series)
  const shownLines = $derived(isIsolating ? lines.filter((chartSeries) => chartSeries.name === isolatedSeriesName) : lines)
  // Every drawn series in chartist's order: its index picks its color and its opacity variable.
  const drawnSeries = $derived([...shownSeries, ...shownLines])
  // The y axis is as wide as its widest label, so "40,000" is not clipped and "40" wastes no room.
  // Ticks are not known before chartist draws, so the extreme values rounded up to their leading
  // digit (5,092.50 -> 6,000) stand in for the outermost ticks, which are the widest.
  const roundUpToLeadingDigit = (value: number) => {
    if (value <= 0) { return 0 }
    const magnitude = 10 ** Math.floor(Math.log10(value))
    return Math.ceil(value / magnitude) * magnitude
  }
  const yAxisWidth = $derived.by(() => {
    const drawnValues = [
      // A stack's ends: its positive values add up above zero, its negative ones below.
      ...(stacked
        ? labels.flatMap((_, labelIndex) => [1, -1].map((sign) => shownSeries
          .reduce((total, chartSeries) => total + (Math.sign(chartSeries.values[labelIndex] || 0) === sign ? chartSeries.values[labelIndex]! : 0), 0)))
        : shownSeries.flatMap((chartSeries) => chartSeries.values.map((value) => value || 0))),
      ...shownLines.flatMap((chartSeries) => chartSeries.values.map((value) => value || 0)),
    ]
    const outermostTicks = [roundUpToLeadingDigit(Math.max(0, ...drawnValues)), -roundUpToLeadingDigit(-Math.min(0, ...drawnValues))]
    const widestLabelChars = Math.max(...outermostTicks.map((tick) => formatValue(tick).length))
    return Math.max(30, widestLabelChars * AXIS_CHAR_WIDTH + 10)
  })
  // An x label longer than OBLIQUE_ABOVE_CHARS tilts every x label, so long names don't
  // overlap. The x axis grows to hold the widest tilted label, and the chart grows with it, so the
  // plot keeps its height. A tilted label past OBLIQUE_MAX_CHARS keeps its first
  // OBLIQUE_MAX_CHARS - 1 characters and ends in "...".
  const OBLIQUE_ABOVE_CHARS = 4
  const OBLIQUE_MAX_CHARS = 10
  const OBLIQUE_SINE = Math.sin((40 * Math.PI) / 180)
  // A 14px label letter is ~7px wide on average (narrower than a digit).
  const OBLIQUE_CHAR_WIDTH = 7
  // Tilted labels stack side by side: one needs its 14px line height over sin(40°) of the axis.
  const OBLIQUE_LABEL_SPACING = Math.ceil(14 / OBLIQUE_SINE)
  const DEFAULT_X_AXIS_OFFSET = 30
  const CHART_PADDING_RIGHT = 15
  const formattedXLabels = $derived(labels.map((label) => formatLabel(label)))
  const isObliqueXAxis = $derived(formattedXLabels.some((label) => label.length > OBLIQUE_ABOVE_CHARS))
  // Without a labelEvery prop, the labels thin out only when a label slot is narrower than one
  // label needs: a tilted one, or the widest flat one plus a gap.
  const xLabelEvery = $derived.by(() => {
    if (labelEvery) { return labelEvery }
    const slotWidth = (chartWidth - yAxisWidth - CHART_PADDING_RIGHT) / Math.max(1, labels.length)
    if (slotWidth <= 0) { return 1 }
    const labelWidthNeeded = isObliqueXAxis
      ? OBLIQUE_LABEL_SPACING
      : Math.max(0, ...formattedXLabels.map((label) => label.length)) * OBLIQUE_CHAR_WIDTH + 8
    return Math.max(1, Math.ceil(labelWidthNeeded / slotWidth))
  })
  const drawnXLabels = $derived(formattedXLabels.filter((_, labelIndex) => labelIndex % xLabelEvery === 0))
  const xAxisOffset = $derived.by(() => {
    if (!isObliqueXAxis) { return DEFAULT_X_AXIS_OFFSET }
    const widestLabelChars = Math.max(...drawnXLabels.map((label) => shortenObliqueLabel(label).length))
    // The tilted text's height, plus its line height.
    return Math.ceil(widestLabelChars * OBLIQUE_CHAR_WIDTH * OBLIQUE_SINE + 14)
  })
  function shortenObliqueLabel(label: string) {
    return label.length > OBLIQUE_MAX_CHARS ? `${label.slice(0, OBLIQUE_MAX_CHARS - 1)}...` : label
  }
  // Grouped bars share their label's slot. Chartist places the grouped bars seriesBarDistance apart
  // (15px by default) whatever their width, so a wider bar overlapped its neighbor: the distance is
  // set to the bar width plus a gap. Whole pixels keep every bar the same width.
  const GROUPED_BAR_GAP = 2
  const groupedBarsCount = $derived(stacked || type === 'line' ? 1 : Math.max(1, shownSeries.length))
  const barWidth = $derived.by(() => {
    const slotWidth = (chartWidth - yAxisWidth - CHART_PADDING_RIGHT) / Math.max(1, labels.length)
    const groupWidth = slotWidth * BAR_SHARE_OF_SLOT - GROUPED_BAR_GAP * (groupedBarsCount - 1)
    return Math.max(2, Math.min(48, Math.floor(groupWidth / groupedBarsCount)))
  })
  // Each drawn series reads its opacity from --chart-series-opacity-<index>: the legend's hovered
  // series leaves its own unset and fades the rest, without redrawing the chart.
  const fadedSeriesStyle = $derived.by(() => {
    const hoveredIndex = drawnSeries.findIndex((chartSeries) => chartSeries.name === hoveredSeriesName)
    if (hoveredIndex < 0) { return '' }
    return drawnSeries.map((_, seriesIndex) => seriesIndex === hoveredIndex ? '' : `--chart-series-opacity-${seriesIndex}: ${FADED_SERIES_OPACITY};`).join('')
  })

  // Paints each bar, line and point with its series color and opacity variable, and tags it with
  // its label index, which the tooltip reads from the hovered element. An area is a light fill.
  const AREA_FILL_OPACITY = 0.18
  const seriesStylePlugin = (chartSeries: IChartSeries[]): ChartPlugin => ({
    name: 'series-style',
    install(chart) {
      chart.on('compose', (current) => {
        const seriesIndex = current.ctx?.seriesIndex ?? 0
        if (current.role === 'area') {
          return current.attr({ style: `fill: ${chartSeries[seriesIndex]?.color}; fill-opacity: calc(${AREA_FILL_OPACITY} * var(--chart-series-opacity-${seriesIndex}, 1))` })
        }
        if (current.role !== 'bar' && current.role !== 'point' && current.role !== 'line') { return }
        return current.attr({
          style: `stroke: ${chartSeries[seriesIndex]?.color}; stroke-opacity: var(--chart-series-opacity-${seriesIndex}, 1)`,
          'data-label-index': current.ctx.valueIndex,
        })
      })
    },
  })

  $effect(() => {
    if (!chartElement) { return }
    const data = { labels: [...labels], series: drawnSeries.map((chartSeries) => [...chartSeries.values]) }
    const axisX = {
      showGrid: false, offset: xAxisOffset,
      labelInterpolationFnc: (label: Label, index: number) => {
        if (index % xLabelEvery !== 0) { return null }
        const formattedLabel = formatLabel(label as string | number)
        return isObliqueXAxis ? shortenObliqueLabel(formattedLabel) : formattedLabel
      },
    }
    const axisY = { offset: yAxisWidth, onlyInteger: onlyIntegers, labelInterpolationFnc: (value: Label) => formatValue(Number(value)) }
    const plugins = [seriesStylePlugin(drawnSeries)]
    const chartHeight = height + xAxisOffset - DEFAULT_X_AXIS_OFFSET
    // No left padding: the y axis is already sized to its labels (chartist's default adds 10px).
    const chartPadding = { top: 15, right: CHART_PADDING_RIGHT, bottom: 5, left: 0 }
    if (type === 'line') {
      const chart = lineChart(chartElement, data, { height: chartHeight, chartPadding, axisX, axisY, plugins, lineSmooth: false })
      return () => { chart.destroy() }
    }
    // accumulate-relative: a stack's negative values pile down from zero, apart from its positive ones.
    const barOptions = {
      height: chartHeight, chartPadding, stackBars: stacked, stackMode: 'accumulate-relative' as const,
      seriesBarDistance: barWidth + GROUPED_BAR_GAP, axisX, axisY, plugins,
    }
    if (shownLines.length === 0) {
      const chart = barChart(chartElement, data, barOptions)
      return () => { chart.destroy() }
    }
    // Bars with lines: the bar preset's config, its bar layer kept to the bar series, an area layer
    // behind the bars and a line layer over them, both centered on the bars' slots. The value axis
    // fits the stacks and the lines alike. The preset's axes don't bind a layer's `series` to its
    // selection (only cartesianAxes() does), so `bind` passes it through.
    const barConfig = barChartConfig(data, barOptions)
    const lineIndexesWhere = (isArea: boolean) => shownLines
      .flatMap((chartSeries, lineIndex) => Boolean(chartSeries.area) === isArea ? [shownSeries.length + lineIndex] : [])
    const areaIndexes = lineIndexesWhere(true)
    const lineIndexes = lineIndexesWhere(false)
    const areaLayers = areaIndexes.length ? [line({ series: areaIndexes, align: 'center', lineSmooth: false, showArea: true })] : []
    const lineLayers = lineIndexes.length ? [line({ series: lineIndexes, align: 'center', lineSmooth: false })] : []
    const barSeriesIndexes = shownSeries.map((_, seriesIndex) => seriesIndex)
    const layers = barConfig.layers.flatMap((layer) => layer.type === 'bar'
      ? [...areaLayers, { ...layer, series: barSeriesIndexes }, ...lineLayers]
      : [layer])
    const chart = drawChart(chartElement, {
      ...barConfig,
      axes: { ...barConfig.axes!, bind: (layers) => layers.map((layer) => ({ series: layer.series as number[] | undefined })) },
      layers,
    })
    return () => { chart.destroy() }
  })

  let hoveredLabelIndex = $state(-1)
  let tooltipLeft = $state(0)
  let tooltipTop = $state(0)
  const followPointer = (event: PointerEvent) => {
    const labelIndex = (event.target as Element).closest('[data-label-index]')?.getAttribute('data-label-index')
    hoveredLabelIndex = labelIndex == null ? -1 : Number(labelIndex)
    const chartBox = (event.currentTarget as HTMLElement).getBoundingClientRect()
    tooltipLeft = event.clientX - chartBox.left
    tooltipTop = event.clientY - chartBox.top
  }
  const tooltipRows = $derived(hoveredLabelIndex < 0 ? [] : drawnSeries
    .map((chartSeries, seriesIndex) => ({ name: chartSeries.name, color: chartSeries.color, value: chartSeries.values[hoveredLabelIndex], isLine: seriesIndex >= shownSeries.length }))
    .filter((row) => row.value))
  // The stack's total adds up the bars only: a line is not part of the stack.
  const tooltipBarRows = $derived(tooltipRows.filter((row) => !row.isLine))
</script>

{#if showLegend && legendSeries.length > 1}
  <div class="flex flex-wrap gap-x-6 gap-y-2 text-[14px]" role="list"
    onpointerover={(event) => { hoveredSeriesName = (event.target as Element).closest('[data-series-name]')?.getAttribute('data-series-name') || '' }}
    onpointerleave={() => { hoveredSeriesName = '' }}>
    {#each legendSeries as chartSeries, legendIndex (chartSeries.name)}
      {@const isIsolated = chartSeries.name === isolatedSeriesName}
      {@const seriesName = ui.translate(chartSeries.name)}
      <div role="listitem" data-series-name={chartSeries.name}>
        <Card label={`Shows only ${seriesName}; click again to show all.|Muestra solo ${seriesName}; otro clic muestra todas.`}
          onClick={() => { isolatedSeriesName = isIsolated ? '' : chartSeries.name }}
          css="flex items-center gap-6 rounded px-6 py-2 cursor-pointer hover:bg-surface-muted {isIsolated ? 'bg-blue-bg text-blue-fg ff-semibold' : 'text-fg-muted'} {isolatedSeriesName && !isIsolated ? 'opacity-50' : ''}">
          <span class="inline-block shrink-0 {legendIndex >= series.length ? 'h-3 w-10' : 'h-10 w-10 rounded-[3px]'}" style:background={chartSeries.color}></span>
          {seriesName}
        </Card>
      </div>
    {/each}
  </div>
{/if}

<div class="chart relative w-full" class:chart-oblique-x={isObliqueXAxis} role="img" aria-label="Chart" bind:clientWidth={chartWidth} style={fadedSeriesStyle}
  style:--ct-bar-width={`${barWidth}px`} style:--chart-label-every={xLabelEvery} onpointermove={followPointer} onpointerleave={() => { hoveredLabelIndex = -1 }}>
  <div bind:this={chartElement}></div>
  {#if tooltipRows.length > 0}
    <!-- Above the pointer: below it, a chart near the page's end pushed the tooltip past the bottom
         and the page grew a scrollbar. Past the middle it flips to the pointer's left. -->
    <div class="pointer-events-none absolute z-10 rounded border border-line bg-surface px-10 py-6 text-[14px] shadow-md whitespace-nowrap"
      style:left={`${tooltipLeft + 12}px`} style:top={`${tooltipTop - 12}px`}
      style:transform={`translate(${tooltipLeft > chartWidth / 2 ? 'calc(-100% - 24px)' : '0'}, -100%)`}>
      <div class="ff-bold mb-2">{(formatTooltipLabel || formatLabel)(labels[hoveredLabelIndex])}</div>
      {#snippet tooltipRow(row: typeof tooltipRows[number])}
        <div class="flex items-center gap-6">
          <span class="inline-block shrink-0 {row.isLine ? 'h-3 w-10' : 'h-10 w-10 rounded-[3px]'}" style:background={row.color}></span>
          <span class="flex-1">{ui.translate(row.name)}</span><span class="ff-bold ml-12">{formatValue(row.value!)}</span>
        </div>
      {/snippet}
      {#each tooltipBarRows as row (row.name)}{@render tooltipRow(row)}{/each}
      {#if stacked && tooltipBarRows.length > 1}
        <div class="flex justify-between border-t border-line mt-4 pt-2 ff-bold">
          <span>{ui.translate('Total|Total')}</span><span>{formatValue(tooltipBarRows.reduce((total, row) => total + (row.value || 0), 0))}</span>
        </div>
      {/if}
      {#each tooltipRows.filter((row) => row.isLine) as row (row.name)}{@render tooltipRow(row)}{/each}
    </div>
  {/if}
</div>

<style>
  /* The hovered bar or point stands out; a legend hover fades the other series smoothly.
     stroke-opacity, not opacity: a transitioning `opacity` puts the element on its own compositor
     layer, rasterized without crispEdges snapping, so at a fractional zoom the bars blurred for the
     length of the transition. stroke-opacity is a plain repaint and keeps the snapping. */
  .chart :global(:is(.ct-bar, .ct-point, .ct-line)) { transition: stroke-opacity 0.15s; }
  /* Bar edges fall on fractional pixels (slot centers, and any browser zoom other than 100%), which
     antialiasing blurs into a half-tinted column: snap them to device pixels instead. */
  .chart :global(.ct-bar) { shape-rendering: crispEdges; }
  .chart :global(.ct-bar:hover), .chart :global(.ct-point:hover) { stroke-opacity: 0.75 !important; }
  /* Theme tokens instead of chartist's fixed grays, so the axes follow light and dark mode. The raw
     tokens, not --color-*: `@theme inline` never emits those as CSS variables. */
  .chart { --ct-label-color: var(--fg-muted); }
  .chart :global(.ct-label) { font-size: 14px; }
  .chart :global(.ct-grid) { stroke: var(--line-strong); stroke-dasharray: 3px; }
  /* A bar label is one line, ellipsed, centered on its bar and as wide as the labelEvery slots it
     stands for: chartist sizes it to one slot and wraps it, so long names spill onto their neighbors. */
  .chart :global(.ct-chart-bar .ct-label.ct-horizontal) {
    display: block;
    width: calc(var(--chart-label-every, 1) * 100%) !important;
    margin-left: calc((1 - var(--chart-label-every, 1)) * 50%);
    padding: 0 2px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* Tilted x labels: each ends under its bar's center (a line's point sits on the slot's left edge)
     and runs down-left from there. The label is one text line tall (chartist stretches it to the
     whole axis height, which would put the pivot far below the bars) and pivots on its right end.
     A flex-end box overflows to its left, so the text hangs off that anchor; the label boxes and
     the svg let it spill past their bounds. */
  .chart-oblique-x :global(svg),
  .chart-oblique-x :global(.ct-labels foreignObject) { overflow: visible; }
  .chart-oblique-x :global(.ct-label.ct-horizontal) {
    display: flex !important;
    justify-content: flex-end !important;
    width: 0 !important;
    height: auto !important;
    /* Chartist already places the label box 5px below the axis; pull the text back up to it. */
    margin: -3px 0 0 0 !important;
    padding: 0 !important;
    white-space: nowrap;
    overflow: visible !important;
    transform: rotate(-40deg);
    transform-origin: 100% 50%;
  }
  .chart-oblique-x :global(.ct-chart-bar .ct-label.ct-horizontal) { width: 50% !important; }
</style>
