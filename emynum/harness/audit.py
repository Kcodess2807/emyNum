"""Did we break our own cache? A changed prompt looks just like a memory problem unless you check."""


def first_change(before: list[int], after: list[int], cut_at: int | None = None) -> int | None:
    """Position of the first token that differs from what the engine has already read, or None.

    before: the last prompt plus the reply to it. after: the prompt about to be sent.
    cut_at: where an interruption cut the history. A change from there on is expected.
    """
    known = before if cut_at is None else before[:cut_at]
    if after[:len(known)] == known:
        return None
    for i, token in enumerate(known):
        if i >= len(after) or after[i] != token:
            return i
