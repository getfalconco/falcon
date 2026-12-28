import { newEvent } from "../flow";
import { EVENTS, type EventType } from "../model";

/** One box of every kind of event, with the values a new one has. */
export const EVENT_TYPES_UNDER_TEST = Object.keys(EVENTS) as EventType[];
export const body = (event: EventType) => newEvent(event);
