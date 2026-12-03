import { useState } from "react";
import { supabase } from "./store";

export default function ArchiveSearch() {
  const [term, setTerm] = useState("");
  const [rows, setRows] = useState<
    { id: number; sheet_name: string; cell: string; raw_text: string }[] | null
  >(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [current, setCurrent] = useState({ term: "", page: 0 });
  async function search(query: string, page: number) {
    if (!supabase) return;
    setLoading(true);
    setError("");
    const { data, error } = await supabase
      .from("import_rows")
      .select("id,sheet_name,cell,raw_text")
      .eq("released", true)
      .ilike("raw_text", "%" + query.replace(/[\\%_]/g, "\\$&") + "%")
      .order("id", { ascending: false })
      .range(page * 50, page * 50 + 49);
    if (error) setError(error.message);
    else {
      setRows(data);
      setCurrent({ term: query, page });
    }
    setLoading(false);
  }
  return (
    <section className="card">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void search(term, 0);
        }}
        className="actions"
      >
        <label className="field">
          <span>Search archive text</span>
          <input
            type="search"
            maxLength={200}
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
        </label>
        <button className="primary" disabled={!supabase || loading}>
          Search
        </button>
      </form>
      {error && (
        <p role="alert" className="inline-error">
          {error}
        </p>
      )}
      {!supabase && (
        <p className="muted">Released archives require Supabase.</p>
      )}
      {rows && (
        <div className="stack">
          {rows.map((r) => (
            <article key={r.id}>
              <strong>
                {r.sheet_name} · {r.cell}
              </strong>
              <p className="preserve">{r.raw_text}</p>
            </article>
          ))}
          {!rows.length && <p className="muted">No matching records.</p>}
          <div className="actions">
            <button
              disabled={loading || current.page === 0}
              onClick={() => void search(current.term, current.page - 1)}
            >
              Previous results
            </button>
            <button
              disabled={loading || rows.length < 50}
              onClick={() => void search(current.term, current.page + 1)}
            >
              Next results
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
