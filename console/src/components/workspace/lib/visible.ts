// Control, direction and zero-width characters. Tab and newline are fine, and so is the mark that colours an emoji.
const HIDDEN = /(?![\t\n\uFE0F])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;
const SHORT: Record<string, string> = { "\r": "\\r", "\0": "\\0", "\x1b": "\\e" };

/** Writes characters that can hide or reorder text as escapes, so that what you read is what runs. */
export function visible(text: string): string {
  return text.replace(HIDDEN, (c) => SHORT[c] ?? `\\u{${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}}`);
}
