import * as Dialog from "@radix-ui/react-dialog";
import type { ReactNode, RefObject } from "react";
import { useI18n } from "../i18n/useI18n";
import { Input } from "./ui/input";

export const DEFAULT_DIALOGUE_GAP = "0.3";

export function dialogueGap(value: string): number {
  const seconds = value.trim() ? Number(value) : NaN;
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : NaN;
}

export function DialogueGapField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { messages } = useI18n();
  return (
    <label className="grid gap-1 text-sm">
      {messages.dialogue.gap}
      <Input type="number" min={0} step="any" value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

export function DialogueDialog({
  title,
  description,
  onClose,
  returnFocus,
  children,
}: {
  title: string;
  description: string;
  onClose: () => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}) {
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[60] bg-black/65" />
        <Dialog.Content
          className="fixed left-1/2 top-1/2 z-[60] max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] max-w-2xl -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-lg border border-border bg-popover p-5 text-foreground shadow-xl"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnFocus.current?.focus();
          }}
        >
          <Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title>
          <Dialog.Description className="mt-1 mb-4 text-sm text-muted-foreground">{description}</Dialog.Description>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
