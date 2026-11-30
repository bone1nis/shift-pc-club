<?php

namespace Tests\Feature;

use App\Http\Middleware\Authenticate;
use App\Http\Middleware\VerifyCsrf;
use Carbon\CarbonImmutable;
use Closure;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;
use Tests\TestCase;

class BookingAssistantTest extends TestCase
{
    use RefreshDatabase;

    private const PUBLIC_URL = '/api/booking/booking-assistant';

    private function actor(string $role): void
    {
        $this->withoutMiddleware(VerifyCsrf::class);
        $this->app->instance(Authenticate::class, new class($role) extends Authenticate
        {
            public function __construct(private string $role) {}

            public function handle(Request $request, Closure $next): Response
            {
                $request->attributes->set('actor', ['id' => 80, 'role' => $this->role]);

                return $next($request);
            }
        });
    }

    /** @param list<array{0: int, 1: int, 2: int, 3: string}> $positions
     * @param  list<array<string, mixed>>  $modelReplies
     */
    private function stand(array $positions, array $modelReplies): void
    {
        $this->actor('admin');
        $this->travelTo(CarbonImmutable::parse('2026-10-12T10:00:00Z'));
        config(['shift.booking_ml.url' => 'http://ml:8000', 'shift.club_timezone' => 'Europe/Moscow']);
        $stations = [];
        foreach ($positions as $index => [$zone, $x, $y, $status]) {
            $id = $index + 1;
            $stations[] = ['id' => $id, 'name' => 'PC-'.$id, 'zone_id' => $zone, 'version' => 1, 'status' => $status, 'x' => $x, 'y' => $y];
        }
        $model = Http::sequence();
        foreach ($modelReplies as $reply) {
            $model->push(['changes' => $reply, 'clarification' => null]);
        }
        Http::preventStrayRequests();
        Http::fake([
            config('shift.club_url').'/api/club/internal/catalog' => Http::response(['data' => [
                'zones' => [['id' => 1, 'name' => 'Арена'], ['id' => 2, 'name' => 'VIP']],
                'workstations' => $stations,
                'tariffs' => [
                    ['id' => 1, 'zone_id' => 1, 'version' => 1, 'hourly_price' => 18000],
                    ['id' => 2, 'zone_id' => 2, 'version' => 1, 'hourly_price' => 28000],
                ],
            ]]),
            config('shift.identity_url').'/api/auth/internal/users/42' => Http::response(['data' => ['id' => 42, 'role' => 'player']]),
            'http://ml:8000/interpret' => $model,
        ]);
    }

    public function test_public_search_requires_csrf(): void
    {
        config(['shift.booking_ml.url' => null]);
        $this->getJson(self::PUBLIC_URL)->assertOk()->assertJsonPath('data.enabled', false);
        $this->postJson(self::PUBLIC_URL, ['message' => 'Трое на вечер'])->assertStatus(419);
    }

    public function test_public_search_returns_options_to_a_guest_and_confirmation_uses_player_account(): void
    {
        $this->stand([[1, 0, 0, 'available'], [1, 1, 0, 'available']], [
            ['headcount' => 2, 'date' => '2026-10-12', 'time' => '19:00', 'duration_minutes' => 120, 'seating' => 'row'],
        ]);
        $this->app->forgetInstance(Authenticate::class);
        $option = $this->postJson(self::PUBLIC_URL, ['message' => 'Нас двое сегодня в 19:00 на два часа, хотим рядом'])
            ->assertOk()->assertJsonPath('data.options.0.total_price', 72000)->json('data.options.0');

        $payload = [
            'user_id' => 42, 'workstation_ids' => [1, 2],
            'starts_at' => $option['starts_at'], 'ends_at' => $option['ends_at'],
            'expected_total_price' => 72000,
        ];
        $headers = ['Idempotency-Key' => (string) Str::uuid()];
        $this->postJson('/api/booking/bookings', $payload, $headers)->assertUnauthorized();
        $this->actor('player');
        $this->postJson('/api/booking/bookings', [...$payload, 'expected_total_price' => 71000], $headers)->assertConflict();
        $this->postJson('/api/booking/bookings', $payload, $headers)->assertCreated()->assertJsonPath('data.user_id', 80);
        self::assertSame(1, DB::table('bookings')->count());
    }

