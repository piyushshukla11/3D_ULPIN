# Keys made from geometry, and logs that cannot be rewritten

**UBID** (specification and FAQ read in full; the paper itself had no readable open copy).
- Key = grid cell of the centroid plus four extents of the bounding box, 2D only.
- Two buildings are duplicates when the overlap of their boxes passes a threshold chosen by the user. UBID
  does not expect two surveys to give the same string.

**Dodis et al. 2008** (key sections). A *secure sketch* publishes helper data that "allows exact recovery of w
given another value that is close to w". Our stored grid shift is a simple, non-secret case of this.

**Similar projects:** STRATA hashes geometry with positions rounded to about 1 cm and heights to 10 cm (read again in its code on 26 December 2026); others hash rounded centroids or
exact coordinates. See `../similar_projects.md`.

**Crosby & Wallach 2009** (key sections). A log is not tamper-evident if nobody checks its commitments. A
history tree gives a 3 KB proof where a hash chain might need 800 MB for 80 million events.

**What it means for us:** the novelty in M2 is only the stored shift and the measured survival rate. M5 is
established technique.
