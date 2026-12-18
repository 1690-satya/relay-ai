from relay.evaluation import SUITE
import json
from relay.engine import CASES, ROLES, BOOKS, pipeline

sample = list(pipeline(dict(service=CASES[0][1], logs=CASES[0][2]), graph=False))[-1][
    "result"
]
for step in sample["trace"]:
    step.pop("ms", None)
with open("app/data.json", "w") as out:
    json.dump(
        dict(
            suite=SUITE,
            cases=CASES,
            roles=ROLES,
            books=BOOKS,
            sample=sample,
        ),
        out,
    )
