import type { Project } from "../types/project";

export type DialogueSplit = "sentence" | "paragraph";

export interface DialogueLine {
  speaker: string | null;
  text: string;
}

const SPEAKER_PREFIX = /^ {0,3}(?:[-+*][ \t]+)?(?:\*\*([^*:：]+)[:：]\*\*|\*\*([^*:：]+)\*\*[:：]|([^*:：]+)[:：])[ \t]*(.*)$/u;
const SPEAKER_NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._'’\-]*$/u;
const MARKDOWN_DELIMITER = /^ {0,3}(?:#{1,6}\s|\x60{3,}|~{3,})/;
const CJK_CHARACTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const WORD_CHARACTER = /[\p{L}\p{M}\p{N}]/u;

function splitSentences(text: string, segmenter: Intl.Segmenter | null): string[] {
  const parts = segmenter
    ? Array.from(segmenter.segment(text), ({ segment }) => segment)
    : text.match(/[^.!?。！？]+(?:[.!?。！？]+["'’”»」』）]*)?|[.!?。！？]+/gu) ?? [text];
  // Keep a paired emotion marker and all the sentences it encloses together.
  const styledRanges = Array.from(text.matchAll(/<([\w-]+)>.*?<\/\1>/gu), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
  }));
  const result: string[] = [];
  let start = 0;
  let end = 0;
  for (const part of parts) {
    end += part.length;
    if (styledRanges.some((range) => range.start < end && end < range.end)) continue;
    const sentence = text.slice(start, end).trim();
    start = end;
    if (sentence) result.push(sentence);
  }
  return result;
}

export function parseDialogueScript(script: string, split: DialogueSplit, locale: string): DialogueLine[] {
  const segmenter = split === "sentence" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(locale, { granularity: "sentence" })
    : null;
  const result: DialogueLine[] = [];
  let speaker: string | null = null;
  let paragraph: string[] = [];

  function flush() {
    const text = paragraph.join(" ").trim();
    paragraph = [];
    if (!text) return;
    for (const clipText of split === "sentence" ? splitSentences(text, segmenter) : [text]) {
      result.push({ speaker, text: clipText });
    }
  }

  for (const line of script.replace(/^\uFEFF/, "").split(/\r\n?|\n/)) {
    const text = line.trim();
    if (!text || MARKDOWN_DELIMITER.test(line)) {
      flush();
      continue;
    }
    const match = line.match(SPEAKER_PREFIX);
    if (match) {
      const name = (match[1] ?? match[2] ?? match[3]).trim().replace(/\s+/g, " ").normalize("NFC");
      if (SPEAKER_NAME.test(name) && /\p{L}/u.test(name) && !match[4].startsWith("//")) {
        flush();
        speaker = name;
        if (match[4].trim()) paragraph.push(match[4].trim());
        continue;
      }
    }
    paragraph.push(text);
  }
  flush();
  return result;
}

export function estimateDialogueDuration(text: string): number {
  let cjkCharacters = 0;
  let words = 0;
  let inWord = false;
  for (const [character, marker] of text.matchAll(/(<[^<>]+>|\[[^\[\]]+\])|./gsu)) {
    if (marker) continue;
    if (CJK_CHARACTER.test(character)) {
      cjkCharacters += 1;
      inWord = false;
      continue;
    }
    const wordCharacter = WORD_CHARACTER.test(character);
    if (wordCharacter && !inWord) words += 1;
    inWord = wordCharacter;
  }
  return Math.max(1, words / 2.5 + cjkCharacters / 5);
}

export function defaultDialogueSpeaker(
  project: Project,
  lines: readonly DialogueLine[],
  speakerName: (index: number) => string,
): string {
  const existingSpeakers = project.tracks.filter((track) => track.kind === "speaker");
  const names = new Set([...existingSpeakers.map((track) => track.name), ...lines.map((line) => line.speaker)]);
  let index = existingSpeakers.length + 1;
  while (names.has(speakerName(index))) index += 1;
  return speakerName(index);
}
