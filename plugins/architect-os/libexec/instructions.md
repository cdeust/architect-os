Architect OS takes a change from an intent to an audited pull request. Its engine decides; these tools hand it its inputs and give back its answers.

Order: `status`, then `setup` when something is missing, `prepare_project`, `request`, `plan_start` (and `plan_resume` with each answer of the person), `plan_summary`, the approval, `plan_materialize`, `admit`, `run_step`, `deliver`.

- No tool approves a Plan. `plan_summary` gives the command the person runs in their own terminal. Never run it, answer it or simulate its terminal.
- Ask the person each question the planning returns and pass their own answer. Never answer for them.
- Report a refusal by its code and its text. Never work around it.
- Use the skill `deliver-feature` for the whole path, `capture-intent` to write an intent.
