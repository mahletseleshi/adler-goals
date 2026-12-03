import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const root = new URL("../", import.meta.url);
const read = (name) => readFile(new URL(name, root), "utf8");
const db = await PGlite.create();

async function runPsqlFixture(source) {
  let sql = "";
  const variables = new Map();
  for (let line of source.split("\n")) {
    if (line.startsWith("\\")) {
      const macro = /^\\set (as_\w+) '(.*)'$/.exec(line);
      if (macro) variables.set(macro[1], macro[2].replaceAll("''", "'"));
      continue;
    }
    line = line.replace(/^:(as_\w+)$/, (_, name) => variables.get(name));
    line = line.replace(
      /:'(\w+)'/g,
      (_, name) =>
        "'" + String(variables.get(name)).replaceAll("'", "''") + "'",
    );
    const capture = / as (\w+) \\gset$/.exec(line);
    if (!capture) {
      sql += line + "\n";
      continue;
    }
    await db.exec(sql);
    const { rows } = await db.query(line.replace(" \\gset", ""));
    variables.set(capture[1], rows[0][capture[1]]);
    sql = "";
  }
  await db.exec(sql);
}
try {
  await db.exec(await read("tests/adler_goals_local_auth_stub.sql"));
  await db.exec(
    "create table auth.identities (user_id uuid, provider text, provider_id text, identity_data jsonb)",
  );
  for (const file of (
    await readdir(new URL("supabase/migrations/", root))
  ).sort()) {
    try {
      await db.exec(await read("supabase/migrations/" + file));
    } catch (error) {
      throw new Error(file + ": " + error.message);
    }
  }
  await runPsqlFixture(await read("tests/adler_goals_schema_tests.sql"));
  const { rows } = await db.query("select name,ok from t_results order by n");
  for (const { name, ok } of rows) console.log((ok ? "PASS " : "FAIL ") + name);
  if (rows.some((row) => !row.ok)) process.exitCode = 1;
  else console.log(rows.length + " supplied database checks passed");
  await db.exec(await read("tests/app.sql"));
  console.log("Application database checks passed");
} catch (error) {
  console.error(error.message, error.detail || "", error.where || "");
  process.exitCode = 1;
} finally {
  await db.close();
}
