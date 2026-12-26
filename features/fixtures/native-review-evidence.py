import copy, hashlib, importlib.util, json, sys
from pathlib import Path

path = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("evidence", path)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
sha = lambda s: hashlib.sha256(s.encode()).hexdigest()
subject = dict(
    repository="o/r",
    pull_request=7,
    head_sha="a" * 40,
    run_id=12,
    run_attempt=1,
    provider="openai",
    policy_sha256="b" * 64,
    input_whole=True,
    builder_provider="openai",
    builder_model="fixture-builder",
    parts=[dict(part=1, input_sha256="c" * 64, model="fixture-reviewer")],
)
raw = json.dumps(
    dict(verdict="approve", summary="fixture", blockers=[], notes=[]),
    separators=(",", ":"),
)
receipt = dict(
    model="fixture-reviewer",
    request=1,
    terminal="completed",
    inputTokens=4,
    outputTokens=2,
)
part = dict(
    part=1,
    input_sha256="c" * 64,
    provider="openai",
    model="fixture-reviewer",
    session_id="resp_fixture_1",
    terminal="completed",
    output_sha256=sha(raw),
    native_receipt_sha256=sha(json.dumps(receipt, separators=(",", ":"))),
    output=raw,
    native_receipt=receipt,
)


def mutate(case, s, p):
    if case == "wrong model":
        p["model"] = "wrong"
    if case == "wrong input":
        p["input_sha256"] = "d" * 64
    if case == "wrong provider":
        p["provider"] = "google"
    if case == "wrong receipt":
        p["native_receipt"]["inputTokens"] = 5
    if case == "incomplete":
        p["terminal"] = "incomplete"
    if case == "missing session":
        p["session_id"] = ""
    if case == "wrong output digest":
        p["output"] = "{}"
    if case == "duplicate key":
        p["output"] = (
            '{"verdict":"approve","verdict":"block","summary":"fixture","blockers":[],"notes":[]}'
        )
        p["output_sha256"] = sha(p["output"])
    if case == "wrong schema":
        p["output"] = '{"verdict":"approve"}'
        p["output_sha256"] = sha(p["output"])
    if case == "same builder":
        s["builder_model"] = "fixture-reviewer"
    if case == "cut":
        s["input_whole"] = False
    if case == "blocker":
        p["output"] = json.dumps(
            dict(
                verdict="approve",
                summary="fixture",
                blockers=[dict(file="a.ts", line=1, title="bug", description="impact")],
                notes=[],
            ),
            separators=(",", ":"),
        )
        p["output_sha256"] = sha(p["output"])
    if case == "explicit block":
        p["output"] = raw.replace("approve", "block")
        p["output_sha256"] = sha(p["output"])


cases = [
    "ok",
    "cut",
    "blocker",
    "explicit block",
    "wrong model",
    "wrong input",
    "wrong provider",
    "wrong receipt",
    "incomplete",
    "missing session",
    "wrong output digest",
    "duplicate key",
    "wrong schema",
    "same builder",
    "missing part",
]
for case in [sys.argv[2]] if len(sys.argv) > 2 else cases:
    s, p = copy.deepcopy(subject), copy.deepcopy(part)
    mutate(case, s, p)
    try:
        result = mod.predicate_for(s, [] if case == "missing part" else [p])
        assert case in ("ok", "cut", "blocker", "explicit block"), case
        assert result["verdict"] == ("approve" if case == "ok" else "block"), (
            case,
            result,
        )
    except Exception as e:
        assert isinstance(e, ValueError) or type(e).__name__ == "Refused", repr(e)
        assert case not in ("ok", "cut", "blocker", "explicit block"), (case, e)
    print(case, "OK")
print("validated")
