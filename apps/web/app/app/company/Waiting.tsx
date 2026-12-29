import shapes from "../Shapes.module.css";
import shared from "../portfolio.module.css";

/** Stands in the place of a part of the page until it is there, about as high. */
export const Waiting = ({ rows }: { rows: number }) => (
  <div className={`${shapes.shapes} ${shapes.wait}`} role="status" aria-label="Counting">
    <div className={`${shared.tableBox} ${shapes.rows}`}>
      <div />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i}>
          <span className={shapes.bar} style={{ width: 120, height: 12 }} />
          <span className={shapes.bar} style={{ width: 60, height: 12 }} />
        </div>
      ))}
    </div>
  </div>
);
