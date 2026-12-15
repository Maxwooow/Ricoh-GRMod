// SPDX-License-Identifier: GPL-2.0-only
/*
 * Movie AF, GR IV 1.20: the camera's own wobbling AF, steered by the image-plane phase data, with a recording.
 *
 * What the camera does while a movie is recorded (tools/gr4v121/videoaf/README.md):
 *  - every focusing frame goes to the wobbling module (CafWobbling, object + 0x15C8).  In its travel state
 *    (module + 0xE5 == 5) it votes over the focus areas (0x5362CB08): 0 = the peak is passed, 1 = the focus is
 *    in direction 0, 2 = in direction 1, 3 = go on.  A vote against the direction of travel turns it round
 *    (0x53630220 ..).  Then it sends one step of (count + 1) x basic step lens units (module + 0xC78, + 0x10),
 *    limited by + 0x1E, and waits for the lens.
 *  - once in focus it stands by; every frame a monitor (0x536228AC) decides whether to search again, and asks
 *    for it with 0x5360A4F0 (parent, 2, 2, 0).
 *  - the phase module (object + 0x60) gives, every frame, per area a value and a direction for all of them.
 *    Measured on six recordings with the lens's own position (value paired with the position 7 frames before,
 *    three or more reliable areas): remaining distance = 0.37 x median value (10th percentile 0.28) and the
 *    direction right in 99 % and more, for values of 150 and more.  After a fast move the value needs up to
 *    18 frames to show it (camera, 2026-11-14: unchanged for 11 frames after a 66 unit step, right after 18).
 *
 * What this module adds:
 *  0. what the phase data is taken to say.  A "strong" result has three reliable areas and a value of STRONG_FROM
 *     or more.  The module acts only on AGREE strong results in a row for the same direction, the later one at
 *     most RECENT frames old; results from fewer areas for the same direction, and frames without a result,
 *     neither count nor break the row; a result for the other direction, or three areas saying "near", ends it.
 *     The row is counted in standby too, so a search starts with what the frames before it said.  Two values
 *     come from a row, both less what the lens has moved that way since LAG frames before the later result
 *     appeared (a result is 4 .. 6 frames behind the lens when it appears: camera, 2026-11-14, 29 fast steps):
 *     "left for certain", the smaller of the last two strong values, which the direction rules use; and "left
 *     for the step", the later value but at most 1.5 x the one before (one reading far above its neighbours
 *     happens when the scene changes).  A later result from fewer areas lowers both.
 *  1. step size (travel state, lens travelling the way of such a row): a fast step of FAST_Q8 of what is left
 *     for the step (about three quarters of the distance at the usual ratio), at least FAST_MIN (a further one
 *     in the same travel: FAST_AGAIN) and at most FAST_MAX units; it alone is marked for the lens's ordinary speed (state + 0x54, read by the speed stub).
 *     Not on the first step of a climb (module + 0xCB0 == 0): there the camera sets its count anew (0x53630468),
 *     so the fast step goes out one step later (in version 5 it was lost there and taken for sent).  It counts
 *     as sent only when the camera's step is the amount named (the camera's limit is set to it for that step).  While the lens moves and until LAG frames after
 *     it has stopped, results end the row (they were taken before or during the move); the steps then are quiet
 *     ones: two basic steps until 5/16 of the fast step have been added, then the smallest.  Without such a
 *     row, three reliable areas and the lens travelling the phase way: two basic steps while the value as it is
 *     says QUIET_FROM units or more, else the smallest; the phase direction against the travel and a small value
 *     (the focus was just passed): the smallest step.  Everything else is the camera's own count, unmarked.
 *  2. direction: with such a row and STRONG_FROM or more left for certain, the vote's result is replaced where
 *     it matters.  Against the row's direction the camera is made to turn round (its own code does it): within
 *     YOUNG frames of the travel's beginning or last turn on a row of AGREE (the camera's first direction is
 *     direction 1 nearly always, right or wrong: 6 of 9 searches for a near subject began the wrong way);
 *     later, when the camera has kept its direction for a while, only on a row of OLD_AGREE with OLD_FROM left
 *     (a subject leaving the picture gives a few strong results that point back at it).  When the camera wants
 *     to stop or turn while it travels the row's way, it goes on.
 *  3. trust: once the module steers, the phase value has to follow the lens: when the lens's own position has
 *     gone PROOF_UNITS the phase way (as far as a value PROOF_LAG frames old can show), the median must have
 *     fallen by at least that many; if not, or if votes were replaced for STALL_FRAMES frames without the lens
 *     getting that far, or after three forced turns in a short time, the module leaves the camera alone for
 *     DISTRUST_FRAMES frames, twice as long every further time (up to DISTRUST_MAX).
 *  4. standby: when the camera stands by although the row is RESTART_AGREE strong results long, the module asks
 *     for a new search the way the camera's monitor does, RESTART_WAIT frames after the standby began at the
 *     earliest.  If such a search ends within RESTART_PROOF units of where it began, the next one waits
 *     RESTART_PENALTY frames, twice as long every further time.
 *  5. keeping the focus without a search (version 7; flags bit 4).  The camera's own way while a movie is recorded:
 *     whenever its monitor finds the scene changed (the camera moved, something moved) it empties the phase
 *     computation every frame (0x53622A14 -> 0x5363F928) and, when the scene has settled, starts a whole new
 *     contrast search, which passes the focus and comes back: walking round a subject the picture goes out of
 *     focus and back again and again although the subject never left the focus.  Now, with the hook word
 *     0x536229CC (the phase computation is no longer emptied while recording):
 *     - a "follow row" is AGREE results in succession with three reliable areas, the same direction and a value
 *       of FOLLOW_FROM or more (FINE_FROM within EPISODE frames of a step; CALM_FROM for CALM frames after small
 *       steps to, fro and to again; for the far direction: not when two areas still read less than IN_AREA while
 *       the median is twice that, i.e. the subject has left only part of the frame);
 *     - in standby, on a follow row, the lens is sent straight there by the wobbling module's own lens move
 *       (0x53630DFC: its backlash rule, its speed, the fast mark from FAST_MIN units on).  The lens takes a move only
 *       from who holds it (lens + 0x14, checked at 0x5360E2FC), and in standby nobody does: the camera takes it for
 *       the movie AF when a search begins (0x53626C9C) and gives it back when the search ends (0x5361476C).  Version 7
 *       did not know: on the camera (VQ621721, 2026-11-14) nine steps were sent and none taken, the module took
 *       that for a reason to leave the camera alone for 4, 8 and 16 s, and did not ask for a search either, so the
 *       picture stayed out of focus for up to 10 s.  Version 8 takes the lens the same way (0x5360E2C0 (lens, 2))
 *       and gives it back when it has stopped (0x5360E758).  Whether the lens then moves, only the camera can show;
 *       so a step of DEAD_UNITS or more that has not moved the lens at all DEAD_FRAMES frames later (a taken one
 *       shows in the next frame) counts as not taken: the rows of results are put back as they were and a search
 *       is asked for in that frame (see below); if no step straight has ever moved the lens in this recording none
 *       is tried any more, else none for DIRECT_BLOCK frames after STUCK in a row.  Not taken is no reason to lose
 *       trust.  The step (see SHARE, SHARE_FAR_AGREE): near 0.19 x the first 100 of the value + 0.24 x the rest; far 0.31
 *       x the value when the areas agree, else 0.24; sized by the last value, at most twice the one before; a fast one from
 *       STEP_FAST units on.  Results count again LAG frames after the lens has stopped; within EPISODE frames of a
 *       step, a value for the same direction that is not more than 1.5 x the value before that step is "going
 *       on" if the value fell for that step as it should (FELL_Q8): one result is enough (sized by no more than
 *       the value before that step), and so on until the value is below
 *       the threshold; and when the lens then rests with the mean of the last results TRIM_FROM or more to one
 *       side, one small step for that.  A large value for the far direction that is not such a going on waits
 *       FAR_HOLD frames first: a subject slipping out of the frame for a moment must not send the lens to the
 *       background;
 *     - where no step straight is to be had (the lens takes none, or it is someone else's, or the trust is gone), the
 *       module asks for a search itself, as in 4: without trust on RESTART_AGREE strong results; else on AGREE
 *       results of ASK_FROM (a far subject of STRONG_FROM after FAR_HOLD frames);
 *     - when the camera's own decision wants a new search (0x53615130), it is refused as long as the phase data
 *       was usable within the last BLIND frames and has not said "out of focus" for OUT_LIMIT frames without a
 *       step (where no step straight is to be had: as long as the last usable value is below QUIET_BELOW);
 *       otherwise the camera searches as before, steered as in 1 .. 4.  Refusing is not for ever: after VETO_CAP
 *       frames of it one search is let through; if the phase data then reads QUIET_BELOW or more at the place that
 *       search ended (twice), it does not agree with the picture and nothing is refused any more in this recording;
 *       else the limit is doubled;
 *     - a step of JUDGE_FROM units or more is judged by the first result after it (version 12, see judge_step): a
 *       value that has risen by two units per lens unit moved, two steps in a row, is a wrong phase direction: trust
 *       lost as in 3, until the camera's own search has had its turn.  So are FLIPS steps after which the value read
 *       as much on the other side.  A value that merely has not fallen (a subject moving away, one still coming in)
 *       only makes the next step wait for its own row; NOFALL in a row hand over to the camera for a while.  Nothing
 *       is taken back.  No step back the other way for LOCK_SHORT frames after a step where the value is LOCK_BIG or
 *       more, LOCK_LONG where it is less (Canon), and the camera's own search is refused for that time.  No step
 *       while a request for a search stands (object + 0x85CB).
 *     - version 14: without phase data after a result that said "in focus", the camera's own search waits BLIND_IN_FOCUS
 *       frames instead of BLIND (may_search).  Version 15: every wait is in seconds (rate_q8): the numbers are those of 60
 *       frames a second, where every earlier version was made and used, and at 30 or 24 they are that many fewer frames.
 *       Version 16 (NO_FALLBACK): while the phase pipeline runs the camera's own search is never let through nor asked for;
 *       the lens stays where it is until the phase data says where to go.  Thresholds and far shares derived from the
 *       recordings with their movies (FOLLOW_FROM, TRIM_FROM, SHARE_FAR_AGREE, SHARE_FAR_MIXED).
 *     - version 12 also writes to the file what else the phase block holds and has never been looked at on a camera
 *       (struct zframe): the factory's own per-area lens targets, a direction per area, its quality flags, and the
 *       lens position the block was made with.
 * Starting, peak finding, the slow sweep and the return to the peak are the camera's own.
 *
 * Entry vafquick(ctx, which, argument, value):
 *   which 0: in place of the call of the wobbling step 0x5361F6C8 at 0x53626a44; argument = the CafProcess object.
 *   which 1: the object's "movie record state 0" callback has run (recording ended): the file is written.
 *   which 2: the travel state's vote has run (0x5363003C); argument = its result; returns the result to use.
 *   which 3: the standby monitor has run (0x53627020); argument = the object, value = its "scene changed" flag.
 *   which 4: the camera's own decision is about to ask for a new search (0x53615130); argument = the object;
 *            returns 1 (ask) or 0 (do not).
 *   which 5 (version 18): the request for a new search has been called, by anyone; argument = the caller (lr), value = its
 *            first two arguments (r1 | r2 << 8): noted in the event ring, nothing else.
 * Position independent, no data section, no library calls.
 */
typedef unsigned char u8;
typedef unsigned short u16;
typedef short s16;
typedef unsigned int u32;
typedef int s32;
typedef u32 uptr;

struct ctx {
    u32 magic;
    uptr *slot;                             /* RAM word, zero at start-up */
    u32 flags;                              /* bit 0: step size, bit 1: direction, bit 2: recording file, bit 3: standby, bit 4: keeping the focus without a search */
    void *(*alloc)(u32);                    /* operator new */
    u8 *(*timer_holder)(void);              /* + 0xC: elapsed timer */
    u32 (*tick)(void *);
    u32 (*elapsed)(void *, u32, u32, u32);  /* (timer, earlier, later, 0) -> microseconds */
    u8 *(*file_holder)(void);               /* + 0x14: file service */
    u32 (*step)(u8 *, u32);                 /* 0x5361F6C8, the wobbling step (object, 1) */
    s32 (*lens_position)(u8 *);             /* 0x5360E934 (lens) */
    u32 (*restart)(u8 *, u32, u32, u32);    /* 0x5360A4F0 (object + 0x48, 2, 2, 0): ask for a new search */
    u32 (*lens_state)(u8 *, u32);           /* 0x5360F0F0 (object + 0x50, 0): 1 = no new search now */
    void (*move)(u8 *, u32, u32, u32);      /* 0x53630DFC (wobbling module, amount, speed, 1): its lens move, direction from module + 0x21 */
    u32 (*acquire)(u8 *, u32);              /* 0x5360E2C0 (lens, 2): the lens is taken for the movie AF (1: it is ours) */
    u32 (*release)(u8 *, u32);              /* 0x5360E758 (lens, 2): given back (0: not ours, or still moving) */
    const u8 *latch;                        /* version 17: the 4K latch of movie4k.ts (bit 0: the live view is set up for 4K), 0 without one */
    s32 far_end, near_end;                  /* version 22: the ends of the lens's travel as lens_position gives them (-159, 400 in every record) */
    const u8 *zaf;                          /* version 23: a byte the 4K probe renews every frame, saying whether the ZAF's input is new (0: no such byte,
                                               always new) ... */
    u32 zaf_bits;                           /* ... new when ((byte ^ (zaf_bits >> 8)) & mask) != 0, mask = zaf_bits & 0xFF (0: 0xFF) */
};

#define MAGIC 0x51414656u /* "VFAQ" */
#define VERSION 36
#define RECORDS 575u   /* version 36: 579 before (the take-over's log and state in the header);  version 34: 580 before (the dead-data verdicts in the header, the soft verdict's state);  version 32: 592 before (the per-frame byte of the repacked rows, r4tl); version 31: 600 before (the rules' history and the step list); version 30: 640 before (room for the tick log, TLOG); version 23: 680 before (records 4 bytes longer) */
#define TLOG 1024u     /* version 30: one entry per frame of the recording, the first TLOG of them (34 s at 30) */
#define NO_MARK 0xffffu
#define FAST_Q8 72u             /* 0.28 of the value (the 10th percentile of remaining / value): the fast step, and what a lens unit is worth in value (256 / 72) */
#define FAST_MIN 24u            /* the smallest fast step.  (A row is of values of 150 and more: below that 0.28 x value passed the focus in a quarter of the
                                   recorded frames.  What the lens has moved since is taken off, so the step can be smaller than 0.28 x 150 = 42.) */
#define FAST_AGAIN 42u          /* a further fast step in the same travel needs this much */
#define FAST_SEEN 42            /* lens units moved since a result was taken, from which that result is taken not to show a fast step yet */
#define FAST_MAX 200u
#define QUIET_COUNT 1u
#define QUIET_FROM 18u          /* lens units left by the value as it is, from which a quiet step is two basic steps */
#define AREAS 3u
#define STRONG_FROM 150u        /* a strong result: AREAS reliable areas and this value (direction right in 99 % of the recorded frames) */
#define AGREE 2u                /* strong results in a row for one direction before the module acts */
#define RECENT_60 12u              /* ... the later of them at most this many frames ago */
#define RECENT T(RECENT_60)
#define RUN_GAP_60 30u             /* a strong result this long after the last one starts a new row */
#define RUN_GAP T(RUN_GAP_60)
#define LAG_60 8u                  /* frames a result is taken to be behind the lens when it appears (measured 4 .. 6) */
#define LAG TL(LAG_60)
#define STALE_60 20u               /* a result standing longer than this says nothing about the step size */
#define STALE T(STALE_60)
#define ARRIVED 6               /* lens units a frame: less, and a fast step has ended */
#define YOUNG_60 20u               /* frames after the travel began or turned in which AGREE results turn it round; later it takes OLD_AGREE of OLD_FROM */
#define YOUNG T(YOUNG_60)
#define OLD_AGREE 3u
#define OLD_FROM 180u
#define REVERSE_BLOCK_60 20u       /* frames between two forced turns */
#define REVERSE_BLOCK T(REVERSE_BLOCK_60)
#define REVERSAL_SCORE_60 60u      /* per forced turn; one less each frame: three turns within about 40 frames lose the trust */
#define REVERSAL_SCORE T(REVERSAL_SCORE_60)
#define REVERSAL_LIMIT_60 100u
#define REVERSAL_LIMIT T(REVERSAL_LIMIT_60)
#define CAMPAIGN_FROM 150u
#define PROOF_UNITS 50
#define PROOF_LAG_60 16u
#define PROOF_LAG TL(PROOF_LAG_60)
#define STALL_FRAMES_60 120u
#define STALL_FRAMES T(STALL_FRAMES_60)
#define DISTRUST_FRAMES_60 60u  /* version 17: 1 s without steps after trust was lost (no search any more to wait for); 240u before */ 
#define DISTRUST_FRAMES T(DISTRUST_FRAMES_60)
#define DISTRUST_MAX_60 3600u
#define DISTRUST_MAX T(DISTRUST_MAX_60)
#define RESTART_AGREE 4u
#define RESTART_FRESH_60 8u        /* the last strong result at most this many frames ago */
#define RESTART_FRESH T(RESTART_FRESH_60)
#define RESTART_WAIT_60 8u         /* frames of standby before the module may ask */
#define RESTART_WAIT T(RESTART_WAIT_60)
#define RESTART_RETRY_60 30u       /* frames between two requests */
#define RESTART_RETRY T(RESTART_RETRY_60)
#define RESTART_PROOF 15
#define RESTART_PENALTY_60 120u
#define RESTART_PENALTY T(RESTART_PENALTY_60)
#define FOLLOW_FROM 30u  /* version 17: back to version 15 (version 16 made the lens slow to answer, user, 2026-11-28); 60u before */          /* a value from which the lens follows in standby (version 16; 30 before).  Derived from the recordings with their movies
                                   (measured 2026-11-28): with the picture in focus by its sharpness, readings of 30 .. 60 are out of focus in about half
                                   the cases and then by 2 .. 4 lens units, inside the depth of focus the FHD picture shows (+-6 units, +-17 value units);
                                   two results in a row beyond 30 the same way while in focus: 0.20, beyond 60: 0.11.  In the closed loop with the noise of
                                   two still scenes (sd 17; night about twice that): no step at rest (8 a minute with 30; at night 74 -> 10), far changes
                                   as fast or faster with the far share below; smaller offsets are left to the mean at rest (TRIM_FROM) */
#define FINE_FROM 26u  /* version 17: back to version 15 (version 16 made the lens slow to answer, user, 2026-11-28); 52u before */            /* ... and from which it goes on within EPISODE frames of a step (the same share of FOLLOW_FROM as before: 26 / 30) */
#define CALM_FROM 60u  /* version 17: back to version 15 (version 16 made the lens slow to answer, user, 2026-11-28); 90u before */            /* the value it takes for CALM frames after small steps to, fro and to again (above FOLLOW_FROM; 60 before) */
#define CALM_60 240u
#define CALM T(CALM_60)
#define TRIM_FROM 14u  /* version 17: back to version 15 (version 16 made the lens slow to answer, user, 2026-11-28); 17u before */            /* the lens at rest, every result below FOLLOW_FROM: the running mean (a new result has a quarter of the weight) from which a last small step is made
                                   (version 16: 17, the depth of focus the FHD picture shows in value units; 14 before) */
#define TRIM_RESULTS 8u         /* ... after this many results at rest */
#define IN_AREA 40u             /* an area reading less than this is in focus */
#define SHARE 77u  /* version 17: near, the whole way: the median 0.304 [95 %: 0.267 .. 0.323] of 142 readings with the focus found in the movie, less 3 units; 61u before */                /* 0.24: the share of the value a step straight from standby takes.  What a value unit was worth in lens units on the
                                   camera (two recordings of version 8, the whole way to the focus against the value the first step was sized by):
                                   0.24 .. 0.27 where the value had settled, more (up to 0.58) where the subject was still coming into the frame and
                                   the first value was too small; 0.31 .. 0.42 in four ways back to the background.  What single steps showed (lens
                                   movement / fall of the value) went from 0.16 to 0.78, the subject moving meanwhile, and the smallest of three of them
                                   held version 8 at 0.20: learning it from steps is gone.  (0.28 for the far direction passed the focus by 17 .. 25
                                   units in the closed loop where a value unit is worth 0.24 there too.) */
#define SHARE_SMALL 64u  /* version 17: 0.25 for the first SMALL_TO, the median of near readings of 30 .. 60 (0.256, 25 readings; 60 .. 100: 0.299); 49u before */          /* 0.19 for the first SMALL_TO of a value: near the focus a value unit is worth less (camera, the last steps of twelve
                                   ways: 6 units left at a value of 34, 8 at 42 and 48, 16 at 94, 19 at 99; a larger share there passed the focus by 8
                                   units and one more step came back).  So a step is 0.19 x value up to SMALL_TO, and 0.19 x SMALL_TO + 0.24 x the rest
                                   beyond: 34 units for 165 (camera: 38 left), 51 for 236 (61), 87 for 384 (95), 170 for 731 (173) */
#define BACKLASH 3u             /* lens units a step straight ends beyond its amount (dynamics.py: every one of 92 steps followed frame by frame) */
#define SMALL_TO 100u
#define STEP_FAST 4u  /* version 17: every step from 4 units at the fast speed (40 x amount units/s, above the 120 the camera asks from 4 units on); the small
                                   step for the mean too; 6u before */             /* lens units from which a step straight is a fast one (version 8: 24, and the smaller ones crept at 120 units/s) */
#define FELL_Q8 142u            /* a step is taken to have done what the value said when the value fell by a unit per 0.55 lens units or more (142 / 256) */
/* Version 12: what other makers' published rules say, as far as this camera allows (README.md), and what the
   pooled recordings of versions 8 .. 11 show.  The four numbers below can be set from the compiler's command line for the comparison
   builds of sim_follow.py. */
#ifndef LAG_STOP_60
#define LAG_STOP_60 5u  /* version 17: the median frame after the stop at which a result shows the step is 3 at 60 (dynamics.py, 72 steps); 7u before */              /* frames after the lens was seen to have stopped (one frame after it did) from which results count again.  Canon subtracts
                                   the lens's travel since the measurement's exposure from every value; which exposure a result belongs to is not known
                                   here, only that a result is 3 .. 7 frames behind when it appears (camera, 60 large steps of versions 9 .. 11, records
                                   8 frames apart; an older measurement says up to 8).  So: results that appear 8 frames or more after the stop.  Up to
                                   version 11: 9 frames, and 11 for a single result.  The file now has the frames after the first large steps one by
                                   one (PROBES), to settle the number. */
#endif
#define LAG_STOP TL(LAG_STOP_60)
#ifndef STEP_CAP
#define STEP_CAP 0u             /* the most lens units a step straight takes (0: no limit).  Olympus steps by bands of the defocus instead of the amount itself */
#endif
#ifndef GAIN_Q8
#define GAIN_Q8 256u            /* a factor on every step straight (256 = 1).  libcamera moves a small share of the error every frame */
#endif
#ifndef SHARE_FAR_AGREE
#define SHARE_FAR_AGREE 94u  /* version 17: the median 0.366 of lens units a value unit, far (the step less the 3 units the lens adds itself, units_for); 93u before */      /* version 16: 0.36, the median of lens units to the focus a value unit for the far direction, 100 and more, three
                                   areas and more (255 readings with the focus found in the movie: 0.366 [95 %: 0.351 .. 0.372]); the lens does not
                                   pass a step's end (it ends 3 units beyond the amount every time, its backlash rule).  Before: 0.31 of the value for the far direction when the areas agree (largest - smallest <= 0.3 x median, four areas or more): the
                                   true distance was 0.31 .. 0.43 of the value there in 26 steps (10 %: 0.31, median 0.39) */
#endif
#define SHARE_FAR_MIXED 94u  /* version 17: as when the areas agree: the whole way at once, the next step at full speed puts it right; 70u before */      /* 0.27 when they do not, three quarters of the median (version 16; 0.24 before) */
#define WRONG 2u                /* steps in a row after which the value had risen by two units and more per lens unit moved, as a step the wrong way makes it
                                   (2.5 .. 5): the phase direction is wrong, trust lost.
                                   (A value that only fails to fall is a subject moving away, or one still coming into the frame: camera, version 11, trust
                                   lost on a hand moving away, and 12 s of the camera's own searches.) */
#define NOFALL 4u               /* steps in a row without the value falling: no step straight for DIRECT_BLOCK frames, the camera's turn (Fujifilm: contrast
                                   after N failures in a row) */
#define LOCK_BIG 90u            /* Canon: no step back the other way for 0.3 s where the defocus is large, for 1 s where it is small */
#define LOCK_SHORT_60 6u  /* version 17: a step past the focus is put right at once (user: rather to and fro, every move at full speed); 18u before */ 
#define LOCK_SHORT T(LOCK_SHORT_60)
#define LOCK_LONG_60 18u  /* version 17: the same; 60u before */ 
#define LOCK_LONG T(LOCK_LONG_60)
#define LOCK_SHORT_FHD_60 45u   /* version 36, FHD rows only (k4 == 0): no step back the other way for 0.75 s / 1.5 s (rest report: 30 % of the FHD steps on record were
                                   reversed within 0.7 s; with 45 / 90 the replay of three FHD clips had 1 such pair instead of 50).  Every other row keeps LOCK_SHORT_60 / LOCK_LONG_60 */
#define LOCK_LONG_FHD_60 90u
#define LOCK_S (s->k4 || s->tw_untrusted ? LOCK_SHORT : T(LOCK_SHORT_FHD_60))   /* (review: the old lock until a place is known in focus after a take-over) */
#define LOCK_L (s->k4 || s->tw_untrusted ? LOCK_LONG : T(LOCK_LONG_FHD_60))
#define PROBES 12u             /* the first steps of 40 units and more of a recording are followed frame by frame for PROBE_FRAMES frames (file only) */
#define PROBE_FRAMES 16u
#define PROBE_FROM 40u
#define WEAK_AGREE 4u           /* results in a row from one or two reliable areas, the same direction, STRONG_FROM or more, and none from three areas
                                   meanwhile: the lens goes there too.  (Camera, version 10: the hand gone, the background read far 267 .. 376 from one
                                   or two areas seven times in 0.9 s, nothing counted as usable, and after 45 frames the camera's own search was let
                                   through: 1.6 s.  In five recordings of versions 8 to 10 there is no such row while the picture was in focus.) */
#define WEAK_STEPS (NO_FALLBACK ? 6u : 3u)  /* ... that many steps at most before three areas have agreed again (version 16: 6; with 3 the camera's own search
                                   finished the way) */
