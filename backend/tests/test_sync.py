"""Sync merge rules: design doc 6.3-6.6, invariants E2-E5."""
from app.services.hlc import fmt

DEV_A, DEV_B = "devA", "devB"
T0 = 1_780_000_000_000


def c(ms, dev, n=0):
    return fmt(ms, n, dev)


def entry_op(op_id, rid, ms, dev, **over):
    f = {"date": "2026-11-23", "type": "Outgoing", "party": "Corner Fuels", "means": "Gpay",
         "accountId": "acc-alpha", "amountPaise": 121961}
    f.update(over)
    return {"opId": op_id, "entity": "entry", "id": rid, "fields": {k: [v, c(ms, dev)] for k, v in f.items()}}


def body(dev, ops, cursor=0, db_id=None):
    b = {"deviceId": dev, "cursor": cursor, "ops": ops, "schema": 1}
    if db_id:
        b["dbId"] = db_id
    return b


def records(svc):
    return {(x["entity"], x["id"]): x["data"] for x in svc.repo.changes_since(0, 10_000)}


def test_create_and_pull(svc):
    r = svc.sync(body(DEV_A, [entry_op("op1", "e1", T0, DEV_A)]))
    assert r["acked"] == ["op1"] and not r["rejected"]
    assert r["changes"][0]["data"]["amountPaise"] == 121961
    r2 = svc.sync(body(DEV_B, [], cursor=0))
    assert [x["id"] for x in r2["changes"]] == ["e1"]
    r3 = svc.sync(body(DEV_B, [], cursor=r2["cursor"]))
    assert r3["changes"] == [] and r3["cursor"] == r2["cursor"]


def test_resend_is_idempotent(svc):
    op = entry_op("op1", "e1", T0, DEV_A)
    svc.sync(body(DEV_A, [op]))
    seq = svc.repo.max_seq()
    r = svc.sync(body(DEV_A, [op]))
    assert r["acked"] == ["op1"] and svc.repo.max_seq() == seq


def test_per_field_merge_keeps_both_fields(svc):
    svc.sync(body(DEV_A, [entry_op("op1", "e1", T0, DEV_A)]))
    cur = svc.repo.max_seq()
    a = {"opId": "a2", "entity": "entry", "id": "e1", "fields": {"comments": ["from A", c(T0 + 10, DEV_A)]}}
    b = {"opId": "b2", "entity": "entry", "id": "e1", "fields": {"means": ["Cash", c(T0 + 5, DEV_B)]}}
    svc.sync(body(DEV_A, [a], cursor=cur))
    svc.sync(body(DEV_B, [b], cursor=cur))
    d = records(svc)[("entry", "e1")]
    assert d["comments"] == "from A" and d["means"] == "Cash"
    assert svc.repo.open_conflicts() == []


def test_same_field_later_wins_and_loser_is_logged(svc):
    svc.sync(body(DEV_A, [entry_op("op1", "e1", T0, DEV_A)]))
    cur = svc.repo.max_seq()
    later = {"opId": "a2", "entity": "entry", "id": "e1", "fields": {"comments": ["laptop", c(T0 + 100, DEV_A)]}}
    older = {"opId": "b2", "entity": "entry", "id": "e1", "fields": {"comments": ["phone", c(T0 + 50, DEV_B)]}}
    svc.sync(body(DEV_A, [later], cursor=cur))
    r = svc.sync(body(DEV_B, [older], cursor=cur))
    assert r["conflicts"] == 1
    assert records(svc)[("entry", "e1")]["comments"] == "laptop"
    (conf,) = svc.repo.open_conflicts()
    assert conf["keptValue"] == "laptop" and conf["replacedValue"] == "phone"


