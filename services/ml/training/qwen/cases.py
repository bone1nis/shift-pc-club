from .task import answer, question


TODAY = '2026-12-01'
ZONES = [{'id': 87, 'name': 'Арена'}, {'id': 94, 'name': 'VIP'}, {'id': 122, 'name': 'Лаунж'}]
PREVIOUS = {'date': '2026-12-13', 'time': '19:30', 'headcount': 4, 'duration_minutes': 180, 'zone_ids': [94]}
PENDING = {'date': '2026-12-05', 'pending_hour': 9, 'headcount': 3, 'duration_minutes': 300}


def tests():
    for name, message, previous, expected in (
        ('typos', 'позлезвтра в 9 чс, нас трeо на 5 часво', None,
         answer({'date': '2026-12-03', 'headcount': 3, 'duration_minutes': 300, 'pending_hour': 9}, 'daypart')),
        ('month_glued', '5декбр в9чвчером, нас четыро, на5чс, без вiп', None,
         answer({'date': '2026-12-05', 'time': '21:00', 'headcount': 4, 'duration_minutes': 300, 'excluded_zone_ids': [94]})),
        ('party_slang', 'в 19 часов после завтра с двумя корешами на часик', None,
         answer({'date': '2026-12-03', 'time': '19:00', 'headcount': 3, 'duration_minutes': 60})),
        ('single', 'мне нужен комп завтра с 20:30 до 500 ₽, на полчаса', None,
         answer({'headcount': 1, 'date': '2026-12-02', 'time': '20:30', 'budget_rubles': 500, 'duration_minutes': 30})),
        ('around', 'Троим на 1,5 часа в 18:00 20-го декабря, сидеть рядом', None,
         answer({'headcount': 3, 'duration_minutes': 90, 'time': '18:00', 'date': '2026-12-20', 'seating': 'together'})),
        ('friends', '12 января в 15 часов надо комп забронить на 5 часов в випе с 3 друзьями буду', None,
         answer({'date': '2027-01-12', 'time': '15:00', 'headcount': 4, 'duration_minutes': 300, 'zone_ids': [94]})),
        ('before_new_year', '30.12 в 20:00 на четыре часа и два компа', None,
         answer({'date': '2026-12-30', 'time': '20:00', 'duration_minutes': 240, 'headcount': 2})),
        ('evening', 'вечрм', PENDING, answer({'time': '21:00'})),
        ('morning', 'тогда утром, пожалуйста', PENDING, answer({'time': '09:00'})),
        ('new_hour', 'не, в 8 вечера', PENDING, answer({'time': '20:00'})),
        ('other_cond', 'четверо с нами будет всего', PENDING, answer({'headcount': 4}, 'daypart')),
        ('no_guess_hour', 'можно в восемь часов?', PREVIOUS, answer({'pending_hour': 8}, 'daypart')),
        ('date_followup', 'а на послезавр можно?', PREVIOUS, answer({'date': '2026-12-03'})),
        ('time_followup', 'сдвинь на 22:30 пж', PREVIOUS, answer({'time': '22:30'})),
        ('duration_followup', 'лучше ровно на 45 мин', PREVIOUS, answer({'duration_minutes': 45})),
        ('headcount_followup', 'мы будем вшестером', PREVIOUS, answer({'headcount': 6})),
        ('vip_negative', 'давай только без VIP-зала', {**PREVIOUS, 'excluded_zone_ids': [122]}, answer({'excluded_zone_ids': [94, 122]})),
        ('vip_positive', 'лучше всё-таки VIP', {**PREVIOUS, 'excluded_zone_ids': [94]}, answer({'zone_ids': [94]})),
        ('vip_budget', 'вип исключаем, потолок 3200', PREVIOUS, answer({'excluded_zone_ids': [94], 'budget_rubles': 3200})),
        ('alternative', 'а можно вместо випа в Лаунж?', PREVIOUS, answer({'zone_ids': [122]})),
        ('relative_slack', 'если попозже на полчаса ок', PREVIOUS, answer({'later_minutes': 30})),
        ('allow_both', 'опоздать могу на полчаса или на час раньше', PREVIOUS, answer({'later_minutes': 30, 'earlier_minutes': 60})),
        ('budget_reset', 'ограничение по цене больше не нужно', PREVIOUS, answer({'budget_rubles': 0})),
        ('ambiguous_month', 'может на 5 ию?', PREVIOUS, answer(ask='date', clear=('date',))),
        ('ambiguous_range', 'го на 8 или 9 декабря', PREVIOUS, answer(ask='date', clear=('date',))),
        ('duration_conflict', 'на 4 часа или на полтора часа', PREVIOUS, answer(ask='duration', clear=('duration_minutes',))),
        ('conflicting_duration_with_hour', '5 декабря в 9 часов на час, хотя может на 3 часа', None,
         answer({'date': '2026-12-05', 'pending_hour': 9}, 'daypart', ('duration_minutes',))),
        ('offtopic', 'почему компьютер 12 всё время зависает?', PREVIOUS, answer(ask='booking')),
        ('unknown_zone', 'можно на два часа в зале Луна', PREVIOUS, answer({'duration_minutes': 120}, 'zone')),
        ('explicit_year', '3 января 2026 года в 21:00 для двоих на 2 ч', None,
         answer({'date': '2026-01-03', 'time': '21:00', 'headcount': 2, 'duration_minutes': 120})),
    ):
        yield name, question(message, TODAY, previous=previous, zones=ZONES), expected
    yield 'split_confirmed', question('да, рассади двумя группами', TODAY, previous=PREVIOUS, offered_split=True, zones=ZONES), answer({'seating': 'split', 'split_first': 0})
    yield 'unseen_today', question('го послезавтра в 15:30 на два часа, я с другом', '2026-12-28', zones=ZONES), answer({
        'date': '2026-12-30', 'time': '15:30', 'duration_minutes': 120, 'headcount': 2,
    })
    yield 'relative_cross_year', question('завтра надо два места в 13:30 на час', '2026-12-31', zones=ZONES), answer({
        'date': '2027-01-01', 'time': '13:30', 'duration_minutes': 60, 'headcount': 2,
    })
