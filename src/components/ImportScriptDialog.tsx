import { useMemo, useRef, useState, type RefObject } from "react";
import { DialogueDialog, DialogueGapField, DEFAULT_DIALOGUE_GAP, dialogueGap } from "./DialogueDialog";
import { useI18n } from "../i18n/useI18n";
import { defaultDialogueSpeaker, parseDialogueScript, type DialogueSplit } from "../lib/dialogueScript";
import { hasPendingTrackDuration } from "../lib/clipAudio";
import { useProjectStore } from "../state/projectStore";
import { contentEndSec } from "../types/project";
import { Button } from "./ui/button";
import { Textarea } from "./ui/textarea";

export function ImportScriptDialog({ onClose, returnFocus }: {
  onClose: () => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
}) {
  const { locale, messages: t } = useI18n();
  const project = useProjectStore((s) => s.project);
  const waitingForAudio = useProjectStore((s) => hasPendingTrackDuration(s.project, s.playbackAudioMetadata));
  const importDialogue = useProjectStore((s) => s.importDialogue);
  const [script, setScript] = useState("");
  const [split, setSplit] = useState<DialogueSplit>("sentence");
  const [gap, setGap] = useState(DEFAULT_DIALOGUE_GAP);
  const [fileError, setFileError] = useState(false);
  const [readingFile, setReadingFile] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const fileRead = useRef(0);
  const lines = useMemo(() => parseDialogueScript(script, split, locale), [script, split, locale]);
  const fallbackSpeaker = defaultDialogueSpeaker(project, lines, t.defaults.speakerTrack);
  const speakers = Array.from(new Set(lines.map(({ speaker }) => speaker ?? fallbackSpeaker)));
  const gapSec = dialogueGap(gap);
  const busy = readingFile || waitingForAudio;
  const canImport = !busy && lines.length > 0 && Number.isFinite(gapSec);

  async function readScript(file: File) {
    const read = ++fileRead.current;
    setFileError(false);
    setReadingFile(true);
    try {
      const contents = await file.text();
      if (read === fileRead.current) setScript(contents);
    } catch {
      if (read === fileRead.current) setFileError(true);
    } finally {
      if (read === fileRead.current) setReadingFile(false);
    }
  }

  return (
    <DialogueDialog
      title={t.dialogue.importTitle}
      description={t.dialogue.importDescription}
      onClose={onClose}
      returnFocus={returnFocus}
    >
      <form className="grid gap-4" aria-busy={busy} onSubmit={(event) => {
        event.preventDefault();
        if (canImport && importDialogue(lines, gapSec)) onClose();
      }}>
        <label className="grid gap-1 text-sm">
          {t.dialogue.script}
          <Textarea
            className="h-40 resize-y"
            value={script}
            spellCheck={false}
            onChange={(event) => {
              fileRead.current += 1;
              setFileError(false);
              setReadingFile(false);
              setScript(event.target.value);
            }}
          />
        </label>
        <div>
          <input
            ref={fileInput}
            type="file"
            accept=".txt,.md,.markdown,text/plain,text/markdown"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void readScript(file);
            }}
          />
          <Button type="button" variant="outline" onClick={() => fileInput.current?.click()}>{t.dialogue.chooseFile}</Button>
          {fileError && <p className="mt-2 text-sm text-destructive" role="alert">{t.dialogue.fileError}</p>}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">
            {t.dialogue.splitBy}
            <select
              className="h-8 rounded-md border border-border bg-background px-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              value={split}
              onChange={(event) => setSplit(event.target.value === "paragraph" ? "paragraph" : "sentence")}
            >
              <option value="sentence">{t.dialogue.sentence}</option>
              <option value="paragraph">{t.dialogue.paragraph}</option>
            </select>
          </label>
          <DialogueGapField value={gap} onChange={setGap} />
        </div>
        {lines.length > 0 && (
          <div className="grid gap-1 rounded-md border border-border bg-background/50 px-3 py-2 text-sm">
            <dl className="flex flex-wrap gap-x-5 gap-y-1" aria-live="polite">
              <div className="flex gap-2"><dt>{t.dialogue.speakers}</dt><dd className="font-semibold">{speakers.length}</dd></div>
              <div className="flex gap-2"><dt>{t.dialogue.clips}</dt><dd className="font-semibold">{lines.length}</dd></div>
            </dl>
            <p className="max-h-20 overflow-auto break-words text-muted-foreground">{speakers.join(", ")}</p>
          </div>
        )}
        {contentEndSec(project) > 0 && <p className="text-sm text-muted-foreground">{t.dialogue.append}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t.compare.cancel}</Button>
          <Button type="submit" disabled={!canImport}>{t.dialogue.import}</Button>
        </div>
      </form>
    </DialogueDialog>
  );
}