def test_later_offline_edit_wins_and_replaced_value_is_logged(svc):
    svc.sync(body(DEV_A, [entry_op("op1", "e1", T0, DEV_A)]))
    cur = svc.repo.max_seq()
    svc.sync(body(DEV_A, [{"opId": "a2", "entity": "entry", "id": "e1",
                           "fields": {"comments": ["laptop", c(T0 + 50, DEV_A)]}}], cursor=cur))
    svc.sync(body(DEV_B, [{"opId": "b2", "entity": "entry", "id": "e1",
                           "fields": {"comments": ["phone", c(T0 + 100, DEV_B)]}}], cursor=cur))
    assert records(svc)[("entry", "e1")]["comments"] == "phone"
    (conf,) = svc.repo.open_conflicts()
    assert conf["replacedValue"] == "laptop"


def test_seen_change_is_not_a_conflict(svc):
    svc.sync(body(DEV_A, [entry_op("op1", "e1", T0, DEV_A)]))
    r = svc.sync(body(DEV_B, [], cursor=0))
    svc.sync(body(DEV_B, [{"opId": "b2", "entity": "entry", "id": "e1",
                           "fields": {"means": ["Cash", c(T0 + 100, DEV_B)]}}], cursor=r["cursor"]))
    assert svc.repo.open_conflicts() == []


def test_delete_is_a_tombstone(svc):
    svc.sync(body(DEV_A, [entry_op("op1", "e1", T0, DEV_A)]))
    svc.sync(body(DEV_A, [{"opId": "d", "entity": "entry", "id": "e1",
                           "fields": {"deletedAt": ["2026-11-27T10:00:00Z", c(T0 + 10, DEV_A)]}}]))
    r = svc.sync(body(DEV_B, []))
    assert r["changes"][0]["data"]["deletedAt"] and r["changes"][0]["data"]["amountPaise"] == 121961


def test_invalid_ops_are_rejected_not_applied(svc):
    bad_amount = entry_op("op1", "e1", T0, DEV_A, amountPaise=0)
    transfer_with_cat = entry_op("op2", "e2", T0, DEV_A, type="Internal Transfer", toAccountId="acc-beta",
                                 categoryId="cat-travel")
    same_accounts = entry_op("op3", "e3", T0, DEV_A, type="Internal Transfer", toAccountId="acc-alpha")
    unknown = {"opId": "op5", "entity": "nope", "id": "x", "fields": {"a": [1, c(T0, DEV_A)]}}
    r = svc.sync(body(DEV_A, [bad_amount, transfer_with_cat, same_accounts, unknown]))
    assert r["acked"] == [] and len(r["rejected"]) == 4
    assert svc.repo.max_seq() == 0
    assert "category" in r["rejected"][1]["error"]


def test_transfer_without_category_is_accepted(svc):
    r = svc.sync(body(DEV_A, [entry_op("op1", "e1", T0, DEV_A, type="Internal Transfer", toAccountId="acc-beta")]))
    assert r["acked"] == ["op1"]


def test_future_clock_is_clamped(svc):
    now = T0
    far = {"opId": "f", "entity": "entry", "id": "e1",
           "fields": {k: [v, c(now + 10 * 86_400_000, DEV_A)] for k, v in entry_op("x", "e1", 0, DEV_A)["fields"].items()
                      for v in [v[0]]}}
    svc.apply_ops([far], DEV_A, 0, now_ms=now)
    _, clocks = svc.repo.get_record(svc.repo.read(), "entry", "e1")
    assert clocks["amountPaise"][0] == fmt(now + 60_000, 0, DEV_A)
    # a normal later edit from another device still wins against the clamped stamp
    svc.apply_ops([{"opId": "g", "entity": "entry", "id": "e1",
                    "fields": {"means": ["Cash", c(now + 120_000, DEV_B)]}}], DEV_B, 99, now_ms=now + 120_000)
    assert records(svc)[("entry", "e1")]["means"] == "Cash"


