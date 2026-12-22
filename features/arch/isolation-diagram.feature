Feature: the image of the profiles is produced from the profile files, the image of the architecture has a tripwire
  A diagram of the isolation is read as a statement of security: one that says less than a profile opens is a false
  statement. Two files, and each says exactly what it guarantees: the generated image lists, for each profile, the
  paths it opens and closes for writing, its network list and its token variables, then counts the paths denied for
  reading, and the gate holds it equal to the files; the image of the architecture shows who starts what and what holds the
  credential, and the reviewer of each change reads it.

  docs/diagrams/isolation-profiles.svg is produced whole: one function (features/support/isolation-rows.ts) writes, from
  the six files of packages/sandbox/profiles, a complete image: its title and description, for each profile its role,
  the paths it opens for writing (allowWrite), the paths it closes for writing (denyWrite), the hosts its network list
  allows, the variables of its environment whose value holds the token of a session or of a task, and the count of the
  paths denied for reading, once when the six lists are the same, else one per profile. The guarantee is the equality:
  the first scenarios require the whole file to equal what the function produces from the files of the tree, and a
  difference is refused with the command that regenerates (after a build, since the command imports the built package of
  packages/sandbox); nothing in the file is written by hand. The rules below show what the function does with the text
  it writes: it escapes it, it wraps a long list by one rule, it names a token variable and not its value, and it
  refuses to produce a file in which a text does not fit the room of its line. Two numbers are kept apart: the room of a
  line of a list (112 characters) and the longest item (110, the room of a line less the two characters of the separator
  " ·" that may follow an item).

  All its texts are declared in one list of monospace families, and the width of a text is taken as its count of
  characters times a factor of the size it is drawn at; each text carries its own size. The refusal is shown for each
  kind of text the function draws: the title (17 px), the subtitle (12.5 px), the header and the role (12 px), a line of
  a list and the sentence of the denied reads (11 px), and the name of a profile (12 px) and the label of a list (11 px)
  against the column that holds them. The title, the subtitle, the header and the role are shown through the image
  itself: a constant of that kind, too long for its room, refuses the production of the image. That each text of the
  produced image carries the family the measure assumes and a size, and that each kind is drawn at the size it is
  measured with, is shown on the produced image.

  Read by the reviewer of each change, and shown by no scenario: that the function starts no process; that the factor
  (0.62) is stated in the support file with the render that established it; and what that render covers: Menlo, named
  alone, the generic monospace and the whole list, all drawn in Menlo. The factor is above its measure; the comment of
  the support file says that ui-monospace, the first family of the list, and SF Mono, Consolas and DejaVu Sans Mono
  were not measured, and that a family wider than the factor draws past the room.

  `npm run diagram:isolation` calls one function of the support file; a scenario runs that function on a temporary
  copy of the profiles and of the folder of diagrams, lists the whole copy, directories as well as files, with what
  identifies a write (size, inode, times of modification and of change, content), and shows that the first run writes
  one file, no new directory and no other entry changed, and that the second run changes nothing: a new empty directory
  would be seen, and so would a file rewritten with the same bytes, by its times.

  docs/diagrams/architecture.svg is the one image of the architecture: since journal §204 it is generated too, from
  the files of docs/diagrams/architecture/ (features/arch/architecture-diagram.feature holds it equal to them), but the
  sentences of its bricks are written by hand, and its band on isolation says who holds the credential; the lists of
  each profile are in the other image, which the first scenarios hold equal to the files. No scenario backs what those
  sentences state: they are read by the reviewer of each change, like the README (CLAUDE.md, « What the review must
  refuse », refuses a change that leaves a diagram as it was). The tripwire of the last rule refuses exactly two forms
  in the image: a template string (a dollar and a brace) and a host of a network list of a profile, compared without
  regard to case. It is not a guarantee: a path or a host written in another form, or prose that contradicts the
  profiles without naming one, passes it. The static reading of the image (its elements, attributes, colours and
  references) and its typography stay with features/scripts/architecture-loop.py and architecture_typography.py,
  played below on every view generated from docs/diagrams/architecture/ (the catalogue, the overview and the four
  explanations, journal §205), on the setup overview of the README and on the view the three repositories share
  (journal §409).

  The rule of the README also holds how the documents open the views (journal §270): every link of a Markdown document
  git tracks to a view of docs/diagrams/ opens the file with ?raw=true, at the width it declares, never GitHub's file
  view, and the smallest text of each view so linked reaches the floor of the README, 10.18 px. The views the README
  embeds are drawn at the width of its column, and are not held to that floor.

  It is under features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

  Rule: the generated image is exactly what the profiles give

    Scenario: the committed image is what the six committed profile files give
      Given the six committed profile files of packages/sandbox
      And the text of the committed file "docs/diagrams/isolation-profiles.svg"
      Then the generated image is what the six profiles give

    Scenario: the image produced twice from the same files is the same bytes
      Given the six committed profile files of packages/sandbox
      Then the image produced a second time from the same files is the same bytes

    Scenario: a profile that gains a write path, the generated file unchanged, is refused
      Given the six committed profile files of packages/sandbox
      And the text of the committed file "docs/diagrams/isolation-profiles.svg"
      When the profile "reviewer" gains "${repo}/.git/objects" in its "writes" list
      Then the generated image is refused for exactly
        | the file is not what the profiles give, first difference at line 26; regenerate with: npm run diagram:isolation |

    Scenario: the generated file edited by hand is refused
      Given the six committed profile files of packages/sandbox
      And the text of the committed file "docs/diagrams/isolation-profiles.svg"
      When the text "${worktree} · ${config} · ${tmp}</tspan>" is replaced by "${worktree} · ${config} · ${tmp} · ${home}/.npm</tspan>"
      Then the generated image is refused for exactly
        | the file is not what the profiles give, first difference at line 14; regenerate with: npm run diagram:isolation |

  Rule: what the function writes

    Scenario: what a profile gains is written escaped
      Given the six committed profile files of packages/sandbox
      When the profile "checker" gains "${tmp}/a&b<c>\"d'" in its "writes" list
      Then the image written for the profiles says "${tmp}/a&amp;b&lt;c&gt;&quot;d&apos;"
      And the image written for the profiles does not say "a&b"

    Scenario: a variable of the environment that holds a token is written by its name, not by its value
      Given the six committed profile files of packages/sandbox
      When the profile "checker" gains "OPENAI_API_KEY" in its "token" list
      Then the image written for the profiles says ">OPENAI_API_KEY</tspan>"
      And the image written for the profiles does not say "${sessionToken}"

    Scenario: a long list wraps on several lines, none longer than the room of a line
      Given the six committed profile files of packages/sandbox
      When the profile "reviewer" gains 12 write paths
      Then no line of a list of the image written is longer than the room of a line
      And the image written for the profiles says "${tmp}/path-number-11</tspan>"

    Scenario: an item one character longer than the longest item is refused, because with the separator that may follow it the line would pass its room
      Given the six committed profile files of packages/sandbox
      When the profile "reviewer" gains a write path one character over the longest item
      Then the image is refused because an item is longer than the longest item, the one character over

    Scenario: an item as long as the longest item is drawn, on a line of its own
      Given the six committed profile files of packages/sandbox
      When the profile "reviewer" gains a write path as long as the longest item
      Then no line of a list of the image written is longer than the room of a line
      And the item is drawn on a line of its own

    Scenario: the sentence of the denied reads is refused when it does not fit its line
      Given the six committed profile files of packages/sandbox
      When each of the six profiles gains 1000 paths denied for reading
      Then the image is refused because the sentence of the denied reads does not fit its line

  Rule: the room of a text is computed for the size it is drawn at

    # The kind "line" is a line of a list: its room, 112, holds an item of at most 110 and the separator " ·" that may
    # follow it.
    # The longest item, 110, is the one of the scenarios above.

    Scenario Outline: a text is drawn whole up to its room and refused one character past it
      Then a text of kind <kind> of <room> characters is drawn whole
      And a text of kind <kind> of <over> characters is refused saying "a text of kind <kind> does not fit its line (<over> characters, <room> at most at <size> px)"

      Examples:
        | kind     | size | room | over |
        | title    | 17   | 88   | 89   |
        | subtitle | 12.5 | 120  | 121  |
        | header   | 12   | 111  | 112  |
        | role     | 12   | 111  | 112  |
        | line     | 11   | 112  | 113  |
        | denied   | 11   | 121  | 122  |
        | name     | 12   | 13   | 14   |
        | label    | 11   | 8    | 9    |

    Scenario Outline: the image passes each of its constants through the measure of its own kind
      Given the six committed profile files of packages/sandbox
      Then the image with a <kind> of <room> characters is produced and holds it whole
      And the image with a <kind> of <over> characters is refused saying "a text of kind <kind> does not fit its line (<over> characters, <room> at most at <size> px)"

      Examples:
        | kind     | size | room | over |
        | title    | 17   | 88   | 89   |
        | subtitle | 12.5 | 120  | 121  |
        | header   | 12   | 111  | 112  |
        | role     | 12   | 111  | 112  |

  Rule: the produced image gives every text a family and a size

    Scenario: every text element of the image carries a size, in the family the measure assumes
      Given the six committed profile files of packages/sandbox
      Then every text element of the image written carries a size and the family the measure assumes

    Scenario: a family or a size set on a tspan of the produced image is refused
      Given the six committed profile files of packages/sandbox
      Then the produced image with a font-family on one of its tspan is refused
      And the produced image with a font-size on one of its tspan is refused

    Scenario Outline: a kind of text is drawn at the size it is measured with
      Given the six committed profile files of packages/sandbox
      Then every text of kind <kind> of the image written is drawn at the size its measure says

      Examples:
        | kind     |
        | title    |
        | subtitle |
        | header   |
        | role     |
        | line     |
        | denied   |
        | name     |
        | label    |

  Rule: the script writes that one file and a second run changes nothing

    Scenario: the function the script calls writes the one file, then changes nothing
      Given the six committed profile files of packages/sandbox
      And a temporary copy of the repository holding the six profiles and a folder of diagrams
      Then the copy listed before the runs holds exactly
        | docs/                                    |
        | docs/diagrams/                          |
        | docs/diagrams/architecture.svg          |
        | packages/                               |
        | packages/sandbox/                       |
        | packages/sandbox/profiles/              |
        | packages/sandbox/profiles/builder.json  |
        | packages/sandbox/profiles/checker.json  |
        | packages/sandbox/profiles/codebase.json |
        | packages/sandbox/profiles/module.json   |
        | packages/sandbox/profiles/reviewer.json |
        | packages/sandbox/profiles/worker.json   |
      When the function of the script is run on the copy
      And the function of the script is run on the copy
      Then the runs wrote "true, false"
      And the first run wrote exactly one file, "docs/diagrams/isolation-profiles.svg"
      And the second run changed nothing in the copy

  Rule: the README embeds the view the three repositories share, the overview, the explanations and the view of the playbook, and links to the catalogue and the profile details

    Scenario: the README shows the setup, the view the three repositories share, the overview, each explanation under its question and the view of the playbook
      Given the text of the committed file "README.md"
      Then the README embeds the setup, the view the three repositories share, the overview, the four explanations and the view of the playbook, and links to the catalogue

    Scenario: every view a document links opens at its size, where its smallest text reads at the floor of the README
      GitHub's file view draws an SVG at 600 px wide at most (measured in Chrome on 17 December 2026, at viewports of
      1280, 1440 and 1920 px: 602 px). The catalogue is 1600 units wide, so its texts of 12 units would read at 4.5 px
      there. A link with ?raw=true opens the file as image/svg+xml at the width it declares, one unit to a pixel: its
      texts of 12 units read at 12 px. The floor is that of the README: its smallest text, 17 units in an image of
      1400 (journal §204), drawn in its column, measured at 838 px in Chrome on 17 December 2026 (journal §270), so
      10.18 px. Every Markdown document git tracks is read but the journal, sealed once on main, and the records of
      steps/, which the host writes. A view the README embeds is drawn at the column, which this rule does not hold
      (docs/technical-reference.md, What is not proven).
      Given a copy of the documents of the tree and of the committed views
      Then the copy holds the documents that link a view, among them "docs/technical-reference.md"
      And every view a document links opens at its size, where its smallest text reads at the floor of the README, 10.18 px

    Scenario Outline: a view a document links that would not read at the floor is refused: <defect>
      Given a copy of the documents of the tree and of the committed views
      When the copy of the <copy> "<file>" is changed with '<drawn>' replaced by '<edited>'
      Then the legibility of the views is refused, because "<reason>"

      Examples:
        | defect                                            | copy     | file                           | drawn                                                                  | edited                                                                     | reason                                                                                                                                                                              |
        | a README link to GitHub's file view               | document | README.md                      | (docs/diagrams/architecture.svg?raw=true)                              | (docs/diagrams/architecture.svg)                                           | README.md links docs/diagrams/architecture.svg, which opens GitHub's file view, not the view at its size with ?raw=true                                                             |
        | a link of another document to GitHub's file view  | document | docs/technical-reference.md    | (diagrams/overview.svg?raw=true)                                       | (diagrams/overview.svg)                                                    | docs/technical-reference.md links diagrams/overview.svg, which opens GitHub's file view, not the view at its size with ?raw=true                                                    |
        | a link by reference to GitHub's file view         | document | docs/bricks.md                 | ](diagrams/architecture.svg?raw=true))                                 | ][catalogue])\n\n[catalogue]: diagrams/architecture.svg\n                  | docs/bricks.md links diagrams/architecture.svg, which opens GitHub's file view, not the view at its size with ?raw=true                                                             |
        | a link in an anchor of HTML to GitHub's file view | document | docs/bricks.md                 | [`docs/diagrams/architecture.svg`](diagrams/architecture.svg?raw=true) | <a href="diagrams/architecture.svg">the catalogue</a>                      | docs/bricks.md links diagrams/architecture.svg, which opens GitHub's file view, not the view at its size with ?raw=true                                                             |
        | a link by its address to GitHub's file view       | document | docs/technical-reference.md    | (diagrams/playbook.svg?raw=true)                                       | (https://github.com/owner/repository/blob/main/docs/diagrams/playbook.svg) | docs/technical-reference.md links https://github.com/owner/repository/blob/main/docs/diagrams/playbook.svg, which opens GitHub's file view, not the view at its size with ?raw=true |
        | a link to a view the tree does not hold           | document | docs/technical-reference.md    | (diagrams/overview.svg?raw=true)                                       | (diagrams/absent.svg?raw=true)                                             | docs/diagrams/absent.svg is linked and is no view of the tree                                                                                                                       |
        | a view that declares half its width               | view     | docs/diagrams/architecture.svg | width="1600" height                                                    | width="800" height                                                         | the smallest text of docs/diagrams/architecture.svg is 6.00 px wide open, 10.18 px at least                                                                                         |
        | a text of 10 units                                | view     | docs/diagrams/architecture.svg | font-size="12" fill                                                    | font-size="10" fill                                                        | the smallest text of docs/diagrams/architecture.svg is 10.00 px wide open, 10.18 px at least                                                                                        |
        | no link of the README to the catalogue            | document | README.md                      | (docs/diagrams/architecture.svg?raw=true)                              | (docs/diagrams/overview.svg?raw=true)                                      | the README does not link the catalogue                                                                                                                                              |

    Scenario Outline: a link no hand edits is not held: <document>
      Given a copy of the documents of the tree and of the committed views
      When the copy of the document "<file>" ends with "[the catalogue](<link>)"
      Then the legibility of the views finds nothing to refuse in the copy

      Examples:
        | document                   | file                       | link                                 |
        | a record of a step         | steps/briefs-b/brief.md    | ../../docs/diagrams/architecture.svg |
        | a section of the journal   | docs/design/journal/270.md | ../../diagrams/architecture.svg      |

  Scenario: The linked reference puts the SBX builder with its proof, and no row of the roadmap names it
    Whether a next row of the builder's trial is still on the roadmap is no business of this scenario: a next brick and
    its next row are held to each other by the reading of the bricks (architecture-diagram.feature, journal §227).
    Given the text of the committed file "README.md"
    Then the linked technical reference puts the SBX builder with its proof, and no row of the roadmap names it

  Scenario: The typography check names the rule a drifted diagram breaks
    The check runs on its own, before the loop checks, so a diagram that drifted
    fails on its real attributes: a second family, a sixth size, a style that
    overrides either.
    Then the typography check refuses each inserted fragment with its reason
      | fragment                                                                                                                              | reason                  |
      | <g font-family="serif"/>                                                                                                               | belongs on the SVG root |
      | <text data-type-role="legend" font-size="11">a</text><text data-type-role="legend" font-size="12">b</text>                            | sizes drawn             |
      | <g style="font-size:30px"/>                                                                                                            | style attribute         |
      | <style>text{font-family:serif}</style>                                                                                                 | 2 style sheets          |
      | <text data-type-role="brick-text" font-size="15">next</text>                                                                          | badge role              |

  Scenario Outline: each README view holds the declared typography: <overview>, <defect>
    The README shows the setup overview, the generated overview and the explanations, and links to the catalogue;
    the gate holds them to the same scale, declared in the comment that opens each file, and each dashed note of the
    setup overview and of the view the three repositories share to the next badge it carries. The catalogue is drawn in the paper look since journal §270: a
    fragment at the scale of its Arial past would be refused for its size before the rule it names.
    Then the architecture diagram validator refuses the overview "<overview>" broken with '<fragment>', because "<reason>"

    Examples:
      | overview                            | defect                   | fragment                                                    | reason                  |
      | docs/diagrams/setup-overview.svg    | a second family          | <g font-family="serif"/>                                    | belongs on the SVG root |
      | docs/diagrams/setup-overview.svg    | a status outside a badge | <text data-type-role="brick-text" font-size="15">next</text> | badge role              |
      | docs/diagrams/setup-overview.svg    | a size off the scale     | <text data-type-role="legend" font-size="17">a</text>       | legend requires 12      |
      | docs/diagrams/setup-overview.svg    | a dashed note without its next badge | <g><rect x="24" y="400" width="40" height="10" stroke-dasharray="5 4"/></g> | dashed note without its next badge |
      | docs/diagrams/three-repositories.svg | a dashed note without its next badge | <g><rect x="24" y="400" width="40" height="10" stroke-dasharray="5 4"/></g> | dashed note without its next badge |
      | docs/diagrams/three-repositories.svg | a size off the scale    | <text data-type-role="brick-text" font-size="19">a</text>   | brick-text requires 20  |
      | docs/diagrams/overview.svg          | a second family          | <g font-family="serif"/>                                    | belongs on the SVG root |
      | docs/diagrams/overview.svg          | a status outside a badge | <text data-type-role="brick-text" font-size="15">next</text> | badge role              |
      | docs/diagrams/overview.svg          | a size off the scale     | <text data-type-role="legend" font-size="15">a</text>       | legend requires 12      |
      | docs/diagrams/overview.svg          | a mark that says another status | <g data-status="ready"><text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">next</text></g> | does not say ready |
      | docs/diagrams/overview.svg          | a role of a keyed family in the root's | <text data-type-role="badge" font-size="12">ready</text> | badge requires the family Menlo |
      | docs/diagrams/overview.svg          | a text in a family its role does not name | <text data-type-role="brick-text" font-size="15" font-family="Georgia, Times New Roman, serif">a</text> | requires the family of the SVG root |
      | docs/diagrams/overview.svg          | a style sheet beside the one of the motion | <style>text{font-family:serif}</style>              | style sheet             |
      | docs/diagrams/overview.svg          | a second group of motion | <g class="motion"/>                                         | one group of class motion at most |
      | docs/diagrams/overview.svg          | a class other than motion | <g class="loud"/>                                          | class 'loud'            |
      | docs/diagrams/overview.svg          | a class on an element that is no group | <rect class="motion" x="0" y="0" width="1" height="1" fill="#000000"/> | only a group holds the motion |
      | docs/diagrams/overview.svg          | an opacity outside the group of motion | <g opacity="0"/>                                | opacity outside the group of class motion |
      | docs/diagrams/overview.svg          | a second style sheet, the same as the first | <style>@media (prefers-reduced-motion:reduce){.motion{display:none}}</style> | 2 style sheets |
      | docs/diagrams/setup-overview.svg    | a second style sheet in the setup overview | <style>text{fill:none}</style>              | 2 style sheets |
      | docs/diagrams/setup-overview.svg    | a badge drawn with no fill | <text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600" fill="none">next</text> | a text with no fill |
      | docs/diagrams/setup-overview.svg    | a badge in a group with no fill | <g fill="none"><text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">next</text></g> | a text with no fill |
      | docs/diagrams/overview.svg          | an animation outside the group of motion | <circle cx="1" cy="1" r="2" fill="#000000"><animate attributeName="r" values="1;2" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></circle> | outside the group of class motion |
      | docs/diagrams/overview.svg          | a timing attribute on a drawn element | <rect x="0" y="0" width="1" height="1" fill="#000000" dur="1s"/> | dur |
      | docs/diagrams/explain/pr-to-main.svg | a second family         | <g font-family="serif"/>                                    | belongs on the SVG root |
      | docs/diagrams/architecture.svg      | a second family          | <g font-family="serif"/>                                    | belongs on the SVG root |
      | docs/diagrams/architecture.svg      | a sixth size             | <text data-type-role="brick-text" font-size="10.5">Body</text> | 6 sizes drawn, at most 5 |
      | docs/diagrams/architecture.svg      | the size of another role | <text data-type-role="brick-text" font-size="40">Body</text> | brick-text requires 15 |
      | docs/diagrams/architecture.svg      | a status outside a badge | <text data-type-role="brick-text" font-size="15">next</text> | status 'next' must use the badge role |
      | docs/diagrams/architecture.svg      | a text with no role      | <text font-size="15">No role</text>                         | missing or unknown type role |
      | docs/diagrams/architecture.svg      | a text resized by a transform | <text data-type-role="legend" font-size="12" transform="scale(0.5)">Small</text> | a transform resizes or distorts text |
      | docs/diagrams/architecture.svg      | a role of a keyed family in the root's | <text data-type-role="badge" font-size="12" font-weight="600">ready</text> | badge requires the family Menlo |
      | docs/diagrams/architecture.svg      | a mark that says another status | <g data-status="ready"><text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">next</text></g> | does not say ready |
      | docs/diagrams/setup-overview.svg    | a status in capitals outside a badge | <text data-type-role="brick-text" font-size="15">Next</text> | status 'next' must use the badge role |
      | docs/diagrams/setup-overview.svg    | a status held behind a title in a text | <text data-type-role="brick-text" font-size="15"><title>x</title>next</text> | title inside text |
      | docs/diagrams/setup-overview.svg    | a dashed path without its next badge | <g><path d="M24 400H64" stroke="#000000" stroke-dasharray="5 4"/></g> | dashed note without its next badge |
      | docs/diagrams/overview.svg          | an image inside the image | <svg width="1" height="1"/>                                | svg inside svg |
      | docs/diagrams/overview.svg          | definitions inside a group | <g><defs><marker id="q"><path d="M0 0L1 1"/></marker></defs></g> | defs inside g |
      | docs/diagrams/overview.svg          | a text among the definitions | <defs><text data-type-role="legend" font-size="12">a</text></defs> | text inside defs |
      | docs/diagrams/overview.svg          | a text in a marker       | <defs><marker id="q"><text data-type-role="legend" font-size="12">a</text></marker></defs> | text inside marker |
      | docs/diagrams/overview.svg          | a path of a marker that holds an element | <defs><marker id="q"><path d="M0 0L1 1"><title>a</title></path></marker></defs> | title in a path of a marker |
      | docs/diagrams/overview.svg          | a marker outside the definitions | <marker id="q"><path d="M0 0L1 1"/></marker>          | marker inside svg |
      | docs/diagrams/overview.svg          | a dash on the path of a marker | <defs><marker id="z"><path d="M0 5L100 5" stroke="#0969da" stroke-dasharray="5 4"/></marker></defs> | a dash on path, which a marker draws on every shape that names it |
      | docs/diagrams/overview.svg          | a dash on a marker | <defs><marker id="z" stroke-dasharray="5 4"><path d="M0 5L100 5"/></marker></defs> | a dash on marker, which a marker draws on every shape that names it |
      | docs/diagrams/overview.svg          | a dash on the definitions | <defs stroke-dasharray="5 4"><marker id="z"><path d="M0 5L100 5"/></marker></defs> | a dash on defs, which a marker draws on every shape that names it |
      | docs/diagrams/overview.svg          | a gap mark without its id | <g data-status="gap"><text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">gap</text></g> | gap badge |
      | docs/diagrams/explain/pr-to-main.svg | the mark of a brick in an explanation | <g id="m" data-status="ready"/> | holds the mark of a brick |
      | docs/diagrams/three-repositories.svg | the mark of a brick in the shared view | <g id="m" data-status="next"/> | holds the mark of a brick |
      | docs/diagrams/setup-overview.svg    | a status drawn with a character of no width | <text data-type-role="brick-text" font-size="15">re&#8203;ady</text> | U+200B |
      | docs/diagrams/setup-overview.svg    | a status drawn with a joiner | <text data-type-role="brick-text" font-size="15">rea&#8205;dy</text> | U+200D |
      | docs/diagrams/setup-overview.svg    | a status drawn with a word joiner | <text data-type-role="brick-text" font-size="15">n&#8288;ext</text> | U+2060 |
      | docs/diagrams/setup-overview.svg    | a status drawn with a byte order mark | <text data-type-role="brick-text" font-size="15">&#65279;ready</text> | U+FEFF |
      | docs/diagrams/setup-overview.svg    | a status drawn with a soft hyphen | <text data-type-role="brick-text" font-size="15">rea&#173;dy</text> | U+00AD |
      | docs/diagrams/setup-overview.svg    | a status drawn with a variation selector | <text data-type-role="brick-text" font-size="15">ready&#65039;</text> | U+FE0F |
      | docs/diagrams/setup-overview.svg    | a status drawn with a mark of direction | <text data-type-role="brick-text" font-size="15">&#8238;txen</text> | U+202E |
      | docs/diagrams/setup-overview.svg    | a status drawn with letters of full width | <text data-type-role="brick-text" font-size="15">&#65358;&#65349;&#65368;&#65364;</text> | U+FF45 |
      | docs/diagrams/setup-overview.svg    | a status drawn with a letter of another script that looks the same | <text data-type-role="brick-text" font-size="15">n&#1077;xt</text> | U+0435 |
      | docs/diagrams/setup-overview.svg    | a status drawn with letters of mathematics | <text data-type-role="brick-text" font-size="15">&#119847;&#119838;&#119857;&#119853;</text> | U+1D41E |
      | docs/diagrams/setup-overview.svg    | a status drawn with a fraction slash | <text data-type-role="brick-text" font-size="15">n&#8260;a</text> | U+2044 |
      | docs/diagrams/setup-overview.svg    | a status drawn with a filler of Hangul | <text data-type-role="brick-text" font-size="15">gap&#12644;Z-1</text> | U+3164 |
      | docs/diagrams/setup-overview.svg    | a status drawn with a blank of Braille | <text data-type-role="brick-text" font-size="15">gap&#10240;Z-1</text> | U+2800 |
      | docs/diagrams/setup-overview.svg    | a status drawn with a no-break space | <text data-type-role="brick-text" font-size="15">gap&#160;Z-1</text> | U+00A0 |
      | docs/diagrams/overview.svg          | a label read aloud with a character of no width | <g aria-label="re&#8203;ady"/> | U+200B |
      | docs/diagrams/overview.svg          | a character after a group | <g/>&#8238;txen | U+202E |
      | docs/diagrams/setup-overview.svg    | a dashed note under the root | <rect x="24" y="400" width="40" height="10" stroke-dasharray="5 4"/> | dashed note without its next badge |
      | docs/diagrams/setup-overview.svg    | a dashed note under the root beside a next badge | <rect x="24" y="400" width="40" height="10" stroke-dasharray="5 4"/><text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">next</text> | dashed note without its next badge |
      | docs/diagrams/setup-overview.svg    | a dash on a group | <g stroke-dasharray="5 4"><rect x="24" y="400" width="40" height="10"/></g> | a dash on g is inherited by every shape it holds |
      | docs/diagrams/setup-overview.svg    | a dashed note in a group inside the group of its badge | <g><text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">next</text><g><rect x="24" y="400" width="40" height="10" stroke-dasharray="5 4"/></g></g> | dashed note without its next badge |
      | docs/diagrams/setup-overview.svg    | a dashed note whose badge is in a group beside it | <g><rect x="24" y="400" width="40" height="10" stroke-dasharray="5 4"/><g><text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">next</text></g></g> | dashed note without its next badge |
      | docs/diagrams/setup-overview.svg    | a dashed note beside another badge | <g><rect x="24" y="400" width="40" height="10" stroke-dasharray="5 4"/><text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">gap Z-1</text></g> | dashed note without its next badge |
      | docs/diagrams/overview.svg          | a mark inside a description | <desc><g data-status="ready"><text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">ready</text></g></desc> | g inside desc; desc holds no element |
      | docs/diagrams/setup-overview.svg    | a text inside a title | <title><text data-type-role="legend" font-size="12">x</text></title> | text inside title; title holds no element |
      | docs/diagrams/setup-overview.svg    | a text inside a shape | <rect x="1" y="1" width="2" height="2" fill="#ffffff"><text data-type-role="legend" font-size="12">x</text></rect> | text inside rect; rect holds animate |
      | docs/diagrams/overview.svg          | a comment inside a group | <g><!--x--></g> | comment inside g |

  Scenario Outline: the motion of the paper look animates numbers only, inside its group: <defect>
    The paper look (journal §258) moves one group, which a reader who asks for less motion does not see. What it may
    animate is closed: the opacity, the radius and the dash offset, with numbers, and a motion along a path of plain
    geometry; no event starts it, no spline times it, and nothing names another resource.
    Then the architecture diagram validator refuses the overview "docs/diagrams/overview.svg" broken inside its motion with '<fragment>', because "<reason>"

    Examples:
      | defect                                   | fragment                                                                                                                                         | reason        |
      | an animation of the fill                 | <rect x="0" y="0" width="1" height="1" fill="#000000"><animate attributeName="fill" values="0;1" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></rect> | attributeName |
      | a reference among the values             | <circle cx="1" cy="1" r="2" fill="#000000"><animate attributeName="r" values="url(#p);2" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></circle> | values |
      | a motion along a reference               | <g><animateMotion path="url(#p)" keyPoints="0;1" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></g>                      | path          |
      | an animation started by an event         | <circle cx="1" cy="1" r="2" fill="#000000"><animate attributeName="r" values="1;2" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear" begin="click"/></circle> | begin |
      | an animation timed by a spline           | <circle cx="1" cy="1" r="2" fill="#000000"><animate attributeName="r" values="1;2" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="spline"/></circle> | calcMode |
      | an animation that ends                   | <circle cx="1" cy="1" r="2" fill="#000000"><animate attributeName="r" values="1;2" keyTimes="0;1" dur="1s" repeatCount="1" calcMode="linear"/></circle> | repeatCount |
      | a set of an attribute                    | <set attributeName="opacity" to="1"/>                                                                                                             | set           |
      | a mark inside the group of motion | <g data-status="ready"><text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">ready</text></g> | a mark inside the group of class motion |
      | a status word inside the group of motion | <text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">next</text> | a status 'next' inside the group of class motion |
      | the status ready inside the group of motion | <text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">ready</text> | a status 'ready' inside the group of class motion |
      | the status n/a inside the group of motion | <text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">n/a</text> | a status 'n/a' inside the group of class motion |
      | a gap with its id inside the group of motion | <text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">gap Z-1</text> | a status 'gap z-1' inside the group of class motion |
      | a status after a space inside the group of motion | <text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600"> ready</text> | a status 'ready' inside the group of class motion |
      | a status in capitals inside the group of motion | <text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">Ready</text> | a status 'ready' inside the group of class motion |
      | a status before a space inside the group of motion | <text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">n/a </text> | a status 'n/a' inside the group of class motion |
      | a gap after a no-break space inside the group of motion | <text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">gap&#160;Z-1</text> | a status 'gap z-1' inside the group of class motion |
      | a status cut by its animation inside the group of motion | <text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600" opacity="0">re<animate attributeName="opacity" values="0;1" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/>ady</text> | a status 'ready' inside the group of class motion |
      | a gap without its id inside the group of motion | <text data-type-role="badge" font-family="Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace" font-size="12" font-weight="600">gap</text> | a status 'gap' inside the group of class motion |
      | a dashed path whose opacity alone moves inside the group of motion | <path d="M0 0L1 1" stroke="#000000" stroke-dasharray="2 2"><animate attributeName="opacity" values="0;1" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></path> | a dashed note inside the group of class motion |
      | a dashed path inside the group of motion | <path d="M0 0L1 1" stroke="#000000" stroke-dasharray="2 2"/> | a dashed note inside the group of class motion |
      | a dashed note inside the group of motion | <rect x="0" y="0" width="1" height="1" fill="#000000" stroke-dasharray="2 2"/> | a dashed note inside the group of class motion |
      | a duration with no unit | <circle cx="1" cy="1" r="2" fill="#000000"><animate attributeName="r" values="1;2" keyTimes="0;1" dur="1" repeatCount="indefinite" calcMode="linear"/></circle> | ('dur', '1') |
      | an animation of an attribute along a path | <circle cx="1" cy="1" r="2" fill="#000000"><animate attributeName="r" values="1;2" keyTimes="0;1" path="M0 0L1 1" dur="1s" repeatCount="indefinite" calcMode="linear"/></circle> | animate moves nothing along a path |
      | an animation of an attribute with key points | <circle cx="1" cy="1" r="2" fill="#000000"><animate attributeName="r" values="1;2" keyTimes="0;1" keyPoints="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></circle> | animate moves nothing along a path |
      | a motion that names an attribute | <g><animateMotion attributeName="r" path="M0 0L1 1" keyPoints="0;1" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></g> | animateMotion animates no attribute |
      | a motion with values | <g><animateMotion values="0;1" path="M0 0L1 1" keyPoints="0;1" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></g> | animateMotion animates no attribute |
      | key times that are not numbers | <circle cx="1" cy="1" r="2" fill="#000000"><animate attributeName="r" values="1;2" keyTimes="0;x" dur="1s" repeatCount="indefinite" calcMode="linear"/></circle> | ('keyTimes', '0;x') |
      | key points that are not numbers | <g><animateMotion path="M0 0L1 1" keyPoints="0;x" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></g> | ('keyPoints', '0;x') |
      | an opacity that is no number | <circle cx="1" cy="1" r="2" fill="#000000" opacity="half"/> | ('opacity', 'half') |
      | a centre x that is no number | <circle cx="a" cy="1" r="2" fill="#000000"/> | ('cx', 'a') |
      | a centre y that is no number | <circle cx="1" cy="a" r="2" fill="#000000"/> | ('cy', 'a') |
      | a radius that is no number | <circle cx="1" cy="1" r="a" fill="#000000"/> | ('r', 'a') |
      | a dash offset that is no number | <path d="M0 0L1 1" stroke="#000000" stroke-dashoffset="x"/> | ('stroke-dashoffset', 'x') |
      | a lit stroke shorter than its path, which draws dashes | <path d="M0 0L300 0" fill="none" stroke="#0969da" stroke-dasharray="3 3" stroke-dashoffset="3"><animate attributeName="stroke-dashoffset" values="3;2.9;3" keyTimes="0;0.5;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></path> | its stroke is shorter than its path |
      | a lit stroke as long as the chord of its curve | <path d="M0 0C0 300 300 300 300 0" fill="none" stroke="#0969da" stroke-dasharray="300 300" stroke-dashoffset="300"><animate attributeName="stroke-dashoffset" values="300;0" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></path> | its stroke is shorter than its path |
      | a lit path written in relative steps | <path d="M0 0l300 0" fill="none" stroke="#0969da" stroke-dasharray="300 300" stroke-dashoffset="300"><animate attributeName="stroke-dashoffset" values="300;0" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></path> | its path is not of plain geometry |
      | a lit stroke with a gap of another length | <path d="M0 0L300 0" fill="none" stroke="#0969da" stroke-dasharray="300 10" stroke-dashoffset="300"><animate attributeName="stroke-dashoffset" values="300;0" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></path> | no single stroke |
      | a lit circle | <circle cx="5" cy="5" r="3" fill="none" stroke="#0969da" stroke-dasharray="300 300" stroke-dashoffset="300"><animate attributeName="stroke-dashoffset" values="300;0" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></circle> | only a path is lit, not a circle |
      | a lit stroke drawn at the start | <path d="M0 0L300 0" fill="none" stroke="#0969da" stroke-dasharray="300 300" stroke-dashoffset="0"><animate attributeName="stroke-dashoffset" values="300;0" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></path> | not hidden at the start |
      | a lit offset that stays | <path d="M0 0L300 0" fill="none" stroke="#0969da" stroke-dasharray="300 300" stroke-dashoffset="300"><animate attributeName="stroke-dashoffset" values="300;300" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></path> | its offset does not move from hidden toward drawn |
      | a lit offset past its stroke | <path d="M0 0L300 0" fill="none" stroke="#0969da" stroke-dasharray="300 300" stroke-dashoffset="300"><animate attributeName="stroke-dashoffset" values="300;-300" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></path> | its offset does not move from hidden toward drawn |
      | a lit offset that starts drawn | <path d="M0 0L300 0" fill="none" stroke="#0969da" stroke-dasharray="300 300" stroke-dashoffset="300"><animate attributeName="stroke-dashoffset" values="0;300" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></path> | its offset does not move from hidden toward drawn |
      | a lit offset beyond hidden | <path d="M0 0L300 0" fill="none" stroke="#0969da" stroke-dasharray="300 300" stroke-dashoffset="300"><animate attributeName="stroke-dashoffset" values="300;600" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></path> | its offset does not move from hidden toward drawn |
      | a lit offset moved by two animations | <path d="M0 0L300 0" fill="none" stroke="#0969da" stroke-dasharray="300 300" stroke-dashoffset="300"><animate attributeName="stroke-dashoffset" values="300;0" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/><animate attributeName="stroke-dashoffset" values="300;0" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></path> | not one animation of its offset |
      | a lit offset that jumps | <path d="M0 0L300 0" fill="none" stroke="#0969da" stroke-dasharray="300 300" stroke-dashoffset="300"><animate attributeName="stroke-dashoffset" values="300;0" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="discrete"/></path> | its offset jumps |
      | a motion slower than a minute | <path d="M0 0L300 0" fill="none" stroke="#0969da" stroke-dasharray="300 300" stroke-dashoffset="300"><animate attributeName="stroke-dashoffset" values="300;0" keyTimes="0;1" dur="61s" repeatCount="indefinite" calcMode="linear"/></path> | ('dur', '61s') |
      | a motion of no duration | <path d="M0 0L300 0" fill="none" stroke="#0969da" stroke-dasharray="300 300" stroke-dashoffset="300"><animate attributeName="stroke-dashoffset" values="300;0" keyTimes="0;1" dur="0s" repeatCount="indefinite" calcMode="linear"/></path> | ('dur', '0s') |
      | a lit stroke half a unit shorter than its path | <path d="M0 0L300 0" fill="none" stroke="#0969da" stroke-dasharray="299.5 299.5" stroke-dashoffset="299.5"><animate attributeName="stroke-dashoffset" values="299.5;0" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></path> | its stroke is shorter than its path |
      | a lit path with a horizontal step | <path d="M0 0H300" fill="none" stroke="#0969da" stroke-dasharray="300 300" stroke-dashoffset="300"><animate attributeName="stroke-dashoffset" values="300;0" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></path> | its path is not of plain geometry |
      | a shape moved along a path | <circle cx="1" cy="1" r="2" fill="#000000"><animateMotion path="M0 0L1 1" keyPoints="0;1" keyTimes="0;1" dur="1s" repeatCount="indefinite" calcMode="linear"/></circle> | animateMotion inside circle; circle holds animate |
      | a title inside the group of motion | <title>ready</title> | title inside the group of class motion |
      | a description inside the group of motion | <desc>x</desc> | desc inside the group of class motion |

  Scenario: a dash on the root, which every shape of the image inherits, is refused
    Then the architecture diagram validator refuses the overview "docs/diagrams/overview.svg" with 'font-family="Arial, Liberation Sans, sans-serif">' replaced by 'font-family="Arial, Liberation Sans, sans-serif" stroke-dasharray="5 4">', because "a dash on svg is inherited by every shape it holds"

  Scenario: the one style sheet of the setup overview is the one that hides its motion
    The setup overview moves a dot along its track in the one group of motion (journal §265), so it holds the style
    sheet that hides that group; the same sheet written with another rule is refused.
    Then the architecture diagram validator refuses the overview "docs/diagrams/setup-overview.svg" with '<style>@media (prefers-reduced-motion:reduce){.motion{display:none}}</style>' replaced by '<style>text{fill:none}</style>', because "a style sheet can set a second family or size"

  Scenario: the one style sheet of the catalogue is the one that hides the motion
    The catalogue has no motion, but it opens with the head of every paper view (journal §270), whose one style sheet
    hides the motion; the same sheet written with another rule is refused.
    Then the architecture diagram validator refuses the overview "docs/diagrams/architecture.svg" with '<style>@media (prefers-reduced-motion:reduce){.motion{display:none}}</style>' replaced by '<style>text{fill:none}</style>', because "a style sheet can set a second family or size"

  Scenario Outline: the scale of the paper look names its families once and draws each: <defect>
    The comment that opens the overview declares the family of the root and at most two more, each by a key that a
    role names; a scale that names a third, names one twice, writes a stack that is no list of names, names a key it
    does not declare or declares a family no role draws is refused for its own reason. A \n in a cell is a new line.
    Then the architecture diagram validator refuses the overview "docs/diagrams/overview.svg" with '<from>' replaced by '<to>', because "<reason>"

    Examples:
      | defect                           | from                                                                        | to                                              | reason                                                  |
      | a third keyed family             | family mono = Menlo                                                         | family third = Courier\nfamily mono = Menlo     | more than 2 families                                    |
      | a family declared twice          | family mono = Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace | family mono = Georgia, Times New Roman, serif   | repeated family: mono                                   |
      | a key declared twice             | family mono = Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace | family mono = Menlo, Consolas, DejaVu Sans Mono, Liberation Mono, monospace\nfamily mono = Courier | repeated family: mono |
      | a stack that is no list of names | family mono = Menlo                                                         | family mono = url(x), Menlo                     | invalid family stack for mono                           |
      | a key the scale does not declare | badge = 12 mono                                                             | badge = 12 sans                                 | names the family sans, which the scale does not declare |
      | a declared family no role draws  | badge = 12 mono\nlegend = 12\nlabel = 12 mono                               | badge = 12 serif\nlegend = 12\nlabel = 12 serif | a declared family no role draws                         |

  Scenario: the explanation of one feature keeps its Spec write obligation
    Then the architecture diagram validator refuses an explanation of a feature without its Spec write verification

  Scenario: the image of the architecture accepts only static illustrations
    Then the architecture diagram validator rejects each inserted fragment
      | <image/>                                 |
      | <g style="display:none"/>                |
      | <path fill="url(https://example.org/)"/> |
      | <path marker-end="url(#missing)"/>       |
      | <?xml-stylesheet href="other.css"?>      |
      | <rect data-components="data"/>           |
      | <g data-components="url(#a)"/>           |
      | <g data-components="data "/>             |

  Scenario: the image of the architecture holds each id once
    The ids of the head every view opens with, and an id the fragment gives twice: none names a brick, so the
    scenario holds whatever bricks the catalogue draws (journal §227).
    Then the architecture diagram validator rejects each inserted fragment
      | <g id="t"/>                    |
      | <g id="d"/>                    |
      | <g id="twice"/><g id="twice"/> |

  Rule: the tripwire on the image of the architecture stops the plain forms only

    Scenario Outline: the committed view <view> passes the tripwire
      Given the six committed profile files of packages/sandbox
      And the text of the committed file "<view>"
      Then the image of the architecture passes its tripwire

      Examples:
        | view                                   |
        | docs/diagrams/architecture.svg         |
        | docs/diagrams/overview.svg             |
        | docs/diagrams/explain/e2e-feature.svg  |
        | docs/diagrams/explain/credentials.svg  |
        | docs/diagrams/explain/pr-to-main.svg   |
        | docs/diagrams/explain/refused-pass.svg |
        | docs/diagrams/playbook.svg             |

    Scenario: the image of the architecture with a template string is stopped
      Given the six committed profile files of packages/sandbox
      And the text of the committed file "docs/diagrams/architecture.svg"
      When the text "</svg>" is replaced by "<text>The auth proxy in ${home}/.npm alone holds the Claude credential</text></svg>"
      Then the image of the architecture is stopped by its tripwire for exactly
        | a template string: ${home}/.npm |

    Scenario: the image of the architecture with a host of a profile in upper case is stopped
      Given the six committed profile files of packages/sandbox
      And the text of the committed file "docs/diagrams/architecture.svg"
      When the text "</svg>" is replaced by "<text>The auth proxy on REGISTRY.NPMJS.ORG holds</text></svg>"
      Then the image of the architecture is stopped by its tripwire for exactly
        | a host of a network list: registry.npmjs.org |
