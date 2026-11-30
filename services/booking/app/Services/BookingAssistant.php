<?php

namespace App\Services;

use Carbon\CarbonImmutable;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;

class BookingAssistant
{
    private const DEFAULTS = [
        'headcount' => null, 'date' => null, 'time' => null, 'pending_hour' => null, 'duration_minutes' => null,
        'earlier_minutes' => 0, 'later_minutes' => 0, 'budget_rubles' => 0,
        'zone_ids' => [], 'excluded_zone_ids' => [], 'seating' => 'any', 'split_first' => 0,
    ];

    public function __construct(private CatalogProjection $catalog, private BookingAssistantOptions $options) {}

    /** @param array<string, mixed> $previous
     * @return array<string, mixed>
     */
    public function search(?string $message, array $previous, bool $offeredSplit): array
    {
        $url = config('shift.booking_ml.url');
        abort_unless(filled($url), 503, 'Для поиска по тексту нужен запущенный ИИ-помощник.');
        $now = CarbonImmutable::now(config('shift.club_timezone'));
        $catalog = $this->catalog->ensureFresh();
        $zones = array_values(array_map(fn ($zone) => ['id' => (int) $zone['id'], 'name' => (string) $zone['name']], $catalog['zones']));
        $ids = array_column($zones, 'id');
        $criteria = $this->normalize($this->criteria($previous, $ids)->validate());
        $clarification = null;
        if ($message !== null) {
            $update = $this->interpret($url, $message, $criteria, $zones, $now, $offeredSplit);
            $fields = array_filter(array_intersect_key($update['changes'] ?? [], self::DEFAULTS), fn ($value) => $value !== null);
            if (is_array($update['clear'] ?? null)) {
                foreach (['headcount', 'date', 'time', 'duration_minutes'] as $name) {
                    if (in_array($name, $update['clear'], true)) {
                        $fields[$name] = null;
                    }
                }
            }
            if (array_key_exists('time', $fields) && ! isset($fields['pending_hour'])) {
                $fields['pending_hour'] = null;
            }
            $validation = $this->criteria([...$criteria, ...$fields], $ids);
            if ($validation->fails()) {
                return $this->result($criteria, 'Проверьте число гостей, время, бюджет и названия залов в запросе.');
            }
            $validated = $validation->validated();
            if (isset($fields['zone_ids']) && ! isset($fields['excluded_zone_ids'])) {
                $validated['excluded_zone_ids'] = array_values(array_diff($validated['excluded_zone_ids'], $validated['zone_ids']));
            }
            $criteria = $this->normalize($validated);
            $clarification = $update['clarification'] ?? null;
        }

        if (is_string($clarification) && trim($clarification) !== '') {
            return $this->result($criteria, mb_substr($clarification, 0, 180));
        }
        if ($criteria['pending_hour'] !== null) {
            return $this->result($criteria, 'Уточните, утром или вечером будет начало.');
        }
        $missing = [];
        foreach (['headcount' => 'число гостей', 'date' => 'дату', 'time' => 'время начала', 'duration_minutes' => 'продолжительность'] as $field => $label) {
            if ($criteria[$field] === null) {
                $missing[] = $label;
            }
        }
        if ($missing !== []) {
            return $this->result($criteria, 'Уточните '.implode(', ', $missing).'.');
        }
        if ($criteria['seating'] === 'split' && (int) $criteria['split_first'] >= (int) $criteria['headcount']) {
            return $this->result($criteria, 'Сколько гостей должно быть в каждой из двух групп?');
        }

        $step = max(1, (int) config('shift.booking_step_minutes'));
        $max = (int) config('shift.booking_max_minutes');
        if ($criteria['duration_minutes'] > $max || $criteria['duration_minutes'] % $step !== 0) {
            return $this->result($criteria, "Укажите продолжительность до {$max} мин с шагом {$step} мин.");
        }
        $schedule = $this->allowedStarts($criteria, CarbonImmutable::now($now->timezone), $step);
        if ($schedule['clarification'] !== null) {
            return $this->result($criteria, $schedule['clarification']);
        }
        $matches = $this->options->find($schedule['starts'], $criteria, $catalog);

        return ['criteria' => $criteria, ...$matches];
    }

