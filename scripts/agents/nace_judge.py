"""Fast bulk judging on Nace Drex for free-tier accounts (120 requests/min, ~8 in flight).

Usage from an omp eval cell (Python):
    %load "scripts/agents/nace_judge.py"
    answers, stats = await judge_packed(items, questions, intent="...")

items:     {key: state}  (state is text or JSON for one item)
questions: {qid: question} in omp judge or Drex form. type "bool" is sent as Drex "noul";
           choice criteria is {label: description|None}; score criteria is a list of level labels.
Returns answers {key: {qid: drex_answer}} (noul answers also get a "bool" field, as omp's judge
returns) and a stats dict.

How it is fast: Drex limits requests, not items. Items are packed `pack` to a request, each
packed question carrying its own item. Items whose packed answer is unsure (largest probability
below `threshold` on any question) are re-asked one per request, which is the quality reference.
Measured on 512 labeled items: read-and-check judgments needed 15-96x fewer requests with no
change in answers; computation (e.g. checking a sum) degrades when packed and is caught by the
re-ask. Set pack=1 to judge every item on its own.
"""
import asyncio, json, random, re, time
from pathlib import Path

import httpx

_LIMIT_BODY = 3_500_000          # bytes; Drex refuses bodies over 4,194,304
_LIMIT_TOKENS = 200_000          # rough estimate (chars/4); Drex Max limit is 262,144
_LIMIT_QUESTIONS = 512


def _credentials():
    cfg = Path.home() / ".nace" / "config.toml"
    text = cfg.read_text(encoding="utf-8") if cfg.exists() else ""
    key = re.search(r'api_key\s*=\s*"([^"]+)"', text)
    base = re.search(r'base_url\s*=\s*"([^"]+)"', text)
    import os
    key = os.environ.get("NACE_API_KEY") or (key and key.group(1))
    if not key:
        raise RuntimeError("No Nace key: run `nace login` or set NACE_API_KEY")
    return key, (os.environ.get("NACE_BASE_URL") or (base and base.group(1)) or "https://console.nace.ai").rstrip("/")


def _to_drex(q):
    q = dict(q)
    if q.get("type") == "bool":
        q["type"] = "noul"
    return q


def _certainty(a):
    if a.get("type") == "noul":
        return max(a["noul"], 1 - a["noul"])
    return max(a.get("probabilities", {}).values(), default=0.0)


def _state_text(s):
    return s if isinstance(s, str) else json.dumps(s, ensure_ascii=False)


class _Limiter:
    def __init__(self, rpm, inflight):
        self.rpm, self.sem, self.times, self.lock = rpm, asyncio.Semaphore(inflight), [], asyncio.Lock()

    async def slot(self):
        while True:
            async with self.lock:
                now = time.time()
                self.times = [t for t in self.times if now - t < 60]
                if len(self.times) < self.rpm:
                    self.times.append(now)
                    return
                wait = 60.05 - (now - self.times[0])
            await asyncio.sleep(wait)


_LIMITERS = {}   # one per (rpm, inflight), shared by every call in this process


