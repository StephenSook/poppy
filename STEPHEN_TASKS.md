# Stephen's tasks (poppy, Kiroween 2026)

> **Status note (Dec 4).** This task list comes from the plan we wrote on Nov 22 and 23. We did not keep its status marks up to date, so the TODO marks do not show what was built. What shipped is in README.md ("What's real") and, commit by commit, in docs/kiro/AUTHORSHIP.md. Some planned rows were not built: payments, sign-in (auth, Turnstile, Clerk), the poppy power, .kiro/settings/mcp.json, AGENTS.md, the rematch spec and the stage-one check script.

Pulled from PLAN.md in this folder (2026-11-23, from 17:31 EST). If this file and PLAN.md disagree, PLAN.md wins.

**Your lane:** the front end (both apps, the shared screens, the judge door, the website, the design pieces), every human click, every message to a person, the film, the write-up, the blog, the social post and the submit.
**Kiro writes all of your code.** You drive it, read every diff, and approve each commit. One logical change per commit, every time.
**Your rule for dates:** each human step below is due at least 48 hours before the step it blocks. `LATE` means that window is already gone; do it now.

---

## 3. Kiro rows you drive (Kiro writes the code; you review and approve each commit)

| # | Task | Date | Accept |
|---|---|---|---|
| 1.1, 1.2 | Session 1 steering and hygiene | Mon Nov 23 | one file per commit |
| 3.1 | `arena-core` spec (tonight on your account; Deem takes over when he has credits) | Mon Nov 23 to Tue Nov 24 | properties green at numRuns 100+ |
| 4.1 | Workspace and the shared UI kit with the approved tokens and fonts | Tue Nov 24 | both apps build |
| 4.2 | `vote-ui` spec | Tue Nov 24 to Wed Nov 25 | Playwright desktop and phone; axe clean |
| 2.3, 2.7 | Generated client; UI test-id contract | Wed Nov 25 | `tsc --noEmit` in both apps |
| 4.3 | Thin vote slice on the deployed dev URL (with Deem) | Wed night; latest Thu noon | you walk it on phone and laptop, logged out |
| 4.4 | `design-arena` spec with the sandboxed preview | Wed Nov 25 to Fri Nov 27 | three-browser preview test |
| 4.5 | Verify button | Fri Nov 27 | same numbers as the door |
| 4.6 | Launch-post arena, built by `arena-builder` (cannot write `core/`) | Sat Nov 28 | `git diff --stat core/` empty |
| 4.7, 1.9 | `new-arena` skill makes the chart practice arena on camera | Sat Nov 28 | recorded |
| 4.8 | Judge door | v1 Sat Nov 28; final Tue Dec 1 | incognito walk, phone and laptop |
| 4.9, 4.10 | Creator flow; auth UI | Sun Nov 29 | e2e on the deployed URL |
| 4.11, 4.15 | Buyer flow and store (test mode); landing frame | Mon Nov 30 | every number from the API |
| 4.12, 4.13, 4.16, 4.19, 4.20 | Earnings page; labels; startup website; PWA; Halloween skin (our own ghost only) | Tue Dec 1 | stills reviewed |
| 4.17 | Signature pieces after GO/NO-GO: `interval-bars` first, then `intro-grid` (2.1 s cap), `bloom-wordmark`, `proof-story` (real runs only) | Sat Nov 28 to Tue Dec 1 | stills at 1440 and 390 px, reduced motion, axe, Lighthouse 90+ |
| 4.18 | README "For judges" table and the methods page | Wed Dec 2 | untagged number fails the build |
| 1.10, 1.16 | poppy's own power; spec-against-vibe experiment | Tue Dec 1 | recorded |
| 1.14 | Stage-one check script | Tue Dec 1 | red on a planted failure |
| 5.7 | E2E against the deployed URL after every deploy | from Wed Nov 25 | content checks, never status codes |

## 4. Checkpoints you call

- **CHECKPOINT Wed Nov 25 noon:** both app shells compile against the generated client.
- **GO/NO-GO Fri Nov 27 noon:** stored real design outputs, the deployed URL serves a blind pair, a vote, the reveal and a recount, logged out, and the pre-registration is committed. If red: freeze features, fix the loop.
- **GO/NO-GO 2 Mon Nov 30:** the full loop on the deployed URL. Green: Crew app option A. Red: option B.
- **Round deadline Wed Dec 2 12:00 PM ET.** One pre-registered 24 h extension.

## 5. Rules for your lane

1. Kiro writes all code, tests, CI files and scripts. You do not hand-edit product code.
2. One logical change per commit. Named paths only. Never squash, never force-push. Merge batch PRs with a merge commit.
3. Every commit message, branch name and PR body will be public on Thu Dec 3. Keep them neutral.
4. No mock or hard-coded data on any judged screen. Every number from the API.
5. Few words per screen. One job per screen. Check every screen with a still of the deployed page.
6. Every message to a person is yours: Claude drafts, you edit and send.
7. The film, blog and social post are in your own words. Claude writes questions and checks facts only.
8. Paid usage needs your yes. GitHub budgets stay at $0 with stop usage.
