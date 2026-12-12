// Browser notifications and a short chime for download events.
import { settings } from "./state.js";

let audio;

function chime(event) {
  if (!settings.get("notifySound")) return;
  try {
    audio ||= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === "suspended") audio.resume();
    const notes = event === "error" ? [330, 247] : [660, 880];
    const t0 = audio.currentTime;
    notes.forEach((freq, i) => {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + i * 0.13);
      gain.gain.exponentialRampToValueAtTime(0.12, t0 + i * 0.13 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.13 + 0.22);
      osc.connect(gain).connect(audio.destination);
      osc.start(t0 + i * 0.13);
      osc.stop(t0 + i * 0.13 + 0.25);
    });
  } catch { /* audio is optional */ }
}

export async function enableNotifications() {
  if (!("Notification" in window)) return "unsupported";
  let permission = Notification.permission;
  if (permission === "default") permission = await Notification.requestPermission();
  return permission;
}

const EVENT_KEYS = {
  added: "notifyQueueAdded",
  done: "notifyComplete",
  error: "notifyError",
  queueDone: "notifyQueueDone",
};

export async function notify(event, title, body = "") {
  if (!settings.get("notifications")) return;
  const key = EVENT_KEYS[event];
  if (key && !settings.get(key)) return;
  chime(event);
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  if (document.visibilityState === "visible" && event === "added") return;
  const options = { body, icon: "mainimg.png", badge: "mainimg.png", tag: `vidaud-${event}` };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, options);
    else new Notification(title, options);
  } catch { /* notifications are optional */ }
}
