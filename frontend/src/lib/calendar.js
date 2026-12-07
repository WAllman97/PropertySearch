// "Add to calendar" in the iPhone app: the iPhone's own New Event screen,
// filled in (ios/App/App/AddToCalendar.swift). The website keeps the .ics
// file instead.
import { registerPlugin } from "@capacitor/core";
import { isNativeApp } from "./platform";

const AddToCalendar = registerPlugin("AddToCalendar");

// { title, start: Date, end: Date, location, notes, url, alarmMinutes }.
// Resolves "added", "cancelled" or "unavailable" (not the app, or an older
// app build without the screen, so the caller falls back to the .ics file).
export async function addToPhoneCalendar({ title, start, end, location, notes, url, alarmMinutes }) {
  if (!isNativeApp) return "unavailable";
  try {
    const { added } = await AddToCalendar.add({
      title,
      start: start.getTime(),
      end: end.getTime(),
      location: location || undefined,
      notes: notes || undefined,
      url: url || undefined,
      alarmMinutes,
    });
    return added ? "added" : "cancelled";
  } catch (error) {
    if (error?.code === "DENIED") throw new Error("Calendar access is off for ViewPal. Turn it on in the iPhone's Settings → ViewPal.");
    if (error?.code === "UNIMPLEMENTED") return "unavailable";
    throw error;
  }
}
