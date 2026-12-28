import pandas as pd, numpy as np, statsmodels.api as sm
from scipy import stats
pw=pd.read_csv("portwatch_daily.csv",parse_dates=["date"])
px=pd.read_csv("prices_adj.csv",parse_dates=["date"],index_col="date").sort_index()
px=px.drop(columns=["GOGL","EGLE"])
ret=px.pct_change(fill_method=None)
ar=ret.sub(ret["SPY"],axis=0)
H={ "H1 Hormuz tankers -> tanker stocks":(["Strait of Hormuz"],"n_tanker",["FRO","DHT","INSW","TNK","STNG","NAT","TRMD","ASC"]),
    "H2 Red Sea containers -> container stocks":(["Bab el-Mandeb Strait","Suez Canal"],"n_container",["ZIM","MATX","DAC","GSL","CMRE"]),
    "H3 Panama dry bulk -> dry bulk stocks":(["Panama Canal"],"n_dry_bulk",["SBLK","GNK","SB"]),
    "H4 Hormuz tankers -> oil (USO, XLE)":(["Strait of Hormuz"],"n_tanker",["USO","XLE"]),
    "H5 Red Sea all ships -> retail (XRT)":(["Bab el-Mandeb Strait","Suez Canal"],"n_total",["XRT"])}
tdays=ar.index
def next_td(d):
    i=tdays.searchsorted(d); return tdays[i] if i<len(tdays) else None
def signal(ports,col):
    x=pw[pw.portname.isin(ports)].groupby("date")[col].sum().asfreq("D")
    m7=x.rolling(7,min_periods=7).mean()
    base=pd.concat([m7.shift(365*k) for k in (1,2,3)],axis=1).mean(axis=1,skipna=True)
    s=np.log(m7)-np.log(base)
    return s.replace([np.inf,-np.inf],np.nan)
rows=[];ev_rows=[];series={}
for name,(ports,col,basket) in H.items():
    s=signal(ports,col)
    bar=ar[basket].mean(axis=1,skipna=True)  # equal weight of members trading
    cum=bar.fillna(0).cumsum()
    fri=s.index[(s.index.dayofweek==4)&(s.index>="2020-01-03")]
    recs=[]
    for t in fri:
        if pd.isna(s.get(t)) or pd.isna(s.get(t-pd.Timedelta(days=7))): continue
        k=next_td(t+pd.Timedelta(days=7))
        if k is None: continue
        i=tdays.get_loc(k)
        if i+20>=len(tdays): continue
        # contemporaneous: AR over week ending t (last trading close <= t vs 5 td earlier)
        j=tdays.searchsorted(t,side="right")-1
        recs.append(dict(t=t,known=k,s=s[t],ds=s[t]-s[t-pd.Timedelta(days=7)],
            car5=cum.iloc[i+5]-cum.iloc[i],car20=cum.iloc[i+20]-cum.iloc[i],
            ar_same=cum.iloc[j]-cum.iloc[j-5]))
    d=pd.DataFrame(recs); series[name]=d
    # event flags
    flag=[]
    for n in range(len(d)):
        prev=d.s.iloc[max(0,n-8):n]
        flag.append(d.s.iloc[n]<-0.25 and (prev>=-0.25).all() and len(prev)==8)
    d["event"]=flag
    def ols(y,xcol,df):
        X=sm.add_constant(df[xcol]); r=sm.OLS(df[y],X).fit(cov_type="HAC",cov_kwds={"maxlags":4})
        return r.params[xcol],r.bse[xcol],r.pvalues[xcol],len(df)
    b,se,p,n=ols("ar_same","ds",d)
    rows.append(dict(hyp=name,test="same week",beta=b,se=se,p=p,n=n))
    for h in ("car5","car20"):
        b,se,p,n=ols(h,"ds",d)
        early=d[d.known<"2023-01-01"]; late=d[d.known>="2023-01-01"]
        be=ols(h,"ds",early)[0]; bl=ols(h,"ds",late)[0]
        rows.append(dict(hyp=name,test=f"predictive {h}",beta=b,se=se,p=p,n=n,beta_2020_22=be,beta_2023_26=bl))
    e=d[d.event]; o=d[~d.event]
    tt=stats.ttest_ind(e.car20,o.car20,equal_var=False) if len(e)>1 else None
    ev_rows.append(dict(hyp=name,events=len(e),dates=", ".join(x.strftime("%Y-%m-%d") for x in e.t),
        mean_car20_events=e.car20.mean(),mean_car20_other=o.car20.mean(),p=tt.pvalue if tt else np.nan))
R=pd.DataFrame(rows); E=pd.DataFrame(ev_rows)
pred=R[R.test.str.startswith("predictive")].copy()
from statsmodels.stats.multitest import multipletests
pred["p_holm"]=multipletests(pred.p,method="holm")[1]
pred["same_sign_both_halves"]=np.sign(pred.beta_2020_22)==np.sign(pred.beta_2023_26)
pred["supported"]=(pred.p_holm<0.05)&pred.same_sign_both_halves
pd.set_option("display.width",250); pd.set_option("display.max_colwidth",60)
print(R[R.test=="same week"][["hyp","beta","se","p","n"]].round(4).to_string(index=False)); print()
print(pred[["hyp","test","beta","se","p","p_holm","beta_2020_22","beta_2023_26","supported","n"]].round(4).to_string(index=False)); print()
print(E.round(4).to_string(index=False))
R.to_csv("results_regressions.csv",index=False); pred.to_csv("results_predictive.csv",index=False); E.to_csv("results_events.csv",index=False)
pd.concat({k:v for k,v in series.items()}).to_csv("weekly_panel.csv")
