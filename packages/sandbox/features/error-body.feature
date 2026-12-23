Feature: the body of a refused answer of the upstream, as the relay keeps it (journal 284)
  The relay keeps an error body (status 400 or more) up to 65536 bytes; past them it keeps nothing of it, not even what
  came before the bound. The bytes are kept as they came, and read as UTF-8 once. Each chunk here is given as bytes, in
  order, with no socket between them. Of any other answer it keeps nothing (usage-reader.feature).

  # expected because: « Le relais ne lit un corps d'erreur (statut 400 ou plus) que jusqu'à 65 536 octets » (journal 284) : la borne est comprise
  Scenario Outline: an error body is kept up to 65536 bytes, and none past them: <case>
    When an error body comes in chunks of <first> and <second> bytes of "a"
    Then the body keeps <kept> bytes, and <read>

    Examples:
      | case                    | first | second | kept  | read            |
      | at the bound            | 65535 | 1      | 65536 | reads as a text |
      | one byte over the bound | 65536 | 1      | 0     | is not read     |

  # expected because: « au-delà, il n'en garde rien » (journal 284) : ni le morceau qui passe la borne, ni ceux d'avant
  Scenario: an error body whose last chunk passes the bound keeps neither that chunk nor those before it
    When an error body comes in chunks of 65500 spaces, then '{"type":"error","error":{"type":"invalid_request_error"}}'
    Then the body keeps 0 bytes, and is not read

  # expected because: « au-delà, il n'en garde rien » (journal 284) : tout ce qui précède la borne, pas seulement le premier morceau
  Scenario: an error body that passes the bound after several chunks keeps none of them
    When an error body comes in the chunks "x", '{"type":"error","error":{"type":"invalid_request_error"}}', 60000 spaces, then 6000 spaces
    Then the body keeps 0 bytes, and is not read

  # expected because: le message est coupé « jamais au milieu d'une paire de substitution » (journal 284) : un caractère coupé entre deux morceaux ne l'est pas davantage
  Scenario: a character cut between two chunks is read whole
    When an error body comes as the bytes of "café" cut after byte 4
    Then the body reads "café"

  # expected because: « Rends les octets à l'identique » (relecture de 6536b8f3)
  Scenario: the bytes kept are the bytes that came, an invalid UTF-8 byte included
    When an error body comes as the bytes of "bad x" with its "x" the byte 0xff
    Then the body keeps the bytes that came
