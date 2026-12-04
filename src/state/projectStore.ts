import { create } from "zustand";
import {
  Clip,
  Project,
  Selection,
  SpeakerTrack,
  Track,
  Voice,
  contentEndSec,
  emptyProject,
  projectTimelineEnd,
  withContentDuration,
  migrateProject,
} from "../types/project";
import type { TtsEngineId, TtsEngineInfo } from "../ipc/commands";
import {
  detectInitialLocale,
  isDefaultProjectName,
  messages,
  storeLocale,
  type AppLocale,
} from "../i18n/messages";
import {
  defaultDialogueSpeaker,
  estimateDialogueDuration,
  type DialogueLine,
} from "../lib/dialogueScript";
import {
  applyDialogueTimings,
  canUndoDialogueReflow,
  type DialogueTimingChange,
} from "../lib/dialogueReflow";
import { hasPendingTrackDuration, type AudioMetadata, type PlaybackAudioMetadata } from "../lib/clipAudio";

interface TransportState {
  playing: boolean;
  positionSec: number;
  zoomPxPerSec: number;
}

export type ModelStatus = "idle" | "loading" | "ready" | "error";

export interface ModelLoadProgress {
  progress: number;
  percent: number;
  message: string;
  updatedAt: number;
}

interface ModelState {
  engine: TtsEngineId;
  /** Synthesis language id for engines that need one (Chatterbox `[lang]`). */
  language: string;
  /** Keep the user's choice when an intervening engine needs a fallback. */
  preferredLanguage?: string;
  engines: TtsEngineInfo[];
  status: ModelStatus;
  error?: string;
  loadingStartedAt?: number;
  lastLoadDurationSec?: number;
  progress?: ModelLoadProgress;
}

export interface DemoProgress {
  phase: "references" | "synthesis" | "done";
  current: number;
  total: number;
  message: string;
}

export interface SynthesisProgress {
  current: number;
  total: number;
  label: string;
  startedAt: number;
  lastElapsedSec?: number;
}

interface ProjectStore {
  locale: AppLocale;
  setLocale: (locale: AppLocale) => void;
  project: Project;
  selection: Selection;
  transport: TransportState;
  model: ModelState;
  setModelStatus: (status: ModelStatus, error?: string) => void;
  setModelProgress: (progress: Omit<ModelLoadProgress, "updatedAt">) => void;
  setTtsEngine: (engine: TtsEngineId) => void;
  setTtsLanguage: (language: string) => void;
  setAvailableTtsEngines: (engines: TtsEngineInfo[]) => void;

  demoProgress: DemoProgress | null;
  setDemoProgress: (p: DemoProgress | null) => void;

  synthesisStatus: "idle" | "running";
  synthesisProgress: SynthesisProgress | null;
  setSynthesisStatus: (s: "idle" | "running") => void;
  setSynthesisProgress: (p: SynthesisProgress | null) => void;

  setProject: (project: Project) => void;
  /** Explicit timeline length; clips still extend it when they run past it. */
  setTimelineLength: (sec: number) => void;
  setTrackDuration: (trackId: string, sourcePath: string, sec: number) => void;
  renameProject: (name: string) => void;
  resetProject: (name?: string) => void;

  // JSON snapshot of the project at last save/load; null = never saved this
  // session. Components derive dirty as:
  //   savedSnapshot ? JSON.stringify(project) !== savedSnapshot
  //                 : project has any content
  savedSnapshot: string | null;
  markSaved: (snapshot: string) => void;

  addTrack: (track: Track) => void;
  removeTrack: (trackId: string) => void;
  renameTrack: (trackId: string, name: string) => void;
  toggleTrackMuted: (trackId: string) => void;
  toggleTrackSolo: (trackId: string) => void;

  addClip: (clip: Clip) => void;
  updateClip: (clipId: string, patch: Partial<Clip> | ((clip: Clip) => Partial<Clip>)) => void;
  removeClip: (clipId: string) => void;

  importDialogue: (lines: readonly DialogueLine[], gapSec: number) => boolean;
  playbackAudioMetadata: PlaybackAudioMetadata;
  setPlaybackAudioMetadata: (itemId: string, metadata: AudioMetadata) => void;
  clearPlaybackAudioMetadata: (itemId: string) => void;
  lastDialogueReflow: readonly DialogueTimingChange[];
  applyDialogueReflow: (
    previewedProject: Project,
    previewedAudio: PlaybackAudioMetadata,
    changes: readonly DialogueTimingChange[],
  ) => boolean;
  undoDialogueReflow: () => void;

  addVoice: (voice: Voice) => void;
  removeVoice: (voiceId: string) => void;
  assignVoiceToTrack: (trackId: string, voiceId: string | undefined) => void;

  select: (selection: Selection) => void;

