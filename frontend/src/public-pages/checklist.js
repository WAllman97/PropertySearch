// /house-viewing-checklist: the page is complete HTML without this script.
// This only adds the print button and remembers ticks on this device.
const KEY = "vp:viewing-checklist";
const boxes = [...document.querySelectorAll("#checklist input[type=checkbox]")];

function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}");
  } catch {
    return {};
  }
}

function save() {
  const ticked = {};
  for (const box of boxes) if (box.checked) ticked[box.name] = 1;
  try {
    localStorage.setItem(KEY, JSON.stringify(ticked));
  } catch {
    // Private browsing: ticks just aren't remembered.
  }
}

const saved = load();
for (const box of boxes) {
  if (saved[box.name]) box.checked = true;
  box.addEventListener("change", save);
}

document.getElementById("print-checklist")?.addEventListener("click", () => window.print());
document.getElementById("clear-checklist")?.addEventListener("click", () => {
  for (const box of boxes) box.checked = false;
  save();
});
