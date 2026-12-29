import account from "../account/account.module.css";
import { SawError } from "./usage/Usage";

/** Instead of the portfolio when the saved one cannot be loaded: nothing else is shown in its place. */
export default function LoadFailed() {
  return (
    <div className={account.card} role="alert">
      <SawError />
      <h1 className={account.title}>Could not load your portfolio</h1>
      <p className={account.text}>Nothing was changed. Try again in a moment.</p>
      <a className={account.submit} href="">
        Try again
      </a>
    </div>
  );
}
