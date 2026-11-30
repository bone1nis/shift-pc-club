import re
from pathlib import Path

from .calendar_dates import parse_date
from .conditions import AmbiguousHour, clock_time, hour_question, read_duration, read_guests, read_start
from .entities import AMBIGUOUS_MONTHS, DAYPART, DAYPARTS, MONTHS, VALUE, Candidate, candidates, normalize
from .qwen_protocol import messages, parse_output
from .schemas import BookingCriteria, BookingQuestion, BookingUpdate
from .spelling import normalize_query


ZONE_ALIASES = {'арена': ('арене', 'арену', 'арены'), 'vip': ('вип', 'випа', 'випе', 'vip-зале')}
ASK_TEXT = {
    'booking': 'Уточните дату, время, число гостей или длительность брони.',
    'zone': 'Уточните название зала.',
    'date': 'Укажите одну дату в формате «9 декабря».',
    'duration': 'На сколько часов бронируем?',
    'daypart': 'Уточните, утром или вечером будет начало.',
}
START_MARKER = re.compile(r'\b(?:в|к|с|на|начало|старт|начнем)\s*$')
HOUR_MARKER = re.compile(r'\b(?:в|к|с|начало|старт|начнем)\s*$')
DATE_RANGE = re.compile(r'\b\d{1,2}\s*(?:по|до|или|[-–—])\s*\d{1,2}\s+(?:' + '|'.join(MONTHS) + r'|числа)\b')
DURATION_MARKER = re.compile(r'\b(?:на|длительность|продолжительность)\s*$')
WINDOW_SUFFIX = re.compile(r'^\s*(?:позже|раньше|попозже|пораньше)\b')
GUEST_MARKER = re.compile(r'\b(?:нас|нас будет|всего|из|для)\s*$')
GUEST_SUFFIX = re.compile(r'^\s+(?:человек|гостей|людей|пк|компа|компов|места|мест)\b')
FRIENDS_SUFFIX = re.compile(r'^\s+(?:друзьями|друзей|кентами|кентов|корешами|друганами)\b')


def zone_aliases(question: BookingQuestion) -> dict[str, int]:
    zones = {normalize(zone.name): zone.id for zone in question.zones}
    for name in tuple(zones):
        for alias in ZONE_ALIASES.get(name, ()):
            zones.setdefault(alias, zones[name])
    return zones


def explicit_start(text: str, spans: list[Candidate], question: BookingQuestion) -> tuple[set[str], set[int]]:
    times, pending = set(), set()
    for item in spans:
        if item.kind in ('number', 'quantity'):
            value = VALUE.fullmatch(item.value)
            if not value:
                continue
            unit = value['unit'] or ''
            marker = HOUR_MARKER if unit else START_MARKER
            if (unit and not unit.startswith('ч')) or not marker.search(text[:item.start]):
                continue
            if not unit and not re.match(r'\s*(?:' + DAYPART + r'|[?!.]*$)', text[item.end:]):
                continue
        elif item.kind != 'clock':
            continue
        try:
            times.add(read_start(item, text))
        except AmbiguousHour as error:
            pending.add(error.hour)
        except ValueError:
            continue
    if not times and not pending and question.previous and question.previous.pending_hour:
        previous_hour = question.previous.pending_hour
        periods = {DAYPARTS[part] for part in re.findall(DAYPART, text)}
        if len(periods) == 1:
            times.add(clock_time(previous_hour, next(iter(periods))))
        else:
            pending.add(previous_hour)
    return times, pending


def explicit_quantities(text: str, spans: list[Candidate]) -> dict[str, set[int]]:
    values = {'headcount': set(), 'duration_minutes': set()}
    for item in spans:
        left, right = text[:item.start], text[item.end:]
        value = VALUE.fullmatch(item.value) if item.kind == 'quantity' else None
        duration = item.kind in ('half_hour', 'one_hour') or (value is not None and value['unit'].startswith(('ч', 'мин')))
        try:
            if duration and not WINDOW_SUFFIX.match(right) and (DURATION_MARKER.search(left) or not (left.strip() or right.strip())):
                values['duration_minutes'].add(read_duration(item))
                continue
            with_host = item.kind == 'number' and bool(re.search(r'\bс\s*$', left) and FRIENDS_SUFFIX.match(right))
            named_guests = item.kind == 'number' and (GUEST_MARKER.search(left) or GUEST_SUFFIX.match(right))
            if item.kind in ('single', 'companion') or with_host or named_guests:
                guests = read_guests(item, with_host=with_host)
                if 1 <= guests <= 20:
                    values['headcount'].add(guests)
        except ValueError:
            continue
    return values


