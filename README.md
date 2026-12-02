<p align="center">
  <img src="docs/images/banner.png" alt="Quizby, part of Toodls. Questions in. Quiz out. Self-hosted quiz building with a question bank: a quiz backup or Moodle XML for Moodle 4.5 and 5.x, runs on Docker, Node or Cloudflare Workers, GPL v3 licence. Moodle gets a quiz activity (quiz.mbz)." width="100%">
</p>

<p align="center">
  <a href="https://github.com/jonasster/quizby/actions/workflows/ci.yml"><img src="https://github.com/jonasster/quizby/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL%20v3-ff5a36" alt="GPL v3 license"></a>
  <img src="https://img.shields.io/badge/Moodle-4.5%20%7C%205.x-2b4bff" alt="Moodle 4.5 and 5.x">
  <img src="https://img.shields.io/badge/restore--tested%20in-Moodle-3ddbb0" alt="Restore-tested in Moodle">
  <img src="https://img.shields.io/badge/self--hosted-Docker%20%7C%20Node%20%7C%20Workers-ffc93c" alt="Self-hosted with Docker, Node or Cloudflare Workers">
</p>

<p align="center">
  <a href="#what-you-get">What you get</a> ·
  <a href="docs/SELF-HOSTING.md">Self-hosting</a> ·
  <a href="#develop">Develop</a> ·
  <a href="CHANGELOG.md">Changelog</a>
</p>

Quizby is a quiz builder for Moodle with a great authoring experience. Write questions the way students will see them, keep them in a question bank, and hand Moodle a finished quiz: a backup file (`.mbz`) that Moodle 4.5 and 5.x restore with its settings, pages, points and random draws, or the questions alone as Moodle XML.

It is one of the [Toodls](https://toodls.dev/quizby/), visual authoring tools for Moodle, alongside [Scompose](https://github.com/jonasster/scompose) for short courses and [Noodle](https://github.com/jonasster/noodle) for pages. It was built at Aalborg University and is shared under the [GPL v3](LICENSE). It is **self-hosted**: quizzes, question banks and accounts stay on a server you control.

<p align="center">
  <img src="docs/images/editor.jpg" alt="The editor: the quiz outline on the left and a multiple-choice question being written on the canvas, with its right answer marked." width="100%">
  <br><sub>The editor: the outline on the left, and each question written as students will see it.</sub>
</p>

## What you get

<table>
  <tr>
    <td width="62%" valign="top">

**Write on the canvas.** No forms to fill in first: type into the question itself, mark the right answer, set weights and feedback, and Quizby keeps everything Moodle needs in order around it. Equations in LaTeX, code blocks and images in the text.

**Moodle's core question types.** Multiple choice, true/false, short answer, numerical, matching, random short-answer matching, essay, description, select missing words, drag and drop into text, ordering, embedded answers (Cloze), drag and drop onto an image, drag and drop markers, and the three calculated types.

**A student preview that marks like Moodle.** Try the quiz on desktop or phone, with Moodle's own behaviours, tries and penalties. Nothing is saved and Moodle never sees the attempt.

**Question banks.** Categories, tags, versions and reuse tracking, shared banks for questions several quizzes use, and random draws by category and tag.

**A finished quiz for Moodle.** Pages, sections, timing, attempts, review options, completion and overall feedback travel with the quiz in a backup file. Every export is checked in CI by restoring it on real Moodle 4.5 and 5.3, as an admin and as an editing teacher, and having a student take it.

**Bring what you have.** Import Moodle XML, with a report of anything that couldn't come across. Danish and English in the editor.

</td>
    <td width="38%" align="center" valign="top">
      <img src="docs/images/phone.jpg" alt="The student preview in phone mode: the quiz navigation and a calculated multiple-choice question." width="260">
      <br><sub>The student preview, in phone mode</sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/images/image-question.jpg" alt="A drag and drop markers question in the editor: zones drawn on a picture of a cell, and the markers students place." width="100%">
  <br><sub>Image questions: draw the drop zones on the picture, then set the markers.</sub>
</p>

<p align="center">
  <img src="docs/images/preview.jpg" alt="The student preview on desktop: Moodle's quiz navigation and an ordering question." width="100%">
  <br><sub>The student preview, marked the way Moodle marks it.</sub>
</p>

<p align="center">
  <img src="docs/images/bank.jpg" alt="The question bank: categories on the left, and a filtered list of questions with their type, category, version and the quiz that uses them." width="100%">
  <br><sub>The question bank: categories, tags, versions and where each question is used.</sub>
</p>

## Status

Before v1, and changing fast. Still to come: importing quiz backups, importing from Word, text and spreadsheets, and review and teamwork on shared banks.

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
