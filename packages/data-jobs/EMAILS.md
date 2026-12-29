# Emails

What Falcon tells somebody by email, and how. The design in ten lines:

1. **Where.** The `events` service on Railway, every 15 minutes, day and night. Not a route on Netlify: that would need a key to other people's rows there, and one run may take longer than Netlify's 60 seconds.
2. **The same count.** The job loads the web app's own files (`apps/web/lib/emails/run.ts`, and with it `workflows/together.ts`), which the image has a copy of. There is no second set of rules. The price data is fetched only when there is a new day in it and somebody wants to hear of trades, or when a Saturday letter is due.
3. **Whose rows.** Through functions in `falcon` that only the role `falcon_jobs` may call. They give rows only of people who have an email switched on, are let in and agreed to today's terms. An address is read at one place, `falcon.reserve_email`, right before that mail is sent. It is in no log, no Discord message and no table of ours.
4. **Off until switched on.** Every kind. Nobody asked for these mails when they made their account, and some laws want a yes first. Next to "Only notify me" and to a followed company stands "Emails are off. Switch them on".
5. **Once.** What there is to tell is noted under a key of its own (`demo_email_items`), and a key can be there once for each person. Two runs at the same time, a second run and a corrected filing find the key and tell nothing.
6. **Reserved, then sent, then marked.** When a run breaks after reserving, that mail is never sent: one mail too few is better than two. When Resend says that it took nothing (no key, a limit), the mail is given back and waits for the next run. When nobody can say, it is asked once more with the same `Idempotency-Key`, and then left.
7. **Not many.** A mail at the earliest two hours after the last one, and five in 24 hours. The database checks it while it reserves. What may not go yet waits and comes together in the next mail.
8. **No price, for anybody.** No price, result, percent or number of shares, also not for the owner. Why a trade closed or a wish was skipped is said without a number (`words.ts`).
9. **Kept as short as is useful.** What a mail said is emptied when it was sent. The key stays 14 days, twice as long as anything can still be told, then `daily` deletes it. All of it goes with the account.
10. **Stopping.** Each mail has a link and the headers for one click (RFC 8058) with a random code of that person. It needs no sign-in, can only switch off, and an unknown code gets the same answer.

## When something is told

| Kind | What | When it is known |
| --- | --- | --- |
| `companies` | a strong event at a company that is followed or held | in the run after Falcon has the filing |
| `notices` | an event reached "Only notify me" | with the next day of price data, usually the next morning: that is when a workflow is counted |
| `trades` | a workflow bought, shorted or closed | the same |
| `letter` | the week | Saturday from 8:00 in the person's time zone |

"Strong" is the strength the rules of `falcon.events` give a filing. An amendment (`8-K/A`) of an event that Falcon has is not told again. One filing is told once, as an event or as a notice, whichever is first. More than 20 notices of one workflow for one day are one line, and a mail shows at most 12 things and how many more there are.

The letter covers the trading days since the last one. East of Europe Friday's prices are not in yet at 8:00: the letter says up to which day it counts, and Friday comes in the next one. When nothing happened and nothing is coming there is no letter.

## Settings

On Railway, for `events`:

| Name | |
| --- | --- |
| `RESEND_API_KEY` | a key that may only send. Without it nothing is sent, noted or reserved |
| `MAIL_FROM` | the sender, like `Falcon <notes@getfalcon.co>`; its domain has to be verified at Resend |
| `ADMIN_USER_IDS` or `ADMIN_EMAILS`, `FALCON_TESTERS`, `FALCON_PRICE_VIEWS` | the same values as on Netlify. Who is not in them gets nothing |
| `MAIL_FOLDER` | instead of the key: writes each mail as `.html` and `.txt` into this folder. For trying it out |

On Netlify: `FALCON_EMAILS` = `on` shows the switches on `/account` and the lines beside the buttons. Set it last.

## Trying it

`node --import tsx scripts/replay-emails.ts <folder>` plays ten past days for invented people and companies with an empty database in memory, writes the mails into the folder, and plays the days once more: the second time writes none. With `--pack ../../apps/web/.data/workflows` it does that on the local price data; those mails name real companies and stay out of git. It sends nothing and asks no network.

## Resend's limits

The free plan has 100 emails a day (a UTC day) and 3,000 a month, 10 requests a second (looked up on 29 December 2026). At most five mails for each person a day, so 20 people at their limit fill it. The codes for signing in come from the same account through SMTP: when the day is full, nobody can sign up or reset a password. Above about 15 testers with emails on, take the paid plan or a second account for these mails.