#define WEAK_FROM (NO_FALLBACK ? 100u : STRONG_FROM)  /* the value from which results of one or two areas make a row (version 16: 100, the camera's own search no
                                   longer finishes the way: with the focus found in the movie, readings of 1 .. 2 areas of 90 .. 150 were out of focus in
                                   0.65 of the cases and then the right way in 0.85; 150 and more: 0.74 .. 0.88 and 0.89 .. 0.93) */
#define FLIPS 3u                /* large steps to, fro and to again within FLIP_FRAMES: the phase data is not to be trusted */
#define FLIP_FRAMES_60 180u
#define FLIP_FRAMES T(FLIP_FRAMES_60)
#define JUDGE_FROM 24u          /* lens units from which a step is judged (a smaller one is within what a moving subject does meanwhile) */
#define STUCK 2u                /* steps in a row that moved the lens less than half way (the end of its range): no step straight for DIRECT_BLOCK frames */
#define DIRECT_BLOCK_60 120u
#define DIRECT_BLOCK T(DIRECT_BLOCK_60)
#define DEAD_UNITS 6u           /* a step straight of this size ... */
#define DEAD_FRAMES_60 3u          /* ... that has not moved the lens at all after this many frames was not taken (a taken one shows in the next frame) */
#define DEAD_FRAMES T(DEAD_FRAMES_60)
#define ASK_FROM 100u           /* no step straight to be had: the value from which the module asks for a search (two results) */
#define QUIET_BELOW 60u         /* ... and below which the camera's own new search is refused */
#define VETO_CAP_60 180u           /* frames the camera's wish to search is refused while the phase data says "in focus"; then one search is let through */
#define VETO_CAP T(VETO_CAP_60)
#define VETO_GAP_60 60u            /* frames without such a wish after which the count begins anew */
#define VETO_GAP T(VETO_GAP_60)
#define PROBE_RESULTS 2u        /* that search has ended on the contrast peak: if this many usable results in a row then read QUIET_BELOW or more, the phase
                                   data does not agree with the picture, and nothing is refused any more in this recording; else the limit is doubled */
#define PROBE_WAIT_60 45u          /* frames to wait for them */
#define PROBE_WAIT T(PROBE_WAIT_60)
#define FAR_HOLD_60 8u  /* version 17: 0.13 s, the longest a far reading right after "in focus" lasted when it went back by itself (5 of 50, waits.py); 12u before */             /* frames a large value for the far direction has to stand before the lens goes there */
#define FAR_HOLD T(FAR_HOLD_60)
#define EPISODE_60 40u             /* ... unless a step that way was sent within this many frames */
#define EPISODE T(EPISODE_60)
#define REL_OK 64u              /* an area counts when its reliability is within the factory's own limit (0x53EE2358; read in 0x53634b44).  Up to version 12
                                   the module counted areas up to 128.  Camera, versions 8 .. 12, 222 steps with the place the lens came to rest: with
                                   three areas within 64 the step was past the focus or the wrong way in 18 % and the distance was 0.35 x the value
                                   (median); with fewer, in 30 .. 50 %, and 0.19 .. 0.20 x.  In version 12's recordings no step of 100 and more on three
                                   such areas was followed by a step back (29 steps); on fewer, 12 .. 15 %.  In a room with a lamp in the picture half
                                   of the steps were on fewer. */
#define BLIND_MAX_60 600u          /* a search let through for want of phase data that ended with still none makes the next one wait: 120 frames more,
                                   twice as long each further time, up to this (Canon gives up after both ends; the camera's own search went from end
                                   to end for 4 .. 10 s again and again in the room with the lamp) */
#define BLIND_MAX T(BLIND_MAX_60)
#define BLIND_60 30u               /* frames without usable phase data after which the camera may search by itself */
#define BLIND T(BLIND_60)
#define BLIND_IN_FOCUS_60 120u  /* ... when the last result before the data went said "in focus" (version 14, see may_search) */
#define BLIND_IN_FOCUS T(BLIND_IN_FOCUS_60)
#define OUT_LIMIT_60 90u           /* frames of "out of focus" without a step after which it may, too */
#define OUT_LIMIT T(OUT_LIMIT_60)
#define SERVO_WAIT_60 4u  /* version 17: the first step half as soon after a search; 8u before */            /* standby frames before the first step */
#define SERVO_WAIT T(SERVO_WAIT_60)
#define STALL_TICKS_60 90u         /* frames of a recording after which ... */
#define STALL_TICKS T(STALL_TICKS_60)
#define STALL_RESULT 8u            /* ... a phase result that last changed before this frame means that there is no phase data at all: a 4K
                                   movie (`movie4k.ts`; the phase block is not filled for that read-out).  Camera, test firmware 094 against
                                   097: without this the focus stood still for the whole recording, every search refused.  (Frames, not time: in every 4K file the result
                                   standing is the one of the first frame, at 30 and at 60 frames a second.) */
#define SHARE_FAR_4K 86u        /* version 20, a 4K recording with the phase trial (the latch's bit 1): far 0.335 of the value (camera M121, AF-Z: 195 readings
                                   in the camera's own sweeps against the place the picture was sharpest, 3.0 value units a lens unit) ... */
#define SHARE_4K 108u           /* ... near 0.42 (72 readings, 2.4 value units a lens unit) */
/* Version 30, the 4K trial rows with the repack (k4 bit 3; version 32: (latch & 0x1F) == 0x1F, the probe's own test: AF-R 0x1F on this branch).  The 4K probe repacks whenever record 3 (the
   one sensor line blocks 0 .. 9 come from) is new and fills the input otherwise; a filled input gives a result of 0xFFFF in every block one call
   later.  So a result is its own freshness: a new result that is not empty is new data, an empty one is no result at all (it neither feeds nor
   wipes the rows, and it is not the result standing: the row's last result stays the newest, follow's rule); the probe's byte is no gate there,
   only counted against the results (byte_miss, byte_extra).  The rows without the repack (AF-B 0x0B: stale input gives stale values, not empty
   ones) keep version 29's gate on the byte. */
#define SHARE_R4K 100u          /* version 30: 0.39 of the value, both directions, in the repacked rows (were the FHD shares, 0.25 / 0.30 near and 0.366 far).
                                   Q121 (2026-11-29): AF-R clip 048649, the camera's own sweep, far readings with the lens still moving against where the
                                   readings at rest put the focus (-61, readings 5 .. 13 there): 200 at +22 -> 0.415, 136 at -3 -> 0.43, 245 at +15 -> 0.31;
                                   AF-R clip 1EF1CD, the module's own step of 43 units on 126 (lens -9 -> -52), the readings after it 9 .. 32 both ways (in
                                   focus): 0.34 .. 0.36 (and 170 at +6, 118 at -9 against the same place: 0.34, 0.36).  The two clips: 0.42 and 0.35; 0.39
                                   is the share that misses both by the least (6 and 5 units on those ways; 0.43 would pass the second by 9, 0.366 fall short
                                   of the first by 11).  A line fitted through every reading of the sweep says 0.46 (2.15 value units a lens unit, zero at
                                   -71): the readings within 20 units of the focus stay at 35 .. 50 whatever the lens does, which tilts the line.  Near:
                                   no clean reading in either clip; the same share (AF-Z, unrepacked: 0.42 near, 0.335 far).  Two clips only */
#define BLIND4K_60 60u          /* version 30, the 4K trial rows: no result that is not empty (whatever its reliability) for 1 s, i.e. the phase data's path
                                   itself is dead (the 4K probe hands over nothing; Q121: AF-6, every input zero-filled, the lens stood where the opening
                                   search left it): the camera's own search is let through, as the stock 4K row, and refused again once a result that is
                                   not empty comes.  While such results come, even of no reliable area or all "in focus", NO_FALLBACK as in FHD (user,
                                   2026-11-28: no going back to the camera's own search; the module's own rules for data gone do that job).  1 s: the next
                                   probe hands over a result that is not empty in nearly every call (21.8 a second, one channel) or about 6 of 8 (single
                                   empties, two channels); 30 frames without one is a dead path, not a gap */
#define DEAD_FROM 8u            /* 4K: lens units from which a step tells whether the phase data follows the lens */
#define DEAD_WAKE 40u           /* ... until a usable value differs by more than this from the one it stood at (the camera's search moved the lens, or the subject changed) */
/* version 21: two such steps in a row (or a step stopped short by an end of the travel, the value as it was: J121's far 300 held the
   lens at the far end) take the data for dead: the lens goes back at full speed to where it stood before the first of them, and stays
   (the camera's search refused all the same, NO_FALLBACK) until a usable value differs by more than DEAD_WAKE from where it stood */
#define REACQUIRE 1u            /* version 19: the phase data gone with the lens far from the background (a hand taken away): back there at full speed */
#define BACK_SOON_60 30u        /* ... after this many frames without a usable result when the last ones said "far" (0.5 s) ... */
#define BACK_SOON T(BACK_SOON_60)
#define BACK_LATE_60 240u  /* version 22: 4 s (camera with 21, N121: at 1.6 s three of three in the replay where the picture was in focus;
                                   at 4 s none in every FHD record, the hand with no reading left still back in the end); version 21: 1.6 s (the review's replay: 2.0, 1.6, 1.4 s alike, wrong moves from 1.3 s on); version 20: 2 s, longer than every gap after "in focus" that ended in focus in the records (27, the longest 1.53 s); 60u before */        /* ... and after this many when nothing said where (1 s: the data came back by itself within 0.8 s in nine of ten of 132 gaps while in focus) */
#define BACK_LATE T(BACK_LATE_60)
#define BACK_FROM 20u           /* lens units from the background's place from which the lens goes back */
#define BACK_MAX 400u
#define HOME_KEEP_60 600u       /* the background's place: the farthest place in focus by three areas, for 10 s; then the latest */
#define HOME_KEEP T(HOME_KEEP_60)
/* Version 20 (with the review of 19 and every FHD record replayed, rules.py): the way back only with evidence for "far", the
   phase data gone means no result from AREAS areas for GONE frames, one or two areas may give the way, and a way back that
   finds no data goes on in steps of SWEEP_UNITS.  BACK_LATE with nothing said but "in focus" before the gap: 2 s instead of 1.
   At 1 s it fired 8 times in 25 minutes of records, once where the lens should have gone, five times where it should not (in
   focus, or the focus on the other side); the camera's monitor wished to search in 6 of the 8, and in 14 of 27 gaps that
   ended in focus, at 60 almost all the time: it does not tell the two apart.  At 2 s: 3 times, twice rightly, none wrong
   (Canon, US9338344: the search after a count that is longer than the one for a reliable direction). */
#define GONE_60 18u             /* no result from AREAS areas for 0.3 s (60p: three times the p90 of 6 frames between new results) */
#define GONE T(GONE_60)
#define FAR_LAST 80u            /* far evidence: the last usable result far by this much (twice IN_AREA: not in focus at all) ... */
#define FAR_STRONG_60 30u       /* ... and another far result of STRONG_FROM within 0.5 s before it.  In the records: the two hands taken away
                                   (M121) have it, the two ways back that found the lens in focus a moment later do not */
#define FAR_STRONG T(FAR_STRONG_60)
#define SPORADIC 1u             /* the data gone, and two results of one or two areas from WEAK_FROM on within SP_GAP, one way, none
                                   since below FOLLOW_FROM, not against what the areas said last: that way at once, to the background's
                                   place if it lies that way, else three quarters of what their value says (as follow's row
                                   of them), at most SWEEP_UNITS.  (Canon US9338344 embodiment 2: a direction that has not
                                   changed while the reliability was low.  Camera, M121 at 60: far 233 .. 465 now and then for 2.3 s.)
                                   (A row of them, WEAK_AGREE in RUN_GAP, is follow's, and once that has stepped this is not used.)
                                   Records: 19 times in 25 minutes, 7 of the 8 that the data afterwards judges went the right way */
#define SP_GAP_60 60u
#define SP_GAP T(SP_GAP_60)
#define SWEEP_UNITS 150u        /* a way back or a way by one or two areas that finds no data: steps of this many units on, at full speed,
                                   the way the first went, turning at an end of the travel; once both ends were reached, the lens stays
                                   until the data comes back (Canon US9338344 S1104 .. S1108).  150: the phase data reads up to 100 .. 150
                                   units from the focus (M121), a step must not jump over that */
#define SWEEP_MAX 10u           /* ... and at most this many such steps for one gap (the whole travel is about 4 of them).  Version 21: both ends
                                   reached or SWEEP_MAX steps, still no data: back at full speed to where the sweep set out from (the
                                   background's place), never left at an end (the review: 50 s blurred at the near end).  A way back
                                   without evidence (BACK_LATE) is not followed by a sweep */
#define BACKOFF_MAX_60 960u     /* version 21: every round (a way back or a way by one or two areas) doubles the waits of the next, up to 16 s;
                                   2 s of usable data in a row make them as they were (the review: data back for 0.2 s every 3 s, 58 .. 108 moves a minute) */
#define BACKOFF_MAX T(BACKOFF_MAX_60)
#define CALM_DATA_60 120u
#define CALM_DATA T(CALM_DATA_60)
                                /* ... each after GONE frames with the lens standing and nothing read there (version 22; 21: one result or 12 frames) */
#define END_MARGIN 40           /* version 22 (camera with 21, N121 at 30p: far 643 .. 1485 and near 985 .. 1728 by four and five agreeing areas,
                                   flung the lens end to end six times within a second, the picture blurred all along): a result whose
                                   value puts the focus more than this beyond an end of the travel is not believed.  No step in all the
                                   FHD records before had one (the farthest put the focus at -113, the nearest at +216); it is taken as a
                                   reading that says "in focus" is (quiet_tick): the lens holds, and no rule for data gone moves it */
#define SP_FOCUS_GAP_60 12u     /* version 22: after a usable result that said "in focus", one or two areas give the way only by two readings of
                                   STRONG_FROM and more at least this far apart, the data gone BACK_SOON (N121 at 60: in focus by three areas,
                                   then 0.4 s later one area far 144 and 133 two frames apart took the lens 126 units off the focus.  M121 at 60,
                                   the hand: far 327 and 233 0.54 s apart, 0.67 s after the last reading of "in focus") */
#define SP_FOCUS_GAP T(SP_FOCUS_GAP_60)
#define ZAF_RISE_60 8u          /* version 25: when the ZAF's input turns new, the result block may still have been summed from old input: results count
                                   again after this (the 0.13 s the value lags the lens, LAG_60) and 2 frames more; meanwhile no step, and the data is
                                   not "gone" (the waits of the rules for data gone begin after it).  4K is recorded below 45 frames a second: 6 frames at 30 */
#define BIG_VALUE 600u          /* version 23: a value from four areas and more from which the record marks the frame (extra bit 1) */
#define REPEATS 2u              /* a new result whose five values are those of the one before for the second time in a row is none */
#define END_SEARCH 1u           /* version 17: a search the camera makes is ended where three areas read "in focus" (vote, which 2) ... */
#define END_BELOW 17u           /* ... below this value: the depth of focus the FHD picture shows (+-17 value units, 6 lens units) */
#define NO_FALLBACK 1u          /* version 16: never hand the focus to the camera's own contrast search while the phase pipeline runs (user, 2026-11-28:
                                   "going back to the camera's own is worse than no focusing").  No phase data, trust lost, a time limit: the lens
                                   stays where it is and the module goes on reading the phase data.  The exits left: a recording without phase data
                                   at all (STALL_TICKS: plain 4K), and a lens that has taken no step straight in this recording (direct_dead).  0: as
                                   version 15 */
#define DISTRUST_HOLD_60 120u  /* version 17: 2 s at most; 480u before */    /* with NO_FALLBACK, the longest pause after trust was lost (8 s; first 4 s as DISTRUST_FRAMES), then the phase data counts again */
#define DISTRUST_HOLD T(DISTRUST_HOLD_60)
#define STANDBY 0xeeu           /* "state" of a standby record */
/* Version 36 (firmware S, version 34: the picture twitched from the start of every clip in 4K AF-B and FHD 30p; the camera's opening search did not end
   because of what the module did inside it: forced "peak passed", the turn rule, the fast step in the search; 45 forced votes on record ended a search once).
   (1) IN_SEARCH 0: inside any camera search, in every row, the module writes nothing to the camera's search words and replaces no vote (no count + 0xC78,
       no cap + 0x1E, no fast or quiet step, no turn, no "peak passed"): without usable data the camera's search is the official firmware's, bit for bit.
   (2) the take-over (end-write): where TW_K new usable results in a row (three areas, not empty, not junk, not repeated, each within RUN_GAP of the one
       before, the first one after frame 1 of the clip) put the focus at the same place (each target = the lens TW_LAG frames before the result + the step
       the value says; all TW_K within max(TW_TOL, TW_TOL_Q8 / 256 x their mean step)) and say clearly out of focus (the median |value| TW_FROM or more),
       the camera's search is ended where the lens is: bytes W + 0xB4 = 0 and W + 0xE5 = 4 before the camera's step (the stock give-up's own two bytes,
       of the travel state), only when W + 0xE4 == 1, O + 0x85D4 == 0, W + 0xE5 is 0, 1, 2, 5, 7 or 8, the lens ready (O + 0x85D1) or W + 0xC88 == 0, and not in
       state 7 with the lens still moving (the return in flight).  The camera then ends its search without a lens command (emulator, its own code), and
       the module's standby rules take the lens to the place the data says.  Only in FHD rows (k4 == 0) and the repacked 4K rows (k4 bit 3), keeping the
       focus on, no dead data, no direct_dead / direct_block / distrust / veto_off; only in the opening search of a clip and in a search the module let
       through for one or two areas or for a dead path (blind), at most TW_ONCE such later ones a clip; never in a search let through for dead data,
       one the module did not let through, or one asked for by the debt rule.
   (3) after a write: the search not ended TW_CALLS step calls later: no more writes in this clip (fallback).  No place known to be in focus yet
       (tw_untrusted) until the lens rests with the data reading in focus: no probe or dead-data step back to the take-over place (dead at once,
       the search let through from where the lens is); if that has not come TW_DEBT_60 frames after the write with no step under way, or the lens
       takes no step (direct_dead), the debt: one camera search asked for (the decision's own request) and let through, left alone, no more writes. */
#define IN_SEARCH 0u
#define TAKE_OVER 1u
#define TW_K 4u
#define TW_TOL 25
#define TW_TOL_Q8 64u
#define TW_FROM 60u
#define TW_LAG_FHD_60 4u        /* records report: 2 frames at 30p, 4 at 60p in FHD; 1 frame in the repacked rows (T(), not TL(): TL adds a frame below 60) */
#define TW_LAG_R4_60 2u
#define TW_CALLS 8u
#define TW_ONCE 0u              /* (review: no end-write in any search after the opening one; later searches the module lets through are the camera's own) */
#define TW_DEBT_60 120u
#define TW_LOG 2u
#define TW_SRCH 8u
#define TWC_OTHER 0u            /* search classes (header ts[].cls, tw[].cls): a search the module did not let through (never written) */
#define TWC_OPEN 1u             /* the opening search of the clip */
#define TWC_FEW 2u              /* let through for one or two areas (R4_FEW_60) */
#define TWC_BLIND 3u            /* let through for a dead path (BLIND4K) */
#define TWC_DEAD 4u             /* let through for dead data (never written) */
#define TWC_LEAVE 5u            /* the debt's search, or any search while no place is known in focus after a write (never written) */
#define TWC_LET 6u              /* let through for another reason (direct_dead, version 15's rules; never written) */
/* version 36, the 4K rest rule (rest report, section 4; repacked rows only): after an arrival (a search's end, or a step of R4_GUARD_FREE units and more)
   one ladder step under R4_REST_MIN value units is allowed, no more; a small ladder step that reverses a small one within R4_NOREV_60 frames is not sent */
#define R4_REST_MIN 23u
#define R4_TRIMS 1u
#define R4_NOREV_60 180u
/* Version 36 (review: the FHD rest rule), FHD rows (k4 == 0): the rest rule.  The follow row of AGREE results of FOLLOW_FROM and the running-mean trim stepped 1.4 .. 5.5
   times in 10 s on a still scene (simulation, noise sd 15 .. 25 value units, 15 results a second).  Instead, as in the repacked rows, a step needs the mean of the newest k usable results
   (k = FR_K_MIN .. FR_K_MAX, each clipped to FR_CLIP) to be FR_Z / sqrt(k) or more and FR_MIN or more (x the scatter factor against FR_SIG_REF); the window
   of the largest z sizes it.  Two results in a row of FR_BIG or more the same way step at once, sized by the newer (at most twice the older).  For
   FR_TRACK_60 frames after such a step, the same way again: FR_Z_TRACK.  FR_TRIMS fine trims after an arrival (a camera search's end, or any other step of the module): the median of all the results there, FR_TRIM_K .. FR_K_MAX of them, FR_TRIM_FROM or more and less than twice that.
   A fine trim is not held back by the lock against a step back, and does not hold the next step back.
   FR_EXACT: a step the same way as the module's last one is sent whole, as in the repacked rows (the lens ends BACKLASH beyond only when it turns).  The history is r4x / r4n, the scatter r4dd,
   the trim count r4trims, the last step r4tt / r4td (the repacked rows' fields, unused in FHD rows before). */
#ifndef FR_ON
#define FR_ON 1u
#endif
#define FR_K_MIN 2u
#define FR_K_MAX 24u
#define FR_Z 140u               /* 4.7 x 30: |mean of k| >= 140 / sqrt(k): 99 for 2, 70 for 4, 49 for 8, 35 for 16, 30 from 22 on */
#define FR_Z_TRACK 85u          /* 2.8 x 30, the way of a step sent within FR_TRACK_60 */
#define FR_TRACK_60 90u
#define FR_MIN 30u              /* FOLLOW_FROM: no step for a mean below it (7 lens units near, 11 far by the module's shares) */
#define FR_CLIP 150u
#define FR_BIG 120u
#define FR_TRIM_K 12u
#define FR_TRIM_FROM 17u        /* END_BELOW: the depth of focus the FHD picture shows */
#define FR_TRIMS 1u
#define FR_NEW 15u              /* a window counts only when the newest two results both read this much its way (a subject out of the frame for two results is not followed afterwards) */
#define FR_TRACK_NEW 1u         /* a step under FR_Z_TRACK is sized by the newest two results when they read more than the window's mean (at most twice it) */
#define FR_SIG_REF 30u          /* the scatter (median |difference| / 0.954) up to which the factor is 1 (FHD rest on record: 12 .. 18) */
#ifndef FR_EXACT
#define FR_EXACT 1u
#endif
#define FR_ROW(s) (FR_ON && !(s)->k4)
#define LADDER(s) (((s)->k4 & 8) || FR_ROW(s))
/* Version 31, the repacked 4K rows only (k4 bit 3; every other row sends the lens commands of version 30).  At rest in focus the 4K readings
   scatter by about +-37 value units (MAD x 1.4826 of 13 results of Q121 1EF1CD; 15 lens units, the depth of focus is +-3), all five areas
   together (one sensor line), with a random sign, nearly white; out of focus (30 .. 150 units) they are quiet (MAD 10 .. 15).  Version 30
   stepped about 11 times per 10 s on that at rest.  Now a usable result counts as "out of focus" only by one of three rules, each threshold
   times the scatter factor (below):
     (A) R4_BIG_N results in a row of R4_BIG or more one way (a large defocus); sized as before (the later, at most twice the one before);
     (B) the mean of the newest k usable results (each clipped to +-R4_B_CLIP), for some k from R4_B_MIN to R4_B_MAX, R4_B_Z / sqrt(k) or more
         the newest's way (67 at k = 4, 48 at k = 8); sized by that mean, of the largest such k;
     (T) within R4_TRACK_FOR frames of a step of A, B or T, R4_TRACK_N results in a row of R4_TRACK or more the same way as that step.
   No "going on" on one result, and no mean at rest of version 30 (the exponential one).  The rest trim, always allowed: the mean of the newest
   R4_REST_N usable results (each clipped to +-R4_REST_CUT) R4_REST_Z / sqrt(R4_REST_N) (16) or more one way: a quiet step of what it says.
   Every send, every result taken while the lens moves and the end of a search clear the history (rest trim included).
   The scatter factor (Q8, s->r4fac): the standard deviation the results show at rest, as the larger of median |difference of consecutive usable
   results| / 0.954 and median |difference of the sums of two consecutive blocks of R4_BLK| / (0.674 x sqrt(2 x R4_BLK)) (slow noise, results
   alike in a row), each over the last R4_SCAT_N such differences (consecutive within the history only, so a step or a real change of level gives
   at most one), divided by R4_SIG_REF; never below 1 (never more sensitive than the fixed values), at most R4_SCAT_CAP / 256; 1 until
   R4_SCAT_MIN differences have come in the recording.  Measured in the emulator against real readings (README, version 31). */
/* Version 32 (after four reviews of 31 and a bench study), in these rows: a here_still result, a result of a focusing frame (the camera's search)
   and a gap of more than RUN_GAP frames end the history, as in version 30's rows; the camera's search's results feed no scatter and the search's end
   begins the scatter anew; the scatter counts a whole-line sign flip (both 40 and more) as the change of size, and is one median / 0.954 / 37 (no
   block term: it read ramps and level changes); the way is the majority of the used areas' own direction bits (+ 0x162 + i), a tie + 0x11; a step
   the same way as the module's last one is sent whole (BACKLASH only on a reversal); judge_step's dead-data test compares the means of
   R4_JUDGE_N results before and after a step.  B and the rest trim are replaced by the ladder L (R4_LADDER): the clipped mean of the newest k,
   k = R4_L_MIN .. R4_L_MAX, R4_L_Z / sqrt(k) or more; the window of the largest z; its mean less R4_L_SHRINK of its threshold.  A and T stay.
   A guard against hunting: a step that reverses the one before within 3 s (neither of them A) multiplies every threshold by 1.25 (at most 3), one
   notch back per 5 s without such a reversal. */
#define R4_BIG 100u
#define R4_BIG_N 2u
#define R4_B_MIN 4u
#define R4_B_MAX 8u
#define R4_B_Z 135u
#define R4_B_CLIP 150u
#define R4_TRACK 40u            /* version 32: sized by the smaller of the two (55 was tried: the same at rest, a subject walking at 30 u/s 13 against 12) */
#define R4_TRACK_N 2u
#define R4_TRACK_FOR_60 90u
#define R4_REST_N 22u
#define R4_REST_Z 75u
#define R4_REST_CUT 100u
#define R4_LADDER 1u            /* version 32: the ladder L instead of B and the rest trim */
#define R4_L_MIN 3u
#define R4_L_MAX 32u
#define R4_L_Z 148u             /* 4.0 x 37: |mean of k| >= 148 / sqrt(k) x the factor x the guard */
#define R4_L_K2 16u              /* from this k on the threshold is R4_L_Z2 / sqrt(k): the long windows, fewer and slower, can take a lower z */
#define R4_L_Z2 92u             /* 2.5 x 37 */
#define R4_L_CLIP 150u
#define R4_L_SHRINK 38u         /* Q8: the step is the window's mean less R4_L_SHRINK x threshold^2 / mean (0.15; 0.25 before af32-try-02: the harness's
                                   bias at cut 0 was + 3 .. 13 value units for k < 8, - 8 .. - 54 for k >= 16 (dilution); 0.10 and 0 broke the rest targets) */
