Feature: The free space of a runtime admission (domain: integer arithmetic)
  A sample counts the blocks available to an unprivileged caller, in their unit; its bytes are their product, as an
  integer.

  Scenario Outline: a runtime sample of <blocks> blocks of <unit> bytes holds <bytes> available bytes
    When a runtime space sample of "<blocks>" blocks of "<unit>" bytes is observed
    Then the runtime space observation holds "<bytes>" available bytes on its device

    Examples:
      | blocks           | unit | bytes               |
      | 10               | 4096 | 40960               |
      | 3                | 512  | 1536                |
      | 0                | 4096 | 0                   |
      | 7                | 1    | 7                   |
      | 2251799813685249 | 4096 | 9223372036854779904 |

  Scenario Outline: a runtime sample of <blocks> blocks of <unit> bytes proves nothing
    When a runtime space sample of "<blocks>" blocks of "<unit>" bytes is observed
    Then the runtime space observation is none

    Examples:
      | blocks | unit |
      | 10     | 0    |
      | 10     | -1   |
      | -1     | 4096 |
