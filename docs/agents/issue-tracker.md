# Issue tracker: GitHub Issues

Ideas, bugs and planned work are issues in the private GitHub repository, the
`origin` remote. Use the `gh` CLI from the repository root; run
`gh repo set-default` once if `gh` asks which repository to use, and choose
`origin`, never `public`.

## Conventions

- One issue per piece of work that can be finished and verified on its own.
- Labels: `bug`, `idea` or `task`; a size, `size:S` (an hour or two), `size:M`
  (about a day) or `size:L` (several days, or needs splitting); optionally
  `priority:high` or `priority:low`.
- Write the body for a reader without the conversation: what is wrong or
  wanted, where in the code, and how to tell it is done.
- A commit that finishes an issue says `Fixes #N` in its message, so pushing
  `main` closes it.
- Discussion and decisions go in comments, not in edits that erase history.

## When a skill says "publish to the issue tracker"

`gh issue create --title "…" --body-file <file> --label task,size:M`

## When a skill says "fetch the relevant ticket"

`gh issue view <number> --comments`

## Wayfinding operations

Used by `/wayfinder`. The **map** is an issue labelled `map`; each **child** is
an issue whose body starts with `Map: #<map>`.

- **Type**: a label, `research`, `prototype`, `grilling` or `task`.
- **Blocking**: a `Blocked by: #N, #N` line near the top of the body. A child is
  unblocked when every issue it lists is closed.
- **Frontier**: `gh issue list --search "Map: #<map> in:body" --state open`,
  skipping blocked and assigned issues; the lowest number wins.
- **Claim**: `gh issue edit <number> --add-assignee @me` before any work.
- **Resolve**: comment the answer under an `## Answer` heading, close the issue,
  then comment a one-line gist with a link on the map issue.