#define R4_T_ON 1u
#define R4_T_MIN 1u
#define R4_T_MODE 1u            /* version 33: 3 in a row (the review: T fired on noise after a step had landed; selected in the harness, README) */
#define R4_L_SIZE 0u            /* 0: the passing window of the largest z (af32-try-02; 1: of the largest mean, about the same, noisier) */
#define R4_GUARD_UP 320u        /* version 32, the guard against hunting: a step that reverses the one before within R4_GUARD_FOR_60 frames (neither of them A) x 1.25 ... */
#define R4_GUARD_FOR_60 180u
#define R4_GUARD_FREE 15u       /* ... both of them under this many lens units ... */
#define R4_GUARD_DOWN_60 300u   /* ... one notch (/ 1.25) back after this many frames without such a reversal; at most R4_SCAT_CAP */
#define R4_SOFT 1u               /* version 34, repacked rows: two judged misses in a row are a soft verdict first (no step for R4_SOFT_HOLD_60 frames, the history
                                    anew, no step back, no search let through).  A miss within R4_SOFT_FOR_60 frames of it sends the step back to where
                                    the lens stood before that step as a probe, judged as any step: the reading follows it: live (R 10C818: the 51-unit step back raised
                                    the reading by 54), the rows go on; it does not: dead, the lens back to where the first soft verdict's steps began, the search
                                    let through (version 33: dead at the first two misses: on a subject walking in, the step back the wrong way and 7.3 s of search) */
#define R4_SOFT_HOLD_60 60u
#define R4_PROBE_FROM 0u         /* the probe goes back to: 0 where the lens stood before the missed step; 1 where the soft verdict's steps began */
#define R4_FEW_60 180u            /* version 34: no history a rule could use (no two results of three areas within RUN_GAP) for this many frames while one or two
                                    areas read out of focus: the camera's search is let through once, then this long again (logic review M1: the lens stood
                                    60 .. 150 units off for ever with only one or two areas; 60 would have let one through in R 103B18 at 16.4 s) */
#define R4_SOFT_FOR_60 300u       /* a miss within this many frames of a soft verdict sends the probe */
#define R4_PROBE_Q 1u             /* the probe is live when the reading moves its way by its whole worth or more (34 at 8ce0f7ab: half; noisy dead data far 120 sd 37 read live, the lens 681 off; a quarter either way read dead data live) */
#define R4_DEAD_Q 4u             /* version 33: as version 30 (2 was tried: more live data taken for dead) */
#define R4_WAKE_N 16u
#define R4_WAKE 60u
#define R4_JUDGE_N 2u            /* judge_step's dead-data test on the means of this many results before and after a step; version 33: and no step before it (4: a subject at 60 u/s 51 off, at 40 u/s taken for dead 81 times) */
#define R4_SCAT_N 16u
#define R4_SCAT_MIN 6u
#define R4_SIG_REF 37u          /* version 32: median |difference| / 0.954 of white noise of sd 37 reads 37: the factor 1 (31: the larger of two medians, / 36) */
#define R4_SCAT_CAP 768u
#define R4_HIST 32u             /* the ring of the last usable results (a power of 2, at least R4_REST_N) */
#define R4_STEPLOG 64u          /* the steps of the repacked rows kept in the file (the first R4_STEPLOG of a recording) */
#define R4K_A 1u                /* kinds of step (header r4_kinds, the step list, standby records' steps_in_climb bits 0 .. 3) */
#define R4K_B 2u
#define R4K_T 3u
#define R4K_L 4u                /* version 32: the ladder of means (31: the mean at rest after a step, never used) */
#define R4K_REST 5u             /* the rest trim (version 31) */
#define R4K_OTHER 6u
#define R4W_SHORT 1u            /* version 32, why a usable result of the repacked rows made no step (r4tl bits 0 .. 2): fewer than R4_B_MIN in the history ... */
#define R4W_BELOW 2u            /* ... below every threshold */
#define R4W_MOVING 3u           /* ... taken while the lens moved, or before results count again (the history cleared) */
#define R4W_STILL 4u            /* ... here_still (the history cleared) */
#define R4W_SEARCH 5u           /* ... a focusing frame, the camera's search (the history cleared) */
#define R4W_HELD 7u             /* version 34: ... a soft dead-data verdict holds the steps (no blind bit), or the data is taken for dead (with the tick log's blind bit, bit 8) */
#define R4W_AGED 6u             /* ... the result before it more than RUN_GAP frames ago (the history cleared first) */            /* any other step from standby in these rows (weak rows, sporadic, a way back, a sweep, back from dead data) */
typedef char r4_ring[(R4_HIST & (R4_HIST - 1)) == 0 && R4_HIST >= R4_REST_N && R4_B_MAX <= R4_HIST && R4_SCAT_N <= 16 ? 1 : -1];

struct record {                 /* 84 bytes (80 up to version 22) */
    u32 t_us;
    u32 frame;                  /* focusing frame number in this recording */
    s32 lens;                   /* wobbling module + 0x134 (its own count) */
    s32 lens_real;              /* the lens's own position (0x5360E934); opposite sign */
    s32 count;                  /* + 0xC78 after the step.  Standby: frames of this standby */
    s16 own_count, count_before;/* the camera's own count as tracked here; + 0xC78 before this module wrote */
    u16 base, step, cap, wanted;/* + 0x10, + 0x1A, + 0x1E after the step; count written + 1 (0 = left alone) */
    u16 value[5];               /* phase block + 0x18 + 2 i */
    u16 median, median_used;    /* of the reliable areas; what the row of strong results says is left (0: no such row) */
    u16 steps_in_climb;         /* + 0xCB0 before the step */
    u16 lens_speed, last_amount;/* lens control object + 0x1E2 (speed of the last move); lens + 0x18 (its amount) */
    s16 moved;                  /* lens units moved the phase way since LAG frames before the result standing appeared */
    u8 reliability[5];          /* phase block + 0x209 + 9 i */
    u8 phase_of_step, verdict, direction, result;       /* + 0xE5 (0xEE: standby), + 0xE6, + 0x21 after the step; what the step returned.
                                                           Standby: object + 0x85CA, the monitor's "scene changed" flag, + 0x85CB */
    u8 total_direction, total_valid, running, reliable; /* phase block + 0x11, + 0x10, + 0x1560; areas with reliability <= 0x80 */
    u8 stock_verdict, forced, run;                      /* the vote's own result (0xFF: no vote this frame); what replaced it (0: nothing); strong results in a row */
    u8 motor, quiet, ready, returning;                  /* lens control object + 0x1E0, + 0x371; module + 9, + 0x20.
                                                           Standby: object + 0x10CA6, + 0x10BA8, + 0x85CC, + 0x85E5 */
    u8 settle, distrust, campaign, reverse_block;       /* frames until results count again (255: the fast step is under way; standby: frames / 16 before the module may ask);
                                                           distrust: frames left / 4; campaign: frames so far */
    u8 age, marks;                                      /* frames the result standing has stood; bit 0: the fast step was sent, 1: campaign started, 2: trust lost,
                                                           3: this step is the fast one, 4: fast step put off (first step of a climb), 5: new search asked for, 6: asked and refused.
                                                           Standby, version 7: step = lens units sent straight (marks bit 7), wanted = share x 256, cap = searches of the camera
                                                           refused since the last record (marks bit 4), own_count = follow row, count_before = areas in focus, moved = what the
                                                           value was worth in the last step (lens units x 256 per value unit), median_used = the value the step was sized by */
    u8 zaf, extra;                                      /* version 23: the 4K probe's byte (ctx zaf; 0xFF: none); bit 0 the ZAF's input new, 1 a large
                                                           value from four areas and more (median 600 and more: the 4K probe keeps the raw phase data
                                                           then), 2 the shutter half pressed (not found yet: always 0); version 30: 3 an empty result in
                                                           this frame, not used (repacked rows), 4 no result that is not empty for BLIND4K, or dead data (4K trial) */
    u16 spare;                                          /* version 29: the result block's count (+ 4); 0xFFFF: no block */
};

/* What else the phase result block holds (read in the code that fills it, 0x53638c90 and 0x53638B5C; never yet seen on the camera, so
   version 12 only writes it to the file):
     block + 0x14         the lens position of the lens sample the block was made with (lens object ring entry, 0x53638d44)
     block + 0x162 + i    a direction per area (0x5363B40C)
     block + 0x208 + 9 i  per area: [0] = 1 when the correlation's bottom is good, [1] the low byte of the 16-bit reliability (the factory's own
                          limit is 64), [5] "fake bottom doubt", [6] saturation, [7] defect
     block + 0x1038 + 4 i, + 0x12CC + 4 i   per area, signed lens units: the upper and lower end of where the factory's own conversion puts the focus,
                          from the lens position of the block: (defocus +- a margin) x lens sensitivity / 256 - the lens's travel since the measured
                          frame's lens sample, + - 15.  Their middle is the factory's "how far from here". */
struct zframe {                 /* 36 bytes */
    s16 moved;                  /* lens units moved since the step was sent */
    u16 median;
    u8 flags, age;              /* flags: bit 0 direction, bits 1 .. 3 reliable areas, bit 4 valid, bit 5 a new result */
    s16 d14;                    /* block + 0x14 less the lens's own position now */
    u8 dirs, quality;           /* bit i: block + 0x162 + i; bit i: area i good by the factory's flags ([0] = 1, [5] = [6] = [7] = 0) */
    s16 mid[5];                 /* the middle of the factory's two ends, per area */
    u16 val[5];
    u8 rel[5], pad;
};
struct lagprobe {               /* 624 bytes */
    u32 tick;                   /* frame of the recording in which the step was sent */
    u16 units, by;
    u8 direction, spare[3];
    struct zframe pre;          /* the frame the step was sent in */
    struct zframe f[PROBE_FRAMES];
};
struct zaf { s32 d14, mid_median, mid[5]; u32 dirs, quality; };
#define EVENTS 96u
#define REQS 32u
struct reqev { u32 tick, lr, timer; u8 r1, r2, state, o85cb; };   /* version 23: frame, caller, the camera's raw timer (ctx tick), the request's arguments, wobbling state, + 0x85CB */
struct event {                  /* 16 bytes; version 18, the probe: who asks for a new search, and what the module said */
    u32 tick;                   /* frame of the recording */
    u32 lr;                     /* kind 0: the caller of the request (the return address); kinds 1, 2: 0 */
    u8 kind, r1, r2, state;     /* 0: the request was called; 1: the camera's decision asked the module, let through; 2: refused.  r1, r2: the
                                   request's arguments (kind 0).  state: the wobbling module + 0xE5 (0xEE: no wobbling module) */
    u8 o85c9, o85ca, o85cb, o85cc;  /* object + 0x85C9 .. + 0x85CC at that moment */
    u16 o650c, o85d6;           /* object + 0x650C (the AF state word), + 0x85D6 */
};

struct phase { const u8 *block; u32 on, valid, direction, n, lo, median, signature, agree, empty, dsrc, cam0; };   /* cam0: version 33, repacked rows, a result used with the camera's + 0x10 at 0 */   /* dsrc: version 32, repacked rows, where the way came from: 0 + 0x11 (a tie, or no area), 1 the areas' own bits as + 0x11, 2 the bits against + 0x11 */   /* empty: version 30, every block read is 0xFFFF */   /* total: version 27, the block's own direction (+ 0x11) */   /* base: version 26, the first block read (0, or 30: line 6) */

struct state {
    u32 magic, version, record_bytes, records, dropped, files, first_tick, stops;
    u32 header_bytes;           /* where the records start */
    u32 frame_rate_bits;        /* object + 0x651C */
    u16 lens_speed[5];          /* object + 0x6576 .. + 0x657E */
    u16 lens_unit;              /* module + 0x3C */
    u32 aperture_bits;          /* module + 0x30 */
    u32 flags, frames;
    u32 forced, reversals, sized, distrusts;    /* in this recording: votes replaced, of them turns, fast steps sent, times trust was lost */
    u8 lens_index, lens_quiet, motor_ordinary, spare;   /* lens control object + 0x78, + 0x371, + 0x1BA at the first frame.  spare (+ 0x53): the 4K latch and the
                                                           4K snapshot's status, written there by the build's stop stub (videoaf.ts `latch`) and video4k-snap; never
                                                           by the module (version 14 counted the searches let through for want of data there, version 15 does not) */
    u16 mark_from, restarts;    /* + 0x54: the smallest amount the speed stub marks (NO_MARK: none); new searches asked for */
    u32 servos, vetoes;         /* steps sent straight from standby; searches of the camera refused */
    u32 taken, untaken;         /* of the steps sent straight: the lens moved; it did not move at all */
    u32 direct_dead, veto_off;  /* no step straight in this recording any more (the first one was not taken); nothing refused any more */
    u32 lps;                    /* steps followed frame by frame */
    struct lagprobe lp[PROBES];
    u32 events;                 /* version 18: events noted in this recording (the ring keeps the last EVENTS) */
    struct event ev[EVENTS];         /* (version 23: decisions only when they change; requests below) */
    /* version 21: the rules for phase data gone, in the file (read_quick prints them): ways back with evidence for "far", without; ways by
       one or two areas; sweep steps; returns from a sweep; 4K data taken for dead, and the steps back then; 4K (1) with the phase trial (2);
       dead now; the factor on the waits of the next round; the background's place and when it was seen */
    u32 backs, lates, sporadics, sweeps, returns, deads, dead_backs, k4, dead, back_mult, home_tick; s32 home; u32 junk;   /* version 22: results not believed (END_MARGIN) */
    u32 lets, refused, last_decision, reqs;         /* version 23: the camera's decisions let through / refused; the last; requests for a new search */
    struct reqev req[REQS];                         /* the first REQS of them (the ring above lost them among the refusals: 466 in one recording) */
    u32 blocks_min, blocks_max;                     /* version 29: the result block's count (+ 4) seen in this recording, least and most (26 .. 28: the AF-C fields) */
    /* version 30 (4K trial rows): new results empty (every block 0xFFFF) / not; of them, not empty although the 4K probe's byte read "old" one frame
       earlier / empty although it read "new"; the camera's search let through with the path dead (BLIND4K) / because the data was taken for dead; periods
       and frames without usable data (BLIND4K); frames in the tick log; the share of the repacked rows (x 256) */
    u32 empties, fulls, byte_miss, byte_extra, blind_lets, dead_lets, blind_periods, blind_ticks, tlog_n, share_r4k;
    struct tlog { u16 bits; s16 value; } tl[TLOG];  /* version 30: per frame of the recording (s->ticks - 1), TL_* below; value: the result standing's median,
                                                       nearer positive, farther negative (0: no reliable area) */
    /* version 31 (repacked rows): steps by kind (index R4K_*; version 33: [0] the results used with the camera's + 0x10 at 0; [7] guard raised); the scatter factor (Q8) at the last usable result and its
       largest in the recording; steps of these rows in the recording; the first R4_STEPLOG of them: frame (s->ticks, as the tick log's index + 1),
       the factor then, kind | way << 7 (1 far), lens units (at most 255) */
    u32 r4_kinds[8], r4_fac_last, r4_fac_max, r4_steps;
    struct r4step { u32 tick; u16 fac; u8 kind, units; } r4_step[R4_STEPLOG];
    u8 r4tl[TLOG];              /* version 32, repacked rows, per frame as tl: bits 0 .. 2 why a new usable result made no step (R4W_*; 0: none came, or it passed a rule),
                                   3 .. 4 the way's source (phase dsrc), 5 .. 7 the scatter factor, (factor - 1) x 3.5, at most 7 */
    u32 r4_dead_tick; s32 r4_dead_val; u16 r4_softs, r4_probes; u32 r4_soft_tick, r4_few_lets;   /* version 34, repacked rows: the frame (s->ticks) of the last dead-data verdict and
                                   its dead value (the mean, signed as the tick log: nearer +); soft verdicts (R4_SOFT) and probes back in the recording; the frame of the first soft one;
                                   searches let through for want of three areas (R4_FEW_60) */
    /* version 36, every row: the take-over.  tw_n end-writes in this recording, the first TW_LOG of them: frame (s->ticks), the lens there, the chain's
       middle target, its TW_K values (signed, nearer +) and targets, W + 0xE5 then, the search's class (TWC_*), step calls until the search ended (255: not
       ended), O + 0x85D1 then; the frames of the fallback, of the debt, of the first rest in focus (0: none); debt requests made; searches in the recording,
       the first TW_SRCH of them: start and end frame, class, how it ended (1 the module's write), O + 0x85D7, + 0x85DC, + 0x1104D and P + 0x78 at its end,
       W + 0xE4 / + 0xE5 at its last frame */
    u32 tw_n;
    struct twrite { u32 tick; s16 lens, target, v[TW_K], tg[TW_K]; u8 e5, cls, calls, rdy; } tw[TW_LOG];
    u32 tw_fallback_tick, tw_debt_tick, tw_focus_tick, tw_asks, tw_nsrch;
    struct tsrch { u32 start, end; u8 cls, how, o85d7, o85dc, o1104d, p78, e4, e5; } ts[TW_SRCH];
    /* working values */
    u8 *object;                 /* the CafProcess object of the last frame (for the probe) */
    u32 back_tick, rehome, usable_since; s32 sweep_origin;
    u32 far_ev, far_strong_tick, far_strong_v, u_dir, sp_tick, sp_prev, sp_dir, sp_value, sp_prev_value, weak_seen, sweep_tick;      /* version 20: far evidence at the last usable result; the readings of one or two areas */
    u32 sweep, sweep_dir, sweep_ends, sweep_units, vsig, vreps, zaf_was; s32 sweep_from;   /* zaf_was: version 25, the ZAF flag at the last frame */   /* the steps on; the five values of the last result and how often they came again */
    u32 dead_misses, dead_back, gap_marks; s32 dead_value, dead_from;  /* version 20: 4K (1) with the phase trial (2); phase data taken for dead, since, for how long; steps in a row it did not follow */  /* version 19: the background's place and when it was seen; the last way back; how many in this recording */
    u32 holding, direct_ok, direct_block, refusals, sent_units;    /* the lens was taken for a step straight and is to be given back; one such step has moved it */
    s32 sent_position;
    u32 kept[13];                                               /* the rows as they were when the step was sent */
    u32 quiet_tick, blind_penalty, blind_search, blind_tick, blind_from;   /* the last result of any number of good areas that read "in focus"; see BLIND_MAX */
    u32 u_median, veto_since, veto_last, veto_cap;              /* the last usable value; the camera's wish to search refused since / last / for how long at most */
    u32 probe, probe_tick, probe_bad, probe_seen;               /* a search let through as a test (1: asked, 2: ended, the results after it are counted) */
    u32 ticks;                  /* frames seen in this recording, focusing or standby */
    u32 frun, frun_direction, f_last, f_before, f_tick;         /* the follow row: how many, which way, the last two values, the frame of the last */
    u32 far_on, far_since;                                      /* a large value for the far direction stands since */
    u32 usable_tick, out_since;                                 /* the last usable result; "out of focus" without a step since (0: not) */
    u32 servo_check, servo_v, servo_units, servo_direction, servo_tick, misses, veto_now, vetoes_shown;
    u32 wrun, wrun_direction, w_last, w_before, w_tick, w_first, weak_steps, weak_block;     /* the row from one or two areas; steps made on such rows; no more of them in this standby */
    u32 wrong, lp_on, lp_tick, distrust_standby;               /* steps in a row after which the value had risen; the step being followed frame by frame (index + 1) */
    u32 step_fell, big_flips, big_flip_tick, servo_seen;        /* servo_seen: the value as it read when the step was sent (the step may have been sized by less) */                    /* the last judged step made the value fall as it should; large steps against the one before, and when the last was */
    u32 flips, calm, stuck;                                     /* small steps against the one before, in a row; frames of the higher threshold left; steps that did not move the lens */
    s32 mean; u32 mean_n;                                       /* at rest: the running mean of the value, x 16, nearer positive; results in it */
    s32 servo_position;
    u32 ratio[3], ratios;                                       /* lens units x 256 a value unit was worth in the last steps */
    u32 tracking, last_count, own_count;
    u32 last_signature, result_tick;                            /* the phase result standing, and the frame it appeared in */
    u32 seen_signature, zaf_prev, blind_on, why;                /* version 30: the last block seen (empty ones too); the 4K probe's byte one frame earlier; the path dead
                                                                   (BLIND4K) at the last frame; why follow sent nothing (TG_*) */
    u32 full_tick;                                              /* version 30: the frame of the last new result that was not empty (BLIND4K) */
    u32 held_ok; struct phase held;                             /* version 30, repacked rows: the last result that was not empty, the one the rules read while the block is empty */
    u32 run, run_direction, strong_last, strong_before, strong_tick;    /* strong results in a row: how many, which way, the last two values, the frame of the last */
    u32 in_step, force, direction_before, stock_verdict, forced_now;
    u32 reverse_block, reversal_score;
    u32 moving, sent_tick, fresh_from;                          /* a fast step is under way since sent_tick (2: a step straight from standby, which may be a slow one);
                                                                   results count again from fresh_from */
    u32 last_state, travel_fast;                                /* state before; fast steps sent in this travel */
    u32 leg_tick, leg_direction;                                /* since when the travel has had its direction */
    s32 creep_left;             /* lens units of quiet two-basic-step travel still allowed after a fast step */
    u32 campaign, campaign_start, campaign_direction, campaign_forced;
    s32 campaign_position;
    u32 distrust, penalty;
    u32 recorded_frame; s32 recorded_position;
    u32 idle, idle_block, idle_penalty, restart_pending;
    s32 restart_position;
    s32 position[32];           /* the lens's own position in the last 32 frames */
    s16 r4x[R4_HIST]; u16 r4dd[R4_SCAT_N];                      /* version 31, repacked rows: the last usable results (signed, nearer +); the last |differences| of consecutive ones; version 32: in a focusing frame, why not, the window of the rule, the way of the module's last send (2: none, or the camera's search since) */
    s16 r4fx[8]; u32 r4fn, r4fwait;                             /* version 34: the last one-or-two-area results (signed, nearer +), how many since a result of three areas; the wait
                                                                   before the next let-through for want of three areas (doubled after each, R4_FEW_60 again after three areas) */
    u32 r4cap_tick, r4few_let, r4fewv;                         /* version 34: the last result of three areas within RUN_GAP of the one before; the last let-through for
                                                                   want of such results; the last one-or-two-area result's value */
    s32 r4from; u32 r4soft, r4hold, r4probe;                   /* version 34: where the lens stood before the soft verdict's steps; the frame of the soft verdict (0: none); no step
                                                                   before this frame; the step being judged is the probe back (R4_SOFT) */
    u32 r4trims;                /* version 36: small ladder steps since the last arrival (R4_TRIMS) */
    u32 tk;                     /* version 36: what this frame's tick() made of the result (TK_*; 0: no new block) */
    u32 ch_n, ch_tick[TW_K], ch_u[TW_K]; s32 ch_tg[TW_K], ch_v[TW_K];   /* version 36: the chain of usable results in this search (newest last): frame, step size, target, value */
    u32 tw_armed, tw_scls, tw_insrch, tw_wrote, tw_calls, tw_later, tw_off, tw_untrusted, tw_wtick, tw_debt, tw_ask_tick, tw_let, tw_let_tick;
                                /* version 36: the chain passes; this search's class; in a search; written in this search, step calls since; writes in later searches;
                                   no more writes (fallback, debt); no place known in focus since the last write; its frame; the debt (1: owed); the last debt
                                   request; why the last search was let through (TWC_*) and when */
    s32 r4pre; u32 r4lastu, r4guard, r4gtick, r4lastk, r4lasttick, r4srch, r4why, r4k_n, r4lastdir, r4n, r4dn, r4v, r4d, r4pv, r4tt, r4td, r4fac, r4cand, r4k, r4sent; s32 r4rest;
                                                                /* how many results since the history was cleared; differences seen in this recording; the value and way the rows
                                                                   take; the value before; trims left; the last A / B / T step, its way; the scatter factor (Q8); the rule the newest
                                                                   result passed (R4K_*); the kind of the next send; kind | factor << 4 of a step sent in this frame; the rest trim's mean (0: none) */
    u32 tick_now;               /* version 32: s->ticks, mirrored into the header's last word (state + header_bytes - 4, header_bytes at + 0x20): the 4K probe copies its low
                                   16 bits into its ring; later versions keep it the last word before the records */
    struct record r[RECORDS];
};

typedef char record_is_84_bytes[sizeof(struct record) == 84 ? 1 : -1];
typedef char mark_is_at_0x54[__builtin_offsetof(struct state, mark_from) == 0x54 ? 1 : -1];
typedef char tick_now_is_the_last_header_word[__builtin_offsetof(struct state, tick_now) + 4 == __builtin_offsetof(struct state, r) ? 1 : -1];
typedef char state_fits_one_allocation[sizeof(struct state) < 0x10000 ? 1 : -1];


/* Version 30: the tick log, one u16 a frame (struct tlog bits).  Bits 0 .. 2 what came: TK_NONE no new result, TK_USABLE three reliable areas and more, TK_FEW
   one or two, TK_NONE_RELIABLE none (not empty), TK_EMPTY empty, not used (repacked rows), TK_NO_NEWS the values again or not believed, TK_MOVING taken while the
   lens moved or before results count again (the rows wiped), TK_OLD the 4K probe's byte "old" (rows without the repack, the rows wiped); bit 3 the byte;
   bits 4 .. 7 why no step was sent from standby (TG_*; 0 = one was sent); bit 8 no result that is not empty for BLIND4K (or data taken for dead), 4K trial; bits 9 .. 10 the
   camera's decision in this frame: 1 let through for want of data (or dead data), 2 refused, 3 let through otherwise; bit 11 a focusing frame (the camera's
   search); bits 12 .. 14 reliable areas of the result standing; bit 15 a step of the module's under way */
