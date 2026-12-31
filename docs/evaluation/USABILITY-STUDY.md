# Usability study protocol: SUS, option ratings and first-use tasks

This study covers three measurements:

| Measurement | Requirement | Target |
|---|---|---|
| System Usability Scale | Paper Table II | mean ≥ 70, n ≥ 15 |
| Rule ranking, NDCG@5 | Table II, NFR-AIQ-04 | best options shown first |
| From requirements to generated designs without help | NFR-USE-04 | 80% of participants within 10 minutes |

These results can only come from real people. Nothing here may be filled in by the team or by a tool.

## Participants
- **At least 15 people.** Aim for 18, since some sessions fail.
  - Mix: about half are people who are planning, or have recently built, a house (homeowners, family members). The rest are students or staff from outside the project.
  - Exclude anyone who worked on HouseVision.
- **Consent.** Read out the consent text below and record a yes before you start.
- **Personal data.** Use codes `p01`, `p02`, and so on. Don't record names, emails or phone numbers in the result files (DPDP Act, NFR-PRIV-02).
- **Accounts.** Each participant registers a fresh account with an address you give them, for example `p07@study.test` on the demo stack. Mailpit receives the verification email.

> Consent: "This is a study of the HouseVision software, not of you. It takes about 30 minutes. You can stop at any time without giving a reason. We record how long the tasks take and your answers to a short questionnaire, under a code, not your name. May we start?"

## Setup
- Use one laptop with the demo stack running (`infra/demo.env`) and Chrome at 1280 px or wider.
- Use the same rule set and seed data for everyone.
- Use a stopwatch, or the screen recording's clock if the participant agrees to recording.
- Don't help during the tasks. If the participant is stuck for 2 minutes, give the hint written for that task and mark `help` as yes.

## Tasks
Read each task aloud exactly as written. Record a row per task in `docs/evaluation/task-results.csv`.

| # | Task (read aloud) | Done when | Hint if stuck |
|---|---|---|---|
| 1 | "Create an account and sign in." | The projects page shows | "The link is in the email." |
| 2 | "Start a project for a 30 by 50 ft plot. Describe a two-storey house with three bedrooms, two bathrooms and a budget of 50 lakh." | Requirements saved as complete | "Look for the requirements form in the project." |
| 3 | "Ask HouseVision for designs and look at all the options it gives you." | The options are on screen | "Look under Designs." |
| 4 | "Rate each option from 1 (would not consider) to 5 (would choose)." | Done on paper, in any order. Don't tell them the order HouseVision used. | none |
| 5 | "Open the option you like best and make the kitchen bigger." | The change is saved | "Select the kitchen on the plan." |
| 6 | "Find out roughly what this house would cost." | An estimate is shown | "Look for Estimate." |
| 7 | "Share the design with a relative who has no account." | A share link is created | "Look under Sharing." |

- **NFR-USE-04:** count the participants who finish tasks 2 and 3 together within 600 seconds and without help.
- **Ratings (task 4):** record every option in `docs/evaluation/ranking-responses.csv`. The run id is the design request; `system_rank` is the option's position on screen (1 = first).

## Questionnaire (after the tasks)
These are the standard SUS items (Brooke, 1996), in this order, each answered from 1 (strongly disagree) to 5 (strongly agree). "The system" means HouseVision. Record the answers in `docs/evaluation/sus-responses.csv`.

1. I think that I would like to use this system frequently.
2. I found the system unnecessarily complex.
3. I thought the system was easy to use.
4. I think that I would need the support of a technical person to be able to use this system.
5. I found the various functions in this system were well integrated.
6. I thought there was too much inconsistency in this system.
7. I would imagine that most people would learn to use this system very quickly.
8. I found the system very cumbersome to use.
9. I felt very confident using the system.
10. I needed to learn a lot of things before I could get going with this system.

Ask for answers to every item, without discussion. Then ask one open question and note the answer: "What was the most confusing moment?"

## Scoring

```sh
node tests/evaluation/sus.mjs docs/evaluation/sus-responses.csv          # mean, 95% CI, adjective, target check
node tests/evaluation/ranking.mjs docs/evaluation/ranking-responses.csv  # NDCG@5 of the rule ranking against random order
```

Put the results into `docs/reports/EVALUATION.md` with the date, n, and any sessions you left out and why.
