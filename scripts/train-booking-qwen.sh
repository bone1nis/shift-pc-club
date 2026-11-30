#!/usr/bin/env bash
set -euo pipefail
repo_dir="$(cd "$(dirname "$0")/.." && pwd)"
run_dir="${BOOKING_QWEN_DIR:-$repo_dir/.runtime/qwen}"
python="${BOOKING_QWEN_PYTHON:-$run_dir/venv/bin/python}"
model="${BOOKING_QWEN_MODEL:-$run_dir/model}"
iterations="${BOOKING_QWEN_ITERS:-240}"
adapter="${BOOKING_QWEN_ADAPTER:-$run_dir/adapter}"

cd "$repo_dir/services/ml"
export PYTHONDONTWRITEBYTECODE=1 HF_HUB_OFFLINE=1
"$python" -m training.qwen.dataset --output "$run_dir/data"
"$python" -m mlx_lm lora --model "$model" --data "$run_dir/data" --train --mask-prompt \
  --seed 41 --iters "$iterations" --batch-size 2 --num-layers 12 --learning-rate 0.00015 \
  --max-seq-length 896 --val-batches 8 --steps-per-eval 60 --steps-per-report 10 \
  --save-every 60 --adapter-path "$adapter"
