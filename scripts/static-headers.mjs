import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd(), false);
const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL;
const connect = supabase ? " " + new URL(supabase).origin : "";
const root = "out";

async function htmlFiles(dir) {
  const files = await readdir(dir, { withFileTypes: true });
  const result = await Promise.all(
    files.map((file) => {
      const path = join(dir, file.name);
      return file.isDirectory()
        ? htmlFiles(path)
        : file.name.endsWith(".html")
          ? [path]
          : [];
    }),
  );
  return result.flat();
}

const groups = [
  "/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: DENY",
];
for (const file of await htmlFiles(root)) {
  const html = await readFile(file, "utf8");
  const hashes = new Set(
    Array.from(
      html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g),
      (match) =>
        match[1]
          ? "'sha256-" +
            createHash("sha256").update(match[1]).digest("base64") +
            "'"
          : "",
    ).filter(Boolean),
  );
  const route = "/" + relative(root, file).replace(/index\.html$/, "");
  const policy = [
    "default-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "script-src 'self' " + [...hashes].join(" "),
    "worker-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'" + connect,
  ].join("; ");
  if (policy.length + route.length > 1850)
    throw new Error("CSP header exceeds the Cloudflare budget for " + route);
  groups.push(route + "\n  Content-Security-Policy: " + policy);
}
await writeFile(join(root, "_headers"), groups.join("\n\n") + "\n");
