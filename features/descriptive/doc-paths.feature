Feature: the documents cite paths that exist
  CLAUDE.md and docs/ describe the tree as it is: a path they cite between backticks, from the root of the repository,
  names a file or a directory of it. Two commits removed the first realisation and Docker and left their paths in
  these documents, and the gate was green because nothing read them (journal, §68). A pattern or a placeholder
  (`services/<name>/worker`, `data/sql/*.sql`) is not a path, and a path into a directory that a build or a run
  writes (dist, node_modules, reports) depends on the host: neither is checked. The Examples list the documents
  that describe the tree; the journal and the design keep the paths of what was removed, and are not among them.
  A link of these documents to a section of a Markdown file of the tree names a heading that file holds: a section that
  was removed left a link to it, and nothing read that either (journal, §447). A link to a file of the tree, with no
  section, names a file it holds (journal §501): one that leaves the root is refused even when the host holds it.

  Scenario Outline: every path, file and section of the repository that <document> cites exists
    Given the committed document "<document>"
    Then every path of the repository it cites exists
    And every file it links to exists
    And every section it links to exists

    Examples:
      | document                  |
      | CLAUDE.md                 |
      | CONTRIBUTING.md           |
      | README.md                 |
      | SECURITY.md               |
      | docs/agents.md            |
      | docs/architecture.md      |
      | docs/bricks.md            |
      | docs/claude-code-watch.md |
      | docs/design.md            |
      | docs/engineering.md       |
      | docs/infrastructure.md    |
      | docs/install-artifact.md  |
      | docs/install-claude-code.md |
      | docs/operating.md         |
      | docs/testing.md           |
      | docs/workstation.md         |
      | docs/first-plan.md         |
      | docs/grounded-delivery.md  |
      | docs/loop-in-detail.md     |
      | docs/openai-github.md      |
      | docs/pictures.md           |
      | docs/preview-bundle.md     |
      | docs/technical-reference.md |
      | docs/demo-runbook.md        |

  Scenario Outline: a copy of a document that cites a path that does not exist is refused: <citation>
    When a copy of the committed document "CLAUDE.md" also cites "<citation>"
    Then that copy of the document is refused for the path "<path>"

    Examples:
      | citation                           | path                             |
      | `gateway/src/no-such-file.ts`      | gateway/src/no-such-file.ts      |
      | `docs/no-such-document.md`         | docs/no-such-document.md         |
      | `gateway/src/no-such-file.ts:12`   | gateway/src/no-such-file.ts      |
      | `docs/no-such-document.md#section` | docs/no-such-document.md         |
      | `features/no-such-directory/`      | features/no-such-directory/      |

  Scenario Outline: a copy of a document that links to a file that does not exist is refused: <link>
    When a copy of the committed document "docs/testing.md" also cites "<link>"
    Then that copy of the document is refused for the file "<file>"

    Examples:
      | link                               | file                |
      | [there](no-such-document.md)       | no-such-document.md |
      | [too high](../../README.md)        | ../../README.md     |
      | [beside the tree](../../)          | ../../              |
      | [a view](no-such-view.svg?raw=true) | no-such-view.svg   |

  Scenario Outline: a copy of a document that links to a section that does not exist is refused: <link>
    When a copy of the committed document "CLAUDE.md" also cites "<link>"
    Then that copy of the document is refused for the section "<section>"

    Examples:
      | link                                         | section                             |
      | [here](#no-such-section)                     | #no-such-section                    |
      | [there](docs/engineering.md#no-such-section) | docs/engineering.md#no-such-section |
      | [away](docs/no-such-document.md#commands)    | docs/no-such-document.md#commands   |

  Scenario Outline: a pattern, a path of the host and a section that exists are accepted: <citation>
    When a copy of the committed document "CLAUDE.md" also cites "<citation>"
    Then that copy of the document is accepted

    Examples:
      | citation                          |
      | `services/<name>/no-such-file.ts` |
      | `data/sql/*.no-such-extension`    |
      | `gateway/dist/no-such-file.js`    |
      | `node_modules/no-such-package/x`  |
      | `elsewhere/no-such-file.ts`       |
      | `no-such-file.ts`                 |
      | `gateway/src no-such-file.ts`     |
      | [here](#hard-boundaries)          |
      | [a file](docs/engineering.md)     |
      | [a site](https://example.org/x)   |
      | [there](docs/technical-reference.md#what-comes-next) |
