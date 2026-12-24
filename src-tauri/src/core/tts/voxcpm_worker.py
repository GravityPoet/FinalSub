"""驱动用户本机的 VoxCPM2：从标准输入逐行收 JSON 请求，念完存成 WAV，再逐行回 JSON。

FinalSub 用用户自己装好 mlx-audio 的 Python 启动它（python -I -B -u -c），协议和 worker.rs 一致。
不联网，也不改动那个环境；第一句来了才加载模型，最多约占 6 GB 内存，闲下来由 FinalSub 停掉。
"""

import json
import os
import re
import sys
import unicodedata

PROTOCOL = 1
# 模型一步出 0.16 秒声音。它自己决定什么时候收尾，偶尔会收不住，所以按字数封顶，念坏了重来
PATCH_SECONDS = 0.16
ATTEMPTS = 3
PEAK = 0.94
KEPT_MEMORY = 384 * 1024 * 1024


class Unspoken(Exception):
    """能直接给用户看的失败原因"""


def one_line(text):
    """拼回被换行拆开的句子：中文、日文直接相连，其他文字补一个空格。"""

    def tight(char):
        return "\u3000" <= char <= "\u9fff" or "\uff00" <= char <= "\uffef"

    joined = ""
    for line in filter(None, (line.strip() for line in text.splitlines())):
        gap = "" if not joined or (tight(joined[-1]) and tight(line[0])) else " "
        joined += gap + line
    # 开头半角括号里的话会被模型当成“用什么语气念”；整句都在括号里时去掉括号，照常念出来
    whole = re.fullmatch(r"\(([^()]*)\)", joined)
    return whole.group(1).strip() if whole else joined


def weigh(text):
    """一个汉字、假名或数字算一个音，其他文字三个字母算一个。"""
    full = sum(unicodedata.east_asian_width(char) in "WF" or char.isdigit() for char in text)
    return full + (len(text) - full) / 3


class Speaker:
    def __init__(self):
        self.path = None
        self.model = None

    def load(self, path):
        if self.path == path:
            return
        import mlx.core as mx
        from mlx_audio.tts import load

        mx.set_cache_limit(KEPT_MEMORY)
        self.path = self.model = None
        self.model = load(path)
        self.path = path

    def generate(self, text, reference, steps):
        import mlx.core as mx
        import numpy as np

        sounds = weigh(text)
        limit = int(sounds * 6) + 10
        for attempt in range(1, ATTEMPTS + 1):
            result = next(
                self.model.generate(
                    text=text,
                    ref_audio=reference,
                    inference_timesteps=steps,
                    cfg_value=2.0,
                    max_tokens=limit,
                )
            )
            rate = int(result.sample_rate)
            audio = np.asarray(result.audio.astype(mx.float32)).reshape(-1)
            ended = len(audio) < (limit - 0.5) * PATCH_SECONDS * rate
            if not ended or not np.isfinite(audio).all():
                continue
            audio = trimmed(audio, rate)
            # 没人能一秒念十二个字：太短就是漏念了。最后一次还短，多半是一串念不出来的符号
            if len(audio) and (len(audio) / rate > sounds / 12 or attempt == ATTEMPTS):
                return audio * min(1.0, PEAK / float(np.abs(audio).max())), rate
        raise Unspoken("这句话试了几次都没念好，请改短一点或换个说法再试")


def trimmed(audio, rate):
    """裁掉首尾的静音，声音才能和字幕同时开口；中间停得太久的也收短。"""
    import numpy as np

    frame = rate // 100
    frames = audio[: len(audio) // frame * frame].reshape(-1, frame)
    level = np.sqrt((frames**2).mean(axis=1))
    loud = np.flatnonzero(level > max(float(level.max(initial=0.0)) * 0.015, 1e-4))
    if not len(loud):
        return audio[:0]
    # 正常换气不到半秒。模型偶尔会愣上一秒多，整句就得赶着念，所以停顿最多留 0.6 秒
    pieces, start = [], max(0, loud[0] - 8)
    for pause in np.flatnonzero(np.diff(loud) > 60):
        pieces.append(audio[start * frame : (loud[pause] + 30) * frame])
        start = loud[pause + 1] - 30
    # 首尾留一点余地，别切掉“丝”“fish”这类很轻的开头和收尾
    pieces.append(audio[start * frame : (loud[-1] + 13) * frame])
    return np.concatenate(pieces)


def save(audio, rate, path):
    import wave

    import numpy as np

    temporary = path + ".generating"
    with wave.open(temporary, "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(rate)
        file.writeframes((np.asarray(audio) * 32767).astype("<i2").tobytes())
    os.replace(temporary, path)
    return {"output_path": path, "sample_rate": rate, "duration_ms": len(audio) * 1000 // rate}


def synthesize(speaker, request):
    wanted = request["synthesis"]
    text = one_line(wanted["text"])
    if not any(char.isalnum() for char in text):
        # 只有标点或音符，没有能念的字：留一小段空白
        return save([0.0] * 14_400, 48_000, wanted["output_path"])
    speaker.load(request["model_path"])
    steps = 10 if (wanted.get("num_steps") or 0) >= 8 else 6
    audio, rate = speaker.generate(text, wanted["reference_audio_path"], steps)
    return save(audio, rate, wanted["output_path"])


def reason(error):
    if isinstance(error, Unspoken):
        return str(error)
    detail = " ".join(str(error).split())[:300] or type(error).__name__
    if isinstance(error, MemoryError) or "malloc" in detail:
        return "内存不够，VoxCPM2 没能运行。请先关掉几个占内存的应用再试"
    return f"VoxCPM2 没能运行：{detail}"


def main():
    # 模型库会往标准输出打印进度，先把真正的出口留好，其余一律改道标准错误
    out = os.fdopen(os.dup(1), "wb")
    os.dup2(2, 1)
    speaker = Speaker()
    for line in sys.stdin.buffer:
        response = {"protocol_version": PROTOCOL, "request_id": "invalid", "worker_pid": os.getpid()}
        kind = result = error = None
        try:
            request = json.loads(line)
            response["request_id"] = request["request_id"]
            kind = request["type"]
            if request["protocol_version"] != PROTOCOL:
                raise ValueError("协议版本不匹配")
            if kind == "synthesize":
                result = synthesize(speaker, request)
        except Exception as problem:
            error = reason(problem)
        response.update(ok=error is None, result=result, error=error)
        out.write(json.dumps(response, ensure_ascii=False).encode() + b"\n")
        out.flush()
        if kind == "dispose":
            return


if __name__ == "__main__":
    main()