async def judge_packed(items, questions, *, intent="", pack=32, threshold=0.95, context=None,
                       model="drex-max-v2", rpm=110, inflight=6, max_attempts=8, log=print):
    key, base = _credentials()
    qs = {qid: _to_drex(q) for qid, q in questions.items()}
    all_items = {str(k): v for k, v in (items.items() if isinstance(items, dict) else enumerate(items))}
    first_of, items = {}, {}          # identical states are judged once
    for k, v in all_items.items():
        first_of.setdefault(_state_text(v), k)
        if first_of[_state_text(v)] == k:
            items[k] = v
    lim = _LIMITERS.setdefault((rpm, inflight), _Limiter(rpm, inflight))
    stats = {"items": len(all_items), "unique": len(items), "requests": 0, "packed_requests": 0, "reasked": 0, "split": 0,
             "input_tokens": 0, "cost_usd": 0.0, "retries_429": 0, "refusals": {}, "failed": {},
             "packed_answers": {}}
    t0 = time.time()

    async with httpx.AsyncClient(base_url=base, headers={"Authorization": f"Bearer {key}"}, timeout=120) as client:

        async def post(state, questions_):
            body = {"model": model, "state": state, "questions": questions_}
            for attempt in range(max_attempts):
                async with lim.sem:
                    await lim.slot()
                    try:
                        r = await client.post("/v1/systemone", json=body)
                    except httpx.HTTPError as e:
                        err = f"network: {e}"
                        await asyncio.sleep(min(30, 2 ** attempt))
                        continue
                stats["requests"] += 1
                if r.status_code == 200:
                    data = r.json()
                    usage = data.get("usage") or {}
                    stats["input_tokens"] += usage.get("input_tokens", 0)
                    stats["cost_usd"] += data.get("cost_usd") or 0.0
                    return data["answers"], None
                err = f"{r.status_code}: {r.text[:300]}"
                if r.status_code in (429, 529) or r.status_code >= 500:
                    stats["retries_429"] += r.status_code == 429
                    try:
                        reason = f"{r.status_code} {r.json()['error']['message']}"
                    except Exception:
                        reason = f"{r.status_code} {r.text[:80]}"
                    stats["refusals"][reason] = stats["refusals"].get(reason, 0) + 1
                    await asyncio.sleep(max(1.0, int(r.headers.get("retry-after-ms") or 1000) / 1000))
                    continue
                return None, err          # 4xx other than 429: not retryable
            return None, err

        def packed(chunk):
            shared = context if context is not None else "Each question is about the item quoted in it. Judge each item on its own; the items are unrelated."
            pq = {}
            for k in chunk:
                for qid, q in qs.items():
                    pq[f"{k}::{qid}"] = {**q, "instructions": f"{q['instructions']}\n\nItem {k}:\n{_state_text(items[k])}"}
            return shared, pq

        def fits(chunk):
            state, pq = packed(chunk)
            size = len(json.dumps({"state": state, "questions": pq}, ensure_ascii=False).encode())
            return len(pq) <= _LIMIT_QUESTIONS and size <= _LIMIT_BODY and size / 4 <= _LIMIT_TOKENS

        def chunks_of(keys):
            out, cur = [], []
            per = max(1, min(pack, _LIMIT_QUESTIONS // max(1, len(qs))))
            for k in keys:
                if cur and (len(cur) >= per or not fits(cur + [k])):
                    out.append(cur); cur = []
                cur.append(k)
            if cur:
                out.append(cur)
            return out

        answers, reask = {}, []

        async def run_pack(chunk):
            if len(chunk) == 1:
                reask.append(chunk[0]); return
            state, pq = packed(chunk)
            got, err = await post(state, pq)
            stats["packed_requests"] += 1
            if got is None:
                if err.startswith("422") and len(chunk) > 1:   # too long: split and retry
                    stats["split"] += 1
                    half = len(chunk) // 2
                    await asyncio.gather(run_pack(chunk[:half]), run_pack(chunk[half:]))
                else:
                    reask.extend(chunk)
                return
            for k in chunk:
                a = {qid: got.get(f"{k}::{qid}") for qid in qs}
                stats["packed_answers"][k] = a
                if any(v is None for v in a.values()) or min(_certainty(v) for v in a.values()) < threshold:
                    reask.append(k)
                else:
                    answers[k] = a

        async def run_single(k):
            got, err = await post(items[k], qs)
            if got is None:
                stats["failed"][k] = err
            else:
                answers[k] = got

        keys = list(items)
        if pack > 1:
            await asyncio.gather(*[run_pack(c) for c in chunks_of(keys)])
        else:
            reask = keys
        stats["reasked"] = len(reask) if pack > 1 else 0
        await asyncio.gather(*[run_single(k) for k in reask])

    for a in answers.values():
        for v in a.values():
            if v.get("type") == "noul":
                v["bool"] = v["noul"]
    for k, v in all_items.items():    # fan answers out to duplicates
        src = first_of[_state_text(v)]
        if k != src and src in answers:
            answers[k] = answers[src]
        elif k != src and src in stats["failed"]:
            stats["failed"][k] = stats["failed"][src]
    stats["elapsed_s"] = round(time.time() - t0, 1)
    stats["cost_usd"] = round(stats["cost_usd"], 6)
    if log:
        log(f"judge_packed {intent!r}: {len(answers)}/{len(all_items)} answered ({len(items)} unique), {len(stats['failed'])} failed, "
            f"{stats['requests']} requests ({stats['packed_requests']} packed, {stats['reasked']} items re-asked alone), "
            f"{stats['retries_429']} 429 retries, {stats['elapsed_s']}s")
    return answers, stats