  setPlaying: (playing: boolean) => void;
  seek: (positionSec: number) => void;
  setZoom: (zoomPxPerSec: number) => void;
}

function findSpeakerTrack(project: Project, trackId: string): SpeakerTrack | undefined {
  const t = project.tracks.find((x) => x.id === trackId);
  return t && t.kind === "speaker" ? t : undefined;
}

function mapTracks(
  project: Project,
  trackId: string,
  fn: (track: Track) => Track,
): Track[] {
  return project.tracks.map((t) => (t.id === trackId ? fn(t) : t));
}

function mapSpeakerClips(
  project: Project,
  trackId: string,
  fn: (clips: Clip[]) => Clip[],
): Track[] {
  return project.tracks.map((t) =>
    t.kind === "speaker" && t.id === trackId ? { ...t, clips: fn(t.clips) } : t,
  );
}

function findClipTrack(project: Project, clipId: string): SpeakerTrack | undefined {
  for (const t of project.tracks) {
    if (t.kind === "speaker" && t.clips.some((c) => c.id === clipId)) return t;
  }
  return undefined;
}

function normalizeModelLanguage(
  engine: TtsEngineInfo | undefined,
  currentLanguage: string,
): string {
  if (!engine?.requiresLanguage || engine.languages.length === 0) {
    return currentLanguage;
  }
  return engine.languages.includes(currentLanguage)
    ? currentLanguage
    : engine.languages[0];
}

