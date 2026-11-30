<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { navigateTo, useHead, useRoute } from '#imports'
import { UiButton, UiEmpty, UiNotice, UiPanel, UiSeatMap, UiTabs } from '@shift/ui'
import { getCatalog, type Catalog } from '@fsd/entities/club'
import { useUserStore } from '@fsd/entities/user'
import {
  BookingControls,
  BookingSummary,
  SeatLegend,
  bookingDurations,
  estimate,
  interval,
  useBookingSelection,
} from '@fsd/features/create-booking'
import { errorMessage } from '@fsd/shared/api'
import { clubDateTimeInput } from '@fsd/shared/format'
import { Container, LinkButton } from '@fsd/shared/ui'
import BookingResults from './BookingResults.vue'
import WorkstationDetails from './WorkstationDetails.vue'

const props = defineProps<{ showResults?: boolean; workstationId?: number }>()
const isDetail = computed(() => props.workstationId !== undefined)
const usesSavedSearch = computed(() => props.showResults || isDetail.value)
const route = useRoute()
const user = useUserStore()
const catalog = ref<Catalog | null>(null)
const zone = ref(Number(route.query.zone) || 0)
const start = ref('')
const requestedHours = Number(route.query.hours)
const hours = ref(bookingDurations.includes(requestedHours) ? requestedHours : 3)
const minimum = ref('')
const loadError = ref('')
const choice = useBookingSelection()
const { selected, loading, pending, error } = choice
const workstation = computed(() =>
  catalog.value?.workstations.find((seat) => seat.id === props.workstationId),
)
const workstationZone = computed(
  () => catalog.value?.zones.find((item) => item.id === workstation.value?.zone_id)?.name,
)
const workstationRate = computed(
  () =>
    catalog.value?.tariffs.find((item) => item.zone_id === workstation.value?.zone_id)
      ?.hourly_price ?? 0,
)

if (isDetail.value) {
  useHead({
    title: computed(() => `${workstation.value?.name ?? 'Игровое место'} — SHIFT`),
    meta: [{ name: 'robots', content: 'noindex, follow' }],
  })
}

const availableIds = computed(
  () =>
    new Set(
      choice.availability.value.filter((item) => item.available).map((item) => item.workstation_id),
    ),
)
const zoneWorkstations = computed(
  () => catalog.value?.workstations.filter((seat) => seat.zone_id === zone.value) ?? [],
)
const zoneName = computed(() => catalog.value?.zones.find((item) => item.id === zone.value)?.name)
const availableWorkstations = computed(() =>
  (catalog.value?.workstations ?? []).filter(
    (seat) => seat.status === 'available' && availableIds.value.has(seat.id),
  ),
)
const seats = computed(() =>
  zoneWorkstations.value.map((s) => ({
    id: s.id,
    label: s.name,
    x: s.x,
    y: s.y,
    selected: selected.value.includes(s.id),
    disabled:
      loading.value || pending.value || s.status === 'maintenance' || !availableIds.value.has(s.id),
    state:
      s.status === 'maintenance'
        ? ('maintenance' as const)
        : availableIds.value.has(s.id)
          ? ('free' as const)
          : ('busy' as const),
  })),
)
const zoneTabs = computed(() =>
  (catalog.value?.zones ?? []).map((z) => ({
    value: z.id,
    label: z.name,
    hint: String(catalog.value?.workstations.filter((s) => s.zone_id === z.id).length ?? 0),
  })),
)
const selectedSeats = computed(() =>
  selected.value.map((id) => {
    const seat = catalog.value?.workstations.find((s) => s.id === id)
    const hourly =
      catalog.value?.tariffs.find((t) => t.zone_id === seat?.zone_id)?.hourly_price ?? 0
    return { name: seat?.name ?? '', hourly, total: hourly * hours.value }
  }),
)
const total = computed(() =>
  catalog.value ? estimate(catalog.value, selected.value, hours.value) : 0,
)
const range = computed(() => interval(start.value, hours.value))
const searchReady = computed(() => range.value !== null && start.value >= minimum.value)
const availabilityFailed = computed(() => Boolean(error.value && !choice.availability.value.length))

