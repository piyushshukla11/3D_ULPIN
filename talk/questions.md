# Questions that will come

Short answers, honest ones first. Say "we have not measured that" when it is true. It is the point of the talk.

## The hard ones

**1. Did you test this in India?**
No, not on a building whose true shape is known. We found no open data with an approved plan and a survey of the same Indian building. What we could test, floor counts from
volunteer data in Mumbai and Bengaluru, got worse: the range held in 84.2% of cases instead of 95%. One Indian building is our next step.

**2. Your surveys are simulated. What are the results worth then?**
They show whether the rule does what the theory says, and how the rules differ from each other. They do not show how good real surveys are. Real ones have gross errors and miss corners, so
expect the key to survive less often.

**3. Is this an official ULPIN?**
No. It is a proposal by a team. Only the authorities can issue such numbers.

**4. Others have proposed 3D IDs for India. What is new?**
Not the ID. We looked at 73 public projects on the same problem; many make IDs from geometry and check overlaps. We found none with a third answer, "cannot tell", and few that measure how well
their method works. New here: one decision rule for all measured checks with the smallest provable violation, a key measured under survey errors, and flats from rooms scored on real homes.

**5. 6.0% false accusations is more than the 5% you promise.**
It is the worst of many cases, with 400 surveys each. For a true rate of 5%, two points up or down are chance.

**6. "Cannot tell" everywhere is useless for an office.**
With a poor survey, yes, and that is worth knowing. Each open case says how exact a survey has to be to settle it. A survey with 5 cm error proves violations from 15 cm.

**7. Can this lead to homes being demolished?**
It must not. A finding speaks about a rule and a survey, not about guilt. Nobody should act on it without a visit and a hearing. Homes without an approved plan get "cannot tell", and that must never
be read as illegal.

## About the methods

**8. Why 95% and 90%?**
They are common choices and settings, not laws. An authority should choose them by the harm of each mistake.

**9. What if the stated error of a survey is wrong?**
Then the rule is wrong too. If the real error is twice the stated one, false accusations rise to 20.5%. So the error has to come from independent check points.

**10. Is the smallest provable violation not just the minimal detectable bias?**
Yes, and we say so. Geodesy has used it for decades. We apply it to property rules and report it with every result; we found nobody who does.

**11. Why does your key fail at 10 cm?**
Each corner may move by a quarter of a metre at most. At 10 cm error, some corner of a flat with many corners moves further. It survives in 46.0% of cases. Then the system compares the volumes instead.

**12. A key from centre and size survives longer. Why not use that?**
Because it sees too little: it notices only 22.4% of walls moved by half a metre, ours 99.6%.

**13. Why not ask a large language model which rooms form a flat?**
We did not test that. Our network has about 600 thousand parameters, runs on a laptop processor in milliseconds, gives the same answer every time, and its confidence was measured.

**14. How do you know that the network did not just learn the data?**
The first one did. The Swiss data lists 76% of entrance doors more than once, and the network had learned that. We found it by drawing a storey ourselves. Now we also test on 400 storeys that we
invented, and we train several times. On real homes that gives 91.5 to 93.3%. On the invented storeys it moves between 87.7 and 98.0%, so on a new kind of plan the result is partly luck.

**15. What does the large GPU model bring?**
Nothing we could measure: +0.1 points on 16 squares, with an interval from -1.7 to +2.2. Drone photos may turn into finer 3D on a strong card; we have not run that.

## About the system

**16. Who is responsible when it is wrong?**
The person who signs. A model only proposes. The name of whoever approves is kept in the version and in the log.

**17. Can an administrator change old records?**
Not without a trace, as long as somebody outside keeps a signed checkpoint. Then every later change of old entries shows. A hash chain alone would not be enough: whoever has the database can compute it again.

**18. What about privacy?**
IDs and plans show where and how people live. Only the random public ID may be shown to others. The present server has no login, so it must not hold real records.

**19. Does the law allow property in tunnels or in the air?**
For flats there are Acts in Maharashtra and Karnataka. For tunnels we found a right of use, not a title of its own. For the air we found height limits, which restrict and do not give a right. This is our own reading;
a lawyer has to check it.

**20. How large can it get?**
With one million objects on a laptop, finding one takes 0.03 ms and running all its checks 22 ms. One office, simple shapes. Many offices at the same time need another database.

**21. Did you use AI to write this?**
Answer truthfully and name the tool and what it did: for the code, the text and the slides. Agree on this answer in the team before the talk; it has to match the statement in the paper.

**22. Can we use it?**
The code is public under Apache-2.0. The data keeps its own licences; `NOTICE` lists them.
