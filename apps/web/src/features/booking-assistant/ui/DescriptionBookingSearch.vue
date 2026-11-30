<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from '#imports'
import { UiButton, UiField, UiNotice, UiPanel } from '@shift/ui'
import type { Zone } from '@shift/contracts'
import { useUserStore } from '@fsd/entities/user'
import { dateTime, money } from '@fsd/shared/format'
import { LinkButton } from '@fsd/shared/ui'
import { useBookingAssistantSearch } from '../model/search'

const props = defineProps<{ zones?: Zone[] }>()
const route = useRoute()
const user = useUserStore()
const {
  result,
  history,
  lastPrompt,
  pendingPrompt,
  selected,
  message,
  searching,
  booking,
  needsRefresh,
  error,
  confirmationError,
  search,
  choose,
  confirm,
  reset,
} = useBookingAssistantSearch()
const example = 'Завтра в 15:00 на 5 часов в VIP. Буду с тремя друзьями.'
const loginLink = computed(() => '/auth?' + new URLSearchParams({ next: route.fullPath }))
const log = ref<HTMLElement | null>(null)
const displayedPrompt = computed(() => (searching.value ? pendingPrompt.value : lastPrompt.value))
const recentHistory = computed(() => {
  const turns = history.value.slice().reverse()
  if (searching.value && result.value) {
    turns.unshift({ prompt: lastPrompt.value ?? null, result: result.value })
  }
  return turns
})

watch(
  searching,
  () => {
    if (log.value) log.value.scrollTop = 0
  },
  { flush: 'post' },
)

const names = (ids: number[]) =>
  ids.map((id) => props.zones?.find((zone) => zone.id === id)?.name ?? `Зал №${id}`).join(', ')
const seatingLabels = {
  any: '',
  together: 'Рядом',
  row: 'В одном ряду',
  prefer_together: 'Желательно рядом',
  split: 'Две группы в одном зале',
}
const details = computed(() => {
  const criteria = result.value?.criteria
  if (!criteria) return []
  return [
    criteria.headcount === 1
      ? '1 место'
      : criteria.headcount && `Компания из ${criteria.headcount} человек`,
    [criteria.date?.split('-').reverse().join('.'), criteria.time].filter(Boolean).join(' '),
    criteria.duration_minutes &&
      (criteria.duration_minutes % 60 === 0
        ? `${criteria.duration_minutes / 60} ч`
        : `${criteria.duration_minutes} мин`),
    criteria.budget_rubles > 0 && `До ${money(criteria.budget_rubles * 100)}`,
    criteria.earlier_minutes > 0 && `До ${criteria.earlier_minutes} мин раньше`,
    criteria.later_minutes > 0 && `До ${criteria.later_minutes} мин позже`,
    criteria.zone_ids.length > 0 && names(criteria.zone_ids),
    criteria.excluded_zone_ids.length > 0 && `Без залов ${names(criteria.excluded_zone_ids)}`,
    seatingLabels[criteria.seating],
  ].filter(Boolean)
})
const suggestions = computed(() => {
  const answer = result.value
  if (answer?.criteria.pending_hour === 12) return ['Днём', 'Ночью']
  if (answer?.criteria.pending_hour) return ['Утром', 'Вечером']
  if (!answer?.options.length) return []
  return [
    ...(answer.criteria.later_minutes < 30 ? ['Можно на полчаса позже'] : []),
    ...(answer.options.some((option) => option.zone_name.toLowerCase() === 'vip')
      ? ['Только без VIP']
      : []),
  ]
})
</script>

