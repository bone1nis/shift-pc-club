import { describe, expect, it } from 'vitest'
import { parseBookingAssistantDraft } from '../../apps/web/src/features/booking-assistant/model/draft'

const draft = {
  result: {
    criteria: {
      headcount: 2,
      date: '2026-12-01',
      time: '20:00',
      duration_minutes: 120,
      earlier_minutes: 0,
      later_minutes: 30,
      budget_rubles: 2500,
      zone_ids: [1],
      excluded_zone_ids: [2],
      seating: 'together',
      split_first: 0,
    },
    options: [
      {
        starts_at: '2026-12-01T17:00:00+00:00',
        ends_at: '2026-12-01T19:00:00+00:00',
        zone_name: 'Арена',
        total_price: 72000,
        groups: [
          [
            { id: 1, name: 'PC-01' },
            { id: 2, name: 'PC-02' },
          ],
        ],
      },
    ],
    clarification: null,
    split_offer: null,
  },
  selectedIndex: 0,
  bookingKey: 'cda4531b-06d5-425c-8d0b-23b170f24ea2',
}

describe('booking assistant draft across login', () => {
  it('restores the selected seats, quoted price and idempotency key', () => {
    expect(parseBookingAssistantDraft(JSON.stringify(draft))).toEqual(draft)
  })

  it('restores the current message and earlier replies with the same booking draft', () => {
    const conversation = {
      ...draft,
      prompt: 'А если в 20:00?',
      history: [{ prompt: 'Двое завтра в 19:00 на два часа', result: draft.result }],
    }
    expect(parseBookingAssistantDraft(JSON.stringify(conversation))).toEqual(conversation)
  })

  it('ignores missing options and malformed storage', () => {
    expect(parseBookingAssistantDraft(JSON.stringify({ ...draft, selectedIndex: 1 }))).toBeNull()
    expect(parseBookingAssistantDraft('{ broken')).toBeNull()
  })
})