    /**
     * @param  array<string, mixed>  $criteria
     * @return array{starts: non-empty-list<CarbonImmutable>, clarification: null}|array{starts: array{}, clarification: string}
     */
    private function allowedStarts(array $criteria, CarbonImmutable $now, int $step): array
    {
        $requested = $criteria['date'].' '.$criteria['time'];
        $target = CarbonImmutable::createFromFormat('!Y-m-d H:i', $requested, $now->timezone);
        if ($target === null || $target->format('Y-m-d H:i') !== $requested) {
            return ['starts' => [], 'clarification' => 'Укажите корректную дату и время начала по времени клуба.'];
        }
        $from = $target->subMinutes((int) $criteria['earlier_minutes']);
        $to = $target->addMinutes((int) $criteria['later_minutes']);
        $horizon = (int) config('shift.booking_horizon_days');
        $latest = $now->utc()->addDays($horizon);
        if ($to->lt($now)) {
            $when = $target->format('d.m.Y').' в '.$target->format('H:i');

            return ['starts' => [], 'clarification' => "Время {$when} уже прошло. Укажите новую дату или время начала."];
        }
        $starts = [];
        $next = null;
        for ($time = $from; $time->lte($to); $time = $time->addMinute()) {
            if ($time->lt($now) || $time->utc()->minute % $step !== 0
                || $time->addMinutes((int) $criteria['duration_minutes'])->utc()->minute % $step !== 0) {
                continue;
            }
            if ($time->gt($latest)) {
                $next = $time;
                break;
            }
            $starts[] = $time;
        }
        if ($starts === [] && $next !== null) {
            $opens = $next->utc()->subDays($horizon)->setTimezone($now->timezone);
            $when = $opens->format('d.m.Y').' в '.$opens->format('H:i');

            return ['starts' => [], 'clarification' => "Бронь на это время откроется {$when} по времени клуба. Сейчас брони доступны на {$horizon} дней вперёд."];
        }
        if ($starts === []) {
            return ['starts' => [], 'clarification' => "В этом интервале нет подходящего времени начала с шагом {$step} мин."];
        }
        usort($starts, fn ($a, $b) => [abs($a->diffInMinutes($target)), $a->getTimestamp()] <=> [abs($b->diffInMinutes($target)), $b->getTimestamp()]);

        return ['starts' => $starts, 'clarification' => null];
    }

    /**
     * @param  array<string, mixed>  $criteria
     * @param  list<int>  $zoneIds
     */
    private function criteria(array $criteria, array $zoneIds): \Illuminate\Contracts\Validation\Validator
    {
        return Validator::make($criteria, [
            'headcount' => ['nullable', 'integer', 'between:1,20'],
            'date' => ['nullable', 'date_format:Y-m-d'],
            'time' => ['nullable', 'date_format:H:i'],
            'pending_hour' => ['nullable', 'integer', 'between:1,12'],
            'duration_minutes' => ['nullable', 'integer', 'min:1'],
            'earlier_minutes' => ['integer', 'between:0,120'],
            'later_minutes' => ['integer', 'between:0,120'],
            'budget_rubles' => ['integer', 'between:0,1000000'],
            'zone_ids' => ['array', 'list', 'max:20'],
            'zone_ids.*' => ['integer', 'distinct', Rule::in($zoneIds)],
            'excluded_zone_ids' => ['array', 'list', 'max:20'],
            'excluded_zone_ids.*' => ['integer', 'distinct', Rule::in($zoneIds)],
            'seating' => [Rule::in(['together', 'row', 'prefer_together', 'split', 'any'])],
            'split_first' => ['integer', 'between:0,19'],
        ]);
    }

    /**
     * @param  array<string, mixed>  $validated
     * @return array<string, mixed>
     */
    private function normalize(array $validated): array
    {
        $criteria = [...self::DEFAULTS, ...$validated];
        foreach (['headcount', 'pending_hour', 'duration_minutes', 'earlier_minutes', 'later_minutes', 'budget_rubles', 'split_first'] as $name) {
            if ($criteria[$name] !== null) {
                $criteria[$name] = (int) $criteria[$name];
            }
        }
        if ($criteria['pending_hour'] !== null) {
            $criteria['time'] = null;
        }
        $criteria['zone_ids'] = array_map('intval', $criteria['zone_ids']);
        $criteria['excluded_zone_ids'] = array_map('intval', $criteria['excluded_zone_ids']);
        $criteria['zone_ids'] = array_values(array_diff($criteria['zone_ids'], $criteria['excluded_zone_ids']));
        if ($criteria['headcount'] === 1) {
            $criteria['seating'] = 'any';
            $criteria['split_first'] = 0;
        }

        return $criteria;
    }

    /**
     * @param  array<string, mixed>  $previous
     * @param  list<array{id: int, name: string}>  $zones
     * @return array<string, mixed>
     */
    private function interpret(string $url, string $message, array $previous, array $zones, CarbonImmutable $now, bool $offeredSplit): array
    {
        try {
            $response = Http::connectTimeout(2)->timeout(5)
                ->withHeaders(['X-Internal-Token' => config('shift.internal_token')])
                ->post(rtrim($url, '/').'/interpret', [
                    'message' => $message, 'previous' => $previous, 'zones' => $zones,
                    'today' => $now->toDateString(), 'offered_split' => $offeredSplit,
                ]);
        } catch (ConnectionException) {
            abort(503, 'ИИ-помощник временно недоступен. Попробуйте ещё раз.');
        }
        abort_unless($response->successful(), 503, 'ИИ-помощник временно недоступен. Попробуйте ещё раз.');
        $update = $response->json();
        if (! is_array($update)) {
            return ['clarification' => 'Уточните число гостей, дату, время начала и продолжительность.'];
        }
        if (! is_array($update['changes'] ?? null)) {
            $update['changes'] = [];
        }

        return $update;
    }

    /**
     * @param  array<string, mixed>  $criteria
     * @return array<string, mixed>
     */
    private function result(array $criteria, string $clarification): array
    {
        return ['criteria' => $criteria, 'options' => [], 'split_offer' => null, 'clarification' => $clarification, 'alternative' => null];
    }
}