#define TK_NONE 0u
#define TK_USABLE 1u
#define TK_FEW 2u
#define TK_NONE_RELIABLE 3u
#define TK_EMPTY 4u
#define TK_NO_NEWS 5u
#define TK_MOVING 6u
#define TK_OLD 7u
#define TG_SENT 0u
#define TG_SEARCH 1u      /* a focusing frame: the camera's search */
#define TG_OFF 2u         /* the module does not drive in this frame (dead data, plain 4K, the byte old, keeping the focus off) */
#define TG_DISTRUST 3u
#define TG_BLOCKED 4u     /* no steps any more in this recording, or paused (direct_dead, direct_block) */
#define TG_SETTLING 5u    /* a step under way, or results not counting yet (LAG_STOP after a step, after a search) */
#define TG_WAIT 6u        /* the standby too young (SERVO_WAIT), or a search asked for */
#define TG_NO_ROW 7u      /* no follow row, no row from one or two areas, nothing for the mean */
#define TG_NOT_NEWEST 8u  /* the row's last result is not the one standing, or that one is not three areas the row's way */
#define TG_SHORT 9u       /* one result of the row only (AGREE) */
#define TG_LOCK 10u       /* no step back the other way yet (LOCK_SHORT / LOCK_LONG) */
#define TG_BELOW 11u      /* below the threshold */
#define TG_FAR_HOLD 12u
#define TG_SMALL 13u      /* no units, or too few for a first step */
#define TG_REFUSED 14u    /* the lens is someone else's */
#define TG_OTHER 15u      /* (weak rows: there and back; not evaluated) */

/* Version 15: the waits in seconds.  Every number of frames above (the _60 ones) is what the camera showed at 60 frames a second,
   where versions 8 .. 14 were made and used.  At another frame rate (object + 0x651C, read at the first focusing frame of a
   recording: 59.96 or 29.98 in every file so far, 4K included) a wait takes the same time: n x rate / 60 frames, rounded.  At
   60 (59.94 .. 60.4) every number is the one before, so nothing changes there.  The two waits for the phase result to show the
   lens (LAG, LAG_STOP, PROOF_LAG and the six frames after a search) get one frame more below 60: on the camera a large step showed
   in the value about 0.13 s after it was sent at 60 (41 steps of version 13, 8 frames) and at 30 (5 steps, 4 frames), too few at 30
   to cut it finer (LAG_STOP: 7 at 60, 5 at 30, 4 at 24).  Canon's hold before a reversal is in seconds (0.3 s, 1 s:
   JP2018036507A S2605 .. S2608).  A rate that does not read as 16 .. 127 frames a second, and anything above 60, counts as 60. */
/* Version 17: in a 4K live view (the phase data there does not follow the lens yet) the module only writes its record: it sends no
   step, replaces no vote, refuses no search and asks for none, so that 4K focuses as the camera's own does. */

static __attribute__((noinline)) u32 rate_q8(const struct state *s)
{
    u32 b = s->frame_rate_bits, e = (b >> 23) & 0xff, m = (b & 0x7fffff) | 0x800000, q8, r;

    if (b >> 31 || e < 127 + 4 || e > 127 + 6) return 256;
    q8 = m >> (23 - 8 - (e - 127));                 /* frames a second x 256 */
    r = (q8 + 30) / 60;                             /* x 256 / 60 */
    return r >= 256 ? 256 : r;
}
static __attribute__((noinline)) u32 per60(const struct state *s, u32 n) { u32 r = rate_q8(s); return r == 256 ? n : (n * r + 128) >> 8; }
static __attribute__((noinline)) u32 lag60(const struct state *s, u32 n) { u32 r = rate_q8(s); return r == 256 ? n : ((n * r + 128) >> 8) + 1; }
#define T(n) per60(s, (n))
/* (a 4K recording: the latch set and a frame rate below 45; at 60 the camera records FHD whatever the Resolution setting, summary.py) */
static u32 zaf_fresh(const struct ctx *c)
{
    u32 m = c->zaf_bits & 0xff;
    return !c->zaf || ((c->zaf[0] ^ (c->zaf_bits >> 8)) & (m ? m : 0xffu)) != 0;
}
static u32 flags_of(const struct ctx *c, const struct state *s)
{
    if (!(c->latch && (c->latch[0] & 1) && s && rate_q8(s) < 192)) return c->flags;
    return (c->latch[0] & 2) && !s->dead && ((c->latch[0] & 0x10) || zaf_fresh(c)) ? c->flags : c->flags & 4;   /* (version 30: the repacked rows not by the byte, see SHARE_R4K) */   /* (version 23: and only while the ZAF's input is new) */   /* (version 20: the 4K phase trial is driven; plain 4K, and dead data, only recorded) */
}
#define TL(n) lag60(s, (n))
/* version 30: the tick log's entry of this frame */
static void tl_set(struct state *s, u32 mask, u32 bits)
{
    if (s->ticks && s->ticks <= TLOG) { struct tlog *t = &s->tl[s->ticks - 1]; t->bits = (u16)((t->bits & ~mask) | bits); }
}
#define TL_KIND(k) (s->tk = (k), tl_set(s, 7u, (k)))
#define TL_GATE(g) tl_set(s, 0xf0u, (g) << 4)
/* version 30, the 4K trial: no new result that is not empty (any reliability) for BLIND4K, and no step of the module's under way: the path is dead */
static u32 blind4k(const struct state *s)
{
    return !s->moving && s->ticks - s->full_tick > T(BLIND4K_60);
}
/* version 30, the repacked rows: after tick(), while the block holds an empty result, the rules read the last result that was not empty (the
   empty one is no result: as a frame in which the block did not change).  The record keeps the five values as the block has them. */
static void copy_phase(struct phase *to, const struct phase *from)     /* (field by field: no library call for a struct copy) */
{
    to->on = from->on; to->valid = from->valid; to->direction = from->direction; to->n = from->n; to->lo = from->lo; to->median = from->median;
    to->signature = from->signature; to->agree = from->agree; to->empty = from->empty; to->dsrc = from->dsrc; to->cam0 = from->cam0;
}
static void standing(struct state *s, struct phase *p)
{
    if (!(s->k4 & 8)) return;
    if (!p->empty) { copy_phase(&s->held, p); s->held_ok = 1; }
    else if (s->held_ok) copy_phase(p, &s->held);
}

static u32 rd32(const u8 *p, u32 o) { return *(const u32 *)(p + o); }
static u16 rd16(const u8 *p, u32 o) { return *(const u16 *)(p + o); }
static u8 *rdp(const u8 *p, u32 o) { return (u8 *)*(const uptr *)(p + o); }
static void wr32(u8 *p, u32 o, u32 v) { *(u32 *)(p + o) = v; }
static void wr16(u8 *p, u32 o, u32 v) { *(u16 *)(p + o) = (u16)v; }
static void note(const struct ctx *c, struct state *s, u32 kind, u32 lr, u32 args)
{
    struct event *e;
    const u8 *o = s->object, *w;

    if (!s->frames) return;                                 /* (between recordings: not noted) */
    w = o ? rdp(o, 0x15c8) : 0;
    if (kind == 0) {                                        /* version 23: a request: the first REQS kept apart, with the timer */
        if (s->reqs < REQS) {
            struct reqev *q = &s->req[s->reqs];
            u8 *holder = c->timer_holder(), *timer = holder ? rdp(holder, 0xc) : 0;
            q->tick = s->ticks; q->lr = lr; q->timer = timer ? c->tick(timer) : 0; q->r1 = (u8)args; q->r2 = (u8)(args >> 8);
            q->state = w ? w[0xe5] : 0xee; q->o85cb = o ? o[0x85cb] : 0;
        }
        s->reqs++;
        return;
    }
    if (kind == 1) s->lets++; else s->refused++;
    if (kind == s->last_decision) return;                   /* (a decision as the one before: counted only) */
    s->last_decision = kind;
    e = &s->ev[s->events % EVENTS]; s->events++;
    e->tick = s->ticks; e->lr = lr; e->kind = (u8)kind; e->r1 = (u8)args; e->r2 = (u8)(args >> 8);
    e->state = w ? w[0xe5] : 0xee;
    e->o85c9 = o ? o[0x85c9] : 0; e->o85ca = o ? o[0x85ca] : 0; e->o85cb = o ? o[0x85cb] : 0; e->o85cc = o ? o[0x85cc] : 0;
    e->o650c = o ? (u16)rd32(o, 0x650c) : 0; e->o85d6 = o ? o[0x85d6] : 0;
}

static u8 sat8(u32 v) { return (u8)(v > 255 ? 255 : v); }

static void write_file(const struct ctx *c, struct state *s)
{
    char name[16];
    u32 i, v, handle = 0, bytes;
    u8 *fs, *holder;

    name[0] = 'C'; name[1] = ':'; name[2] = '\\'; name[3] = 'V'; name[4] = 'Q';
    v = s->first_tick >> 8;
    for (i = 0; i < 6; i++) {
        u32 d = (v >> (20 - 4 * i)) & 15;
        name[5 + i] = (char)(d < 10 ? '0' + d : 'A' + d - 10);
    }
    name[11] = '.'; name[12] = 'B'; name[13] = 'I'; name[14] = 'N'; name[15] = 0;
    holder = c->file_holder();
    fs = holder ? rdp(holder, 0x14) : 0;
    if (!fs) return;
    {
        const u8 *vt = rdp(fs, 0);
        u32 (*open)(u8 *, const char *, u32, u32 *, u32) = (u32 (*)(u8 *, const char *, u32, u32 *, u32))rdp(vt, 0x20);
        u32 (*write)(u8 *, u32, const void *, u32, u32) = (u32 (*)(u8 *, u32, const void *, u32, u32))rdp(vt, 0x2c);
        u32 (*close)(u8 *, u32, u32) = (u32 (*)(u8 *, u32, u32))rdp(vt, 0x24);
        bytes = (u32)((u8 *)&s->r[s->records] - (u8 *)s);
        s->files++;
        if (!open(fs, name, 0, &handle, 0)) return;
        write(fs, handle, s, bytes, 0);
        close(fs, handle, 0);
    }
}

/* the phase module's result block, read where it lives: direction, reliable areas, their median value */
/* The result block's arrays are per block, block i at + 0x18 + 2 i (value), + 0x209 + 9 i (reliability), + 0x162 + i (direction);
   + 4 the count (0x53638c90, from ZafOperationConfig + 0x54).  While recording the camera has one centre frame: 15 blocks, phase
   lines 6, 7, 8 x 5 windows, so the module's five areas are the five windows of line 6, overlapping on one line (in standby 75
   blocks, 5 x 5 over the whole width; the module does not read them then).  See README, version 29. */
static void read_phase(const struct ctx *c, const u8 *object, struct phase *p, u32 bits)
{
    u8 *zaf = rdp(object, 0x60);
    u32 i, j, vals[5];

    (void)c;

    p->block = 0; p->on = 0; p->valid = 0; p->direction = 0; p->n = 0; p->lo = 0; p->median = 0; p->signature = 0; p->agree = 0; p->empty = 0; p->dsrc = 0; p->cam0 = 0;
    if (!zaf || !rdp(zaf, 4)) return;
    p->block = rdp(zaf, 4) + 0x10;
    if (p->block[0x1560] != 1) return;
    p->on = 1;
    {
        u32 areas = rd16(p->block, 4), full = 0;
        if (areas > 5) areas = 5;
        for (i = 0; i < areas; i++) {
            u32 v = rd16(p->block, 0x18 + 2 * i), q = p->block[0x209 + 9 * i];
            p->signature = p->signature * 31 + v * 7 + q;
            if (v != 0xffff) full = 1;
            if (q <= REL_OK && v != 0xffff) { vals[p->n++] = v; if (v < IN_AREA) p->lo++; }
        }
        p->empty = areas && !full;
    }
    p->direction = p->block[0x11];
    p->valid = p->block[0x10] && p->direction <= 1;
    if (bits && p->n) {             /* version 32, the repacked rows: the way is the majority of the used areas' own direction bits (+ 0x162 + i, 1 far as + 0x11:
                                       Q121 / P121 standby records, 4K and FHD).  (Bench: + 0x11 against the blocks' majority in 18 of 104 runs; the bits right more
                                       often out of focus, 54 / 59 against 48 / 59.)  Version 33: with any used area the camera's vote (+ 0x10 / + 0x11) is not read at
                                       all: probe 26's side stretches on lines 7 and 8 can tie it (+ 0x10 = 0) with line 6 readable, and decide + 0x11 2 to 1; a tie of
                                       the bits: the bit of the most reliable used area (the smallest number; equal: the higher block, 4 is the whole frame) */
        u32 far = 0, near = 0, a = rd16(p->block, 4), best = 0x100, bd = 0, d;
        if (a > 5) a = 5;
        for (i = 0; i < a; i++) {
            u32 q = p->block[0x209 + 9 * i];
            if (q <= REL_OK && rd16(p->block, 0x18 + 2 * i) != 0xffff) {
                if (p->block[0x162 + i]) far++; else near++;
                if (q <= best) { best = q; bd = p->block[0x162 + i] != 0; }
            }
        }
        p->cam0 = !p->block[0x10];
        if (far != near) { d = far > near; p->dsrc = d == p->direction ? 1 : 2; }
        else { d = bd; p->dsrc = 3; }
        p->direction = d; p->valid = 1;
    }
    for (i = 1; i < p->n; i++)
        for (j = i; j > 0 && vals[j - 1] > vals[j]; j--) { u32 t = vals[j]; vals[j] = vals[j - 1]; vals[j - 1] = t; }
    if (p->n) p->median = vals[p->n / 2];
    p->agree = p->n >= 4 && (vals[p->n - 1] - vals[0]) * 10 <= p->median * 3;     /* the areas agree: one subject in all of them */
}

static s16 sat16(s32 v) { return (s16)(v > 32767 ? 32767 : v < -32768 ? -32768 : v); }

/* The rest of the block, for the file. */
static void read_zaf(const struct phase *p, s32 here, struct zaf *z)
{
    u32 i, j, n = 0, areas;
    s32 m[5];

    z->d14 = 0; z->mid_median = 0; z->dirs = 0; z->quality = 0;
    for (i = 0; i < 5; i++) z->mid[i] = 0;
    if (!p->block) return;
    z->d14 = (s32)rd32(p->block, 0x14) - here;
    areas = rd16(p->block, 4);
    if (areas > 5) areas = 5;
    for (i = 0; i < areas; i++) {
        u32 b = i;
        const u8 *rec = p->block + 0x208 + 9 * b;
        s32 hi = (s32)rd32(p->block, 0x1038 + 4 * b), lo = (s32)rd32(p->block, 0x12cc + 4 * b);
        z->mid[i] = (hi + lo) / 2;
        if (p->block[0x162 + b]) z->dirs |= 1u << i;
        if (rec[0] == 1 && !rec[5] && !rec[6] && !rec[7]) z->quality |= 1u << i;
        if (rec[1] <= REL_OK && rd16(p->block, 0x18 + 2 * b) != 0xffff) m[n++] = z->mid[i];
    }
    for (i = 1; i < n; i++)
        for (j = i; j > 0 && m[j - 1] > m[j]; j--) { s32 t = m[j]; m[j] = m[j - 1]; m[j - 1] = t; }
    if (n) z->mid_median = m[n / 2];
}

static void fill_zframe(struct zframe *f, const struct state *s, const struct phase *p, const struct zaf *z, s32 moved)
{
    u32 i;

    f->moved = sat16(moved < 0 ? -moved : moved); f->median = (u16)p->median;
    f->flags = (u8)((p->direction & 1) | ((p->n & 7) << 1) | (p->valid ? 16 : 0) | (s->result_tick == s->ticks ? 32 : 0));
    f->age = sat8(s->ticks - s->result_tick);
    f->d14 = sat16(z->d14); f->dirs = (u8)z->dirs; f->quality = (u8)z->quality; f->pad = 0;
    for (i = 0; i < 5; i++) {
        f->mid[i] = sat16(z->mid[i]);
        f->val[i] = p->block ? rd16(p->block, 0x18 + 2 * i) : 0;
        f->rel[i] = p->block ? p->block[0x209 + 9 * i] : 0;
    }
}

/* The value from which the lens follows now. */
static u32 follow_from(const struct state *s)
{
    if (s->calm) return CALM_FROM;
    return s->servo_tick && s->ticks - s->servo_tick <= EPISODE ? FINE_FROM : FOLLOW_FROM;
}

