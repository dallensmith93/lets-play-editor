import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

test("upload → transcript → create → frame → captions → preview → export", async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const root = path.resolve(".."),
    folder = path.join(root, "data", "browser-test");
  mkdirSync(folder, { recursive: true });
  const video = path.join(folder, "browser-fixture.mp4");
  const ffmpeg = execFileSync(
    "python",
    ["-c", 'from backend.media import executable; print(executable("ffmpeg"))'],
    { cwd: root, encoding: "utf8" },
  ).trim();
  execFileSync(ffmpeg, [
    "-v",
    "error",
    "-y",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=size=640x360:rate=30",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000",
    "-t",
    "4",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    video,
  ]);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Shape your next episode." }),
  ).toBeVisible();
  await expect(page.locator(".capability-note")).toContainText("FFmpeg");
  await page.screenshot({
    path: "../data/browser-test/welcome.png",
    fullPage: true,
  });
  await page.locator("input[type=file]").first().setInputFiles(video);
  await expect(page.getByLabel("Project name")).toHaveValue("browser-fixture");
  const lib = await (await request.get("/api/library")).json();
  const project = lib.projects.find(
    (p: { name: string }) => p.name === "browser-fixture",
  );
  const transcript = path.join(folder, "transcript.json");
  writeFileSync(
    transcript,
    JSON.stringify({
      segments: [
        {
          start: 0,
          end: 2.8,
          text: "That was a close call!",
          words: [
            { start: 0.1, end: 0.4, text: "That" },
            { start: 0.5, end: 0.8, text: "was" },
            { start: 0.9, end: 1, text: "a" },
            { start: 1.2, end: 1.8, text: "close" },
            { start: 1.9, end: 2.6, text: "call!" },
          ],
        },
      ],
    }),
  );
  await page.locator("input[type=file]").nth(1).setInputFiles(transcript);
  await expect(page.getByRole("status")).toContainText("transcript imported");
  await page.getByRole("button", { name: /Create Shorts/ }).click();
  await page.getByLabel("Selection start", { exact: true }).fill("0");
  await page.getByLabel("Selection end", { exact: true }).fill("3");
  await page.getByRole("button", { name: "Create Short", exact: true }).click();
  await expect(page.getByRole("button", { name: "Keep it all" })).toBeVisible();
  await expect(page.locator(".phone-canvas")).toBeVisible();
  await page.getByRole("button", { name: "Your layout" }).click();
  const game = page.locator(".drag-box.draggable").first();
  const box = await game.boundingBox();
  if (!box) throw new Error("No draggable gameplay region");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 12);
  await page.mouse.up();
  await page.getByRole("button", { name: "Keep it all" }).click();
  await page.getByRole("button", { name: "Captions", exact: true }).click();
  await expect(page.getByLabel("Caption 1", { exact: true })).toHaveValue(
    "That was a close call!",
  );
  await page.getByRole("button", { name: "Details", exact: true }).click();
  await page.getByLabel("Title", { exact: true }).fill("A close call");
  await page.getByLabel("Opening text hook").fill("That was close!");
  await page.getByLabel("Approved for batch export").check();
  await page.getByRole("button", { name: "Save project", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Save project", exact: true }),
  ).toBeDisabled();
  await page.screenshot({
    path: "../data/browser-test/editor.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "Preview complete Short" }).click();
  await expect(page.locator("video.rendered-short")).toBeVisible({
    timeout: 60000,
  });
  await page.getByRole("button", { name: "Export Short MP4" }).click();
  await expect(
    page.getByRole("link", { name: "Download MP4" }).first(),
  ).toBeVisible({ timeout: 60000 });
  const href = await page
    .getByRole("link", { name: "Download MP4" })
    .first()
    .getAttribute("href");
  const downloaded = await request.get(href!);
  expect(downloaded.status()).toBe(200);
  expect((await downloaded.body()).length).toBeGreaterThan(10000);
  await page.reload();
  await page.getByRole("button", { name: /Create Shorts/ }).click();
  await expect(page.getByLabel("Title", { exact: true })).not.toBeVisible();
  await page.getByRole("button", { name: "Details", exact: true }).click();
  await expect(page.getByLabel("Title", { exact: true })).toHaveValue(
    "A close call",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: "../data/browser-test/mobile.png",
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBeTruthy();
  expect(errors).toEqual([]);
});
