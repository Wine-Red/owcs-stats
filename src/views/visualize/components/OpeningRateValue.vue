<template>
  <span class="opening-value" :class="{ 'is-kill': kind === 'kill' }" :aria-label="description" :title="description">
    <strong>{{ percent }}</strong>
    <small v-if="known > 0">{{ count }}/{{ known }}</small>
  </span>
</template>

<script setup>
import { computed } from 'vue';
import { openingRate } from '../../../../backend/shared/fightOpeningTotals.mjs';

const props = defineProps({ stats: Object, kind: { type: String, required: true } });
const count = computed(() => props.kind === 'kill' ? props.stats?.firstKills : props.stats?.firstDeaths);
const known = computed(() => props.kind === 'kill' ? props.stats?.knownKills : props.stats?.knownDeaths);
const percent = computed(() => {
  const rate = openingRate(count.value, known.value);
  return rate == null ? '—' : rate.toFixed(1) + '%';
});
const description = computed(() => {
  const label = props.kind === 'kill' ? '团战首杀率' : '团战首死率';
  return known.value ? `${label} ${percent.value}（${count.value}/${known.value}）` : `${label}暂无可判数据`;
});
</script>

<style scoped>
.opening-value { display: inline-flex; align-items: baseline; gap: 4px; white-space: nowrap; font-family: var(--vis-font-numeric); font-variant-numeric: tabular-nums; line-height: 1.1; }
.opening-value strong { color: var(--vis-text-strong, #111); font-size: 1em; font-weight: 750; }
.opening-value.is-kill strong { color: #a84500; }
.opening-value small { color: #69717a; font: 450 10px/1.25 var(--vis-font-body); font-variant-numeric: tabular-nums; }
</style>
