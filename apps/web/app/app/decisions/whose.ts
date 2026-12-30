import type { By } from "../overview";

/** Which of the two made a trade, in the words that every page has for it. */
export const whose = ({ name, version, deleted, hand }: By): { name: string; value: string } => (hand ? { name: "Decided", value: "By you" } : { name: "Workflow", value: `${name}, version ${version}${deleted ? ", deleted" : ""}` });
