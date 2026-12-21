"""Run python -m scripts.trace_demo after installing traccia==0.1.37."""

import argparse
from unittest.mock import patch

from traccia import init, observe
from opentelemetry.trace import get_current_span

from relay import engine
from relay.evaluation import SUITE


def instrument(fn):
    @observe(name="relay." + fn.__name__, skip_args=["state"], skip_result=True)
    def stage(state):
        update = fn(state)
        if "valid" in update:
            span = get_current_span()
            span.set_attribute("relay.accepted", update["valid"])
            span.set_attribute("relay.citation_count", len(update["refs"]))
        return update

    stage.__name__ = fn.__name__
    return stage


@observe(name="relay.investigate", skip_result=True)
def run_case(index):
    service, logs, expected, refs = SUITE[index]
    span = get_current_span()
    span.set_attribute("relay.case", service)
    initial = dict(service=service, logs=logs)
    result = list(engine.pipeline(initial))[-1]["result"]
    passed = (
        result["hypothesis"] == expected
        and sorted(result["refs"]) == sorted(refs)
        and result["valid"] == bool(refs)
        and len(result["trace"]) == 7
    )
    span.set_attribute("relay.passed", passed)
    span.set_attribute("relay.verdict", result["hypothesis"])
    print("PASS" if passed else "FAIL", service, "->", result["hypothesis"],
          ", ".join(result["refs"]) or "(no citations)")
    return passed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--all", action="store_true", help="Run the full synthetic suite")
    args = parser.parse_args()
    provider = init(use_otlp=False, enable_metrics=False, enable_console_exporter=True,
                    auto_start_trace=False)
    cases = range(len(SUITE)) if args.all else [0, 9]
    # Scope instrumentation to this standalone process, never the API.
    with patch.object(engine, "STAGES", [instrument(fn) for fn in engine.STAGES]):
        outcomes = [run_case(i) for i in cases]
    provider.force_flush()
    print(f"{sum(outcomes)}/{len(outcomes)} checks passed")
    return int(not all(outcomes))


if __name__ == "__main__":
    raise SystemExit(main())
