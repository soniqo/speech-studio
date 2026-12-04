import type { Clip, Project } from "../types/project";

export interface AudioMetadata {
  path: string;
  version?: string;
  durationSec: number | null;
}

export type PlaybackAudioMetadata = Readonly<Partial<Record<string, AudioMetadata>>>;

export function trackPlaybackId(trackId: string): string {
  return "track:" + trackId;
}

export function hasPendingTrackDuration(project: Project, audio: PlaybackAudioMetadata): boolean {
  return project.tracks.some((track) =>
    track.kind === "audio" && track.sourcePath &&
    !(Number.isFinite(track.durationSec) && (track.durationSec ?? 0) > 0) &&
    audio[trackPlaybackId(track.id)]?.path !== track.sourcePath,
  );
}

export function clipAudioPath(clip: Clip): string | undefined {
  return clip.renderedAudioPath ?? clip.history[0]?.audioPath;
}

export function clipAudioVersion(clip: Clip): string | undefined {
  const path = clipAudioPath(clip);
  if (!path) return undefined;
  return clip.history.find((take) => take.audioPath === path)?.id ?? clip.history[0]?.id ?? path;
}
