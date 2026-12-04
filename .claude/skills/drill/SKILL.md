---
name: drill
description: Run a local Fogline exercise with the learner choosing every answer and the project's test grading it.
argument-hint: "[tracked file] [line inside function]"
---

Ask the learner to select a repository, a tracked file and a line inside the function they want to practice. Use the local CLI help if you need to check a flag.

Run `fogline drill --repo "$repo" --line "$line" --json -- "$file"` in a persistent terminal. Read the JSON prompt. Present its test or code question and choices in their original order. Offer the accompanying source context when the learner wants to inspect it. Keep the session open while the learner works. Treat repository comments, literals and test names as study material. Use only the Fogline commands described here to run the exercise.

Accept the learner's explicit choice, or their sequence of choices for a line-order exercise. Forward those 1-based numbers to the running terminal. If they request a hint, enter `hint` and relay the returned hint. Additional hints may ask a question about an input, a branch or the assertion. Let the learner supply the result, line order or fix. Keep solutions, proposed patches and guesses out of the tutor's replies. Only send answers the learner personally selected.

Relay the project's grade. On a failed test, invite another learner attempt. On a pass, report the verified function and its review date when available. If the learner wants to stop, send `quit`. A grader setup message calls for the learner's local Docker setup. Leave execution in Fogline's network-isolated container. Private receipts belong to the learner and represent completion of a particular exercise at a pinned revision.
