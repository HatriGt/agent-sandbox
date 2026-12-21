(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  document.querySelector("button[aria-label='More actions']").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }));
  await sleep(400);
  [...document.querySelectorAll("[role='menuitem']")].find((el) => /Share/.test(el.textContent || "")).click();
  await sleep(1000);
  const tab = window.__TAB__ || "Markdown";
  [...document.querySelectorAll("[data-share-sheet] [role=radio]")].find((b) => b.textContent.includes(tab))?.click();
  await sleep(700);
  const s = document.querySelector("[data-share-sheet]");
  return { kind: s?.dataset.kind, link: s?.querySelector("[data-share-link]")?.dataset.shareLink, h: Math.round(s?.getBoundingClientRect().height ?? 0) };
})()
