import { read } from "xlsx";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

export type RawCell = { sheet_name: string; cell: string; raw_text: string };
export type Preview = {
  hash: string;
  sheets: { name: string; count: number; headers: string[] }[];
  cells: RawCell[];
  repairs: { path: string; count: number }[];
};

self.onmessage = async ({ data }: { data: ArrayBuffer }) => {
  try {
    const bytes = await crypto.subtle.digest("SHA-256", data);
    const hash = Array.from(new Uint8Array(bytes), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    let input = new Uint8Array(data);
    const repairs: Preview["repairs"] = [];
    if (input[0] === 0x50 && input[1] === 0x4b) {
      let expanded = 0;
      const archive = unzipSync(input, {
        filter: (entry) => {
          expanded += entry.originalSize;
          if (expanded > 150 * 1024 * 1024)
            throw new Error("The expanded workbook exceeds 150 MB.");
          return true;
        },
      });
      for (const [path, bytes] of Object.entries(archive)) {
        if (!/^xl\/(worksheets\/[^/]+|sharedStrings)\.xml$/.test(path))
          continue;
        const xml = strFromU8(bytes);
        const controls = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;
        const matches = xml.match(controls);
        if (matches?.length) {
          archive[path] = strToU8(xml.replace(controls, "\uFFFD"));
          repairs.push({ path, count: matches.length });
        }
      }
      if (repairs.length) input = zipSync(archive, { level: 1 });
    }
    const workbook = read(input, {
      type: "array",
      cellFormula: false,
      cellHTML: false,
      cellStyles: false,
      bookVBA: false,
    });
    const cells: RawCell[] = [];
    const sheets = workbook.SheetNames.map((name) => {
      const sheet = workbook.Sheets[name];
      const addresses = Object.keys(sheet).filter(
        (cell) => /^[A-Z]{1,3}[1-9]\d*$/.test(cell) && sheet[cell].v != null,
      );
      if (cells.length + addresses.length > 250000)
        throw new Error("The workbook has more than 250,000 populated cells.");
      const headers = addresses
        .filter((a) => /^[A-Z]+[1-6]$/.test(a))
        .slice(0, 24)
        .map((a) => a + " " + String(sheet[a].w ?? sheet[a].v));
      for (const cell of addresses)
        cells.push({
          sheet_name: name,
          cell,
          raw_text: String(sheet[cell].w ?? sheet[cell].v),
        });
      return { name, count: addresses.length, headers };
    });
    self.postMessage({ hash, sheets, cells, repairs } satisfies Preview);
  } catch (error) {
    self.postMessage({
      error:
        error instanceof Error
          ? error.message
          : "The workbook could not be read.",
    });
  }
};
