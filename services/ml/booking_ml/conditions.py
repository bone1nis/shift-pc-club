import re

from .entities import DAYPART, DAYPARTS, NUMBERS, VALUE, Candidate


class AmbiguousHour(ValueError):
    def __init__(self, hour: int):
        self.hour = hour


def clock_time(hour: int, period: str | None) -> str:
    if period in ('day', 'evening') and 1 <= hour <= 11:
        hour += 12
    elif period == 'night' and hour == 12:
        hour = 0
    return f'{hour:02}:00'


def hour_question(hour: int) -> str:
    return 'В 12 дня или в 12 ночи?' if hour == 12 else f'В {hour} утра или в {hour} вечера?'


def read_number(value: str) -> tuple[float, str]:
    if value == 'полчаса':
        return 0.5, 'часа'
    if value == 'час':
        return 1, 'час'
    match = VALUE.fullmatch(value)
    if match is None:
        raise ValueError('invalid quantity')
    number = match['number']
    return (NUMBERS[number] if number in NUMBERS else int(''.join(number.split())), match['unit'] or '')


def read_start(candidate: Candidate, text: str) -> str:
    if candidate.kind == 'clock':
        hour, minute = map(int, candidate.value.split(':'))
        if hour > 23 or minute > 59:
            raise ValueError('invalid time')
        return f'{hour:02}:{minute:02}'
    number, _ = read_number(candidate.value)
    if not (0 <= number <= 23 and number == int(number)):
        raise ValueError('invalid time')
    part = re.match(r'\s*' + DAYPART, text[candidate.end:]) or re.search(
        DAYPART + r'(?=\s+в\s*$)', text[:candidate.start],
    )
    if part is None and 1 <= number <= 12:
        raise AmbiguousHour(int(number))
    return clock_time(int(number), DAYPARTS[part[0].strip()] if part else None)


def read_duration(candidate: Candidate) -> int:
    number, unit = read_number(candidate.value)
    return int(number if unit.startswith('мин') else number * 60)


def read_guests(candidate: Candidate, with_host: bool = False) -> int:
    if candidate.kind == 'single':
        return 1
    if candidate.kind == 'companion':
        return 2
    number, _ = read_number(candidate.value)
    if number != int(number):
        raise ValueError('invalid guest count')
    return int(number) + int(with_host)
