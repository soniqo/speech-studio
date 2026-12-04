import { expect, test } from "@playwright/test";
import type {} from "./fixture";
import { wav } from "./media";

test.beforeEach(async ({ page }) => {
  await page.route("**/fixture-tone.wav*", route => route.fulfill({ contentType: "audio/wav", body: wav(20) }));
});

test("decoded audio extends a fresh canvas and plays through its real end", async ({ page }) => {
  await page.goto("/tests/browser/");
  await page.evaluate(() => {
    const store = window.studioTest.store.getState();
    store.resetProject("Audio");
    store.addTrack({ kind: "audio", id: "audio", name: "Audio", sourcePath: "/fixture-tone.wav", gainDb: 0 });
  });
  await expect.poll(() => page.evaluate(() => window.studioTest.store.getState().project.durationSec)).toBe(20);
  await page.evaluate(() => window.studioTest.store.getState().seek(4.9));
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.studioTest.store.getState().transport.positionSec)).toBeGreaterThan(5.2);
  expect(await page.evaluate(() => window.studioTest.store.getState().transport.playing)).toBe(true);
  await page.evaluate(() => window.studioTest.store.getState().seek(19.9));
  await expect.poll(() => page.evaluate(() => window.studioTest.store.getState().transport.playing)).toBe(false);
  expect(await page.evaluate(() => window.studioTest.store.getState().transport.positionSec)).toBe(20);
});

test("opening, editing, saving and reopening an older project retains its canvas", async ({ page }) => {
  await page.goto("/tests/browser/");
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await page.getByText("Legacy custom canvas", { exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.studioTest.store.getState().project.canvasSec)).toBe(60);
  await expect.poll(() => page.evaluate(() => {
    const state = window.studioTest.store.getState();
    return state.savedSnapshot === JSON.stringify(state.project);
  })).toBe(true);
  await page.locator("header input").fill("Edited legacy");
  await expect.poll(() => page.evaluate(() => window.studioTest.saved.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.studioTest.saved.at(-1)?.durationSec)).toBe(60);
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await page.getByRole("button", { name: "Edited legacy open now", exact: true }).click();
  expect(await page.evaluate(() => window.studioTest.store.getState().project.durationSec)).toBe(60);
});

test("imported dialogue survives synthesis, reflow, export and undo", async ({ page }) => {
  for (const length of [1, 2, 3]) {
    await page.route("**/dialogue-fixture-" + length + ".wav*", (route) =>
      route.fulfill({ contentType: "audio/wav", body: wav(length) }),
    );
  }
  await page.goto("/tests/browser/");
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await page.getByText("Legacy custom canvas", { exact: true }).click();
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await page.getByRole("button", { name: "Import script…", exact: true }).click();
  const importer = page.getByRole("dialog", { name: "Import script" });
  await expect(importer.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
  await importer.locator('input[type="file"]').setInputFiles({
    name: "episode.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# Episode\n**Austin:** Welcome to the show.\nMia: Thanks for having me.\nAustin: Let's get started."),
  });
  await expect(importer.getByText("Austin, Mia", { exact: true })).toBeVisible();
  await expect(importer.getByText("Clips are appended after existing content.")).toBeVisible();
  await importer.getByRole("button", { name: "Import", exact: true }).click();
  await expect(importer).toBeHidden();
  await expect(page.getByRole("button", { name: "Projects", exact: true })).toBeFocused();

  const starts = () => page.evaluate(() => {
    const tracks = window.studioTest.store.getState().project.tracks;
    return tracks.flatMap((track) => track.kind === "speaker" && track.id !== "speaker" ? track.clips : [])
      .sort((a, b) => a.startSec - b.startSec)
      .map((clip) => Number(clip.startSec.toFixed(2)));
  });
  const imported = [10.3, 12.2, 14.1];
  expect(await starts()).toEqual(imported);
  await page.evaluate(() => {
    const store = window.studioTest.store.getState();
    store.addVoice({
      id: "fixture-voice", name: "Fixture voice", sourceKind: "library",
      referenceAudioPath: "/example-reference.wav", referenceText: "Reference line.", createdAt: "2026-01-01",
    });
  });
  for (const speaker of ["Austin", "Mia"]) {
    await page.getByRole("button", { name: speaker + " Speaker", exact: true }).click();
    await page.getByRole("combobox").filter({ hasText: "— None —" }).click();
    await page.getByRole("option", { name: "Fixture voice", exact: true }).click();
  }
  await page.getByRole("button", { name: "Synthesize (3)", exact: true }).click();
  await expect.poll(() => page.evaluate(() => Object.values(window.studioTest.store.getState().playbackAudioMetadata)
    .map((item) => item?.durationSec).sort())).toEqual([1, 2, 3]);

  await page.getByRole("button", { name: "Reflow dialogue…", exact: true }).click();
  const reflow = page.getByRole("dialog", { name: "Reflow dialogue" });
  await expect(reflow.getByRole("checkbox", { name: /Words/ })).toBeDisabled();
  await reflow.getByRole("checkbox", { name: "Select all eligible clips" }).check();
  await expect(reflow.getByRole("row").filter({ hasText: "Thanks for having me." })).toContainText("0:13.60");
  await reflow.getByRole("button", { name: "Apply reflow", exact: true }).click();
  await expect(reflow).toBeHidden();
  const reflowed = [10.3, 13.6, 15.9];
  expect(await starts()).toEqual(reflowed);
  await expect.poll(() => page.evaluate(() => {
    const store = window.studioTest.store.getState();
    return store.savedSnapshot === JSON.stringify(store.project);
  })).toBe(true);

  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const call = window.studioTest.calls.find((item) => item.command === "export_project");
    const payload = call?.args as { args: { clips: Array<{ startSec: number }> } } | undefined;
    return payload?.args.clips.map(({ startSec }) => Number(startSec.toFixed(2))).sort((a, b) => a - b);
  })).toEqual(reflowed);

  await page.getByRole("button", { name: "Undo reflow", exact: true }).click();
  expect(await starts()).toEqual(imported);
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await page.getByRole("button", { name: "Legacy custom canvas open now", exact: true }).click();
  expect(await starts()).toEqual(imported);
  expect(await page.evaluate(() => window.studioTest.store.getState().project.durationSec)).toBe(60);
});

