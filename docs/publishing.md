# Publishing the source

Development happens in a private repository, which holds the issues and the
full history. The source goes to the public repository, the `public` remote, from the local
`public` branch. That branch has a history of its own, authored by the owner's
public identity: one commit per publish, or with `--each-commit` one per private
commit since the last publish, each with its own message and dates.

```sh
git config anycard.publicAuthor "Name <id+username@users.noreply.github.com>"   # once: public name and GitHub no-reply address
git config anycard.privateTerms "Full Name, employer.example"                   # once: text that must never be published
git fetch public                       # the first publish continues public/main
npm run publish:public -- --dry-run    # what would be published, and the checks
npm run publish:public                 # commits main's source onto public
npm run publish:public -- --each-commit   # or replays each commit since the last publish (add --dry-run to list them)
git push public public:main            # the owner pushes
```

`scripts/publish-public.mjs` leaves out the files that serve only the private
repository: agent settings (`.claude/`), the agents' push rules
(`.husky/pre-push`) and the Play release tooling (`fastlane/`, `Gemfile`,
`Gemfile.lock`). It refuses to publish when the source holds an
environment file (other than a `.env.example`), a key or token, a Convex
deployment's address or name, the private repository's name, any of the terms in
`anycard.privateTerms`, or an e-mail address other than placeholders and
GitHub's no-reply ones. With `--each-commit` it checks every commit's source
and message, so something added and removed since the last publish is refused
too. Third-party card art under `frontend/public/cards/`
keeps its artists' credited addresses, as its licence requires. The terms live
in local git settings, so they are not in the source either.

Publishing is the owner's step. Agents run only the dry run and report what it
lists. `.husky/pre-push` lets an agent session push only `main`, only forward,
and only to the private remotes it names.