export const useProjectStore = create<ProjectStore>((set, get) => ({
  locale: detectInitialLocale(),
  setLocale: (locale) =>
    set((s) => {
      storeLocale(locale);
      const nextDefaultName = messages[locale].defaults.untitledProject;
      const project = isDefaultProjectName(s.project.name)
        ? { ...s.project, name: nextDefaultName }
        : s.project;
      const wasClean = s.savedSnapshot === JSON.stringify(s.project);
      const savedSnapshot =
        wasClean && project !== s.project ? JSON.stringify(project) : s.savedSnapshot;
      return { locale, project, savedSnapshot };
    }),
  project: emptyProject(messages[detectInitialLocale()].defaults.untitledProject),
  selection: { kind: "none" },
  transport: { playing: false, positionSec: 0, zoomPxPerSec: 100 },
  model: {
    engine: "cosyvoice",
    language: "en",
    engines: [],
    status: "idle",
  },
  setModelStatus: (status, error) =>
    set((s) => {
      const now = Date.now();
      const loadingStartedAt =
        status === "loading" ? now : s.model.loadingStartedAt;
      const lastLoadDurationSec =
        status === "ready" || status === "error"
          ? s.model.loadingStartedAt
            ? (now - s.model.loadingStartedAt) / 1000
            : s.model.lastLoadDurationSec
          : s.model.lastLoadDurationSec;
      return {
        model: {
          ...s.model,
          status,
          error,
          loadingStartedAt: status === "loading" ? loadingStartedAt : undefined,
          lastLoadDurationSec,
          progress:
            status === "loading"
              ? {
                  progress: 0,
                  percent: 0,
                  message: messages.en.model.preparingDownload,
                  updatedAt: now,
                }
              : undefined,
        },
      };
    }),
  setModelProgress: (progress) =>
    set((s) =>
      s.model.status === "loading"
        ? {
            model: {
              ...s.model,
              progress: { ...progress, updatedAt: Date.now() },
            },
          }
        : s,
    ),
  setTtsEngine: (engine) =>
    set((s) => {
      const nextEngine = s.model.engines.find((candidate) => candidate.id === engine);
      const preferredLanguage = s.model.preferredLanguage ?? s.model.language;
      const language = normalizeModelLanguage(nextEngine, preferredLanguage);
      return {
        model: {
          ...s.model,
          engine,
          language,
          preferredLanguage,
          error: undefined,
        },
      };
    }),
  setTtsLanguage: (language) =>
    set((s) => {
      const active = s.model.engines.find((candidate) => candidate.id === s.model.engine);
      if (!active?.requiresLanguage || !active.languages.includes(language)) {
        return s;
      }
      return {
        model: { ...s.model, language, preferredLanguage: language, error: undefined },
      };
    }),
  setAvailableTtsEngines: (engines) =>
    set((s) => {
      const active = engines.find((candidate) => candidate.id === s.model.engine);
      const preferredLanguage = s.model.preferredLanguage ?? s.model.language;
      const language = normalizeModelLanguage(active, preferredLanguage);
      return { model: { ...s.model, engines, language, preferredLanguage } };
    }),

  demoProgress: null,
  setDemoProgress: (p) => set(() => ({ demoProgress: p })),

  synthesisStatus: "idle",
  synthesisProgress: null,
  setSynthesisStatus: (synthesisStatus) => set(() => ({ synthesisStatus })),
  setSynthesisProgress: (synthesisProgress) => set(() => ({ synthesisProgress })),

  setTimelineLength: (sec) =>
    set((s) => {
      if (!Number.isFinite(sec)) return s;
      const canvasSec = Math.max(5, sec);
      const project = { ...s.project, canvasSec };
      return { project: { ...project, durationSec: projectTimelineEnd(project) } };
    }),
  setProject: (project) =>
    set((s) => ({
      project: migrateProject(project),
      selection: { kind: "none" },
      transport: { ...s.transport, playing: false, positionSec: 0 },
      playbackAudioMetadata: {},
      lastDialogueReflow: [],
    })),
  setTrackDuration: (trackId, sourcePath, sec) =>
    set((s) => {
      if (!Number.isFinite(sec) || sec <= 0) return s;
      const track = s.project.tracks.find((t) => t.id === trackId);
      if (!track || track.kind === "speaker" || track.sourcePath !== sourcePath || track.durationSec === sec) return s;
      return { project: withContentDuration({
        ...s.project,
        tracks: s.project.tracks.map((t) => t.id === trackId ? { ...t, durationSec: sec } : t),
      }) };
    }),
  resetProject: (name) =>
    set((s) => {
      const project = emptyProject(name ?? messages[s.locale].defaults.untitledProject);
      return {
        project,
        selection: { kind: "none" } as Selection,
        playbackAudioMetadata: {},
        lastDialogueReflow: [],
        // A fresh empty project is "clean" — never prompts to save.
        savedSnapshot: JSON.stringify(project),
      };
    }),

  savedSnapshot: null,
  markSaved: (snapshot) => set(() => ({ savedSnapshot: snapshot })),

  // Functional update: safe to call while synthesis is mutating clips —
  // a spread-from-render setProject({...project, name}) could clobber
  // concurrent clip updates with stale state.
  renameProject: (name) => set((s) => ({ project: { ...s.project, name } })),

  addTrack: (track) =>
    set((s) => ({
      project: withContentDuration({
        ...s.project,
        tracks: [...s.project.tracks, track],
      }),
    })),

  removeTrack: (trackId) =>
    set((s) => ({
      project: withContentDuration({
        ...s.project,
        tracks: s.project.tracks.filter((t) => t.id !== trackId),
      }),
      selection:
        s.selection.kind === "track" && s.selection.id === trackId
          ? { kind: "none" }
          : s.selection,
    })),

  renameTrack: (trackId, name) =>
    set((s) => ({
      project: { ...s.project, tracks: mapTracks(s.project, trackId, (t) => ({ ...t, name })) },
    })),
  toggleTrackMuted: (trackId) =>
    set((s) => ({
      project: {
        ...s.project,
        tracks: mapTracks(s.project, trackId, (t) =>
          t.kind === "video" ? t : { ...t, muted: !t.muted },
        ),
      },
    })),
  toggleTrackSolo: (trackId) =>
    set((s) => ({
      project: {
        ...s.project,
        tracks: mapTracks(s.project, trackId, (t) =>
          t.kind === "video" ? t : { ...t, solo: !t.solo },
        ),
      },
    })),

  addClip: (clip) =>
    set((s) => {
      const track = findSpeakerTrack(s.project, clip.trackId);
      if (!track) return s;
      return {
        project: withContentDuration({
          ...s.project,
          tracks: mapSpeakerClips(s.project, clip.trackId, (clips) => [...clips, clip]),
        }),
      };
    }),

  updateClip: (clipId, patch) =>
    set((s) => {
      const track = findClipTrack(s.project, clipId);
      if (!track) return s;
      // A synthesized clip may be longer than the initial timeline. Do not
      // keep the old duration: playback and exports would truncate the tail.
      const updatedTracks = mapSpeakerClips(s.project, track.id, (clips) =>
        clips.map((c) => (c.id === clipId ? { ...c, ...(typeof patch === "function" ? patch(c) : patch) } : c)),
      );
      return {
        project: withContentDuration({ ...s.project, tracks: updatedTracks }),
      };
    }),

  removeClip: (clipId) =>
    set((s) => {
      const track = findClipTrack(s.project, clipId);
      if (!track) return s;
      return {
        project: withContentDuration({
          ...s.project,
          tracks: mapSpeakerClips(s.project, track.id, (clips) =>
            clips.filter((c) => c.id !== clipId),
          ),
        }),
        selection:
          s.selection.kind === "clip" && s.selection.id === clipId
            ? { kind: "none" }
            : s.selection,
      };
    }),

  importDialogue: (lines, gapSec) => {
    const { project, locale, playbackAudioMetadata } = get();
    if (
      lines.length === 0 || !Number.isFinite(gapSec) || gapSec < 0 ||
      hasPendingTrackDuration(project, playbackAudioMetadata)
    ) return false;
    const endOfContent = contentEndSec(project);
    let startSec = endOfContent > 0 ? endOfContent + gapSec : 0;
    const tracks = new Map<string | null, SpeakerTrack>();
    const defaultSpeaker = defaultDialogueSpeaker(project, lines, messages[locale].defaults.speakerTrack);
    for (const { speaker, text } of lines) {
      const endSec = startSec + estimateDialogueDuration(text);
      if (!Number.isFinite(endSec) || endSec <= startSec) return false;
      let track = tracks.get(speaker);
      if (!track) {
        track = { kind: "speaker", id: crypto.randomUUID(), name: speaker ?? defaultSpeaker, clips: [] };
        tracks.set(speaker, track);
      }
      track.clips.push(newClip({ trackId: track.id, startSec, endSec, text }));
      startSec = endSec + gapSec;
    }
    set({ project: withContentDuration({ ...project, tracks: [...project.tracks, ...tracks.values()] }) });
    return true;
  },

  playbackAudioMetadata: {},
  setPlaybackAudioMetadata: (itemId, metadata) =>
    set((s) => {
      const current = s.playbackAudioMetadata[itemId];
      if (
        current?.path === metadata.path &&
        current.version === metadata.version &&
        current.durationSec === metadata.durationSec
      ) return s;
      return { playbackAudioMetadata: { ...s.playbackAudioMetadata, [itemId]: metadata } };
    }),
  clearPlaybackAudioMetadata: (itemId) =>
    set((s) => {
      if (!s.playbackAudioMetadata[itemId]) return s;
      const playbackAudioMetadata = { ...s.playbackAudioMetadata };
      delete playbackAudioMetadata[itemId];
      return { playbackAudioMetadata };
    }),
  lastDialogueReflow: [],
  applyDialogueReflow: (previewedProject, previewedAudio, changes) => {
    const state = get();
    if (
      changes.length === 0 || state.synthesisStatus === "running" ||
      state.project !== previewedProject || state.playbackAudioMetadata !== previewedAudio
    ) return false;
    set({
      project: applyDialogueTimings(state.project, changes, "after"),
      lastDialogueReflow: changes,
      transport: { ...state.transport, playing: false },
    });
    return true;
  },
  undoDialogueReflow: () =>
    set((s) => {
      if (s.synthesisStatus === "running" || !canUndoDialogueReflow(s.project, s.lastDialogueReflow)) return s;
      return {
        project: applyDialogueTimings(s.project, s.lastDialogueReflow, "before"),
        lastDialogueReflow: [],
        transport: { ...s.transport, playing: false },
      };
    }),

  addVoice: (voice) =>
    set((s) => ({ project: { ...s.project, voices: [...s.project.voices, voice] } })),

  // Removing a voice also unassigns it everywhere it's referenced (speaker
  // tracks and per-clip overrides) so nothing dangles; affected clips show
  // as voiceless and synthesis for them is disabled until reassigned.
  removeVoice: (voiceId) =>
    set((s) => ({
      project: {
        ...s.project,
        voices: s.project.voices.filter((v) => v.id !== voiceId),
        tracks: s.project.tracks.map((t) =>
          t.kind === "speaker"
            ? {
                ...t,
                voiceId: t.voiceId === voiceId ? undefined : t.voiceId,
                clips: t.clips.map((c) =>
                  c.voiceOverrideId === voiceId ? { ...c, voiceOverrideId: undefined } : c,
                ),
              }
            : t,
        ),
      },
      selection:
        s.selection.kind === "voice" && s.selection.id === voiceId
          ? { kind: "none" }
          : s.selection,
    })),

  assignVoiceToTrack: (trackId, voiceId) =>
    set((s) => ({
      project: {
        ...s.project,
        tracks: mapTracks(s.project, trackId, (t) =>
          t.kind === "speaker" ? { ...t, voiceId } : t,
        ),
      },
    })),

  select: (selection) => set({ selection }),

  setPlaying: (playing) => set((s) => ({ transport: { ...s.transport, playing } })),
  seek: (positionSec) => set((s) => ({ transport: { ...s.transport, positionSec } })),
  setZoom: (zoomPxPerSec) => set((s) => ({ transport: { ...s.transport, zoomPxPerSec } })),
}));

export function newClip(opts: {
  trackId: string;
  startSec: number;
  endSec: number;
  text?: string;

}): Clip {
  return {
    id: crypto.randomUUID(),
    trackId: opts.trackId,
    startSec: opts.startSec,
    endSec: opts.endSec,
    text: opts.text ?? "",

    locked: false,
    history: [],
  };
}
