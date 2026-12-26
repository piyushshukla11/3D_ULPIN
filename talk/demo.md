# Live demo, about 5 minutes

The point to make: **a survey can prove some things and not others, and this system says which.** Everything before step 9 leads there.

## Before the talk

1. On the day before: `./run.sh --demo` in one terminal, `make demo-check` in another. It clicks through this page and stops at the first thing that differs.
2. **Plug the laptop in and choose the fastest power mode.** On battery, in power-saver mode, steps that need 2 to 5 seconds took 20 to 40.
3. **Start `./run.sh --demo` again right before the talk.** That empties the registry; it refuses to register the same flat twice.
4. Open `http://127.0.0.1:5181` in Chrome or Edge, full screen, and **leave the start page open for 2 minutes**. The cities load behind it.
   Without that wait some steps take 10 seconds instead of 2 to 5.
5. Have the recorded video open in another window.

Needs Linux or macOS. It runs on this computer only, so the server is not reachable from outside.

## Route

| Step | Do | Say |
|---|---|---|
| 1 | *Launch*, then *Singapore* | India numbers its land parcels. The flats above them have no number of their own. We start in Singapore, because there our record of a tower and OpenStreetMap agree. For most of our Indian buildings they do not, or there is no second source. |
| 2 | Press `/`, type *Marina One*, click *East Tower* | The outline is real. Both sources say 34 floors, and still the page says *unverified*, because nobody measured it for us. Every storey gets a proposed ID. It is not an official ULPIN. |
| 3 | *Walk Inside* | We have no plan of this tower. **The rooms are invented** to show what a record could look like, as the badge says. |
| 4 | *First Person*, then `Page Up` nine times, walk with `W` | This is flat 9A. One storey, several owners: that is what the land record cannot show today. |
| 5 | *Back to City Map*, *OpenAPI*, *Find flats*, *Find the flats* | Now a real plan, from Switzerland. The model has never seen it. It groups 29 rooms into flats and gets 2 of 3 exactly right. It says itself that it is less sure about the third. |
| 6 | *Approve and register* without a name | Refused. A model may propose, but a person has to sign. |
| 7 | Type a name, *Approve and register* | Now it has an ID, and a random public ID that does not reveal the place. |
| 8 | *Register*, *Allocate an ID* | A simple flat, planned 3 metres high. |
| 9 | *Add a survey*, height `3.30`, *Phone scan*, *Compare* | Someone measured 30 cm too much. **Is this a violation? This phone cannot tell.** It could only prove 41 cm. |
| 10 | Same height, *Laser scan*, *Compare* | The same 30 cm, a better survey: now it is proven. **The building did not change. The evidence did.** |

Pause after step 10. That is the sentence people should remember.

## If something goes wrong

| What happens | What to do |
|---|---|
| No internet | Carry on. The globe shows a simple map and the city no photos; everything else works. `make demo-check OFFLINE=1` tests this |
| The globe is slow | Open `http://127.0.0.1:5181/?quality=low` |
| "Already registered" | Skip to step 9, or start `./run.sh --demo` again |
| "Port 8031 is in use" | An older copy is still running. Stop it with Ctrl+C in its terminal |
| Anything else | Show the video and keep talking. Do not repair things on stage |

## Record the video again

```bash
python scripts/demo_check.py --record ~/Work/ulpin-demo
```

It writes `demo.mp4`, without the loading pauses, and one picture per step. Neither belongs in the repository. The pictures of the README are made with
`python scripts/demo_check.py --pictures docs/images --wait 5`.
