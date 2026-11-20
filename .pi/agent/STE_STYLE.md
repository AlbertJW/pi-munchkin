# Harness writing standard: ASD-STE100 (Simplified Technical English)

All prompts in this harness use ASD-STE100 writing rules (Issue 9). Use this file when you add or change a prompt,
a skill, an agent file or a model-facing extension message. Check the result with `~/.pi/agent/bin/ste-check.py <file>`.

## What is not changed
- Technical names stay exactly as they are: tool names, commands, flags, paths, file names, model IDs, env vars,
  product names, code, and text inside backticks or code blocks.
- Frontmatter keys and YAML structure stay the same. Text values (for example `description`) use STE.
- Meaning stays the same. If an STE word cannot carry a meaning, keep the technical term and explain it once.

## Word rules
1. Use approved words with their approved meaning and part of speech. Use one word for one meaning.
2. You can use technical names and technical verbs (for example "commit", "compile", "index", "parse").
3. Use simple verb tenses: present, past, future. Use the past participle only as an adjective or with "is/are".
4. Do not use the "-ing" form of a verb, except in a technical name.
5. Do not use contractions. Do not use "e.g.", "i.e." or "etc.". Write "for example", "that is", or give the full list.
6. Use these approved words in place of the common unapproved words:

| Do not use | Use |
|---|---|
| ensure, verify, confirm | make sure, examine |
| utilize, leverage | use |
| perform, execute (general sense) | do |
| obtain, retrieve, acquire | get |
| require | need, must |
| should | must, or an instruction |
| prior to | before |
| once (= when) | when, after |
| since (= because) | because |
| whether | if |
| unless | if ... not |
| via | through, with |
| approximately | about |
| additional | more |
| sufficient | enough |
| numerous | many |
| attempt | try |
| indicate | show |
| initial | first |
| subsequent | next, then |
| immediately | at once, now |
| consider | think about, examine |
| assume | think, use ... as true |
| determine | find |
| relevant | applicable, related |
| appropriate | correct, applicable |
| complete (verb) | finish |

## Sentence rules
7. Procedural sentence (an instruction): 20 words maximum. Use the imperative. Write one instruction in each
   sentence, or two actions only if you do them at the same time.
8. Descriptive sentence: 25 words maximum.
9. Put a condition before the instruction: "If X, do Y."
10. Use the active voice in procedures. Use the passive voice in descriptions only when the agent is not known.
11. Do not omit words like "the", "a", "is", or "to" to make a sentence shorter.
12. Do not use noun clusters of more than three words.
13. Use vertical lists for sequential steps and for items in a series.

## Paragraph and safety rules
14. One topic in each paragraph. Six sentences maximum in a paragraph.
15. Write a warning or a caution before the step it applies to. Start with a short command, then give the risk.
16. A note gives information. It does not give an instruction.

## Limits of this standard here
The full STE dictionary is licensed from ASD. The checker detects the common unapproved words in the table above,
sentence length, "-ing" forms, contractions and some passive forms. It does not check every word against the
dictionary. A human review is still necessary for full compliance.
