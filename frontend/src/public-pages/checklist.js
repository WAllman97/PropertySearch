// /house-viewing-checklist: the page is complete HTML without this script.
// This adds the print button, remembers ticks on this device, shows how many
// are ticked (overall and per section) and highlights the section you're in.
const KEY = "vp:viewing-checklist";
const sections = [...document.querySelectorAll("#checklist > section")];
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

// "3/6" next to each section heading, and the bar at the top.
const counts = sections.map((section) => {
  const count = document.createElement("span");
  count.className = "count";
  section.querySelector("h2").append(count);
  return { count, boxes: [...section.querySelectorAll("input[type=checkbox]")] };
});
const progress = document.getElementById("progress");
const progressText = document.getElementById("progress-text");
const progressFill = document.getElementById("progress-fill");

function showProgress() {
  for (const { count, boxes: own } of counts) {
    const done = own.filter((box) => box.checked).length;
    count.textContent = `${done}/${own.length}`;
    count.classList.toggle("done", done === own.length);
  }
  const done = boxes.filter((box) => box.checked).length;
  progressText.textContent = `${done} of ${boxes.length} ticked`;
  progressFill.style.width = `${(done / boxes.length) * 100}%`;
  progress.hidden = false;
}

const saved = load();
for (const box of boxes) {
  if (saved[box.name]) box.checked = true;
  box.addEventListener("change", () => {
    save();
    showProgress();
  });
}
showProgress();

document.getElementById("print-checklist")?.addEventListener("click", () => window.print());
document.getElementById("clear-checklist")?.addEventListener("click", () => {
  for (const box of boxes) box.checked = false;
  save();
  showProgress();
});

// Highlight the section on screen in the swipeable row, and keep it in view.
const toc = document.querySelector(".toc");
const links = new Map([...toc.querySelectorAll("a")].map((a) => [a.hash.slice(1), a]));
let current = null;

function setCurrent(id) {
  if (id === current) return;
  current = id;
  for (const [key, link] of links) {
    if (key === id) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
  const link = links.get(id);
  if (link) {
    // Scroll only the row sideways, never the page.
    const left = link.offsetLeft - (toc.clientWidth - link.offsetWidth) / 2;
    toc.scrollTo({ left: Math.max(0, left), behavior: "smooth" });
  }
}

if ("IntersectionObserver" in window) {
  const visible = new Set();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      // The first section (in page order) inside the band near the top.
      const first = sections.find((section) => visible.has(section));
      if (first) setCurrent(first.id);
    },
    // A band from just under the sticky bar to 60% down the screen.
    { rootMargin: "-110px 0px -40% 0px" }
  );
  for (const section of sections) observer.observe(section);
}
