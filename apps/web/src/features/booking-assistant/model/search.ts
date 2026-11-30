import { computed, onMounted, ref } from 'vue'
import { navigateTo, useState } from '#imports'
import {
  bookingSchema,
  bookingAssistantResultSchema,
  type BookingAssistantSettings,
} from '@shift/contracts'
import { useUserStore } from '@fsd/entities/user'
import { track } from '@fsd/shared/analytics'
import { api, ApiFailure, apiParsed, errorMessage } from '@fsd/shared/api'
import { parseBookingAssistantDraft, type BookingAssistantDraft } from './draft'

const endpoint = '/api/booking/booking-assistant'
const storageKey = 'shift-booking-assistant'
const legacyStorageKey = 'shift-group-booking'

export function getBookingAssistantSettings() {
  return api<BookingAssistantSettings>(endpoint)
}

export function useBookingAssistantSearch() {
  const user = useUserStore()
  const draft = useState<BookingAssistantDraft | null>('booking-assistant', () => null)
  const result = computed(() => draft.value?.result)
  const history = computed(() => draft.value?.history ?? [])
  const lastPrompt = computed(() => draft.value?.prompt)
  const selected = computed(() =>
    draft.value?.selectedIndex == null
      ? undefined
      : draft.value.result.options[draft.value.selectedIndex],
  )
  const message = useState('booking-assistant-message', () => '')
  const requestInFlight = useState<{ prompt: string | null } | null>(
    'booking-assistant-request',
    () => null,
  )
  const pendingPrompt = computed(() => requestInFlight.value?.prompt)
  const searching = computed(() => requestInFlight.value !== null)
  const booking = useState('booking-assistant-confirmation', () => false)
  const needsRefresh = ref(false)
  const error = ref('')
  const confirmationError = ref('')

  function save(value: BookingAssistantDraft | null) {
    draft.value = value
    try {
      if (value) sessionStorage.setItem(storageKey, JSON.stringify(value))
      else sessionStorage.removeItem(storageKey)
      sessionStorage.removeItem(legacyStorageKey)
    } catch {
      // Поиск в текущем окне работает при отключённом sessionStorage.
    }
  }

  onMounted(() => {
    try {
      const restored = parseBookingAssistantDraft(
        sessionStorage.getItem(storageKey) ?? sessionStorage.getItem(legacyStorageKey),
      )
      if (restored) {
        draft.value = restored
        const criteria = restored.result.criteria
        const conflictingZones = criteria.zone_ids.some((id) =>
          criteria.excluded_zone_ids.includes(id),
        )
        if (
          !restored.result.options.length &&
          (conflictingZones ||
            (restored.result.alternative === undefined && !restored.result.clarification))
        ) {
          void search('refresh')
        }
      }
    } catch {
      // Восстановление черновика необязательно для нового поиска.
    }
  })

  async function search(
    action: 'ask' | 'refresh' | 'split' | 'alternative' = 'ask',
    suggestion?: string,
  ) {
    if (searching.value || booking.value) return
    const current = draft.value
    const text = (suggestion ?? message.value).trim()
    let previous = current?.result.criteria
    const split = current?.result.split_offer
    const alternative = current?.result.alternative
    if (action === 'ask' ? !text : !previous) return

    let prompt = action === 'ask' ? text : null
    if (previous && action === 'split' && split) {
      previous = { ...previous, seating: 'split', split_first: split[0]! }
      prompt = 'Покажи две группы в одном зале'
    }
    if (previous && action === 'alternative' && alternative) {
      previous = { ...previous, zone_ids: [alternative.zone_id] }
      prompt = `Покажи места в зале «${alternative.zone_name}»`
    }
    const input = message.value
    if (action === 'ask' && suggestion === undefined) message.value = ''
    requestInFlight.value = { prompt }
    error.value = ''
    try {
      const body =
        action === 'ask' ? { message: text, previous, offered_split: !!split } : { previous }
      const data = await apiParsed(bookingAssistantResultSchema, endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      })
      save({
        result: data,
        selectedIndex: null,
        bookingKey: null,
        prompt: prompt ?? current?.prompt ?? null,
        history:
          prompt && current
            ? [
                ...(current.history ?? []),
                { prompt: current.prompt ?? null, result: current.result },
              ]
            : (current?.history ?? []),
      })
      needsRefresh.value = false
      confirmationError.value = ''
    } catch (cause) {
      error.value = errorMessage(cause)
      if (action === 'ask' && suggestion === undefined) message.value = input
    } finally {
      requestInFlight.value = null
    }
  }

  function choose(index: number) {
    const current = draft.value
    if (
      !current?.result.options[index] ||
      current.selectedIndex === index ||
      searching.value ||
      booking.value
    )
      return
    if (current.selectedIndex === null) track('booking_started', '/booking')
    save({ ...current, selectedIndex: index, bookingKey: crypto.randomUUID() })
    needsRefresh.value = false
    confirmationError.value = ''
  }

  async function confirm() {
    const option = selected.value
    const key = draft.value?.bookingKey
    if (!option || !key || !user.user || booking.value || searching.value || needsRefresh.value)
      return

    booking.value = true
    confirmationError.value = ''
    try {
      const ticket = await apiParsed(bookingSchema, '/api/booking/bookings', {
        method: 'POST',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify({
          starts_at: option.starts_at,
          ends_at: option.ends_at,
          workstation_ids: option.groups.flat().map((seat) => seat.id),
          expected_total_price: option.total_price,
        }),
      })
      save(null)
      await navigateTo('/account?booked=' + ticket.id)
    } catch (cause) {
      confirmationError.value = errorMessage(cause)
      needsRefresh.value = cause instanceof ApiFailure && [409, 422].includes(cause.status)
    } finally {
      booking.value = false
    }
  }

  function reset() {
    save(null)
    message.value = ''
    error.value = ''
    confirmationError.value = ''
    needsRefresh.value = false
  }

  return {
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
  }
}
