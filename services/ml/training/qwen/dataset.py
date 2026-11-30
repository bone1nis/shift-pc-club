import argparse
from datetime import date, timedelta
from pathlib import Path
from random import Random

from .task import answer, compact, messages, question


TODAYS = [date(2026, 12, 1), date(2026, 4, 3), date(2027, 1, 21), date(2027, 8, 29)]
DAYS = [('сегодня', 0), ('завтра', 1), ('послезавтра', 2), ('позслезавтра', 2), ('после завтра', 2)]
MONTHS = 'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split()
COUNTS = [('я один', 1), ('один ПК', 1), ('нас двое', 2), ('нас трео', 3), ('с двумя кентами', 3),
          ('с 3 друзьями', 4), ('нас четверо', 4), ('пятеро', 5), ('компания из 6 человек', 6)]
DURATIONS = [('на час', 60), ('на полтора часа', 90), ('на пару чсов', 120), ('на 2 часа', 120),
             ('на три чса', 180), ('на 5 часво', 300), ('на 90 минут', 90), ('на5ч', 300)]
PERIODS = [('утра', False), ('вчером', True), ('вечера', True), ('утром', False)]
PART_REPLIES = [('утром', False), ('с утра', False), ('вечрм', True), ('вечером', True), ('вечер', True), ('после обеда, вечером', True)]


def dates(rng, today):
    if rng.random() < 0.6:
        word, days = rng.choice(DAYS)
        return word, today + timedelta(days=days)
    when = today + timedelta(days=rng.randint(1, 35))
    if rng.random() < 0.5:
        return f'{when.day} {MONTHS[when.month - 1]}', when
    return when.strftime('%d.%m'), when


def booking_hours(rng):
    hour = rng.choice((7, 8, 9, 10, 11))
    mode = rng.randrange(3)
    if mode == 0:
        return rng.choice((f'в {hour} часов', f'в{hour}чс', f'в {hour}')), {'pending_hour': hour}, 'daypart'
    if mode == 1:
        word, evening = rng.choice(PERIODS)
        start = hour + (12 if evening else 0)
        return rng.choice((f'в {hour} часов {word}', f'в {hour} {word}')), {'time': f'{start:02}:00'}, None
    hour, minutes = rng.randint(8, 22), rng.choice((0, 30))
    return f'в {hour:02}:{minutes:02}', {'time': f'{hour:02}:{minutes:02}'}, None


def club_zones(rng):
    arena_id, vip_id, lounge_id = rng.sample(range(1, 32), 3)
    return [{'id': arena_id, 'name': 'Арена'}, {'id': vip_id, 'name': 'VIP'}, {'id': lounge_id, 'name': 'Лаунж'}]


def full_request(rng, today):
    day, when = dates(rng, today)
    hour, parsed_hour, ask = booking_hours(rng)
    text, headcount = rng.choice(COUNTS)
    duration, minutes = rng.choice(DURATIONS)
    zones = club_zones(rng)
    fields = {'date': when.isoformat(), 'headcount': headcount, 'duration_minutes': minutes, **parsed_hour}
    fragments = [day, hour, text, duration]
    if rng.random() < 0.65:
        if rng.random() < 0.3:
            fragments.append(rng.choice(('без VIP', 'без випа', 'только без виp')))
            fields['excluded_zone_ids'] = [zones[1]['id']]
        else:
            fragments.append(rng.choice(('в випе', 'в VIP', 'в вiп')))
            fields['zone_ids'] = [zones[1]['id']]
    if rng.random() < 0.4:
        budget = rng.choice((500, 1400, 2500, 3500))
        fragments.append(rng.choice((f'до {budget} руб', f'бюджет {budget}', f'не дороже {budget}')))
        fields['budget_rubles'] = budget
    if headcount > 1 and rng.random() < 0.35:
        phrase, seating = rng.choice((('рядом', 'together'), ('в одном ряду', 'row'), ('желательно рядом', 'prefer_together')))
        fragments.append(phrase)
        fields['seating'] = seating
    rng.shuffle(fragments)
    opening = rng.choice(('', 'го ', 'хочу поиграть ', 'подбери пж ', 'нужна бронь, '))
    return question(opening + rng.choice((' ', ', ')).join(fragments), today, zones=zones), answer(fields, ask)


