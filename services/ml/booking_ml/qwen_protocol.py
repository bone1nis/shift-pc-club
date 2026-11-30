import json

from .schemas import BookingCriteria


SYSTEM_PROMPT = '''Извлекай условия бронирования игровых ПК. Вход — JSON с фразой message, текущей датой today, залами zones и предыдущими условиями previous. Верни один JSON без Markdown, только изменённые условия в changes.
Поля changes: date (ГГГГ-ММ-ДД), time (ЧЧ:ММ), headcount (включая самого автора), duration_minutes, budget_rubles, earlier_minutes, later_minutes, zone_ids, excluded_zone_ids, seating, split_first, pending_hour. seating: together, row, prefer_together, split, any. Используй ID из zones. Без VIP добавляет его ID к ранее исключённым, а явный выбор VIP разрешает его снова. «Без лимита» задаёт budget_rubles=0.
«В 9 часов» без времени суток: pending_hour=9, ask="daypart". Если уже есть previous.pending_hour, «утром» или «вечером» завершает уточнение. При конфликте длительностей верни ask="duration", clear=["duration_minutes"]. Для двух возможных дат верни ask="date", clear=["date"]. При пустом или постороннем запросе верни ask="booking". При неизвестном зале верни ask="zone". При отсутствии части условий верни известные изменения, приложение само спросит оставшееся. Если offered_split=true, согласие «да» означает seating="split", split_first=0. Не повторяй неизменённые поля, не придумывай наличие мест или цену.'''


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def messages(question):
    return [{'role': 'system', 'content': SYSTEM_PROMPT}, {'role': 'user', 'content': compact(question)}]


ASKS = {'booking', 'zone', 'date', 'duration', 'daypart'}
CLEAR_FIELDS = {'date', 'time', 'duration_minutes', 'headcount'}


def parse_output(raw):
    try:
        parsed = json.loads(raw)
        if not isinstance(parsed, dict) or set(parsed) - {'changes', 'ask', 'clear'}:
            return None
        changes = parsed.get('changes') or {}
        if not isinstance(changes, dict) or set(changes) - BookingCriteria.model_fields.keys():
            return None
        changes = BookingCriteria.model_validate(changes).model_dump(mode='json', exclude_none=True)
        ask, clear = parsed.get('ask'), parsed.get('clear') or []
        if (ask is not None and ask not in ASKS) or not isinstance(clear, list) or set(clear) - CLEAR_FIELDS:
            return None
        return {key: value for key, value in {'changes': changes, 'ask': ask, 'clear': sorted(set(clear))}.items() if value}
    except (ValueError, TypeError):
        return None