/* Version 31, the repacked 4K rows. */
static u32 r4_mag(s32 h) { return (u32)(h < 0 ? -h : h); }
static s32 r4_at(const struct state *s, u32 i) { return s->r4x[(s->r4n - 1 - i) & (R4_HIST - 1)]; }      /* the i-th newest of the history */
static u32 r4_f(const struct state *s) { return s->r4fac < 256 ? 256 : s->r4fac; }                         /* the scatter factor (Q8; 1 before the first result) */
static u32 r4_th(const struct state *s, u32 v) { return (v * r4_f(s) / 256 * (s->r4guard < 256 ? 256 : s->r4guard) + 128) >> 8; }   /* a threshold times the scatter factor (and, version 32, the guard against hunting) */
static u32 r4_isqrt(u32 v) { u32 r = 0, b = 1u << 30; while (b > v) b >>= 2; while (b) { if (v >= r + b) { v -= r + b; r = (r >> 1) + b; } else r >>= 1; b >>= 2; } return r; }
static u32 r4_median(u32 *a, u32 n)          /* (sorts a) */
{
    u32 i, j, t;
    for (i = 1; i < n; i++) for (j = i; j > 0 && a[j - 1] > a[j]; j--) { t = a[j]; a[j] = a[j - 1]; a[j - 1] = t; }
    return n & 1 ? a[n / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
}
/* The scatter factor, from the differences seen in the recording since the last search (s->r4dd): median / 0.954 / R4_SIG_REF, 1 .. R4_SCAT_CAP / 256. */
static u32 r4_scatter(const struct state *s, u32 ref)
{
    u32 a[R4_SCAT_N], i, n, sg;

    if (s->r4dn < R4_SCAT_MIN) return 256;
    n = s->r4dn < R4_SCAT_N ? s->r4dn : R4_SCAT_N;
    for (i = 0; i < n; i++) a[i] = s->r4dd[i];
    sg = r4_median(a, n) * 1000 / 954 * 256 / ref;
    return sg < 256 ? 256 : sg > R4_SCAT_CAP ? R4_SCAT_CAP : sg;
}
static u32 r4_factor(const struct state *s) { return r4_scatter(s, R4_SIG_REF); }
/* |the mean of the newest k (clipped to +-cut)| >= z / sqrt(k), for k from k0 to k1, the way of `way` (0: either): that mean, of the largest such k
   (0: none; the k in *kk) */
static s32 r4_mean(const struct state *s, u32 k0, u32 k1, u32 cut, u32 z, s32 way, u32 *kk)
{
    s32 h, sum = 0, best = 0;
    u32 i, k;

    for (i = 0; i < k1 && i < s->r4n; i++) {
        h = r4_at(s, i);
        if (r4_mag(h) > cut) h = h < 0 ? -(s32)cut : (s32)cut;
        sum += h; k = i + 1;
        if (k >= k0 && (!way || (sum < 0) == (way < 0)) && r4_mag(sum) * r4_mag(sum) >= z * z * k) { best = sum / (s32)k; *kk = k; }
    }
    return best;
}
/* the plain mean of the newest n of the history (0: fewer) */
static s32 r4_avg(const struct state *s, u32 n)
{
    s32 sum = 0;
    u32 i;
    if (s->r4n < n) return 0;
    for (i = 0; i < n; i++) sum += r4_at(s, i);
    return sum / (s32)n;
}
/* Is this usable result "out of focus" (1; the rule in s->r4cand, its window in s->r4k_n, the row's value and way in s->r4v / s->r4d, the one before in
   s->r4pv)?  Also the scatter factor, the rest trim's mean (s->r4rest, 0: none) and why not (s->r4why, R4W_*). */
static u32 r4_out(struct state *s, const struct phase *p, u32 here_still)
{
    s32 sv = p->direction ? -(s32)p->median : (s32)p->median, h, m;
    u32 i, c, d, k = 0;

    s->r4v = p->median; s->r4d = p->direction; s->r4cand = 0; s->r4rest = 0; s->r4k_n = 0;
    if (s->r4srch || here_still) { s->r4n = 0; s->r4why = s->r4srch ? R4W_SEARCH : R4W_STILL; return 0; }   /* (version 32: the camera's search, or the subject still in two
                                                                   areas while the rest reads far: the history ends, as version 30's rows) */
    if (sv > 32767) sv = 32767;
    if (sv < -32767) sv = -32767;
    if (s->r4n) {                           /* (consecutive within the history only; a whole-line sign flip, both 40 and more, as the change of size) */
        s32 q = r4_at(s, 0);
        d = r4_mag(sv - q);                 /* (version 33: no sign-flip rule; it read the largest differences as small, and the factor low above the reference) */
        s->r4dd[s->r4dn % R4_SCAT_N] = (u16)(d > 0xffff ? 0xffff : d); s->r4dn++;
    }
    s->r4fac = r4_factor(s); s->r4_fac_last = s->r4fac;
    if (s->r4fac > s->r4_fac_max) s->r4_fac_max = s->r4fac;
    s->r4x[s->r4n & (R4_HIST - 1)] = (s16)sv; s->r4n++;
    s->r4why = s->r4n < R4_B_MIN ? R4W_SHORT : R4W_BELOW;
    if (R4_T_ON && s->r4tt && s->ticks - s->r4tt <= T(R4_TRACK_FOR_60) && (sv < 0) == (s->r4td == 1)) {              /* (T) */
        u32 tn = R4_T_MODE == 1 ? 3 : R4_T_MODE == 2 ? (s->r4lastk == R4K_T ? 2 : 3) : R4_TRACK_N;    /* (version 33: R4_T_MODE 1: 3 in a row; 2: 3, 2 after a T step) */
        for (i = 0, c = 0; i < tn && i < s->r4n; i++) { h = r4_at(s, i); if (r4_mag(h) >= r4_th(s, R4_TRACK) && (h < 0) == (sv < 0)) c++; }
        if (c >= tn) {
            s->r4pv = r4_mag(r4_at(s, 1));
            if (R4_T_MIN) { for (i = 0; i < tn; i++) if (r4_mag(r4_at(s, i)) < s->r4v) s->r4v = r4_mag(r4_at(s, i)); s->r4pv = s->r4v; }   /* (version 32: sized by the smallest of them) */
            s->r4cand = R4K_T; s->r4k_n = tn; s->r4why = 0; return 1;
        }
    }
    for (i = 0, c = 0; i < R4_BIG_N && i < s->r4n; i++) { h = r4_at(s, i); if (r4_mag(h) >= r4_th(s, R4_BIG) && (h < 0) == (sv < 0)) c++; }
    if (c >= R4_BIG_N) { s->r4pv = r4_mag(r4_at(s, 1)); s->r4cand = R4K_A; s->r4k_n = R4_BIG_N; s->r4why = 0; return 1; }     /* (A) */
    if (R4_LADDER) {                        /* (L, version 32) the clipped mean of the newest k, k = R4_L_MIN .. R4_L_MAX, R4_L_Z / sqrt(k) or more (x the factor and the
                                               guard): the window of the largest z, its mean less R4_L_SHRINK of that window's threshold (the selection's bias) */
        u32 zs = r4_th(s, R4_L_Z), z2 = r4_th(s, R4_L_Z2), cut = r4_th(s, R4_L_CLIP), best = 0, bk = 0, bz = 0;
        s32 sum = 0, bsum = 0;
        for (i = 0; i < R4_L_MAX && i < s->r4n; i++) {
            h = r4_at(s, i);
            if (r4_mag(h) > cut) h = h < 0 ? -(s32)cut : (s32)cut;
            sum += h; k = i + 1;
            if (k >= R4_L_MIN) {
                u32 z = k < R4_L_K2 ? zs : z2;
                if (r4_mag(sum) * r4_mag(sum) >= z * z * k) {
                    u32 sc = r4_mag(sum) * r4_mag(sum) / k;
                    if (R4_L_SIZE ? !bk || r4_mag(sum) * bk > r4_mag(bsum) * k : sc > best) { best = sc; bk = k; bsum = sum; bz = z; }   /* (R4_L_SIZE: the passing window of the largest mean, else of the largest z) */
                }
            }
        }
        if (bk) {
            u32 mag = r4_mag(bsum) / bk, thr = r4_isqrt(bz * bz * 256 / bk) / 16, sh = mag ? thr * thr / mag * R4_L_SHRINK >> 8 : 0, size = mag > sh ? mag - sh : 0;   /* (the bias of a mean that has just passed: about a quarter of the threshold there, less the farther above) */
            if (size) {
                u32 small = size * SHARE_R4K / 256 < R4_GUARD_FREE, rv = (u32)(bsum < 0) != s->r4lastdir && s->r4lastdir < 2 && s->r4lasttick;   /* (version 36, the rest rule) */
                if (R4_REST_MIN && size < R4_REST_MIN && s->r4trims >= R4_TRIMS) return 0;
                if (R4_NOREV_60 && small && rv && s->r4lastu < R4_GUARD_FREE && s->ticks - s->r4lasttick <= T(R4_NOREV_60)) return 0;
                s->r4k_n = bk; s->r4why = 0;
                if (size >= FOLLOW_FROM) { s->r4v = size; s->r4d = bsum < 0; s->r4pv = size; s->r4cand = R4K_L; return 1; }
                s->r4rest = bsum < 0 ? -(s32)size : (s32)size;          /* (small: sent as the rest trim was, without the row's FOLLOW_FROM) */
            }
        }
        return 0;
    }
    m = sv ? r4_mean(s, R4_B_MIN, R4_B_MAX, r4_th(s, R4_B_CLIP), r4_th(s, R4_B_Z), sv, &k) : 0;                /* (B) */
    if (r4_mag(m) >= FOLLOW_FROM) { s->r4v = r4_mag(m); s->r4d = m < 0; s->r4pv = s->r4v; s->r4cand = R4K_B; s->r4k_n = k; s->r4why = 0; return 1; }
    if (s->r4n >= R4_REST_N) {                                                                              /* the rest trim */
        s->r4rest = r4_mean(s, R4_REST_N, R4_REST_N, r4_th(s, R4_REST_CUT), r4_th(s, R4_REST_Z), 0, &k);
        if (s->r4rest) { s->r4k_n = R4_REST_N; s->r4why = 0; }
    }
    return 0;
}

/* Version 36 (review: the FHD rest rule), FHD rows: is this usable result "out of focus" (1: the value and way in s->r4v / s->r4d, the one before in s->r4pv)?  Also the
   one fine trim's mean (s->r4rest, 0: none). */
static u32 fr_out(struct state *s, const struct phase *p, u32 here_still)
{
    s32 sv = p->direction ? -(s32)p->median : (s32)p->median, h, sum = 0, bsum = 0;
    u32 i, k, f, cut, best = 0, bk = 0, btr = 0, track, nw;

    s->r4v = p->median; s->r4d = p->direction; s->r4pv = p->median; s->r4rest = 0;
    if (s->r4srch || here_still) { s->r4n = 0; return 0; }
    if (sv > 32767) sv = 32767;
    if (sv < -32767) sv = -32767;
    if (s->r4n) { u32 d = r4_mag(sv - r4_at(s, 0)); s->r4dd[s->r4dn % R4_SCAT_N] = (u16)(d > 0xffff ? 0xffff : d); s->r4dn++; }
    s->r4fac = r4_scatter(s, FR_SIG_REF);
    s->r4x[s->r4n & (R4_HIST - 1)] = (s16)sv; s->r4n++;
    f = s->r4fac;
    if (s->r4n >= 2 && p->median >= (FR_BIG * f >> 8) && r4_mag(r4_at(s, 1)) >= (FR_BIG * f >> 8) && (r4_at(s, 1) < 0) == (sv < 0)) { s->r4pv = r4_mag(r4_at(s, 1)); return 1; }
    cut = FR_CLIP * f >> 8;
    track = s->r4tt && s->ticks - s->r4tt <= T(FR_TRACK_60);
    nw = s->r4n >= 2 && (r4_at(s, 1) < 0) == (sv < 0) && r4_mag(sv) >= (FR_NEW * f >> 8) && r4_mag(r4_at(s, 1)) >= (FR_NEW * f >> 8);   /* (the newest two agree) */
    for (i = 0; i < FR_K_MAX && i < s->r4n; i++) {
        h = r4_at(s, i);
        if (r4_mag(h) > cut) h = h < 0 ? -(s32)cut : (s32)cut;
        sum += h; k = i + 1;
        if (k >= FR_K_MIN) {
            u32 tr = track && (u32)(sum < 0) == s->r4td, z = (tr ? FR_Z_TRACK : FR_Z) * f >> 8, m = r4_mag(sum);
            if (nw && (sum < 0) == (sv < 0) && m * m >= z * z * k && m >= FR_MIN * k && m * m / k > best) { best = m * m / k; bk = k; bsum = sum; btr = tr; }
        }
    }
    if (bk) {
        u32 m2 = (r4_mag(sv) + r4_mag(r4_at(s, 1))) / 2;
        s->r4v = r4_mag(bsum) / bk; s->r4d = bsum < 0;
        if (FR_TRACK_NEW && btr && m2 > s->r4v) s->r4v = m2 > 2 * s->r4v ? 2 * s->r4v : m2;      /* (a subject that goes on moving: the newest two, not the window's mean) */
        s->r4pv = s->r4v;
        return 1;
    }
    if (s->r4n >= FR_TRIM_K && s->r4n <= FR_K_MAX && s->r4trims < FR_TRIMS) {      /* (the median: one or two wild results do not make a trim) */
        u32 a[FR_K_MAX];
        s32 m;
        for (i = 0; i < s->r4n; i++) a[i] = (u32)(r4_at(s, i) + 32768);
        m = (s32)r4_median(a, s->r4n) - 32768;
        if (r4_mag(m) >= (FR_TRIM_FROM * f >> 8) && r4_mag(m) < (2 * FR_TRIM_FROM * f >> 8)) s->r4rest = m;      /* (more than twice that is the rows' business) */
    }
    return 0;
}

static void r4why(struct state *s, u32 w) { if ((s->k4 & 8) && s->ticks && s->ticks <= TLOG) s->r4tl[s->ticks - 1] = (u8)((s->r4tl[s->ticks - 1] & ~7u) | (w & 7)); }

/* Once a frame, focusing or standby: the lens's position, the end of a fast step, the row of strong results. */
static u32 impossible(const struct ctx *c, const struct state *s, u32 v, u32 direction, s32 here);
/* Version 34, repacked rows: the data taken for dead (value v if the history is empty), the lens back to `from` (dead_back), the soft state ended. */
static void r4_dead(struct state *s, s32 from, s32 v)
{
    s->dead = 1; s->deads++; s->dead_back = !s->tw_untrusted; s->dead_from = from; s->gap_marks |= 32; s->dead_misses = 0;   /* (version 36: no step back while no place is known in focus) */
    s->dead_value = s->r4n ? r4_avg(s, s->r4n < R4_WAKE_N ? s->r4n : R4_WAKE_N) : v; s->r4_dead_tick = s->ticks; s->r4_dead_val = s->dead_value;
    s->r4probe = 0; s->r4soft = 0; s->servo_check = 0;
}
static void tick(const struct ctx *c, struct state *s, const struct phase *p, s32 here)
{
    s32 d;
    u32 i, zp = s->zaf_prev, b4;

    s->ticks++; s->tick_now = s->ticks; s->r4sent = 0; s->tk = TK_NONE;
    if (s->r4guard > 256 && s->ticks - s->r4gtick >= T(R4_GUARD_DOWN_60)) { s->r4guard = s->r4guard * 256 / R4_GUARD_UP; if (s->r4guard < 256) s->r4guard = 256; s->r4gtick = s->ticks; }
    if ((s->k4 & 8) && s->ticks <= TLOG) { u32 l = (r4_th(s, 256) - 256) * 7 / 512; s->r4tl[s->ticks - 1] = (u8)((p->dsrc & 3) << 3 | (l > 7 ? 7 : l) << 5); }   /* (version 32) */
    s->zaf_prev = zaf_fresh(c);                                             /* (version 30: for the cross-check of the next frame) */
    if (s->ticks <= TLOG) {                                                 /* version 30: this frame's entry of the tick log */
        s->tl[s->ticks - 1].bits = (u16)((s->zaf_prev ? 8u : 0u) | TG_OTHER << 4 | (p->n > 7 ? 7u : p->n) << 12 | (s->moving ? 0x8000u : 0u));
        s->tl[s->ticks - 1].value = (s16)(!p->n ? 0 : p->direction ? -(s32)(p->median > 32767 ? 32767 : p->median) : (s32)(p->median > 32767 ? 32767 : p->median));
    }
    if (s->ticks == 1) for (i = 0; i < 32; i++) s->position[i] = here;
    d = here - s->position[(s->ticks - 1) & 31];
    if (d < 0) d = -d;
    s->position[s->ticks & 31] = here;
    if (s->moving == 2) {           /* a step straight from standby: over when the lens has moved and stands, or after 24 frames */
        if (here != s->sent_position) s->direct_ok = 1;
        if (s->ticks - s->sent_tick >= 2 && ((d == 0 && here != s->sent_position) || s->ticks - s->sent_tick > T(24u))) {
            s->moving = 0; s->fresh_from = s->ticks + LAG_STOP;
            if (here != s->sent_position) s->taken++;
        }
    } else if (s->moving && s->ticks - s->sent_tick >= 2 && (d <= ARRIVED || s->ticks - s->sent_tick > T(16u))) { s->moving = 0; s->fresh_from = s->ticks + LAG; }
    if (s->distrust) s->distrust--;
    if (s->direct_block) s->direct_block--;
    if (s->calm) s->calm--;
    if (!p->on) { s->run = 0; s->frun = 0; s->far_on = 0; }                /* the phase module is not running */
    b4 = (s->k4 & 2) && (s->dead || blind4k(s));                          /* version 30: the 4K trial without usable data (or with dead data) */
    if (b4) { s->blind_ticks++; if (!s->blind_on) s->blind_periods++; tl_set(s, 0x100u, 0x100u); }
    s->blind_on = b4;
    if (p->signature == s->seen_signature) return;                         /* (version 30: the last block seen, empty or not; as last_signature but in the repacked rows) */
    s->seen_signature = p->signature;
    if (s->k4 & 2) {                                                       /* version 30, the 4K trial: the 4K probe's byte one frame earlier against what came */
        if (p->empty) { s->empties++; if (c->zaf && zp) s->byte_extra++; }
        else { s->fulls++; s->full_tick = s->ticks; if (c->zaf && !zp) s->byte_miss++; }
        if ((s->k4 & 8) && p->empty) { TL_KIND(TK_EMPTY); return; }      /* repacked rows: an empty result is no result (see SHARE_R4K) */
    }
    if (p->signature == s->last_signature) return;
    s->last_signature = p->signature; s->result_tick = s->ticks; s->r4rest = 0;
    if (p->cam0) s->r4_kinds[0]++;          /* (version 33: header r4_kinds[0], results used with the camera's + 0x10 at 0) */   /* a new phase result (version 33: the rest trim's mean is the newest usable result's only) */
    TL_KIND(p->valid && p->n >= AREAS ? TK_USABLE : p->valid && p->n ? TK_FEW : TK_NONE_RELIABLE);
    if (s->moving || s->ticks < s->fresh_from) { s->run = 0; s->frun = 0; s->far_on = 0; s->mean_n = 0; s->wrun = 0; s->r4n = 0; s->r4rest = 0; r4why(s, R4W_MOVING); TL_KIND(TK_MOVING); return; }      /* taken before the fast step had ended */
    if ((s->k4 & 6) == 2 && !(s->k4 & 8)) {                               /* version 25: the input new again: wait for a result made of it (version 30: not in the repacked rows) */
        u32 fresh = zaf_fresh(c);
        if (fresh && !s->zaf_was && s->fresh_from < s->ticks + T(ZAF_RISE_60) + 2) s->fresh_from = s->ticks + T(ZAF_RISE_60) + 2;
        s->zaf_was = fresh;
    }
    if ((s->k4 & 6) == 2 && !(s->k4 & 8) && !zaf_fresh(c)) { s->run = 0; s->frun = 0; s->far_on = 0; s->wrun = 0; s->mean_n = 0; s->sp_tick = 0; s->sp_prev = 0; TL_KIND(TK_OLD); return; }   /* (version 23: the 4K trial, old input: nothing counts; version 30: not in the repacked rows) */
    if (p->block) {                                                        /* version 20: the five values again, only another reliability: no news */
        u32 v = 0, i5;
        for (i5 = 0; i5 < 5; i5++) v = v * 33 + rd16(p->block, 0x18 + 2 * i5);
        s->vreps = v == s->vsig ? s->vreps + 1 : 0; s->vsig = v;
        if (s->vreps >= REPEATS) { TL_KIND(TK_NO_NEWS); return; }
    }
    if (p->valid && p->n && p->median >= FOLLOW_FROM && impossible(c, s, p->median, p->direction, here)) {
        s->quiet_tick = s->ticks; s->junk++; TL_KIND(TK_NO_NEWS);      /* (version 22) */
        if ((s->k4 & 8) && R4_SOFT && !s->dead && (p->direction ? here <= c->far_end + END_MARGIN : here >= c->near_end - END_MARGIN)) {
            u32 soft = s->r4probe || (s->r4soft && s->ticks - s->r4soft <= T(R4_SOFT_FOR_60));
            if (soft)                                   /* (version 34, records review M1: the lens at the end the reading points beyond and a soft verdict standing: every result
                                                           from here on is thrown out, nothing would ever be judged: dead, the lens back) */
                r4_dead(s, s->r4from, p->direction ? -(s32)p->median : (s32)p->median);
            /* (version 34, review of 9e06f9af: a step that only waits for its judgement is not judged here: one or two results beyond the end of a live subject
               nearer than the nearest focus read as a miss at sd 25 .. 37 (2 .. 3 of 130 runs, 3 of 6 with real readings), and the search was let through
               for good; the lens then holds at the end as in 33, which also keeps 33's trap for dead data with the end within one step) */
        }
        return;
    }
    if (p->valid && p->n && p->median < QUIET_BELOW) s->quiet_tick = s->ticks;     /* (one good area reading "in focus" is reason enough not to search) */
    if (p->valid && p->n >= AREAS) { s->wrun = 0; s->weak_steps = 0; s->blind_penalty = 0; s->r4fn = 0; }       /* three areas: their word counts */
    else if (p->valid && p->n) {
        s->weak_seen = s->ticks; s->r4fewv = p->median;
        s->r4fx[s->r4fn & 7] = (s16)(p->median > 32767 ? (p->direction ? -32767 : 32767) : p->direction ? -(s32)p->median : (s32)p->median); s->r4fn++;
        if (p->median < FOLLOW_FROM) { s->sp_tick = 0; s->sp_prev = 0; }          /* (version 20: the readings for SPORADIC) */
        else if (p->median >= WEAK_FROM && !(s->sp_tick && p->direction == s->sp_dir && p->median == s->sp_value)) {
            s->sp_prev = s->sp_tick && p->direction == s->sp_dir ? s->sp_tick : 0; s->sp_prev_value = s->sp_value;
            s->sp_tick = s->ticks; s->sp_dir = p->direction; s->sp_value = p->median;
        }
        if (p->median < WEAK_FROM) s->wrun = 0;
        else {
            if (s->wrun && p->direction == s->wrun_direction && s->ticks - s->w_tick <= RUN_GAP) { s->wrun++; s->w_before = s->w_last; }
            else { s->wrun = 1; s->w_before = p->median; s->w_first = s->ticks; }
            s->wrun_direction = p->direction; s->w_last = p->median; s->w_tick = s->ticks;
        }
    }
    if (p->valid && p->n >= AREAS) {                                       /* usable: is the picture in focus by it? */
        s32 signed16 = (p->direction ? -(s32)p->median : (s32)p->median) * 16;
        if (p->median >= FOLLOW_FROM) s->mean_n = 0;           /* (the mean is for what is left below the threshold) */
        else { s->mean = s->mean_n ? (s->mean * 3 + signed16) / 4 : signed16; s->mean_n++; }
        u32 here_still = p->direction == 1 && p->lo >= 2 && p->median >= 2 * IN_AREA;  /* far, but two areas still on the subject: it has not left */
        u32 out = p->median >= follow_from(s) && !here_still, ov = p->median, od = p->direction, r4 = 0;
        u32 r4f = (s->k4 & 8) != 0, aged = 0;
        if (r4f && s->usable_tick && s->ticks - s->usable_tick <= RUN_GAP) { s->r4cap_tick = s->ticks; s->r4fwait = 0; }   /* (version 34: a history a rule can use) */
        if (r4f && s->r4n && s->ticks - s->usable_tick > RUN_GAP) { s->r4n = 0; aged = 1; }        /* (version 32: no row and no mean across a gap of RUN_GAP, as version 30's rows) */
        if (r4f) { r4 = out = r4_out(s, p, here_still); ov = s->r4v; od = s->r4d; r4why(s, aged && s->r4why ? R4W_AGED : s->r4why); }      /* (version 31) */
        else if (FR_ROW(s)) {                                                /* (version 36, the FHD rest rule: the FHD rest rule) */
            if (s->r4n && s->ticks - s->usable_tick > RUN_GAP) s->r4n = 0;
            r4 = out = fr_out(s, p, here_still); ov = s->r4v; od = s->r4d;
        }
        if (!s->usable_since || s->ticks - s->usable_tick > GONE) s->usable_since = s->ticks;
        s->usable_tick = s->ticks; s->u_median = p->median; s->u_dir = p->direction; s->sp_tick = 0; s->sp_prev = 0;
        s->far_ev = p->direction == 1 && p->median >= FAR_LAST && s->far_strong_tick && s->ticks - s->far_strong_tick <= FAR_STRONG;
        if (p->direction == 1 && p->median >= STRONG_FROM) { s->far_strong_tick = s->ticks; s->far_strong_v = p->median; }
        if (p->median < FOLLOW_FROM && !s->moving && (s->rehome || !s->home_tick || here <= s->home || s->ticks - s->home_tick > HOME_KEEP)) { s->home = here; s->home_tick = s->ticks; s->rehome = 0; }
                                                               /* (version 21: the first place in focus after a round is the background's from then on) */
        if (s->ticks - s->usable_since >= CALM_DATA) s->back_mult = 1;
        if (out) {
            if (s->frun && od == s->frun_direction && s->ticks - s->f_tick <= RUN_GAP) { s->frun++; s->f_before = s->f_last; }
            else { s->frun = 1; s->f_before = ov; }
            if (r4) { if (s->frun < AGREE) s->frun = AGREE; s->f_before = s->r4pv; }    /* (version 31: r4_out has had its own row) */
            s->frun_direction = od; s->f_last = ov; s->f_tick = s->ticks;
            if (ov < FOLLOW_FROM) s->out_since = 0; else if (!s->out_since) s->out_since = s->ticks;
            if (od == 1 && ov >= STRONG_FROM) { if (!s->far_on) { s->far_on = 1; s->far_since = s->ticks; } }
            else s->far_on = 0;
        } else {
            s->frun = 0; s->out_since = 0;
            if (r4f && !here_still && p->direction == 1 && p->median >= STRONG_FROM) { if (!s->far_on) { s->far_on = 1; s->far_since = s->ticks; } }   /* (version 31, repacked rows: the far hold counts from the first
                                                                   far result, as in version 30, although A needs a second one before it is out) */
            else s->far_on = 0;
        }
    } else if (p->valid && p->n && p->direction != s->frun_direction) { s->frun = 0; s->far_on = 0; }
    if (p->valid && p->n >= AREAS && p->median >= STRONG_FROM) {
        if (s->run && p->direction == s->run_direction && s->ticks - s->strong_tick <= RUN_GAP) { s->run++; s->strong_before = s->strong_last; }
        else { s->run = 1; s->strong_before = p->median; }
        s->run_direction = p->direction; s->strong_last = p->median; s->strong_tick = s->ticks;
    } else if (p->valid && p->n && (p->n >= AREAS || p->direction != s->run_direction)) s->run = 0;    /* "near" from three areas, or the other direction */
}

/* What the row of strong results says is left, in value units, less the lens's movement that way since the later
   of them was taken: for certain (the smaller of the last two), and for the size of a step (the later one, at most
   1.5 x the one before).  Both 0 without such a row. */
static u32 left_by_row(const struct state *s, const struct phase *p, s32 here, u32 *for_step)
{
    u32 v, u, back = 0;
    s32 old, moved;

    *for_step = 0;
    if (s->run < AGREE || s->ticks - s->strong_tick > RECENT) return 0;
    v = s->strong_last < s->strong_before ? s->strong_last : s->strong_before;
    u = s->strong_last > s->strong_before * 3 / 2 ? s->strong_before * 3 / 2 : s->strong_last;
    if (p->valid && p->n && p->direction == s->run_direction) {     /* a later result, from fewer areas */
        if (p->median < v) v = p->median;
        if (p->median < u) u = p->median;
    }
    old = s->position[(s->strong_tick - LAG) & 31];
    moved = s->run_direction ? old - here : here - old;
    if (moved > 0) back = (u32)moved * 256 / FAST_Q8;
    *for_step = u > back ? u - back : 0;
    return v > back ? v - back : 0;
}

static void lose_trust(struct state *s)
{
    if (s->penalty < DISTRUST_FRAMES) s->penalty = DISTRUST_FRAMES;
    s->distrust = s->penalty; s->campaign = 0; s->reversal_score = 0; s->distrusts++;
    s->penalty = s->penalty * 2 > (NO_FALLBACK ? DISTRUST_HOLD : DISTRUST_MAX) ? (NO_FALLBACK ? DISTRUST_HOLD : DISTRUST_MAX) : s->penalty * 2;
}

/* Version 17: trust lost while the camera's own search runs: the module keeps out of that search until it has ended (the
   standby after it clears this, Sony's rule), however short the pause in standby is. */
static void lose_trust_in_search(struct state *s)
{
    lose_trust(s); s->distrust_standby = 1;
    if (s->distrust < DISTRUST_MAX) s->distrust = DISTRUST_MAX;
}

static struct record *new_record(const struct ctx *c, struct state *s, u8 *timer, u32 now, const struct phase *p, s32 here)
{
    struct record *r;
    u32 i;

    if (s->records >= RECORDS) { s->dropped++; return 0; }
    r = &s->r[s->records++];
    r->t_us = now == s->first_tick ? 0 : c->elapsed(timer, s->first_tick, now, 0);   /* the camera's function gives 2^26 for no time at all */
    r->frame = s->frames;
    r->lens_real = here;
    for (i = 0; i < 5; i++) { r->value[i] = p->block ? rd16(p->block, 0x18 + 2 * i) : 0; r->reliability[i] = p->block ? p->block[0x209 + 9 * i] : 0; }
    if (p->block) {                                   /* version 29: the block count, per record and its least / most in the recording */
        u32 k = rd16(p->block, 4);
        if (!s->blocks_min || k < s->blocks_min) s->blocks_min = k;
        if (k > s->blocks_max) s->blocks_max = k;
    }
    r->median = (u16)p->median;
    r->total_direction = (u8)p->direction; r->total_valid = (u8)p->valid; r->running = p->block ? p->block[0x1560] : 0xff; r->reliable = (u8)p->n;
    r->run = sat8(s->run); r->age = sat8(s->ticks - s->result_tick);
    r->distrust = sat8(s->distrust / 4); r->campaign = sat8(s->campaign); r->reverse_block = (u8)s->reverse_block;
    r->zaf = c->zaf ? c->zaf[0] : 0xff; r->extra = (u8)((zaf_fresh(c) ? 1 : 0) | (p->n >= 4 && p->median >= BIG_VALUE ? 2 : 0)
                                                     | (s->ticks && s->ticks <= TLOG && (s->tl[s->ticks - 1].bits & 7) == TK_EMPTY ? 8 : 0) | (s->blind_on ? 16 : 0));   /* (version 30) */
    r->spare = p->block ? (u16)rd16(p->block, 4) : 0xffff;   /* (version 29: the block count; 0xFFFF no block) */
    return r;
}

/* The travel state's vote has given `verdict`; what the camera is to act on. */
static u32 vote(struct state *s, u32 verdict)
{
    u32 f, along;

    if (!s || s->magic != MAGIC || !s->in_step) return verdict;
    s->stock_verdict = verdict;
    f = s->force;
    if (f == 4) {                                   /* version 17: the phase data says in focus: the peak is here, the search ends */
        if (verdict != 0) { s->forced_now = 4; s->forced++; }
        return 0;
    }
    if (!f || verdict == f) return verdict;
    along = f == (s->direction_before ? 2u : 1u);   /* the row's direction is the direction of travel */
    if (along) {
        if (verdict == 3) return verdict;           /* the camera goes on anyway */
    } else {                                        /* the camera is to turn round */
        if (s->reverse_block) return verdict;
        s->reverse_block = REVERSE_BLOCK;
        s->reversal_score += REVERSAL_SCORE;
        if (s->reversal_score > REVERSAL_LIMIT) { lose_trust_in_search(s); return verdict; }
        s->reversals++;
    }
    s->forced_now = f; s->forced++;
    return f;
}

/* The lens units a step takes for a value. */
static u32 units_for(const struct state *s, u32 v, u32 direction, u32 agree)
{
    u32 u = (s->k4 & 10) == 10 ? v * SHARE_R4K >> 8                                      /* (version 30: 4K repacked, k4 bit 3: its own share; 26 .. 29 the FHD shares) */
          : (s->k4 & 10) == 2 ? v * (direction ? SHARE_FAR_4K : SHARE_4K) >> 8
          : direction ? v * (agree ? SHARE_FAR_AGREE : SHARE_FAR_MIXED) >> 8
                      : v <= SMALL_TO ? v * SHARE_SMALL >> 8 : (SMALL_TO * SHARE_SMALL + (v - SMALL_TO) * SHARE) >> 8;
    if (((s->k4 & 8) || (FR_EXACT && FR_ROW(s))) && s->r4lastdir == direction) return u;   /* (version 32, repacked rows: the same way as the module's last step: exact (the cameras' records: 59 of 59; a reversal + 3, 35 of 35)) */
    return u > BACKLASH + 1 ? u - BACKLASH : u;       /* (version 17: every step straight ended BACKLASH units beyond its amount on the camera) */
}

/* Version 22: a value that puts the focus beyond an end of the travel by more than END_MARGIN (see there). */
static u32 impossible(const struct ctx *c, const struct state *s, u32 v, u32 direction, s32 here)
{
    s32 u = (s32)units_for(s, v, direction, 0);
    return direction ? here - u < c->far_end - END_MARGIN : here + u > c->near_end + END_MARGIN;
}

/* The rows of results, kept when a step straight is sent and put back when the lens did not take it. */
static void rows(struct state *s, u32 back)
{
    u32 *f[13], i;

    f[0] = &s->run; f[1] = &s->run_direction; f[2] = &s->strong_last; f[3] = &s->strong_before; f[4] = &s->strong_tick;
    f[5] = &s->frun; f[6] = &s->frun_direction; f[7] = &s->f_last; f[8] = &s->f_before; f[9] = &s->f_tick;
    f[10] = &s->far_on; f[11] = &s->far_since; f[12] = &s->out_since;
    for (i = 0; i < 13; i++) { if (back) *f[i] = s->kept[i]; else s->kept[i] = *f[i]; }
}

/* One lens move straight from standby, by the wobbling module's own lens move.  The lens takes a move only from who
   holds it (lens + 0x14; 0x5360E2E8 returns at once otherwise), and in standby nobody does: the camera takes it for
   the movie AF when a search begins (0x53626C9C) and gives it back when the search ends (0x5361476C).  So it is
   taken here the same way, and given back when the lens has stopped.  Returns 0 when it is someone else's. */
static u32 send(const struct ctx *c, struct state *s, u8 *object, u8 *w, u32 units, u32 direction, s32 here, u32 quiet)
{
    u32 travel = w[0x21], kind = s->r4k ? s->r4k : R4K_OTHER;
    u8 *lens = rdp(object, 0x4c);

    if (!s->r4k) s->r4k_n = 0;              /* (version 33: no stale k for a step of no rule) */
    s->r4probe = 0;                         /* (version 34, logic review S1: a new step is never judged as the probe) */
    s->r4k = 0;
    if (!lens || !c->acquire(lens, 2)) {
        if (++s->refusals >= 3 && !s->direct_ok) s->direct_dead = 1;
        s->direct_block = T(30u);
        return 0;
    }
    s->holding = 1;
    rows(s, 0);
    if (s->far_ev && (direction != 1 || units * 2 >= units_for(s, s->far_strong_v, 1, 0))) s->far_ev = 0;   /* version 22: a step that covered half of what the far
                                                                   evidence said has used it (N121 at 30p: far 348, a step of 124, then a way back on the same 348) */
    s->sent_units = units; s->sent_position = here;
    w[0x21] = (u8)direction;
    s->mark_from = units >= STEP_FAST ? (u16)units : NO_MARK;     /* (version 17: the small step for the mean at rest too; it crept at 120 units/s before) */
    (void)quiet;
    c->move(w, units, rd16(w, 0xe), 1);
    s->mark_from = NO_MARK;
    w[0x21] = (u8)travel;
    s->moving = 2; s->sent_tick = s->ticks; s->run = 0; s->frun = 0; s->far_on = 0; s->out_since = 0; s->mean_n = 0; s->wrun = 0;
    s->r4n = 0; s->r4rest = 0;            /* (version 31: the history of the repacked rows begins anew) */
    if (FR_ROW(s)) { s->r4trims = kind == R4K_L ? s->r4trims + 1 : 0; s->r4lastdir = direction; s->r4sent = kind | r4_f(s) << 4; }   /* (version 36, the FHD rest rule: the fine trim is used up; any other step is an arrival; the step's kind in the standby record, as the repacked rows') */
    if (s->k4 & 8) {                        /* version 31: which rule, for the file */
        if (kind != R4K_A && s->r4lastk && s->r4lastk != R4K_A && units < R4_GUARD_FREE && s->r4lastu < R4_GUARD_FREE && direction != s->r4lastdir && s->r4lastdir < 2 && s->ticks - s->r4lasttick <= T(R4_GUARD_FOR_60)) {   /* (version 32: hunting; steps of R4_GUARD_FREE and more are a subject's, not noise's) */
            u32 g = (s->r4guard < 256 ? 256 : s->r4guard) * R4_GUARD_UP >> 8;
            s->r4guard = g > R4_SCAT_CAP ? R4_SCAT_CAP : g; s->r4gtick = s->ticks; s->r4_kinds[7]++;
        }
        if (units >= R4_GUARD_FREE) s->r4trims = 0; else if (kind == R4K_L || kind == R4K_REST) s->r4trims++;    /* (version 36: an arrival, or one more small trim) */
        s->r4lastk = kind; s->r4lasttick = s->ticks; s->r4lastu = units;
        s->r4_kinds[kind]++; s->r4sent = kind | r4_f(s) << 4; s->r4lastdir = direction;
        if (s->r4_steps < R4_STEPLOG) { struct r4step *e = &s->r4_step[s->r4_steps]; e->tick = s->ticks; e->fac = (u16)(r4_f(s) * (s->r4guard < 256 ? 256 : s->r4guard) >> 8); e->kind = (u8)(kind | (s->r4k_n > 31 ? 15 : s->r4k_n >> 1) << 3 | direction << 7);   /* (version 32: k / 2 in bits 3 .. 6) */ e->units = sat8(units); }
        s->r4_steps++;
    }
    return 1;
}

/* The first usable result after a step sent straight: has the value followed the lens, and what was a value unit
   worth?  Returns marks: 4 = trust lost.
   Version 8 took a value that had risen for a step the wrong way, took the step back and left the camera alone; on the
   camera that was wrong three times out of three (a hand coming into the frame: the first value was too small, the
   next the real one; the searches that followed found the focus where the phase data had said, 2 .. 11 s later).  Now a
   value that has not fallen is a failure that only makes the next step wait for two results; two failures in a row,
   or large steps to, fro and to again, lose the trust. */
static u32 judge_step(struct state *s, const struct phase *p, s32 here)
{
    s32 d = here - s->servo_position;
    u32 moved = (u32)(d < 0 ? -d : d), worth = 0;

    s->servo_check = 0;
    if (s->k4 & 2) {                                            /* version 20, 4K: does the value follow the lens at all? (21: before the end of the travel) */
        u32 share4 = s->k4 & 8 ? SHARE_R4K : (s->servo_direction ? SHARE_FAR_4K : SHARE_4K);     /* (version 30: the repacked rows' own share; 26 .. 29 the FHD ones) */
        u32 worth4 = moved * 256 / share4, seen = s->servo_seen, now = p->median, pd = p->direction;
        u32 change;
        if (s->k4 & 8) { s32 m = r4_avg(s, R4_JUDGE_N); now = r4_mag(m); pd = m < 0; if (s->r4pre) seen = r4_mag(s->r4pre); }   /* (version 32, repacked rows: the means of
                                                                   R4_JUDGE_N results before and after the step, not one raw result each: with a scatter of 37 single results
                                                                   took live data for dead, sent the lens back and let the camera's search through) */
        change = pd != s->servo_direction ? seen + now : seen > now ? seen - now : now - seen;
        u32 q = s->k4 & 8 ? R4_DEAD_Q : 4;   /* (version 33, repacked rows: "did not follow" below 1 / R4_DEAD_Q of the step's worth, on the means) */
        if ((s->k4 & 8) && s->r4probe) {    /* (version 34: the probe back: did the reading move with it by its worth / R4_PROBE_Q?  No: dead, the lens back to where
                                               the soft verdict's steps began, the search let through; yes: live, the rows go on) */
            s32 dv = (pd ? -(s32)now : (s32)now) - s->r4pre;
            if (s->servo_direction) dv = -dv;                  /* (a step far: the reading, nearer +, rises by its worth where the data lives; dv < 0 then) */
            s->r4probe = 0; s->r4soft = 0; s->dead_misses = 0;
            if (moved < DEAD_FROM || dv >= 0 || (u32)-dv * R4_PROBE_Q < worth4) r4_dead(s, s->r4from, 0);   /* (a probe the lens did not take shows nothing: dead too) */
            return 0;
        }
        if (moved * 2 < s->servo_units ? change * q < s->servo_units * 256 / share4
                                       : moved >= DEAD_FROM && change * q < worth4) {
            if (!s->dead_misses) s->dead_from = s->servo_position;
            u32 soft = (s->k4 & 8) && R4_SOFT && s->r4soft && s->ticks - s->r4soft <= T(R4_SOFT_FOR_60);
            if (++s->dead_misses >= (soft ? 1u : 2u)) {     /* (version 34: within R4_SOFT_FOR_60 of a soft verdict one more miss sends the probe) */
                if ((s->k4 & 8) && R4_SOFT) {
                    if (!soft) {                                /* (version 34: soft: hold, the history anew; no dead, no step back) */
                        s->r4soft = s->ticks; s->r4from = s->dead_from; s->r4_softs++; if (!s->r4_soft_tick) s->r4_soft_tick = s->ticks;
                        s->dead_misses = 0; s->r4hold = s->ticks + T(R4_SOFT_HOLD_60); s->r4n = 0; s->r4rest = 0; s->r4tt = 0;
                        return 0;
                    }
                    if (R4_PROBE_FROM) s->dead_from = s->r4from;
                    if (s->tw_untrusted) { r4_dead(s, here, pd ? -(s32)now : (s32)now); return 0; }   /* (version 36: after a take-over no probe back to the take-over place:
                                                                   dead at once, the search let through from where the lens is) */
                    {
                        s32 bd = s->dead_from - here;
                        if ((bd < 0 ? -bd : bd) < (s32)DEAD_UNITS) { r4_dead(s, s->r4from, pd ? -(s32)now : (s32)now); return 0; }   /* (records review M1: a probe too short to
                                                                   judge: dead, never dropped) */
                    }
                    s->dead_misses = 0; s->dead_back = 1; s->r4probe = 1; s->r4_probes++;    /* (the step back is the probe, judged below in standby) */
                    return 0;
                }
                s->dead = 1; s->deads++; s->dead_misses = 0; s->dead_back = !s->tw_untrusted; s->dead_value = s->k4 & 8 ? r4_avg(s, s->r4n < R4_WAKE_N ? s->r4n : R4_WAKE_N) : pd ? -(s32)now : (s32)now; s->gap_marks |= 32;
                return 0;
            }
        } else if (moved >= DEAD_FROM) s->dead_misses = 0;    /* (version 34: a soft verdict stands R4_SOFT_FOR_60 frames whatever single steps show: on noisy dead data a mean of 2
                                                                   followed by chance and the lens walked off) */
    }
    if (moved * 2 < s->servo_units) {                          /* the lens went less than half way (the end of its range): nothing to say about
                                                                   the phase data; after STUCK such steps in a row, no step straight for a while */
        if (++s->stuck >= STUCK) { s->stuck = 0; s->direct_block = DIRECT_BLOCK; }
        return 0;
    }
    s->stuck = 0;
    if (moved < JUDGE_FROM) { s->step_fell = 1; return 0; }    /* (a small step is within what a moving subject does meanwhile) */
    if (p->direction == s->servo_direction) {
        if (p->median < s->servo_seen) worth = moved * 256 / (s->servo_seen - p->median);   /* (against the value as it read when the step was sent) */
        s->step_fell = worth && worth <= FELL_Q8;
        if (p->median >= s->servo_seen + 2 * moved) {           /* risen by two units per lens unit: as a step the wrong way would make it */
            if (++s->wrong >= WRONG) { s->wrong = 0; s->misses = 0; lose_trust(s); s->distrust_standby = 1; return 4; }
        } else s->wrong = 0;
        if (!worth || worth > 512) {                            /* not fallen by half a unit per lens unit: the subject goes on moving, or the value is no use */
            if (p->median < STRONG_FROM) s->misses = 0;         /* (a small value that stays is a subject followed at its own pace: that is what the steps are for) */
            else if (++s->misses >= NOFALL) { s->misses = 0; s->direct_block = DIRECT_BLOCK; }
            return 0;
        }
    } else {                                                    /* the focus is behind the lens now: passed, or the subject is another */
        worth = moved * 256 / (s->servo_seen + p->median);
        s->step_fell = p->median < FOLLOW_FROM || p->median * 2 <= s->servo_seen;
        s->wrong = 0;
        if (p->median >= 2 * FOLLOW_FROM && p->median * 4 >= s->servo_seen * 3) {      /* as far out as before, on the other side: Sony takes a lens that does not
                                                                                          go one way for a sign that the phase data is no use */
            if (s->big_flips && s->ticks - s->big_flip_tick > FLIP_FRAMES) s->big_flips = 0;
            s->big_flip_tick = s->ticks;
            if (++s->big_flips >= FLIPS) { s->big_flips = 0; lose_trust(s); s->distrust_standby = 1; return 4; }
        }
    }
    s->misses = 0;
    if (s->step_fell) s->penalty = 0;
    if (worth) {
        if (worth < 40) worth = 40;
        if (worth > 200) worth = 200;
        s->ratio[s->ratios % 3] = worth; s->ratios++;
    }
    return 0;
}

/* Standby, the lens at rest, a follow row: the lens goes straight there.  Returns the lens units sent (0: none; version 30: why in s->why). */
#define WHY(g) (s->why = (g), 0u)
static u32 follow(const struct ctx *c, struct state *s, u8 *object, const struct phase *p, s32 here, u32 *sized_by)
{
    u8 *w = rdp(object, 0x15c8);
    u32 v, units, direction, going;

    *sized_by = 0; s->why = TG_NO_ROW;
    if (!w || s->distrust || s->direct_dead || s->direct_block || s->moving || s->ticks < s->fresh_from || s->idle <= SERVO_WAIT || object[0x85cb])
        return WHY(!w ? TG_OTHER : s->distrust ? TG_DISTRUST : s->direct_dead || s->direct_block ? TG_BLOCKED : s->moving || s->ticks < s->fresh_from ? TG_SETTLING : TG_WAIT);   /* (+ 0x85CB: a search has been asked for) */
    if ((s->k4 & 8) && s->servo_check && s->r4n < R4_JUDGE_N) return WHY(TG_SETTLING);
    if ((s->k4 & 8) && s->r4hold && (s32)(s->r4hold - s->ticks) > 0) { if (s->result_tick == s->ticks) r4why(s, R4W_HELD); return WHY(TG_SETTLING); }   /* (version 34: a soft verdict's hold) */   /* (version 33, repacked rows: a step waits for the judgement of the one before, on the means of R4_JUDGE_N results) */
    if (!(s->k4 & 8) && (!s->frun || s->ticks - s->f_tick > RECENT) && s->wrun >= WEAK_AGREE && s->ticks - s->w_tick <= RECENT && s->ticks - s->w_first >= FAR_HOLD
        && !s->weak_block && s->weak_steps < WEAK_STEPS) {      /* no row from three areas, but one or two keep saying the same */
        direction = s->wrun_direction;
        v = s->w_last < s->w_before ? s->w_last : s->w_before;
        units = units_for(s, v, direction, 0) * 3 / 4;             /* (Canon's second grade of reliability goes 0.7 .. 0.8 of the way) */
        if (units > FAST_MAX) units = FAST_MAX;
        if (s->servo_tick && direction != s->servo_direction && s->ticks - s->servo_tick < LOCK_S) return WHY(TG_LOCK);
        if (s->weak_steps && direction != s->servo_direction) { s->weak_block = 1; return WHY(TG_OTHER); }     /* there and back on such data: the camera's turn */
        if (!send(c, s, object, w, units, direction, here, 0)) return WHY(TG_REFUSED);
        s->servo_check = 0; s->servo_v = v; s->servo_seen = v; s->servo_units = units; s->servo_direction = direction; s->servo_tick = s->ticks; s->servo_position = here;
        s->step_fell = 0; s->misses = 0; s->weak_steps++; s->servos++;
        s->usable_tick = s->ticks;                              /* (the camera's own search waits for what the areas say at the new place) */
        *sized_by = v;
        return units;
    }
    if (!s->frun || s->ticks - s->f_tick > RECENT) {            /* no row: the lens at rest, and the mean of the last results still to one side? */
        u32 off = (u32)(s->mean < 0 ? -s->mean : s->mean) / 16;
        if (LADDER(s) && s->r4rest && !s->frun && !s->calm && s->ticks - s->result_tick <= RECENT) {      /* version 31: the rest trim, always allowed */
            off = r4_mag(s->r4rest); direction = s->r4rest < 0;
            units = units_for(s, off, direction, 0);
            if (!units) return WHY(TG_SMALL);
            if (!FR_ROW(s) && s->servo_tick && direction != s->servo_direction && s->ticks - s->servo_tick < LOCK_L) return WHY(TG_LOCK);   /* (version 36, the FHD rest rule: the one fine trim of the FHD rows is not held back) */
            if (s->servo_tick && direction != s->servo_direction && s->ticks - s->servo_tick <= T(120u)) { if (++s->flips >= 2) { s->flips = 0; s->calm = CALM; } } else s->flips = 0;
            s->r4k = R4_LADDER ? R4K_L : R4K_REST;
            if (!send(c, s, object, w, units, direction, here, 1)) return WHY(TG_REFUSED);
            if (FR_ROW(s)) s->r4lasttick = s->ticks;        /* (version 36, the FHD rest rule: the last step was a fine trim: it does not hold a step back the other way) */
            s->servo_direction = direction; s->servo_tick = s->ticks; s->servo_check = 0; s->mean_n = 0; s->servos++;
            *sized_by = off;
            return units;
        }
        if (s->frun || s->calm || s->mean_n < TRIM_RESULTS || off < TRIM_FROM || s->ticks - s->result_tick > RECENT || LADDER(s)) return WHY(TG_NO_ROW);   /* (version 31: not in the repacked rows: the rest trim above) */
        direction = s->mean < 0;
        units = units_for(s, off, direction, 0);
        if (!units || (!s->direct_ok && !NO_FALLBACK)) return WHY(TG_SMALL);           /* (the first step straight of a recording is one that shows whether the lens takes it; version 16:
                                                                               the small step for the mean may be the first, values below FOLLOW_FROM are left to it) */
        if (s->servo_tick && direction != s->servo_direction && s->ticks - s->servo_tick < LOCK_L) return WHY(TG_LOCK);
        if (s->servo_tick && direction != s->servo_direction && s->ticks - s->servo_tick <= T(120u)) { if (++s->flips >= 2) { s->flips = 0; s->calm = CALM; } } else s->flips = 0;
        if (!send(c, s, object, w, units, direction, here, 1)) return WHY(TG_REFUSED);
        s->servo_direction = direction; s->servo_tick = s->ticks; s->servo_check = 0; s->mean_n = 0; s->servos++;
        *sized_by = off;
        return units;
    }
    direction = s->frun_direction;
    v = s->frun < AGREE ? s->f_last : s->f_last > s->f_before * 2 ? s->f_before * 2 : s->f_last;      /* (up to version 11: at most 1.5 x the one before, which
                                                                                                          sized 10 of 91 steps by less than the value read, a subject
                                                                                                          still coming in, and they covered less of the way) */
    /* going on: a step that way was sent just before, the value fell for it as it should, and is not far above what it
       was then (the same approach, or the same subject moving); anything else is a subject of its own and needs its own
       row, and the hold if it is far.  (Camera, version 8: a far value of 395, 78 units sent, the next value 280 instead of
       100 or less, 55 more units sent on that one result, and the lens was 65 units past the focus.) */
    going = !LADDER(s) && s->servo_tick && s->servo_direction == direction && s->ticks - s->servo_tick <= EPISODE && v <= s->servo_v * 3 / 2 && s->step_fell;   /* (version 31: not in the repacked rows) */
    if (going && v > s->servo_v) v = s->servo_v;               /* never more than before that step */
    if (p->valid && p->n && (LADDER(s) && p->n >= AREAS ? s->r4d : p->direction) == direction && (LADDER(s) && p->n >= AREAS ? s->r4v : p->median) < v)
        v = LADDER(s) && p->n >= AREAS ? s->r4v : p->median;     /* a later result, from fewer areas (version 31: the repacked rows' value) */
    if (s->frun < AGREE && !(going && v >= FOLLOW_FROM && s->f_tick >= s->fresh_from)) return WHY(TG_SHORT);       /* (going on, one result of FOLLOW_FROM is enough) */
    /* only on the newest result: the row's last one must be the one standing now.  (Camera, version 12: 111 units on a row from the end of
       a search while the result standing came from one area; 87 units while no area was valid any more.) */
    if (s->f_tick != s->result_tick || !p->valid || p->n < AREAS || (LADDER(s) ? s->r4d : p->direction) != direction) return WHY(TG_NOT_NEWEST);
    /* Canon: after a step, none back the other way for a while: 0.3 s where the defocus is large, 1 s where it is small */
    if (s->servo_tick && !(FR_ROW(s) && s->servo_tick == s->r4lasttick) && direction != s->servo_direction && s->ticks - s->servo_tick < (v >= LOCK_BIG ? LOCK_S : LOCK_L)) return WHY(TG_LOCK);   /* (version 36, the FHD rest rule: not after a fine trim) */
    if (v < (going ? FINE_FROM : s->calm ? CALM_FROM : FOLLOW_FROM)) return WHY(TG_BELOW);
    if (direction == 1 && v >= STRONG_FROM && !going && s->ticks - s->far_since < FAR_HOLD) return WHY(TG_FAR_HOLD);   /* a far subject: not at once (version 17: FAR_HOLD one result) */
    units = units_for(s, v, direction, p->valid && p->agree && p->direction == direction) * GAIN_Q8 >> 8;
    if (units > FAST_MAX) units = FAST_MAX;
    if (STEP_CAP && units > STEP_CAP) units = STEP_CAP;
    if (!units || (units < DEAD_UNITS && !s->direct_ok)) return WHY(TG_SMALL);
    if (units < FAST_MIN && s->servo_tick && direction != s->servo_direction && s->ticks - s->servo_tick <= T(60u)) {
        if (++s->flips >= 2) { s->flips = 0; s->calm = CALM; }     /* to, fro and to again in small steps: the data is too rough here */
    } else s->flips = 0;
    if (!going && (!s->servo_tick || s->ticks - s->servo_tick > EPISODE)) { s->misses = 0; s->wrong = 0; }      /* a new way: failures count within one */
    s->r4k = s->r4cand;                     /* (version 31: A, B or T) */
    s->r4pre = (s->k4 & 8) && s->r4n >= R4_JUDGE_N ? r4_avg(s, R4_JUDGE_N) : 0;     /* (version 32: for judge_step; 0: fewer, the value it was sized by) */
    if (!send(c, s, object, w, units, direction, here, 0)) return WHY(TG_REFUSED);
    s->r4tt = s->ticks; s->r4td = direction;      /* (version 31: the last step of A, B or T, for T; set in every row, read in the repacked ones) */
    s->servo_seen = p->valid && p->n >= AREAS && p->direction == direction && p->median > v ? p->median : v;
    s->servo_check = 1; s->servo_v = v; s->servo_units = units; s->servo_direction = direction; s->servo_tick = s->ticks; s->servo_position = here;
    s->step_fell = units < JUDGE_FROM;      /* (a larger step has to show it) */
    s->servos++;
    if (units >= PROBE_FROM && s->lps < PROBES && !s->lp_on) {             /* followed frame by frame, for the file */
        struct lagprobe *q = &s->lp[s->lps++];
        q->tick = s->ticks; q->units = (u16)units; q->by = (u16)v; q->direction = (u8)direction;
        s->lp_on = s->lps; s->lp_tick = s->ticks;
    }
    *sized_by = v;
    return units;
}

/* The camera's own decision is about to ask for a new search: may it? */
static u32 may_search(const struct ctx *c, struct state *s, const u8 *object)
{
    u32 direct, blind;

    if (s && s->magic == MAGIC) s->tw_let = TWC_LET;           /* (version 36: why a search is let through, for the class of the next search) */
    if (s && s->magic == MAGIC && s->tw_debt && object && object[0x6548] && s->frames) {      /* version 36, the debt: one camera search, left alone */
        s->tw_let = TWC_LEAVE; tl_set(s, 0x600u, 0x600u);
        return 1;
    }
    if (s && s->magic == MAGIC && (s->k4 & 2) && (c->flags & 16) && object && object[0x6548] && s->frames && !s->direct_dead) {
        /* version 30, the 4K trial (every row with the phase bit): refused while the phase data is usable, as version 29 (NO_FALLBACK); let through,
           as the stock 4K row, when no result that is not empty has come for BLIND4K (the path dead), or the data is taken for dead (judge_step).  Version 29 refused here whatever
           the data, and the lens stood where the camera's opening search had left it (Q121: AF-B, AF-6 without any usable result, 54 .. 122 refusals) */
        if (s->dead || blind4k(s)) {
            if (s->dead) s->dead_lets++; else s->blind_lets++;
            s->tw_let = s->dead ? TWC_DEAD : TWC_BLIND;
            tl_set(s, 0x600u, 0x200u);
            return 1;
        }
        if ((s->k4 & 8) && !s->moving && s->ticks - s->r4cap_tick > T(R4_FEW_60) && s->ticks - s->r4few_let > (s->r4fwait ? s->r4fwait : T(R4_FEW_60))
            && s->weak_seen && s->ticks - s->weak_seen <= RECENT && s->r4fn >= 8) {      /* (version 34: one or two areas out of focus, no usable history for R4_FEW_60) */
            s32 sum = 0; u32 i, pos = 0, neg = 0;
            for (i = 0; i < 8; i++) { sum += s->r4fx[i]; if (s->r4fx[i] >= (s32)(FOLLOW_FROM / 2)) pos++; else if (s->r4fx[i] <= -(s32)(FOLLOW_FROM / 2)) neg++; }   /* (each of them half FOLLOW_FROM or more the same way) */
            if ((pos == 8 || neg == 8) && r4_mag(sum / 8) >= FOLLOW_FROM) {      /* (delta review M2: the mean of the last 8, all one way: one noisy value let 12 .. 21 searches a minute through in focus) */
                s->r4fwait = s->r4fwait ? (s->r4fwait * 2 > T(R4_FEW_60) * 8 ? T(R4_FEW_60) * 8 : s->r4fwait * 2) : T(R4_FEW_60) * 2;
                s->r4few_let = s->ticks; s->r4_few_lets++; s->r4fn = 0; tl_set(s, 0x600u, 0x200u); s->tw_let = TWC_FEW;
                return 1;
            }
        }
        s->vetoes++; s->veto_now = 1; tl_set(s, 0x600u, 0x400u);
        return 0;
    }
    if (!s || s->magic != MAGIC || !((flags_of(c, s) | ((s->dead || ((s->k4 & 6) == 2 && !zaf_fresh(c))) ? c->flags & 16 : 0)) & 16) || !object || !object[0x6548] || !s->frames) return 1;
                                                               /* (version 23: nor does the 4K trial with the ZAF's input old) */
                                                               /* (version 21: 4K data taken for dead does not let the camera's search through) */
    if (!NO_FALLBACK && s->ticks > STALL_TICKS && s->result_tick < STALL_RESULT) return 1;   /* no phase data in this recording: the camera's own search
                                                               (version 21: not with NO_FALLBACK, in FHD and the 4K trial; plain 4K is the camera's anyway) */
    if (NO_FALLBACK && !s->direct_dead) {                      /* version 16: the phase pipeline runs, so the module alone moves the lens.  (A lens that has
                                                                  taken no step straight in this recording, direct_dead: the module cannot move it at all, and
                                                                  the rules of version 15 below decide) */
        s->vetoes++; s->veto_now = 1;
        return 0;
    }
    if (s->distrust || s->veto_off) return 1;
    direct = !s->direct_dead && !s->direct_block;
    /* Version 14: how long the phase data may stay away before the camera searches by itself.  The last result that counted
       (three areas, or any area reading "in focus") said "in focus", and it came after the last search let through for want
       of data had ended: BLIND_IN_FOCUS frames; else (it said "out of focus", or a step on one or two areas came after it, or
       there has been none since that search) BLIND, as before.  On the camera (version 13, 17 recordings, standby records 8
       frames apart) the data went away for more than 0.4 s and up to 1.6 s 26 times and came back by itself; the four searches
       let through for want of it all followed "in focus" (13, 43, 16, 16), and three of them came back to where they began (3,
       12, 1 units) after 2.4, 1.4 and 7.2 s.  Fujifilm goes to contrast after a few low-reliability results in a row (about
       2 .. 3 s); libcamera holds the lens while the data is gone and does not search for that alone.  Until the wait is over the frames are taken as those with data saying "in
       focus" are (below: refused for VETO_CAP frames at most), so the camera is let through in the end in every state; for that
       the refusal "waiting out the penalty" takes the same wait for the "in focus" result (with BLIND there, one area reading
       "in focus" every 31 .. 120 frames would refuse for ever).  With BLIND both are what they were.  The penalty after such a
       search that ended with still none (blind_penalty) comes on top as before. */
    blind = s->quiet_tick >= s->usable_tick && s->quiet_tick > s->blind_from ? BLIND_IN_FOCUS : BLIND;
    if (!s->moving && s->ticks >= s->fresh_from
        && !(direct && s->servo_tick && s->ticks - s->servo_tick < LOCK_L && s->u_median < LOCK_BIG && s->ticks - s->usable_tick <= BLIND)) {
                                                               /* (a step under way, or just over: wait for what the phase data says; and no search for the
                                                                  small defocus the module itself is leaving alone for a second after a step) */
        if (s->ticks - (s->usable_tick > s->blind_from ? s->usable_tick : s->blind_from) > blind + s->blind_penalty && s->ticks - s->quiet_tick > blind   /* no usable phase data for a while (since the last such search ended), none that reads "in focus" from
                                                                                                          any area (and no row from one or two areas on its way to a step) */
            && !(s->wrun >= 2 && s->ticks - s->w_tick <= RECENT && !s->weak_block && s->weak_steps < WEAK_STEPS)) {
            s->blind_search = 1; s->blind_tick = s->ticks;
            return 1;
        }
        if (s->ticks - s->usable_tick > BLIND && s->ticks - s->quiet_tick > blind) { s->vetoes++; s->veto_now = 1; return 0; }     /* (waiting out the penalty) */
        if (direct ? s->out_since && s->ticks - s->out_since > OUT_LIMIT       /* out of focus by it, and no step has come of it */
                   : s->u_median >= QUIET_BELOW) return 1;                     /* out of focus by it, and no step straight to be had */
        /* in focus by it, or a step straight will see to it: refused, but not for ever */
        if (!s->veto_since || s->ticks - s->veto_last > VETO_GAP) s->veto_since = s->ticks;
        s->veto_last = s->ticks;
        if (s->ticks - s->veto_since > (s->veto_cap ? s->veto_cap : VETO_CAP)) {
            s->veto_since = 0; s->probe = 1;
            return 1;
        }
    }
    s->vetoes++; s->veto_now = 1;
    return 0;
}

/* Ask for a new search the way the camera's own decision (0x53614ec4) does, under its conditions.  Returns marks:
   32 = asked, 64 = not possible now. */
static u32 request(const struct ctx *c, struct state *s, u8 *object, s32 here)
{
    u8 *hi = object + 0x10000, *parent = rdp(object, 0x48), *lens_object = rdp(object, 0x50);
    u32 marks = 64;

    if (NO_FALLBACK && !s->direct_dead) { s->idle_block = RESTART_RETRY; return marks; }   /* version 16: no search asked for either (see may_search) */

    if (parent && lens_object && object[0x85ca] && !object[0x85cb] && !object[0x85cc] && !object[0x85e5] && !object[0x85c9] && !hi[0xce4]
        && c->lens_state(lens_object, 0) != 1) {
        u32 r = c->restart(parent, 2, 2, 0);
        object[0x85cb] = (u8)r;
        if (r) { hi[0xcb0] = 1; s->restarts++; s->restart_pending = 1; s->restart_position = here; marks = 32; }
    }
    s->idle_block = RESTART_RETRY;
    return marks;
}

/* Version 19, camera with 18 (M121, 2026-11-28): a hand before the lens and taken away, the lens left near (74, 95) and the background
   at -52 .. -55; then for 1.7 and 5.2 s no area reliable, the result not even renewed, now and then one or two areas saying "far"
   300 .. 470, and nothing moved the lens (no fall-back any more).  The defocus is too large for the phase data there.  So: no usable
   result for BACK_SOON frames when the last ones said "far" (three areas out of focus that way, or one or two areas from WEAK_FROM on
   after it), or for BACK_LATE frames whatever they said, and the lens BACK_FROM units and more nearer than the background's place:
   one step straight there, at full speed, once until a usable result has come again. */
static u32 back_wait(const struct state *s, u32 n)
{
    u32 v = n * (s->back_mult ? s->back_mult : 1);
    return v > BACKOFF_MAX ? BACKOFF_MAX : v;
}

static u32 reacquire(const struct ctx *c, struct state *s, u8 *object, s32 here)
{
    u8 *w = rdp(object, 0x15c8);
    u32 since, gone, units, direction, late = 0;

    if (!REACQUIRE || (s->k4 & 8) || !w || s->moving || s->ticks < s->fresh_from || s->direct_dead || s->direct_block || s->distrust || object[0x85cb]) return 0;
    if (s->back_tick > s->usable_tick) {                          /* version 20: a way sent, and no usable result since: on, SWEEP_UNITS at a time */
        s32 d = here - s->sweep_from;
        u32 moved = (u32)(d < 0 ? -d : d);
        if (!s->sweep || s->quiet_tick > s->back_tick) return 0;    /* (an area read "in focus": wait) */
        if (s->sp_prev > s->sweep_tick && s->ticks - s->sp_prev <= SP_GAP) {     /* one or two areas say where again: as SPORADIC, by their value */
            units = units_for(s, s->sp_value < s->sp_prev_value ? s->sp_value : s->sp_prev_value, s->sp_dir, 0) * 3 / 4;
            if (units > SWEEP_UNITS) units = SWEEP_UNITS;
            if (!units || !send(c, s, object, w, units, s->sp_dir, here, 0)) return 0;
            s->sweep_dir = s->sp_dir; s->sweep_ends = 0; s->sweep_from = here; s->sweep_units = units; s->sweeps++; s->sweep++; s->sweep_tick = s->ticks;
            s->back_tick = s->ticks; s->servo_tick = s->ticks; s->servo_direction = s->sp_dir; s->servo_check = 0; s->servos++; s->sp_tick = 0; s->sp_prev = 0;
            s->gap_marks |= 8;          /* (version 29: a sweep step, sized by one or two areas; 21 .. 28 marked it 4) */
            return units;
        }
        if (s->weak_seen >= s->fresh_from) return 0;               /* (one or two areas read something there: theirs, not a blind step) */
        if (s->ticks < s->fresh_from + GONE) return 0;               /* (version 22: the data gone GONE with the lens standing, not one result; N121 at 60: a sweep step 0.15 s after a way, the data back 0.2 s later saying far 455) */
        if (moved * 4 < s->sweep_units * 3) { s->sweep_ends |= 1u << s->sweep_dir; s->sweep_dir ^= 1; }    /* (the last step stopped short: an end of the travel) */
        if (s->sweep_ends == 3 || s->sweep > SWEEP_MAX) {          /* version 21: still nothing: back where the sweep set out from, and stay */
            d = s->sweep_origin - here; s->sweep = 0;
            units = (u32)(d < 0 ? -d : d);
            if (units < DEAD_UNITS || !send(c, s, object, w, units, d < 0, here, 0)) return 0;
            s->returns++; s->back_tick = s->ticks; s->servo_tick = s->ticks; s->servo_direction = d < 0; s->servo_check = 0; s->servos++; s->gap_marks |= 16;
            return units;
        }
        if (!send(c, s, object, w, SWEEP_UNITS, s->sweep_dir, here, 0)) return 0;
        s->sweep_from = here; s->sweep_units = SWEEP_UNITS; s->sweeps++; s->sweep++; s->sweep_tick = s->ticks;
        s->back_tick = s->ticks; s->servo_tick = s->ticks; s->servo_direction = s->sweep_dir; s->servo_check = 0; s->servos++; s->gap_marks |= 8;
        return SWEEP_UNITS;
    }
    since = s->usable_tick > s->quiet_tick ? s->usable_tick : s->quiet_tick;
    if (s->fresh_from > since) since = s->fresh_from;            /* (version 20: gone with the lens standing) */
    gone = s->ticks - since;
    if (SPORADIC && gone > back_wait(s, s->u_median < FOLLOW_FROM ? BACK_SOON : GONE) && !s->weak_steps && s->sp_prev && s->ticks - s->sp_prev <= SP_GAP && !(s->u_median >= FOLLOW_FROM && s->u_dir != s->sp_dir)
        && (s->u_median >= FOLLOW_FROM || (s->sp_tick - s->sp_prev >= SP_FOCUS_GAP && s->sp_value >= STRONG_FROM && s->sp_prev_value >= STRONG_FROM))) direction = s->sp_dir;
    else if (s->home_tick && gone > back_wait(s, s->far_ev ? BACK_SOON : BACK_LATE) && here - s->home >= (s32)BACK_FROM) { direction = 1; late = !s->far_ev; }
    else return 0;
    if (direction == 1 && s->home_tick && here - s->home >= (s32)BACK_FROM) {
        units = (u32)(here - s->home);
        units = units > BACKLASH + 1 ? units - BACKLASH : units;
        if (units > BACK_MAX) units = BACK_MAX;
    } else if (s->sp_prev && direction == s->sp_dir) {            /* (one or two areas: three quarters of the way their value says, as follow's row of them; at most SWEEP_UNITS) */
        units = units_for(s, s->sp_value < s->sp_prev_value ? s->sp_value : s->sp_prev_value, direction, 0) * 3 / 4;
        if (units > SWEEP_UNITS) units = SWEEP_UNITS;
    } else units = SWEEP_UNITS;
    if (!units || !send(c, s, object, w, units, direction, here, 0)) return 0;
    s->back_tick = s->ticks; s->servo_tick = s->ticks; s->servo_direction = direction; s->servo_check = 0; s->servos++;
    if (late) { s->lates++; s->gap_marks |= 2; } else if (!(direction == 1 && s->far_ev && s->home_tick)) { s->sporadics++; s->gap_marks |= 4; } else { s->backs++; s->gap_marks |= 1; }   /* (version 22: a way by one or two areas to the background counts as theirs) */
    s->sweep = !late && s->back_mult < 2; s->sweep_dir = direction;   /* (version 21: a sweep in the first round only; the later rounds of one gap go back and wait) */
    s->sweep_dir = direction; s->sweep_ends = 0; s->sweep_from = here; s->sweep_units = units; s->sp_tick = 0; s->sp_prev = 0; s->sweep_tick = s->ticks;
    s->sweep_origin = s->home_tick ? s->home : here; s->rehome = 1;
    s->back_mult = s->back_mult ? (s->back_mult * 2 > 64 ? 64 : s->back_mult * 2) : 2;       /* (the next round waits twice as long, BACKOFF_MAX at most) */
    return units;
}

/* Version 36, the take-over.  All of its state anew (the recording ended, and the first focusing frame of a recording). */
static void tw_clear(struct state *s)
{
    u32 i;
    s->tw_n = 0; s->tw_fallback_tick = 0; s->tw_debt_tick = 0; s->tw_focus_tick = 0; s->tw_asks = 0; s->tw_nsrch = 0;
    for (i = 0; i < TW_LOG; i++) { u32 *z = (u32 *)&s->tw[i], k = sizeof(struct twrite) / 4; while (k--) *z++ = 0; }
    for (i = 0; i < TW_SRCH; i++) { u32 *z = (u32 *)&s->ts[i], k = sizeof(struct tsrch) / 4; while (k--) *z++ = 0; }
    s->ch_n = 0; s->tk = 0; s->tw_armed = 0; s->tw_scls = 0; s->tw_insrch = 0; s->tw_wrote = 0; s->tw_calls = 0; s->tw_later = 0; s->tw_off = 0;
    s->tw_untrusted = 0; s->tw_wtick = 0; s->tw_debt = 0; s->tw_ask_tick = 0; s->tw_let = 0; s->tw_let_tick = 0; s->r4trims = 0;
}
/* the lens units a value says, by the module's own shares (as units_for, without the lens's 3 units) */
static u32 tw_units(const struct state *s, u32 v, u32 far)
{
    if (s->k4 & 8) return v * SHARE_R4K >> 8;
    if (far) return v * SHARE_FAR_AGREE >> 8;
    return v <= SMALL_TO ? v * SHARE_SMALL >> 8 : (SMALL_TO * SHARE_SMALL + (v - SMALL_TO) * SHARE) >> 8;
}
/* a focusing frame, after tick(): this frame's result into the chain; s->tw_armed when the newest TW_K agree and say clearly out of focus */
static void tw_feed(struct state *s, const struct phase *p)
{
    u32 i, j, u, lag, mean, tol, a[TW_K];
    s32 lo, hi, tg;

    if (s->tk == TK_NONE || s->tk == TK_EMPTY) return;      /* (no new block; in the repacked rows an empty result is no result) */
    if (s->ch_n && s->ticks - s->ch_tick[s->ch_n - 1] > RUN_GAP) s->ch_n = 0;
    if (s->tk != TK_USABLE || s->result_tick <= 1 || !p->valid || p->n < AREAS || p->empty) { s->ch_n = 0; s->tw_armed = 0; return; }   /* (the result standing at frame 1 is stale) */
    lag = s->k4 & 8 ? T(TW_LAG_R4_60) : T(TW_LAG_FHD_60);
    u = tw_units(s, p->median, p->direction);
    tg = s->position[(s->ticks - lag) & 31] + (p->direction ? -(s32)u : (s32)u);     /* (far: the lens's own units go down) */
    if (s->ch_n == TW_K) {
        for (i = 1; i < TW_K; i++) { s->ch_tick[i - 1] = s->ch_tick[i]; s->ch_u[i - 1] = s->ch_u[i]; s->ch_tg[i - 1] = s->ch_tg[i]; s->ch_v[i - 1] = s->ch_v[i]; }
        s->ch_n--;
    }
    s->ch_tick[s->ch_n] = s->ticks; s->ch_u[s->ch_n] = u; s->ch_tg[s->ch_n] = tg; s->ch_v[s->ch_n] = p->direction ? -(s32)p->median : (s32)p->median; s->ch_n++;
    s->tw_armed = 0;
    if (s->ch_n < TW_K) return;
    lo = hi = s->ch_tg[0]; mean = 0;
    for (i = 0; i < TW_K; i++) {
        if (s->ch_tg[i] < lo) lo = s->ch_tg[i];
        if (s->ch_tg[i] > hi) hi = s->ch_tg[i];
        mean += s->ch_u[i]; a[i] = r4_mag(s->ch_v[i]);
    }
    mean /= TW_K; tol = mean * TW_TOL_Q8 >> 8;
    if (tol < (u32)TW_TOL) tol = TW_TOL;
    for (i = 1; i < TW_K; i++) for (j = i; j > 0 && a[j - 1] > a[j]; j--) { u = a[j]; a[j] = a[j - 1]; a[j - 1] = u; }
    s->tw_armed = (u32)(hi - lo) <= tol && (a[TW_K / 2 - 1] + a[TW_K / 2]) / 2 >= TW_FROM;     /* (the guard: data reading "in focus" is left to the camera's search) */
}
/* the decision's own request for a search (0x5360A4F0 (P, 2, 2, 0), as 0x53615130), under the decision's own conditions but the monitor's counters */
static void tw_ask(const struct ctx *c, struct state *s, u8 *object)
{
    u8 *hi = object + 0x10000, *parent = rdp(object, 0x48), *lens_object = rdp(object, 0x50);
    s->tw_ask_tick = s->ticks;
    if (parent && lens_object && !object[0x85cb] && !object[0x85cc] && !object[0x85e5] && !object[0x85c9] && !hi[0xce4] && c->lens_state(lens_object, 0) != 1) {
        u32 r = c->restart(parent, 2, 2, 0);
        object[0x85cb] = (u8)r;
        if (r) { hi[0xcb0] = 1; s->tw_asks++; }
    }
}

/* A standby frame: the camera's monitor has run and has not started a search. */
static void standby(const struct ctx *c, struct state *s, u8 *object, u32 scene)
{
    struct phase p;
    struct zaf z;
    u8 *holder, *timer, *lens;
    u8 *hi = object + 0x10000;
    u32 now, size, marks = 0, entered, sent = 0, sized_by = 0, back4 = 0;
    s32 here;

    if (s && s->magic == MAGIC && s->holding) {     /* the lens goes back to nobody, as after a search (version 20: first of all, recording or not, every
                                                       mode: a recording that stopped during a step left the lens the movie AF's, and a 4K live view
                                                       after it never gave it back) */
        u8 *ln = rdp(object, 0x4c);
        if (!ln || ((!s->moving || !object[0x6548]) && (rd32(ln, 0x14) != 2 || c->release(ln, 2)))) s->holding = 0;
    }
    if (!s || s->magic != MAGIC || !(flags_of(c, s) & 28) || !object[0x6548] || !s->frames) return;  /* while recording, after the first focusing frame (version 17: for the record alone too) */
    holder = c->timer_holder();
    timer = holder ? rdp(holder, 0xc) : 0;
    lens = rdp(object, 0x4c);
    if (!timer || !lens) return;
    here = c->lens_position(lens);
    read_phase(c, object, &p, (s->k4 & 8) != 0);
    read_zaf(&p, here, &z);
    tick(c, s, &p, here);
    standing(s, &p);
    if ((s->k4 & 8) && s->dead && s->result_tick == s->ticks) r4why(s, R4W_HELD);     /* (version 34: a usable result while the data is taken for dead) */
    if (s->dead && s->result_tick == s->ticks && p.valid && p.n >= AREAS && ((s->k4 & 8) || zaf_fresh(c))) {     /* version 20: dead 4K data counts again once it changes on its own (version 30: repacked rows not by the byte) */
        s32 v = p.direction ? -(s32)p.median : (s32)p.median, dv;
        u32 wake = DEAD_WAKE;
        if (s->k4 & 8) { v = s->r4n >= R4_WAKE_N ? r4_avg(s, R4_WAKE_N) : s->dead_value; if (r4_th(s, R4_WAKE) > wake) wake = r4_th(s, R4_WAKE); }   /* (version 33, repacked rows: the mean of
                                                                   R4_WAKE_N results against R4_WAKE x the factor, not one raw result against 40) */
        dv = v - s->dead_value;
        if (dv > (s32)wake || dv < -(s32)wake) s->dead = 0;
    }
    entered = !s->idle;
    s->idle++;
    if (entered) {
        if (s->restart_pending) {   /* a search this module asked for has ended: did the lens go anywhere? */
            s32 d = here - s->restart_position;
            if (d < 0) d = -d;
            if (d >= RESTART_PROOF) s->idle_penalty = 0;
            else {
                s->idle_penalty = s->idle_penalty * 2 < RESTART_PENALTY ? RESTART_PENALTY : s->idle_penalty * 2;
                if (s->idle_penalty > DISTRUST_MAX) s->idle_penalty = DISTRUST_MAX;
            }
            s->restart_pending = 0;
        }
        s->idle_block = s->idle_penalty > RESTART_WAIT ? s->idle_penalty : RESTART_WAIT;
        s->out_since = 0; s->servo_check = 0; s->veto_since = 0; s->weak_block = 0; s->weak_steps = 0; s->wrun = 0; s->r4probe = 0; s->r4soft = 0; s->r4fn = 0;   /* (version 34: a probe or soft verdict not judged ends; few-area results anew) */
        if (flags_of(c, s) & 16) {     /* the rows begin anew: the results of the search's last frames were taken while the lens moved */
            s->run = 0; s->frun = 0; s->far_on = 0; s->mean_n = 0; s->r4n = 0; s->r4rest = 0; s->r4dn = 0; s->r4fac = 256; s->r4lastdir = 2;   /* (version 32: the scatter begins anew too; the camera moved the lens) */
            if (s->fresh_from < s->ticks + TL(6u)) s->fresh_from = s->ticks + TL(6u);   /* (the lens stopped some frames before the search ended; a result is 3 .. 7 frames behind) */
        }
        if (s->blind_search) {      /* a search let through for want of phase data has ended: with data, or still without? */
            if (s->usable_tick > s->blind_tick) s->blind_penalty = 0;
            else { s->blind_penalty = s->blind_penalty ? s->blind_penalty * 2 : T(120u); if (s->blind_penalty > BLIND_MAX) s->blind_penalty = BLIND_MAX; }
            s->blind_search = 0; s->blind_from = s->ticks;
        }
        if (s->probe == 1) { s->probe = 2; s->probe_tick = s->ticks; s->probe_bad = 0; s->probe_seen = 0; }
        if (s->distrust_standby) { s->distrust = 0; s->distrust_standby = 0; }     /* Sony: the contrast search has had its turn, the phase data counts again */
        if (s->tw_insrch) {         /* version 36: a search has ended: its line in the file; the camera's own search, left alone, ended on its contrast peak */
            u8 *par = rdp(object, 0x48);
            if (s->tw_nsrch && s->tw_nsrch <= TW_SRCH) {
                struct tsrch *e = &s->ts[s->tw_nsrch - 1];
                e->end = s->ticks; e->o85d7 = object[0x85d7]; e->o85dc = object[0x85dc]; e->o1104d = hi[0x104d]; e->p78 = par ? par[0x78] : 0xff;
            }
            if (s->tw_wrote && s->tw_n && s->tw_n <= TW_LOG) s->tw[s->tw_n - 1].calls = sat8(s->tw_calls);
            if (s->tw_scls == TWC_LEAVE || (s->tw_wrote && s->tw_calls > TW_CALLS)) s->tw_untrusted = 0;   /* (review: after a fallback the camera's own search ended it: no debt search after it) */
            s->tw_insrch = 0; s->tw_wrote = 0; s->ch_n = 0; s->tw_armed = 0;
        }
    }
    /* version 36: the lens at rest with the data reading in focus (FHD: two usable results in a row below FOLLOW_FROM; repacked rows: the mean of the newest
       four below IN_AREA): a place known in focus, the debt paid.  No such rest TW_DEBT_60 frames after a write with no step under way, or the lens takes no
       step: the debt, one camera search asked for and let through (may_search), left alone; no more writes in this recording */
    if (s->tk == TK_USABLE && s->result_tick == s->ticks && !s->moving && s->ticks >= s->fresh_from
        && ((s->k4 & 8) ? s->r4n >= 4 && r4_mag(r4_avg(s, 4)) < IN_AREA : s->mean_n >= 2)) {
        if (!s->tw_focus_tick) s->tw_focus_tick = s->ticks;
        s->tw_untrusted = 0; s->tw_debt = 0;
    }
    if (s->tw_untrusted && !s->tw_debt && (s->direct_dead || (!s->moving && s->ticks - s->tw_wtick > T(TW_DEBT_60)
        && (s->ticks - s->tw_wtick > 3 * T(TW_DEBT_60) || !s->sent_tick || s->ticks - s->sent_tick > T(TW_DEBT_60) / 2)))) {   /* (review: not while the module follows a moving subject: 2 s, and 6 s, or no step yet, or none for 1 s) */
        s->tw_debt = 1; s->tw_off = 1;
        if (!s->tw_debt_tick) s->tw_debt_tick = s->ticks;
    }
    if (s->tw_debt && !s->moving && !s->holding && s->ticks - s->tw_ask_tick >= RESTART_RETRY) tw_ask(c, s, object);
    if (s->lp_on) {                 /* the frames after a large step, for the file */
        u32 k = s->ticks - s->lp_tick;
        if (k >= 1 && k <= PROBE_FRAMES) fill_zframe(&s->lp[s->lp_on - 1].f[k - 1], s, &p, &z, here - s->sent_position);
        if (k >= PROBE_FRAMES || s->sent_tick != s->lp_tick) s->lp_on = 0;
    }
    if (s->probe == 2) {            /* a search let through although the phase data said "in focus" has ended on the contrast peak: what does the phase data say there? */
        if (s->result_tick == s->ticks && p.valid && p.n >= AREAS) {
            s->probe_seen++;
            if (p.median >= QUIET_BELOW) s->probe_bad++;
        }
        if (s->probe_seen >= PROBE_RESULTS || s->ticks - s->probe_tick > PROBE_WAIT) {
            if (s->probe_seen >= PROBE_RESULTS && s->probe_bad == s->probe_seen) s->veto_off = 1;
            else if (s->probe_seen) { s->veto_cap = (s->veto_cap ? s->veto_cap : VETO_CAP) * 2; if (s->veto_cap > DISTRUST_MAX) s->veto_cap = DISTRUST_MAX; }
            s->probe = 0;
        }
    }
    if ((s->k4 & 8) && s->dead && s->dead_back && (c->flags & 16)) {     /* version 34: dead found in tick (the junk branch at the end of the range): the lens back now */
        u8 *w = rdp(object, 0x15c8);
        s32 d = s->dead_from - here;
        u32 units = (u32)(d < 0 ? -d : d);
        s->dead_back = 0;
        if (w && units >= DEAD_UNITS && send(c, s, object, w, units, d < 0, here, 0)) { s->dead_backs++; s->gap_marks |= 64; s->servo_tick = s->ticks; s->servo_direction = d < 0; s->servos++; back4 = 1; r4why(s, 0); }
    }
    if (flags_of(c, s) & 16) {         /* the focus is kept from here: a step straight there where the lens takes one, else a search asked for at once */
        u8 *w = rdp(object, 0x15c8);
        u32 direct;
        /* the lens has not moved at all DEAD_FRAMES frames after a step was sent (a taken one shows in the next frame): it was
           not taken.  Nothing was learnt about the phase data, so the rows stand as they were.  If no step straight has ever
           moved the lens in this recording there are none any more; else none for a while after STUCK in a row. */
        if (s->moving == 2 && s->sent_units >= DEAD_UNITS && s->ticks - s->sent_tick >= DEAD_FRAMES && here == s->sent_position) {
            s->moving = 0; s->fresh_from = s->ticks; s->servo_check = 0; s->servo_tick = 0; s->untaken++; s->r4probe = 0; s->r4soft = 0;
            rows(s, 1);
            if (w) w[9] = 1;
            if (!s->direct_ok) s->direct_dead = 1;
            else if (++s->stuck >= STUCK) { s->stuck = 0; s->direct_block = DIRECT_BLOCK; }
            marks |= 1;
        }
        if (s->holding && !s->moving) {     /* the lens goes back to nobody, as after a search (here too: a step just found not taken) */
            if (rd32(lens, 0x14) != 2 || c->release(lens, 2)) s->holding = 0;
        }
        /* the lens tells the camera when a move has ended (0x53612e94 sets the wobbling module's "arrived" flag); should that
           not have come eight frames after the lens stopped, the flag is set here, so that the next search does not wait for it */
        if (w && !w[9] && s->servo_tick && !s->moving && s->ticks >= s->fresh_from && s->sent_tick == s->servo_tick) { w[9] = 1; marks |= 8; }
        if (s->servo_check && s->ticks - s->servo_tick > T(60u)) { s->servo_check = 0; s->r4probe = 0; s->r4soft = 0; }
        if (s->servo_check && !s->moving && s->result_tick >= s->fresh_from && s->ticks >= s->fresh_from && p.valid && p.n >= AREAS && (!(s->k4 & 8) || s->r4n >= R4_JUDGE_N)) {
            marks |= judge_step(s, &p, here);
            if (s->dead_back) {                 /* version 21: 4K data taken for dead: back to where the lens stood before it pushed it, at full speed */
                s32 d = s->dead_from - here;
                u32 units = (u32)(d < 0 ? -d : d);
                s32 pre = s->r4n >= R4_JUDGE_N ? r4_avg(s, R4_JUDGE_N) : 0;     /* (version 34: the probe's "before", taken before send clears the history) */
                u32 probe = s->r4probe;
                s->dead_back = 0;
                if (w && units >= DEAD_UNITS && send(c, s, object, w, units, d < 0, here, 0)) {
                    back4 = 1; s->servo_tick = s->ticks; s->servo_direction = d < 0; s->servos++;
                    if (probe) {                /* (version 34: the probe back is judged as any step, on the means before and after it; counted as a probe, not a way back) */
                        s->r4probe = 1; s->r4pre = pre; s->servo_check = 1; s->servo_units = units; s->servo_position = here;
                        s->servo_seen = (u32)(pre < 0 ? -pre : pre); s->servo_v = s->servo_seen;
                    } else { s->dead_backs++; s->gap_marks |= 64; }
                } else if (probe) r4_dead(s, s->r4from, 0);     /* (version 34: a probe that could not be sent: dead, never dropped) */
            }
        }
        sent = follow(c, s, object, &p, here, &sized_by);
        if (!sent && (sent = reacquire(c, s, object, here))) marks |= 2;
        if (sent) marks |= 128;
        TL_GATE(sent || back4 ? TG_SENT : s->why);                   /* (version 30: why no step; a step back from dead data, above, is one) */
        /* no step straight to be had (the lens takes none, or the trust is gone): a search is asked for, as the camera's own
           decision does it.  Without trust: on RESTART_AGREE strong results, as in version 6.  With it: on AGREE results of
           ASK_FROM, a far subject after FAR_HOLD frames. */
        direct = !s->direct_dead && !s->direct_block;
        if (s->idle_block) s->idle_block--;
        else if (!sent && !s->moving && !s->holding && s->ticks >= s->fresh_from) {
            u32 want = 0;
            if (s->distrust) want = s->run >= RESTART_AGREE && s->ticks - s->strong_tick <= RESTART_FRESH;
            else if (!direct && s->frun >= AGREE && s->ticks - s->f_tick <= RESTART_FRESH) {
                u32 v = s->f_last < s->f_before ? s->f_last : s->f_before;
                want = v >= ASK_FROM && !(s->frun_direction == 1 && v >= STRONG_FROM && s->ticks - s->far_since < FAR_HOLD);
            }
            if (want) marks |= request(c, s, object, here);
        }
        if (s->veto_now) { s->veto_now = 0; marks |= 16; }
    } else if (TL_GATE(back4 ? TG_SENT : TG_OFF), flags_of(c, s) & 8) {     /* (version 34: the step back of a dead verdict found in tick is a step) */
        if (s->idle_block) s->idle_block--;
        else if (!s->distrust && s->run >= RESTART_AGREE && s->ticks - s->strong_tick <= RESTART_FRESH) marks |= request(c, s, object, here);
    }
    if (s->lp_on && s->lp_tick == s->ticks) fill_zframe(&s->lp[s->lp_on - 1].pre, s, &p, &z, 0);       /* the frame a followed step was sent in */
    if ((flags_of(c, s) & 4) && ((marks & ~16u) || s->gap_marks || (s->idle & 7) == 1 || (s->result_tick == s->ticks && p.n >= 4 && p.median >= BIG_VALUE))) {
        struct record *r;
        now = c->tick(timer);
        r = new_record(c, s, timer, now, &p, here);
        if (r) {
            r->lens = (s32)rd32(lens, 0x14) | (s32)(s->holding << 8) | (s32)(s->direct_dead << 9) | (s32)(s->veto_off << 10) | (s32)((s->direct_block ? 1u : 0u) << 11);   /* who holds the lens (2: the movie AF) */
            r->count = (s32)s->idle; r->own_count = (s16)s->frun; r->count_before = (s16)p.lo;
            r->base = (u16)sat16(z.d14); r->step = (u16)sent;      /* (version 12: base, lens_speed and last_amount carry what else the block says) */ r->cap = (u16)(s->vetoes - s->vetoes_shown); r->wanted = (u16)(sent && sized_by ? sent * 256 / sized_by : 0);
            r->median_used = (u16)(sent ? sized_by : left_by_row(s, &p, here, &size)); r->steps_in_climb = (u16)(LADDER(s) ? (s->r4sent ? s->r4sent : r4_f(s) << 4) : 0);   /* (version 31: repacked rows, kind of the step sent in this frame | the scatter factor << 4) */
            r->lens_speed = (u16)sat16(z.mid_median); r->last_amount = (u16)(z.dirs | z.quality << 8);
            r->moved = (s16)(s->ratios ? s->ratio[(s->ratios - 1) % 3] : 0);
            r->phase_of_step = STANDBY; r->verdict = object[0x85ca]; r->direction = (u8)scene; r->result = object[0x85cb];
            r->stock_verdict = 0xff; r->forced = (u8)(s->gap_marks | (s->dead ? 128 : 0)); s->gap_marks = 0;   /* (version 21: forced in standby: 1 way back, 2 without evidence, 4 by one or two areas, 8 sweep step, 16 back from a sweep, 32 4K data dead, 64 back from dead data, 128 dead now) */
            r->motor = hi[0xca6]; r->quiet = hi[0xba8]; r->ready = object[0x85cc]; r->returning = object[0x85e5];
            r->settle = s->moving ? 255 : sat8(s->ticks < s->fresh_from ? s->fresh_from - s->ticks : 0);
            r->marks = (u8)(marks | (s->vetoes != s->vetoes_shown ? 16 : 0));
            s->vetoes_shown = s->vetoes;
        }
    }
}

u32 vafquick(const struct ctx *c, u32 which, u8 *object, u32 value)
{
    struct state *s = (struct state *)*c->slot;
    struct phase p;
    u8 *holder, *timer, *w, *lens, *lco;
    u32 now, i, left, size, result, e5, wdir, base, count, before, final, wanted = 0, fast = 0, cap, raised, climb, ready, sent, settling, marks = 0, wrote = 0, begins;
    s32 here, moved = 0, apart;

    if (which == 2) return vote(s, (u32)(uptr)object);
    if (which == 3) { if (s && s->magic == MAGIC) s->object = object; standby(c, s, object, value); return 0; }
    if (which == 4) {                                       /* (version 18: noted for the probe) */
        u32 r = may_search(c, s, object);
        if (s && s->magic == MAGIC) {
            s->object = object; note(c, s, r ? 1 : 2, 0, 0);
            if (r) s->tw_let_tick = s->ticks;               /* (version 36: the next search's class) */
            if (s->ticks && s->ticks <= TLOG && !(s->tl[s->ticks - 1].bits & 0x600u)) tl_set(s, 0x600u, r ? 0x600u : 0x400u);   /* (version 30: the decision, in the last frame seen) */
        }
        return r;
    }
    if (which == 5) { if (s && s->magic == MAGIC) note(c, s, 0, (u32)(uptr)object, value); return 0; }   /* the request was called: object = lr, value = r1 | r2 << 8 */
    if (which == 1) { /* recording ended */
        if (s && s->magic == MAGIC) {
            if (s->holding && object) {             /* version 20: the lens given back when the recording stops (it stayed the movie AF's) */
                u8 *ln = rdp(object, 0x4c);
                if (!ln || rd32(ln, 0x14) != 2 || c->release(ln, 2)) s->holding = 0;
            }
            s->tlog_n = s->ticks < TLOG ? s->ticks : TLOG; s->share_r4k = SHARE_R4K;      /* (version 30) */
            if ((c->flags & 4) && s->records) { s->stops++; write_file(c, s); }
            s->records = 0; s->dropped = 0; s->frames = 0; s->events = 0; s->home_tick = 0; s->back_tick = 0; s->backs = 0; s->lates = 0; s->junk = 0; s->lets = 0; s->refused = 0; s->last_decision = 0; s->reqs = 0; s->blocks_min = 0; s->blocks_max = 0; s->sporadics = 0; s->returns = 0; s->deads = 0; s->dead_backs = 0; s->back_mult = 0; s->rehome = 0; s->usable_since = 0; s->dead_back = 0; s->gap_marks = 0; s->far_ev = 0; s->far_strong_tick = 0; s->sp_tick = 0; s->sp_prev = 0; s->sweep = 0; s->sweeps = 0; s->vreps = 0; s->vsig = 0; s->weak_seen = 0; s->sweep_tick = 0; s->k4 = 0; s->dead = 0; s->dead_misses = 0; s->forced = 0; s->reversals = 0; s->sized = 0; s->distrusts = 0; s->restarts = 0;
            s->servos = 0; s->vetoes = 0; s->vetoes_shown = 0; s->frun = 0; s->far_on = 0; s->usable_tick = 0; s->out_since = 0;
            s->servo_check = 0; s->servo_tick = 0; s->misses = 0; s->veto_now = 0; s->ratios = 0; s->flips = 0; s->calm = 0; s->mean_n = 0; s->stuck = 0;
            s->step_fell = 0; s->big_flips = 0; s->wrun = 0; s->weak_steps = 0; s->weak_block = 0; s->taken = 0; s->untaken = 0; s->direct_dead = 0; s->veto_off = 0; s->direct_ok = 0; s->direct_block = 0; s->refusals = 0;
            s->u_median = 0; s->veto_since = 0; s->veto_last = 0; s->veto_cap = 0; s->probe = 0; s->probe_seen = 0; s->probe_bad = 0;
            s->lps = 0; s->lp_on = 0; s->wrong = 0; s->distrust_standby = 0; s->quiet_tick = 0; s->blind_penalty = 0; s->blind_search = 0; s->blind_from = 0;
            s->mark_from = NO_MARK;
            s->ticks = 0; s->tracking = 0; s->last_signature = 0; s->result_tick = 0; s->run = 0; s->strong_tick = 0;
            s->seen_signature = 0; s->full_tick = 0; s->held_ok = 0; s->zaf_prev = 0; s->blind_on = 0; s->why = 0; s->empties = 0; s->fulls = 0; s->byte_miss = 0; s->byte_extra = 0;   /* (version 30) */
            s->blind_lets = 0; s->dead_lets = 0; s->blind_periods = 0; s->blind_ticks = 0;
            for (i = 0; i < 8; i++) s->r4_kinds[i] = 0;
            s->r4_fac_last = 0; s->r4_fac_max = 0; s->r4_steps = 0; s->r4n = 0; s->r4dn = 0; s->r4lastdir = 2; s->r4guard = 256; s->r4gtick = 0; s->r4lastk = 0; s->r4lasttick = 0; s->r4tt = 0; s->r4fac = 256; s->r4cand = 0; s->r4k = 0; s->r4sent = 0; s->r4rest = 0;   /* (version 31) */
            s->r4_dead_tick = 0; s->r4_dead_val = 0; s->r4_softs = 0; s->r4_probes = 0; s->r4_soft_tick = 0; s->r4from = 0; s->r4soft = 0; s->r4hold = 0; s->r4probe = 0; s->r4_few_lets = 0; s->r4cap_tick = 0; s->r4few_let = 0; s->r4fewv = 0; s->r4fn = 0; s->r4fwait = 0;   /* (version 34) */
            s->in_step = 0; s->force = 0; s->reverse_block = 0; s->reversal_score = 0;
            s->moving = 0; s->sent_tick = 0; s->fresh_from = 0; s->creep_left = 0; s->last_state = 0; s->travel_fast = 0; s->leg_tick = 0; s->campaign = 0; s->distrust = 0; s->penalty = 0;
            s->idle = 0; s->idle_block = 0; s->idle_penalty = 0; s->restart_pending = 0;
            tw_clear(s);                                    /* (version 36) */
        }
        return value;
    }
    if (which != 0 || !object) return value;
    w = rdp(object, 0x15c8);
    holder = c->timer_holder();
    timer = holder ? rdp(holder, 0xc) : 0;
    if (!w || !timer) return c->step(object, 1);
    if (!s) {
        if (!*c->slot) {
            s = (struct state *)c->alloc(sizeof *s);
            if (s) {
                u32 *z = (u32 *)s, k = (u32)((u8 *)&s->r[0] - (u8 *)s) / 4;
                while (k--) *z++ = 0;
                s->version = VERSION; s->record_bytes = sizeof(struct record); s->header_bytes = (u32)((u8 *)&s->r[0] - (u8 *)s);
                s->mark_from = NO_MARK;
                s->magic = MAGIC;
                *c->slot = (uptr)s;
            }
        }
        if (!s) return c->step(object, 1);
    }
    if (s->magic != MAGIC) return c->step(object, 1);
    s->object = object;
    lens = rdp(object, 0x4c);
    lco = lens ? rdp(lens, 0xc) : 0;
    now = c->tick(timer);
    if (!s->frames) {
        s->first_tick = now;
        s->frame_rate_bits = rd32(object, 0x651c);
        for (i = 0; i < TLOG; i++) s->r4tl[i] = 0;   /* (version 33: no bytes of an earlier recording) */
        tw_clear(s);                                 /* (version 36) */
        s->k4 = c->latch && (c->latch[0] & 1) && rate_q8(s) < 192 ? 1u | (c->latch[0] & 2) | ((c->latch[0] & 0x1f) == 0x1f ? 8u : 0u) : 0; s->zaf_was = zaf_fresh(c); s->zaf_prev = s->zaf_was; s->r4lastdir = 2;   /* (version 26: 8 = repacked, 4K AF-R 0x1F; version 32: (latch & 0x1F) == 0x1F, the probe's own test) */   /* (version 25: the start of a recording is no rise of the ZAF flag) (version 24: version 22's "record only", bit 4 of the latch, is gone with it) */
        for (i = 0; i < 5; i++) s->lens_speed[i] = rd16(object, 0x6576 + 2 * i);
        s->lens_unit = rd16(w, 0x3c);
        s->aperture_bits = rd32(w, 0x30);
        s->flags = c->flags;
        if (lco) { s->lens_index = lco[0x78]; s->lens_quiet = lco[0x371]; s->motor_ordinary = lco[0x1ba]; }
    }
    begins = !s->frames || s->idle;     /* (version 36: the first frame of a search) */
    s->frames++;
    s->idle = 0;
    s->holding = 0;             /* a search: the camera has taken the lens itself and gives it back at the end */
    if (s->moving == 2) { s->moving = 0; s->fresh_from = s->ticks + 1 + LAG; }
    s->servo_check = 0; s->r4probe = 0; s->r4soft = 0;
    here = lens ? c->lens_position(lens) : 0;
    if (s->frames == 1) { s->recorded_position = here; s->recorded_frame = 0; }
    read_phase(c, object, &p, (s->k4 & 8) != 0);
    s->r4srch = 1; tick(c, s, &p, here); s->r4srch = 0;     /* (version 32: the camera's own search: its results feed neither the history nor the scatter) */
    s->r4trims = 0;             /* (version 36: a search, or its end-write, is an arrival) */
    standing(s, &p);
    if (begins) {               /* version 36: a search begins: its class (TWC_*), its line in the file, the chain anew */
        s->tw_scls = s->frames == 1 ? TWC_OPEN : s->tw_untrusted || s->tw_debt ? TWC_LEAVE : s->tw_let_tick && s->ticks - s->tw_let_tick <= 4 ? s->tw_let : TWC_OTHER;
        if (s->tw_scls == TWC_LEAVE) s->tw_debt = 0;
        s->tw_let_tick = 0; s->tw_insrch = 1; s->tw_wrote = 0; s->tw_calls = 0; s->ch_n = 0; s->tw_armed = 0;
        if (s->tw_nsrch < TW_SRCH) { struct tsrch *e = &s->ts[s->tw_nsrch]; e->start = s->ticks; e->end = 0; e->cls = (u8)s->tw_scls; e->how = 0; }
        s->tw_nsrch++;
    }
    tw_feed(s, &p);
    tl_set(s, 0x8f0u, TG_SEARCH << 4 | 0x800u);   /* (version 30: a focusing frame) */
    s->mean_n = 0;              /* (the mean at rest is for standby) */
    if (s->reverse_block) s->reverse_block--;
    if (s->reversal_score) s->reversal_score--;

    e5 = w[0xe5]; wdir = w[0x21]; base = rd16(w, 0x10); count = rd32(w, 0xc78);
    before = count;
    climb = rd16(w, 0xcb0); ready = w[9];
    /* what the camera's own count would be without this module */
    if (!s->tracking || count != s->last_count) s->own_count = count;
    s->tracking = 1;
    if (e5 == 5 && s->last_state != 5) s->travel_fast = 0;     /* a new travel */
    if (e5 == 5 && (s->last_state != 5 || wdir != s->leg_direction)) { s->leg_tick = s->ticks; s->leg_direction = wdir; }
    s->last_state = e5;

    left = left_by_row(s, &p, here, &size);
    if (s->distrust || e5 != 5) left = size = 0;
    settling = s->moving || s->ticks < s->fresh_from;
    if (p.valid && s->ticks - s->result_tick <= STALE) {       /* what the lens has moved the phase way since the result standing was taken (its own position counts the other way round) */
        s32 old = s->position[(s->result_tick - LAG) & 31];
        moved = p.direction ? old - here : here - old;
    }

    /* 2. direction, for the vote inside this frame's step */
    s->force = 0; s->forced_now = 0; s->stock_verdict = 0xff; s->direction_before = wdir;
    if (IN_SEARCH && (flags_of(c, s) & 2) && left >= STRONG_FROM) {     /* (version 36: IN_SEARCH 0, none of this) */
        if (s->run_direction == wdir) s->force = wdir ? 2 : 1;                                             /* not to stop, not to turn */
        else if (s->ticks - s->leg_tick <= YOUNG || (s->run >= OLD_AGREE && left >= OLD_FROM)) s->force = s->run_direction ? 2 : 1;    /* to turn round */
    } else if (IN_SEARCH && (flags_of(c, s) & 2) && END_SEARCH && e5 == 5 && !s->distrust && !s->moving && p.valid && p.n >= AREAS && p.median < END_BELOW
               && s->ticks - s->result_tick <= RECENT && s->result_tick >= s->fresh_from)
        s->force = 4;   /* version 17: the camera's search travels at 120 units/s from end to end (3 .. 8 s at the start of the recordings of
                           versions 15 and 16) while the phase data says the picture is in focus: "peak passed", the camera goes back to its
                           best contrast so far, a few units away, and the search ends */

    /* 1. step size */
    final = IN_SEARCH ? s->own_count : count;     /* (version 36: the camera's own count, never written) */
    if (IN_SEARCH && (flags_of(c, s) & 1) && !s->distrust && base && e5 == 5 && (s32)count >= 0) {
        u32 units = size * FAST_Q8 >> 8;
        if (s->run_direction == wdir && units >= (s->travel_fast ? FAST_AGAIN : FAST_MIN)) {
            if (!climb) marks |= 16;                            /* the camera sets its count anew on this step: one step later */
            else {
                if (units > FAST_MAX) units = FAST_MAX;
                final = units / base;
                if (final) final--;
                fast = (final + 1) * base >= FAST_MIN;
                wanted = final + 1;
            }
        } else if (p.valid && p.n >= AREAS && s->ticks - s->result_tick <= STALE) {
            if (p.direction == wdir) {
                if (settling || moved >= FAST_SEEN) final = s->creep_left >= (s32)(2 * base) ? QUIET_COUNT : 0;    /* the value does not show the fast step yet */
                else final = (p.median * FAST_Q8 >> 8) >= QUIET_FROM ? QUIET_COUNT : 0;                                 /* by the value as it is: old, but the lens only creeps */
                wanted = final + 1;
            } else if (p.median < STRONG_FROM) { final = 0; wanted = 1; }   /* the focus is just behind: the smallest step */
        }
    }
    if (final != count) wr32(w, 0xc78, final);
    cap = raised = rd16(w, 0x1e);
    if (wanted && (fast || cap < (final + 1) * base)) raised = (final + 1) * base;     /* the camera's limit: room for a quiet step, the amount itself for the fast one
                                                                                           (the camera's own ramp may add a basic step to its count) */
    if (raised != cap) wr16(w, 0x1e, raised);
    s->mark_from = fast ? (u16)((final + 1) * base) : NO_MARK;
    if (fast) marks |= 8;

    /* version 36: the take-over (see TAKE_OVER): the stock give-up's two bytes, before the camera's step, nothing else */
    if (s->tw_wrote) {
        if (++s->tw_calls > TW_CALLS && !s->tw_off) {           /* (the search has not ended TW_CALLS step calls after the write: no more writes in this recording) */
            s->tw_off = 1; if (!s->tw_fallback_tick) s->tw_fallback_tick = s->ticks;
            if (s->tw_nsrch && s->tw_nsrch <= TW_SRCH) s->ts[s->tw_nsrch - 1].how = 2;
        }
    } else if (TAKE_OVER && s->tw_armed && !s->tw_off && s->ch_n == TW_K && s->ticks - s->ch_tick[TW_K - 1] <= RUN_GAP
               && (s->tw_scls == TWC_OPEN || ((s->tw_scls == TWC_FEW || s->tw_scls == TWC_BLIND) && s->tw_later < TW_ONCE))
               && (s->k4 == 0 || (s->k4 & 8)) && (flags_of(c, s) & 16) && !s->dead && !s->direct_dead && !s->direct_block && !s->distrust && !s->veto_off
               && w[0xe4] == 1 && !object[0x85d4] && (e5 <= 2 || e5 == 5 || e5 == 7 || e5 == 8) && (object[0x85d1] == 1 || !w[0xc88]) && !(e5 == 7 && object[0x85d1] != 1)) {
        s32 sum = 0;
        w[0xb4] = 0; w[0xe5] = 4; wrote = 1;
        s->tw_wrote = 1; s->tw_calls = 0; s->tw_untrusted = 1; s->tw_wtick = s->ticks; s->tw_armed = 0;
        if (s->tw_scls != TWC_OPEN) s->tw_later++;
        for (i = 0; i < TW_K; i++) sum += s->ch_tg[i];
        if (s->tw_n < TW_LOG) {
            struct twrite *e = &s->tw[s->tw_n];
            e->tick = s->ticks; e->lens = sat16(here); e->target = sat16(sum / (s32)TW_K);
            for (i = 0; i < TW_K; i++) { e->v[i] = sat16(s->ch_v[i]); e->tg[i] = sat16(s->ch_tg[i]); }
            e->e5 = (u8)e5; e->cls = (u8)s->tw_scls; e->calls = 255; e->rdy = object[0x85d1];
        }
        s->tw_n++;
        if (s->tw_nsrch && s->tw_nsrch <= TW_SRCH) s->ts[s->tw_nsrch - 1].how = 1;
    }

    s->in_step = 1;
    result = c->step(object, 1);
    s->in_step = 0;
    if (s->tw_nsrch && s->tw_nsrch <= TW_SRCH) { s->ts[s->tw_nsrch - 1].e4 = w[0xe4]; s->ts[s->tw_nsrch - 1].e5 = w[0xe5]; }

    s->mark_from = NO_MARK;
    if (raised != cap && rd16(w, 0x1e) == raised) wr16(w, 0x1e, cap);  /* the camera's own limit stays what it was */
    count = rd32(w, 0xc78);
    if (count == final + 1) s->own_count++;         /* the camera went up one */
    else if (count != final) s->own_count = count;  /* the camera set it anew */
    if (base && (s32)s->own_count > 0 && s->own_count > cap / base) s->own_count = cap / base;
    s->last_count = count;

    /* a travel step was sent in this frame: the camera counted it, or the "lens has arrived" flag went down */
    sent = w[0xe5] == 5 && (rd16(w, 0xcb0) != climb || (ready && !w[9]));
    if (sent && fast && w[0x21] == wdir && rd16(w, 0x1a) >= (final + 1) * base) {  /* the fast one: the amount named went out (a smaller step is not marked) */
        s->moving = 1; s->sent_tick = s->ticks; s->run = 0;
        s->creep_left = (s32)(rd16(w, 0x1a) * 5 / 16);         /* (0.37 - 0.28) / 0.28 of the step is left at the usual ratio */
        s->travel_fast++;
        s->sized++;
        marks |= 1;
    } else if (sent && wanted && s->creep_left > 0) s->creep_left -= (s32)rd16(w, 0x1a);

    /* 3. trust: once this module steers, the phase value has to follow the lens */
    if (s->campaign) {
        s32 seen = s->position[(s->ticks - PROOF_LAG) & 31];   /* how far the value can show the lens by now */
        s32 toward = s->campaign_direction ? s->campaign_position - seen : seen - s->campaign_position;
        s->campaign++;
        if (s->forced_now) s->campaign_forced = 1;
        if (!p.valid || p.direction != s->campaign_direction) s->campaign = 0;      /* the phase result turned or went */
        else if (toward >= PROOF_UNITS) {
            if (p.median + (u32)toward > s->campaign_start) { lose_trust_in_search(s); marks |= 4; }  /* the lens went, the value did not follow */
            else { s->campaign = 0; s->penalty = 0; }                               /* it followed */
        } else if (p.median * 10 <= s->campaign_start * 6) s->campaign = 0;         /* 40 % closer already (the subject may have moved) */
        else if (s->campaign >= STALL_FRAMES) {
            if (s->campaign_forced) { lose_trust_in_search(s); marks |= 4; }                  /* votes replaced, and the lens gets nowhere */
            else s->campaign = 0;
        }
    }
    if (!s->campaign && !s->distrust && left >= CAMPAIGN_FROM && ((marks & 1) || s->forced_now)) {
        s->campaign = 1; s->campaign_start = s->strong_last < s->strong_before ? s->strong_last : s->strong_before;
        s->campaign_direction = s->run_direction; s->campaign_position = s->position[(s->ticks - 1) & 31];
        s->campaign_forced = s->forced_now ? 1 : 0;
        marks |= 2;
    }

    /* the recording: every frame in which the camera voted or sent a step or this module did something, every frame
       the lens has gone 8 units since the last record, and every fourth frame otherwise */
    apart = here - s->recorded_position;
    if (apart < 0) apart = -apart;
    if ((flags_of(c, s) & 4) && (wrote || s->stock_verdict != 0xff || sent || (marks & 23) || apart >= 8 || s->frames - s->recorded_frame >= 4 || (p.n >= 4 && p.median >= BIG_VALUE))) {
        struct record *r = new_record(c, s, timer, now, &p, here);
        s->recorded_frame = s->frames; s->recorded_position = here;
        if (r) {
            r->lens = (s32)rd32(w, 0x134);
            r->count = (s32)count;
            r->own_count = (s16)s->own_count; r->count_before = (s16)before;
            r->base = rd16(w, 0x10); r->step = rd16(w, 0x1a); r->cap = rd16(w, 0x1e); r->wanted = (u16)wanted;
            r->median_used = (u16)left; r->steps_in_climb = (u16)climb;
            r->lens_speed = lco ? rd16(lco, 0x1e2) : 0; r->last_amount = lens ? rd16(lens, 0x18) : 0;
            r->moved = (s16)(moved > 32767 ? 32767 : moved < -32768 ? -32768 : moved);
            r->phase_of_step = w[0xe5]; r->verdict = w[0xe6]; r->direction = w[0x21]; r->result = (u8)result;
            r->stock_verdict = (u8)s->stock_verdict; r->forced = (u8)(s->forced_now | (wrote ? 0x10 : 0));   /* (version 36: 0x10 the end-write before this step) */
            r->motor = lco ? lco[0x1e0] : 0; r->quiet = lco ? lco[0x371] : 0; r->ready = w[9]; r->returning = w[0x20];
            r->settle = s->moving ? 255 : sat8(s->ticks < s->fresh_from ? s->fresh_from - s->ticks : 0); r->marks = (u8)marks;
        }
    }
    return result;
}