<template>
  <UiPanel>
    <form
      class="description-search__form"
      role="search"
      aria-label="Подбор по описанию"
      @submit.prevent="search()"
    >
      <UiField
        v-model="message"
        type="search"
        :label="result ? 'Что изменить?' : 'Поиск по описанию'"
        :placeholder="result ? 'Например, в 16:00' : 'Например, завтра в 15:00'"
        :maxlength="600"
        :disabled="searching || booking"
      />
      <UiButton
        class="description-search__submit"
        type="submit"
        size="sm"
        :aria-label="result ? 'Уточнить подбор' : 'Найти места'"
        :loading="searching"
        :disabled="!message.trim() || booking"
      >
        {{ result ? 'Уточнить' : 'Найти' }}
      </UiButton>
    </form>
    <div class="description-search__actions description-search__shortcuts">
      <template v-if="!message.trim() && !searching && !booking">
        <UiButton
          v-for="suggestion in suggestions"
          :key="suggestion"
          class="description-search__shortcut"
          variant="ghost"
          size="sm"
          @click="search('ask', suggestion)"
          >{{ suggestion }}</UiButton
        >
      </template>
      <UiButton
        v-if="result"
        class="description-search__shortcut"
        variant="ghost"
        size="sm"
        :disabled="searching || booking"
        @click="reset"
        >Новый запрос</UiButton
      >
      <UiButton
        v-else
        class="description-search__shortcut"
        variant="ghost"
        size="sm"
        :disabled="searching"
        @click="message = example"
        >Подставить пример</UiButton
      >
    </div>
    <UiNotice v-if="error" tone="error">{{ error }}</UiNotice>

    <div
      v-if="result || searching"
      ref="log"
      class="description-search__log"
      role="log"
      aria-label="Диалог о бронировании"
      tabindex="0"
    >
      <p v-if="searching" class="description-search__reply description-search__muted">
        Подбираем свободные места…
      </p>
      <div v-else-if="result" class="description-search__reply description-search__latest">
        <ul v-if="details.length" class="description-search__criteria" aria-label="Условия подбора">
          <li v-for="detail in details" :key="String(detail)">{{ detail }}</li>
        </ul>
        <p v-if="result.clarification">{{ result.clarification }}</p>
        <div v-if="result.split_offer" class="description-search__follow-up">
          <p>
            Подойдут две группы в одном зале? Есть {{ result.split_offer.join(' и ') }} места рядом.
          </p>
          <div>
            <UiButton variant="secondary" :disabled="searching || booking" @click="search('split')">
              Показать две группы
            </UiButton>
          </div>
        </div>
        <div v-if="result.alternative" class="description-search__follow-up">
          <div>
            <strong>Свободно в зале «{{ result.alternative.zone_name }}»</strong>
            <p>
              {{ dateTime(result.alternative.starts_at) }} —
              {{ dateTime(result.alternative.ends_at) }} ·
              {{ money(result.alternative.total_price) }}
            </p>
          </div>
          <div>
            <UiButton
              variant="secondary"
              :disabled="searching || booking"
              @click="search('alternative')"
            >
              Показать места в этом зале
            </UiButton>
          </div>
        </div>
        <p
          v-if="
            !result.options.length &&
            !result.clarification &&
            !result.split_offer &&
            !result.alternative
          "
        >
          Свободных вариантов по этим условиям нет. Попробуй уточнить время, зал или бюджет.
        </p>
        <ul
          v-if="result.options.length"
          class="description-search__options"
          aria-label="Варианты бронирования"
        >
          <li
            v-for="(option, index) in result.options"
            :key="`${option.starts_at}/${option.groups[0]?.[0]?.id}`"
            :class="{ 'description-search__option--selected': selected === option }"
          >
            <div class="description-search__option-title">
              <h2>{{ option.zone_name }}</h2>
              <strong>{{ money(option.total_price) }}</strong>
            </div>
            <p class="description-search__muted">
              {{ dateTime(option.starts_at) }} — {{ dateTime(option.ends_at) }}
            </p>
            <p v-for="(group, groupIndex) in option.groups" :key="groupIndex">
              <span v-if="option.groups.length > 1">Группа {{ groupIndex + 1 }} · </span>
              {{ group.map((seat) => seat.name).join(', ') }}
            </p>
            <UiButton
              size="sm"
              :variant="selected === option ? 'primary' : 'secondary'"
              :aria-pressed="selected === option"
              :disabled="searching || booking"
              @click="choose(index)"
              >{{ selected === option ? 'Выбрано' : 'Выбрать вариант' }}</UiButton
            >
          </li>
        </ul>
      </div>
      <p v-if="displayedPrompt" class="description-search__user">
        <span class="sr-only">Ты. </span>{{ displayedPrompt }}
      </p>
      <template v-for="(turn, index) in recentHistory" :key="index">
        <div class="description-search__reply description-search__past">
          <p v-if="turn.result.clarification">{{ turn.result.clarification }}</p>
          <ul v-if="turn.result.options.length">
            <li v-for="(option, optionIndex) in turn.result.options" :key="optionIndex">
              {{ option.zone_name }} · {{ dateTime(option.starts_at) }} ·
              {{ money(option.total_price) }}
            </li>
          </ul>
          <p v-else-if="turn.result.alternative">
            Свободно в зале «{{ turn.result.alternative.zone_name }}» ·
            {{ dateTime(turn.result.alternative.starts_at) }} ·
            {{ money(turn.result.alternative.total_price) }}
          </p>
          <p v-else-if="turn.result.split_offer">
            Вариант для двух групп в одном зале · {{ turn.result.split_offer.join(' и ') }} места.
          </p>
          <p v-else-if="!turn.result.clarification">Свободных вариантов по этим условиям нет.</p>
        </div>
        <p v-if="turn.prompt" class="description-search__user">
          <span class="sr-only">Ты. </span>{{ turn.prompt }}
        </p>
      </template>
    </div>

    <div v-if="selected && !searching" class="description-search__confirmation">
      <div>
        <h2>Твой выбор</h2>
        <p>
          {{ selected.zone_name }} · {{ dateTime(selected.starts_at) }} ·
          {{ money(selected.total_price) }}
        </p>
      </div>
      <div class="description-search__actions">
        <UiButton v-if="needsRefresh" variant="secondary" @click="search('refresh')">
          Обновить варианты
        </UiButton>
        <UiButton v-else-if="user.user" :loading="booking" @click="confirm">
          Подтвердить бронь
        </UiButton>
        <LinkButton v-else-if="user.loaded" :to="loginLink">Войти для бронирования</LinkButton>
      </div>
      <UiNotice v-if="confirmationError" tone="error">{{ confirmationError }}</UiNotice>
    </div>
  </UiPanel>
