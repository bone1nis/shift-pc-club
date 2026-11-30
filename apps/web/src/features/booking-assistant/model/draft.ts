import { z } from 'zod'
import { bookingAssistantResultSchema } from '@shift/contracts'

const promptSchema = z.string().min(1).max(600).nullable()
const turnSchema = z.object({ prompt: promptSchema, result: bookingAssistantResultSchema })

const draftSchema = z
  .object({
    result: bookingAssistantResultSchema,
    selectedIndex: z.number().int().nonnegative().nullable(),
    bookingKey: z.uuid().nullable(),
    prompt: promptSchema.optional(),
    history: z.array(turnSchema).optional(),
  })
  .refine(({ result, selectedIndex, bookingKey }) =>
    selectedIndex === null
      ? bookingKey === null
      : !!bookingKey && result.options[selectedIndex] !== undefined,
  )

export type BookingAssistantDraft = z.infer<typeof draftSchema>

export function parseBookingAssistantDraft(
  serialized: string | null,
): BookingAssistantDraft | null {
  if (serialized === null) return null
  try {
    const draft = draftSchema.safeParse(JSON.parse(serialized))
    return draft.success ? draft.data : null
  } catch {
    return null
  }
}
