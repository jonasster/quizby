# Quizby

A quiz builder for Moodle with a great authoring experience. Write questions the way students will see them, keep them in a question bank, and hand Moodle a finished quiz: a backup file (`.mbz`) that Moodle 4.5 and 5.x restore with its settings, pages, points and random draws, or the questions alone as Moodle XML.

Quizby is part of [Toodls](https://toodls.dev/quizby/), a family of visual authoring tools for Moodle made at Aalborg University, alongside [Scompose](https://github.com/jonasster/scompose).

## Status

Before v1, and changing fast. What works today:

- A live canvas editor in English and Danish, with a question bank (categories, tags, versions, reuse tracking) and quiz structure and settings (pages, sections, timing, attempts, review options, random draws).
- Moodle's core question types: multiple choice, true/false, short answer, numerical, matching, random short-answer matching, essay, description, select missing words, drag and drop into text, ordering, embedded answers (Cloze), drag and drop onto an image, drag and drop markers, and the calculated types, with equations.
- A student preview that grades the way Moodle does.
- Export as a quiz backup (`.mbz`) or Moodle XML, checked by restoring on real Moodle 4.5 and 5.3 in CI. Import from Moodle XML.

Still to come: importing quiz backups, importing from Word, text and spreadsheets, and shared banks and review.

## Run your own

Quizby runs on a server you control: with Docker Compose, directly on Node.js, or on Cloudflare Workers with D1 and R2. There is no public sign-up; admins create the accounts. See [docs/SELF-HOSTING.md](docs/SELF-HOSTING.md). What changed in each release is in the [changelog](CHANGELOG.md).

## Develop

Requires Node 22+ and pnpm 10.

```bash
pnpm install
cp apps/server/.env.example apps/server/.env   # set ADMIN_EMAIL, and ADMIN_PASSWORD or leave it empty for a random one
pnpm dev          # API on :3101, editor on http://localhost:5180
```

```bash
pnpm test         # unit and API tests
pnpm typecheck
pnpm moodle:test  # restores a fixture quiz on real Moodles (see below)
```

### Testing against real Moodles

`tools/moodle/` runs Moodle 4.5 and 5.3 in Docker with Moodle's own [moodle-docker](https://github.com/moodlehq/moodle-docker). On Windows they run inside WSL.

```bash
bash tools/moodle/setup.sh          # fetch Moodle 4.5, 5.3 and moodle-docker (once)
bash tools/moodle/moodle.sh up 405  # http://localhost:8405, installs it the first time
bash tools/moodle/moodle.sh up 503  # http://localhost:8503
pnpm moodle:test                    # restore as admin and as a teacher, take the quiz as a student
pnpm moodle:calc                    # work out calculated formulas and print numbers, compared with Moodle's own
```

The test admin password for those Moodles is written to `tools/moodle/.env` on first start.

## How it fits together

| Path | What |
| --- | --- |
| `packages/schema` | Quizzes, question banks, categories, versioned questions; Moodle's accepted weights |
| `packages/moodle` | Writes `.mbz` quiz backups and Moodle XML. Runs on Node and Workers |
| `apps/server` | Hono API with Drizzle and SQLite: accounts, quizzes, banks, questions, images, export |
| `apps/editor` | React editor |
| `tools/moodle` | Test Moodles and the scripts that check a restore |
| `spike/` | Pass 0: how Moodle's backup format was worked out |

## Licence

Quizby is free software under the GNU General Public License, version 3 or (at your option) any later version. See [LICENSE](LICENSE).

Moodle is under the same licence. Quizby's grading follows Moodle's question types (`question/type/*` and `question/behaviour/*`, © Moodle Pty Ltd and contributors), so the student preview gives the marks Moodle will.
