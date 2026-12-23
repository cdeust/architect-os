Feature: a hosted job pays its sessions with the owner's Claude subscription
  Journal 420. The token `claude setup-token` prints lives one year and has no refresh. The trusted launcher of the job
  gives it to the auth proxy of the host: a session holds a token of its own, which the proxy replaces.

  Scenario Outline: The launcher takes a token it can send in one header, and names no other: <token>
    Then the subscription token <token> is <outcome>

    Examples:
      | token        | outcome  |
      | "fixture-1"  | accepted |
      | "a"          | accepted |
      | "!~"         | accepted |
      | ""           | refused  |
      | " fixture"   | refused  |
      | "fixture "   | refused  |
      | "fix ture"   | refused  |
      | "fixture\\n" | refused  |
      | "fixturé"    | refused  |
      | "fixture\u007f" | refused |
      | null         | refused  |

  Scenario Outline: Every tool of a hosted job sends the subscription, whatever Claude mode the host names
    Then the dependencies of "<tool>" carry the subscription of the launcher as a bearer

    Examples:
      | tool        |
      | spec.json   |
      | code.json   |
      | review.json |
