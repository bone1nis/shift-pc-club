import re
from functools import lru_cache

from .entities import AMBIGUOUS_MONTHS, DAYPARTS, MONTHS, NUMBERS, WEEKDAYS, normalize


MONTH_ABBREVIATIONS = {
    'янв': 'января', 'фев': 'февраля', 'февр': 'февраля', 'мар': 'марта', 'апр': 'апреля',
    'июн': 'июня', 'июл': 'июля', 'авг': 'августа', 'сен': 'сентября', 'сент': 'сентября',
    'окт': 'октября', 'ноя': 'ноября', 'нояб': 'ноября', 'дек': 'декабря',
}
MONTHS_BY_WORD = {month: month for month in MONTHS}
UNIT_ALIASES = {
    'чс': 'часов', 'чсов': 'часов', 'часв': 'часов', 'чса': 'часа',
    'часик': 'час', 'часика': 'часа', 'часиков': 'часов', 'мину': 'минут', 'мнут': 'минут',
}
DAYPART_ALIASES = {'утр': 'утром', 'веч': 'вечером', 'вечерком': 'вечером', 'ноч': 'ночью'}
DATE_ALIASES = {'седня': 'сегодня', 'сегодн': 'сегодня', 'завтр': 'завтра', 'завт': 'завтра', 'послезав': 'послезавтра'}
CONTEXT_BY_WORD = {
    word: word for word in (
        'сегодня завтра послезавтра полчаса рядом желательно места комп компьютер компы компа компьютера '
        'кентами кентом кентов корешами корешем друганами друганом друзьями друзей другом подругой '
        'гостей человек людей раньше позже пораньше попозже максимум бюджет дороже лимит нас всего'
    ).split()
}
CONTEXT_BY_WORD.update({word: word for word in WEEKDAYS})
CONTEXT_VOCABULARY = tuple(CONTEXT_BY_WORD.items())
DAYPART_VOCABULARY = tuple(DAYPARTS.items())
ZONES = {'арена': 'арена', 'арену': 'арена', 'арене': 'арена', 'арены': 'арена'}
HOURS_AND_MINUTES = dict.fromkeys(('час', 'часа', 'часов', 'ч'), 'hour') | dict.fromkeys(
    ('мин', 'минута', 'минуты', 'минуту', 'минут'), 'minute',
)
WORD = re.compile(r'[а-яa-z]+')
AFTER_NUMBER = re.compile(r'(?<![\d:./-])\d{1,7}\s*$')
AFTER_DAY = re.compile(r'(?<![\d:./-])\d{1,2}\s*$')
GLUED_DAYPART = re.compile(r'(\d\s*(?:часов|часа|чсов|часв|чса|час|ч)?)([а-я]{3,12})\b')
LOOKALIKES = str.maketrans('aceopxykmthb', 'асеорхукмтнв')
KEYBOARD = str.maketrans('qwertyuiop[]asdfghjkl;\'zxcvbnm,.`', 'йцукенгшщзхъфывапролджэячсмитьбюе')
PROTECTED = frozenset({
    *MONTHS, *AMBIGUOUS_MONTHS, *DAYPARTS, *NUMBERS, *CONTEXT_BY_WORD, *HOURS_AND_MINUTES,
    'vip', 'вип', 'випа', 'випе', 'вчера', 'числа', 'года', 'руб', 'рублей', 'тыс', 'тысячи',
    'карта', 'карты', 'карте', 'игра', 'счет', 'после', 'вечер', 'вчер', 'лет', 'врайоне',
})


def edit_distance(word: str, expected: str) -> int:
    previous = list(range(len(expected) + 1))
    before_previous = previous
    for row, letter in enumerate(word, 1):
        current = [row]
        for column, target in enumerate(expected, 1):
            cost = min(previous[column] + 1, current[column - 1] + 1, previous[column - 1] + (letter != target))
            if row > 1 and column > 1 and letter == expected[column - 2] and word[row - 2] == target:
                cost = min(cost, before_previous[column - 2] + 1)
            current.append(cost)
        before_previous, previous = previous, current
    return previous[-1]


