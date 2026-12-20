# tools
- `docs-xml-to-md.mjs` — converts a Claude Docs `read` result (JSON with `data.xml`) to Markdown for `docs/requirements/`. Long docs arrive in several overlapping parts; pass them all in order and blocks are merged by id (the copy without gaps wins). Exits with code 2 if any content gap remains.

      node tools/docs-xml-to-md.mjs "<doc title>" <doc url> docs/requirements/FRS.md part1.txt [part2.txt ...]
