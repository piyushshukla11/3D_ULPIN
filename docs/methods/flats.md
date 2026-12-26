# M3: from rooms to flats

Code: `src/ulpin3d/delineation/`. Measured in E7.

## Problem

Plans show rooms. Property needs flats. When the plan names the flat of each room, the plan decides. Often it does not.

## Method

1. **Graph.** Rooms are nodes; rooms closer than 60 cm are linked. Each link knows the thickness of the wall between the rooms, the length they share and
   the doors in it. Walls between flats are typically twice as thick as walls inside one (28 against 14 cm in our data).
2. **Scores.** Two models give each link the probability that both rooms belong to one flat, and each room the probability that it is a common area. A **graph network** sees the
   whole storey. **Boosted trees** judge each link and room on their own. Their answers are averaged; the share of the network is in `models/units/blend.json`. Both learned from 9,248
   Swiss storeys, with labels, doors or some of the doors hidden at random. The network also saw thicker, thinner, larger and smaller versions of the plans.
3. **Optimiser.** Scores contradict each other: A belongs to B, B to C, but A not to C. An integer program (correlation clustering) finds the grouping with
   the best total score that is free of contradictions. A test compares it with all possible groupings on small cases.
4. **Confidence.** A second small model, fitted on other homes, says how often proposals like this one were exactly right. For plans without wall thickness
   nothing was measured, so no confidence is given. The confidence is close to the truth above 50% and too high below: treat everything under 50% as probably wrong.

The result is a proposal. An examiner confirms it.

## Results

On 10,066 flats at Swiss sites the models had not seen, 93.0% are recovered exactly when the plan shows labels and doors, and 77.0% from room shapes alone. The best simple rule
reaches 54.3% and 10.2%. The optimiser adds 10.5 to 12.4 points.

On 1,220 flats of 400 invented tower storeys, drawn in another style than the Swiss plans, the result depends on the random start of the training. Five trainings recover between 87.7 and
98.0 percent there with labels and doors, and between 83.4 and 87.4 percent from shapes alone. At home it hardly changes: 91.5 to 93.3 percent.

A network trained on the Swiss plans only as they are looks as good at home. On the invented storeys three trainings gave anything from 75.7 to 97.7 percent, and 47.7 to 81.6 percent from
shapes. So varied training plans, together with the trees, do little for the best result and much for the worst.

**Never measured on Indian plans.**

## A trap in the training data

Swiss Dwellings lists 76% of the entrance doors more than once, usually once for the flat and once for the staircase, but only 5% of the other doors. Our first network was given the
number of door outlines between two rooms. It read the entrances from that number, scored better on the test homes, and failed on every plan that lists a door once. Trying the
finished system on a drawn storey showed it. A door now counts as there or not, however often a file lists it.
