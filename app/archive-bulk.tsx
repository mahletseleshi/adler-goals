import { useState } from "react";
import type { Member } from "./model";
import { rpc, supabase } from "./store";

type Row = {
  raw: number;
  person: string;
  work_day: string;
  goal_title: string;
  address: string;
  source: string;
  error: string;
};
type Props = {
  batch: string;
  sheet: string;
  kind: string;
  members: Member[];
  busy: boolean;
  save: (work: () => Promise<void>) => Promise<boolean>;
};

export default function ArchiveBulk({
  batch,
  sheet,
  kind,
  members,
  busy,
  save,
}: Props) {
  const [content, setContent] = useState("B");
  const [owner, setOwner] = useState("A");
  const [fallback, setFallback] = useState("");
  const [first, setFirst] = useState(2);
  const [date, setDate] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [finished, setFinished] = useState(0);
  const ready = rows?.filter((row) => !row.error) || [];
  const goals = kind === "weekly_goals";

  function preview() {
    setRows(null);
    setFinished(0);
    void save(async () => {
      if (!supabase) return;
      const matches = await supabase
        .from("import_rows")
        .select("id,cell,raw_text")
        .eq("batch_id", batch)
        .eq("sheet_name", sheet)
        .eq("released", true)
        .like("cell", content.toUpperCase() + "%")
        .order("id")
        .limit(5000);
      if (matches.error) throw matches.error;
      if (matches.data.length >= 5000)
        throw new Error(
          "This sheet exceeds the bulk preview limit. Map cells individually.",
        );
      const sources = matches.data.filter(
        (cell) =>
          new RegExp("^" + content.toUpperCase() + "[0-9]+$").test(cell.cell) &&
          Number(cell.cell.match(/[0-9]+$/)?.[0]) >= first &&
          cell.raw_text.trim(),
      );
      const labels = new Map<string, string>();
      if (owner) {
        const addresses = sources.map(
          (cell) => owner.toUpperCase() + cell.cell.match(/[0-9]+$/)?.[0],
        );
        for (let i = 0; i < addresses.length; i += 50) {
          const res = await supabase
            .from("import_rows")
            .select("cell,raw_text")
            .eq("batch_id", batch)
            .eq("sheet_name", sheet)
            .eq("released", true)
            .in("cell", addresses.slice(i, i + 50));
          if (res.error) throw res.error;
          res.data.forEach((cell) =>
            labels.set(cell.cell, cell.raw_text.trim()),
          );
        }
      }
      setRows(
        sources.map((cell) => {
          const source =
            labels.get(owner.toUpperCase() + cell.cell.match(/[0-9]+$/)?.[0]) ||
            "";
          const candidates = members.filter(
            (person) =>
              person.display_name.trim().toLowerCase() === source.toLowerCase(),
          );
          const person = source
            ? candidates.length === 1
              ? candidates[0].id
              : ""
            : fallback;
          return {
            raw: cell.id,
            person,
            work_day: date,
            goal_title: cell.raw_text.trim().slice(0, 300),
            address: cell.cell,
            source,
            error: !person ? "Member mapping required" : "",
          };
        }),
      );
    });
  }

  return (
    <details className="card">
      <summary>Bulk map released rows</summary>
      <form
        onChange={() => {
          setRows(null);
          setFinished(0);
        }}
        onSubmit={(event) => {
          event.preventDefault();
          preview();
        }}
      >
        <div className="form-grid">
          <label className="field">
            Content column
            <input
              required
              pattern="[A-Za-z]{1,3}"
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
          </label>
          <label className="field">
            Owner name column
            <input
              pattern="[A-Za-z]{1,3}"
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
            />
          </label>
          <label className="field">
            Member for rows without an owner
            <select
              value={fallback}
              onChange={(e) => setFallback(e.target.value)}
            >
              <option value="">Choose member</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.display_name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            First data row
            <input
              type="number"
              min={1}
              required
              value={first}
              onChange={(e) => setFirst(Number(e.target.value))}
            />
          </label>
          <label className="field">
            {goals ? "Week start date" : "Work date"}
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
        </div>
        <button disabled={busy}>Preview released rows</button>
      </form>
      {rows && (
        <>
          <p role="status">
            {ready.length} ready · {rows.length - ready.length} need mapping
          </p>
          <div className="archive-preview">
            {rows.map((row) => (
              <div key={row.raw} className="goal-row">
                <span>{row.address}</span>
                <span className="preserve">{row.goal_title}</span>
                <label className="field">
                  <span>{row.source || "Member"}</span>
                  <select
                    aria-label={"Member for " + row.address}
                    value={row.person}
                    disabled={busy || finished > 0}
                    onChange={(e) =>
                      setRows(
                        rows.map((r) =>
                          r.raw === row.raw
                            ? {
                                ...r,
                                person: e.target.value,
                                error: e.target.value
                                  ? ""
                                  : "Member mapping required",
                              }
                            : r,
                        ),
                      )
                    }
                  >
                    <option value="">Choose member</option>
                    {members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.display_name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ))}
          </div>
          <button
            className="primary"
            disabled={
              busy ||
              !ready.length ||
              ready.length !== rows.length ||
              finished === ready.length
            }
            onClick={() =>
              void save(async () => {
                for (let i = finished; i < ready.length; i += 100) {
                  await rpc("promote_archived_cells", {
                    rows: ready
                      .slice(i, i + 100)
                      .map(({ raw, person, work_day, goal_title }) => ({
                        raw,
                        person,
                        work_day,
                        goal_title,
                      })),
                  });
                  setFinished(Math.min(ready.length, i + 100));
                }
              })
            }
          >
            Promote reviewed rows
          </button>
          {finished > 0 && (
            <p role="status">
              {finished} of {ready.length} rows promoted
            </p>
          )}
        </>
      )}
    </details>
  );
}
