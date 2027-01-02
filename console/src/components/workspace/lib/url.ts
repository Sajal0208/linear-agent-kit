/** Only links a person would expect to click. Everything else, such as javascript: or file:, is dropped. */
export function safeUrl(url: string): string {
  try {
    const { protocol } = new URL(url);
    return protocol === "https:" || protocol === "http:" || protocol === "mailto:" ? url : "";
  } catch {
    return ""; // relative: a file name in the repo, not a page of this app
  }
}
