"""Invents a set of phone calls. The same settings and seed always give exactly the same calls.

Apart from the callers' speaking speed, the timings are assumptions, not recordings of real callers. They are all in this file so that
anyone can disagree with them and rerun.
"""
import random
from dataclasses import dataclass

WORDS_PER_SECOND = 3.3  # the caller. Measured on real phone calls (Switchboard), see DESIGN_LOGS.md
REPLY_TOKENS_PER_SECOND = 3.3  # the agent, a calmer 150 words a minute at about 1.3 tokens a word
PATIENCE_MS = 10_000  # silence before a caller gives up and hangs up

SYSTEM = """You are the phone receptionist of the Lakeside Clinic. You speak on the phone, so answer in one or two \
short sentences without lists. You can look up free slots, book, move and cancel appointments. Always repeat the day \
and time before you book. Never give medical advice: offer a call back from a nurse. The clinic is open Monday to \
Friday from 8 to 18 and Saturday from 9 to 13. The doctors are Dr Rao (general), Dr Mehta (children), Dr Lewis (skin) \
and Dr Khan (heart). New patients should come ten minutes early with an identity card. A missed appointment is noted \
in the record. If the caller sounds unwell, tell them to call the emergency number."""

ENGLISH = ["Hi, I need to move my appointment.", "Can I come on Thursday instead?", "Is Dr Rao free in the afternoon?",
           "Yes, five please.", "Sorry, could you say that again?", "What about Friday morning, before ten?",
           "It's for my son, he has had a fever since Sunday and we would like to see someone soon.",
           "Do I need to bring my old reports with me?", "Okay, and can you also cancel the one next week?",
           "I'm not sure, let me think. Maybe the week after that would be better for me.",
           "How long does the visit usually take?", "Thank you, that works."]
HINDI = ["क्या मैं गुरुवार को आ सकती हूँ?", "मुझे अपनी अपॉइंटमेंट बदलनी है।", "जी हाँ, पाँच बजे ठीक है।",
         "क्या डॉक्टर राव शुक्रवार को सुबह मिल सकते हैं?", "मेरे बेटे को रविवार से बुखार है, जल्दी दिखाना है।"]
TOOLS = {"find_slots": (800, 3500), "book": (600, 2000), "patient_record": (1500, 6000)}  # how long each takes, ms
NOTES = ["called about a sore throat and was given a routine visit", "moved the visit because of work",
         "asked for a copy of the blood test", "missed the visit and apologised by phone",
         "came with a rash on the left arm, now healed", "asked whether the clinic takes card payments",
         "was reminded to finish the tablets", "brought an older report from another hospital"]


@dataclass(frozen=True)
class Turn:
    text: str
    lang: str  # en | hi
    pause_ms: float  # silence after the agent stops, before the caller speaks
    speech_ms: float
    reply_tokens: int
    cuts_in_ms: float | None = None  # interrupts this long into the agent's previous reply
    tool: str | None = None
    tool_ms: float = 0


@dataclass(frozen=True)
class Call:
    name: str
    start_ms: float
    record: str  # notes about this caller, unique to them: what makes each prompt long
    turns: tuple[Turn, ...]


def _turn(rng, index, hindi):
    text = rng.choice(HINDI if hindi else ENGLISH)
    tool = rng.choice(list(TOOLS)) if index and rng.random() < .3 else None
    return Turn(text=text, lang="hi" if hindi else "en", pause_ms=rng.uniform(300, 2500),
                speech_ms=len(text.split()) / WORDS_PER_SECOND * 1000, reply_tokens=rng.randint(15, 45),
                cuts_in_ms=rng.uniform(800, 4000) if index and rng.random() < .15 else None,
                tool=tool, tool_ms=rng.uniform(*TOOLS[tool]) if tool else 0)


def _length_ms(turns):
    return sum(t.pause_ms + t.speech_ms + t.tool_ms + t.reply_tokens / REPLY_TOKENS_PER_SECOND * 1000 for t in turns)


def generate(seed=7, calls=20, live=6, turns=(4, 7), record_words=(900, 2000)) -> list[Call]:
    """live: roughly how many calls overlap. New calls arrive at random, however slow the engine is."""
    rng, made = random.Random(seed), []
    for i in range(calls):
        count = rng.randint(*turns)
        switch = rng.randint(1, count - 1) if rng.random() < .25 else count  # from here on they speak Hindi
        words, record = rng.randint(*record_words), []
        while sum(len(line.split()) for line in record) < words:
            record.append(f"On {rng.randint(1, 28)}/{rng.randint(1, 12)}/{rng.randint(2018, 2026)} the patient "
                          f"{rng.choice(NOTES)} (reference {rng.randint(1000, 9999)}).")
        made.append((f"call-{i + 1:02}", " ".join(record), tuple(_turn(rng, n, n >= switch) for n in range(count))))
    gap = sum(_length_ms(t) for *_, t in made) / calls / live
    start, out = 0.0, []
    for name, record, turns_ in made:
        out.append(Call(name, start, record, turns_))
        start += rng.expovariate(1 / gap)
    return out
