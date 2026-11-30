<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { navigateTo, useRoute } from '#imports'
import { UiButton, UiEmpty, UiField, UiNotice, UiSelect } from '@shift/ui'
import type { Catalog, Workstation } from '@fsd/entities/club'
import { BookingControls, interval } from '@fsd/features/create-booking'
import { money } from '@fsd/shared/format'
import { LinkButton } from '@fsd/shared/ui'

const props = defineProps<{
  catalog: Catalog
  workstations: Workstation[]
  bookingQuery: Record<string, string>
  start: string
  hours: number
  minimum: string
  selected: number[]
  pending: boolean
  validTime: boolean
  loading: boolean
  availabilityError?: string
}>()
defineEmits<{ select: [id: number]; retry: [] }>()

const pageSize = 8
const route = useRoute()
const zoneNames = computed(() => new Map(props.catalog.zones.map((zone) => [zone.id, zone.name])))
const zoneOptions = computed(() => [
  { value: 0, label: 'Все залы' },
  ...props.catalog.zones.map((zone) => ({ value: zone.id, label: zone.name })),
])
const hourlyPrices = computed(
  () => new Map(props.catalog.tariffs.map((tariff) => [tariff.zone_id, tariff.hourly_price])),
)
const zoneId = computed(() => {
  const id = Number(route.query.zone)
  return zoneNames.value.has(id) ? id : 0
})
const appliedQuery = computed(() =>
  typeof route.query.q === 'string' ? route.query.q.trim().slice(0, 100) : '',
)
const search = ref(appliedQuery.value)
const draftZone = ref(zoneId.value)
const draftStart = ref(props.start)
const draftHours = ref(props.hours)
const validDraft = computed(
  () => draftStart.value >= props.minimum && interval(draftStart.value, draftHours.value) !== null,
)
watch(appliedQuery, (value, previous) => {
  if (search.value.trim() === previous) search.value = value
})
watch(zoneId, (value, previous) => {
  if (draftZone.value === previous) draftZone.value = value
})
watch(
  () => props.start,
  (value, previous) => {
    if (draftStart.value === previous) draftStart.value = value
  },
)
watch(
  () => props.hours,
  (value, previous) => {
    if (draftHours.value === previous) draftHours.value = value
  },
)
watch([draftZone, draftStart, draftHours, () => props.pending], () => {
  void apply()
})
watch(search, (_, __, onCleanup) => {
  const timer = setTimeout(apply, 250)
  onCleanup(() => clearTimeout(timer))
})

const filtered = computed(() => {
  const terms = appliedQuery.value.toLocaleLowerCase('ru-RU').split(/\s+/).filter(Boolean)
  return props.workstations.filter((seat) => {
    if (zoneId.value && seat.zone_id !== zoneId.value) return false
    const text = [seat.name, ...Object.values(seat.specs)].join(' ').toLocaleLowerCase('ru-RU')
    return terms.every((term) => text.includes(term))
  })
})
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize)))
const page = computed(() => {
  const requested = Number(route.query.page)
  return Number.isSafeInteger(requested) && requested > 0 ? Math.min(requested, pages.value) : 1
})
const visible = computed(() =>
  filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize),
)
const detailQuery = computed(() => new URLSearchParams(props.bookingQuery).toString())

function showPage(
  nextPage: number,
  filters: Record<string, string | undefined> = {},
  replace = false,
) {
  return navigateTo(
    {
      path: route.path,
      query: {
        ...props.bookingQuery,
        zone: zoneId.value ? String(zoneId.value) : undefined,
        q: appliedQuery.value || undefined,
        page: nextPage > 1 ? String(nextPage) : undefined,
        ...filters,
      },
    },
    { replace },
  )
}

function apply() {
  if (props.pending) return
  const intervalChanged =
    validDraft.value && (draftStart.value !== props.start || draftHours.value !== props.hours)
  const query = search.value.trim()
  if (!intervalChanged && draftZone.value === zoneId.value && query === appliedQuery.value) return
  return showPage(
    1,
    {
      start: (intervalChanged ? draftStart.value : props.start) || undefined,
      hours: String(intervalChanged ? draftHours.value : props.hours),
      zone: draftZone.value ? String(draftZone.value) : undefined,
      q: query || undefined,
      ...(intervalChanged ? { workstations: undefined } : {}),
    },
    true,
  )
}

function reset() {
  search.value = ''
  draftZone.value = 0
  return apply()
}
</script>

