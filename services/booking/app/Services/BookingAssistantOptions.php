<?php

namespace App\Services;

use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;

class BookingAssistantOptions
{
    public function __construct(private ReservationService $reservations) {}

    /**
     * @param  non-empty-list<CarbonImmutable>  $starts
     * @param  array<string, mixed>  $criteria
     * @param  array<string, mixed>  $catalog
     * @return array{
     *     options: list<array<string, mixed>>,
     *     split_offer: list<int>|null,
     *     clarification: string|null,
     *     alternative: array{zone_id: int, zone_name: string, starts_at: string, ends_at: string, total_price: int}|null
     * }
     */
    public function find(array $starts, array $criteria, array $catalog): array
    {
        $minutes = (int) $criteria['duration_minutes'];
        $size = (int) $criteria['headcount'];
        $mode = $criteria['seating'];
        $budget = (int) $criteria['budget_rubles'] * 100;
        $zoneNames = array_column($catalog['zones'], 'name', 'id');
        $positions = array_column($catalog['workstations'], null, 'id');
        $perZone = array_count_values(array_column($positions, 'zone_id'));
        $requestedIds = $criteria['zone_ids'] ?: array_keys($zoneNames);
        $allowedIds = array_diff($requestedIds, $criteria['excluded_zone_ids']);
        $allowed = array_fill_keys($allowedIds, true);
        $capacity = $allowedIds === [] ? 0 : max(array_map(fn ($id) => $perZone[$id] ?? 0, $allowedIds));
        $namedZone = count($allowedIds) === 1 ? $zoneNames[reset($allowedIds)] : null;
        $overdue = $this->reservations->overdueWorkstationIds();
        $byZone = DB::table('workstations')->whereIn('id', array_keys($positions))->where('status', 'available')
            ->where('maintenance_locked', false)->whereNotIn('id', $overdue)
            ->whereNotIn('zone_id', $criteria['excluded_zone_ids'])
            ->orderBy('id')->get()->groupBy('zone_id');
        $startOfWindow = min($starts);
        $endOfWindow = max($starts)->addMinutes($minutes);
        $busy = $this->reservations->overlappingAllocations($startOfWindow->utc(), $endOfWindow->utc())
            ->get(['workstation_id', 'starts_at', 'ends_at'])
            ->groupBy('workstation_id')
            ->map(fn ($items) => $items->map(fn ($row) => [
                CarbonImmutable::parse($row->starts_at, 'UTC')->getTimestamp(),
                CarbonImmutable::parse($row->ends_at, 'UTC')->getTimestamp(),
            ]));

        $options = [];
        $splitOffer = null;
        $alternative = null;
        $maximumFree = 0;
        $priceAboveBudget = null;
        foreach ($starts as $start) {
            $end = $start->addMinutes($minutes);
            $atThisTime = [];
            foreach ($byZone as $zoneId => $stations) {
                $inRequestedZone = isset($allowed[$zoneId]);
                if (! $inRequestedZone && $alternative !== null) {
                    continue;
                }
                $available = [];
                foreach ($stations as $station) {
                    $position = $positions[$station->id];
                    if ((int) $position['zone_id'] !== (int) $zoneId || ! isset($position['x'], $position['y'])
                        || $busy->get($station->id, collect())->contains(fn ($range) => $range[0] < $end->getTimestamp() && $range[1] > $start->getTimestamp())) {
                        continue;
                    }
                    $key = $position['x'].':'.$position['y'];
                    $available[$key] ??= [
                        'id' => (int) $station->id, 'name' => (string) $station->name,
                        'x' => (int) $position['x'], 'y' => (int) $position['y'],
                        'price' => ReservationService::price((int) $station->hourly_price, $minutes),
                    ];
                }
                if ($inRequestedZone) {
                    $maximumFree = max($maximumFree, count($available));
                }
                if (count($available) < $size) {
                    continue;
                }
                $first = (int) $criteria['split_first'];
                $groups = $this->arrange($available, $size, $mode, $first, $budget);
                if ($groups === null) {
                    if ($inRequestedZone && $budget > 0) {
                        $overBudget = $this->arrange($available, $size, $mode, $first, 0);
                        if ($overBudget !== null) {
                            $price = $this->total($overBudget);
                            $priceAboveBudget = $priceAboveBudget === null ? $price : min($priceAboveBudget, $price);
                        }
                    }
                    if ($inRequestedZone && $splitOffer === null && in_array($mode, ['prefer_together', 'together', 'row'], true)) {
                        $split = $this->arrange($available, $size, 'split', 0, $budget);
                        $splitOffer = $split === null ? null : array_map('count', $split);
                    }

                    continue;
                }

                $quote = [
                    'starts_at' => $start->utc()->toIso8601String(), 'ends_at' => $end->utc()->toIso8601String(),
                    'zone_name' => $zoneNames[$zoneId] ?? 'Зал №'.$zoneId,
                    'total_price' => $this->total($groups),
                ];
                if (! $inRequestedZone) {
                    $alternative = ['zone_id' => (int) $zoneId, ...$quote];

                    continue;
                }
                $atThisTime[] = [
                    ...$quote,
                    'groups' => array_map(fn ($seats) => array_map(fn ($seat) => [
                        'id' => $seat['id'], 'name' => $seat['name'],
                    ], $seats), $groups),
                ];
            }
            usort($atThisTime, fn ($a, $b) => $a['total_price'] <=> $b['total_price']);
            array_push($options, ...$atThisTime);
            if (count($options) >= 3) {
                break;
            }
        }

        if ($options !== []) {
            return ['options' => array_slice($options, 0, 3), 'split_offer' => null, 'clarification' => null, 'alternative' => null];
        }

        $room = $namedZone === null ? 'в одном из выбранных залов' : 'в зале «'.$namedZone.'»';
        $capacityLabel = $namedZone === null ? 'Вместимость самого большого из выбранных залов' : 'Вместимость зала «'.$namedZone.'»';
        $clarification = match (true) {
            $allowedIds === [] => 'Все выбранные залы исключены условиями поиска. Укажите другой зал.',
            $capacity < $size => "{$capacityLabel} — {$capacity} ПК. Для брони нужно {$size}.",
            $maximumFree < $size => "На выбранное время {$room} свободно максимум {$maximumFree} ПК из нужных {$size}.",
            $priceAboveBudget !== null => 'Подходящие места стоят от '.$this->rubles($priceAboveBudget).' ₽. Лимит бюджета '.$this->rubles($budget).' ₽.',
            $mode === 'row' => "На выбранное время в одном ряду нет {$size} соседних свободных ПК.",
            $mode === 'split' => 'В одном зале нет свободных мест для двух групп заданного размера.',
            default => "На выбранное время нет {$size} соседних свободных ПК по схеме.",
        };

        return ['options' => [], 'split_offer' => $splitOffer, 'clarification' => $clarification, 'alternative' => $alternative];
    }

