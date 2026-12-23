from emynum.bench.turn_end import clean, pauses, score
from emynum.voice.turn_end import wait_ms


def said(start, text, word_ms=300):
    """Words spoken without a break, as (start, end, word)."""
    return [(start + i * word_ms, start + (i + 1) * word_ms, w) for i, w in enumerate(text.split())]


def test_transcript_marks_become_plain_words():
    assert [clean(w) for w in ["them_1", "[laughter-yeah]", "an[y]-", "um-hum", "[silence]", "[noise]"]] == \
        ["them", "yeah", "an", "um-hum", "", ""]


def test_a_pause_the_speaker_breaks_themselves_is_not_the_end():
    me = said(0, "can i come on") + said(2000, "thursday")
    assert pauses(me, []) == [("can i come on", 800, False)]


def test_a_pause_the_other_side_answers_is_the_end():
    me = said(0, "are you open today") + said(9000, "great thanks")
    assert pauses(me, said(1500, "we are open until six")) == [("are you open today", 300, True)]


def test_a_listening_noise_does_not_count_as_an_answer():
    me = said(0, "so i was thinking") + said(4000, "maybe friday")
    assert pauses(me, said(1500, "uh-huh")) == []


def test_pauses_while_the_other_side_is_talking_are_ignored():
    me = said(0, "so i was thinking") + said(4000, "maybe friday")
    assert pauses(me, said(1000, "well we could also do it on friday")) == []


def test_score_counts_interruptions_and_the_delay_at_real_ends():
    found = [("a", 500, False), ("b", 900, False), ("c", 200, True)]
    cut, delay = score(found, lambda text: 600)
    assert (cut, delay) == (.5, 600)


def test_we_wait_longer_after_an_unfinished_sentence():
    for unfinished in ["I would like to move it to", "मुझे गुरुवार को", "it's for my son and", "I need, um..."]:
        assert wait_ms(unfinished) > wait_ms("I would like to come on Thursday")


def test_nothing_heard_yet_is_treated_as_unfinished():
    assert wait_ms("") == wait_ms("and")
