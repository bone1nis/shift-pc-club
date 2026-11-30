import argparse
import json
from pathlib import Path
from time import perf_counter

from booking_ml.qwen_protocol import messages, parse_output

from .cases import tests


def evaluate_qwen(rows, checkpoint, adapter):
    from mlx_lm import load
    from mlx_lm.generate import batch_generate
    from mlx_lm.sample_utils import make_sampler

    model, tokenizer = load(str(checkpoint), adapter_path=str(adapter) if adapter else None)
    sampler = make_sampler(temp=0)
    prompts = [
        tokenizer.apply_chat_template(
            messages(payload), add_generation_prompt=True, enable_thinking=False, return_dict=False,
        )
        for _, payload, _ in rows
    ]
    start = perf_counter()
    outputs = batch_generate(model, tokenizer, prompts, max_tokens=136, sampler=sampler, completion_batch_size=8).texts
    elapsed = round(perf_counter() - start, 3)
    cases = []
    for (name, _, expected), raw in zip(rows, outputs, strict=True):
        actual = parse_output(raw)
        cases.append({'name': name, 'expected': expected, 'actual': actual, 'output': raw})
        print(f'{"ok" if actual == expected else "miss"} {name}', flush=True)
    return {
        'exact': sum(case['actual'] == case['expected'] for case in cases),
        'valid': sum(case['actual'] is not None for case in cases),
        'total': len(cases),
        'batch_seconds': elapsed,
        'cases': cases,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--model', type=Path, required=True)
    parser.add_argument('--adapter', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--mode', choices=['base', 'tuned'], required=True)
    args = parser.parse_args()
    rows = list(tests())
    if args.mode == 'tuned' and args.adapter is None:
        parser.error('--adapter is required in tuned mode')
    result = evaluate_qwen(rows, args.model, args.adapter if args.mode == 'tuned' else None)
    args.output.parent.mkdir(exist_ok=True, parents=True)
    args.output.write_text(json.dumps({'mode': args.mode, **result}, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'{args.mode}: {result["exact"]}/{result["total"]} exact, {result["valid"]} valid')


if __name__ == '__main__':
    main()
