Feature: the host compares the bytes it measured to the bytes it attributes a result to
  The input is an ordinary copy. A second, independently prepared copy contains the bytes to compare.
  A report in fixture scratch is not a tested module. A rearranged module under the output directory is.

  Scenario Outline: compare two fixture trees without operating on a running process
    Given two copies of a project with a tracked source, compiled module and configuration
    When the second project copy contains "<difference>"
    Then the evidence comparison of the two project copies says "<verdict>"

    Examples:
      | difference                    | verdict                       |
      | the same bytes and paths      | unchanged                     |
      | a report in fresh scratch     | unchanged                     |
      | another tracked source        | the tested copy changed       |
      | another compiled module       | the tested copy changed       |
      | no configuration              | the tested copy changed       |
      | a further nested built module | the tested copy gained        |
      | a different linked workspace  | the tested copy changed       |
      | different executable bits     | the tested copy changed       |

  Scenario: the compiler output root covers initially empty subdirectories, not the entire workspace
    Given a source tree already containing a package and a top-level module
    When its compiler emits into a new nested output and alongside the top-level source
    Then the measured output roots are the new output directory and the project root

  Scenario: the manifest identifies the bytes, the executable mode, and the link itself
    Given a project with binary data, executable code, links and Git metadata
    Then its evidence includes exactly the file fingerprints and symbolic link targets

  Scenario: selecting a subtree and files reads only the requested observations
    Given a project with binary data, executable code, links and Git metadata
    Then selecting a subtree and one file from its evidence excludes other entries

  Scenario Outline: discover compiled JavaScript output by actual file kind
    Given an input tree with earlier JavaScript and a package directory
    When the compiler also produces the file "<file>"
    Then the new compiler output root is "<root>"

    Examples:
      | file                     | root        |
      | build/output.js          | build       |
      | build/output.mjs         | build       |
      | build/output.cjs         | build       |
      | build/output.jsx         | build       |
      | build/output.mjsx        | build       |
      | build/output.cjsx        | build       |
      | pkg/nested/code.js       | pkg/nested  |
      | earlier.js               | none        |
      | output.js                | .           |
      | build/output.map         | none        |
      | build/output.js.map      | none        |
      | build/output.ts          | none        |
      | build/outputjs           | none        |
      | build/output.jsz         | none        |

  Scenario Outline: compare a copy after an in-place compiler has emitted at the project root
    Given two copies of a project with a tracked source, compiled module and configuration
    When the second copy adds "<file>"
    Then the comparison with the root and dist as compiler outputs says "<verdict>"

    Examples:
      | file                   | verdict                |
      | scratch/report.txt     | unchanged              |
      | scratch/output.mjs     | the tested copy gained |
      | scratch/output.cjs     | the tested copy gained |
      | scratch/output.jsx     | the tested copy gained |
      | scratch/output.mjsx    | the tested copy gained |
      | scratch/output.cjsx    | the tested copy gained |
      | scratch/output.js      | the tested copy gained |
      | scratch/output.ts      | unchanged              |
      | scratch/outputjs       | unchanged              |
      | scratch/output.js.map  | unchanged              |
      | dist/nested/report.txt | the tested copy gained |

  Scenario: compare the declared files without treating fresh scratch as compiler output
    Given two copies of a project with a tracked source, compiled module and configuration
    When the second copy adds "scratch/output.js"
    Then the evidence comparison of the two project copies says "unchanged"

  Scenario: a further file directly in a compiler output directory changes the copy
    Given two copies of a project with a tracked source, compiled module and configuration
    When the second copy adds "dist/compiler-report.txt"
    Then the evidence comparison of the two project copies says "the tested copy gained"

  Scenario Outline: attributing compiler output requires preservation of all input bytes
    Given an input tree with earlier JavaScript and a package directory
    When the post-compilation snapshot "<difference>"
    Then compiler observation "<expected>"

    Examples:
      | difference          | expected                  |
      | preserves inputs    | identifies the new output |
      | changes a source    | refuses the observation   |
      | is missing a source | refuses the observation   |

  Scenario: a pipe is not a finite file whose bytes establish an observation
    Given a copy containing a named pipe instead of a regular document
    Then the manifest cannot establish its evidence and does not read the pipe

  Scenario: a snapshot without files still has the project root
    Given an empty input snapshot
    When the compiler also produces the file "build/nested/main.js"
    Then the new compiler output root is "build"

  Scenario: comparison visits no unrelated fixture directory
    Given two copies of a project with a tracked source, compiled module and configuration
    When the second copy adds "scratch/nested/report.txt"
    Then verification visits only the tracked and emitted directory trees

  Scenario Outline: discovered output roots stop at the nearest established parent directory
    Given an input tree with shared ancestors and a top-level file
    When the compiler also produces the file "<file>"
    Then the new compiler output root is "<root>"

    Examples:
      | file                     | root          |
      | pkg/src/lib/b.js         | pkg/src/lib   |
      | pkg/src/output/n/main.js | pkg/src/output |
      | pkg/other/new/mod.js     | pkg/other     |
      | new/nested/main.js       | new           |
      | top.js                   | .             |

  Scenario: the known directories are precisely the ancestors of ordinary files
    Given an ordinary nested project with shared ancestors and a top-level document
    Then the known directories include the shared ancestors exactly once and none of the file paths
