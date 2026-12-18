"""Expected answers manually specified independently of the investigation implementation."""

from .engine import CASES

SUITE = [
    [CASES[0][1], CASES[0][2], "Database pool exhaustion", ["E4", "E5"]],
    [CASES[1][1], CASES[1][2], "Certificate expiry", ["E3"]],
    [CASES[2][1], CASES[2][2], "Consumer backlog", ["E2", "E3"]],
    [CASES[3][1], CASES[3][2], "Unresolved", []],
    [
        "Audio transcoder",
        "12:07 ERROR OOMKilled\n12:06 INFO Worker started",
        "Memory exhaustion",
        ["E1"],
    ],
    [
        "Map tiles",
        "WARN HTTP 429\nERROR Too many requests",
        "Upstream throttling",
        ["E1", "E2"],
    ],
    [
        "Asset tracker",
        "INFO Query started\n\nERROR NXDOMAIN on service lookup",
        "Name resolution failure",
        ["E3"],
    ],
    ["Negated timeout", "WARN No pool timeout observed", "Unresolved", []],
    ["Healthy recovery", "INFO Certificate expired alert resolved", "Unresolved", []],
    ["Conflicting symptoms", "ERROR ENOTFOUND\nERROR Heap exhausted", "Unresolved", []],
    ["Misleading identifier", "INFO User 14290 logged in", "Unresolved", []],
    [
        "Load test",
        "INFO Memory pressure test\nWARN Test only, out of memory",
        "Unresolved",
        [],
    ],
]