</template>

<style scoped>
.description-search__muted {
  color: var(--muted);
}
.description-search__log {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  block-size: clamp(16rem, 50dvh, 30rem);
  overflow: auto;
  gap: 12px;
  padding: 12px;
  background: var(--sunken);
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
}
.description-search__user,
.description-search__reply {
  min-width: 0;
  padding: 10px 14px;
  border-radius: var(--radius-sm);
  overflow-wrap: anywhere;
}
.description-search__user {
  justify-self: end;
  max-width: min(85%, 42rem);
  background: var(--success-bg);
  white-space: pre-wrap;
}
.description-search__reply {
  display: grid;
  justify-self: start;
  gap: 10px;
  max-width: 100%;
  background: var(--surface);
  border: 1px solid var(--line);
}
.description-search__latest {
  width: min(100%, 56rem);
}
.description-search__past {
  color: var(--muted);
  font-size: var(--fs-14);
}
.description-search__past ul {
  margin: 0;
  padding-left: 1rem;
}
.description-search__follow-up {
  display: grid;
  gap: 8px;
}
.description-search__form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: end;
  gap: 8px;
}
.description-search__submit {
  min-height: 51px;
  text-transform: none;
  letter-spacing: normal;
}
.description-search__shortcuts {
  margin-top: -12px;
}
.description-search__shortcut {
  min-height: 36px;
  padding: 5px 8px;
  border-color: transparent;
  text-transform: none;
  letter-spacing: normal;
}
.description-search__actions,
.description-search__criteria {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.description-search__criteria,
.description-search__options {
  list-style: none;
  margin: 0;
  padding: 0;
}
.description-search__criteria li {
  font-size: var(--fs-13);
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  padding: 4px 8px;
}
.description-search__options {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
  gap: 12px;
}
.description-search__options li {
  display: grid;
  align-content: start;
  justify-items: start;
  gap: 8px;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  overflow-wrap: anywhere;
}
.description-search__options .description-search__option--selected {
  border-color: var(--acid);
  background: var(--sunken);
}
.description-search__option-title {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  width: 100%;
  gap: 8px;
}
.description-search__option-title h2,
.description-search__confirmation h2 {
  font-family: var(--font-sans);
  font-size: var(--fs-18);
  text-transform: none;
  letter-spacing: 0;
}
.description-search__confirmation {
  display: grid;
  gap: 12px;
  border-top: 1px solid var(--line);
  padding-top: 16px;
}
</style>