def follow_up(rng, today):
    zones = club_zones(rng)
    previous = {
        'headcount': rng.randint(2, 6), 'date': (today + timedelta(days=3)).isoformat(),
        'time': rng.choice(('14:00', '18:30', '20:00')), 'duration_minutes': rng.choice((90, 120, 180)),
        'zone_ids': [zones[1]['id']], 'budget_rubles': rng.choice((0, 800, 3000)),
    }
    if rng.random() < 0.5:
        previous['excluded_zone_ids'] = [zones[2]['id']]
    kind = rng.randrange(12)
    ask, clear = None, ()
    if kind == 0:
        day, when = dates(rng, today)
        phrase, fields = rng.choice((f'а можн на {day}?', f'лучше {day}', f'перенесем на {day}')), {'date': when.isoformat()}
    elif kind == 1:
        phrase, fields, ask = booking_hours(rng)
    elif kind == 2:
        hour = rng.choice((7, 8, 9, 10, 11))
        previous['pending_hour'] = hour
        previous.pop('time')
        phrase, evening = rng.choice(PART_REPLIES)
        fields = {'time': f'{hour + (12 if evening else 0):02}:00'}
    elif kind == 3:
        phrase, count = rng.choice(COUNTS)
        fields = {'headcount': count}
    elif kind == 4:
        phrase, duration = rng.choice(DURATIONS)
        fields = {'duration_minutes': duration}
    elif kind == 5:
        phrase = rng.choice(('только без вiп', 'без VIP', 'вип не надо', 'исключи вип'))
        fields = {'excluded_zone_ids': sorted({*previous.get('excluded_zone_ids', []), zones[1]['id']})}
    elif kind == 6:
        phrase, fields = 'всё-таки в випе', {'zone_ids': [zones[1]['id']]}
        previous.pop('zone_ids')
        previous['excluded_zone_ids'] = [zones[1]['id']]
    elif kind == 7:
        budget = rng.choice((1500, 2700, 4000))
        phrase, fields = f'макс {budget}, только без випа', {
            'budget_rubles': budget, 'excluded_zone_ids': sorted({*previous.get('excluded_zone_ids', []), zones[1]['id']}),
        }
    elif kind == 8:
        phrase, fields = rng.choice((('на полчаса позже можно', {'later_minutes': 30}),
                                    ('на час раньше', {'earlier_minutes': 60}),
                                    ('давай без лимита', {'budget_rubles': 0})))
    elif kind == 9:
        phrase, fields, ask, clear = 'на 2 или на 5 часов', None, 'duration', ('duration_minutes',)
    elif kind == 10:
        phrase, fields, ask, clear = 'с 12 по 15 января', None, 'date', ('date',)
    else:
        return question('да, две группы нормально', today, previous, offered_split=True, zones=zones), answer({'seating': 'split', 'split_first': 0})
    return question(phrase, today, previous, zones=zones), answer(fields, ask, clear)


def dataset(size, seed):
    rng = Random(seed)
    rows = []
    for _ in range(size):
        today = rng.choice(TODAYS)
        item, expected = (full_request if rng.random() < 0.57 else follow_up)(rng, today)
        rows.append((item, expected))
    for phrase, target in (
        ('Компьютер 7 сломан', answer(ask='booking')),
        ('Сколько стоит кола?', answer(ask='booking')),
        ('Бронь в зале Луна', answer(ask='zone')),
        ('Хочу на пару чсов с кентами затусить 5 декабря в 9 часов на 5 часов',
         answer({'date': '2026-12-05', 'pending_hour': 9}, 'daypart', ('duration_minutes',))),
        ('5 декабр', answer({'date': '2026-12-05'})),
    ):
        rows.append((question(phrase, TODAYS[0]), target))
    rng.shuffle(rows)
    return rows


def write_dataset(output, rows):
    with output.open('w', encoding='utf-8') as stream:
        for item, expected in rows:
            chat = [*messages(item), {'role': 'assistant', 'content': compact(expected)}]
            stream.write(compact({'messages': chat}) + '\n')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)
    training = dataset(530, 17)
    training_inputs = {compact(item) for item, _ in training}
    validation = [(item, expected) for item, expected in dataset(90, 101) if compact(item) not in training_inputs]
    write_dataset(args.output / 'train.jsonl', training)
    write_dataset(args.output / 'valid.jsonl', validation[:64])
    print(f'{len(training)} training rows, {len(validation[:64])} validation rows')


if __name__ == '__main__':
    main()
