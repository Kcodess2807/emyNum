"""One call's prompt, kept as tokens. It only grows at the end, except when an interruption cuts unheard words."""


class Prompt:
    def __init__(self, tokenize):
        self._tokenize = tokenize
        self._system: list[int] = []
        self._history: list[int] = []
        self._last_reply: tuple[int, int] | None = None  # where the last reply sits in _history

    @property
    def tokens(self) -> list[int]:
        return self._system + self._history

    async def set_system(self, text: str):
        """Calling this twice changes the start of the prompt, so everything cached after it is lost."""
        self._system = await self._tokenize(
            f"<|begin_of_text|><|start_header_id|>system<|end_header_id|>\n\n{text}<|eot_id|>")

    async def add(self, role: str, text: str):
        """role: 'user' for the caller, 'ipython' for a tool result (Llama 3's name for it)."""
        self._history += await self._tokenize(
            f"<|start_header_id|>{role}<|end_header_id|>\n\n{text}<|eot_id|>"
            "<|start_header_id|>assistant<|end_header_id|>\n\n")

    async def add_reply(self, tokens: list[int]):
        """Takes the engine's own tokens. Turning text back into tokens could differ and break the cache."""
        start = len(self._history)
        self._last_reply = (start, start + len(tokens))
        self._history += tokens + await self._tokenize("<|eot_id|>")

    async def cut_reply(self, heard: int) -> int | None:
        """Forget what the caller never heard. Returns the position of the cut in the whole prompt, if any."""
        start, end = self._last_reply
        if heard >= end - start:
            return None
        self._history = self._history[:start + heard] + await self._tokenize("<|eot_id|>")
        return len(self._system) + start + heard
