import type { FiledEvent } from "./types";

/** What happened, in a few plain English words that are true for every filing of the type. */
export const titleOf = (event: Pick<FiledEvent, "type" | "form" | "items" | "evidence">): string => event.type[0].toUpperCase() + event.type.slice(1);
