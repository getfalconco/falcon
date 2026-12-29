import type { Metadata } from "next";
import LegalPage, { A, Check, List, Mail, type Part } from "../components/LegalPage";

export const metadata: Metadata = { title: "Terms | Falcon", description: "The terms for testing Falcon." };

/** What a tester agrees to. A change of its meaning needs a new TERMS_VERSION (lib/terms.ts). */
const PARTS: Part[] = [
  {
    title: "Who we are",
    body: (
      <p>
        Falcon is run by <Check>name of the person or company responsible</Check>, <Check>postal address</Check>. You reach us at <Mail />. &quot;We&quot; on this page means them, and &quot;you&quot; means the person who has the account.
      </p>
    ),
  },
  {
    title: "What Falcon is today",
    body: (
      <>
        <p>Falcon shows what US companies report to the SEC, and lets you build workflows: rules that say what to do when a kind of event happens. It counts what such rules would have done, on past data and on new events.</p>
        <p>This is a test version. All money in it is virtual. Falcon holds no real money, is not connected to a broker, and cannot place a real order.</p>
      </>
    ),
  },
  {
    title: "Not investment advice",
    body: (
      <>
        <p>Nothing in Falcon is investment advice, a recommendation, or an offer to buy or sell anything. It does not know your situation. We are not your adviser or your broker.</p>
        <p>What you do with real money is your own decision and your own risk. If you need advice, ask somebody who is licensed to give it.</p>
      </>
    ),
  },
  {
    title: "No promise of a result",
    body: <p>Results in Falcon are counted, not earned. They rest on past or delayed data and on simple assumptions about prices and costs. Real trades would have ended differently. Past results say nothing sure about the future, and you can lose money with any rule you see here.</p>,
  },
  {
    title: "Who can use it",
    body: (
      <List>
        <li>
          You are 18 or older. <Check>whether 18 is enough in every country the testers live in</Check>
        </li>
        <li>You were invited, and you use your own email address.</li>
        <li>One account for each person. Do not share yours, and keep your password to yourself.</li>
      </List>
    ),
  },
  {
    title: "What is not allowed",
    body: (
      <List>
        <li>Passing on, selling or publishing data from Falcon, or copying it in bulk. Much of it comes from others, who allow us only certain uses. Talking about what you see is fine.</li>
        <li>Attacking or overloading the service, getting around its limits, or trying to reach the accounts or data of others. If you find a weak spot, tell us and do not use it.</li>
        <li>Using Falcon for anything that is against the law.</li>
      </List>
    ),
  },
  {
    title: "Data can be wrong, late or missing",
    body: <p>We read reports and prices with software. It can misread them, miss them or show them late, and a corrected price can change a result that you have already seen. Do not rely on Falcon for a decision that matters.</p>,
  },
  {
    title: "The test can change or end",
    body: (
      <>
        <p>We can change Falcon, switch parts of it off, or end the test at any time. Workflows and virtual portfolios can be lost, so keep a copy of what is important to you.</p>
        <p>We can close an account that breaks these terms. You can stop at any time and delete your account in the app, under Account.</p>
      </>
    ),
  },
  {
    title: "Your feedback",
    body: <p>If you send us feedback, we may use it to make Falcon better, without paying for it and without asking again. We will not publish it with your name unless you agree. Please do not send secrets, or data about other people.</p>,
  },
  {
    title: "What it costs",
    body: <p>The test is free, and Falcon does not ask for any way to pay. We pay nothing for taking part.</p>,
  },
  {
    title: "What we answer for",
    body: (
      <p>
        You get Falcon as it is, without a guarantee. These terms take away no right that the law gives you and that cannot be waived. <Check>limits of liability, by a lawyer, for the governing law below</Check>
      </p>
    ),
  },
  {
    title: "Law and disputes",
    body: (
      <p>
        <Check>governing law, and the courts for a dispute</Check>
      </p>
    ),
  },
  {
    title: "When these terms change",
    body: <p>Each version has a date, at the top. When the terms or the privacy page change in what they mean, the app asks you to agree again before you go on.</p>,
  },
];

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms"
      intro={
        <p>
          These are the rules for testing Falcon. By making an account you agree to them. What we keep about you is on the <A href="/privacy">privacy page</A>.
        </p>
      }
      parts={PARTS}
    />
  );
}
