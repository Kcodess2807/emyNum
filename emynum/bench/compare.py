"""Milestone 2: compares every run of a sweep (deploy/sweep.sh), applies the go/no-go rule and draws the charts.

    uv run --group charts python -m emynum.bench.compare experiments/<sweep>
"""
import json
import re
import statistics
import sys
from collections import defaultdict
from pathlib import Path

from emynum.bench.first_token import wait_ms
from emynum.bench.report import percentile, why
from emynum.sim.workload import generate

SLOW_MS = 600
SETUPS = {"shared-park": "shared, parks idle (default)", "shared-keep": "shared, no parking",
          "split-park": "separate, parks idle", "split-keep": "separate, no parking"}

# The go/no-go rule, written on 23 December 2026, before any milestone 2 run. Changing it later needs a log entry.
RULE_LIVE = (4, 8)  # calls at once: about 1x and 2x of what the GPU can hold
RULE_SLOW = .10  # go if, in the best stock setup, at least this share of returning turns is slow...
RULE_CACHE = .50  # ...and at least this share of those is slow because of the cache


def causes(turns) -> list[tuple[dict, str]]:
    """Why each returning turn was slow: 'read again', 'copying', 'engine busy', 'hung up', 'ours' or 'fine'.

    'copying' is only claimed when no other request was in progress while this caller waited. Otherwise copying and
    queueing can't be told apart from outside, and we say 'engine busy'. So the cache's share is a lower bound.
    """
    def ends(t):
        return t.get("done_ms", t["intended_ms"] + t.get("wait_ms", 0))
    out = []
    for t in turns:
        reason = why(t) if "error" not in t else None
        if reason is None or (t["turn"] == 0 and t["step"] != "after tool"):
            continue
        waited_until = t["intended_ms"] + t["wait_ms"]
        alone = not any(o is not t and o["sent_ms"] < waited_until and ends(o) > t["sent_ms"] for o in turns)
        out.append((t, "hung up" if t.get("hung_up") else "fine" if t["wait_ms"] < SLOW_MS else
                    "ours" if reason == "we changed the prompt" else "read again" if reason == "engine forgot it" else
                    "copying" if alone else "engine busy"))
    return out


def measure(turns) -> dict:
    asked, back = [t for t in turns if "error" not in t], causes(turns)
    waits = [t["wait_ms"] for t in asked]
    count = {c: sum(x == c for _, x in back) for c in ("read again", "copying", "engine busy", "hung up", "ours")}
    slow = sum(count.values())
    return {"calls": len({t["session"] for t in turns}), "hung": sum(bool(t.get("hung_up")) for t in turns),
            "errors": len(turns) - len(asked), "p50": percentile(waits, 50), "p90": percentile(waits, 90),
            "back": len(back), "slow": slow, "count": count,
            "slow_share": slow / len(back) if back else 0,
            "cache_share": (count["read again"] + count["copying"]) / slow if slow else 0,
            "pressure": statistics.median(t["pressure"] for t in turns)}


def load(sweep: Path):
    """{(setup, live): {seed: turns}} for finished runs only."""
    runs, problems = defaultdict(dict), []
    for folder in sorted(sweep.iterdir()):
        m = re.fullmatch(r"(.+)_live(\d+)_seed(\d+)", folder.name)
        if m and (folder / "conditions.txt").exists():
            with open(folder / "turns.jsonl", encoding="utf-8") as f:
                runs[m[1], int(m[2])][int(m[3])] = [json.loads(line) for line in f]
            if "problems: none" not in (folder / "conditions.txt").read_text():
                problems.append(folder.name)
    return runs, problems


def pooled(seeds: dict) -> dict:
    """Runs are judged one by one, then summarised by their median, so one bad run can't decide a result."""
    each = [measure(t) for t in seeds.values()]
    m = {k: statistics.median(e[k] for e in each) for k in ("p50", "p90", "slow_share", "cache_share", "pressure")}
    m |= {k: sum(e[k] for e in each) for k in ("calls", "hung", "errors", "back", "slow")}
    m["count"] = {c: sum(e["count"][c] for e in each) for c in each[0]["count"]}
    return m | {"each": each, "runs": len(each)}


def decide(table) -> list[str]:
    out, go, missing = [], False, False
    for live in RULE_LIVE:
        found = {s: table[s, live] for s in SETUPS if (s, live) in table}
        if len(found) < len(SETUPS):
            out.append(f"{live} at once: not all four setups have been measured")
            missing = True
            continue
        best = min(found, key=lambda s: (found[s]["slow_share"], found[s]["p90"]))
        m = found[best]
        yes = m["slow_share"] >= RULE_SLOW and m["cache_share"] >= RULE_CACHE
        go |= yes
        out.append(f"{live} at once: best is '{SETUPS[best]}'. {m['slow_share']:.0%} of returning turns were slow, "
                   f"{m['cache_share']:.0%} of those because of the cache -> {'go' if yes else 'no-go'}")
    out.append("DECISION: " + ("GO" if go else "not yet, measurements are missing" if missing else "NO-GO"))
    return out


