# How to write ~/standards.md (and every ~/*-standards.md)

Owner, 2026-12-05: nothing will reference this file from a skill or hook; he would just tell the reader to read it in full. The standards are the stable base the skills are restructured against.

- 500 tokens at most (about 350 words). Count before saving: `wc -w` under 350. Over it: merge or cut, never grow.
- Rules only, each one line or two, imperative ("Render the owner's path before saying done"). No history, no
  status, no to-do, no examples longer than a clause.
- A rule earns its place by a real cost: it prevented or would have prevented a mistake that cost the owner time.
  Keep the owner's own words when they carry the rule, short, in quotes with the date.
- Distilled, not copied: a rule that already lives in a skill or doc is named by its label, not restated.
- Change a rule by editing its line; never append a contradiction. A rule proved wrong is deleted the same day.
- Every change gets one dated line in the file's history (standards-history.md, ui-standards-history.md,
  ux-standards-history.md): what happened and the owner's words. Append-only, no size limit; stories live there.
- One topic per file: standards.md = how Claude works; ui-standards.md = how it looks; ux-standards.md = what keys
  and screens do. Each has a writing-*.md like this one with its own limit.
- Plain ASCII, no tables; the title and at most five one-to-three-word section heads.
- Every edit is followed by reading the whole file once: it must still read as one page.
- Version: the files live in ~/; each edit adds nothing but the change. When the skill restructure (~/tasks/50) cuts
  a version, it copies these files into its version folder.
