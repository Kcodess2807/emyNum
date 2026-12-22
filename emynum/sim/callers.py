"""Plays one scripted call in real time: speaks, waits, listens, interrupts, hangs up."""
import asyncio

from emynum.harness.session import HungUp, Session
from emynum.sim.workload import PATIENCE_MS, REPLY_TOKENS_PER_SECOND, SYSTEM, Call

# Mistakes real agents make, switched on to prove the audit notices them.
FAULTS = {"clock": "the time at the top of the prompt, updated every turn",
          "language": "the instructions rewritten when the caller changes language"}


async def play(call: Call, engine, trace, fault: str | None = None, patience_ms: float | None = PATIENCE_MS):
    clock, me = trace.clock, Session(call.name, engine, trace, patience_ms)

    async def until(ms):
        await asyncio.sleep(max(0, ms - clock.now()) / 1000 / clock.speed)

    def instructions(turn):
        top = f"The time is {9 + me.turn // 60:02}:{me.turn % 60:02}.\n" if fault == "clock" else ""
        end = "\nAnswer in Hindi." if fault == "language" and turn.lang == "hi" else ""
        return f"{top}{SYSTEM}{end}\n\nWhat we know about this caller: {call.record}"

    await me.prompt.set_system(instructions(call.turns[0]))
    await until(call.start_ms)
    me.emit("call_start")
    audio_start = audio_end = call.start_ms
    try:
        for me.turn, turn in enumerate(call.turns):
            begins = audio_end + turn.pause_ms
            if turn.cuts_in_ms is not None and audio_start + turn.cuts_in_ms < audio_end:
                # ponytail: the reply is always fully written by now, because writing is far faster than speaking.
                # Stopping the engine mid-reply arrives with the live voice loop.
                begins = max(audio_start + turn.cuts_in_ms, clock.now())
                await until(begins)
                await me.interrupted(int((begins - audio_start) / 1000 * REPLY_TOKENS_PER_SECOND))
            await until(begins)
            me.emit("speech_start")
            if fault:
                await me.prompt.set_system(instructions(turn))
            stops = begins + turn.speech_ms
            await until(stops)
            tool_call = 12 if turn.tool else turn.reply_tokens  # asking for a tool is a short reply
            audio_start, reply = await me.ask("user", turn.text, tool_call, stops, lang=turn.lang,
                                              step="tool call" if turn.tool else "reply")
            if turn.tool:
                me.emit("tool_start", tool=turn.tool)
                returns = clock.now() + turn.tool_ms
                await until(returns)
                audio_start, reply = await me.ask("ipython", f'{{"tool": "{turn.tool}", "ok": true, "slots": ["Thu 15:00", '
                                                  '"Thu 17:00"]}', turn.reply_tokens, returns, lang=turn.lang,
                                                  step="after tool")
            audio_end = audio_start + len(reply.tokens) / REPLY_TOKENS_PER_SECOND * 1000
            me.emit("turn_end", playback_remaining_ms=max(0, audio_end - clock.now()))
        await until(audio_end)
    except HungUp:
        pass  # already in the trace
    finally:
        me.emit("call_end")
