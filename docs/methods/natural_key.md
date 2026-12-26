# M2: a natural key that survives a new survey

Code: `src/ulpin3d/identity/natural_key.py`. Measured in E2.

## Problem

Hashing the geometry of a flat gives a name that everyone can compute. But two surveys never give exactly the same coordinates, and a hash changes
completely with the smallest difference. Rounding does not help enough: a corner close to the edge of a grid cell falls into another cell.

## Method

At registration:

1. Take the outline of the flat and its two heights, in map coordinates. Solids that are not upright use all their corners.
2. Leave out details no survey would find. The limit, between 5 and 50 cm, is chosen in the middle of the widest range where the number of corners
   does not change, and stored.
3. For each corner, store the **offset**: where it lies inside its 50 cm grid cell.
4. Hash the class, the map zone, the offsets and the cell numbers.

With a new survey: apply the same detail limit, walk around the outline to find which corner is which, subtract the stored offsets, and round. Each corner
lands in its old cell as long as it moved by less than half a cell, however many corners there are. The hash is then the same.

This is the code-offset construction of Dodis et al. (2008), made for noisy fingerprints. We use it for walls; nothing here is secret. The offsets do not
say in which cells the corners are.

## Results

On 2,700 real flat outlines, 94.6% of the keys survive a survey error of 2 cm and 86.5% one of 5 cm. A wall moved by 50 cm is noticed in 99.6% of cases, one moved by
1 m always. Rounding to 10 cm survives in 1.8% and 0.04%. A key from the centre and size of a flat survives as often as ours up to an error of 5 cm, and more
often at 10 cm (76.6% against 46.0%), but it notices only 22.4% of the 50 cm changes.

## Limits

* When a survey finds another number of corners, the key changes. `POST /verify` then compares the shapes and answers `DRIFT`.
* Smaller changes can go unnoticed: a wall moved by 25 cm is noticed in 67.6% of cases, one moved by 10 cm in 2.7%. The key recognises objects; it does not check them.
* Old versions: version 1 hashed triangles, version 2 stored one common shift for all corners. Both are in E2 as baselines.
