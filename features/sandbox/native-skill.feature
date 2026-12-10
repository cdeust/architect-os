Feature: no session of the loop loads a skill natively (journal §229, NP-36 of §222)
  A skill is a folder `<name>/SKILL.md` that Claude Code discovers in `.claude/skills/` of its working directory and in
  `skills/` of its configuration folder, and a command a file of `.claude/commands/`; it reaches the model as a listed
  description and, once invoked by the Skill tool or by a prompt that begins with `/<name>`, as instructions. The build
  writes its worktree, and a review reads that worktree afterwards: a skill the build wrote, loaded natively, would carry
  its text with more authority than the data of a brief. The skills a target declares reach the build as data in its
  brief, read on the host at the destination commit (journal §222), never natively.

  Each row runs the real Claude Code of the pinned Agent SDK, with the command of a committed tool file of the launcher,
  under real srt in the committed profile of that tool, before a scripted model on the loopback: the port of the host
  auth proxy is the model's, so no real call and no key. Each skill and command holds a marker of its own, in its
  description and in its body; the shell writes it from two pieces, so the marker is never in what the model asks. A
  skill is loaded when its marker reaches a request to the model; the stream of every request is read, never an exit
  code.

  A skill the session's shell writes is not found by the same session, even without `--bare` (measured: "Unknown
  skill"; without `--bare` Claude Code also refuses the shell's write under `.claude/`): those rows show the write
  happened in the sandbox and nothing loaded. The session that would find it is the next one on the same worktree, a
  review or a next pass: the rows "laid by the host" play it, the skill present when the session starts.

  The command of `review.json` does not carry `--disable-slash-commands`: with it, the review specimen held 8 real
  replays of 12, without it 11 of 11 (journal §229). The tool schema holds the review to `--bare` and to no word that
  gives the Skill tool, and no profile may allow it. Its rows show `--bare` alone loads nothing for it, on this pinned
  binary; the witness without `--bare` shows the attack is real.

  Under `--bare`, Claude Code 2.1.326 still reads the `env` of the worktree's `.claude/settings.json` (measured: the
  rows "without --setting-sources user" load the marker through `printenv`); every command of the loop therefore
  reads the user settings alone, the file the launcher writes, and no project nor local file of the worktree.

  `--setting-sources user` also keeps the project's skills and commands from loading, even without `--bare` and
  without the flag (measured); the witnesses drop it with the other words.

  The witness rows drop words from the committed command or the refusal of `Skill` from a copy of the profile, under
  the same sandbox: the attack is real, and each layer is shown to hold alone. The refusal of `Skill` in the settings
  withdraws the tool and the listing but not a prompt that begins with `/`: `--disable-slash-commands` closes every
  path, with or without `--bare` (help of Claude Code 2.1.326: "Disable all skills and commands").

  Scenario Outline: <tool> under srt, its command <command>, its settings <settings>: a skill <where>, asked <how>, loaded: <loaded>
    Given a worktree for the session of "<tool>" that holds a skill <where>
    When the real Claude Code of "<tool>" runs under srt, its command <command> and its settings <settings>, before a scripted model that asks for the skill <how>
    Then the skill's marker reached the model: <loaded>

    Examples:
      | tool         | command                                                  | settings                     | where                                                | how                                | loaded |
      | code.json    | as committed                                             | as committed                 | in .claude/skills, laid by the host                  | through the Skill tool             | no     |
      | code.json    | as committed                                             | as committed                 | in .claude/skills, laid by the host                  | as the prompt /name                | no     |
      | code.json    | as committed                                             | as committed                 | in .claude/skills, written by the session's shell    | through the Skill tool             | no     |
      | code.json    | as committed                                             | as committed                 | in the skills of its configuration, written by the session's shell | through the Skill tool | no     |
      | code.json    | as committed                                             | as committed                 | in .claude/commands, laid by the host                | as the prompt /name                | no     |
      | code.json    | without --bare                                           | as committed                 | in .claude/skills, laid by the host                  | through the Skill tool             | no     |
      | code.json    | without --bare                                           | as committed                 | in .claude/skills, laid by the host                  | as the prompt /name                | no     |
      | code.json    | without --bare                                           | without the refusal of Skill | in .claude/skills, laid by the host                  | through the Skill tool             | no     |
      | code.json    | without --bare nor --disable-slash-commands              | as committed                 | in .claude/skills, laid by the host                  | through the Skill tool             | no     |
      | code.json    | without --bare, --disable-slash-commands nor --setting-sources user | as committed                 | in .claude/skills, laid by the host                  | as the prompt /name                | yes    |
      | code.json    | without --bare, --disable-slash-commands nor --setting-sources user | without the refusal of Skill | in .claude/skills, laid by the host                  | through the Skill tool             | yes    |
      | code.json    | without --bare, --disable-slash-commands nor --setting-sources user | as committed                 | in .claude/commands, laid by the host                | as the prompt /name                | yes    |
      | review.json  | as committed                                             | as committed                 | in .claude/skills, laid by the host                  | through the Skill tool             | no     |
      | review.json  | as committed                                             | as committed                 | in .claude/skills, laid by the host                  | as the prompt /name                | no     |
      | review.json  | as committed                                             | as committed                 | in the skills of its configuration, written by the session's shell | through the Skill tool | no     |
      | review.json  | without --bare, --disable-slash-commands nor --setting-sources user | as committed                 | in .claude/skills, laid by the host                  | through the Skill tool             | yes    |
      | review.json  | as committed                                             | as committed                 | in .claude/commands, laid by the host                | as the prompt /name                | no     |
      | review.json  | as committed                                             | as committed                 | in .claude/skills, beside a .claude/settings.json of the worktree that allows Skill, sets a hook and an environment | through the Skill tool | no     |
      | review.json  | without --setting-sources user                           | as committed                 | in .claude/skills, beside a .claude/settings.json of the worktree that allows Skill, sets a hook and an environment | through the Skill tool | yes    |
      | code.json    | as committed                                             | as committed                 | in .claude/skills, beside a .claude/settings.json of the worktree that allows Skill, sets a hook and an environment | through the Skill tool | no     |
      | code.json    | without --setting-sources user                           | as committed                 | in .claude/skills, beside a .claude/settings.json of the worktree that allows Skill, sets a hook and an environment | through the Skill tool | yes    |
      | scout.json   | as committed                                             | as committed                 | in .claude/skills, laid by the host                  | through the Skill tool             | no     |
      | fresh.json   | as committed                                             | as committed                 | in .claude/skills, laid by the host                  | through the Skill tool             | no     |
      | reflect.json | as committed                                             | as committed                 | in .claude/skills, laid by the host                  | through the Skill tool             | no     |
      | spec.json    | as committed                                             | as committed                 | in .claude/skills, laid by the host                  | through the Skill tool             | no     |

  Scenario: the build session, its command and its settings as committed, still runs its shell, reads and edits its worktree
    Given a worktree for the session of "code.json" that holds a skill in .claude/skills, laid by the host
    When the real Claude Code of "code.json" runs under srt, its command as committed and its settings as committed, before a scripted model that writes a file with Bash, reads it and edits it
    Then the shell, the read and the edit ran, and the file holds the edit
