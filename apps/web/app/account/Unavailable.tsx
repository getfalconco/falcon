import Card from "./Card";
import styles from "./account.module.css";

/** While it is not known who asks for a page, it stays closed. */
export default function Unavailable() {
  return (
    <Card title="Could not open Falcon">
      <p className={styles.text}>We could not reach the sign-in service. Try again in a moment.</p>
      {/* The same address again. */}
      <a className={styles.submit} href="">
        Try again
      </a>
    </Card>
  );
}
