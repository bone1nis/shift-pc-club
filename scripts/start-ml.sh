#!/usr/bin/env bash
set -euo pipefail
repo_dir="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo_dir"
run_dir="${BOOKING_QWEN_DIR:-$repo_dir/.runtime/qwen}"
port=8019

stop_qwen() {
  if [[ -f "$run_dir/server.pid" ]]; then
    read -r pid < "$run_dir/server.pid"
    if [[ "$pid" =~ ^[0-9]+$ ]] && ps -p "$pid" -o command= | grep -Fq "$run_dir/venv/bin/python -m uvicorn booking_ml.api:app"; then
      kill "$pid"
      for ((step = 0; step < 20; step++)); do
        if ! kill -0 "$pid" 2>/dev/null; then break; fi
        sleep 0.5
      done
    fi
    rm -f "$run_dir/server.pid"
  fi
}

if [[ "${1:-}" == --stop ]]; then
  if [[ -d "$run_dir" ]]; then
    run_dir="$(cd "$run_dir" && pwd)"
    stop_qwen
  fi
  exit
fi

bash scripts/setup-booking-qwen.sh
run_dir="$(cd "$run_dir" && pwd)"
if ! token=$(docker compose exec -T booking printenv INTERNAL_TOKEN) || [[ -z "$token" ]]; then
  echo 'Сначала запустите основной стек скриптом ./scripts/start.sh.' >&2
  exit 1
fi

stop_qwen
cd "$repo_dir/services/ml"
server_pid=$(INTERNAL_TOKEN="$token" BOOKING_QWEN_DIR="$run_dir" HF_HUB_OFFLINE=1 PYTHONDONTWRITEBYTECODE=1 \
  "$run_dir/venv/bin/python" - "$port" <<'PY'
import os
import subprocess
import sys
from pathlib import Path

with (Path(os.environ['BOOKING_QWEN_DIR']) / 'server.log').open('wb') as log:
    process = subprocess.Popen(
        [sys.executable, '-m', 'uvicorn', 'booking_ml.api:app', '--host', '127.0.0.1', '--port', sys.argv[1], '--no-access-log'],
        stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
    )
print(process.pid)
PY
)
printf '%s\n' "$server_pid" > "$run_dir/server.pid"
cd "$repo_dir"

for ((step = 0; step < 30; step++)); do
  if ! kill -0 "$server_pid" 2>/dev/null; then
    echo "Qwen не запустилась. Журнал в $run_dir/server.log" >&2
    exit 1
  fi
  if curl -fsS --max-time 1 "http://127.0.0.1:$port/health" 2>/dev/null | grep -Fq 'qwen-lora'; then
    endpoint="http://host.docker.internal:$port"
    docker compose exec -T -e BOOKING_QWEN_HEALTH="$endpoint/health" booking php -r '
        $response = @file_get_contents(getenv("BOOKING_QWEN_HEALTH"), false, stream_context_create(["http" => ["timeout" => 3]]));
        if (!$response || !str_contains($response, "qwen-lora")) { fwrite(STDERR, "Booking не видит Qwen на Mac.\n"); exit(1); }'
    BOOKING_ML_URL="$endpoint" docker compose up -d --no-deps booking
    exit
  fi
  sleep 1
done

echo "Qwen не успела запуститься. Журнал в $run_dir/server.log" >&2
exit 1
