import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
import { db } from "../data/db";
import { save } from "../data/repo";
import { monthLong } from "../logic/dates";
import { Icon } from "./Icon";

export function MonthNotes({ month }: { month: string }) {
  const note = useLiveQuery(() => db.monthNote.get(month), [month]);
  const [editing, setEditing] = useState<string | null>(null);
  const text = note?.text ?? "";
  return (
    <section className="notes">
      <div className="nh"><h3>Notes for {monthLong(month)} {month.slice(0, 4)}</h3>
        {editing === null && <button className="iconbtn sm" aria-label="Edit notes" onClick={() => setEditing(text)}><Icon n="edit" /></button>}</div>
      {editing !== null ? (
        <>
          <textarea autoFocus aria-label="Month notes" value={editing} onChange={(e) => setEditing(e.target.value)} />
          <div className="row-actions"><button onClick={() => setEditing(null)}>Cancel</button>
            <button onClick={async () => { await save("monthNote", month, { text: editing }); setEditing(null); }}>Save</button></div>
        </>
      ) : text ? text.split("\n").filter(Boolean).map((p, i) => <p key={i}>{p}</p>)
        : <p className="muted">No notes yet. Use ✎ to add context for this month.</p>}
    </section>
  );
}
