import { chromium, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import xlsx from "xlsx";
const headers = await readFile(
  new URL("../out/_headers", import.meta.url),
  "utf8",
);
const policies = new Map(
  headers
    .split("\n\n")
    .slice(1)
    .map((block) => {
      const [route, policy] = block.split("\n");
      return [route, policy.replace("  Content-Security-Policy: ", "")];
    }),
);
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM_PATH === undefined
      ? "/usr/bin/chromium"
      : process.env.CHROMIUM_PATH || undefined,
  headless: true,
  args: ["--no-sandbox"],
});
const baseURL = process.env.ADLER_TEST_URL || "http://127.0.0.1:3000";
try {
  const page = await browser.newPage({
    baseURL,
    viewport: { width: 1440, height: 960 },
  });
  const errors = [];
  page.setDefaultTimeout(8000);
  await page.route("**/*", async (route) => {
    const policy = policies.get(new URL(route.request().url()).pathname);
    if (!policy || route.request().resourceType() !== "document")
      return route.continue();
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), "content-security-policy": policy },
    });
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  await page
    .getByLabel("Key objectives")
    .fill("Review 디자인 with engineering");
  await page
    .getByRole("button", { name: "Slack preview", exact: true })
    .click();
  await expect(page.locator("pre")).toContainText("Review 디자인");
  await page.getByRole("button", { name: "Start Work", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Work session in progress" }),
  ).toBeVisible();
  await page.getByLabel("Task 1 result", { exact: true }).selectOption("o");
  await page.getByRole("button", { name: "End Work", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "You’ve closed your workday" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Daily Logs" }).click();
  await expect(page.getByText("Review 디자인 with engineering")).toBeVisible();

  await page.getByRole("link", { name: "My Week", exact: true }).click();
  await page.getByRole("link", { name: "Next week" }).click();
  await page.getByRole("link", { name: "Next week" }).click();
  await page.getByRole("button", { name: "Add goal", exact: true }).click();
  await page.getByLabel("Goal title").fill("Plan next release");
  await expect(page.getByText("Draft saved", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close dialog" }).click();
  await expect(
    page.getByRole("link", { name: "Plan next release" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Submit plan" }).click();
  await expect(page.getByText("Plan submitted", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Plan next release" }).click();
  await page.getByRole("button", { name: "Comments", exact: true }).click();
  await page
    .getByLabel("Comment", { exact: true })
    .fill("Ready for the next meeting.");
  await page.getByRole("button", { name: "Post comment", exact: true }).click();
  await expect(
    page.getByText("Ready for the next meeting.", { exact: true }),
  ).toBeVisible();

  await page.getByRole("link", { name: /Approvals/ }).click();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "No pending requests" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Team Dashboard", exact: true }).click();
  await page.getByRole("button", { name: "Meeting view" }).click();
  await expect(
    page.getByRole("heading", { name: "Weekly meeting" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Confirm keyboard QA coverage" }),
  ).toBeVisible();

  await page.getByRole("link", { name: "My Week", exact: true }).click();
  await page
    .getByRole("link", { name: "Finalize onboarding designs", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Edit ownership and collaborators" })
    .click();
  await page.getByLabel("Owner", { exact: true }).selectOption("jun");
  await page
    .getByLabel("Reason for change")
    .fill("Jun is leading the handoff.");
  await page
    .getByRole("button", { name: "Request change", exact: true })
    .click();
  await expect(
    page.getByText("Pending request", { exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: /Approvals/ }).click();
  await expect(page.getByText(/Jun Park/)).toBeVisible();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "No pending requests" }),
  ).toBeVisible();

  const workbook = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(
    workbook,
    xlsx.utils.aoa_to_sheet([
      ["Owner", "목표"],
      ["Maya", "Plan release"],
    ]),
    " W232",
  );
  await page.goto("/admin/import/");
  await page.getByLabel("Workbook", { exact: true }).setInputFiles({
    name: "fictional.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: xlsx.write(workbook, { bookType: "xlsx", type: "buffer" }),
  });
  await page.getByRole("button", { name: "Scan workbook" }).click();
  await expect(page.getByText("4 populated cells scanned.")).toBeVisible();
  await expect(page.getByText(/목표/)).toBeVisible();

  const mobile = await browser.newPage({
    baseURL,
    viewport: { width: 360, height: 800 },
    isMobile: true,
    hasTouch: true,
  });
  await mobile.goto("/today/");
  await expect(
    mobile.getByRole("heading", { name: "Today", exact: true }),
  ).toBeVisible();
  await expect(
    mobile.getByRole("button", { name: "Start Work", exact: true }),
  ).toBeVisible();
  const overflow = await mobile.evaluate(
    () => document.documentElement.scrollWidth > innerWidth,
  );
  if (overflow) throw new Error("Mobile page overflows horizontally");
  if (errors.length) throw new Error(errors.join("\n"));
  console.log("Browser workflows passed on desktop and mobile");
} finally {
  await browser.close();
}
