"""Derive a native review predicate from trusted input manifest and observed provider artifacts.

No signing, GitHub requests, publishing or model calls. The trusted workflow must independently authenticate
the origin of artifacts and the exact approved subject before this host validator, and the future signer
must sign only this validated predicate. Reuses the existing CI review schema and Rattle's verdict rule.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import re
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent.parent


def _publisher():
    spec = importlib.util.spec_from_file_location(
        "native_review_publisher", HERE / ".github/claude-review/publish.py"
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _require(condition: bool) -> None:
    if not condition:
        raise ValueError("NATIVE_REVIEW_EVIDENCE_INVALID")


def _sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _digest(value: Any) -> bool:
    return isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value) is not None


def _model(value: Any) -> bool:
    return (
        isinstance(value, str)
        and re.fullmatch(r"[a-z0-9][a-z0-9._:-]{0,127}", value) is not None
    )


def _count(value: Any) -> bool:
    return type(value) is int and 0 <= value <= 2**53 - 1


def _object(value: Any, keys: str) -> bool:
    return isinstance(value, dict) and set(value) == set(keys.split())


def _unique(pairs):
    result = {}
    for key, value in pairs:
        _require(key not in result)
        result[key] = value
    return result


def predicate_for(subject: dict, pieces: list[dict]) -> dict:
    """No valid approval if any input part, identity, native terminal or raw answer is absent/mismatched."""
    _require(
        _object(
            subject,
            "repository pull_request head_sha run_id run_attempt provider policy_sha256 input_whole builder_provider builder_model parts",
        )
    )
    _require(
        subject["provider"] == "openai" and subject["builder_provider"] == "openai"
    )
    _require(
        isinstance(subject["repository"], str)
        and re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", subject["repository"])
        is not None
    )
    _require(
        isinstance(subject["head_sha"], str)
        and re.fullmatch(r"[a-f0-9]{40}", subject["head_sha"]) is not None
    )
    _require(
        all(
            _count(subject[key]) and subject[key] > 0
            for key in ("pull_request", "run_id", "run_attempt")
        )
    )
    _require(
        type(subject["input_whole"]) is bool
        and _digest(subject["policy_sha256"])
        and _model(subject["builder_model"])
    )
    expected = subject["parts"]
    _require(
        isinstance(expected, list)
        and isinstance(pieces, list)
        and 1 <= len(expected) <= 256
        and len(expected) == len(pieces)
    )
    publisher = _publisher()
    seen: set[str] = set()
    evidence = []
    reviewed = []
    for index, (part, piece) in enumerate(zip(expected, pieces), start=1):
        _require(_object(part, "part input_sha256 model"))
        _require(
            type(part["part"]) is int
            and part["part"] == index
            and _digest(part["input_sha256"])
            and _model(part["model"])
            and part["model"] != subject["builder_model"]
        )
        _require(
            _object(
                piece,
                "part input_sha256 provider model session_id terminal output_sha256 native_receipt_sha256 output native_receipt",
            )
        )
        _require(
            piece["provider"] == subject["provider"]
            and type(piece["part"]) is int
            and piece["part"] == index
            and piece["input_sha256"] == part["input_sha256"]
            and piece["model"] == part["model"]
        )
        session = piece["session_id"]
        _require(
            isinstance(session, str)
            and re.fullmatch(r"resp_[A-Za-z0-9_-]{1,200}", session) is not None
            and session not in seen
        )
        seen.add(session)
        raw = piece["output"]
        receipt = piece["native_receipt"]
        _require(
            isinstance(raw, str)
            and 0 < len(raw.encode("utf-8")) <= 1024 * 1024
            and _sha(raw) == piece["output_sha256"]
        )
        _require(
            _object(receipt, "model request terminal inputTokens outputTokens")
            and receipt["model"] == piece["model"]
            and type(receipt["request"]) is int
            and receipt["request"] == 1
            and receipt["terminal"] == piece["terminal"] == "completed"
        )
        _require(
            all(
                receipt[key] is None or _count(receipt[key])
                for key in ("inputTokens", "outputTokens")
            )
        )
        _require(
            _sha(json.dumps(receipt, separators=(",", ":"), ensure_ascii=False))
            == piece["native_receipt_sha256"]
        )
        # Duplicate JSON keys cannot choose a different verdict for a second parser.
        json.loads(raw, object_pairs_hook=_unique)
        parsed = publisher.parse(raw)
        reviewed.append(publisher.Part(parsed, []))
        evidence.append(
            {
                key: piece[key]
                for key in (
                    "part",
                    "input_sha256",
                    "model",
                    "session_id",
                    "terminal",
                    "output_sha256",
                    "native_receipt_sha256",
                )
            }
            | {
                "verdict": parsed["verdict"],
                "blocker": len(parsed["blockers"]),
                "note": len(parsed["notes"]),
            }
        )
    aggregate = publisher.merged(reviewed)
    verdict = publisher.verdict_of(
        aggregate,
        {
            "INPUT_COMPLETE": "true" if subject["input_whole"] else "false",
            "INPUT_CUT": "" if subject["input_whole"] else "input incomplete",
        },
    )
    _require(verdict in ("approve", "block"))
    return dict(
        subject,
        evidence=evidence,
        verdict=verdict,
        severity={
            "blocker": len(aggregate["blockers"]),
            "note": len(aggregate["notes"]),
        },
    )
