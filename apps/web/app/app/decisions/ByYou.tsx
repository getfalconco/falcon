import type { By } from "../overview";
import styles from "./decisions.module.css";

/** Which of the two made a trade, in the words that every page has for it. */
export const whose = ({ name, version, deleted, hand }: By): { name: string; value: string } => (hand ? { name: "Decided", value: "By you" } : { name: "Workflow", value: `${name}, version ${version}${deleted ? ", deleted" : ""}` });

/** The mark of a trade by hand wherever it stands between those of the workflows. */
export default function ByYou({ by }: { by: By }) {
  return by.hand ? <span className={styles.mark}>By you</span> : null;
}
