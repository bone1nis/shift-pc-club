import re
from dataclasses import dataclass


MONTHS = dict(zip(
    'января февраля марта апреля мая июня июля августа сентября октября ноября декабря'.split(),
    range(1, 13),
))
AMBIGUOUS_MONTHS = tuple(sorted({
    month[:size] for month in MONTHS for size in range(2, len(month))
    if sum(other.startswith(month[:size]) for other in MONTHS) > 1
}))
WEEKDAYS = dict(zip('понедельник вторник среду четверг пятницу субботу воскресенье'.split(), range(7)))
NUMBERS = {'пол': 0.5, 'полтора': 1.5, 'полторы': 1.5, 'пару': 2, 'пара': 2, 'пары': 2, 'парой': 2}
for number, variants in enumerate((
    'один одна одно одного', 'два две двое двоих двух двумя', 'три трое троих трех тремя',
    'четыре четверо четверых четырех четырьмя', 'пять пятеро пятерых пяти', 'шесть шестеро шестерых шести',
    'семь семеро семерых семи', 'восемь восьмеро восьмерых восьми',
    'девять девятеро девятерых девяти', 'десять десятеро десятерых десяти',
), 1):
    NUMBERS.update(dict.fromkeys(variants.split(), number))

NUMBER = r'(?:\d{1,3}(?:[ \u00a0\u202f]\d{3}){1,2}|\d{1,7}|' + '|'.join(NUMBERS) + ')'
DATE = (r'\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}(?:[./]\d{4})?|\d{1,2}\s+(?:'
        + '|'.join((*MONTHS, *AMBIGUOUS_MONTHS)) + r')(?:\s+(?:\d{4}(?:\s+года)?|(?:прошлого|этого|текущего|следующего)\s+года))?|\d{1,2}\s+числа|сегодня|завтра|после\s?завтр[ао]|'
        + '|'.join(WEEKDAYS))
UNITS = r'(?:час(?:а|ов)?|чсов|часв|чса|ч|минут(?:а|ы|у)?|мин|тысяч(?:а|и|у)?|тыс|руб(?:ль|ля|лей)?|₽)'
DAYPARTS = {
    'утра': 'morning', 'утром': 'morning', 'утро': 'morning', 'дня': 'day', 'днем': 'day',
    'вечера': 'evening', 'вечером': 'evening', 'вечер': 'evening', 'ночи': 'night', 'ночью': 'night',
}
DAYPART = r'\b(?:' + '|'.join(DAYPARTS) + r')\b'
KINDS = {
    'date': DATE,
    'clock': r'\d{1,2}:\d{2}',
    'seating': (
        'желательно рядом|по возможности рядом|в одном ряду|одним рядом|подряд|двумя группами|две группы|'
        'что угодно|можно отдельно|места не важны|не обязательно рядом|рядом|соседние|вместе'
    ),
    'single': r'мне нужен (?:один )?(?:пк|комп(?:ьютер)?)|я (?:буду )?один|только я',
    'companion': r'с (?:кентом|корешем|другом|друганом|подругой)',
    'half_hour': r'полчаса',
    'one_hour': r'час',
    'quantity': NUMBER + r'\s*' + UNITS,
    'number': NUMBER,
}
VALUE = re.compile(r'^(?P<number>' + NUMBER + r')\s*(?P<unit>' + UNITS + r')?$')


@dataclass(frozen=True)
class Candidate:
    kind: str
    value: str
    start: int
    end: int


def normalize(text: str) -> str:
    return text.lower().replace('ё', 'е')


def candidates(text: str, zone_names: dict[str, int]) -> list[Candidate]:
    kinds = dict(KINDS)
    if zone_names:
        kinds = {'zone': '|'.join(map(re.escape, sorted(zone_names, key=len, reverse=True))), **kinds}
    pattern = '|'.join(f'(?P<{kind}>{part})' for kind, part in kinds.items())
    return [Candidate(match.lastgroup, match[0], match.start(), match.end())
            for match in re.finditer(r'(?<!\w)(?:' + pattern + r')(?!\w)', text)]
