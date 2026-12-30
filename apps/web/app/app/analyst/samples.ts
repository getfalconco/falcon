/**
 * SAMPLES, not real messages. Nothing here comes from a model, from an account or from the market: the chat has only
 * its look so far, and shows these fixed texts to everybody. Names, days and amounts are examples from the design.
 */

/** `about`: the company a message begins with, in bold. */
export type Message = { about?: string; text: string };

export const STARTED = "Today 21:39";

export const FIRST_MESSAGES: Message[] = [
  { text: "Quiet day. Two things in January are worth knowing now." },
  { about: "UnitedHealth", text: " closes on January 13. Its results come out on January 15, so this trade misses them by two days." },
  { about: "JPMorgan", text: " publishes its results on January 14, while you still hold it. You are down $598 on it." },
];

export const SUGGESTION = {
  title: "Read JPMorgan's last four results",
  text: "I can go through what they said and tell you what to look for on January 14.",
  /** What Start adds to the conversation. */
  request: { text: "Start with JPMorgan.", task: "Reading JPMorgan's last four results" },
};

export const QUESTION = "Can we keep UnitedHealth until the results?";

export const ANSWER: Message = { text: "Yes. I can't tell you which way it goes, and you are already down $720. If you still want to be in it that day, I can move the closing day." };

export const APPROVAL = {
  ticker: "UNH",
  title: "Move the closing day",
  from: "Wednesday, January 13",
  to: "Friday, January 15",
  /** What the card says after a button. No trade is touched. */
  no: "Left as it was. It closes on January 13.",
  yes: "Done. It now closes on January 15.",
};

/** The reply to everything that is written, and the task under it that never ends. */
export const REPLY = "On it.";
export const TASK = "Looking into it";
