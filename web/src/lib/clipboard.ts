/**
 * Copy text that is still being fetched. Safari drops a `writeText` that runs after an await (the
 * click's user activation is gone by then), but it accepts a ClipboardItem whose content is a
 * promise, written synchronously inside the click. Chrome and Firefox take either; the fallback
 * covers browsers without ClipboardItem. Resolves to the text, or throws when the fetch failed;
 * `copied` is false when only the clipboard refused.
 */
export async function copyWhenReady(text: Promise<string>): Promise<{ text: string; copied: boolean }> {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    const blob = text.then((t) => new Blob([t], { type: "text/plain" }));
    const write = navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]).then(
      () => true,
      () => false,
    );
    const t = await text;
    if (await write) return { text: t, copied: true };
    return { text: t, copied: await navigator.clipboard.writeText(t).then(() => true, () => false) };
  }
  const t = await text;
  return { text: t, copied: (await navigator.clipboard?.writeText(t).then(() => true, () => false)) ?? false };
}