test("script paste previews split choices and Escape keeps the project as it was", async ({ page }) => {
  await page.goto("/tests/browser/");
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await page.getByRole("button", { name: "Import script…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import script" });
  await dialog.getByRole("textbox", { name: "Script", exact: true }).fill("Mia: One sentence. Another.");
  await expect(dialog.getByText("2", { exact: true })).toBeVisible();
  await dialog.getByRole("combobox", { name: "Split by" }).selectOption("paragraph");
  await expect(dialog.getByText("2", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Projects", exact: true })).toBeFocused();
  expect(await page.evaluate(() => window.studioTest.store.getState().project.tracks)).toEqual([]);
});

test("failed comparison loads retain the editor's recovery controls", async ({ page }) => {
  await page.goto("/tests/browser/");
  await expect.poll(() => page.evaluate(() => window.studioTest.store.getState().model.status)).toBe("ready");
  await page.getByRole("button", { name: "Compare voices", exact: true }).click();
  await page.evaluate(() => { window.studioTest.failLoad = true; });
  await page.getByRole("button", { name: "Download weights", exact: true }).first().click();
  await expect(page.getByRole("alert")).toContainText("Fixture model load failed");
  expect(await page.evaluate(() => window.studioTest.store.getState().model.status)).toBe("error");
  await expect(page.getByRole("button", { name: "Pick another model", exact: true })).toBeVisible();
});

test("shared startup picks a daemon-supported engine", async ({ page }) => {
  await page.goto("/tests/browser/?shared=1");
  await expect.poll(() => page.evaluate(() => window.studioTest.store.getState().model.status)).toBe("ready");
  expect(await page.evaluate(() => window.studioTest.calls.filter(call => call.command === "init_model").map(call => (call.args as { args: { engine: string } }).args.engine))).toEqual(["voxcpm2"]);
  await page.getByRole("button", { name: "Compare voices", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Shared Speech Runtime" })).toBeChecked();
});

test("Traditional Chinese track controls remain translated and reachable", async ({ page }) => {
  await page.goto("/tests/browser/");
  await page.getByRole("combobox", { name: "Interface language" }).click();
  await page.getByRole("option", { name: "繁體中文" }).click();
  await page.evaluate(() => {
    const store = window.studioTest.store.getState();
    store.addTrack({ kind: "audio", id: "audio", name: "Audio", sourcePath: "/fixture-tone.wav", gainDb: 0 });
    store.select({ kind: "track", id: "audio" });
  });
  await expect(page.getByRole("button", { name: "將音軌靜音" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "所有音軌", exact: true })).toBeVisible();
  const header = page.locator("header");
  const width = page.viewportSize()!.width;
  for (const button of await header.getByRole("button").all()) {
    const box = await button.boundingBox();
    if (box) expect(box.x + box.width).toBeLessThanOrEqual(width);
  }
});

test("comparison locale switches preserve synthesis input and localize navigation and errors", async ({ page }) => {
  await page.goto("/tests/browser/");
  await expect.poll(() => page.evaluate(() => window.studioTest.store.getState().model.status)).toBe("ready");
  await page.getByRole("button", { name: "Compare voices", exact: true }).click();
  const text = "Keep this text: молок+о and Kubernetes.";
  await page.getByRole("textbox", { name: "Text to synthesize", exact: true }).fill(text);
  let selector = "Interface language";
  for (const locale of [
    { option: "Русский", selector: "Язык интерфейса", heading: "Сравнение клонирования голоса", target: "Текст синтеза", navigation: "Сравнение голосов", format: "Формат экспорта аудио" },
    { option: "繁體中文", selector: "介面語言", heading: "聲音克隆比較", target: "要合成的文字", navigation: "音色比較", format: "音訊匯出格式" },
  ]) {
    await page.getByRole("combobox", { name: selector, exact: true }).click();
    await page.getByRole("option", { name: locale.option, exact: true }).click();
    selector = locale.selector;
    await expect(page.getByRole("heading", { name: locale.heading, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: locale.navigation, exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("textbox", { name: locale.target, exact: true })).toHaveValue(text);
    await expect(page.getByRole("combobox", { name: locale.format, exact: true })).toBeVisible();
  }
  await page.getByRole("button", { name: "全部合成", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("請選擇音色、輸入文字，並至少選擇一個模型。");
  expect(await page.evaluate(() => window.studioTest.calls.filter(call => call.command === "init_model").length)).toBe(1);
});
