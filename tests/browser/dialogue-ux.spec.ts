import { expect, test, type Page } from "@playwright/test";
import { messages, LOCALES, type Messages } from "../../src/i18n/messages";
import type {} from "./fixture";
import { wav } from "./media";

async function openImporter(page: Page, t: Messages = messages.en) {
  await page.getByRole("button", { name: t.projects.button, exact: true }).click();
  await page.getByRole("button", { name: t.dialogue.importMenu, exact: true }).click();
  return page.getByRole("dialog", { name: t.dialogue.importTitle });
}

test("keyboard users can enter and dismiss the Projects menu and importer", async ({ page }) => {
  await page.goto("/tests/browser/");
  const projects = page.getByRole("button", { name: "Projects", exact: true });
  await projects.press("Enter");
  await expect(page.getByRole("button", { name: "New project", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("button", { name: "Import script…", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Import script" });
  await expect(dialog.getByRole("textbox", { name: "Script", exact: true })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(projects).toBeFocused();
  await projects.press("Enter");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Import script…", exact: true })).toBeHidden();
  await expect(projects).toBeFocused();
});

test("a pending script file cannot import stale text or replace a newer edit", async ({ page }) => {
  await page.addInitScript(() => {
    const read = File.prototype.text;
    File.prototype.text = function () {
      if (this.name === "unreadable.txt") return Promise.reject(new Error("Fixture read error"));
      if (this.name === "delayed.txt") {
        return new Promise((resolve) => {
          window.addEventListener("fixture-finish-read", () => { void read.call(this).then(resolve); }, { once: true });
        });
      }
      return read.call(this);
    };
  });
  await page.goto("/tests/browser/");
  const dialog = await openImporter(page);
  const textarea = dialog.getByRole("textbox", { name: "Script", exact: true });
  const file = dialog.locator('input[type="file"]');
  const submit = dialog.getByRole("button", { name: "Import", exact: true });
  await textarea.fill("Mia: Current draft.");
  await file.setInputFiles({ name: "unreadable.txt", mimeType: "text/plain", buffer: Buffer.from("") });
  await expect(dialog.getByRole("alert")).toHaveText("Could not read the file.");
  await expect(textarea).toHaveValue("Mia: Current draft.");
  await file.setInputFiles({
    name: "delayed.txt", mimeType: "text/plain", buffer: Buffer.from("Mia: File text."),
  });
  await expect(submit).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-finish-read")));
  await expect(textarea).toHaveValue("Mia: File text.");
  await expect(submit).toBeEnabled();
  await file.setInputFiles({
    name: "delayed.txt", mimeType: "text/plain", buffer: Buffer.from("Mia: Delayed replacement."),
  });
  await expect(submit).toBeDisabled();
  await textarea.fill("Mia: Latest edit.");
  await expect(submit).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-finish-read")));
  await submit.click();
  const contents = await page.evaluate(() => window.studioTest.store.getState().project.tracks
    .flatMap((track) => track.kind === "speaker" ? track.clips.map((clip) => clip.text) : []));
  expect(contents).toEqual(["Latest edit."]);
});

test("import waits for untimed legacy audio and appends after its measured end", async ({ page }) => {
  let releaseAudio!: () => void;
  const canLoad = new Promise<void>((resolve) => { releaseAudio = resolve; });
  await page.route("**/timing-pending.wav*", async (route) => {
    await canLoad;
    await route.fulfill({ contentType: "audio/wav", body: wav(8) });
  });
  await page.goto("/tests/browser/");
  await page.evaluate(() => {
    window.studioTest.store.getState().addTrack({
      id: "opening", kind: "audio", name: "Opening audio", sourcePath: "/timing-pending.wav", gainDb: 0,
    });
  });
  const dialog = await openImporter(page);
  const submit = dialog.getByRole("button", { name: "Import", exact: true });
  await dialog.getByRole("textbox", { name: "Script", exact: true }).fill("Mia: Episode begins.");
  try {
    await expect(submit).toBeDisabled();
  } finally {
    releaseAudio();
  }
  await expect(submit).toBeEnabled();
  await submit.click();
  const firstStart = await page.evaluate(() => {
    const speaker = window.studioTest.store.getState().project.tracks.find((track) => track.kind === "speaker");
    return speaker?.kind === "speaker" ? speaker.clips[0].startSec : null;
  });
  expect(firstStart).toBeCloseTo(8.3);
});

test("a missing legacy audio file still allows script import after reopening", async ({ page }) => {
  await page.route("**/missing-opening.wav*", (route) => route.fulfill({ status: 404 }));
  await page.goto("/tests/browser/");
  await page.evaluate(() => {
    window.studioTest.store.getState().addTrack({
      id: "opening", kind: "audio", name: "Opening audio", sourcePath: "/missing-opening.wav", gainDb: 0,
    });
  });
  await expect.poll(() => page.evaluate(() => (
    window.studioTest.store.getState().playbackAudioMetadata["track:opening"]?.durationSec
  ))).toBeNull();
  await page.evaluate(() => {
    const store = window.studioTest.store.getState();
    store.setProject(JSON.parse(JSON.stringify(store.project)));
  });
  const dialog = await openImporter(page);
  const submit = dialog.getByRole("button", { name: "Import", exact: true });
  await dialog.getByRole("textbox", { name: "Script", exact: true }).fill("Mia: Episode begins.");
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(dialog).toBeHidden();
});

for (const locale of LOCALES) {
  test("dialogue controls stay usable in a compact " + locale + " editor", async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 520 });
    await page.goto("/tests/browser/");
    const t = messages[locale];
    if (locale !== "en") {
      await page.getByRole("combobox", { name: messages.en.locale.selectorTitle }).click();
      await page.getByRole("option", { name: locale === "ru" ? "Русский" : "繁體中文", exact: true }).click();
    }
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    const importer = await openImporter(page, t);
    await importer.locator('input[type="file"]').setInputFiles({
      name: "scene.txt", mimeType: "text/plain",
      buffer: Buffer.from("小美：你好。今天要聊什麼？\n阿明：開始吧。"),
    });
    await expect(importer.getByText("小美, 阿明", { exact: true })).toBeVisible();
    await importer.getByRole("spinbutton", { name: t.dialogue.gap, exact: true }).fill("0");
    await importer.getByRole("button", { name: t.dialogue.import, exact: true }).click();
    await expect(importer).toBeHidden();
    const texts = await page.evaluate(() => window.studioTest.store.getState().project.tracks
      .flatMap((track) => track.kind === "speaker" ? track.clips.map((clip) => clip.text) : []));
    expect(texts).toEqual(["你好。", "今天要聊什麼？", "開始吧。"]);

    const trigger = page.getByRole("button", { name: t.dialogue.reflowButton, exact: true });
    expect(await trigger.evaluate((button) => (
      button.getBoundingClientRect().right - button.parentElement!.getBoundingClientRect().right
    ))).toBeLessThanOrEqual(1);
    await trigger.click();
    const reflow = page.getByRole("dialog", { name: t.dialogue.reflowTitle });
    await expect(reflow.getByRole("checkbox", { name: t.dialogue.selectAll, exact: true })).toBeDisabled();
    await expect(reflow.getByRole("button", { name: t.dialogue.applyReflow, exact: true })).toBeDisabled();
    const box = await reflow.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(720);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(520);
    await page.keyboard.press("Escape");
    await expect(reflow).toBeHidden();
    await expect(trigger).toBeFocused();
  });
}

test("reflow previews a partial selection and protects locked, resized and missing audio", async ({ page }) => {
  await page.route("**/scope-audio.wav*", (route) => route.fulfill({ contentType: "audio/wav", body: wav(1) }));
  await page.route("**/scope-missing.wav*", (route) => route.fulfill({ status: 404 }));
  await page.goto("/tests/browser/");
  await page.evaluate(() => {
    const store = window.studioTest.store.getState();
    store.addTrack({
      id: "speaker", name: "Mia", kind: "speaker",
      clips: [
        { id: "first", text: "First turn", startSec: 0, endSec: 1 },
        { id: "locked", text: "Locked turn", startSec: 1.5, endSec: 2.5, locked: true },
        { id: "last", text: "Selected later turn", startSec: 6, endSec: 7 },
        { id: "resized", text: "Resized turn", startSec: 7, endSec: 7.5 },
        { id: "missing", text: "Unavailable turn", startSec: 8, endSec: 9, renderedAudioPath: "/scope-missing.wav" },
      ].map((clip) => ({
        locked: false, renderedAudioPath: "/scope-audio.wav",
        trackId: "speaker", history: [], ...clip,
      })),
    });
  });
  const trigger = page.getByRole("button", { name: "Reflow dialogue…", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Reflow dialogue" });
  await expect(dialog.getByText("Resized", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Audio unavailable", { exact: true })).toBeVisible();
  for (const text of ["Locked turn", "Resized turn", "Unavailable turn"]) {
    await expect(dialog.getByRole("row").filter({ hasText: text }).getByRole("checkbox")).toBeDisabled();
  }
  await dialog.getByRole("checkbox", { name: /First turn/ }).press("Space");
  await dialog.getByRole("checkbox", { name: /Selected later turn/ }).press("Space");
  const last = dialog.getByRole("row").filter({ hasText: "Selected later turn" });
  await expect(last).toContainText("0:01.30");
  await expect(dialog.getByRole("status")).toContainText("Some clips overlap dialogue outside the selection.");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => window.studioTest.store.getState().project.tracks
    .flatMap((track) => track.kind === "speaker" ? track.clips.map((clip) => clip.startSec) : []))).toEqual([0, 1.5, 6, 7, 8]);
});

test("an episode-length import keeps alternating speaker order through autosave", async ({ page }) => {
  await page.goto("/tests/browser/");
  const dialogue = Array.from({ length: 120 }, (_, index) => {
    const speaker = index % 2 === 0 ? "Austin" : "Mia";
    return { speaker, text: "This is turn " + (index + 1) + "." };
  });
  const dialog = await openImporter(page);
  await dialog.getByRole("textbox", { name: "Script", exact: true })
    .fill(dialogue.map(({ speaker, text }) => speaker + ": " + text).join("\n"));
  await expect(dialog.getByText("120", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const saved = window.studioTest.saved.at(-1);
    return saved?.tracks.flatMap((track) => track.kind === "speaker"
      ? track.clips.map((clip) => ({ speaker: track.name, text: clip.text, startSec: clip.startSec }))
      : [])
      .sort((a, b) => a.startSec - b.startSec)
      .map(({ speaker, text }) => ({ speaker, text }));
  })).toEqual(dialogue);
});