const bookingQuery = computed(() => {
  const query: Record<string, string> = { hours: String(hours.value) }
  const zoneId = usesSavedSearch.value ? Number(route.query.zone) : zone.value
  if (Number.isSafeInteger(zoneId) && zoneId > 0) query.zone = String(zoneId)
  if (range.value) query.start = start.value
  if (selected.value.length) query.workstations = selected.value.join(',')
  return query
})
const resultsQuery = computed(() => {
  const query = { ...bookingQuery.value }
  if (usesSavedSearch.value) {
    if (typeof route.query.q === 'string') query.q = route.query.q
    if (typeof route.query.page === 'string') query.page = route.query.page
  }
  return query
})
const resultsUrl = computed(() => `/booking/results?${new URLSearchParams(resultsQuery.value)}`)
const bookingUrl = computed(() => `/booking?${new URLSearchParams(bookingQuery.value)}`)

function defaultStart() {
  const date = new Date(Date.now() + 3600000)
  date.setMinutes(0, 0, 0)
  return clubDateTimeInput(date)
}
async function load() {
  loadError.value = ''
  try {
    catalog.value = await getCatalog()
    if (!catalog.value.zones.some((z) => z.id === zone.value))
      zone.value = catalog.value.zones[0]?.id || 0
    if ((usesSavedSearch.value && !searchReady.value) || (isDetail.value && !workstation.value))
      return
    await choice.refresh(start.value, hours.value)
    const requested =
      typeof route.query.workstations === 'string'
        ? route.query.workstations.split(',').map(Number).filter(Number.isInteger)
        : []
    if (requested.length)
      choice.selectAvailable(
        requested.filter((id) => availableWorkstations.value.some((seat) => seat.id === id)),
      )
  } catch (e) {
    loadError.value = errorMessage(e)
  }
}
onMounted(async () => {
  minimum.value = clubDateTimeInput(new Date())
  const requestedStart = typeof route.query.start === 'string' ? route.query.start : ''
  start.value =
    requestedStart &&
    (usesSavedSearch.value ||
      (interval(requestedStart, hours.value) && requestedStart >= minimum.value))
      ? requestedStart
      : defaultStart()
  await load()
})
watch([start, hours], () => {
  if (catalog.value) void choice.refresh(start.value, hours.value)
})
async function book() {
  if (!user.user) {
    const next = isDetail.value
      ? `${route.path}?${new URLSearchParams(resultsQuery.value)}`
      : props.showResults
        ? resultsUrl.value
        : '/booking'
    await navigateTo({
      path: '/auth',
      query: { next },
    })
    return
  }
  const result = await choice.submit(start.value, hours.value)
  if (result) await navigateTo('/account?booked=' + result.id)
}
</script>