def review_output(raw: str, text: str, aliases: dict[str, int], question: BookingQuestion) -> BookingUpdate:
    parsed = parse_output(raw)
    decoded = parsed or {}
    changes = decoded.get('changes', {})
    clear = set()
    ask = decoded.get('ask')
    spans = candidates(text, aliases)
    dates = set()
    date_unclear = bool(DATE_RANGE.search(text))
    month_unclear = False
    for item in spans:
        if item.kind == 'date':
            try:
                dates.add(parse_date(item.value, question.today).isoformat())
            except ValueError:
                date_unclear = True
                month_unclear |= item.value.split()[-1] in AMBIGUOUS_MONTHS
    if date_unclear or len(dates) > 1:
        changes.pop('date', None)
        clear.add('date')
        ask = 'date' if ask != 'daypart' else ask
    elif len(dates) == 1:
        changes['date'] = next(iter(dates))
        clear.discard('date')
    else:
        changes.pop('date', None)

    times, pending = explicit_start(text, spans, question)
    if len(times) == 1 and not pending:
        changes['time'] = next(iter(times))
        changes.pop('pending_hour', None)
        clear.discard('time')
        if ask == 'daypart':
            ask = None
    elif len(pending) == 1 and not times:
        changes.pop('time', None)
        changes['pending_hour'] = next(iter(pending))
        clear.discard('time')
        ask = 'daypart'
    elif times or pending:
        changes.pop('time', None)
        changes.pop('pending_hour', None)
        clear.add('time')
        ask = 'daypart'
    elif changes.get('time') or changes.get('pending_hour'):
        changes.pop('time', None)
        changes.pop('pending_hour', None)
    if not times and not pending and ask == 'daypart' and question.previous and question.previous.time:
        ask = None

    for field, values in explicit_quantities(text, spans).items():
        if len(values) == 1:
            changes[field] = next(iter(values))
            if ask == 'duration' and field == 'duration_minutes':
                ask = None
        elif len(values) > 1:
            changes.pop(field, None)
            clear.add(field)
            if field == 'duration_minutes' and ask != 'daypart':
                ask = 'duration'
    if not any(item.kind in ('number', 'quantity', 'single', 'companion') for item in spans):
        changes.pop('headcount', None)
    if not any(item.kind in ('quantity', 'half_hour', 'one_hour') and not HOUR_MARKER.search(text[:item.start]) for item in spans):
        for field in ('duration_minutes', 'earlier_minutes', 'later_minutes'):
            changes.pop(field, None)
    if not any(item.kind == 'zone' for item in spans):
        changes.pop('zone_ids', None)
        changes.pop('excluded_zone_ids', None)
    if not question.offered_split and not any(item.kind == 'seating' for item in spans):
        changes.pop('seating', None)
        changes.pop('split_first', None)
    if ask == 'daypart' and changes.get('pending_hour'):
        clarification = hour_question(changes['pending_hour'])
    elif ask == 'date' and month_unclear:
        clarification = 'Какой месяц? Напишите его полностью.'
    else:
        clarification = ASK_TEXT.get(ask)
    if ask == 'daypart' and 'duration_minutes' in clear:
        clarification += ' ' + ASK_TEXT['duration']
    if 'headcount' in clear:
        clarification = ' '.join(filter(None, (clarification, 'Уточните число гостей.')))
    if (parsed is None or not changes) and clarification is None:
        clarification = ASK_TEXT['booking']
    return BookingUpdate(
        changes=BookingCriteria.model_validate(changes) if changes else None,
        clarification=clarification,
        clear=sorted(clear),
    )


class QwenBookingModel:
    def __init__(self, base: Path, adapter: Path):
        from mlx_lm import generate, load
        from mlx_lm.sample_utils import make_sampler

        self.model, self.tokenizer = load(str(base), adapter_path=str(adapter))
        self.generate = generate
        self.sampler = make_sampler(temp=0)

    def interpret(self, question: BookingQuestion) -> BookingUpdate:
        aliases = zone_aliases(question)
        text = normalize_query(question.message, aliases)
        payload = question.model_dump(mode='json', exclude_none=True, exclude_defaults=True)
        payload['message'] = text
        prompt = self.tokenizer.apply_chat_template(
            messages(payload), tokenize=False, add_generation_prompt=True, enable_thinking=False,
        )
        raw = self.generate(self.model, self.tokenizer, prompt=prompt, max_tokens=136, sampler=self.sampler)
        return review_output(raw, text, aliases, question)