@lru_cache(maxsize=2048)
def closest(word: str, vocabulary: tuple[tuple[str, object], ...], allow_prefix: bool = False, two_edits_from: int = 8) -> str:
    if len(word) < 4 or len(word) > 24:
        return word
    limit = 2 if len(word) >= two_edits_from else 1
    matches = []
    for expected, meaning in vocabulary:
        if abs(len(word) - len(expected)) <= limit:
            distance = edit_distance(word, expected)
            if distance <= limit:
                matches.append((distance, expected, meaning))
        elif allow_prefix and expected.startswith(word):
            matches.append((limit + 1, expected, meaning))
    if not matches:
        return word
    best = min(distance for distance, _, _ in matches)
    nearest = [(expected, meaning) for distance, expected, meaning in matches if distance == best]
    return nearest[0][0] if len({meaning for _, meaning in nearest}) == 1 else word


def normalize_layout(text: str) -> str:
    if re.search(r'[а-я]', text):
        return WORD.sub(normalize_mixed_script, text)
    converted = re.sub(r'[a-z;\'\[\]`]+', lambda match: match[0] if match[0] == 'vip' else match[0].translate(KEYBOARD), text)
    signals = set(WORD.findall(converted)) & {'завтра', 'послезавтра', 'сегодня', 'часов', 'часа', 'нас', 'рядом', *DAYPARTS}
    if len(signals) >= 2 or converted in DAYPARTS or converted in ('завтра', 'послезавтра', 'сегодня'):
        return converted
    return text


def normalize_mixed_script(match: re.Match) -> str:
    word = match[0]
    if not re.search(r'[а-я]', word):
        return word
    if re.fullmatch(r'[vв][iи][pп][ае]?', word):
        return f'вип{word[3:]}'
    return word.translate(LOOKALIKES)


def separate_daypart(match: re.Match) -> str:
    clock, suffix = match.groups()
    if suffix in PROTECTED and suffix not in DAYPARTS:
        return match[0]
    period = DAYPART_ALIASES.get(suffix, closest(suffix, DAYPART_VOCABULARY, two_edits_from=5))
    return f'{clock} {period}' if period in DAYPARTS else match[0]


def normalize_query(raw: str, zone_names: dict[str, int]) -> str:
    text = normalize_layout(normalize(' '.join(raw.split())))
    text = re.sub(r'\b(в|на|до|нас|с|по)(?=\d)', r'\1 ', text)
    text = GLUED_DAYPART.sub(separate_daypart, text)
    tokens = list(WORD.finditer(text))
    protected = PROTECTED | {word for zone in zone_names for word in WORD.findall(zone)}
    output = []
    end = 0
    previous = ''
    for index, token in enumerate(tokens):
        gap = text[end:token.start()]
        output.append(gap)
        word = token[0]
        following = tokens[index + 1][0] if index + 1 < len(tokens) else ''
        after_number = AFTER_NUMBER.search(gap) is not None or (gap.isspace() and previous in NUMBERS)
        if word not in protected:
            if AFTER_DAY.search(gap):
                word = MONTH_ABBREVIATIONS.get(word, closest(word, tuple(MONTHS_BY_WORD.items()), True, 5))
            if word == token[0] and after_number:
                word = UNIT_ALIASES.get(word, closest(word, tuple(HOURS_AND_MINUTES.items()), False))
            if word == token[0]:
                word = DAYPART_ALIASES.get(word, DATE_ALIASES.get(word, word))
            number_context = previous in ('нас', 'с', 'в', 'на', 'по', 'из') or following in HOURS_AND_MINUTES
            if word == token[0] and number_context:
                word = closest(word, tuple(NUMBERS.items()), True)
            if word == token[0] and previous in ('в', 'на', 'без', 'кроме', 'зал'):
                word = closest(word, tuple(ZONES.items()), False)
            if word == token[0]:
                word = closest(word, (*CONTEXT_VOCABULARY, *DAYPART_VOCABULARY), True)
            if word == token[0]:
                word = closest(word, DAYPART_VOCABULARY, two_edits_from=5)
        if word in MONTHS_BY_WORD or word in AMBIGUOUS_MONTHS:
            if token.start() > 0 and text[token.start() - 1].isdigit():
                output.append(' ')
        output.append(word)
        previous = word
        end = token.end()
    output.append(text[end:])
    return ''.join(output)
