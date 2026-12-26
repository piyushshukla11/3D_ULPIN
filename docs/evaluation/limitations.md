# Limits, risks and responsibilities

What the results do not show, and what could go wrong if someone used this system for real. The numbers are in [results.md](results.md).

## Nothing here was measured on an Indian building with known truth

We found no open dataset with an approved plan **and** a survey of the same Indian building. Other data had to stand in for it.

| Part | Measured on | What that leaves open |
|---|---|---|
| Decision rule (M1), E3 and E4 | Simulated surveys | Errors are drawn from a normal distribution, with one common shift per survey. Real surveys also have gross errors and errors that change from place to place |
| Natural key (M2), E2 | Real Swiss outlines, simulated surveys | A survey that finds another number of corners changes the key |
| Rooms to flats (M3), E7 | Real Swiss homes at unseen sites; invented tower storeys | Indian plans may differ in wall thickness, shafts, corridors and in how much they show. On the invented storeys, five trainings that differ only in their random start recover between 87.7 and 98.0 percent. How well it works on a new kind of plan is partly luck, and a test at home does not show it |
| Floor count (M4), E5 and E6 | New York; a small volunteer sample from Mumbai and Bengaluru | The promised 95% fell to 84.2% in India. The Indian entries themselves are unchecked. In New York it holds on average, but only in 89.7% for 6 to 10 floors |
| Buildings from photos, E8 | 16 Dutch squares, aerial photos at 20 cm per pixel | Indian roofs, dense settlements and drone photos |
| Ranking of findings, E9 | Simulated decisions | Whether real examiners would agree with it |
| Speed, E10 | One laptop, simple boxes | Many users at the same time |
| High-end mode, E11 | Not run | Everything that needs an NVIDIA card |

No land office, surveyor or lawyer has tried the system yet.

**The demonstration buildings are not data.** Their heights and floor counts were compiled by the team without noting the source, and the site calls them unverified. For 31 of them
Overture Maps also gives a height or a floor count, and only 2 agree within 15%. Some of its values clearly describe a low part of the building, others may be right where ours are
wrong. We did not settle this, and no result in this project uses these records.

## What the checks cannot do

* **A careful rule leaves many cases open.** With a survey error of 5 cm, a correct building of 12 storeys is not confirmed as a whole in any of our simulations. It is not accused
  either; it stays UNVERIFIABLE. Confirming it takes a better survey.
* **The rule is as honest as the stated error.** If a survey is really twice as inexact as it says, a building on the limit is accused in 20.5% of surveys instead of 5% (E4).
  Surveys need independent check points, not the error that the software prints.
* **PASS means "no violation proven or likely within these rules".** Rules nobody wrote are not checked: fire safety, structure, light, floor area ratio.
* **The planted defects are of kinds we had written checks for.** Finding all of them says nothing about other kinds.
* **Limits are our own**, except for one. An authority has to set them.
* **The legal mapping needs a lawyer.** Several Acts were read only in part or through secondary sources; `statutes.yaml` says which.
* **False alarms are rare, not absent.** Each kind of check may wrongly accuse a building that just keeps the limit in about 5% of surveys (6.0% at worst in E3).

## Who could be harmed

| Risk | What the system does | What the operator must do |
|---|---|---|
| A finding is taken as proof, and someone gets a demolition notice | Shows the error, the probability and what the survey could prove at best; an examiner decides | Never act on a finding without a visit and a hearing |
| People without approved plans, as in informal settlements, get "cannot tell" everywhere | Calls it missing evidence, never a violation | Never read "no plan" as "illegal" |
| Examiners trust a model because it looks sure | Proposals are marked, and confidence is shown only where it was measured | Check samples of accepted proposals |
| IDs and exports reveal where people live and how their homes look inside | Holders are stored under pseudonyms. A random public ID can be shown instead of the ID, which contains the number of the parcel | Publish only the public ID, never the ID, the natural key, the address or the plan of a home. The Land Resources Department wants even the 2D number kept from the public, because it reveals the exact place |
| Drone photos show people and private courtyards | Photos stay on the server that processes them | Permission for the flight, a reason for keeping the photos, and a date for deleting them |
| Someone changes old records | Hash chain and signed checkpoints | Keep the checkpoints and the signing key away from the database |

## Not ready for real records

**The server has no login.** Anyone who can reach it can read everything and, unless it runs in read-only mode, register objects and record decisions under any name. The log proves what was written, not who wrote it. Before real use it
needs accounts with roles, encryption of personal data, backups and a security review.

## Not official

The identifiers are proposals. They are not issued by any authority and say nothing about who owns what.