    private function rubles(int $kopecks): string
    {
        return number_format($kopecks / 100, $kopecks % 100 === 0 ? 0 : 2, ',', ' ');
    }

    /**
     * @param  array<string, array{id: int, name: string, x: int, y: int, price: int}>  $seats
     * @return list<list<array{id: int, name: string, x: int, y: int, price: int}>>|null
     */
    private function arrange(array $seats, int $size, string $mode, int $splitFirst, int $budget): ?array
    {
        if ($mode === 'any') {
            usort($seats, fn ($a, $b) => [$a['price'], $a['y'], $a['x']] <=> [$b['price'], $b['y'], $b['x']]);
            $groups = [array_slice($seats, 0, $size)];

            return $budget === 0 || $this->total($groups) <= $budget ? $groups : null;
        }
        if ($mode === 'split') {
            $sizes = $splitFirst > 0 ? [$splitFirst] : range(intdiv($size + 1, 2), 1);
            foreach ($sizes as $a) {
                $firstGroups = $this->clusters($seats, $a, true);
                $secondGroups = $this->clusters($seats, $size - $a, true);
                foreach ($firstGroups as $first) {
                    $firstIds = array_column($first, 'id');
                    foreach ($secondGroups as $second) {
                        $groups = [$first, $second];
                        if (array_intersect($firstIds, array_column($second, 'id')) === []
                            && ($budget === 0 || $this->total($groups) <= $budget)) {
                            return $groups;
                        }
                    }
                }
            }

            return null;
        }

        foreach ($this->clusters($seats, $size, $mode === 'row') as $group) {
            if ($budget === 0 || $this->total([$group]) <= $budget) {
                return [$group];
            }
        }

        return null;
    }

    /**
     * @param  array<string, array{id: int, name: string, x: int, y: int, price: int}>  $seats
     * @return list<non-empty-list<array{id: int, name: string, x: int, y: int, price: int}>>
     */
    private function clusters(array $seats, int $size, bool $oneRow): array
    {
        $groups = [];
        foreach (array_keys($seats) as $start) {
            $keys = [$start];
            $seen = [$start => true];
            for ($i = 0; $i < count($keys) && count($keys) < $size; $i++) {
                [$x, $y] = [$seats[$keys[$i]]['x'], $seats[$keys[$i]]['y']];
                $neighbors = $oneRow ? [($x + 1).':'.$y] : [
                    ($x + 1).':'.$y, $x.':'.($y + 1), ($x - 1).':'.$y, $x.':'.($y - 1),
                ];
                foreach ($neighbors as $neighbor) {
                    if (isset($seats[$neighbor]) && ! isset($seen[$neighbor])) {
                        $keys[] = $neighbor;
                        $seen[$neighbor] = true;
                        if (count($keys) === $size) {
                            break;
                        }
                    }
                }
            }
            if (count($keys) === $size) {
                $group = array_map(fn ($key) => $seats[$key], $keys);
                usort($group, fn ($a, $b) => [$a['y'], $a['x']] <=> [$b['y'], $b['x']]);
                $groups[implode(',', array_column($group, 'id'))] = $group;
            }
        }
        $groups = array_values($groups);
        usort($groups, function ($a, $b): int {
            $span = static function (array $group): int {
                assert($group !== []);
                $xs = array_map(fn ($seat) => $seat['x'], $group);
                $ys = array_map(fn ($seat) => $seat['y'], $group);

                return max($xs) - min($xs) + max($ys) - min($ys);
            };

            return $span($a) <=> $span($b);
        });

        return $groups;
    }

    /** @param list<list<array{price: int, ...}>> $groups */
    private function total(array $groups): int
    {
        return array_sum(array_map(fn ($seats) => array_sum(array_column($seats, 'price')), $groups));
    }
}
