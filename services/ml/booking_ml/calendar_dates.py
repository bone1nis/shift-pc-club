import re
from calendar import monthrange
from datetime import date, timedelta

from .entities import MONTHS, WEEKDAYS


def parse_date(value: str, today: date) -> date:
    if value.startswith('после'):
        return today + timedelta(days=2)
    relative = {'сегодня': 0, 'завтра': 1}
    if value in relative:
        return today + timedelta(days=relative[value])
    if value in WEEKDAYS:
        return today + timedelta(days=(WEEKDAYS[value] - today.weekday()) % 7)
    if re.fullmatch(r'\d{4}-\d{2}-\d{2}', value):
        return date.fromisoformat(value)
    if value.endswith(' числа'):
        day = int(value.split()[0])
        if not 1 <= day <= 31:
            raise ValueError('invalid day')
        for offset in range(13):
            month = today.month - 1 + offset
            year, month = today.year + month // 12, month % 12 + 1
            if day <= monthrange(year, month)[1] and date(year, month, day) >= today:
                return date(year, month, day)
        raise ValueError('invalid day')
    parts = re.split(r'[./\s]+', value)
    day = int(parts[0])
    month = MONTHS[parts[1]] if parts[1] in MONTHS else int(parts[1])
    if len(parts) >= 3 and parts[2].isdecimal():
        return date(int(parts[2]), month, day)
    if len(parts) >= 3:
        year_offset = {'прошлого': -1, 'этого': 0, 'текущего': 0, 'следующего': 1}[parts[2]]
        return date(today.year + year_offset, month, day)
    year = today.year + int((month, day) < (today.month, today.day))
    for next_year in range(year, year + 9):
        if (month, day) != (2, 29) or monthrange(next_year, month)[1] == 29:
            return date(next_year, month, day)
    raise ValueError('invalid date')
