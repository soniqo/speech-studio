import { describe, expect, it } from "vitest";
import { defaultDialogueSpeaker, estimateDialogueDuration, parseDialogueScript } from "./dialogueScript";
import { emptyProject } from "../types/project";

describe("parseDialogueScript", () => {
  it("keeps script order across repeated speakers and splits sentences", () => {
    const script = "\uFEFFAustin: Hello! Here is our topic.\r\nMia: Nice to be here.\r\nAustin: Let's begin.";
    expect(parseDialogueScript(script, "sentence", "en")).toEqual([
      { speaker: "Austin", text: "Hello!" },
      { speaker: "Austin", text: "Here is our topic." },
      { speaker: "Mia", text: "Nice to be here." },
      { speaker: "Austin", text: "Let's begin." },
    ]);
  });

  it("reads basic Markdown labels, wrapped lines, and paragraph breaks", () => {
    const script = "# A conversation\n- **Mia Chen:** First line.\nContinued here.\n\nNew paragraph.\n**Austin**: Last line.";
    expect(parseDialogueScript(script, "paragraph", "en")).toEqual([
      { speaker: "Mia Chen", text: "First line. Continued here." },
      { speaker: "Mia Chen", text: "New paragraph." },
      { speaker: "Austin", text: "Last line." },
    ]);
  });

  it("accepts full-width labels and keeps paired emotion tags intact", () => {
    const script = "小美：你好。今天要聊什麼？\n阿明：<soft>先別說。等一下。</soft>";
    expect(parseDialogueScript(script, "sentence", "zh-TW")).toEqual([
      { speaker: "小美", text: "你好。" },
      { speaker: "小美", text: "今天要聊什麼？" },
      { speaker: "阿明", text: "<soft>先別說。等一下。</soft>" },
    ]);
  });

  it("keeps unlabeled prose and ignores empty speaker turns", () => {
    expect(parseDialogueScript("Opening narration.\nAustin:\nMia: Closing line.", "paragraph", "en")).toEqual([
      { speaker: null, text: "Opening narration." },
      { speaker: "Mia", text: "Closing line." },
    ]);
    expect(parseDialogueScript("  \n# Title\nMia: ", "paragraph", "en")).toEqual([]);
  });
});

it("keeps the default speaker name distinct from imported and existing labels", () => {
  const project = emptyProject();
  project.tracks.push({ id: "speaker", kind: "speaker", name: "Speaker 2", clips: [] });
  const next = defaultDialogueSpeaker(project, [
    { speaker: "Speaker 3", text: "Hello" },
    { speaker: null, text: "Hello to you" },
  ], (index) => "Speaker " + index);
  expect(next).toBe("Speaker 4");
});

it("estimates mixed-script text while ignoring emotion markers and preserving word boundaries", () => {
  const plain = "One two three 四五。你好。";
  const marked = "<soft>One two</soft> th<soft>re</soft>e [laugh]四五。你好。";
  expect(estimateDialogueDuration(plain)).toBeCloseTo(2);
  expect(estimateDialogueDuration(marked)).toBe(estimateDialogueDuration(plain));
});
