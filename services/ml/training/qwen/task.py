from datetime import date

from booking_ml.qwen_protocol import compact, messages


def question(text, today, previous=None, offered_split=False, zones=None):
    payload = {
        'message': text,
        'today': today.isoformat() if isinstance(today, date) else today,
        'zones': zones if zones is not None else [{'id': 42, 'name': 'Арена'}, {'id': 83, 'name': 'VIP'}],
    }
    if previous:
        payload['previous'] = previous
    if offered_split:
        payload['offered_split'] = True
    return payload


def answer(changes=None, ask=None, clear=()):
    output = {}
    if changes:
        output['changes'] = changes
    if ask:
        output['ask'] = ask
    if clear:
        output['clear'] = list(clear)
    return output
