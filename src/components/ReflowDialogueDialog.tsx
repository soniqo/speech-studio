import { useMemo, useState, type RefObject } from "react";
import { DialogueDialog, DialogueGapField, DEFAULT_DIALOGUE_GAP, dialogueGap } from "./DialogueDialog";
import { useI18n } from "../i18n/useI18n";
import { dialogueClipsForReflow, planDialogueReflow } from "../lib/dialogueReflow";
import { useProjectStore } from "../state/projectStore";
import { Button } from "./ui/button";

function formatStart(seconds: number): string {
  const ticks = Math.round(seconds * 100);
  const minutes = Math.floor(ticks / 6000);
  const remainder = ((ticks % 6000) / 100).toFixed(2).padStart(5, "0");
  return minutes + ":" + remainder;
}

export function ReflowDialogueDialog({ onClose, returnFocus }: {
  onClose: () => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
}) {
  const { messages: t } = useI18n();
  const project = useProjectStore((s) => s.project);
  const audio = useProjectStore((s) => s.playbackAudioMetadata);
  const synthesisBusy = useProjectStore((s) => s.synthesisStatus === "running");
  const applyReflow = useProjectStore((s) => s.applyDialogueReflow);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [gap, setGap] = useState(DEFAULT_DIALOGUE_GAP);
  const clips = useMemo(() => dialogueClipsForReflow(project, audio), [project, audio]);
  const eligible = clips.filter(({ exclusion }) => !exclusion);
  const count = eligible.filter(({ clip }) => selected.has(clip.id)).length;
  const allSelected = eligible.length > 0 && count === eligible.length;
  const gapSec = dialogueGap(gap);
  const plan = useMemo(() => planDialogueReflow(clips, selected, gapSec), [clips, selected, gapSec]);
  const checkboxClass = "h-4 w-4 shrink-0 accent-primary focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <DialogueDialog
      title={t.dialogue.reflowTitle}
      description={t.dialogue.reflowDescription}
      onClose={onClose}
      returnFocus={returnFocus}
    >
      <form className="grid gap-4" onSubmit={(event) => {
        event.preventDefault();
        if (applyReflow(project, audio, plan.changes)) onClose();
      }}>
        <div className="grid items-end gap-3 sm:grid-cols-2">
          <DialogueGapField value={gap} onChange={setGap} />
          <p className="self-center text-sm text-muted-foreground" aria-live="polite">
            {t.dialogue.selectedClips} <strong className="ml-1 text-foreground">{count}</strong>
          </p>
        </div>
        <div className="max-h-72 overflow-auto rounded-md border border-border">
          <table className="w-full table-fixed text-left text-sm">
            <thead className="sticky top-0 bg-popover text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="p-2">
                  <label className="flex min-h-7 items-center gap-2">
                    <input
                      ref={(input) => { if (input) input.indeterminate = count > 0 && !allSelected; }}
                      type="checkbox"
                      className={checkboxClass}
                      disabled={eligible.length === 0}
                      checked={allSelected}
                      onChange={(event) => setSelected(new Set(event.target.checked ? eligible.map(({ clip }) => clip.id) : []))}
                    />
                    {t.dialogue.selectAll}
                  </label>
                </th>
                <th scope="col" className="w-24 p-2">{t.dialogue.currentStart}</th>
                <th scope="col" className="w-24 p-2">{t.dialogue.newStart}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/60">
              {clips.map(({ clip, speaker, exclusion }) => {
                const newStart = plan.starts.get(clip.id);
                return (
                  <tr key={clip.id}>
                    <td className="p-2">
                      <label className="flex min-h-8 items-center gap-2">
                        <input
                          type="checkbox"
                          className={checkboxClass}
                          checked={!exclusion && selected.has(clip.id)}
                          disabled={!!exclusion}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setSelected((previous) => {
                              const next = new Set(previous);
                              if (checked) next.add(clip.id);
                              else next.delete(clip.id);
                              return next;
                            });
                          }}
                        />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{speaker}</span>
                          <span className="block truncate text-xs text-muted-foreground">{clip.text}</span>
                          {exclusion && <span className="block text-xs text-muted-foreground">{t.dialogue[exclusion]}</span>}
                        </span>
                      </label>
                    </td>
                    <td className="p-2 font-mono tabular-nums">{formatStart(clip.startSec)}</td>
                    <td className="p-2 font-mono tabular-nums">{newStart === undefined ? "—" : formatStart(newStart)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {plan.overlaps && <p className="text-sm text-amber-300" role="status">{t.dialogue.overlap}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>{t.compare.cancel}</Button>
          <Button type="submit" disabled={synthesisBusy || plan.changes.length === 0}>{t.dialogue.applyReflow}</Button>
        </div>
      </form>
    </DialogueDialog>
  );
}
