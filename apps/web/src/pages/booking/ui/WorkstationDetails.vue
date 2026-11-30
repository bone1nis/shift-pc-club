<script setup lang="ts">
import { computed } from 'vue'
import { UiButton, UiNotice, UiPanel } from '@shift/ui'
import type { Workstation } from '@fsd/entities/club'
import { money } from '@fsd/shared/format'

const props = defineProps<{
  workstation: Workstation
  zone?: string
  hourly: number
  hours: number
  loading: boolean
  available: boolean
  selected: boolean
  pending: boolean
  validTime: boolean
  availabilityError?: string
}>()
defineEmits<{ select: [id: number]; retry: [] }>()

const maintenance = computed(() => props.workstation.status === 'maintenance')
</script>

<template>
  <UiPanel title="Характеристики" :eyebrow="zone">
    <dl class="workstation-specs">
      <div>
        <dt>Процессор</dt>
        <dd>{{ workstation.specs.cpu }}</dd>
      </div>
      <div>
        <dt>Видеокарта</dt>
        <dd>{{ workstation.specs.gpu }}</dd>
      </div>
      <div>
        <dt>Оперативная память</dt>
        <dd>{{ workstation.specs.ram }}</dd>
      </div>
      <div>
        <dt>Монитор</dt>
        <dd>{{ workstation.specs.monitor }}</dd>
      </div>
    </dl>
    <div class="workstation-offer">
      <div>
        <p class="workstation-price">{{ money(hourly * hours) }} за {{ hours }} ч</p>
        <p class="workstation-rate">{{ money(hourly) }} / ч</p>
      </div>
      <UiButton
        :variant="selected ? 'secondary' : 'primary'"
        :disabled="pending || loading || !validTime || maintenance || !available"
        :aria-pressed="selected"
        @click="$emit('select', workstation.id)"
      >
        {{ selected ? 'Убрать из брони' : 'Добавить к брони' }}
      </UiButton>
    </div>
    <UiNotice v-if="!validTime" tone="error">Выберите актуальное время бронирования.</UiNotice>
    <div v-else-if="availabilityError" class="workstation-retry">
      <UiNotice tone="error">{{ availabilityError }}</UiNotice>
      <UiButton variant="secondary" size="sm" @click="$emit('retry')">Проверить ещё раз</UiButton>
    </div>
    <p v-else role="status" class="workstation-availability">
      <template v-if="loading">Проверяем доступность…</template>
      <template v-else-if="maintenance">Место на обслуживании.</template>
      <template v-else-if="available">Свободно на выбранное время.</template>
      <template v-else>Занято на выбранное время.</template>
    </p>
  </UiPanel>
</template>

<style scoped>
.workstation-specs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin: 0;
}
.workstation-specs > div {
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
}
.workstation-specs dt,
.workstation-rate,
.workstation-availability {
  color: var(--muted);
  font-size: var(--fs-13);
}
.workstation-specs dd {
  margin: 5px 0 0;
  overflow-wrap: anywhere;
  font-weight: 700;
}
.workstation-offer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.workstation-price {
  font-size: var(--fs-22);
  font-weight: 700;
}
.workstation-retry {
  display: grid;
  gap: 12px;
  justify-items: start;
}
@media (max-width: 480px) {
  .workstation-specs {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
