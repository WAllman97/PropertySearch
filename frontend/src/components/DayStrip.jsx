// A row of day buttons that scrolls sideways on a phone: "Sat / 6 / Dec",
// with an optional line under each (e.g. "4 times"). Used to pick viewing
// days without scrolling through every time on every day.

const london = (opts) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", ...opts });
const weekday = london({ weekday: "short" });
const dayNum = london({ day: "numeric" });
const month = london({ month: "short" });

// days: [{ key, date (Date), note? }]; isSelected(key) -> bool; onPick(key)
export default function DayStrip({ days, isSelected, onPick, label }) {
  return (
    <div className="day-strip" role="group" aria-label={label}>
      {days.map((d) => {
        const on = isSelected(d.key);
        return (
          <button
            type="button"
            key={d.key}
            className={`day-chip${on ? " selected" : ""}`}
            aria-pressed={on}
            onClick={() => onPick(d.key)}
          >
            <span className="day-chip-weekday">{weekday.format(d.date)}</span>
            <span className="day-chip-num">{dayNum.format(d.date)}</span>
            <span className="day-chip-month">{month.format(d.date)}</span>
            {d.note && <span className="day-chip-note">{d.note}</span>}
          </button>
        );
      })}
    </div>
  );
}
