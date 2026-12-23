"""Has the caller finished, or are they only pausing? Decides how long a silence to allow before answering.

Looks only at the words so far. No trained model. How the numbers were chosen, and how well they do on real
calls, is in bench/turn_end.py.
"""
import re

QUICK_MS, NORMAL_MS, UNFINISHED_MS = 600, 900, 1600
SHORT_TURN = 15  # words. Short turns are more often complete: "Yes, five please."

# Words a sentence rarely stops on.
UNFINISHED = set("""a an the this my your his our their its some
    and but because if when where while although than as like about of to in for from with at by into
    i we he she they i'm i've i'd i'll it's he's she's they're we're we've that's there's
    is are was were am be been have has had would could should can will gonna wanna got get just very said
    uh um er erm
    और लेकिन मगर क्योंकि कि अगर या को का की के में से पर मैं हम मेरा मेरी मेरे मुझे अपना अपनी अपने""".split())


def wait_ms(text: str) -> int:
    """How long the caller must stay silent, after saying this, before the agent answers."""
    words = re.sub(r"[^\w\s'\u0900-\u097f-]", " ", text.lower().replace("’", "'")).split()
    if not words or words[-1] in UNFINISHED:
        return UNFINISHED_MS
    return QUICK_MS if len(words) <= SHORT_TURN else NORMAL_MS
