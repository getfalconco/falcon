/**
 * Item 5.02: is it the chief executive or the chief financial officer who
 * leaves or arrives? Read sentence by sentence; what the patterns cannot
 * settle is "uncertain", never a guess. Pure.
 */

import { sentencesOf } from "./text.ts";

const ROLE = String.raw`(?:chief executive officer|chief financial officer|principal executive officer|principal financial officer|\bC\.?E\.?O\b|\bC\.?F\.?O\b)`;
const HAS_ROLE = new RegExp(ROLE, "i");
/** Someone else's role on the way to the CEO's or CFO's name: "appointed Chief Operating Officer, reporting to the Chief Executive Officer". */
const OTHER = /\b(?:report(?:s|ing)? (?:directly )?to|chief (?!executive|financial)\w+(?: \w+)? officer|general counsel|assistant to|advis[eo]r to|deputy|letter to|recommendation of|together with|as well as)\b/i;
const ARRIVE = String.raw`(?:appoint(?:ed|s|ment)?|name(?:s|d(?! executive))?|naming|promot(?:ed|es|ion)|elect(?:ed|ion)|hir(?:ed|ing|es)|succeed(?:s|ed)?|assum(?:e|es|ed|ing)|bec(?:ome|omes|ame)|designat(?:ed|es)|serv(?:e|ing) as|transition(?:s|ed|ing)? (?:in)?to|join(?:s|ed)?|return(?:s|ed)? as)`;
const LEAVE = String.raw`(?:resign(?:s|ed|ation|ing)?|retir(?:e|es|ed|ing|ement)|step(?:s|ped|ping)? down|depart(?:s|ed|ure|ing)?|terminat(?:ed|ion)|separat(?:ed|ion|ing)|remov(?:ed|al)|ceas(?:e|es|ed|ing)|left|leav(?:e|es|ing)|replac(?:e|ed|es|ing)|transition(?:s|ed|ing)?|succession|passed away|death|no longer serve)`;
const NEAR = String.raw`([^;:]{0,140}?)`;
const PATTERNS = [new RegExp(`\\b${ARRIVE}\\b${NEAR}${ROLE}`, "gi"), new RegExp(`\\b${LEAVE}\\b${NEAR}${ROLE}`, "gi"), new RegExp(`${ROLE}${NEAR}\\b${LEAVE}\\b`, "gi"), new RegExp(`${ROLE}${NEAR}\\b(?:succeed(?:s|ed|ing)?|will be succeeded)\\b`, "gi")];
const ANY_CHANGE = new RegExp(`\\b(?:${ARRIVE}|${LEAVE})\\b`, "i");
/** "reporting to the Chief Executive Officer" is about someone else; it is cut before reading. */
const REPORTS_TO = new RegExp(String.raw`\breport(?:s|ing)? (?:directly )?to\b[^,;.]{0,80}?${ROLE}`, "gi");
/** Someone who stays: "continues to serve as Interim CFO until a permanent CFO is appointed", "unless terminated earlier", "elected to update". */
const STAYS = new RegExp(String.raw`\bcontinu\w+ (?:to serve|service|serving|in (?:his|her) role)\b[^,;.]{0,80}?${ROLE}|\buntil (?:a|the) (?:permanent|successor|new)\b[^,;.]{0,60}|\bunless (?:earlier )?terminated\b|\bexpiration or (?:earlier )?termination\b|\belected to (?!serve)\w+`, "gi");
/** "appointed Joe Poore, age 41, as Chief Financial Officer" is news; "Mr. Poore, age 41, has served as" is still history. */
const AGE = /,? \(?age \d{2}\)?,/g;
/** "John Doe as Chief Operating Officer and Jane Roe as" - the second person's own role follows. */
const SECOND = /\b(?:officer|president|counsel)\b.{0,20}\band\b.{2,60}\bas\b(?: \w+){0,3} ?$/i;
/** A career history or a contract's "if": not the event itself. */
const HISTORY = /\b(?:previously|formerly|prior to (?:joining|that|his|her)|most recently|from (?:\w+ )?(?:19|20)\d{2}|between (?:19|20)\d{2}|since (?:\w+ )?(?:19|20)\d{2}|has served|had served|served as|career|years of experience|age \d{2})\b/i;
const CONDITIONAL = /\b(?:if|in the event|upon (?:a|any|his|her|the)|severance|entitled|eligible|without cause|good reason|change (?:in|of) control)\b/i;
/** A pay plan that lists its officers is no change unless someone clearly comes or goes. */
const PLAN = /\b(?:bonus(?:es)?|retention|severance|awards?|incentive|salary|participants?)\b/i;
const CLEAR = /\b(?:resign|retire|appoint|step(?:s|ped|ping)? down|depart|promot|succe[es]d)\w*/i;
const PAY = /\b(?:salar(?:y|ies)|bonus(?:es)?|awards?|equity|compensation|retention|incentive|restricted stock|stock options?|RSUs?|PSUs?|employment agreement|amend(?:ed|ment))\b/i;

export type OfficerVerdict = { verdict: "change" | "pay" | "other" | "uncertain"; sentence: string | null };

export function officerChange(paras: readonly string[]): OfficerVerdict {
  const all = sentencesOf(paras).map((s) => ({ full: s, read: s.replace(REPORTS_TO, " ").replace(STAYS, " ").replace(AGE, ",") }));
  const withRole = all.filter((s) => HAS_ROLE.test(s.read));
  if (!withRole.length) return { verdict: "other", sentence: null };
  const isChange = (s: string) => PATTERNS.some((p) => [...s.matchAll(p)].some((m) => !OTHER.test(m[1] ?? "") || SECOND.test(m[1] ?? "")));
  const plain = withRole.filter((s) => !HISTORY.test(s.read) && !CONDITIONAL.test(s.read));
  const sure = plain.filter((s) => isChange(s.read) && (!PLAN.test(s.read) || CLEAR.test(s.read)));
  // A sub-heading ("Appointment of Interim Chief Financial Officer") settles it, but a full sentence is the better evidence.
  const best = sure.find((s) => /[.]["”)]*$/.test(s.full)) ?? sure[0];
  if (best) return { verdict: "change", sentence: best.full };
  const maybe = plain.find((s) => ANY_CHANGE.test(s.read)) ?? withRole.find((s) => isChange(s.read));
  if (maybe) return { verdict: "uncertain", sentence: maybe.full };
  return { verdict: PAY.test(paras.join(" ")) ? "pay" : "uncertain", sentence: withRole[0]!.full };
}
