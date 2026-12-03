import ArchiveBulk from "./archive-bulk";
import { useState } from "react";
import { FileSpreadsheet, Upload } from "lucide-react";
import { rpc, supabase } from "./store";
import type { Member } from "./model";
import type { Preview } from "./workbook.worker";

type Batch = {
  id: string;
  file_name: string;
  state: string;
  kind: string;
  report: { sheets?: string[]; cells?: number } | null;
};

export default function Archive({
  save,
  busy,
  members,
}: {
  save: (work: () => Promise<void>) => Promise<boolean>;
  busy: boolean;
  members: Member[];
}) {
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState("weekly_goals");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  const [scanning, setScanning] = useState(false);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [raw, setRaw] = useState<
    {
      id: number;
      sheet_name: string;
      cell: string;
      raw_text: string;
      released: boolean;
    }[]
  >([]);
  const [rawPage, setRawPage] = useState(0);
  const [rawTitle, setRawTitle] = useState("");
  const [rawBatch, setRawBatch] = useState("");
  const [promotion, setPromotion] = useState<{
    id: number;
    cell: string;
    kind: string;
    title: string;
    person: string;
    date: string;
  } | null>(null);
  const [sheet, setSheet] = useState<Record<string, string>>({});
  const [release, setRelease] = useState<Record<string, boolean>>({});
  const refresh = async () => {
    if (!supabase) return;
    const { data, error } = await supabase
      .from("import_batches")
      .select("id,file_name,state,kind,report")
      .order("created_at", { ascending: false })
      .limit(25);
    if (error) throw error;
    setBatches(data as Batch[]);
  };
  const scan = async () => {
    if (!file) return;
    setPreview(null);
    setStatus("");
    setScanning(true);
    try {
      if (file.size > 25 * 1024 * 1024)
        throw new Error("Choose a workbook up to 25 MB.");
      const bytes = await file.arrayBuffer();
      const result = await new Promise<Preview>((resolve, reject) => {
        const worker = new Worker(
          new URL("./workbook.worker.ts", import.meta.url),
        );
        const timer = setTimeout(() => {
          worker.terminate();
          reject(new Error("Workbook scan timed out."));
        }, 45000);
        const stop = () => {
          clearTimeout(timer);
          worker.terminate();
        };
        worker.onerror = () => {
          stop();
          reject(new Error("Workbook scan failed."));
        };
        worker.onmessage = (e) => {
          stop();
          e.data.error ? reject(new Error(e.data.error)) : resolve(e.data);
        };
        worker.postMessage(bytes, [bytes]);
      });
      setPreview(result);
      setSelected(result.sheets.filter((s) => s.count).map((s) => s.name));
      setStatus(result.cells.length + " populated cells scanned.");
    } catch (error) {
      setStatus((error as Error).message);
    } finally {
      setScanning(false);
    }
  };
  const commit = () =>
    void save(async () => {
      if (!supabase || !file || !preview)
        throw new Error("Archive storage requires Supabase.");
      const rows = preview.cells.filter((cell) =>
        selected.includes(cell.sheet_name),
      );
      const id = await rpc<string>("begin_archive", {
        archive_kind: kind,
        name: file.name,
        hash: preview.hash,
      });
      let added = 0;
      for (let i = 0; i < rows.length; i += 250) {
        added += await rpc<number>("archive_chunk", {
          batch: id,
          cells: rows.slice(i, i + 250),
        });
        setStatus(
          Math.min(i + 250, rows.length) +
            " / " +
            rows.length +
            " cells checked.",
        );
      }
      await rpc("finish_archive", { batch: id });
      setStatus(
        added +
          " new cells archived. " +
          (rows.length - added) +
          " existing cells skipped.",
      );
      await refresh();
    });
  const readSheet = (batch: Batch, page: number) =>
    void save(async () => {
      if (!supabase) return;
      const { data, error } = await supabase
        .from("import_rows")
        .select("id,sheet_name,cell,raw_text,released")
        .eq("batch_id", batch.id)
        .eq("sheet_name", sheet[batch.id])
        .order("id")
        .range(page * 100, page * 100 + 99);
      if (error) throw error;
      setRaw(data);
      setRawBatch(batch.id);
      setRawPage(page);
      setRawTitle(batch.file_name + " / " + sheet[batch.id]);
    });
  return (
    <div className="stack">
      <section className="card">
        <div className="card-head">
          <div className="card-heading">
            <span className="section-icon">
              <FileSpreadsheet size={20} />
            </span>
            <div>
              <h2>Workbook preview</h2>
              <p>Review sheets before committing an admin-only archive.</p>
            </div>
          </div>
        </div>
        <div className="form-grid">
          <label className="field">
            <span>Workbook</span>
            <input
              type="file"
              accept=".xlsx,.xls,.xlsm,.xlsb,.ods"
              onChange={(e) => {
                setFile(e.target.files?.[0] || null);
                setPreview(null);
                setStatus("");
              }}
              disabled={scanning || busy}
            />
          </label>
          <label className="field">
            <span>Workbook type</span>
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="weekly_goals">Weekly goals</option>
              <option value="work_log">Work logs</option>
            </select>
          </label>
        </div>
        <button
          onClick={() => void scan()}
          disabled={!file || scanning || busy}
        >
          <Upload size={16} />
          {scanning ? "Scanning…" : "Scan workbook"}
        </button>
        {status && (
          <p role="status" className="preview">
            {status}
          </p>
        )}
        {preview && (
          <>
            {preview.repairs.length > 0 && (
              <ul className="preview">
                {preview.repairs.map((r) => (
                  <li key={r.path}>
                    {r.path} · replaced {r.count} invalid XML characters
                  </li>
                ))}
              </ul>
            )}
            <div className="archive-preview">
              {preview.sheets.map((s) => (
                <div className="goal-row" key={s.name}>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      checked={selected.includes(s.name)}
                      disabled={!s.count || busy}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? [...selected, s.name]
                            : selected.filter((x) => x !== s.name),
                        )
                      }
                    />
                    {s.name}
                  </label>
                  <div>
                    <b>{s.count} cells</b>
                    <p>
                      {s.headers.join(" · ") ||
                        "No headers detected in the first six rows"}
                    </p>
                  </div>
                </div>
              ))}
            </div>
            <button
              className="primary"
              disabled={busy || !selected.length || !supabase}
              onClick={commit}
            >
              Commit selected sheets
            </button>
            {!supabase && (
              <p className="muted">Connect Supabase to save the archive.</p>
            )}
          </>
        )}
      </section>
      <section className="card">
        <div className="card-head">
          <h2>Saved archives</h2>
          <button
            disabled={busy || !supabase}
            onClick={() => void save(refresh)}
          >
            Load batches
          </button>
        </div>
        {batches.map((b) => (
          <article key={b.id} className="preview">
            <b>
              {b.file_name} · {b.state}
              {b.report?.cells != null ? " · " + b.report.cells + " cells" : ""}
            </b>
            {b.state === "archived" && (
              <button
                onClick={() => {
                  const report = {
                    file: b.file_name,
                    kind: b.kind,
                    ...b.report,
                  };
                  const url = URL.createObjectURL(
                    new Blob([JSON.stringify(report, null, 2)], {
                      type: "application/json",
                    }),
                  );
                  const link = document.createElement("a");
                  link.href = url;
                  link.download = "adler-import-report.json";
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
              >
                Download import report
              </button>
            )}
            {b.state === "archived" && (
              <div className="actions">
                <label className="field">
                  <span>Sheet</span>
                  <select
                    value={sheet[b.id] || ""}
                    onChange={(e) =>
                      setSheet({ ...sheet, [b.id]: e.target.value })
                    }
                  >
                    <option value="">Choose a sheet</option>
                    {b.report?.sheets?.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <button
                  disabled={busy || !sheet[b.id]}
                  onClick={() => readSheet(b, 0)}
                >
                  Review sheet
                </button>
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={!!release[b.id]}
                    onChange={(e) =>
                      setRelease({ ...release, [b.id]: e.target.checked })
                    }
                  />{" "}
                  I reviewed this sheet for private information
                </label>
                <button
                  disabled={busy || !sheet[b.id] || !release[b.id]}
                  onClick={() =>
                    void save(async () => {
                      await rpc("release_archive_sheet", {
                        batch: b.id,
                        sheet: sheet[b.id],
                      });
                      setRelease({ ...release, [b.id]: false });
                      setRaw((current) =>
                        current.map((row) =>
                          row.sheet_name === sheet[b.id] && rawBatch === b.id
                            ? { ...row, released: true }
                            : row,
                        ),
                      );
                      await refresh();
                    })
                  }
                >
                  Release sheet
                </button>
              </div>
            )}
            {b.state === "archived" && sheet[b.id] && (
              <ArchiveBulk
                key={b.id + sheet[b.id]}
                batch={b.id}
                sheet={sheet[b.id]}
                kind={b.kind}
                members={members}
                busy={busy}
                save={save}
              />
            )}
            {b.state !== "undone" && (
              <button
                disabled={busy}
                onClick={() =>
                  void save(async () => {
                    await rpc("undo_archive", { batch: b.id });
                    await refresh();
                  })
                }
              >
                Undo unreleased archive
              </button>
            )}
            {rawBatch === b.id &&
              rawTitle === b.file_name + " / " + sheet[b.id] && (
                <div className="archive-preview">
                  <h3>{rawTitle}</h3>
                  {raw.map((r) => (
                    <p className="preserve" key={r.cell}>
                      <b>{r.cell}</b> {r.raw_text}
                      {r.released && (
                        <button
                          className="link-button"
                          onClick={() =>
                            setPromotion({
                              id: r.id,
                              cell: r.cell,
                              kind: b.kind,
                              title: r.raw_text.slice(0, 300),
                              person: "",
                              date: "",
                            })
                          }
                        >
                          Map cell
                        </button>
                      )}
                    </p>
                  ))}
                  <div className="actions">
                    <button
                      disabled={busy || rawPage === 0}
                      onClick={() => readSheet(b, rawPage - 1)}
                    >
                      Previous cells
                    </button>
                    <button
                      disabled={busy || raw.length < 100}
                      onClick={() => readSheet(b, rawPage + 1)}
                    >
                      Next cells
                    </button>
                  </div>
                </div>
              )}
          </article>
        ))}
      </section>
      {promotion && (
        <section className="card">
          <div className="card-head">
            <h2>Map cell {promotion.cell}</h2>
            <button onClick={() => setPromotion(null)}>Cancel</button>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save(async () => {
                await rpc("promote_archived_cell", {
                  raw: promotion.id,
                  person: promotion.person,
                  work_day: promotion.date,
                  goal_title: promotion.title,
                });
                setPromotion(null);
              });
            }}
          >
            <div className="form-grid">
              <label className="field">
                <span>Member</span>
                <select
                  required
                  value={promotion.person}
                  onChange={(e) =>
                    setPromotion({ ...promotion, person: e.target.value })
                  }
                >
                  <option value="">Choose a member</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.display_name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>
                  {promotion.kind === "weekly_goals"
                    ? "Week start date"
                    : "Work date"}
                </span>
                <input
                  type="date"
                  required
                  value={promotion.date}
                  onChange={(e) =>
                    setPromotion({ ...promotion, date: e.target.value })
                  }
                />
              </label>
              {promotion.kind === "weekly_goals" && (
                <label className="field">
                  <span>Goal title</span>
                  <input
                    required
                    maxLength={300}
                    value={promotion.title}
                    onChange={(e) =>
                      setPromotion({ ...promotion, title: e.target.value })
                    }
                  />
                </label>
              )}
            </div>
            <button className="primary" disabled={busy}>
              Promote cell
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