def test_pull_is_paged_and_cursor_never_skips(svc, monkeypatch):
    import app.services.sync_service as s
    monkeypatch.setattr(s, "PULL_LIMIT", 7)
    ops = [entry_op(f"op{i}", f"e{i}", T0 + i, DEV_A) for i in range(20)]
    svc.sync(body(DEV_A, ops))
    seen, cursor = set(), 0
    while True:
        r = svc.sync(body(DEV_B, [], cursor=cursor))
        seen |= {x["id"] for x in r["changes"]}
        cursor = r["cursor"]
        if not r["hasMore"]:
            break
    assert seen == {f"e{i}" for i in range(20)}


def test_db_id_change_resets_client(svc):
    svc.sync(body(DEV_A, [entry_op("op1", "e1", T0, DEV_A)]))
    r = svc.sync(body(DEV_B, [], cursor=500, db_id="some-old-server"))
    assert r["reset"] is True and [x["id"] for x in r["changes"]] == ["e1"]


def test_old_offline_queue_after_long_absence(svc):
    """A device that was offline 'for two years' pushes its queue in batches and gets everything."""
    other = [entry_op(f"o{i}", f"other{i}", T0 + i, DEV_A) for i in range(300)]
    for i in range(0, 300, 100):
        svc.sync(body(DEV_A, other[i:i + 100]))
    queue = [entry_op(f"q{i}", f"mine{i}", T0 - 63_000_000_000 + i, DEV_B) for i in range(1200)]
    cursor = 0
    for i in range(0, len(queue), 500):
        r = svc.sync(body(DEV_B, queue[i:i + 500], cursor=cursor))
        assert len(r["acked"]) == len(queue[i:i + 500])
    ids = set()
    cursor = 0
    while True:
        r = svc.sync(body(DEV_B, [], cursor=cursor))
        ids |= {x["id"] for x in r["changes"]}
        cursor = r["cursor"]
        if not r["hasMore"]:
            break
    assert len(ids) == 1500


def test_partial_edit_before_create_is_kept_and_converges(svc):
    """Out-of-order delivery: an edit for an entry the server has not seen yet is stored, not rejected."""
    edit = {"opId": "e", "entity": "entry", "id": "e1", "fields": {"comments": ["x", c(T0 + 5, DEV_B)]}}
    svc.sync(body(DEV_B, [edit]))
    svc.sync(body(DEV_A, [entry_op("op1", "e1", T0, DEV_A)]))
    d = records(svc)[("entry", "e1")]
    assert d["comments"] == "x" and d["amountPaise"] == 121961


def test_every_entity_accepts_created_at(svc):
    """The client stamps createdAt on every new record (regression: tags/expected were refused)."""
    from app.domain.entities import ENTITIES
    stamp = c(T0, DEV_A)
    samples = {
        "tag": {"name": "Trip"}, "entryTag": {"entryId": "e", "tagId": "t", "present": True},
        "account": {"name": "Gamma Bank"}, "means": {"name": "Cash"}, "category": {"name": "X", "kind": "spend"},
        "monthNote": {"text": "n"}, "expected": {"direction": "in", "party": "A", "amountPaise": 1},
        "expectedTag": {"expectedId": "x", "tagId": "t", "present": True},
        "settlement": {"expectedId": "x", "entryId": "e", "amountPaise": 1}, "notifState": {"readAt": "t"},
        "setting": {"value": {}},
        "entry": {"date": "2026-11-01", "type": "Outgoing", "accountId": "a", "amountPaise": 1},
    }
    assert set(samples) == set(ENTITIES)
    ops = [{"opId": f"o-{k}", "entity": k, "id": "2026-11" if k == "monthNote" else f"id-{k}",
            "fields": {f: [v, stamp] for f, v in {**d, "createdAt": "2026-11-28T10:00:00.000Z"}.items()}}
           for k, d in samples.items()]
    r = svc.sync(body(DEV_A, ops))
    assert r["rejected"] == [] and len(r["acked"]) == len(samples)
