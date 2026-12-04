import { beforeEach, describe, expect, it } from "vitest";
import { canUndoDialogueReflow, dialogueClipsForReflow, planDialogueReflow } from "../lib/dialogueReflow";
import { parseDialogueScript } from "../lib/dialogueScript";
import { useProjectStore } from "./projectStore";
import type { Clip } from "../types/project";

const state = useProjectStore.getState;

function rendered(id: string, trackId: string, startSec: number, durationSec: number): Clip {
  return {
    id,
    trackId,
    startSec,
    endSec: startSec + durationSec,
    text: id,
    locked: false,
    renderedAudioPath: "/" + id + ".wav",
    history: [],
  };
}

function measure(clip: Clip, durationSec: number | null) {
  state().setPlaybackAudioMetadata(clip.id, { path: clip.renderedAudioPath!, version: clip.renderedAudioPath, durationSec });
}

function currentClips() {
  return dialogueClipsForReflow(state().project, state().playbackAudioMetadata);
}

beforeEach(() => {
  state().resetProject("Dialogue");
  state().setLocale("en");
  state().setSynthesisStatus("idle");
});

describe("script import", () => {
  it("appends after timed media, preserves the canvas, and keeps turns in order", () => {
    state().setTimelineLength(60);
    state().addTrack({ kind: "audio", id: "bed", name: "Music", sourcePath: "/bed.wav", durationSec: 8, gainDb: -12 });
    const existing = state().project.tracks[0];
    state().importDialogue(parseDialogueScript("Austin: First.\nMia: Second.\nAustin: Third.", "sentence", "en"), 0.3);

    expect(state().project.tracks[0]).toBe(existing);
    expect(state().project.durationSec).toBe(60);
    expect(state().project.tracks.map((track) => track.name)).toEqual(["Music", "Austin", "Mia"]);
    const clips = currentClips().map(({ clip }) => clip);
    expect(clips.map((clip) => clip.text)).toEqual(["First.", "Second.", "Third."]);
    expect(clips[0].startSec).toBeCloseTo(8.3);
    expect(clips[1].startSec).toBeCloseTo(clips[0].endSec + 0.3);
    expect(clips[2].startSec).toBeCloseTo(clips[1].endSec + 0.3);
  });

  it("places the first line at zero in a new project and handles a zero gap", () => {
    state().importDialogue(parseDialogueScript("A: First.\nB: Second.", "paragraph", "en"), 0);
    expect(currentClips().map(({ clip }) => [clip.startSec, clip.endSec])).toEqual([[0, 1], [1, 2]]);
  });

  it("leaves the project intact on empty import or an invalid gap", () => {
    const project = state().project;
    state().importDialogue([], 0.3);
    state().importDialogue([{ speaker: "A", text: "One" }], -1);
    expect(state().project).toBe(project);
  });
});

describe("dialogue reflow", () => {
  function fixture() {
    const a = rendered("a", "a-track", 1, 1);
    const b = rendered("b", "b-track", 6, 2);
    const locked = { ...rendered("locked", "b-track", 3, 1), locked: true };
    const trimmed = rendered("trimmed", "a-track", 0, 0.5);
    const missing = rendered("missing", "a-track", 9, 1);
    state().addTrack({ kind: "audio", id: "bed", name: "Music", sourcePath: "/bed.wav", durationSec: 14, gainDb: -10 });
    state().addTrack({ kind: "speaker", id: "a-track", name: "A", clips: [a, trimmed, missing] });
    state().addTrack({ kind: "speaker", id: "b-track", name: "B", clips: [b, locked] });
    for (const [clip, length] of [[a, 1], [b, 2], [locked, 1], [trimmed, 2], [missing, null]] as const) {
      measure(clip, length);
    }
    return { a, b, locked, trimmed, missing };
  }

  it("uses decoded durations across speakers, preserves other clip and media edits, and restores timings", () => {
    const { a, b, locked, trimmed, missing } = fixture();
    const project = state().project;
    const plan = planDialogueReflow(currentClips(), new Set([a.id, b.id, locked.id, trimmed.id, missing.id]), 0.3);
    expect(plan.changes).toEqual([
      { clipId: b.id, before: { startSec: 6, endSec: 8 }, after: { startSec: 2.3, endSec: 4.3 } },
    ]);
    expect(plan.overlaps).toBe(true);
    expect(state().applyDialogueReflow(project, state().playbackAudioMetadata, plan.changes)).toBe(true);
    expect(state().project.tracks[0]).toBe(project.tracks[0]);
    expect(currentClips().find(({ clip }) => clip.id === locked.id)?.clip).toBe(locked);
    expect(currentClips().find(({ clip }) => clip.id === trimmed.id)?.clip).toBe(trimmed);
    expect(currentClips().find(({ clip }) => clip.id === missing.id)?.clip).toBe(missing);

    state().updateClip(b.id, { text: "Edited wording" });
    state().undoDialogueReflow();
    expect(currentClips().find(({ clip }) => clip.id === b.id)?.clip).toEqual({ ...b, text: "Edited wording" });
    expect(state().lastDialogueReflow).toEqual([]);
  });

  it("rejects a stale preview and protects a timing edit made after reflow", () => {
    const { a, b } = fixture();
    const selected = new Set([a.id, b.id]);
    const project = state().project;
    const stale = planDialogueReflow(currentClips(), selected, 0);
    state().updateClip(b.id, { startSec: 7, endSec: 9 });
    expect(state().applyDialogueReflow(project, state().playbackAudioMetadata, stale.changes)).toBe(false);
    const plan = planDialogueReflow(currentClips(), selected, 0);
    expect(state().applyDialogueReflow(state().project, state().playbackAudioMetadata, plan.changes)).toBe(true);
    state().updateClip(b.id, { startSec: 11, endSec: 13 });
    expect(canUndoDialogueReflow(state().project, state().lastDialogueReflow)).toBe(false);
    state().undoDialogueReflow();
    expect(currentClips().find(({ clip }) => clip.id === b.id)?.clip.startSec).toBe(11);
  });

  it("waits for metadata from the active take when a render is replaced", () => {
    const { b } = fixture();
    state().updateClip(b.id, { renderedAudioPath: "/b-new.wav" });
    expect(currentClips().find(({ clip }) => clip.id === b.id)?.exclusion).toBe("checkingAudio");
  });
});
