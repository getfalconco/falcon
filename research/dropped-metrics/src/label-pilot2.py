"""Labels of pilot round 2, given after reading each release, the one before it and the 10-Q or 10-K of the quarter.
doubtful = yes: a softer reader could call it a real drop. Doubtful cases count as not real."""
import csv
rows = list(csv.DictReader(open('out/pilot2-flags.csv', encoding='utf8')))
def lab(r):
    c, p, m = r['company'], r['period'], r['metric']
    if 'NATIONAL FUEL' in c: return 'business sold or ended', 'Leftover oil line after the California oil fields were sold in 2022 (8 thousand barrels in the last quarter)', ''
    if 'RELIANCE' in c: return 'renamed', 'The same-store line becomes the plain total when no recent acquisition has to be left out; tons sold and price per ton are still given', ''
    if 'AXCELIS' in c: return 'real drop', 'Systems backlog of $1.2 billion in the release before; not in this one or in the 10-Q', ''
    if 'WisdomTree' in c: return 'real drop', 'Line gone from the table of ETP counts, history restated without closed funds; a minor line, zero in most quarters', ''
    if 'HORACE' in c and 'retention' in m: return 'renamed', 'Now "Total Persistency - LTM", 94.3% against 95.0% a year before', ''
    if 'HORACE' in c: return 'renamed', 'Now "Annuity assets under management" in the highlights table', ''
    if 'Callon' in c: return 'parser error', 'Volume of hedge contracts, not an operating metric', ''
    if 'MOBILE MINI' in c: return 'real drop', 'Utilization by number of units withdrawn, replaced by utilization by original cost, which is another measure; not in the 10-Q', ''
    if 'ALIGN' in c and p == '2024-12-31': return 'moved to another document', 'Gone from the release; the 10-K three weeks later and the next 10-Q still give the number of doctors', 'yes'
    if 'ALIGN' in c: return 'moved to another document', 'Table gone from the release; the 10-Q a week later still gives the total rate', 'yes'
    if 'ARCBEST' in c: return 'renamed', '"Total Tons/Day" is given as "Tonnage / Day"', ''
    if 'COPPER' in c: return 'real drop', 'Company says in the 10-Q that it does not present comparable sales because stores were closed; in bankruptcy at the time', ''
    if 'MERCADO' in c: return 'real drop', 'The 10-Q says the company no longer discloses it because it is no longer relevant', ''
    if 'Healthcare Realty' in c: return 'real drop', 'Absorption gone from the shortened supplement and not in the 10-Q', ''
    if 'TANGER' in c and p == '2020-06-30': return 'parser error', 'The matcher read a line of the table of contents (its "value" is a page number). The metric itself was also left out that quarter because of store closures', 'yes'
    if 'TANGER' in c: return 'real drop', 'Rent spread table changed from commenced to executed leases; this line is no longer given, also not in the 10-K', ''
    if 'PINTEREST' in c: return 'renamed', 'Regions redrawn: US and Canada, Europe, Rest of World. The old US figure is still in the text this quarter', ''
    if 'Veritone' in c: return 'parser error', 'Cash flow statement line', ''
    if 'Sunrun' in c: return 'renamed', 'Project Value became Subscriber Value, Unlevered NPV became Net Subscriber Value, per customer instead of per watt; the release says so', ''
for r in rows:
    r['label'], r['reason'], r['doubtful'] = lab(r)
with open('out/pilot2-labels.csv', 'w', encoding='utf8', newline='') as f:
    w = csv.DictWriter(f, fieldnames=list(rows[0])); w.writeheader(); w.writerows(rows)
