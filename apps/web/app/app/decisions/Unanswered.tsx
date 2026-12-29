import Link from "next/link";
import overview from "../overview.module.css";
import { plural } from "../workflows/words";

/** On the Portfolio page: trades by hand that have ended and still ask whether their reason held. */
export default function Unanswered({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <div className={`${overview.panel} ${overview.corrections}`} role="note">
      <p>
        {plural(count, "trade")} that you decided on yourself {count === 1 ? "has" : "have"} ended. Did your {count === 1 ? "reason" : "reasons"} hold?{" "}
        <Link href="/decisions" style={{ textDecoration: "underline", textUnderlineOffset: 3, cursor: "var(--cursor-pointing-hand)" }}>
          Answer
        </Link>
      </p>
    </div>
  );
}
