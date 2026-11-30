// The phone's own voice (Web Speech API) for the spoken get-off alerts (lib/spoken-alerts.ts), in
// English, a British voice when the phone has one. iPhones speak only once a page has spoken inside
// a tap: Start, Resume and the first touch of the trip screen say nothing, silently, to allow it.
// Where the browser has no voice, nothing happens, and Settings has no switch for it.

/** Whether this browser can speak. */
export function canSpeak(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance === "function";
}

/** en-GB first, then any English voice; null lets the browser choose by the language. */
function englishVoice(): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  const lang = (v: SpeechSynthesisVoice) => v.lang.replace("_", "-").toLowerCase();
  return voices.find((v) => lang(v) === "en-gb") ?? voices.find((v) => lang(v).startsWith("en")) ?? null;
}

/** Says it now, cutting off anything still being said, with a buzz where the phone can (not iPhones). */
export function speak(text: string): void {
  if (!canSpeak()) return;
  const utterance = new window.SpeechSynthesisUtterance(text);
  const voice = englishVoice();
  utterance.lang = voice?.lang ?? "en-GB";
  if (voice) utterance.voice = voice;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(utterance);
  navigator.vibrate?.([200, 100, 200]);
}

/** Inside a tap: a silent utterance, so the phone lets the page speak later. */
export function primeSpeech(): void {
  if (!canSpeak()) return;
  const utterance = new window.SpeechSynthesisUtterance(" ");
  utterance.volume = 0;
  window.speechSynthesis.speak(utterance);
}

/** Nothing more: paused, hidden, or the trip is over. True when it cut off something being said. */
export function stopSpeaking(): boolean {
  if (!canSpeak()) return false;
  const cut = window.speechSynthesis.speaking || window.speechSynthesis.pending;
  window.speechSynthesis.cancel();
  return cut;
}
