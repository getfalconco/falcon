import { A, Fact, H3, LI, Mail, P, Table, Term, UL, type LegalSectionDef } from "../components/legal/primitives";

/**
 * The Privacy Policy. Every practice described here was checked against the
 * code that carries it out in apps/web (the website, the web app at
 * app.getfalcon.co, its API routes, Netlify functions and Supabase
 * migrations). When the code changes, change this text with it.
 *
 * Section ids are anchors linked from elsewhere (#categories, #retention,
 * #applicants, #cookies); never rename one.
 */

export const PRIVACY_INTRO = (
  <>
    <P>
      This Privacy Policy explains how <Fact k="entityName" /> (&quot;Falcon&quot;, &quot;we&quot;, &quot;us&quot;)
      collects, uses, shares and protects personal data when you use the Falcon web app at app.getfalcon.co, the
      website at getfalcon.co, our waitlist and early-access programme, and the services that power them (together,
      the &quot;Service&quot;). It also covers people who apply to work with us.
    </P>
    <P>
      In short: we collect what we need to run your account and the features you use, and store it with your account
      on our servers; we do not sell your personal data or use it for advertising; and the AI features send what they
      need to our model provider, without your name or email address.
    </P>
  </>
);

export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
  {
    id: "who-we-are",
    title: "Who we are",
    body: (
      <>
        <P>
          The controller responsible for your personal data is <Fact k="entityName" />, a company registered in{" "}
          <Fact k="country" /> under number <Fact k="registrationNumber" />, with its registered office at{" "}
          <Fact k="address" />.
        </P>
        <UL>
          <LI>
            Privacy requests and questions: <Mail k="privacyEmail" />
          </LI>
          <LI>
            Data protection officer: <Fact k="dpo" />
          </LI>
          <LI>
            Representative in the European Union: <Fact k="euRepresentative" />
          </LI>
          <LI>
            Representative in the United Kingdom: <Fact k="ukRepresentative" />
          </LI>
          <LI>
            Turkey (KVKK): <Fact k="kvkkRegistration" />
          </LI>
        </UL>
      </>
    ),
  },
  {
    id: "categories",
    title: "What we collect",
    body: (
      <>
        <P>
          What we hold depends on how you use Falcon. Most of what you do in the web app is stored with your account on
          our servers. Some settings are kept only in your browser and never reach us; where that is the case we say
          so.
        </P>

        <H3>Account and sign-in</H3>
        <UL>
          <LI>
            <Term>Account details:</Term> your email address, a password (stored by our authentication provider as a
            one-way hash; we never see it in readable form), the name you give us, your account identifier, and
            account status such as whether you have been admitted from the waitlist, your membership tier and the
            dates your account was created and last signed in.
          </LI>
          <LI>
            <Term>One-time codes:</Term> sign-up confirmation and password reset use codes emailed to you.
          </LI>
          <LI>
            <Term>Signed-in sessions:</Term> our authentication provider keeps a record of each session (when it
            started and was last used, the device and browser it came from, and the IP address it reports), so Settings
            can show where you are logged in and log you out of all devices.
          </LI>
        </UL>

        <H3>Early-access application</H3>
        <UL>
          <LI>
            Your full name, email address and phone number (with country code), and a password for the account the
            application creates.
          </LI>
          <LI>
            Your answers to the application questions: what best describes you (for example founder, finance
            professional or trader), the approximate band of capital you trade with, how you make trading decisions,
            and your free-text answers about what you find hardest and what you hope Falcon will do for you, and
            whether you accepted the programme&apos;s terms.
          </LI>
        </UL>

        <H3>Profile and onboarding</H3>
        <UL>
          <LI>
            Your full name, what Falcon should call you, and what best describes your work, which you can edit in
            Settings, Account.
          </LI>
          <LI>
            Your profile photo, if you add one. It is kept in private storage that only your own sign-in can read, and
            shown to you through a short-lived link.
          </LI>
          <LI>
            Your answers to the welcome questions after you first sign in: how long you have been investing, your main
            goal, the approximate band your portfolio falls in, the sectors you follow, what you find hardest about
            research, how often you miss big moves, how much time you spend on research, how you heard about Falcon
            (with your own words if you chose &quot;other&quot;), whether you allowed browser notifications, whether
            you chose to check Falcon each morning, and when you finished. Answers you gave in our earlier desktop
            app&apos;s onboarding, if any, also stay stored with your account.
          </LI>
        </UL>

        <H3>What you do in the web app</H3>
        <UL>
          <LI>
            <Term>Stored with your account:</Term> your portfolio list (the tickers of your holdings and the companies
            you add, kept with your onboarding answers); the holdings you import and your paper portfolio (see below);
            the history of your holdings, recorded each time they change so the Dashboard can draw your equity chart
            (for each account its cash, and for each position its symbol, quantity and currency, with no account
            names, institutions, account numbers or costs); your Falcon AI conversations (see Section 4); and a daily
            count of your Falcon AI requests and their model cost, used for the daily usage limit.
          </LI>
          <LI>
            <Term>Notifications:</Term> Falcon does not send notifications at the moment. The only notification data we
            store is your answer when the welcome flow asks whether to allow browser notifications.
          </LI>
          <LI>
            <Term>Kept only in your browser:</Term> your workspaces (their names, open tabs, split view and panel
            layout), appearance settings, saved strategies, calendar and graph filters, position cap, and other display
            choices; the portfolios of workspaces other than Main; a copy of your portfolio list and of your Falcon AI
            conversations, so they open quickly; the short notes you have asked Falcon AI to remember (sent with each
            Falcon AI request, see Section 4); and a draft of feedback you have not sent yet (until you close the tab).
          </LI>
          <LI>
            <Term>Used without your identity:</Term> to decide which companies&apos; news to fetch first, our news
            service reads the tickers in all members&apos; portfolio lists as one combined list, not linked to any
            account.
          </LI>
        </UL>

        <H3>Holdings you import (optional)</H3>
        <P>
          In the Falcon web app and iPhone app you can bring in your holdings with Bring your portfolio: a one-time,
          read-only broker connection through SnapTrade (we read your accounts once and then revoke the access, so
          nothing stays linked), a screenshot of your holdings (read by our AI model provider and not stored), or a
          CSV file (read in your browser). You can also create a paper portfolio with a starting cash balance you
          choose. For your account we store: each account&apos;s name, institution, the last 4 characters of its
          number (never the full number, and never your SnapTrade account identifier, which we replace with a one-way
          code), its currency, total value, cash and buying power, and the date they were read; and for each position
          its symbol and kind (stock, ETF, fund, option, crypto and others, with an option&apos;s underlying, call or
          put, strike, expiry and contract size), its name, quantity (negative for a short), average cost, price,
          market value and unrealised gain as imported, its currency, and the date. Your tickers are also kept as
          your portfolio list. Only you can read these rows with your own sign-in; our servers write them, and our
          admin tools do not read them. Prices shown with them are fetched live and are not stored with your
          holdings. Clear portfolio in Settings, Portfolio deletes your imported accounts and positions, your paper
          account and your portfolio list; the history of your holdings described above is kept until you delete your
          account. Amounts are kept in memory in the app, not in your browser&apos;s storage.
        </P>
        <P>
          You sign in to your brokerage on SnapTrade&apos;s and your brokerage&apos;s pages; we never receive your
          brokerage username or password. We request read-only access, and we do not give SnapTrade your name or email
          address. If you linked a brokerage in our earlier desktop app, the encrypted connection secret from that link
          is kept in a restricted table that only our servers can read, until you delete your account.
        </P>

        <H3>Feedback you send</H3>
        <P>
          The Send Feedback button in the web app sends us: the kind of feedback (bug, idea or other), your message,
          and any images or videos you attach (up to 4 files, 4.5 MB together); the page you were on, your theme
          (light or dark) and the app version; and your account identifier. Your email address is included only if you
          tick &quot;You can contact me about this&quot;. Attachments are renamed before sending, so their original
          file names are not passed on. JPEG and PNG images have their metadata (such as camera details and GPS
          location) removed on our server; every JPEG and any photo over 1 MB or 2000 pixels is also redrawn in your
          browser before sending, which drops it too. Metadata in other files, such as WebP or GIF images and videos, is passed on as it is. We do not
          send your browser or device details with feedback. Feedback is posted to a private channel on Discord that
          our team reads.
        </P>

        <H3>Content you send to AI features</H3>
        <P>
          Some features send content to our AI model provider to produce a result. See Section 4 for exactly what is
          sent.
        </P>

        <H3>Technical data</H3>
        <UL>
          <LI>
            <Term>Network data:</Term> like any internet service, our servers and providers receive your IP address and
            basic request information when the app or website contacts them. Our website uses IP addresses briefly, in
            memory, to limit abusive request rates; it does not store them for that purpose.
          </LI>
          <LI>
            <Term>Logs:</Term> our hosting provider and servers keep technical logs of requests and errors. Our own
            error log records which service failed and the error message, without your name, email address or IP
            address. For Falcon AI, our logs record the model used, the number of tokens and the cost of each reply,
            never the content of your messages.
          </LI>
          <LI>
            <Term>No analytics:</Term> neither the website nor the web app uses analytics, advertising, usage tracking
            or crash-reporting tools.
          </LI>
        </UL>

        <H3 id="applicants">If you apply for a job or internship</H3>
        <P>
          We collect your name, email address, LinkedIn profile, the role you apply for, your introduction and other
          answers, how you heard about the role and who referred you, your CV if you upload one, and, as your
          application progresses, our assessment notes, any task you submit and interview scheduling details.
        </P>

        <H3>When you contact us</H3>
        <P>The content of your messages and your contact details, so we can reply.</P>

        <P>
          We do not ask for, and ask you not to provide, special categories of personal data (such as health data or
          political opinions) or government identifiers.
        </P>
      </>
    ),
  },
  {
    id: "sources",
    title: "Where it comes from",
    body: (
      <>
        <UL>
          <LI>From you, when you apply, sign up, set up your profile, use the app, or send us feedback.</LI>
          <LI>
            From your brokerage, through SnapTrade, if you choose to import holdings from it.
          </LI>
          <LI>
            Automatically, from your device, when the app or website communicates with our servers (for example your IP
            address and request logs).
          </LI>
          <LI>From people who refer you, if you apply for a role and name a referrer, or are named as one.</LI>
        </UL>
        <P>
          Market data, filings and news shown in Falcon come from public and licensed sources. They are about companies
          and markets, not about you.
        </P>
      </>
    ),
  },
  {
    id: "ai-processing",
    title: "How the AI features use your data",
    body: (
      <>
        <P>
          Falcon uses large language models provided by Anthropic (Claude models, through the Claude API). Our servers
          send requests to Anthropic directly, with no gateway service in between. Anthropic acts as our processor
          (service provider). The model provider receives:
        </P>
        <UL>
          <LI>
            for <Term>Falcon AI</Term>, the chat in the web app: the latest messages of the conversation (up to 20),
            any images you attach, the short notes you have asked it to remember, a short description of what you have
            open in the app (such as the page or ticker), the tickers in your portfolio and, when your holdings are
            stored, each holding&apos;s weight and gain against cost as whole percentages, read by our server, and
            whether you have a paper portfolio; never dollar amounts, share or contract counts, cash or account
            values. Falcon AI can also look up public market data, filings and news while it answers;
          </LI>
          <LI>
            to give a <Term>Falcon AI conversation its title</Term>, your first question and the first answer;
          </LI>
          <LI>
            for the <Term>help chat</Term>, your questions (the latest 12 messages) and the page of the app you are
            on;
          </LI>
          <LI>
            for <Term>Strategy Lab</Term>, the strategy you describe, your answers to its follow-up questions and the
            tickers in your portfolio list;
          </LI>
          <LI>
            for a <Term>portfolio screenshot</Term> you upload, the image, to read the positions and account figures
            shown on it; the image is not stored;
          </LI>
          <LI>
            for features that are the same for everyone (such as news labels and the Today brief), tickers, public
            filing text and news; none of this is about you.
          </LI>
        </UL>
        <P>
          <Term>Falcon AI conversations are stored.</Term> Each conversation (its title, your messages, Falcon
          AI&apos;s answers, the results of the tools it used, and small previews of images you attached) is saved
          with your account, so you can return to it on any device, and a copy is kept in your browser. A conversation
          stays until you delete it in Falcon AI or delete your account. The help chat and Strategy Lab conversations
          are not stored on our servers.
        </P>
        <P>
          We do not send your name or email address to the model provider. Please do not type personal information
          about yourself or others into chat prompts, notes or attachments.
        </P>
        <P>
          Anthropic processes this content to provide the service to us. Under Anthropic&apos;s commercial terms for
          its API, customer content is not used to train its models by default; Anthropic may retain API inputs and
          outputs for a limited period, for example for trust and safety purposes, as described in its own policies.
        </P>
        <P>
          Outputs are generated automatically and are not decisions about you. We do not use AI or other automated
          processing to make decisions that have legal or similarly significant effects on you. Early-access
          applications are reviewed by our team.
        </P>
      </>
    ),
  },
  {
    id: "purposes",
    title: "Why we use it, and our legal bases",
    body: (
      <>
        <P>
          Where the GDPR, the UK GDPR or similar laws apply, we rely on the following legal bases (Article 6 GDPR).
          Where we rely on legitimate interests, we have weighed them against your rights; you can ask us for details
          and you can object (Section 10).
        </P>
        <Table
          head={["Purpose", "Data", "Legal basis"]}
          rows={[
            [
              "Create and run your account, sign you in, keep you signed in, and provide the features you use",
              "Account, profile, onboarding, in-app data, imported holdings, Falcon AI conversations and usage counts",
              "Performance of a contract (Art. 6(1)(b))",
            ],
            [
              "Assess early-access applications and decide who to admit, and contact applicants about the programme",
              "Application data",
              "Steps at your request before entering a contract (Art. 6(1)(b)); legitimate interests in selecting early users (Art. 6(1)(f))",
            ],
            [
              "Generate AI outputs you ask for (Falcon AI answers and titles, help chat, Strategy Lab, reading a portfolio screenshot)",
              "Content listed in Section 4",
              "Performance of a contract (Art. 6(1)(b))",
            ],
            [
              "Import and show your holdings",
              "Imported accounts, positions and their history",
              "Performance of a contract, at your request (Art. 6(1)(b))",
            ],
            [
              "Read and act on feedback you send, and reply to it when you allow us to contact you",
              "Feedback content and attachments, page, theme, app version, account identifier; email address only if you allow contact",
              "Legitimate interests in improving the Service (Art. 6(1)(f)); for contacting you, your consent, given by ticking the box (Art. 6(1)(a))",
            ],
            [
              "Diagnose and fix errors, keep the Service secure, prevent abuse and enforce our Terms",
              "Logs, IP addresses, account details",
              "Legitimate interests in a working, secure service (Art. 6(1)(f))",
            ],
            [
              "Send service emails (codes, account and application notices)",
              "Email address, name",
              "Performance of a contract (Art. 6(1)(b))",
            ],
            [
              "Review job and internship applications",
              "Applicant data",
              "Steps at your request before entering a contract (Art. 6(1)(b)); legitimate interests in recruiting (Art. 6(1)(f))",
            ],
            [
              "Comply with law, respond to lawful requests, and establish or defend legal claims",
              "Any relevant data",
              "Legal obligation (Art. 6(1)(c)); legitimate interests (Art. 6(1)(f))",
            ],
          ]}
        />
        <P>
          We do not sell personal data, share it for cross-context behavioural advertising, or use it to profile you
          for marketing. We do not trade on your data. If we ever want to use personal data for a new purpose that is
          not compatible with these, we will tell you first and, where required, ask for your consent.
        </P>
      </>
    ),
  },
  {
    id: "sharing",
    title: "Who we share it with",
    body: (
      <>
        <P>
          We share personal data only with the service providers that help us run Falcon, under contracts that limit
          their use of it to providing their services to us, and in the limited cases described below.
        </P>
        <Table
          head={["Recipient", "What they do", "Personal data involved", "Location"]}
          rows={[
            [
              "Supabase",
              "Authentication, database and file storage for accounts, applications and careers CVs",
              "Account, application, profile and profile photo, onboarding answers and portfolio list, imported holdings and their history, paper portfolio, Falcon AI conversations and usage counts, signed-in sessions; brokerage connection secrets from our earlier desktop app; job applications and CVs",
              "European Union (AWS eu-west-1, Ireland); Supabase, Inc. is based in the United States",
            ],
            [
              "Anthropic",
              "AI model provider (Claude API)",
              "The content described in Section 4; never your name or email",
              "United States",
            ],
            [
              "Netlify",
              "Hosting for the website, the web app and its server functions",
              "IP address and request data, and everything you send to or receive from the website and web app passes through it",
              "United States and global edge network",
            ],
            [
              "Resend",
              "Sending emails about careers and internship applications",
              "Name, email address, application status",
              "United States",
            ],
            [
              "SnapTrade",
              "One-time, read-only brokerage import, only if you use it",
              "Account names, numbers, balances, positions and institution flow from your brokerage through SnapTrade to us. We do not give SnapTrade your name or email address",
              <Fact key="st" k="snaptradeLocation" />,
            ],
            [
              "Discord",
              "Delivers the feedback you send to a private channel our team reads",
              "The feedback described in Section 2: your message and attachments, page, theme, app version and account identifier, and your email address only if you allow us to contact you",
              "United States",
            ],
            [
              "GitHub",
              "Hosts the desktop app files linked from our download page",
              "IP address and browser details, when you download a file",
              "United States",
            ],
            [
              "OpenFreeMap",
              "Base map tiles for maps shown in Falcon AI answers",
              "IP address and browser details, when your browser loads a map",
              "Varies",
            ],
            [
              "Image hosts used by the website (flagcdn.com, cdn.jim-nielsen.com)",
              "Country flags in the phone field and app icons on the download page",
              "IP address and browser details, when your browser loads those images",
              "Global",
            ],
            [
              "Market and reference data providers: Finnhub, Databento, Yahoo Finance, Nasdaq, SEC EDGAR, Financial Modeling Prep (company logos), Wikidata, Wikimedia, IMF PortWatch and Open Waters AIS",
              "Quotes, prices, options data, news, filings, calendars, company details and logos, shipping data",
              "None. Our servers request this data by ticker, company, date or search term; your identity and IP address are not passed on",
              "Mostly United States",
            ],
            [
              "News publishers and DuckDuckGo's icon service",
              "Our servers fetch news stories and publishers' site icons",
              "None. Requests come from our servers, not your browser",
              "Varies",
            ],
          ]}
        />
        <P>We may also disclose personal data:</P>
        <UL>
          <LI>
            to comply with law, a court order or a lawful request from a public authority, or to protect the rights,
            property or safety of Falcon, our users or others;
          </LI>
          <LI>
            to professional advisers (such as lawyers and accountants) under confidentiality obligations;
          </LI>
          <LI>
            as part of a merger, acquisition, financing or sale of assets, in which case the recipient will be bound by
            this policy or one at least as protective, and we will tell you before your data becomes subject to a
            different policy.
          </LI>
        </UL>
      </>
    ),
  },
  {
    id: "international-transfers",
    title: "International transfers",
    body: (
      <>
        <P>
          Several of our providers are in the United States or other countries outside the European Economic Area, the
          United Kingdom and Turkey. Where we transfer personal data from those places to a country without an
          adequacy decision, we rely on appropriate safeguards: the European Commission&apos;s Standard Contractual
          Clauses, the UK International Data Transfer Addendum, certification under the EU-U.S. Data Privacy Framework
          (and its UK and Swiss extensions) where the recipient participates, or, for transfers from Turkey, the
          mechanisms available under Article 9 of the KVKK, including the standard contracts published by the Personal
          Data Protection Authority. You can ask us for a copy of the relevant safeguards at <Mail k="privacyEmail" />.
        </P>
      </>
    ),
  },
  {
    id: "retention",
    title: "How long we keep it",
    body: (
      <>
        <Table
          head={["Data", "How long"]}
          rows={[
            [
              "Account, profile and profile photo, onboarding answers and portfolio list, holdings you imported (accounts, balances and positions), your paper portfolio, and the history of your holdings",
              "Until you delete your account. Clear portfolio in Settings removes imported holdings, the paper portfolio and the portfolio list sooner; the history of your holdings stays until you delete your account",
            ],
            ["Falcon AI conversations", "Until you delete the conversation in Falcon AI, or delete your account"],
            ["Falcon AI daily usage counts", "Until you delete your account"],
            [
              "Deleted accounts",
              "When you ask us to delete your account, we remove it and everything stored with it within 30 days. If you linked a brokerage in our earlier desktop app, we also delete its stored connection secret and ask SnapTrade to delete your user there",
            ],
            [
              "Early-access applications",
              <>
                Kept with your account. If you are not admitted, for <Fact k="applicantRetention" />, then deleted, or
                earlier if you ask us at <Mail k="privacyEmail" />
              </>,
            ],
            [
              "Job and internship applications, including CVs",
              <>
                If you are not taken forward, kept for <Fact k="applicantRetention" /> after the process ends, then
                deleted, or earlier if you ask us at <Mail k="privacyEmail" />, unless you agree to us keeping it longer
                for future roles; if you join us, under our staff privacy notice
              </>,
            ],
            ["Feedback you send, in our team channel", "2 years"],
            ["Our error log", "14 days, then deleted automatically"],
            [
              "Request and function logs kept by our hosting and database providers (Netlify, Supabase)",
              "For the periods those services set; we do not extend them",
            ],
            [
              "Data kept in your browser",
              "Until you clear it in the app (for example by deleting a Falcon AI conversation) or clear your browser's data for the site",
            ],
            ["Rate-limiting data on the website", "In memory only, for at most one hour"],
            [
              "Data we must keep by law, or to establish or defend legal claims",
              "For the period the law requires or the claim lasts",
            ],
          ]}
        />
        <P>
          Copies may remain in our providers&apos; backups for a limited period after deletion, until those backups are
          overwritten.
        </P>
      </>
    ),
  },
  {
    id: "security",
    title: "How we protect it",
    body: (
      <>
        <UL>
          <LI>Data is encrypted in transit between your browser, the web app, the website and our servers (HTTPS).</LI>
          <LI>Keys for our AI and data providers are kept on our servers and are never sent to your browser.</LI>
          <LI>
            Database tables holding personal data are protected by row-level security, so each account can reach only
            its own rows; the most sensitive tables (such as brokerage connection secrets, Falcon AI usage counts and job
            applications) can be read only by our servers.
          </LI>
          <LI>Access to the admin tools is limited to authorised team members.</LI>
          <LI>Passwords are stored by our authentication provider as one-way hashes.</LI>
        </UL>
        <P>
          No system is perfectly secure. Data kept in your browser is protected by your device&apos;s own security, so
          please keep your device and browser secure. If we become aware of a breach that affects your
          personal data, we will notify you and the authorities where the law requires.
        </P>
      </>
    ),
  },
  {
    id: "your-rights",
    title: "Your rights and choices",
    body: (
      <>
        <P>Depending on where you live, you may have the right to:</P>
        <UL>
          <LI>access the personal data we hold about you and receive a copy;</LI>
          <LI>correct inaccurate data;</LI>
          <LI>delete your data;</LI>
          <LI>receive your data in a portable, machine-readable format;</LI>
          <LI>object to processing based on legitimate interests;</LI>
          <LI>restrict processing in certain circumstances;</LI>
          <LI>withdraw consent where we rely on it, without affecting earlier processing;</LI>
          <LI>not be subject to decisions based solely on automated processing that significantly affect you.</LI>
        </UL>
        <H3>How to use them</H3>
        <UL>
          <LI>
            <Term>Export:</Term> the web app has no export button yet. Email <Mail k="privacyEmail" /> and we will send
            you a copy of the data stored with your account in a machine-readable format.
          </LI>
          <LI>
            <Term>Delete:</Term> the web app has no delete-account button yet. Email <Mail k="privacyEmail" /> from the
            address on your account and we will delete your account and everything stored with it within 30 days, and
            sign you out on every device. Copies kept in your browser go when you clear your browser&apos;s data for
            the site. Feedback already sent to our team channel is kept as described in Section 8 unless you ask us to
            remove it.
          </LI>
          <LI>
            <Term>Delete parts yourself:</Term> Clear portfolio in Settings, Portfolio removes your imported holdings,
            paper portfolio and portfolio list; you can delete any Falcon AI conversation; and Log out of all devices
            in Settings, Account ends every signed-in session.
          </LI>
          <LI>
            <Term>Correct:</Term> edit your name, what Falcon should call you, your work and your profile photo in
            Settings, Account.
          </LI>
          <LI>
            <Term>Anything else</Term>, or if you cannot use the app (for example, you applied but were not admitted):
            email <Mail k="privacyEmail" />.
          </LI>
        </UL>
        <P>
          We will respond within the time the law requires (one month under the GDPR, which can be extended in some
          cases; 30 days under the KVKK; 45 days under the CCPA). We may need to verify your identity, usually by
          confirming control of the email address on your account. You can use an authorised agent where the law
          allows; we may ask for proof of their authority. We will not discriminate against you for using your rights.
        </P>
        <P>
          You also have the right to complain to a data protection authority, in particular where you live or work:
          for example your local EU supervisory authority, the UK Information Commissioner&apos;s Office, or
          Turkey&apos;s Personal Data Protection Authority (KVKK). We would appreciate the chance to address your
          concern first.
        </P>
      </>
    ),
  },
  {
    id: "california",
    title: "Additional information for California residents",
    body: (
      <>
        <P>
          Under the California Consumer Privacy Act, as amended by the California Privacy Rights Act (CCPA), in the past
          12 months we have collected the following categories of personal information, from the sources and for the
          purposes described in Sections 2, 3 and 5, and disclosed them for business purposes to the service providers
          in Section 6:
        </P>
        <UL>
          <LI>Identifiers (name, email address, phone number, account identifier, IP address);</LI>
          <LI>
            Customer records and financial information (trading capital band from applications and portfolio size band
            from onboarding; brokerage accounts, balances and positions if you import holdings; your paper portfolio);
          </LI>
          <LI>Internet or network activity (requests to our servers, logs, signed-in sessions);</LI>
          <LI>Professional or employment information (for job applicants);</LI>
          <LI>
            Approximate location (the country code of your phone number, and a country code from your computer&apos;s
            settings if you used our earlier desktop app).
          </LI>
        </UL>
        <P>We do not draw inferences from your personal information to create a profile about you.</P>
        <P>
          <Term>We do not sell or share personal information</Term>, as those terms are defined in the CCPA, and have not
          done so in the past 12 months. We do not knowingly sell or share the personal information of consumers under
          16. Some information we hold may be sensitive personal information (account log-in details, and brokerage
          connection secrets from our earlier desktop app); we use it only to provide the Service and as otherwise
          permitted by the CCPA, so a right to limit its use does not apply. You have the rights to know, delete,
          correct and not be discriminated against, which you can exercise as described in Section 10.
        </P>
      </>
    ),
  },
  {
    id: "turkey",
    title: "Additional information for people in Turkey (KVKK)",
    body: (
      <>
        <P>
          Under Law No. 6698 on the Protection of Personal Data (KVKK), <Fact k="entityName" /> is the data controller.
          We process personal data for the purposes and on the grounds set out in Section 5, which correspond to the
          conditions in Article 5 of the KVKK (in particular, processing necessary for the establishment or performance
          of a contract, compliance with legal obligations, and our legitimate interests), and transfer it abroad as
          described in Section 7.
        </P>
        <P>
          Under Article 11 of the KVKK you may ask whether your data is processed and request information about it;
          learn the purpose of processing and whether it is used for that purpose; know the third parties in Turkey or
          abroad to whom it is transferred; ask for correction of incomplete or inaccurate data and for deletion or
          destruction, and for these to be notified to recipients; object to a result against you arising solely from
          automated analysis; and claim compensation for damage caused by unlawful processing. Send requests to{" "}
          <Mail k="privacyEmail" />.
        </P>
      </>
    ),
  },
  {
    id: "children",
    title: "Children",
    body: (
      <P>
        Falcon is meant for adults. You must be 18 or older to use it, and we do not knowingly collect personal data
        from anyone under 18. If you believe a minor has given us personal data, contact <Mail k="privacyEmail" /> and
        we will delete it.
      </P>
    ),
  },
  {
    id: "cookies",
    title: "Cookies and local storage",
    body: (
      <>
        <P>
          Our website does not use advertising or analytics cookies, and so does not show a cookie banner. It uses only
          storage that is strictly necessary for features you ask for:
        </P>
        <UL>
          <LI>
            when you sign in on the website or the web app, your browser&apos;s local storage keeps your session so you
            stay signed in;
          </LI>
          <LI>
            after you join the waitlist, local storage remembers that you did, the email address you used and your
            ticket (your name, member number and join date), so the site can show your status. The ticket is read once
            with your own sign-in; the site never looks up anyone&apos;s status by email address. It is all cleared when
            you sign out;
          </LI>
          <LI>session storage remembers a plan you picked on the membership pages until you close the tab;</LI>
          <LI>
            during a brokerage import, a secure cookie on app.getfalcon.co holds the one-time import ticket for up to 15
            minutes;
          </LI>
          <LI>members of our team who use the admin tools receive a secure, short-lived session cookie.</LI>
        </UL>
        <P>
          The web app also keeps your workspaces, layout, appearance and the other settings listed in Section 2 in
          your browser&apos;s local storage, with copies of your portfolio list and Falcon AI conversations, and keeps
          an unsent feedback draft in session storage until you close the tab. You can remove them by clearing your
          browser&apos;s data for the site.
        </P>
      </>
    ),
  },
  {
    id: "changes",
    title: "Changes to this policy",
    body: (
      <P>
        We will update this policy when our practices change. We will post the new version here with a new &quot;Last
        updated&quot; date, and if a change is significant we will tell you in advance, by email or in the app.
      </P>
    ),
  },
  {
    id: "contact",
    title: "Contact",
    body: (
      <P>
        Questions or requests about this policy or your personal data: <Mail k="privacyEmail" />, or write to{" "}
        <Fact k="entityName" />, <Fact k="address" />.
      </P>
    ),
  },
];
