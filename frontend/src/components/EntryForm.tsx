import { useLiveQuery } from "dexie-react-hooks";
import { useEffect, useMemo, useRef, useState } from "react";
import { db, type Entry, type Link, type Tag } from "../data/db";
import { useAccounts, useAllEntries, useCategories, useExpected, useMeansList, useSettlements, useTags } from "../data/hooks";
import { create, remove, save, setLinks } from "../data/repo";
import { usePartyIndex } from "../data/partyIndex";
import { buildIndex, ghost, norm, suggestParty, type Suggestion } from "../logic/autocomplete";
import { digits, formatMoney, fromMinor, symbol, toMinor, toPaise } from "../logic/currency";
import { dayLabel, today, yesterday } from "../logic/dates";
import { proposeSettlement, view } from "../logic/expected";
import { checkAllocation, computeSplit } from "../logic/split";
import { inr, paiseToInput, parseAmount } from "../logic/money";
import { getRate, lastRate } from "../logic/rates";
import { isActiveFor, liveTag, TAG_COLORS } from "../logic/tags";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { Sheet } from "./Sheet";
import { Check } from "./Select";
import { CurrencyPicker } from "./CurrencyPicker";
import { emptySplit, SplitEditor, type SplitState } from "./SplitEditor";
import { confirmDialog } from "./Dialog";
import { DatePicker } from "./DatePicker";

type T = Entry["type"];
type F = "means" | "accountId" | "categoryId" | "currency";
const TYPES: [T, string][] = [["Outgoing", "Spent"], ["Incoming", "Received"], ["Internal Transfer", "Transfer"]];
interface Line { text: string; amount: string }
export interface Preset { type?: T; party?: string; amountPaise?: number; tagIds?: string[]; settleIds?: string[]; date?: string }
type Saved = (msg: string, undo?: () => void) => void;