<template>
  <Container>
    <section class="booking-page">
      <header class="booking-page__heading">
        <template v-if="isDetail">
          <h1>{{ workstation?.name ?? 'Игровое место' }}</h1>
          <LinkButton class="booking-page__back" :to="resultsUrl" variant="secondary" size="sm">
            К результатам
          </LinkButton>
        </template>
        <template v-else-if="showResults">
          <h1>Доступные <span>игровые места</span></h1>
          <LinkButton class="booking-page__back" :to="bookingUrl" variant="secondary" size="sm">
            Изменить параметры
          </LinkButton>
        </template>
        <template v-else>
          <span class="booking-page__eyebrow">Booking / Собери свой сетап</span>
          <h1>Место для<br /><span>твоей игры.</span></h1>
          <p>Выбери время и зал, затем сравни ПК или забронируй место на схеме.</p>
        </template>
      </header>
      <UiNotice v-if="loadError" tone="error" class="booking-page__error">
        <p>{{ loadError }}</p>
        <UiButton variant="secondary" size="sm" @click="load">Повторить загрузку</UiButton>
      </UiNotice>
      <UiEmpty v-else-if="!catalog" role="status">Загружаем схему клуба…</UiEmpty>
      <UiEmpty v-else-if="isDetail && !workstation" role="status"
        >Игровое место не найдено.</UiEmpty
      >
      <div v-else class="booking-page__layout">
        <div class="booking-page__main">
          <UiPanel v-if="showResults">
            <UiNotice v-if="!searchReady" tone="error">
              Выбранное время недоступно. Измените параметры поиска.
            </UiNotice>
            <UiEmpty v-else-if="loading" role="status">Проверяем доступность мест…</UiEmpty>
            <div v-else-if="availabilityFailed" class="booking-page__error">
              <UiNotice tone="error">{{ error }}</UiNotice>
              <UiButton variant="secondary" size="sm" @click="choice.refresh(start, hours)">
                Проверить ещё раз
              </UiButton>
            </div>
            <BookingResults
              v-else
              :catalog="catalog"
              :workstations="availableWorkstations"
              :booking-query="resultsQuery"
              :hours="hours"
              :selected="selected"
              :pending="pending"
              @select="choice.toggle"
            />
          </UiPanel>
          <template v-else-if="workstation">
            <WorkstationDetails
              :workstation="workstation"
              :zone="workstationZone"
              :hourly="workstationRate"
              :hours="hours"
              :loading="loading"
              :available="availableIds.has(workstation.id)"
              :selected="selected.includes(workstation.id)"
              :pending="pending"
              :valid-time="searchReady"
              :availability-error="availabilityFailed ? error : undefined"
              @select="choice.toggle"
              @retry="choice.refresh(start, hours)"
            />
            <BookingControls
              v-model:start="start"
              v-model:hours="hours"
              :minimum="minimum"
              :pending="pending"
            />
          </template>
          <template v-else>
            <BookingControls
              v-model:start="start"
              v-model:hours="hours"
              :minimum="minimum"
              :pending="pending"
            >
              <div class="booking-page__search-actions">
                <div class="booking-page__zone-field">
                  <p>Зал</p>
                  <UiTabs v-model="zone" variant="pills" label="Зал" :options="zoneTabs" />
                </div>
                <UiButton
                  class="booking-page__search"
                  :disabled="!searchReady || pending"
                  @click="navigateTo(resultsUrl)"
                >
                  Посмотреть характеристики и цены
                </UiButton>
              </div>
            </BookingControls>
            <section class="booking-page__map" aria-labelledby="booking-map-heading">
              <h2 id="booking-map-heading">Быстрое бронирование по схеме</h2>
              <p class="booking-page__note">Выбери свободный ПК и подтверди бронь.</p>
              <SeatLegend :loading="loading" />
              <UiSeatMap :seats="seats" :label="zoneName" @select="choice.toggle" />
            </section>
          </template>
        </div>
        <BookingSummary
          :range="usesSavedSearch && !searchReady ? null : range"
          :hours="hours"
          :seats="selectedSeats"
          :total="total"
          :error="usesSavedSearch && availabilityFailed ? undefined : error"
          :pending="pending"
          :loading="loading"
          :signed-in="!!user.user"
          :selection-hint="
            isDetail
              ? 'Добавь это место к брони.'
              : showResults
                ? 'Выбери свободные компьютеры в списке.'
                : undefined
          "
          @book="book"
        />
      </div>
    </section>
  </Container>
</template>

<style scoped>
.booking-page {
  padding-top: 48px;
  padding-bottom: 80px;
}
.booking-page__heading {
  margin-bottom: 40px;
}
.booking-page__eyebrow {
  font-size: var(--fs-11);
  text-transform: uppercase;
  letter-spacing: 0.18em;
  font-weight: 700;
  color: var(--acid);
}
.booking-page__heading h1 {
  font-size: var(--fs-80);
  margin-top: 16px;
}
.booking-page__heading h1 span {
  color: var(--acid);
}
.booking-page__heading p {
  margin-top: 16px;
  color: var(--muted);
  max-width: 608px;
  font-size: var(--fs-14);
}
.booking-page__error {
  display: grid;
  gap: 16px;
  justify-items: start;
}
.booking-page__layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 352px);
  gap: 24px;
  align-items: start;
}
.booking-page__main {
  display: grid;
  gap: 19px;
  min-width: 0;
}
.booking-page__note {
  font-size: var(--fs-13);
  color: var(--muted);
}
.booking-page__back {
  margin-top: 20px;
}
.booking-page__search-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  justify-content: space-between;
  gap: 16px;
}
.booking-page__zone-field {
  display: grid;
  gap: 10px;
  font-size: var(--fs-13);
  font-weight: 600;
}
.booking-page__map {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.booking-page__map h2 {
  font-family: var(--font-sans);
  font-size: var(--fs-22);
  text-transform: none;
  letter-spacing: 0;
}
@media (max-width: 1050px) {
  .booking-page__layout {
    grid-template-columns: minmax(0, 1fr) minmax(0, 304px);
  }
}
@media (max-width: 760px) {
  .booking-page {
    padding-top: 32px;
  }
  .booking-page__heading h1 {
    font-size: var(--fs-56);
  }
  .booking-page__layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .booking-page__search {
    width: 100%;
  }
}
</style>
