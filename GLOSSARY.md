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
The **Limit** over a rolling 5-hour stretch. On Codex, the main bucket's window of 10 hours or less.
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
Time during which an **Account**'s **Session limit** or **Weekly limit** went up. Not the same as **Working hours**.
_Avoid_: Busy time

**Forecast**:
When an **Account** is expected to reach 100% of its **Weekly limit**, at the pace of its last 7 days, if that happens before its **Limit window** ends.
_Avoid_: Prediction, ETA, projection

**Insights**:
The view that turns usage history into findings, figures and **Suggestions** for any range, **Team** or **Account**.
_Avoid_: Statistics, stats, history, analytics

**Suggestion**:
The verdict on one **Account** for a range: needs more, right-sized or underused, judged against thresholds the admin can change.
_Avoid_: Recommendation, rating

## Conversations

**Conversation**:
One Claude Code session on one machine, identified by Claude Code's session id. "Session" in this project means the **Session limit**.
_Avoid_: session, chat, run

**Reporter**:
The script on a **Machine** that sends **Conversation** summaries to the dashboard.
_Avoid_: Collector, agent, hook

**Machine**:
A computer running the **Reporter**.
_Avoid_: Host, device, client

**Project**:
The folder a **Conversation** ran in, sent as the folder's name only (the git root folder's name inside a repository).
_Avoid_: Repo, workspace, path

**Model mix**:
How reported tokens split across models. Distinct from **Model share**, which is the provider's Fable-versus-other split of **Weekly limit** points.
_Avoid_: Model breakdown, model share

**Largest context**:
The most input plus cache tokens sent in one request of a **Conversation**. Insights lists the **Conversations** whose largest context reached a mark the admin sets (150K tokens unless changed).
_Avoid_: Context size, window

**Weighted tokens**:
One estimated figure for a **Conversation** that weighs each token kind and model. An estimate, not the provider's count. 1 = one fresh input token on Opus 5.5, weighed by public API price ratios.
_Avoid_: Cost, credits, score

**Estimated Points**:
A **Conversation**'s share of its **Account**'s weekly **Points**, worked out from **Weighted tokens**. An estimate.
_Avoid_: Cost, real points

**Coverage**:
How much of an **Account**'s weekly **Points** in a range happened during **Active time** with **Conversation** reports.
_Avoid_: Completeness

**Display name**:
The name an admin gives a **Machine**; shown everywhere instead of the name the **Reporter** sent.
_Avoid_: Alias, nickname

**Neutral label**:
What viewers see instead of a **Project** or **Machine** name when names are hidden, such as "Project 7QKD2M". The same name always gets the same label.
_Avoid_: Alias, pseudonym, hash

**Agent kind**:
Whether a part of a **Conversation** was done by the main agent or by a sub-agent it started. Not the **Reporter**.
_Avoid_: Agent type, worker

**Reporter key**:
A key that can only send **Conversation** reports.
_Avoid_: API key, machine key, token

**Working hours**:
The weekdays and hours of the day the admin sets for everyone (default Monday to Friday, 9:00 to 18:00). **Blocked** time inside them is the second **Blocked** figure, next to the all-hours one. They are read in the time zone of the person viewing **Insights**. Hours that end at or before they start run past midnight and belong to the weekday they start on.
_Avoid_: Office hours, business hours
