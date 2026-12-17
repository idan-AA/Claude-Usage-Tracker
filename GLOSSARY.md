# Account usage

Tracks how much of their subscription limits a team's Claude and Codex accounts use, so everyone can see how usage is spread and the admin can decide on seats and plans.

## Accounts

**Account**:
One connected Claude or Codex subscription, tracked under a name and optionally a **Team**.
_Avoid_: Seat, user, login

**Team**:
A label that groups **Accounts** for **Insights**.
_Avoid_: Group, department

**Personal account**:
An **Account** that only the owner sees, together with its history and its part of **Insights**.
_Avoid_: Private account, hidden account

## Limits

**Limit**:
A cap the provider sets on an **Account**, reported as the percent of it used and when it resets.
_Avoid_: Quota, meter, rate limit

**Session limit**:
The **Limit** over a rolling 5-hour stretch.
_Avoid_: 5-hour limit, short limit

**Weekly limit**:
The **Limit** over a week that covers all models.
_Avoid_: Seven-day limit, all-models limit

**Model limit**:
A separate weekly **Limit** for one model or app, on top of the **Weekly limit**. On Claude, today only Fable has one.
_Avoid_: Scoped limit, other limit

**Model share**:
How an **Account**'s **Weekly limit** points split between a model with a **Model limit** and all other models together. Claude does not report other models one by one.
_Avoid_: Model breakdown, model usage, per-model usage

**Limit window**:
One period of a **Limit**, from one reset to the next.
_Avoid_: Cycle, period

**Product**:
Where an **Account**'s weekly usage went, such as Claude Code, chat or Cowork. Only Claude reports it.
_Avoid_: Surface, app

## Measures

**Point**:
One percentage point of a **Limit** used. 100 weekly points is one **Account**'s whole **Weekly limit**.
_Avoid_: Credit, unit, percent

**Capacity**:
The **Weekly limit** points the **Accounts** in view could have used over a range, counted only while each was tracked.
_Avoid_: Available usage, allowance

**Blocked**:
An **Account** whose **Session limit** or **Weekly limit** is at 100%, so it cannot be used until that **Limit window** ends. A full **Model limit** does not make an **Account** blocked.
_Avoid_: Limited, capped, throttled

**Active time**:
Time during which an **Account**'s **Session limit** or **Weekly limit** went up.
_Avoid_: Busy time, working hours

**Forecast**:
When an **Account** is expected to reach 100% of its **Weekly limit**, at the pace of its last 7 days, if that happens before its **Limit window** ends.
_Avoid_: Prediction, ETA, projection

**Insights**:
The view that turns usage history into findings, figures and **Suggestions** for any range, **Team** or **Account**.
_Avoid_: Statistics, stats, history, analytics

**Suggestion**:
The verdict on one **Account** for a range: needs more, right-sized or underused, judged against thresholds the admin can change.
_Avoid_: Recommendation, rating
