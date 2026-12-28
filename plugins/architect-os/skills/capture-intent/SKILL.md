---
name: capture-intent
description: Help a person write an intent in the Architect OS intent template, as a private draft that delivery can read.
disable-model-invocation: true
argument-hint: '[the problem, in your own words]'
---

Help the originator turn an idea into an intent: a short document in the form of the template `${CLAUDE_PLUGIN_ROOT}/templates/intent.md`. Read that template first and follow it exactly: its title line, its `Author:` and `Status:` lines, its `##` parts in the same order and with the same titles. Each comment in the template says whether its part is required or optional and what it asks for. Never invent a part, rename one or change their order. The template is written from the host's intent form, and the host refuses an intent that does not follow it.

Keep an explicit provider choice in the optional `Provider:` field. Use `openai` for OpenAI, `anthropic` for Claude or `google` for Gemini. If no provider was chosen, omit the line. An Intent can request a route that this installation cannot run. Keep the requested provider on refusal and report the blocker.

You only help. The host decides. When delivery reads the file, the host decides by rules written once in `docs/design/journal/191.md` in the Architect OS repository, not yours to restate. Never claim that an intent is valid. If the host refuses the intent, report the refusal, ask the originator for the missing part and write a new draft.

1. **Listen.** Let the originator describe the problem in their own words. No formal language is needed.
2. **Ask like an analyst.** Ask about each required part they have not covered yet: what cannot be done today, and who is blocked; what better looks like; who and what the change touches; what must not change and how large the change is. Use Claude Code's **AskUserQuestion** tool when it is available. Offer a way to answer in their own words, and ask about optional parts too (alternatives considered, open questions). If AskUserQuestion is unavailable, ask in chat and wait for the reply. Never answer on the originator's behalf and never fill a part with your own guess. Leave an optional part empty when they have nothing to say.
3. **Write the draft.** Fill the template with their words. Give `Status:` the value its comment names for a draft being corrected. Replace each comment with the answer; remove a comment you do not answer. Show the whole draft in chat and ask them to correct anything you misunderstood. Repeat until they say it is right, then, only if they agree, give `Status:` the value its comment names for an agreed intent.
4. **Keep it private.** Ask for an existing private directory (mode 0700) outside every checkout, the same one the delivery keeps its request and policy in. Check its mode with `stat` before writing. Write the intent to a new file there and never replace an existing file. Never commit, push or publish the draft, and never put it in the target project.
5. **Hand off.** Give the absolute path of the file to the `deliver-feature` skill. It passes the file to the host with `architect-os-deliver request --intent <file>` in place of `--feature`. The draft is not proof of consent. The operator must confirm the displayed Define text in their own terminal before planning starts; never type that answer for them.

Never request, print or store an API key, a token or a secret, and never put one in the intent.
