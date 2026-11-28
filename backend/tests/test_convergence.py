"""Property test (E3): random edits from 3 devices, delivered in random order with duplicates, converge."""
import random

from hypothesis import given, settings
from hypothesis import strategies as st

from app.dao.sqlite_repo import Repo
from app.services.hlc import fmt
from app.services.sync_service import SyncService

FIELDS = {"comments": st.text(max_size=5), "means": st.sampled_from(["Gpay", "Cash", "BHIM"]),
          "amountPaise": st.integers(1, 10_000)}
BASE = {"date": "2026-11-01", "type": "Outgoing", "accountId": "acc-alpha", "amountPaise": 100}

edit = st.tuples(st.sampled_from(["d1", "d2", "d3"]), st.sampled_from(["e1", "e2"]),
                 st.sampled_from(sorted(FIELDS)), st.integers(0, 50)).flatmap(
    lambda t: FIELDS[t[2]].map(lambda v: (*t, v)))


def run(ops, order_seed, tmp):
    svc = SyncService(Repo(tmp))
    rng = random.Random(order_seed)
    delivery = ops + rng.sample(ops, k=len(ops) // 2)  # duplicates
    rng.shuffle(delivery)
    for op in delivery:
        svc.sync({"deviceId": op["dev"], "cursor": 0, "ops": [op["op"]], "schema": 1})
    return {(x["entity"], x["id"]): x["data"] for x in svc.repo.changes_since(0, 10_000)}


@settings(max_examples=60, deadline=None)
@given(st.lists(edit, min_size=1, max_size=25), st.integers(0, 2**31), st.integers(0, 2**31))
def test_converges(tmp_path_factory, edits, s1, s2):
    ops = []
    for e in ("e1", "e2"):
        ops.append({"dev": "d1", "op": {"opId": f"base-{e}", "entity": "entry", "id": e,
                                         "fields": {k: [v, fmt(1, 0, "d1")] for k, v in BASE.items()}}})
    for i, (dev, eid, field, t, val) in enumerate(edits):
        ops.append({"dev": dev, "op": {"opId": f"op{i}", "entity": "entry", "id": eid,
                                        "fields": {field: [val, fmt(10 + t, i, dev)]}}})
    a = run(ops, s1, tmp_path_factory.mktemp("a") / "a.db")
    b = run(ops, s2, tmp_path_factory.mktemp("b") / "b.db")
    assert a == b
