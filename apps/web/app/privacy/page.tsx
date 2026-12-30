import type { Metadata } from "next";
import LegalPage, { A, Check, List, Mail, type Part } from "../components/LegalPage";

export const metadata: Metadata = { title: "Privacy | Falcon", description: "What Falcon keeps about you, where, for how long, and how to delete it." };

/**
 * What the code keeps, and nothing it does not do. Whoever adds or changes something that is kept changes this page, and
 * TERMS_VERSION (lib/terms.ts). The usage events are the list in the demo_usage table (supabase/migrations).
 */
const PARTS: Part[] = [
  {
    title: "Who is responsible",
    body: (
      <p>
        <Check>name of the person or company responsible for the data</Check>, <Check>postal address</Check>. Write to <Mail /> about anything on this page.
      </p>
    ),
  },
  {
    title: "What we keep, and how long",
    body: (
      <>
        <p>With your account, until you delete it:</p>
        <List>
          <li>Your email address, and your password as a hash: a code from which nobody can read it.</li>
          <li>When your account was made and last used to sign in. For each place where you are signed in: when that began, the internet address (IP) and the kind of browser. This is how our sign-in service works.</li>
          <li>Which version of the terms you agreed to and when, and that you said you are 18 or older.</li>
          <li>Your workflows, and the times when each was turned on, with its rules at that moment and the results you were shown. If you delete a workflow, the times it was on stay, because its past virtual trades do.</li>
          <li>The companies you follow, and since when. If you stop following one, this is deleted at once.</li>
          <li>What you answered to the first questions: what interests you most, and how long you would keep a stock. You can skip them, and change or delete the answers under Account.</li>
          <li>The trades you decide on yourself, if your account can do that: the company, the filing if it was one, buy or short, the share and the days, your reason, what would prove you wrong, your answer at the end, your notes, and when each of these was. You cannot change or delete a single one, because the record is only worth something if nobody can. All of it is deleted with your account.</li>
          <li>Which emails about your workflows and companies you switched on and since when, your time zone, and a random code for the links that stop them. While one is on, also up to when we have looked for something to tell you, and which companies your workflows held then.</li>
          <li>What your virtual portfolio showed you last: its newest trades, with their days and results, and what was corrected in them. The portfolio itself is counted anew each time you open it.</li>
        </List>
        <p>For 14 days, then a job at night deletes it, or earlier with your account:</p>
        <List>
          <li>What we told you by email, so that you do not get it twice: which workflow or company it was about, the day, and when the email went out. The words of an email are deleted from our database as soon as it is sent.</li>
        </List>
        <p>For 90 days, then a job at night deletes it, or earlier with your account:</p>
        <List>
          <li>Feedback you send: your text, a screenshot if you add one, the address of the page inside the app, the version of the app, and the time.</li>
          <li>What you use, as a short note with a time and nothing else: signed in, opened a page (which one), opened a company (not which one), created a workflow, counted a workflow, turned one on or off, sent feedback, saw an error. We do not note what is in your workflows, what you search for, or your internet address.</li>
        </List>
      </>
    ),
  },
  {
    title: "What stays in your browser",
    body: (
      <>
        <p>The app sets one kind of cookie: the one that keeps you signed in, until you sign out. While you reset a password there is a second one, for 15 minutes. This site, getfalcon.co, sets none.</p>
        <p>The app also uses your browser&apos;s storage: for changes to a workflow that are not saved in your account yet, for older workflows that were only ever kept there, to remember that you have seen the first screens, and for how you set the chart of a company.</p>
      </>
    ),
  },
  {
    title: "Why we keep it",
    body: (
      <>
        <p>To let you sign in, to show you your own work on every device, to send you the emails you switched on, to fix errors, and to learn from the test what helps people and what does not.</p>
        <p>
          <Check>the legal basis for each of these, for example contract, legitimate interest or consent</Check>
        </p>
        <p>We do not sell your data. There is no advertising, and no analytics service from outside.</p>
      </>
    ),
  },
  {
    title: "Who can see it",
    body: <p>The person who runs Falcon can see all of it except your password. Other users see nothing of yours: the database itself lets no account read the rows of another.</p>,
  },
  {
    title: "Services we use",
    body: (
      <>
        <List>
          <li>Supabase: accounts, sign-in and the database. The database is in the European Union, in Ireland.</li>
          <li>Netlify: runs this site and the app, so every request passes through it.</li>
          <li>Discord: a private channel of ours gets the text of the feedback you send, with the page, the version of the app and the first part of your account&apos;s number, but not your email address or your screenshot. It also gets a note when an error happens, with nothing about you in it.</li>
          <li>Resend: sends the emails about your workflows and companies, only if you switch them on. It gets your address and the email, and keeps them for some time. These emails have no prices in them, no pictures, and nothing that tells us whether you opened them.</li>
          <li>
            <Check>the service that sends the emails with the codes: Resend or Supabase itself</Check>
          </li>
        </List>
        <p>Like almost every service, Supabase and Netlify also write technical logs of requests, which can have internet addresses in them. <Check>how long each of them keeps these logs</Check></p>
        <p>Company reports come from the SEC and prices from Databento. We only fetch data from them and send them nothing about you.</p>
        <p>
          <Check>transfers to other countries: these companies are mostly in the United States, so which contracts cover that</Check>
        </p>
      </>
    ),
  },
  {
    title: "How to delete it",
    body: (
      <>
        <p>In the app, open Account at the bottom of the bar on the left, then &quot;Delete my account&quot;. We ask for your password once more. If you cannot sign in, write to us from the address of your account.</p>
        <p>Your account and everything listed under point 2 are then gone from the database at once, on all your devices, and so is what the app kept in that browser. We cannot bring it back.</p>
        <p>
          Two things stay for longer. The text of your feedback stays in our Discord channel, also after the 90 days, until we remove it: write to us, say which message it was, and we will. And backups of the database can still have your data until they are overwritten. <Check>how many days backups are kept in the Supabase plan</Check>
        </p>
      </>
    ),
  },
  {
    title: "From the older Falcon",
    body: (
      <p>
        An earlier version of Falcon, until December 2026, kept more: for example answers to welcome questions, chats, a photo and an imported portfolio. Today&apos;s app does not use any of it. If your account is that old, deleting it deletes this too. Applications for internships from that time belong to no account: write to us about yours. <Check>how long the rest of the old data stays, or when it is deleted</Check>
      </p>
    ),
  },
  {
    title: "The waitlist",
    body: <p>The form on the waitlist page does not send or keep what you type yet. This page will change before it does.</p>,
  },
  {
    title: "Your rights",
    body: (
      <p>
        You can ask us what we keep about you, get a copy, and have it corrected or deleted: write to <Mail />. <Check>rights under the laws that apply, and the authority where people can complain</Check>
      </p>
    ),
  },
  {
    title: "Age",
    body: <p>Falcon is for people who are 18 or older. If you find out that somebody younger has an account, tell us and we will delete it.</p>,
  },
  {
    title: "When this page changes",
    body: <p>Its version is at the top. When we start to keep something else or use another service, the app asks you to read and agree again before you go on.</p>,
  },
];

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy"
      intro={
        <p>
          What Falcon keeps about you, where, for how long, who can see it, and how to delete it. The rules for using Falcon are in the <A href="/terms">terms</A>.
        </p>
      }
      parts={PARTS}
    />
  );
}
