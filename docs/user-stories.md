# User stories

Each story says what a user needs and why. Tests, design docs and pull requests cite stories by ID, so an ID never changes.

## Rules

This section is the only definition of these rules. Other files point here and do not restate them. `tests/user-stories.test.mjs` enforces every rule below except two that need judgement, what an ID means and whether its tests prove it, which are left to review.

- A story is `US-<n>`, its sub-stories are `US-<n>.<m>`, and their cases are `US-<n>.<m>.<k>`. Deeper levels follow the same pattern. Each ID has its parent.
- A new story, sub-story or case takes the next free number at its level. Existing IDs are never renumbered, reused or removed, so siblings are numbered without gaps, and an ID declared on `origin/main` is still declared. The check against `origin/main` runs only where `origin/main` is fetched, not in the shallow CI checkout.
- A case that no longer holds stays in the file, its text starting with "Withdrawn." and the reason, and it has no test.
- Never change what an existing ID means. To narrow a case, add sub-cases or a new sibling case. A case keeps its own test when it gets sub-cases.
- Every case has a test. A test cites each case it checks as `ID@fingerprint`, in brackets at the start of its title, for example `[US-1.5.2@1a2b3c] staged edit`. The fingerprint is the first six hex digits of the sha256 of the case's text. Only that bracketed list counts as a test; a comment naming an ID does not. When a case's text changes, its fingerprint changes, so every test citing the old text fails the check until someone confirms the test still proves the new text and updates the fingerprint.
- The tests citing a case must together prove its whole text; a test that proves only part of a case still cites it. The check cannot judge this, so a reviewer does: `npm run stories` prints this section verbatim and then every case with the test titles citing it.
- This section's fingerprint is `RULES_FINGERPRINT` in `tests/helpers/user-stories.mjs`, and the check's results carry it in their titles. When this section changes, the check fails until someone reviews the helper and its tests against the new text and updates the constant.
- Every ID cited in tests, e2e specs and docs, and every ID written in this file, is declared here. A pull request lists the IDs it implements or changes, and a design doc lists the stories it serves.

## US-1 Line counts of a worktree's uncommitted changes

As a user who runs agents in several worktrees, I want the status bar to show which checkout the active terminal is in and how many lines its uncommitted changes add and remove, so that I know the size of each agent's work before it is committed, without opening anything.

### US-1.1 The status bar names the checkout the counts belong to

- **US-1.1.1** A terminal in a worktree shows the worktree's folder name.
- **US-1.1.2** A terminal in the main checkout shows that checkout's folder name too.
- **US-1.1.3** When the terminal's shell `cd`s into another worktree and back, the bar follows it within 15 seconds (five status polls 3 seconds apart) while the window is visible.
- **US-1.1.4** Selecting another terminal switches the bar to that terminal's checkout.
- **US-1.1.5** Picking a checkout in the worktree picker pins the bar to it until "Follow terminal" is chosen.

### US-1.2 The counts show as a green +N and a red −N next to the changed-file count

- **US-1.2.1** Added lines show as `+N` in the theme's `--aya-diff-add-fg` colour (green) and removed lines as `−N` in its `--aya-diff-del-fg` colour (red).
- **US-1.2.2** A clean checkout shows no counts.
- **US-1.2.3** A repository with no commit yet shows no counts.

### US-1.3 The counts belong to the checkout itself, measured against its own HEAD

- **US-1.3.1** A worktree counts only its uncommitted changes against its own HEAD, not the commits it already made.
- **US-1.3.2** The main checkout does not count a worktree's work, and a worktree does not count the main checkout's.
- **US-1.3.3** A terminal in a subdirectory counts the whole checkout.
- **US-1.3.4** A detached HEAD still counts.

### US-1.4 The worktree picker shows each worktree's counts

- **US-1.4.1** Each row with changes shows that worktree's own counts.
- **US-1.4.2** A clean worktree's row shows no counts.

### US-1.5 The counts are what committing everything (`git add -A`) would commit

- **US-1.5.1** An unstaged edit counts.
- **US-1.5.2** A staged edit counts.
- **US-1.5.3** A staged file edited again counts both edits against HEAD.
- **US-1.5.4** A deleted file's lines count as removed.
- **US-1.5.5** A moved or renamed file counts only its edits, staged or not.
- **US-1.5.6** Every line of a new file counts as added, in any folder.
- **US-1.5.7** A last line without a final newline counts.
- **US-1.5.8** An empty new file adds nothing.
- **US-1.5.9** A new binary file adds nothing.
- **US-1.5.10** A tracked file turned binary counts no lines.
- **US-1.5.11** Without a `.gitattributes` rule, a file is binary only if a NUL byte falls in its first 8000 bytes, as in git.
- **US-1.5.12** Text that is not UTF-8 counts.
- **US-1.5.13** Ignored files do not count.
- **US-1.5.14** Withdrawn. It said a symlink adds nothing, but git counts a symlink's target path as one line (US-1.5.16).
- **US-1.5.15** A file that `.gitattributes` marks as binary or `-diff` counts no lines, as in git.
- **US-1.5.16** A symlink counts as one line, its target path, as in git.
- **US-1.5.17** Counting changes nothing in the checkout: the real index stays as it was.

### US-1.6 The counts are exact, whatever the number or size of the files

- **US-1.6.1** Thousands of new files all count exactly, and stay exact as files are removed and edited.
- **US-1.6.2** A file with tens of thousands of lines counts every line.
- **US-1.6.3** Withdrawn. Git now counts every file, so there is no bound and no lower bound to mark.

### US-1.7 The counts keep up with the work

- **US-1.7.1** A change made in the terminal shows in the bar within 15 seconds (five status polls 3 seconds apart) while the window is visible.
- **US-1.7.2** A new file that grows between polls is counted again.
- **US-1.7.3** A file that could not be read is counted once it can be.
- **US-1.7.4** While a changed file cannot be read, the bar shows no counts rather than a wrong number.

### US-1.8 The counts can be read without colour or sight

- **US-1.8.1** The changed-files button and each picker row include the counts in words in their accessible names.
- **US-1.8.2** Withdrawn. There is no lower bound any more (US-1.6.3).

### US-1.9 Aya in the browser shows the same counts

- **US-1.9.1** The web bridge returns each checkout's counts, the worktree's included.
