import { z } from 'zod'
import type { BookingApi } from './generated/api'

export type BookingAssistantSettings = BookingApi['GET /booking-assistant']['response']['data']
export type BookingAssistantResult = BookingApi['POST /booking-assistant']['response']['data']
export type BookingAssistantOption = BookingAssistantResult['options'][number]

const ids = z.array(z.number().int().positive())
const dateTime = z.string().refine((value) => Number.isFinite(Date.parse(value)))
const quote = {
  starts_at: dateTime,
  ends_at: dateTime,
  zone_name: z.string(),
  total_price: z.number().int().nonnegative(),
}

export const bookingAssistantResultSchema = z.object({
  criteria: z.object({
    headcount: z.number().int().nullable(),
    date: z.string().nullable(),
    time: z.string().nullable(),
    pending_hour: z.number().int().min(1).max(12).nullable().optional(),
    duration_minutes: z.number().int().nullable(),
    earlier_minutes: z.number().int().nonnegative(),
    later_minutes: z.number().int().nonnegative(),
    budget_rubles: z.number().int().nonnegative(),
    zone_ids: ids,
    excluded_zone_ids: ids,
    seating: z.enum(['together', 'row', 'prefer_together', 'split', 'any']),
    split_first: z.number().int().nonnegative(),
  }),
  options: z.array(
    z.object({
      ...quote,
      groups: z
        .array(z.array(z.object({ id: z.number().int().positive(), name: z.string() })).min(1))
        .min(1)
        .max(2),
    }),
  ),
  split_offer: z.array(z.number().int().positive()).length(2).nullable(),
  clarification: z.string().nullable(),
  alternative: z
    .object({ zone_id: z.number().int().positive(), ...quote })
    .nullable()
    .optional(),
}) satisfies z.ZodType<BookingAssistantResult>