export function EntryForm({ entry, preset, onClose, onSaved, docked = false }: { entry?: Entry; preset?: Preset; onClose: () => void; onSaved: Saved; docked?: boolean }) {
  const accounts = useAccounts();
  const meansList = useMeansList();
  const cats = useCategories();
  const all = useAllEntries();
  const tags = useTags(false);
  const expected = useExpected();
  const settlements = useSettlements();
  const entryLinks = useLiveQuery(async (): Promise<Link[] | null> => (entry ? db.entryTag.where("entryId").equals(entry.id).toArray() : []), [entry?.id]);

  const [type, setType] = useState<T>(entry?.type ?? preset?.type ?? "Outgoing");
  const [cur, setCur] = useState(entry?.currency ?? "INR");
  const [amount, setAmount] = useState(() => {
    if (entry?.currency && entry.currency !== "INR" && entry.amountMinor) return fromMinor(entry.amountMinor as number, entry.currency);
    if (entry) return paiseToInput(entry.amountPaise);
    return preset?.amountPaise ? paiseToInput(preset.amountPaise) : "";
  });
  const [typedRate, setTypedRate] = useState<string>(entry?.fxSource === "entry" ? String(entry.fxRate ?? "") : "");
  const [autoRate, setAutoRate] = useState<{ rate: string; source: "tag" | "daily" | "approx"; date?: string } | null>(null);
  const [party, setParty] = useState(entry?.party ?? preset?.party ?? "");
  const [picked, setPicked] = useState<Suggestion | null>(null);
  const [means, setMeans] = useState(entry?.means ?? "");
  const [accountId, setAccountId] = useState(entry?.accountId ?? "");
  const [toAccountId, setToAccountId] = useState(entry?.toAccountId ?? "");
  const [categoryId, setCategoryId] = useState<string | null>(entry?.categoryId ?? null);
  const [date, setDate] = useState(entry?.date ?? preset?.date ?? today());
  const [lines, setLines] = useState<Line[]>(
    entry?.breakdown?.length ? entry.breakdown.map((l) => ({ text: l.text, amount: l.amountPaise != null ? paiseToInput(l.amountPaise) : "" })) : [{ text: "", amount: "" }]);
  const [comments, setComments] = useState(entry?.comments ?? "");
  const [tagIds, setTagIds] = useState<string[] | null>(entry ? null : preset?.tagIds ?? null);
  const [tagOpen, setTagOpen] = useState(false);
  const [tagQ, setTagQ] = useState("");
  const [touched, setTouched] = useState<Set<F>>(new Set(entry ? ["means", "accountId", "categoryId", "currency"] : []));
  const [filledFrom, setFilledFrom] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [focusParty, setFocusParty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [split, setSplit] = useState<SplitState | null>(null);
  const [splitLoaded, setSplitLoaded] = useState(!entry);
  // amounts typed for each expected item this entry settles (rupees as text); null = use the suggestion
  const [settle, setSettle] = useState<Record<string, string> | null>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const isXfer = type === "Internal Transfer";
  const touch = (f: F) => setTouched((s) => new Set(s).add(f));

  useEffect(() => amountRef.current?.focus(), []);
  // initial tags: the entry's own, or the tags active for this date
  useEffect(() => {
    if (tagIds !== null) return;
    if (entry && entryLinks) setTagIds(entryLinks.filter((l) => l.present).map((l) => l.tagId));
    else if (!entry && tags.length) setTagIds(tags.filter((t) => isActiveFor(t, date)).map((t) => t.id));
  }, [entry, entryLinks, tags, tagIds, date]);
  useEffect(() => {
    if (!accountId && accounts.length) setAccountId(accounts[0].id);
  }, [accounts, accountId]);
  useEffect(() => {
    if (isXfer && (!toAccountId || toAccountId === accountId)) {
      const other = accounts.find((a) => a.id !== accountId);
      if (other) setToAccountId(other.id);
    }
  }, [isXfer, accountId, toAccountId, accounts]);

  const selTags = useMemo(() => (tagIds ?? []).map((id) => tags.find((t) => t.id === id)).filter(Boolean) as Tag[], [tagIds, tags]);

  // defaults: what the user set > tag defaults (last selected tag wins) > party memory
  useEffect(() => {
    if (entry) return;
    const fromTag = <K extends F>(k: K) => {
      for (const t of [...selTags].reverse()) {
        const v = t.defaults?.[k];
        if (v) return { v, src: t.name };
      }
      return null;
    };
    const ctx = picked?.ctx;
    const pick = (k: F, partyVal: string | null | undefined) => fromTag(k) ?? (partyVal ? { v: partyVal, src: picked!.label } : null);
    const sources = new Set<string>();
    const apply = (k: F, setter: (v: string) => void, partyVal?: string | null, ok: (v: string) => boolean = () => true) => {
      if (touched.has(k)) return;
      const r = pick(k, partyVal);
      if (r && ok(r.v)) { setter(r.v); sources.add(r.src); }
    };
    apply("means", setMeans, ctx?.means);
    apply("accountId", setAccountId, ctx?.accountId, (v) => accounts.some((a) => a.id === v));
    if (!isXfer) apply("categoryId", (v) => setCategoryId(v), ctx?.categoryId ?? null);
    apply("currency", setCur);
    setFilledFrom(sources.size ? [...sources].join(" and ") : null);
  }, [selTags, picked, touched, accounts, isXfer, entry]);

  // exchange rate: typed > tag fixed rate > reference rate for the date (cached) > last known (approx.)
  useEffect(() => {
    let stop = false;
    if (cur === "INR") { setAutoRate(null); return; }
    const fixed = [...selTags].reverse().find((t) => t.defaults?.currency === cur && t.defaults?.fixedRate)?.defaults?.fixedRate;
    if (fixed) { setAutoRate({ rate: fixed, source: "tag" }); return; }
    void (async () => {
      const r = await getRate(date, cur);
      if (stop) return;
      if (r) return setAutoRate({ rate: r.rate, source: "daily", date: r.date });
      const l = await lastRate(cur);
      if (!stop) setAutoRate(l ? { rate: l.rate, source: "approx", date: l.date } : null);
    })();
    return () => { stop = true; };
  }, [cur, date, selTags]);

  const index = usePartyIndex();
  const meansIndex = useMemo(() => {
    const names = new Map<string, string>();
    [...meansList.map((m) => m.name), ...buildIndex(all, "means").map((s) => s.label)].forEach((n) => names.has(norm(n)) || names.set(norm(n), n));
    return [...names.values()];
  }, [all, meansList]);
  const sugg = focusParty && !picked ? suggestParty(index, party) : [];
  const ghostText = focusParty && !picked ? ghost(party, sugg[0]) : "";
  const catsForType = cats.filter((c) => c.kind === (type === "Incoming" ? "income" : "spend"));
  // every category, most used first (learned from entries in the app), the selected one at the front
  const topCats = useMemo(() => {
    const count = new Map<string, number>();
    all.forEach((e) => e.categoryId && e.type === type && count.set(e.categoryId, (count.get(e.categoryId) ?? 0) + 1));
    const ranked = [...catsForType].sort((a, b) => (count.get(b.id) ?? 0) - (count.get(a.id) ?? 0) || (a.sort ?? 0) - (b.sort ?? 0));
    const sel = categoryId ? ranked.find((c) => c.id === categoryId) : undefined;
    return sel ? [sel, ...ranked.filter((c) => c !== sel)] : ranked;
  }, [all, catsForType, categoryId, type]);
  const meansIsNew = !!means.trim() && !meansList.some((m) => norm(m.name) === norm(means));

  const minor = cur === "INR" ? parseAmount(amount) : toMinor(amount, cur);
  const rate = cur === "INR" ? "1" : typedRate.trim() || autoRate?.rate || null;
  const paise = minor == null ? null : cur === "INR" ? minor : rate ? toPaise(minor, cur, rate) : null;

  // ---- expected money this entry settles ----
  // This entry's own existing settlements (editing): they count as "open" for this form so they can be changed.
  const own = useMemo(() => (entry ? settlements.filter((x) => x.entryId === entry.id) : []), [settlements, entry]);
  const ownBy = useMemo(() => new Map(own.map((x) => [x.expectedId, x])), [own]);
  const views = useMemo(() => view(expected, settlements, today()).map((v) => {
    const mine = ownBy.get(v.id)?.amountPaise ?? 0;
    return mine ? { ...v, remaining: v.remaining + mine, status: "partial" as const } : v;
  }), [expected, settlements, ownBy]);
  const proposals = useMemo(() => (isXfer || !paise ? [] : proposeSettlement(views, party, type === "Incoming" ? "in" : "out", paise)), [views, party, type, paise, isXfer]);
  const toText = (p: number) => paiseToInput(p);
  useEffect(() => {
    if (settle !== null) return;
    if (entry && own.length) setSettle(Object.fromEntries(own.map((x) => [x.expectedId, toText(x.amountPaise)])));
    else if (preset?.settleIds?.length && paise && preset.settleIds.every((id) => views.some((v) => v.id === id))) {
      const m: Record<string, string> = {};
      let left = paise;
      for (const id of preset.settleIds) {
        const v = views.find((x) => x.id === id);
        if (v) { const take = Math.min(v.remaining, left); m[id] = toText(take); left -= take; }
      }
      setSettle(m);
    }
  }, [preset, settle, paise, views, own, entry]); // eslint-disable-line react-hooks/exhaustive-deps
  // New entries: matching items are suggested and ticked. Editing: suggestions are shown unticked, so saving never adds one by surprise.
  const settleText: Record<string, string> = settle ?? (entry ? {} : Object.fromEntries(proposals.map((p) => [p.item.id, toText(p.amount)])));
  const settleMap: Record<string, number> = Object.fromEntries(Object.entries(settleText).map(([k, v]) => [k, parseAmount(v) ?? 0]));
  const settleList = [...new Set([...Object.keys(settleText), ...proposals.map((p) => p.item.id)])]
    .map((id) => views.find((v) => v.id === id)!).filter((v) => v && (v.status !== "settled" || settleText[v.id] !== undefined));
  const settleErr = checkAllocation(paise, settleList.map((v) => ({ amount: settleMap[v.id] ?? 0, open: v.remaining, who: v.party })));

  // ---- split: existing "owed to me" items created from this entry ----
  const fromThis = useMemo(() => (entry ? expected.filter((x) => x.sourceEntryId === entry.id && x.direction === "in") : []), [expected, entry]);
  const paidOn = useMemo(() => new Map(view(fromThis, settlements, today()).map((v) => [v.id, v.settled])), [fromThis, settlements]);
  const srcLoaded = useLiveQuery(async () => (entry ? (await db.expected.toArray()).filter((x) => x.sourceEntryId === entry.id && !x.deletedAt && x.party && x.amountPaise > 0 && x.direction === "in").length : 0), [entry?.id]);
  useEffect(() => {
    if (splitLoaded || !entry || srcLoaded === undefined || fromThis.length < srcLoaded) return;
    setSplitLoaded(true);
    if (fromThis.length) {
      const people = fromThis.map((x) => ({ id: x.id, name: x.party, amount: paiseToInput(x.amountPaise) }));
      // Reopen an equal split as equal (with or without me), so removing or adding someone re-splits it; otherwise show the amounts.
      const same = (inc: boolean) => { const r = computeSplit(entry.amountPaise, people, "equal", inc); return !r.error && r.shares.every((v, i) => v === fromThis[i].amountPaise); };
      const mode = same(true) ? "equal" : same(false) ? "equal" : "exact";
      setSplit({ mode, includeMe: mode === "exact" || same(true), date: fromThis[0].expectedDate ?? "", people });
    }
  }, [fromThis, entry, splitLoaded, srcLoaded]);
  const splitR = split ? computeSplit(paise, split.people, split.mode, split.includeMe) : null;

  function pick(s: Suggestion) {
    setParty(s.label);
    setPicked(s);
    setFocusParty(false);
    if (s.ctx.type && s.ctx.type !== type && !entry && !preset?.type) setType(s.ctx.type);
  }

  async function submit() {
    setError(null);
    if (!minor) return setError("Enter an amount greater than 0.");
    if (!date) return setError("Pick a date.");
    if (!accountId) return setError("Choose an account.");
    if (isXfer && (!toAccountId || toAccountId === accountId)) return setError("Choose two different accounts.");
    if (typedRate.trim() && !(Number(typedRate) > 0)) return setError("The exchange rate must be a positive number.");
    if (settleErr) return setError(settleErr);
    if (split && type === "Outgoing" && split.people.length) {
      if (splitR?.error) return setError(`Split: ${splitR.error}`);
      for (const [i, p] of split.people.entries()) {
        const paid = p.id ? paidOn.get(p.id) ?? 0 : 0;
        if (splitR!.shares[i] < paid) return setError(`Split: ${p.name} has already paid back ${inr(paid)}, so their share can't be less.`);
      }
    }
    const breakdown: { text: string; amountPaise?: number }[] = [];
    for (const l of lines) {
      if (!l.text.trim() && !l.amount.trim()) continue;
      const neg = l.amount.trim().startsWith("-");
      const p = l.amount.trim() ? parseAmount(l.amount.replace(/^-/, "")) : null;
      if (l.amount.trim() && p == null) return setError(`Breakdown amount “${l.amount}” is not a number.`);
      breakdown.push(p != null ? { text: l.text.trim(), amountPaise: neg ? -p : p } : { text: l.text.trim() });
    }
    const toName = accounts.find((a) => a.id === toAccountId)?.name ?? "";
    const foreign = cur !== "INR";
    const fxSource = !foreign ? "none" : typedRate.trim() ? "entry" : autoRate?.source === "tag" ? "tag" : autoRate?.source === "daily" ? "daily" : "none";
    const data: Record<string, unknown> = {
      date, type, accountId, currency: cur,
      party: isXfer ? toName : party.trim(), means: means.trim(),
      toAccountId: isXfer ? toAccountId : null, categoryId: isXfer ? null : categoryId,
      breakdown, comments: comments.trim(),
      amountMinor: foreign ? minor : null, fxRate: foreign ? rate : null, fxSource,
    };
    if (paise) data.amountPaise = paise; // foreign without any rate: saved, counted once the rate is known
    if (meansIsNew) await create("means", { name: means.trim(), archived: false, sort: 1000 });
    const id = entry ? entry.id : await create("entry", data);
    if (entry) await save("entry", id, data);
    await setLinks("entryTag", id, tagIds ?? []);
    // settlements: create, change or remove so they match the amounts chosen
    for (const [eid, amt] of Object.entries(settleMap)) {
      const had = ownBy.get(eid);
      if (had && amt <= 0) await remove("settlement", had.id);
      else if (had && amt !== had.amountPaise) await save("settlement", had.id, { amountPaise: amt });
      else if (!had && amt > 0) await create("settlement", { expectedId: eid, entryId: id, amountPaise: amt });
    }
    // split: one "owed to me" item per person, linked to this entry
    if (type === "Outgoing" && split && splitR && !splitR.error) {
      const what = `Share of ${party.trim() || "expense"}${breakdown[0]?.text ? " · " + breakdown[0].text : ""}`;
      for (const [i, p] of split.people.entries()) {
        const data = { direction: "in", party: p.name, amountPaise: splitR.shares[i], currency: "INR", expectedDate: split.date || null };
        if (p.id) await save("expected", p.id, data);
        else { const eid = await create("expected", { ...data, comments: what, sourceEntryId: id }); await setLinks("expectedTag", eid, tagIds ?? []); }
      }
    }
    const keep = new Set((split?.people ?? []).map((p) => p.id).filter(Boolean));
    const dropped = type === "Outgoing" && split ? fromThis.filter((x) => !keep.has(x.id)) : !split ? fromThis : [];
    for (const x of dropped) if (!(paidOn.get(x.id) ?? 0)) await remove("expected", x.id);
    const msg = entry ? "Saved" : `Saved · ${paise ? inr(paise) : formatMoney(minor, cur)}${!paise ? " · rate needed" : ""}`;
    onSaved(msg, entry ? undefined : () => void remove("entry", id));
    onClose();
  }

  async function del() {
    if (!entry) return;
    const unpaid = fromThis.filter((x) => !(paidOn.get(x.id) ?? 0));
    const paidCount = fromThis.length - unpaid.length;
    if (fromThis.length && !(await confirmDialog("Delete this entry and its split?",
      `${unpaid.length ? `The ${unpaid.length} “owed to me” item${unpaid.length === 1 ? "" : "s"} from this split will be removed too. ` : ""}${paidCount ? `${paidCount} item${paidCount === 1 ? " has" : "s have"} paybacks and will stay in Expected.` : ""}`, "Delete", true))) return;
    await remove("entry", entry.id);
    for (const x of unpaid) await remove("expected", x.id);
    onSaved(unpaid.length ? `Deleted · ${unpaid.length} expected item${unpaid.length === 1 ? "" : "s"} removed` : "Deleted", () => {
      void save("entry", entry.id, { deletedAt: null });
      for (const x of unpaid) void save("expected", x.id, { deletedAt: null });
    });
    onClose();
  }
  async function createTag(name: string) {
    const id = await create("tag", { name, emoji: "🏷", color: TAG_COLORS[tags.length % TAG_COLORS.length], activeMode: "off", defaults: {} });
    setTagIds([...(tagIds ?? []), id]);
    setTagQ("");
    setTagOpen(false);
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit(); }
  };
  const tagChoices = tags.filter((t) => liveTag(t) && !(tagIds ?? []).includes(t.id) && (!tagQ || norm(t.name).includes(norm(tagQ))));

  useEffect(() => {
    if (!docked) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [docked, onClose]);
  const title = entry ? "Edit entry" : "New entry";
  const body = (
      <div onKeyDown={onKey}>
        <div className="seg" role="radiogroup" aria-label="Type">
          {TYPES.map(([t, l]) => (
            <button key={t} type="button" role="radio" aria-checked={type === t} className={`${type === t ? "on" : ""} ${t === "Incoming" ? "in" : ""}`}
              onClick={() => { setType(t); if (t === "Internal Transfer") setCategoryId(null); else if (categoryId && !cats.find((c) => c.id === categoryId && c.kind === (t === "Incoming" ? "income" : "spend"))) setCategoryId(null); }}>{l}</button>
          ))}
        </div>
        <div className="amount">
          <CurrencyPicker compact value={cur} onChange={(c) => { setCur(c || "INR"); touch("currency"); }} />
          <span className="cur">{symbol(cur)}</span>
          <input ref={amountRef} inputMode="decimal" placeholder="0" aria-label="Amount" value={amount}
            onChange={(e) => setAmount(e.target.value.replace(digits(cur) ? /[^\d.,]/g : /[^\d,]/g, ""))} className="num" />
        </div>
        {cur !== "INR" && (
          <div className="conv num">
            {paise ? <>≈ {inr(paise)} · </> : null}
            1 {cur} = <input aria-label="Exchange rate" className="rate" inputMode="decimal" placeholder={autoRate?.rate ?? "rate"} value={typedRate} onChange={(e) => setTypedRate(e.target.value)} /> ₹
            {" "}{typedRate ? "(your rate)" : autoRate?.source === "tag" ? "(trip rate)" : autoRate?.source === "daily" ? `(rate for ${dayLabel(autoRate.date ?? date)})` : autoRate?.source === "approx" ? `(approx., last known ${dayLabel(autoRate.date!)})` : "· no rate yet: it is fetched when online, or type it"}
          </div>
        )}

        {accounts.length < (isXfer ? 2 : 1) && <AddAccount needTwo={isXfer} have={accounts.length} onAdded={(id) => { setAccountId((cur) => cur || id); touch("accountId"); }} />}
        {isXfer ? (
          <>
            <div className="xfer2">
              <div className="field"><label id="from-l">From account</label>
                <div className="catrow" role="radiogroup" aria-labelledby="from-l">{accounts.map((a) => (
                  <button type="button" key={a.id} role="radio" aria-checked={accountId === a.id} className={`pill ${accountId === a.id ? "on" : ""}`}
                    onClick={() => { setAccountId(a.id); touch("accountId"); }}>{a.name}</button>))}</div></div>
              <span className="xarrow">→</span>
              <div className="field"><label id="to-l">To account</label>
                <div className="catrow" role="radiogroup" aria-labelledby="to-l">{accounts.filter((a) => a.id !== accountId).map((a) => (
                  <button type="button" key={a.id} role="radio" aria-checked={toAccountId === a.id} className={`pill ${toAccountId === a.id ? "on" : ""}`}
                    onClick={() => setToAccountId(a.id)}>{a.name}</button>))}</div></div>
            </div>
            <MeansField means={means} setMeans={(v) => { setMeans(v); touch("means"); }} options={meansIndex} isNew={meansIsNew} />
            <div className="filled"><Icon n="check" /><span>Between your own accounts. Not counted as spent or received, and has no category.</span></div>
          </>
        ) : (
          <>
            <div className={`field ${focusParty ? "focus" : ""}`}>
              <label htmlFor="party">{type === "Incoming" ? "From" : "To"}</label>
              <input id="party" role="combobox" aria-expanded={sugg.length > 0} aria-controls="party-list" aria-autocomplete="both"
                aria-activedescendant={sugg[active] ? `opt-${active}` : undefined} autoComplete="off" placeholder="Who or what?"
                value={party}
                onFocus={() => setFocusParty(true)}
                onBlur={() => setTimeout(() => setFocusParty(false), 150)}
                onChange={(e) => { setParty(e.target.value); setPicked(null); setActive(0); setFocusParty(true); setSettle(entry ? settle : null); }}
                onKeyDown={(e) => {
                  if (!sugg.length) return;
                  if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, sugg.length - 1)); }
                  else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
                  else if ((e.key === "Enter" && !e.metaKey && !e.ctrlKey) || (e.key === "Tab" && party)) { e.preventDefault(); pick(sugg[active]); }
                  else if (e.key === "ArrowRight" && ghostText) { e.preventDefault(); pick(sugg[0]); }
                  else if (e.key === "Escape") { e.stopPropagation(); setFocusParty(false); }
                }} />
              {ghostText && <span className="ghost"><b>{party}</b>{ghostText}</span>}
            </div>
            {sugg.length > 0 && (
              <div className="sugg" role="listbox" id="party-list">
                {sugg.map((s, i) => (
                  <div key={s.key} id={`opt-${i}`} role="option" aria-selected={i === active} className={`opt ${i === active ? "on" : ""}`}
                    onMouseDown={(e) => { e.preventDefault(); pick(s); }}>
                    <Avatar name={s.label} />
                    <div><div><Highlight text={s.label} q={party} /></div>
                      <div className="meta">{s.last ? <>{s.uses}× · {s.ctx.means ?? "—"} · {accounts.find((a) => a.id === s.ctx.accountId)?.name ?? ""}</> : "From Expected"}</div></div>
                    <div className="r num">{s.last && <>{inr(s.last.amountPaise ?? 0)}<br />{dayLabel(s.last.date).replace(/^\w+ /, "")}</>}</div>
                  </div>
                ))}
              </div>
            )}
            {filledFrom && !entry && (
              <div className="filled"><Icon n="check" /><span>Filled from {filledFrom}</span>
                <button type="button" onClick={() => { setTouched(new Set(["means", "accountId", "categoryId", "currency"])); setMeans(""); setCategoryId(null); setCur("INR"); setFilledFrom(null); }}>Undo</button></div>
            )}
            <div className="stack">
              <MeansField means={means} setMeans={(v) => { setMeans(v); touch("means"); }} options={meansIndex} isNew={meansIsNew} />
              <div className="field"><label id="acct-l">Account</label>
                <div className="catrow" role="radiogroup" aria-labelledby="acct-l">{accounts.map((a) => (
                  <button type="button" key={a.id} role="radio" aria-checked={accountId === a.id} className={`pill ${accountId === a.id ? "on" : ""}`}
                    onClick={() => { setAccountId(a.id); touch("accountId"); }}>{a.name}</button>))}</div></div>
            </div>
            <div className="field"><label>Category <span className="muted" style={{ fontWeight: 400 }}>· optional</span></label>
              <div className="catrow">
                {topCats.map((c) => (
                  <button type="button" key={c.id} className={`pill ${categoryId === c.id ? "on" : ""}`} aria-pressed={categoryId === c.id}
                    onClick={() => { setCategoryId(categoryId === c.id ? null : c.id); touch("categoryId"); }}>{c.emoji} {c.name}{categoryId === c.id ? " ✕" : ""}</button>
                ))}
              </div>
            </div>
          </>
        )}

        <div className="rowline">
          <button type="button" className={`pill ${date === today() ? "on" : ""}`} onClick={() => setDate(today())}><Icon n="cal" /> Today</button>
          <button type="button" className={`pill ${date === yesterday() ? "on" : ""}`} onClick={() => setDate(yesterday())}>Yesterday</button>
          <DatePicker label="Date" value={date} onChange={(d) => d && setDate(d)} allowNone={false} quick={false}
            pill={{ text: date !== today() && date !== yesterday() ? `${dayLabel(date)} ’${date.slice(2, 4)}` : "Pick date", on: date !== today() && date !== yesterday() }} />
        </div>
        <div className="rowline" style={{ flexWrap: "wrap" }} aria-label="Tags">
          {selTags.map((t) => (
            <button type="button" key={t.id} className="pill on" style={{ background: t.color, color: "#fff" }} aria-label={`Remove tag ${t.name}`}
              onClick={() => setTagIds((tagIds ?? []).filter((x) => x !== t.id))}>{t.emoji} {t.name} ✕</button>))}
          {tags.filter((t) => t.pinned && !(tagIds ?? []).includes(t.id)).map((t) => (
            <button type="button" key={t.id} className="pill" aria-label={`Add pinned tag ${t.name}`}
              onClick={() => setTagIds([...(tagIds ?? []), t.id])}><Icon n="pin" className="tiny" />{t.emoji} {t.name}</button>))}
          <button type="button" className="pill" aria-expanded={tagOpen} onClick={() => setTagOpen(!tagOpen)}>+ Tag</button>
        </div>
        {tagOpen && (
          <div className="sugg">
            <div style={{ padding: 8 }}><input autoFocus aria-label="Find or create a tag" placeholder="Find or create a tag" value={tagQ} onChange={(e) => setTagQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); tagChoices[0] ? (setTagIds([...(tagIds ?? []), tagChoices[0].id]), setTagOpen(false), setTagQ("")) : tagQ.trim() && void createTag(tagQ.trim()); } }}
              style={{ width: "100%", border: "1px solid var(--border)", borderRadius: 10, padding: "7px 9px", background: "var(--surface)" }} /></div>
            {tagChoices.slice(0, 6).map((t) => (
              <div key={t.id} className="opt" role="option" onMouseDown={(e) => { e.preventDefault(); setTagIds([...(tagIds ?? []), t.id]); setTagOpen(false); setTagQ(""); }}>
                <div className="av" style={{ background: t.color, color: "#fff" }}>{t.emoji}</div><div>{t.name}</div><div className="r" /></div>))}
            {tagQ.trim() && !tags.some((t) => norm(t.name) === norm(tagQ)) && (
              <div className="opt new" onMouseDown={(e) => { e.preventDefault(); void createTag(tagQ.trim()); }}><Icon n="plus" /><div>Create “{tagQ.trim()}”</div></div>)}
          </div>
        )}

        <div className="field"><label>Breakdown</label>
          {lines.map((l, i) => (
            <div className="bdline" key={i}>
              <input placeholder={i ? "Another line" : "What was it for?"} value={l.text} aria-label={`Breakdown line ${i + 1}`}
                onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
              <input placeholder="₹ (optional)" inputMode="decimal" value={l.amount} aria-label={`Amount for line ${i + 1}`}
                onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
              <button type="button" className="iconbtn sm" aria-label="Remove line" onClick={() => setLines(lines.length > 1 ? lines.filter((_, j) => j !== i) : [{ text: "", amount: "" }])}><Icon n="x" /></button>
            </div>
          ))}
          <button type="button" className="link" onClick={() => setLines([...lines, { text: "", amount: "" }])}>+ Add line</button>
          <BreakdownCheck lines={lines} total={paise} />
        </div>
        <div className="field"><label htmlFor="comments">Comments</label>
          <input id="comments" placeholder="Optional" value={comments} onChange={(e) => setComments(e.target.value)} /></div>

        {settleList.length > 0 && (
          <div className="settle">
            <div className="settle-head"><b>{type === "Incoming" ? "This pays back money owed to you" : "This pays money you owe"}</b>
              <span className="muted ssub">Tick what it settles; change the amount for a part payment.</span></div>
            {settleList.map((v) => {
              const on = (settleMap[v.id] ?? 0) > 0;
              return (
                <div key={v.id} className={`settle-row ${on ? "on" : ""}`}>
                  <Check checked={on} label={`Settle ${v.party}`} onChange={(c) => {
                    const left = Math.max(0, (paise ?? v.remaining) - Object.entries(settleMap).reduce((a, [k, x]) => a + (k === v.id ? 0 : x), 0));
                    setSettle({ ...settleText, [v.id]: c ? toText(Math.min(v.remaining, left || v.remaining)) : "" });
                  }} />
                  <Avatar name={v.party} />
                  <div className="settle-what"><div>{v.party}</div><div className="muted ssub ell">{v.comments || "Expected"} · {inr(v.remaining)} open</div></div>
                  <label className="split-amt-in"><span>₹</span><input inputMode="decimal" aria-label={`Amount settled for ${v.party}`} placeholder="0" value={settleText[v.id] ?? ""}
                    onChange={(e) => setSettle({ ...settleText, [v.id]: e.target.value.replace(/[^\d.,]/g, "") })} /></label>
                </div>);
            })}
            {settleErr && <div className="err-text">{settleErr}</div>}
          </div>
        )}
        {type === "Outgoing" && (split ? (
          <SplitEditor total={paise} value={split} payer={party} locked={paidOn} onChange={setSplit}
            onRemove={() => { if ([...paidOn.values()].some((v) => v > 0)) { setError("Some people have already paid back; remove those paybacks first, or keep the split."); return; } setSplit(null); }} />
        ) : <button type="button" className="split-open" onClick={() => setSplit(emptySplit())}>
              <span className="split-open-ic"><Icon n="swap" /></span><span><b>Split with people</b><span className="muted ssub">Split equally or by amount; track who pays you back</span></span><Icon n="right" className="chev" /></button>)}

        {error && <div className="err-text" role="alert">{error}</div>}
        <button type="button" className="save" onClick={() => void submit()}>{entry ? "Save changes" : "Save"}</button>
        {entry && <div className="row-actions"><button type="button" className="danger" onClick={() => void del()}>Delete</button></div>}
        <div className="kbdline"><kbd>↑</kbd><kbd>↓</kbd> choose · <kbd>Tab</kbd> accept · <kbd>⌘</kbd><kbd>↵</kbd> save · <kbd>Esc</kbd> close</div>
      </div>
  );
  if (docked) return (
    <div className="sheet dock" role="region" aria-label={title}>
      <div className="sheet-head"><b>{title}</b><button type="button" className="iconbtn sm" aria-label="Close" onClick={onClose}><Icon n="x" /></button></div>
      {body}
    </div>
  );
  return <Sheet label={title} onClose={onClose}>{body}</Sheet>;
}