    public function test_single_pc_search_drops_an_existing_split_preference(): void
    {
        $this->stand([[1, 0, 0, 'available'], [1, 1, 0, 'available']], [
            ['headcount' => 1, 'budget_rubles' => 400],
        ]);
        $this->postJson(self::PUBLIC_URL, [
            'message' => 'Теперь нужен только один ПК до 400 рублей',
            'previous' => [
                'headcount' => 2, 'date' => '2026-10-12', 'time' => '19:00',
                'duration_minutes' => 120, 'seating' => 'split', 'split_first' => 1,
            ],
        ])->assertOk()
            ->assertJsonPath('data.criteria.headcount', 1)
            ->assertJsonPath('data.criteria.seating', 'any')
            ->assertJsonPath('data.criteria.split_first', 0)
            ->assertJsonCount(1, 'data.options.0.groups.0')
            ->assertJsonPath('data.options.0.total_price', 36000);
    }

    public function test_five_hour_request_explains_a_past_start_and_keeps_duration_for_the_follow_up(): void
    {
        $this->stand([[2, 0, 0, 'available'], [2, 1, 0, 'available'], [2, 2, 0, 'available'], [2, 3, 0, 'available']], [
            ['date' => '2026-11-30', 'time' => '14:00', 'duration_minutes' => 300],
            ['date' => '2026-12-01'],
        ]);
        $this->travelTo(CarbonImmutable::parse('2026-11-30T20:40:00Z'));
        config(['shift.booking_step_minutes' => 30, 'shift.booking_max_minutes' => 720]);

        $criteria = $this->postJson(self::PUBLIC_URL, [
            'message' => '30 числа в 14 часов бронируем на 5 часов',
            'previous' => ['headcount' => 4, 'zone_ids' => [2], 'seating' => 'together'],
        ])->assertOk()->assertJsonPath('data.criteria.duration_minutes', 300)
            ->assertJsonPath('data.clarification', 'Время 30.11.2026 в 14:00 уже прошло. Укажите новую дату или время начала.')
            ->assertJsonCount(0, 'data.options')->json('data.criteria');

        $this->postJson(self::PUBLIC_URL, ['message' => 'Тогда завтра', 'previous' => $criteria])
            ->assertOk()->assertJsonPath('data.criteria.duration_minutes', 300)
            ->assertJsonPath('data.options.0.starts_at', '2026-12-01T11:00:00+00:00')
            ->assertJsonPath('data.options.0.ends_at', '2026-12-01T16:00:00+00:00')
            ->assertJsonPath('data.options.0.zone_name', 'VIP');
    }

    public function test_ambiguous_hour_blocks_search_until_the_daypart_is_confirmed(): void
    {
        $this->stand([[1, 0, 0, 'available']], [
            ['pending_hour' => 9],
            ['time' => '21:00'],
        ]);
        $previous = ['headcount' => 1, 'date' => '2026-10-12', 'time' => '19:00', 'duration_minutes' => 120];
        $pending = $this->postJson(self::PUBLIC_URL, ['message' => 'А можно в 9 часов?', 'previous' => $previous])
            ->assertOk()->assertJsonPath('data.criteria.time', null)->assertJsonPath('data.criteria.pending_hour', 9)
            ->assertJsonCount(0, 'data.options')->json('data.criteria');

        $this->postJson(self::PUBLIC_URL, ['message' => 'Вечером', 'previous' => $pending])
            ->assertOk()->assertJsonPath('data.criteria.pending_hour', null)
            ->assertJsonPath('data.criteria.duration_minutes', 120)
            ->assertJsonPath('data.options.0.starts_at', '2026-10-12T18:00:00+00:00');
        Http::assertSent(fn (ClientRequest $request) => $request->url() === 'http://ml:8000/interpret'
            && $request['message'] === 'Вечером' && $request['previous']['pending_hour'] === 9);
    }

