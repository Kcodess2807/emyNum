"""Tests the turn-end rules on real phone calls, against simply waiting a fixed time.

The calls are Switchboard, two strangers chatting, with every word timed (openslr.org/5, no licence limits).
A pause the speaker ends themselves was not the end of their turn. One the other person answers was.
Only odd-numbered calls were used to choose the rules. The scores come from the even-numbered ones.

    uv run python -m emynum.bench.turn_end
"""
import argparse
import re
import tarfile
from bisect import bisect_right
from collections import defaultdict

from emynum.voice.turn_end import SHORT_TURN, wait_ms

ARCHIVE = "data/switchboard_word_alignments.tar.gz"
SHORTEST_MS = 200  # shorter gaps are part of ordinary speech, and voice detection needs about this long
LISTENING = set("uh-huh um-hum huh-uh hum huh yeah yes yep right okay oh really sure mhm wow uh um".split())
FILLERS = set("uh um".split())


def clean(word: str) -> str:
    """The word as speech-to-text might write it, or nothing for silence and noises."""
    if word.startswith("[laughter-"):
        word = word[10:].rstrip("]")
    elif re.fullmatch(r"\[.*\]", word) or word.startswith("<"):
        return ""
    return re.sub(r"\[.*?\]|_1|[{}]|-$", "", word)


def pauses(me, other):
    """Every pause of one speaker: (what they said this turn, how long until someone spoke, was it the end)."""
    found, turn, starts = [], [], [w[0] for w in other]
    for (_, end, word), (resumes, _, _) in zip(me, me[1:]):
        turn.append(word)
        if resumes - end < SHORTEST_MS:
            continue
        i = bisect_right(starts, end)
        if i and other[i - 1][1] > end:
            continue  # the other side is talking, so nobody is waiting
        answer = []
        while i < len(other) and (not answer or other[i][0] - answer[-1][1] < 1000) and (answer or starts[i] < resumes):
            answer.append(other[i])
            i += 1
        if not answer:
            if not set(turn) <= LISTENING:
                found.append((" ".join(turn), resumes - end, False))
        elif not {w for *_, w in answer} <= LISTENING:
            if not set(turn) <= LISTENING:  # "uh-huh" while listening isn't a turn
                found.append((" ".join(turn), answer[0][0] - end, True))
            turn = []
    return found


def score(found, rule):
    """(share of unfinished pauses we would talk into, average wait before answering a finished one)"""
    unfinished = [silence >= rule(text) for text, silence, ended in found if not ended]
    finished = [rule(text) for text, _, ended in found if ended]
    return sum(unfinished) / len(unfinished), sum(finished) / len(finished)


def calls(path):
    """Yields (call number, words of A, words of B), times in ms."""
    sides = defaultdict(dict)
    with tarfile.open(path, "r|gz") as archive:
        for item in archive:
            if not (m := re.search(r"sw(\d+)([AB])-ms98-a-word", item.name)):
                continue
            words = []
            for line in archive.extractfile(item).read().decode("latin-1").splitlines():
                _, start, end, word = line.split(maxsplit=3)
                if word := clean(word.strip()):
                    words.append((float(start) * 1000, float(end) * 1000, word))
            both = sides[number := int(m[1])]
            both[m[2]] = words
            if len(both) == 2:
                yield number, both["A"], both["B"]
                del sides[number]


def load(path, odd: bool):
    return [p for n, a, b in calls(path) if n % 2 == odd for p in pauses(a, b) + pauses(b, a)]


def main():
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument("--archive", default=ARCHIVE)
    args.add_argument("--odd", action="store_true", help="the calls used for choosing the rules")
    args = args.parse_args()
    found = load(args.archive, args.odd)
    report("All turns", found)
    report(f"Turns of up to {SHORT_TURN} words, closer to someone calling a clinic",
           [p for p in found if len(p[0].split()) <= SHORT_TURN])


def report(title, found):
    print(f"\n{title}: {len(found):,} pauses of {SHORTEST_MS} ms or more, "
          f"{sum(ended for *_, ended in found):,} of them real turn ends")
    print(f"{'':34}{'talks into a pause':>20}{'wait at a real end':>20}")

    def show(name, rule):
        cut, delay = score(found, rule)
        print(f"{name:34}{cut:>20.1%}{delay:>17.0f} ms")
        return cut

    for ms in (300, 500, 700, 1000, 1500):
        show(f"fixed {ms} ms", lambda _, ms=ms: ms)
    cut = show("our rules", wait_ms)
    show("our rules, 'um' not transcribed", lambda t: wait_ms(" ".join(w for w in t.split() if w not in FILLERS)))
    # The fair comparison: the fixed wait that interrupts as often as we do.
    unfinished = sorted((s for _, s, ended in found if not ended), reverse=True)
    same = unfinished[max(0, round(cut * len(unfinished)) - 1)]
    show(f"fixed {same:.0f} ms, as rude as our rules", lambda _: same)


if __name__ == "__main__":
    main()
