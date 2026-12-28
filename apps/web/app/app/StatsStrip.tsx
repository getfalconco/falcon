import styles from "./portfolio.module.css";

/** What kind of money this is, like "Virtual money". */
export const Notes = ({ texts }: { texts: string[] }) => (
  <>
    {texts.map((text) => (
      <span key={text} className={styles.note}>
        {text}
      </span>
    ))}
  </>
);
