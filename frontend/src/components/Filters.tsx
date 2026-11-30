import { useState } from "react";
import type { Account, Category, Entry, Tag } from "../data/db";

export interface Filter { type: "all" | Entry["type"]; tag: string | null; cat: string | null | "none"; acct: string | null }
export const NO_FILTER: Filter = { type: "all", tag: null, cat: null, acct: null };
export const isFiltered = (f: Filter) => f.type !== "all" || !!f.tag || f.cat !== null || !!f.acct;

export function applyFilter(list: Entry[], f: Filter, tagsOf: (id: string) => string[]) {
  return list.filter((e) => (f.type === "all" || e.type === f.type)
    && (!f.tag || tagsOf(e.id).includes(f.tag))
    && (f.cat === null || (f.cat === "none" ? !e.categoryId && e.type !== "Internal Transfer" : e.categoryId === f.cat))
    && (!f.acct || e.accountId === f.acct || e.toAccountId === f.acct));
}

/** One horizontally scrolling row: type, tags, accounts; categories open as a second scrolling row. */
export function FilterBar({ f, set, tags, cats, accts }: { f: Filter; set: (f: Filter) => void; tags: Tag[]; cats: Category[]; accts: Account[] }) {
  const [catOpen, setCatOpen] = useState(f.cat !== null);
  const chip = (on: boolean, label: React.ReactNode, onClick: () => void, key: string, color?: string) => (
    <button key={key} className={`chip ${on ? "on" : ""}`} aria-pressed={on} onClick={onClick}>{color && <span className="sw" style={{ background: color }} />}{label}</button>);
  const catName = f.cat === "none" ? "No category" : f.cat ? cats.find((c) => c.id === f.cat)?.name : null;
  return (
    <>
      <div className="chips" role="group" aria-label="Filter">
        {chip(!isFiltered(f), "All", () => { set(NO_FILTER); setCatOpen(false); }, "all")}
        {chip(f.type === "Outgoing", "Outgoing", () => set({ ...f, type: f.type === "Outgoing" ? "all" : "Outgoing" }), "out")}
        {chip(f.type === "Incoming", "Incoming", () => set({ ...f, type: f.type === "Incoming" ? "all" : "Incoming" }), "in")}
        {chip(f.type === "Internal Transfer", "Transfers", () => set({ ...f, type: f.type === "Internal Transfer" ? "all" : "Internal Transfer" }), "x")}
        {tags.map((t) => chip(f.tag === t.id, `${t.emoji ?? ""} ${t.name}`, () => set({ ...f, tag: f.tag === t.id ? null : t.id }), "t" + t.id, t.color))}
        {cats.length > 0 && chip(f.cat !== null || catOpen, <>{catName ?? "Category"} {catOpen ? "▴" : "▾"}</>, () => setCatOpen(!catOpen), "cat")}
        {accts.length > 1 && accts.map((a) => chip(f.acct === a.id, a.name, () => set({ ...f, acct: f.acct === a.id ? null : a.id }), "a" + a.id))}
      </div>
      {catOpen && <div className="chips sub" role="group" aria-label="Category filter">
        {chip(f.cat === null, "Any category", () => set({ ...f, cat: null }), "any")}
        {cats.map((c) => chip(f.cat === c.id, `${c.emoji ?? ""} ${c.name}`, () => set({ ...f, cat: f.cat === c.id ? null : c.id }), c.id))}
        {chip(f.cat === "none", "No category", () => set({ ...f, cat: f.cat === "none" ? null : "none" }), "none")}
      </div>}
    </>
  );
}