/** Accounts are a fixed list; when there are none yet, add the first one right here. */
function AddAccount({ needTwo, have, onAdded }: { needTwo: boolean; have: number; onAdded: (id: string) => void }) {
  const [name, setName] = useState("");
  return (
    <div className="banner" style={{ flexWrap: "wrap" }}>
      <span style={{ flex: "1 1 100%" }}>{needTwo && have === 1 ? "A transfer needs a second account." : "Add your first account (e.g. your bank). You can manage accounts in Settings."}</span>
      <input aria-label="Account name" placeholder="Account name" value={name} onChange={(e) => setName(e.target.value)}
        style={{ flex: 1, border: "1px solid var(--border)", borderRadius: 10, padding: "7px 9px", background: "var(--surface)" }} />
      <button type="button" onClick={async () => {
        const n = name.trim();
        if (!n) return;
        const id = await create("account", { name: n, label: n, color: "#64748b", archived: false, sort: have });
        setName("");
        onAdded(id);
      }}>Add account</button>
    </div>
  );
}

function MeansField({ means, setMeans, options, isNew }: { means: string; setMeans: (s: string) => void; options: string[]; isNew: boolean }) {
  const [focus, setFocus] = useState(false);
  const [active, setActive] = useState(0);
  const q = norm(means);
  // typing filters the list; when the box holds an existing value exactly, show every option to switch to
  const exact = options.some((o) => norm(o) === q);
  const list = focus ? options.filter((o) => !q || exact || norm(o).includes(q)).slice(0, 8) : [];
  return (
    <div className="field combo"><label htmlFor="means">Means</label>
      <input id="means" autoComplete="off" role="combobox" aria-expanded={list.length > 0} aria-autocomplete="list" placeholder="Gpay, Debit card…" value={means}
        onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 150)}
        onChange={(e) => { setMeans(e.target.value); setActive(0); setFocus(true); }}
        onKeyDown={(e) => {
          if (!list.length) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, list.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter" || (e.key === "Tab" && q)) { e.preventDefault(); setMeans(list[active]); setFocus(false); }
          else if (e.key === "Escape") { e.stopPropagation(); setFocus(false); }
        }} />
      {list.length > 0 && <div className="sel-list" role="listbox">{list.map((o, i) => (
        <div key={o} role="option" aria-selected={i === active} className={`sel-opt ${i === active ? "on" : ""}`}
          onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); setMeans(o); setFocus(false); }}><span>{o}</span></div>))}</div>}
      {isNew && <div className="muted" style={{ fontSize: 12 }}>New: will be added to your Means list</div>}
    </div>
  );
}

function BreakdownCheck({ lines, total }: { lines: Line[]; total: number | null }) {
  const withAmt = lines.filter((l) => l.amount.trim());
  if (!total || !withAmt.length) return null;
  const sum = withAmt.reduce((s, l) => s + (l.amount.trim().startsWith("-") ? -1 : 1) * (parseAmount(l.amount.replace(/^-/, "")) ?? 0), 0);
  const diff = total - sum;
  return <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{diff === 0 ? "Lines add up to the amount" : `${inr(Math.abs(diff))} ${diff > 0 ? "unallocated" : "over the amount"}`}</div>;
}

function Highlight({ text, q }: { text: string; q: string }) {
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return <>{text}</>;
  return <>{text.slice(0, i)}<mark>{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}
