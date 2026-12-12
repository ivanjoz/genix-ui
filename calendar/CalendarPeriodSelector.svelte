<script lang="ts">
  import Button from '../buttons/Button.svelte';
  import T from '../misc/T.svelte';
  import { getFechaUnix } from '../utilities/date.js';
  import {
    dayMonthLabel, monthCodeName, monthCodeOfDay, shiftMonthCode, shiftWeekCode, weekCodeOfDay, weekCodeStartDay,
  } from './calendar.js';

  // The period stepper of a Calendar: ‹ Octubre 2026 › in one pill, plus `Hoy` when another period
  // is shown. It takes the Calendar's own codes: `month` (YYMM) in month mode, `weekStart` (YYWW) in
  // week mode, where the arrows move one week and the label spans the `weeksShown` weeks drawn.
  interface Props {
    mode: 'month' | 'week';
    month?: number;
    weekStart?: number;
    weeksShown?: number;
    css?: string;
  }

  let { mode, month = $bindable(0), weekStart = $bindable(0), weeksShown = 1, css = '' }: Props = $props();

  const today = getFechaUnix();
  const currentMonth = monthCodeOfDay(today);
  const currentWeek = weekCodeOfDay(today);

  const isCurrent = $derived(mode === 'month' ? month === currentMonth : weekStart === currentWeek);
  const label = $derived.by(() => {
    if (mode === 'month') return monthCodeName(month);
    const firstDay = weekCodeStartDay(weekStart);
    const range = `${dayMonthLabel(firstDay)} – ${dayMonthLabel(firstDay + weeksShown * 7 - 1)}`;
    return weeksShown === 1 ? `Week ${weekStart % 100} · ${range}|Semana ${weekStart % 100} · ${range}` : range;
  });

  const shift = (steps: number) => {
    if (mode === 'month') month = shiftMonthCode(month, steps);
    else weekStart = shiftWeekCode(weekStart, steps);
  };
  const showCurrent = () => {
    if (mode === 'month') month = currentMonth;
    else weekStart = currentWeek;
  };
</script>

<div class="flex items-center gap-8 {css}">
  <div class="flex items-center h-40 px-4 rounded-full bg-surface border border-line shadow-sm">
    <Button icon="icon-[fa--chevron-left] text-[12px]" color="blue" mode="minimal" height="small" useCircle shadow="none"
      label={mode === 'month' ? 'Previous month|Mes anterior' : 'Previous week|Semana anterior'} onClick={() => shift(-1)} />
    <div class="flex items-center justify-center gap-8 min-w-180 px-8 select-none">
      <i class="icon-[fa--calendar-o] text-accent-solid"></i>
      <span class="ff-bold text-[16px] text-fg whitespace-nowrap"><T text={label} /></span>
    </div>
    <Button icon="icon-[fa--chevron-right] text-[12px]" color="blue" mode="minimal" height="small" useCircle shadow="none"
      label={mode === 'month' ? 'Next month|Mes siguiente' : 'Next week|Semana siguiente'} onClick={() => shift(1)} />
  </div>
  {#if !isCurrent}
    <Button name="Today|Hoy" icon="icon-[fa--dot-circle-o]" color="blue" mode="subtle" height="compact"
      label={mode === 'month' ? 'Back to this month.|Vuelve a este mes.' : 'Back to this week.|Vuelve a esta semana.'} onClick={showCurrent} />
  {/if}
</div>
