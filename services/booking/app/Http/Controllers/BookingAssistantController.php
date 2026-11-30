<?php

namespace App\Http\Controllers;

use App\Services\BookingAssistant;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class BookingAssistantController
{
    /** @response array{data: array{enabled: bool}} */
    public function settings(): JsonResponse
    {
        return response()->json(['data' => ['enabled' => filled(config('shift.booking_ml.url'))]]);
    }

    /**
     * Ищет варианты брони по описанию и сохраняет условия для уточняющего запроса.
     *
     * @response array{data: array{criteria: array{headcount: int|null, date: string|null, time: string|null, pending_hour?: int|null, duration_minutes: int|null, earlier_minutes: int, later_minutes: int, budget_rubles: int, zone_ids: list<int>, excluded_zone_ids: list<int>, seating: 'together'|'row'|'prefer_together'|'split'|'any', split_first: int}, options: list<array{starts_at: string, ends_at: string, zone_name: string, total_price: int, groups: list<list<array{id: int, name: string}>>}>, split_offer: list<int>|null, clarification: string|null, alternative?: array{zone_id: int, zone_name: string, starts_at: string, ends_at: string, total_price: int}|null}}
     */
    public function search(Request $request, BookingAssistant $assistant): JsonResponse
    {
        $input = $request->validate([
            'message' => ['required_without:previous', 'string', 'max:600'],
            'previous' => ['required_without:message', 'array:headcount,date,time,pending_hour,duration_minutes,earlier_minutes,later_minutes,budget_rubles,zone_ids,excluded_zone_ids,seating,split_first'],
            'previous.headcount' => ['nullable', 'integer'],
            'previous.date' => ['nullable', 'date_format:Y-m-d'],
            'previous.time' => ['nullable', 'date_format:H:i'],
            'previous.pending_hour' => ['nullable', 'integer', 'between:1,12'],
            'previous.duration_minutes' => ['nullable', 'integer'],
            'previous.earlier_minutes' => ['integer'],
            'previous.later_minutes' => ['integer'],
            'previous.budget_rubles' => ['integer'],
            'previous.zone_ids' => ['array', 'list', 'max:20'],
            'previous.zone_ids.*' => ['integer'],
            'previous.excluded_zone_ids' => ['array', 'list', 'max:20'],
            'previous.excluded_zone_ids.*' => ['integer'],
            'previous.seating' => [Rule::in(['together', 'row', 'prefer_together', 'split', 'any'])],
            'previous.split_first' => ['integer'],
            'offered_split' => ['sometimes', 'boolean'],
        ]);

        return response()->json(['data' => $assistant->search($input['message'] ?? null, $input['previous'] ?? [], (bool) ($input['offered_split'] ?? false))]);
    }
}
