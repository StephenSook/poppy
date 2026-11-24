---
inclusion: always
---

# Git rules

These rules apply to every change in this repo.

## Commits
- One logical change per commit.
- Every spec task is its own commit.
- Never bundle two changes.
- Stage named paths only: git add <path>.
- Never run git add -A or git add .
- Commit only after the change's own tests pass.
- Use Conventional Commits, for example feat(engine): ..., test(engine): ..., docs(steering): ...
- Subject at most 100 characters.
- PLAN.md status edits are their own commits, never mixed with code.

## Never
- Never push, amend, rebase, squash or force-push. A founder pushes.
- Never commit secrets, env files, sealed tasks, stored outputs or votes.

## Public repo
- Commit messages, branch names and file text must be neutral and fit for a public repo.
- No personal data and no private file paths.

## After each commit
- Show the output of git show --stat HEAD so the founder can check what it holds.
