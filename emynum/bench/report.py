"""Turns a run's trace into a readable summary.

    python -m emynum.bench.report experiments/<run>
"""
import json
import statistics
import sys
from pathlib import Path


def percentile(values, p):
    """The smallest value that at least p% of the values do not exceed."""
    values = sorted(values)
    return values[max(0, -(-len(values) * p // 100) - 1)]


def why(row) -> str:
    """What happened to this caller's cache since their last request."""
    if row.get("hung_up"):
        return "hung up waiting"
    if row["turn"] == 0 and row["step"] != "after tool":
        return "first turn"
    if row["audit_changed_at"] is not None:
        return "we changed the prompt"
    if row["cached_tokens"] < row["reusable_tokens"] - 32:
        return "engine forgot it"
    return "remembered"


def summary(turns, expected=None) -> str:
    asked = [t for t in turns if "error" not in t]  # includes callers who hung up: their wait was at least that long
    ok = [t for t in asked if not t.get("hung_up")]
    left, calls = len(asked) - len(ok), len({t["session"] for t in turns})
    out = [f"{len(ok)} requests answered" + (f" of {expected} scripted" if expected else "") +
           f", {len(turns) - len(asked)} errors, {left} of {calls} callers hung up", "",
           f"{'':<24}{'count':>6}{'p50 wait':>11}{'p90 wait':>11}{'under 600 ms':>14}{'p50 reading':>17}"]

    def line(name, rows):
        if rows:
            w, read = [r["wait_ms"] for r in rows], [r["read_ms"] for r in rows if "read_ms" in r]
            reading = f"{statistics.median(read):.0f} ms" if read else "-"
            out.append(f"{name:<24}{len(rows):>6}{percentile(w, 50):>8.0f} ms{percentile(w, 90):>8.0f} ms"
                       f"{sum(x < 600 for x in w) / len(w):>14.0%}{reading:>17}")

    line("all requests", asked)
    for reason in ("first turn", "remembered", "engine forgot it", "we changed the prompt", "hung up waiting"):
        line("  " + reason, [t for t in asked if why(t) == reason])
    if not ok:
        return "\n".join(out)
    out += ["", f"tokens reused    {sum(t['cached_tokens'] for t in ok) / sum(t['prompt_tokens'] for t in ok):.0%} of all prompt tokens",
            f"pressure         {statistics.median(t['pressure'] for t in ok):.1f}x typical, {max(t['pressure'] for t in ok):.1f}x at most"]
    changed = [t for t in turns if t["audit_changed_at"] is not None]
    out.append(f"prompt audit     {len(turns)} checked, {len(changed)} changed")
    if changed:
        t = changed[0]
        out += [f"  first one      {t['session']} turn {t['turn']}, at token {t['audit_changed_at']} of {t['prompt_tokens']}",
                f"    was          {t['audit_was']!r}", f"    now          {t['audit_now']!r}"]
    return "\n".join(out)


if __name__ == "__main__":
    for folder in sys.argv[1:]:
        with open(Path(folder) / "turns.jsonl", encoding="utf-8") as f:
            print(f"{folder}\n{summary([json.loads(line) for line in f])}\n")
