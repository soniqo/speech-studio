import { clipAudioPath, clipAudioVersion, type PlaybackAudioMetadata } from "./clipAudio";
import { withContentDuration, type Clip, type Project } from "../types/project";

const DURATION_TOLERANCE_SEC = 0.02;
const TIMING_TOLERANCE_SEC = 0.000001;

type ReflowExclusion = "locked" | "checkingAudio" | "audioUnavailable" | "resized";

export interface ReflowClip {
  clip: Clip;
  speaker: string;
  durationSec?: number;
  exclusion?: ReflowExclusion;
}

type ClipTiming = Pick<Clip, "startSec" | "endSec">;

export interface DialogueTimingChange {
  clipId: string;
  before: ClipTiming;
  after: ClipTiming;
}

export function dialogueClipsForReflow(project: Project, audio: PlaybackAudioMetadata): ReflowClip[] {
  const clips: ReflowClip[] = [];
  for (const track of project.tracks) {
    if (track.kind !== "speaker") continue;
    for (const clip of track.clips) {
      const path = clipAudioPath(clip);
      const metadata = audio[clip.id];
      const measured = path && metadata?.path === path && metadata.version === clipAudioVersion(clip)
        ? metadata.durationSec
        : undefined;
      const durationSec = measured ?? undefined;
      let exclusion: ReflowExclusion | undefined;
      if (clip.locked) exclusion = "locked";
      else if (!path || measured === null) exclusion = "audioUnavailable";
      else if (measured === undefined) exclusion = "checkingAudio";
      else if (Math.abs(clip.endSec - clip.startSec - measured) > DURATION_TOLERANCE_SEC) exclusion = "resized";
      clips.push({ clip, speaker: track.name, durationSec, exclusion });
    }
  }
  return clips.sort((a, b) => a.clip.startSec - b.clip.startSec);
}

function sameTiming(a: ClipTiming, b: ClipTiming): boolean {
  return Math.abs(a.startSec - b.startSec) < TIMING_TOLERANCE_SEC &&
    Math.abs(a.endSec - b.endSec) < TIMING_TOLERANCE_SEC;
}

export function planDialogueReflow(clips: ReflowClip[], selected: ReadonlySet<string>, gapSec: number) {
  const eligible = clips.filter((item) => !item.exclusion && selected.has(item.clip.id));
  const starts = new Map<string, number>();
  const changes: DialogueTimingChange[] = [];
  if (eligible.length < 2 || !Number.isFinite(gapSec) || gapSec < 0) {
    return { starts, changes, overlaps: false };
  }
  let startSec = eligible[0].clip.startSec;
  const stationary = clips.filter((item) => item.exclusion || !selected.has(item.clip.id));
  let overlaps = false;
  for (const { clip, durationSec } of eligible) {
    const endSec = startSec + durationSec!;
    if (!Number.isFinite(endSec) || endSec <= startSec) {
      return { starts: new Map<string, number>(), changes: [], overlaps: false };
    }
    const after = { startSec, endSec };
    starts.set(clip.id, startSec);
    if (!sameTiming(clip, after)) {
      changes.push({ clipId: clip.id, before: { startSec: clip.startSec, endSec: clip.endSec }, after });
    }
    // Export plays full takes, including takes that were resized on the timeline.
    overlaps ||= stationary.some(({ clip: other, durationSec: length }) => (
      startSec + TIMING_TOLERANCE_SEC < Math.max(other.endSec, other.startSec + (length ?? 0)) &&
      other.startSec + TIMING_TOLERANCE_SEC < endSec
    ));
    startSec = endSec + gapSec;
  }
  return { starts, changes, overlaps };
}

export function canUndoDialogueReflow(project: Project, changes: readonly DialogueTimingChange[]): boolean {
  if (changes.length === 0) return false;
  const positions = new Map(changes.map(({ clipId, after }) => [clipId, after]));
  for (const track of project.tracks) {
    if (track.kind !== "speaker") continue;
    for (const clip of track.clips) {
      const position = positions.get(clip.id);
      if (!position) continue;
      if (clip.locked || !sameTiming(clip, position)) return false;
      positions.delete(clip.id);
    }
  }
  return positions.size === 0;
}

export function applyDialogueTimings(
  project: Project,
  changes: readonly DialogueTimingChange[],
  position: "before" | "after",
): Project {
  const timings = new Map(changes.map((change) => [change.clipId, change[position]]));
  const tracks = project.tracks.map((track) =>
    track.kind === "speaker" && track.clips.some((clip) => timings.has(clip.id))
      ? {
          ...track,
          clips: track.clips.map((clip) => {
            const timing = timings.get(clip.id);
            return timing ? { ...clip, ...timing } : clip;
          }),
        }
      : track,
  );
  return withContentDuration({ ...project, tracks });
}
