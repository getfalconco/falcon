import csv
rows=list(csv.DictReader(open('out/pilot1-flags.csv',encoding='utf8')))
def lab(r):
    c,p,m=r['cik'],r['period'],r['metric']
    if c=='1576018': return 'parser error','Expense line "Occupancy" (dollar amounts) taken for a metric'
    if c=='1728688': return 'business sold or ended','Release announces the sale of the merchant services business and recasts results without it'
    if c=='853816': return 'parser error','Preliminary results release of 25 April taken for the quarterly release; the full release came later'
    if c=='6201' and 'Capex' in m: return 'parser error','Capital spending guidance line, not an operating metric'
    if c=='6201': return 'real drop','Block hours gone from the operating statistics table; also not in the 10-Q of the same day'
    if c=='72333': return 'real drop','Store and square footage table gone; also not in the next 10-Q'
    if c=='1674910' and p=='2020-03-31': return 'parser error','Business update of 23 April with preliminary sales taken for the quarterly release'
    if c=='1674910' and p=='2021-06-30': return 'real drop','Line removed when segments were realigned; total gallons stay'
    if c=='1674910' and p=='2021-09-30': return 'parser error','Preliminary results of 12 October taken for the quarterly release'
    if c=='1674910': return 'parser error','Sale announcement of 1 August with preliminary results taken for the quarterly release'
    if c=='1489096': return 'renamed','"Bookings" became "New orders"'
    if c=='1025996': return 'renamed','Square feet by market still shown in another table of the supplement'
    if c=='917251': return 'parser error','Tenant category line, not an operating metric'
for r in rows:
    x=lab(r)
    if not x: print('MISSING',r['cik'],r['company'],r['metric'],r['period'])
    else: r['label'],r['reason']=x
w=csv.DictWriter(open('out/pilot1-labels.csv','w',encoding='utf8',newline=''),fieldnames=list(rows[0]))
w.writeheader(); w.writerows(rows)
from collections import Counter
c=Counter(r['label'] for r in rows); print(c, c['real drop']/len(rows))
