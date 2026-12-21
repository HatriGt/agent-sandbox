(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const more = document.querySelector("button[aria-label='More actions']");
  if (!more) return "no more-actions button";
  more.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, pointerType: "mouse" }));
  await sleep(400);
  const item = [...document.querySelectorAll("[role='menuitem']")].find((el) => /Share & export/.test(el.textContent || ""));
  if (!item) return "no share item; menu: " + [...document.querySelectorAll("[role='menuitem']")].map((e) => e.textContent).join(" | ");
  item.click();
  await sleep(1200);
  const rows = [...document.querySelectorAll("[data-share-row]")].map((r) => r.getAttribute("data-share-row") + ":" + (r.querySelector("[data-share-link]") ? "linked" : "none"));
  return rows.join(", ");
})()