    public function test_follow_up_can_move_group_to_later_slot_and_preserves_budget_and_seating(): void
    {
        $this->stand([
            [1, 0, 0, 'available'], [1, 1, 0, 'available'], [1, 2, 0, 'available'], [1, 3, 0, 'maintenance'],
            [2, 0, 0, 'available'], [2, 1, 0, 'available'], [2, 2, 0, 'available'],
        ], [
            ['headcount' => 3, 'date' => '2026-10-12', 'time' => '19:00', 'duration_minutes' => 120, 'budget_rubles' => 1200, 'seating' => 'row'],
            ['later_minutes' => 30, 'excluded_zone_ids' => [2], 'headcount' => null],
        ]);
        DB::table('workstations')->insert(['id' => 2, 'zone_id' => 1, 'name' => 'PC-2', 'version' => 1, 'status' => 'available', 'hourly_price' => 18000, 'synced_at' => now()]);
        $booking = DB::table('bookings')->insertGetId(['user_id' => 7, 'starts_at' => '2026-10-12T15:00:00Z', 'ends_at' => '2026-10-12T16:30:00Z', 'total_price' => 27000]);
        DB::table('allocations')->insert(['workstation_id' => 2, 'booking_id' => $booking, 'starts_at' => '2026-10-12T15:00:00Z', 'ends_at' => '2026-10-12T16:30:00Z']);

        $before = $this->postJson(self::PUBLIC_URL, ['message' => 'Трое сегодня в 19:00 на два часа в одном ряду до 1200'])
            ->assertOk()->assertJsonCount(0, 'data.options')->json('data.criteria');
        $result = $this->postJson(self::PUBLIC_URL, ['message' => 'Можно на полчаса позже, только без VIP', 'previous' => $before])
            ->assertOk()
            ->assertJsonPath('data.criteria.headcount', 3)
            ->assertJsonPath('data.criteria.budget_rubles', 1200)
            ->assertJsonPath('data.criteria.excluded_zone_ids', [2])
            ->assertJsonCount(1, 'data.options')
            ->assertJsonPath('data.options.0.starts_at', '2026-10-12T16:30:00+00:00')
            ->assertJsonPath('data.options.0.total_price', 108000)
            ->json('data.options.0');
        self::assertSame([1, 2, 3], array_column($result['groups'][0], 'id'));
        Http::assertSent(fn (ClientRequest $request) => $request->url() === 'http://ml:8000/interpret'
            && $request['previous']['headcount'] === 3 && $request['today'] === '2026-10-12');
        self::assertSame(1, DB::table('bookings')->count());

        $confirmation = ['user_id' => 42, 'workstation_ids' => [1, 2, 3], 'starts_at' => $result['starts_at'], 'ends_at' => $result['ends_at']];
        $this->postJson('/api/booking/admin/bookings', [...$confirmation, 'expected_total_price' => 107000], ['Idempotency-Key' => (string) Str::uuid()])
            ->assertConflict();
        $headers = ['Idempotency-Key' => (string) Str::uuid()];
        $input = [...$confirmation, 'expected_total_price' => $result['total_price']];
        $created = $this->postJson('/api/booking/admin/bookings', $input, $headers)->assertCreated()
            ->assertJsonPath('data.total_price', 108000)->json('data.id');
        $this->postJson('/api/booking/admin/bookings', $input, $headers)->assertCreated()->assertJsonPath('data.id', $created);
        $this->postJson('/api/booking/admin/bookings', $input, ['Idempotency-Key' => (string) Str::uuid()])->assertConflict();
        self::assertSame(2, DB::table('bookings')->count());
    }

    public function test_split_is_offered_and_used_only_after_administrator_accepts_it(): void
    {
        $this->stand([[1, 0, 0, 'available'], [1, 1, 0, 'available'], [1, 2, 0, 'available'], [1, 0, 2, 'available'], [1, 1, 2, 'available']], [
            ['headcount' => 5, 'date' => '2026-10-12', 'time' => '19:00', 'duration_minutes' => 180, 'seating' => 'prefer_together'],
            ['seating' => 'split', 'budget_rubles' => 4000, 'excluded_zone_ids' => [2]],
        ]);
        $before = $this->postJson(self::PUBLIC_URL, ['message' => 'Пятеро на 19:00 на три часа, желательно рядом'])->assertOk()
            ->assertJsonCount(0, 'data.options')->assertJsonPath('data.split_offer', [3, 2])->json('data.criteria');
        $this->postJson(self::PUBLIC_URL, ['message' => 'Да, только без VIP и до 4000', 'previous' => $before, 'offered_split' => true])
            ->assertOk()->assertJsonPath('data.criteria.seating', 'split')->assertJsonPath('data.options.0.zone_name', 'Арена')
            ->assertJsonCount(3, 'data.options.0.groups.0')->assertJsonCount(2, 'data.options.0.groups.1')
            ->assertJsonPath('data.options.0.total_price', 270000);
    }