<template>
  <form class="results-filters" role="search" @submit.prevent="apply">
    <BookingControls
      v-model:start="draftStart"
      v-model:hours="draftHours"
      :minimum="minimum"
      :pending="pending"
    />
    <div class="results-filters__lookup">
      <UiField
        v-model="search"
        type="search"
        label="Поиск ПК"
        placeholder="Название или характеристики"
        :maxlength="100"
        :disabled="pending"
      />
      <UiSelect
        :model-value="draftZone"
        label="Зал"
        :options="zoneOptions"
        :disabled="pending"
        @update:model-value="(value) => (draftZone = Number(value))"
      />
    </div>
  </form>
  <UiNotice v-if="!validTime" tone="error">
    Выбранное время недоступно. Укажите новую дату или время.
  </UiNotice>
  <UiEmpty v-else-if="loading" role="status">Проверяем доступность мест…</UiEmpty>
  <div v-else-if="availabilityError" class="results-error">
    <UiNotice tone="error">{{ availabilityError }}</UiNotice>
    <UiButton variant="secondary" size="sm" @click="$emit('retry')">Проверить ещё раз</UiButton>
  </div>
  <template v-else>
    <div class="results-header">
      <p role="status">Найдено мест: {{ filtered.length }}</p>
      <UiButton
        v-if="zoneId || draftZone || appliedQuery || search"
        size="sm"
        variant="ghost"
        :disabled="pending"
        @click="reset"
      >
        Сбросить фильтры
      </UiButton>
    </div>
    <UiEmpty v-if="!visible.length">
      {{
        appliedQuery
          ? 'По этому запросу свободных ПК нет.'
          : 'На выбранное время свободных мест нет.'
      }}
    </UiEmpty>
    <ul v-else class="results-grid" aria-label="Свободные компьютеры">
      <li v-for="seat in visible" :key="seat.id" class="result">
        <h2>{{ seat.name }}</h2>
        <p>{{ zoneNames.get(seat.zone_id) }}</p>
        <p>{{ seat.specs.cpu }} · {{ seat.specs.gpu }}</p>
        <p>{{ seat.specs.ram }} · {{ seat.specs.monitor }}</p>
        <p class="result-price">
          {{ money((hourlyPrices.get(seat.zone_id) ?? 0) * hours) }} за {{ hours }} ч
        </p>
        <LinkButton
          :to="`/booking/pc/${seat.id}?${detailQuery}`"
          :aria-label="`Подробнее о ${seat.name}`"
          variant="ghost"
          size="sm"
        >
          Подробнее
        </LinkButton>
        <UiButton
          size="sm"
          :variant="selected.includes(seat.id) ? 'primary' : 'secondary'"
          :aria-label="`Выбрать ${seat.name}`"
          :aria-pressed="selected.includes(seat.id)"
          :disabled="pending"
          @click="$emit('select', seat.id)"
        >
          {{ selected.includes(seat.id) ? 'Выбрано' : 'Выбрать' }}
        </UiButton>
      </li>
    </ul>
    <nav v-if="pages > 1" class="results-pagination" aria-label="Страницы результатов">
      <UiButton variant="secondary" size="sm" :disabled="page === 1" @click="showPage(page - 1)">
        Назад
      </UiButton>
      <span aria-live="polite">Страница {{ page }} из {{ pages }}</span>
      <UiButton
        variant="secondary"
        size="sm"
        :disabled="page === pages"
        @click="showPage(page + 1)"
      >
        Вперёд
      </UiButton>
    </nav>
  </template>
</template>

<style scoped>
.results-filters {
  display: grid;
  gap: 16px;
}
.results-filters__lookup {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(120px, 0.5fr);
  gap: 12px;
  align-items: end;
}
.results-error {
  display: grid;
  gap: 16px;
  justify-items: start;
}
.results-header,
.results-pagination {
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  color: var(--muted);
  font-size: var(--fs-13);
}
.results-pagination {
  justify-content: center;
}
.results-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 216px), 1fr));
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.result {
  display: grid;
  gap: 8px;
  align-content: start;
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
}
.result h2 {
  font-size: var(--fs-22);
}
.result p {
  color: var(--muted);
  font-size: var(--fs-13);
  overflow-wrap: anywhere;
}
.result .result-price {
  color: var(--text);
  font-weight: 700;
}
@media (max-width: 640px) {
  .results-filters__lookup {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