def text(table, problems) -> str:
    out = [f"{'setup':<30}{'at once':>8}{'pressure':>9}{'runs':>5}{'hung up':>10}{'p50':>9}{'p90':>9}{'slow turns':>11}"
           f"   why slow: read again / copying / busy / hung up"]
    for (setup, live), m in sorted(table.items(), key=lambda x: (x[0][1], list(SETUPS).index(x[0][0]))):
        c = m["count"]
        out.append(f"{SETUPS[setup]:<30}{live:>8}{m['pressure']:>8.1f}x{m['runs']:>5}{m['hung']:>5}/{m['calls']:<4}"
                   f"{m['p50']:>6.0f} ms{m['p90']:>6.0f} ms{m['slow_share']:>10.0%}   "
                   f"{c['read again']} / {c['copying']} / {c['engine busy']} / {c['hung up']}"
                   + (f"   {m['errors']} ERRORS" if m["errors"] else ""))
    out += ["", f"'slow' means {SLOW_MS} ms or more. Hung up counts as slow. Percentiles and shares are the median of the runs."]
    if problems:
        out.append(f"NOT FAIR TESTS (the laptop was busy): {', '.join(problems)}")
    return "\n".join(out + ["", *decide(table)])


CURVES = {"nothing cached": "read again", "after another call": "fetched from RAM by the engine",
          "slot file: restore": "restored from a file", "still on the GPU": "still on the GPU"}


def curve_text(results) -> str:
    out = [f"{'tokens':<10}" + "".join(f"{label:>34}" for label in CURVES.values()) + f"{'speech long enough to hide':>30}"]
    speech = [t.speech_ms for c in generate(calls=200) for t in c.turns]
    for n, trials in results.items():
        cells = []
        for row in CURVES:
            ms = [wait_ms(t[row]) for t in trials]
            cells.append(f"{statistics.median(ms):.0f} ({min(ms):.0f} to {max(ms):.0f}) ms")
        fetch = statistics.median(wait_ms(t["the warm-up itself"]) for t in trials)
        out.append(f"{n:<10}" + "".join(f"{c:>34}" for c in cells) +
                   f"{f'a {fetch:.0f} ms fetch: {sum(s >= fetch for s in speech) / len(speech):.0%}':>30}")
    return "\n".join(out) + "\n\nLast column: the share of our made-up caller turns that last longer than an early fetch takes."


COLOURS = ("#257de0", "#f47230", "#00b894", "#f2a600")
MARKERS = "osD^"


def axes(width, panels):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    plt.rcParams.update({"font.size": 10, "text.color": "#191919", "axes.labelcolor": "#666666", "xtick.color": "#666666",
                         "ytick.color": "#666666", "axes.edgecolor": "#cccccc", "axes.titlesize": 11,
                         "axes.titlelocation": "left", "axes.spines.top": False, "axes.spines.right": False,
                         "axes.grid": True, "axes.grid.axis": "y", "grid.color": "#ebebeb"})
    fig, ax = plt.subplots(1, panels, figsize=(width, 4.4), layout="constrained")
    return fig, ax


def draw(ax, xs, series, label, i):
    """series: one list of values per x. Line through the medians, whiskers from lowest to highest."""
    mid = [statistics.median(s) for s in series]
    ax.errorbar(xs, mid, yerr=[[m - min(s) for m, s in zip(mid, series)], [max(s) - m for m, s in zip(mid, series)]],
                color=COLOURS[i], marker=MARKERS[i], markersize=7, linewidth=2, elinewidth=1, label=label,
                markeredgecolor="white")


def draw_curves(results, path):
    fig, ax = axes(8, 1)
    for i, (row, label) in enumerate(CURVES.items()):
        draw(ax, list(results), [[wait_ms(t[row]) for t in trials] for trials in results.values()], label, i)
    ax.set(yscale="log", xlabel="tokens in the conversation", ylabel="wait in milliseconds (log scale)",
           title="What it costs to bring one caller back")
    ax.yaxis.set_major_formatter("{x:,.0f}")
    ax.legend(frameon=False)
    fig.savefig(path, dpi=160)


def draw_setups(table, path):
    fig, panels = axes(13, 3)
    lives = sorted({live for _, live in table})
    for ax, title, value in ((panels[0], "Callers who hung up (%)", lambda e: 100 * e["hung"] / e["calls"]),
                             (panels[1], f"Returning turns slower than {SLOW_MS} ms (%)", lambda e: 100 * e["slow_share"]),
                             (panels[2], "Slow wait, p90 (ms, 10,000 = hung up)", lambda e: e["p90"])):
        for i, (setup, label) in enumerate(SETUPS.items()):
            mine = [n for n in lives if (setup, n) in table]
            if mine:
                # Nudged sideways so that whiskers don't cover each other.
                draw(ax, [lives.index(n) + (i - 1.5) * .07 for n in mine],
                     [[value(e) for e in table[setup, n]["each"]] for n in mine], label, i)
        ax.set(title=title, xlabel="calls at once", ylim=(0, None))
        ax.set_xticks(range(len(lives)), lives)
    fig.legend(*panels[0].get_legend_handles_labels(), loc="outside lower center", ncols=4, frameon=False)
    fig.savefig(path, dpi=160)


def main(sweep: Path):
    report, curves = [], sweep / "cost-curves"
    if (curves / "conditions.txt").exists():
        results = {int(n): t for n, t in json.loads((curves / "first_token.json").read_text())["trials"].items()}
        report += ["COST OF BRINGING ONE CALLER BACK, median (min to max)", curve_text(results), ""]
        draw_curves(results, sweep / "cost-curves.png")
    runs, problems = load(sweep)
    if runs:
        table = {key: pooled(seeds) for key, seeds in runs.items()}
        report += ["STOCK SETUPS UNDER LOAD", text(table, problems)]
        draw_setups(table, sweep / "setups.png")
    (sweep / "report.txt").write_text("\n".join(report) + "\n", encoding="utf-8")
    print("\n".join(report) or "no finished runs yet")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
