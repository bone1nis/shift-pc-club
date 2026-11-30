import json
import unittest

from booking_ml.qwen import review_output, zone_aliases
from booking_ml.schemas import BookingQuestion
from booking_ml.spelling import normalize_query


class QwenBookingTest(unittest.TestCase):
    def review(self, message, raw, previous=None):
        question = BookingQuestion(
            message=message, today='2026-12-01', previous=previous,
            zones=[{'id': 42, 'name': 'Арена'}, {'id': 83, 'name': 'VIP'}],
        )
        aliases = zone_aliases(question)
        update = review_output(raw, normalize_query(message, aliases), aliases, question)
        return update.model_dump(mode='json', exclude_defaults=True)

    def test_explicit_ambiguity_overrides_guessed_hour_and_duration(self):
        result = self.review('в 9 чс на 2 часа или на 5 часов нас трео', json.dumps({'changes': {
            'time': '09:00', 'headcount': 2, 'duration_minutes': 120,
        }}))
        self.assertEqual(result['changes'], {'pending_hour': 9, 'headcount': 3})
        self.assertEqual(result['clear'], ['duration_minutes'])
        self.assertIn('В 9 утра или в 9 вечера?', result['clarification'])

    def test_daypart_reply_keeps_other_conditions_and_resolves_pending_hour(self):
        result = self.review('вечрм', json.dumps({'changes': {
            'time': '20:00', 'headcount': 4, 'date': '2026-12-01', 'duration_minutes': 90,
        }}), previous={'pending_hour': 9, 'date': '2026-12-05', 'duration_minutes': 300})
        self.assertEqual(result, {'changes': {'time': '21:00'}})

    def test_ambiguous_month_clears_the_previously_selected_date(self):
        result = self.review('а на 5 ию?', '{"changes":{"date":"2026-07-05"}}', previous={'date': '2026-12-05'})
        self.assertEqual(result, {'clear': ['date'], 'clarification': 'Какой месяц? Напишите его полностью.'})

    def test_invalid_generation_asks_for_clarification(self):
        self.assertEqual(self.review('а можно?', 'invalid JSON'), {
            'clarification': 'Уточните дату, время, число гостей или длительность брони.',
        })

    def test_explicit_query_values_are_preserved_with_typos(self):
        result = self.review('5декбр в9чвчером, нас четыро, на5чс, без вiп', json.dumps({'changes': {
            'time': '23:00', 'excluded_zone_ids': [83], 'seating': 'together',
        }}))
        self.assertEqual(result, {'changes': {
            'date': '2026-12-05', 'time': '21:00', 'headcount': 4, 'duration_minutes': 300,
            'excluded_zone_ids': [83],
        }})

    def test_yearless_date_and_count_with_friends(self):
        result = self.review('12 января в 15 часов на 5 часов в випе с 3 друзьями', json.dumps({'changes': {
            'date': '2026-01-12', 'zone_ids': [83],
        }}))
        self.assertEqual(result, {'changes': {
            'date': '2027-01-12', 'time': '15:00', 'headcount': 4, 'duration_minutes': 300, 'zone_ids': [83],
        }})
