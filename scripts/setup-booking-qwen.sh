#!/usr/bin/env bash
set -euo pipefail
repo_dir="$(cd "$(dirname "$0")/.." && pwd)"
run_dir="${BOOKING_QWEN_DIR:-$repo_dir/.runtime/qwen}"

if [[ $(uname -s) != Darwin || $(uname -m) != arm64 ]]; then
  echo 'Для режима Qwen нужен Mac с Apple Silicon.' >&2
  exit 1
fi
mkdir -p "$run_dir"
run_dir="$(cd "$run_dir" && pwd)"
python="$run_dir/venv/bin/python"

if [[ ! -x "$python" ]] || ! "$python" -c 'import mlx_lm, fastapi, uvicorn' 2>/dev/null; then
  uv_bin="$(command -v uv || true)"
  if [[ -z "$uv_bin" && -x "$run_dir/bootstrap/bin/uv" ]]; then
    uv_bin="$run_dir/bootstrap/bin/uv"
  fi
  if [[ -z "$uv_bin" ]]; then
    echo 'Установите uv командой brew install uv и повторите запуск.' >&2
    exit 1
  fi
  export UV_CACHE_DIR="$run_dir/uv-cache" UV_PYTHON_INSTALL_DIR="$run_dir/python"
  if [[ ! -x "$python" ]]; then
    "$uv_bin" venv --python 3.12 "$run_dir/venv"
  fi
  "$uv_bin" pip install --python "$python" -r "$repo_dir/services/ml/requirements.txt"
fi

export HF_HOME="$run_dir/huggingface"
if [[ ! -s "$run_dir/model/model.safetensors" || ! -s "$run_dir/model/tokenizer.json" ]]; then
  echo 'Скачиваем базовую Qwen3-1.7B для MLX (около 1 ГБ).'
  "$run_dir/venv/bin/hf" download mlx-community/Qwen3-1.7B-4bit \
    --revision 3b1b1768f8f8cf8351c712464f906e86c2b8269e --local-dir "$run_dir/model"
fi
if [[ ! -s "$run_dir/adapter/adapters.safetensors" || ! -s "$run_dir/adapter/adapter_config.json" ]]; then
  echo 'Обучаем LoRA-адаптер для запросов бронирования.'
  BOOKING_QWEN_DIR="$run_dir" bash "$repo_dir/scripts/train-booking-qwen.sh"
fi
