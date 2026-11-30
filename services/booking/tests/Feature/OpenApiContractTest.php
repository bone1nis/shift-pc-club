<?php

namespace Tests\Feature;

use Illuminate\Support\Facades\Gate;
use Tests\TestCase;

class OpenApiContractTest extends TestCase
{
    public function test_published_specification_describes_public_paths_and_hides_internal_ones(): void
    {
        // Вне локального окружения Scramble прячет спецификацию за этой проверкой доступа.
        Gate::define('viewApiDocs', fn ($user = null) => true);
        $spec = $this->getJson('/api/booking/openapi.json')->assertOk()->json();
        self::assertStringStartsWith('3.', $spec['openapi']);
        foreach (['/availability', '/bookings', '/bookings/{id}/cancel', '/admin/reports', '/admin/notifications/{id}/retry', '/admin/report-exports', '/booking-assistant'] as $path) {
            self::assertArrayHasKey($path, $spec['paths']);
        }
        foreach (['/admin/shift-brief', '/admin/group-booking-assistant', '/owner/analytics', '/group-booking-assistant'] as $path) {
            self::assertArrayNotHasKey($path, $spec['paths']);
        }
        foreach (array_keys($spec['paths']) as $path) {
            self::assertStringNotContainsString('internal', $path);
        }
        self::assertArrayHasKey('securitySchemes', $spec['components']);
    }
}