    public function test_excluding_a_selected_hall_still_allows_date_changes_and_choosing_it_again(): void
    {
        $this->stand([
            [1, 0, 0, 'available'], [1, 1, 0, 'available'], [1, 2, 0, 'available'],
            [2, 0, 0, 'available'], [2, 1, 0, 'available'], [2, 2, 0, 'available'],
        ], [
            ['excluded_zone_ids' => [2]],
            ['date' => '2026-10-19'],
            ['zone_ids' => [2]],
        ]);
        $criteria = [
            'headcount' => 3, 'date' => '2026-10-12', 'time' => '19:00', 'duration_minutes' => 300,
            'zone_ids' => [2],
        ];
        $this->postJson(self::PUBLIC_URL, ['message' => 'Только без VIP', 'previous' => $criteria])
            ->assertOk()->assertJsonPath('data.criteria.zone_ids', [])
            ->assertJsonPath('data.criteria.excluded_zone_ids', [2])
            ->assertJsonPath('data.clarification', null)->assertJsonPath('data.options.0.zone_name', 'Арена');

        $previous = [...$criteria, 'excluded_zone_ids' => [2]];
        $this->postJson(self::PUBLIC_URL, ['previous' => $previous])->assertOk()
            ->assertJsonPath('data.criteria.zone_ids', [])->assertJsonPath('data.options.0.zone_name', 'Арена');
        $changed = $this->postJson(self::PUBLIC_URL, ['message' => 'А можно на 19 октября?', 'previous' => $previous])
            ->assertOk()->assertJsonPath('data.criteria.date', '2026-10-19')
            ->assertJsonPath('data.criteria.zone_ids', [])->assertJsonPath('data.criteria.excluded_zone_ids', [2])
            ->assertJsonPath('data.options.0.zone_name', 'Арена')
            ->assertJsonPath('data.options.0.starts_at', '2026-10-19T16:00:00+00:00')
            ->assertJsonPath('data.options.0.ends_at', '2026-10-19T21:00:00+00:00')->json('data.criteria');

        $this->postJson(self::PUBLIC_URL, ['message' => 'Всё-таки в VIP', 'previous' => $changed])
            ->assertOk()->assertJsonPath('data.criteria.zone_ids', [2])
            ->assertJsonPath('data.criteria.excluded_zone_ids', [])
            ->assertJsonPath('data.options.0.zone_name', 'VIP');
    }

    public function test_full_group_cannot_fit_in_vip_but_an_available_arena_is_offered(): void
    {
        $this->stand([
            [1, 0, 0, 'available'], [1, 1, 0, 'available'], [1, 2, 0, 'available'], [1, 3, 0, 'available'], [1, 4, 0, 'available'],
            [2, 0, 0, 'available'], [2, 1, 0, 'available'], [2, 2, 0, 'available'], [2, 3, 0, 'available'],
        ], []);
        $criteria = [
            'headcount' => 5, 'date' => '2026-10-30', 'time' => '14:00', 'duration_minutes' => 180,
            'zone_ids' => [2], 'seating' => 'together',
        ];
        $this->postJson(self::PUBLIC_URL, ['previous' => $criteria])->assertOk()
            ->assertJsonPath('data.clarification', 'Вместимость зала «VIP» — 4 ПК. Для брони нужно 5.')
            ->assertJsonCount(0, 'data.options')
            ->assertJsonPath('data.alternative.zone_id', 1)
            ->assertJsonPath('data.alternative.zone_name', 'Арена')
            ->assertJsonPath('data.alternative.starts_at', '2026-10-30T11:00:00+00:00')
            ->assertJsonPath('data.alternative.total_price', 270000);

        $this->postJson(self::PUBLIC_URL, ['previous' => [...$criteria, 'zone_ids' => [1]]])->assertOk()
            ->assertJsonPath('data.clarification', null)
            ->assertJsonCount(5, 'data.options.0.groups.0');

        $this->postJson(self::PUBLIC_URL, ['previous' => [...$criteria, 'excluded_zone_ids' => [1]]])->assertOk()
            ->assertJsonPath('data.alternative', null);
        $this->postJson(self::PUBLIC_URL, ['previous' => [...$criteria, 'zone_ids' => [1], 'budget_rubles' => 2000]])->assertOk()
            ->assertJsonPath('data.clarification', 'Подходящие места стоят от 2 700 ₽. Лимит бюджета 2 000 ₽.');
    }

    public function test_future_date_outside_the_window_shows_when_booking_opens(): void
    {
        $this->stand([[2, 0, 0, 'available']], []);
        $this->travelTo(CarbonImmutable::parse('2026-11-30T20:51:00Z'));
        config(['shift.booking_horizon_days' => 30, 'shift.booking_step_minutes' => 30]);
        $this->postJson(self::PUBLIC_URL, ['previous' => [
            'headcount' => 4, 'date' => '2027-01-12', 'time' => '15:00', 'duration_minutes' => 300,
            'zone_ids' => [2],
        ]])->assertOk()
            ->assertJsonPath('data.criteria.date', '2027-01-12')
            ->assertJsonPath('data.clarification', 'Бронь на это время откроется 13.12.2026 в 15:00 по времени клуба. Сейчас брони доступны на 30 дней вперёд.')
            ->assertJsonCount(0, 'data.options');
    }
}
