Feature: the reason of a refused answer, kept by the proxy and read back for the operator (journal 284)
  The proxy keeps, of an error answer of the upstream, its status, its type, its message bounded to 300 code points and
  quoted, and its request id. A line of the usage journal is data, read with no trust: the operator is shown each field
  only in the form the proxy writes it.

  # expected because: « le error.message de l'amont, borné (par exemple 300 caractères) et cité par la fonction de citation existante du dépôt » (journal 284)
  Scenario Outline: the reason of an error body: <case>
    When I read the reason of the error body '<body>' with the request-id header "<header>" and the credential sent "host-credential"
    Then the reason is:
      """
      <reason>
      """

    Examples:
      | case                                           | body                                                                                                              | header          | reason                                                                |
      | the documented body                            | {"type":"error","error":{"type":"invalid_request_error","message":"credit balance too low"},"request_id":"req_b"} | req_h           | {"error_message":"\\"credit balance too low\\"","request_id":"req_h"} |
      | the id of the body when the header is no id    | {"type":"error","error":{"message":"m"},"request_id":"req_b"}                                                     | a b             | {"error_message":"\\"m\\"","request_id":"req_b"}                      |
      | neither id has the form of one                 | {"type":"error","error":{"message":"m"},"request_id":"req\\u0007"}                                                | -               | {"error_message":"\\"m\\""}                                           |
      | a header id that is the credential sent        | {"error":{"message":"m"},"request_id":"req_b"}                                                                    | host-credential | {"error_message":"\\"m\\"","request_id":"req_b"}                      |
      | a body id that is a credential shape           | {"error":{"message":"m"},"request_id":"<github token>"}                                                           | -               | {"error_message":"\\"m\\""}                                           |
      | a body that is not JSON gives nothing of it    | <html>502</html>                                                                                                  | req_h           | {"request_id":"req_h"}                                                |
      | a JSON body that is not an object              | "text"                                                                                                            | -               | {}                                                                    |
      | a JSON body that is null                       | null                                                                                                              | req_h           | {"request_id":"req_h"}                                                |
      | the credential sent is withheld, never quoted  | {"error":{"message":"bearer host-credential refused"}}                                                            | -               | {"error_message_withheld":"credential"}                               |
      | a credential shape is withheld by its name     | {"error":{"message":"key <github token>"}}                                                                        | -               | {"error_message_withheld":"github-token"}                             |
      | a shape cut by a zero-width character still is | {"error":{"message":"key <anthropic key cut by a zero-width character>"}}                                         | -               | {"error_message_withheld":"anthropic-api-key"}                        |
      | a shape cut by a zero-width character and a combining mark still is | {"error":{"message":"key <github token cut by a zero-width character and a combining mark>"}} | - | {"error_message_withheld":"github-token"} |

  # expected because: « Une seule recherche, sur la citation telle qu'elle sera écrite […] une suite à cheval sur la coupe n'y laisse que 15 caractères au plus » (décision sur 36718894)
  Scenario: a credential is looked for in the quote as it is cut, and in nothing past it
    When I read the reason of an error whose message is 284 times "x" then "Kq7mZ2vXp9LwR4tY", with the credential sent "Kq7mZ2vXp9LwR4tYb8NcJ1hGf6DsA3eU0iOoPkLmNnBbVvCcXxZzQqWwEeRrTtYy"
    Then the reason withholds the message for the credential
    When I read the reason of an error whose message is 284 times "x" then "Kq7mZ2vXp9LwR4tYz", with the credential sent "Kq7mZ2vXp9LwR4tYb8NcJ1hGf6DsA3eU0iOoPkLmNnBbVvCcXxZzQqWwEeRrTtYy"
    Then the reason withholds the message for the credential
    When I read the reason of an error whose message is 285 times "x" then "Kq7mZ2vXp9LwR4tY", with the credential sent "Kq7mZ2vXp9LwR4tYb8NcJ1hGf6DsA3eU0iOoPkLmNnBbVvCcXxZzQqWwEeRrTtYy"
    Then the reason keeps the message 285 times "x" and "Kq7mZ2vXp9LwR4t…", quoted

  # expected because: « un identifiant de 2000 unités reflété au point de code 12 était gardé, et 288 caractères de son préfixe cités » (relecture de ada34f5b) : ses 16 premiers caractères sont dans la fenêtre, quelle que soit sa longueur
  Scenario: a credential of 2000 code units, reflected near the start, is withheld
    When I read the reason of an error whose message is 12 times "a" then a credential sent of 125 times "host-credential-"
    Then the reason withholds the message for the credential

  # expected because: « retiens le message dès qu'il contient une suite d'au moins 16 caractères consécutifs d'un secret, sans tenir compte de la casse » (relecture de ada34f5b) : une session peut envoyer elle-même une partie de son jeton, et l'amont fidèle la reflète
  Scenario Outline: 16 consecutive characters of a credential of the request, in any case, withhold the message; 15 do not: <case>
    When I read the reason of the error body '<body>' with the request-id header "-" and the credential sent "Kq7mZ2vXp9LwR4tYb8NcJ1hGf6DsA3eU0iOoPkLmNnBbVvCcXxZzQqWwEeRrTtYy"
    Then the reason is:
      """
      <reason>
      """

    Examples:
      | case | body | reason |
      | its first 16 characters | {"error":{"message":"model: Kq7mZ2vXp9LwR4tY"}} | {"error_message_withheld":"credential"} |
      | its first 15 characters | {"error":{"message":"model: Kq7mZ2vXp9LwR4t"}} | {"error_message":"\\"model: Kq7mZ2vXp9LwR4t\\""} |
      | its last 40 characters | {"error":{"message":"model: f6DsA3eU0iOoPkLmNnBbVvCcXxZzQqWwEeRrTtYy"}} | {"error_message_withheld":"credential"} |
      | it whole, in four runs of 16 each ended by a combining mark | {"error":{"message":"model: Kq7mZ2vXp9LwR4tY\\u0301b8NcJ1hGf6DsA3eU\\u03010iOoPkLmNnBbVvCc\\u0301XxZzQqWwEeRrTtYy\\u0301"}} | {"error_message_withheld":"credential"} |
      | 16 characters with combining grapheme joiners U+034F between them | {"error":{"message":"model: Kq7m\\u034fZ2vX\\u034fp9Lw\\u034fR4tY"}} | {"error_message_withheld":"credential"} |
      | 16 characters with variation selectors U+FE0F between them | {"error":{"message":"model: Kq7m\\ufe0fZ2vX\\ufe0fp9Lw\\ufe0fR4tY"}} | {"error_message_withheld":"credential"} |
      | 16 characters with Hangul fillers U+3164 between them, ignorable but no mark | {"error":{"message":"model: Kq7m\\u3164Z2vX\\u3164p9Lw\\u3164R4tY"}} | {"error_message_withheld":"credential"} |
      | 16 characters with an Arabic number sign U+0600, a format character but no ignorable | {"error":{"message":"model: Kq7mZ2vX\\u0600p9LwR4tY"}} | {"error_message_withheld":"credential"} |
      | 16 characters from its middle | {"error":{"message":"model: J1hGf6DsA3eU0iOo is unknown"}} | {"error_message_withheld":"credential"} |
      | 15 characters from its middle | {"error":{"message":"model: J1hGf6DsA3eU0iO is unknown"}} | {"error_message":"\\"model: J1hGf6DsA3eU0iO is unknown\\""} |
      | it whole, in lower case | {"error":{"message":"model: kq7mz2vxp9lwr4tyb8ncj1hgf6dsa3eu0ioopklmnnbbvvccxxzzqqwweerrttyy"}} | {"error_message_withheld":"credential"} |
      | it whole, in upper case | {"error":{"message":"model: KQ7MZ2VXP9LWR4TYB8NCJ1HGF6DSA3EU0IOOPKLMNNBBVVCCXXZZQQWWEERRTTYY"}} | {"error_message_withheld":"credential"} |
      | 16 characters, its i written as a dotless i | {"error":{"message":"model: J1hGf6DsA3eU0\\u0131Oo"}} | {"error_message_withheld":"credential"} |
      | 16 characters cut by a zero-width character | {"error":{"message":"model: Kq7mZ2vX\\u200bp9LwR4tY"}} | {"error_message_withheld":"credential"} |
      | 16 characters cut by a control character U+0001 | {"error":{"message":"model: Kq7mZ2vX\\u0001p9LwR4tY"}} | {"error_message_withheld":"credential"} |
      | 16 characters cut by a private-use character U+E000 | {"error":{"message":"model: Kq7mZ2vX\\ue000p9LwR4tY"}} | {"error_message_withheld":"credential"} |
      | 16 characters as the request id of the body | {"error":{"message":"m"},"request_id":"Kq7mZ2vXp9LwR4tY"} | {"error_message":"\\"m\\""} |
      | a credit refusal of the API | {"error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."}} | {"error_message":"\\"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.\\""} |
      | a model the API does not know | {"error":{"type":"not_found_error","message":"model: claude-opus-5-5"}} | {"error_message":"\\"model: claude-opus-5-5\\""} |
      | an API key the API refuses | {"error":{"type":"authentication_error","message":"invalid x-api-key"}} | {"error_message":"\\"invalid x-api-key\\""} |
      | groups of 8 split by spaces, a limit (journal 284) | {"error":{"message":"model: Kq7mZ2vX p9LwR4tY b8NcJ1hG"}} | {"error_message":"\\"model: Kq7mZ2vX p9LwR4tY b8NcJ1hG\\""} |

  # expected because: « la décision porte sur ce qui sort. Teste aussi la citation telle qu'elle est coupée » (relecture de cc89cace) : une marque combinante au 301ᵉ point de code se compose par NFKC avec le 300ᵉ et casse la suite lue, pas la suite citée
  Scenario: 16 characters of a credential that end the quote, then a combining mark it cuts, withhold the message
    When I read the reason of an error whose message is 284 times "x" then the JSON string '"0123456789abcdee\u0301tail"', with the credential sent "0123456789abcdeeffffffffffffffff0123456789abcdef0123456789abcdef"
    Then the reason withholds the message for the credential

  # expected because: « NFKC compose : le résultat dépend des caractères voisins […] On arrête de chercher sur un texte composé » (décision sur 36718894) : chaque caractère se plie seul
  Scenario Outline: 16 characters of a credential and a combining mark, with no cut, withhold the message: <case>
    When I read the reason of an error whose message is 0 times "x" then the JSON string '<message>', with the credential sent "0123456789abcdeeffffffffffffffff0123456789abcdef0123456789abcdef"
    Then the reason withholds the message for the credential

    Examples:
      | case                                                             | message                            |
      | the mark right after them, never composed with them              | "0123456789abcdee\u0301tail"       |
      | a zero-width character, then the mark, never composed with them  | "0123456789abcdee\u200b\u0301tail" |
      | the mark inside them, removed                                    | "0123456789ab\u0301cdee"           |

  # expected because: « NFKD n'a aucun témoin […] Ajoute un scénario en pleine chasse […] et un avec é précomposé » ; « ẞ (U+1E9E) n'est pas plié par toUpperCase » (relecture de 6d4bc3f1) : chaque forme d'un caractère se lit comme lui
  Scenario Outline: 16 characters of a credential written in other forms of their characters withhold the message: <case>
    When I read the reason of an error whose message is 0 times "x" then the JSON string '<message>', with the credential sent "<credential>"
    Then the reason withholds the message for the credential

    Examples:
      | case                                    | message                     | credential |
      | in full width                           | "\uff2b\uff51\uff17\uff4d\uff3a\uff12\uff56\uff38\uff50\uff19\uff2c\uff57\uff32\uff14\uff54\uff39" | Kq7mZ2vXp9LwR4tYb8NcJ1hGf6DsA3eU0iOoPkLmNnBbVvCcXxZzQqWwEeRrTtYy |
      | with a precomposed é for its e          | "J1hGf6DsA3\u00e9U0iOo"     | Kq7mZ2vXp9LwR4tYb8NcJ1hGf6DsA3eU0iOoPkLmNnBbVvCcXxZzQqWwEeRrTtYy |
      | with a capital sharp s ẞ for its ss     | "Kq7mZ2vX\u1e9ep9LwR4tY"    | Kq7mZ2vXssp9LwR4tYb8NcJ1hGf6DsA3 |

  Scenario: a message exactly at the bound is kept whole; one code point over is cut, then marked
    When I read the reason of an error whose message is 300 times "a"
    Then the reason keeps the message 300 times "a" and "", quoted
    When I read the reason of an error whose message is 301 times "a"
    Then the reason keeps the message 300 times "a" and "…", quoted

  Scenario: a quote over the bound in a line of the usage journal is unreadable
    When I read the refusals of a usage line whose message is the quote of 302 times "a"
    Then the refusals are 1, the last read '400 no error type error_message unreadable no request-id'

  # expected because: « une copie cassée à chaque nouvelle frontière » (journal 284) : chaque forme admise l'est jusqu'à sa borne, pas un point de code au-delà
  Scenario: the reader admits each form of a field up to its bound, and not one code point over
    Then a usage line whose request_id is 1 times "r" reads "400 no error type no error message request-id <value>"
    And a usage line whose request_id is 128 times "r" reads "400 no error type no error message request-id <value>"
    And a usage line whose request_id is 129 times "r" reads "400 no error type no error message request_id unreadable"
    And a usage line whose request_id is 0 times "r" reads "400 no error type no error message request_id unreadable"
    And a usage line whose request_id is 1 times "Req-0_z9" reads "400 no error type no error message request-id <value>"
    And a usage line whose error_type is 1 times "x" reads "400 <value> no error message no request-id"
    And a usage line whose error_type is 64 times "x" reads "400 <value> no error message no request-id"
    And a usage line whose error_type is 65 times "x" reads "400 error_type unreadable no error message no request-id"
    And a usage line whose error_type is 1 times "a9_z" reads "400 <value> no error message no request-id"
    And a usage line whose error_message_withheld is 1 times "a" reads "400 no error type message withheld: it carries a credential shape (<value>) no request-id"
    And a usage line whose error_message_withheld is 64 times "a" reads "400 no error type message withheld: it carries a credential shape (<value>) no request-id"
    And a usage line whose error_message_withheld is 65 times "a" reads "400 no error type error_message_withheld unreadable no request-id"

  # expected because: « Même chose pour le type avec la borne 64 » (relecture de cc89cace) : le type est décidé sur ce qui est cité
  Scenario: 16 characters of a credential that end a type at its bound, then a combining mark it cuts, keep no type
    Then the error type of 48 times "x" then the JSON string '"0123456789abcdee\u0301"', with the credential sent "0123456789abcdeeffffffffffffffff0123456789abcdef0123456789abcdef", is absent
    And the error type of 0 times "x" then the JSON string '"0123456789abcdee\u200b\u0301"', with the credential sent "0123456789abcdeeffffffffffffffff0123456789abcdef0123456789abcdef", is absent

  Scenario: an error type of any form but an identifier is bounded to 64 code points and quoted
    Then the error type of '{"error":{"type":"invalid_request_error"}}' is "invalid_request_error"
    And the error type of '{"error":{"type":"Bad\\u202eType"}}' is '"Bad\\u202eType"'
    And the error type of a type of 65 times "x" is 64 times "x" then "…", quoted
    And the error type of '{"error":{"type":7}}' is absent
    And the error type of '{"error":{"type":"key <github token>"}}' is absent
    And the error type of '{"error":{"type":"Kq7mZ2vXp9LwR4tY"}}' with the credential sent "Kq7mZ2vXp9LwR4tYb8NcJ1hGf6DsA3eU0iOoPkLmNnBbVvCcXxZzQqWwEeRrTtYy" is absent
    And the error type of '{"error":{"type":"Kq7mZ2vXp9LwR4t"}}' with the credential sent "Kq7mZ2vXp9LwR4tYb8NcJ1hGf6DsA3eU0iOoPkLmNnBbVvCcXxZzQqWwEeRrTtYy" is '"Kq7mZ2vXp9LwR4t"'

  # expected because: « Un type qui porte un identifiant de la requête ou une forme d'identifiant n'est pas gardé » (journal 284) : la forme d'un identifiant n'en dispense pas
  Scenario: an error type in the form of an identifier is not kept when it carries 16 characters of a credential
    Then the error type of '{"error":{"type":"kq7mz2vxp9lwr4ty"}}' with the credential sent "Kq7mZ2vXp9LwR4tYb8NcJ1hGf6DsA3eU0iOoPkLmNnBbVvCcXxZzQqWwEeRrTtYy" is absent
    And the error type of '{"error":{"type":"kq7mz2vxp9lwr4t"}}' with the credential sent "Kq7mZ2vXp9LwR4tYb8NcJ1hGf6DsA3eU0iOoPkLmNnBbVvCcXxZzQqWwEeRrTtYy" is "kq7mz2vxp9lwr4t"

  # expected because: « `modelOf` écrit le `model` de la réponse dans le journal d'usage, brut, sans borne, sans `quoted` et sans recherche d'identifiant » (relecture de 6536b8f3) : le modèle passe par le même traitement que les autres textes de l'amont
  Scenario Outline: the model of an answer is kept as a model name of the contracts, any other text quoted, none when it carries a credential: <case>
    Then the model of the answer '<answer>', with the credential sent "Kq7mZ2vXp9LwR4tYb8NcJ1hGf6DsA3eU0iOoPkLmNnBbVvCcXxZzQqWwEeRrTtYy", is kept as '<kept>'

    Examples:
      | case                                                  | answer                                   | kept                                  |
      | a model of the API                                    | {"model":"claude-opus-5-5"}              | {"model":"claude-opus-5-5"}           |
      | a model name with a dot and a colon                   | {"model":"us.anthropic.claude-fable-5-2:0"} | {"model":"us.anthropic.claude-fable-5-2:0"} |
      | a model name of one character                         | {"model":"m"}                            | {"model":"m"}                         |
      | a model name that begins with a digit                 | {"model":"4o"}                           | {"model":"4o"}                        |
      | a model name with an underscore                       | {"model":"model_x"}                      | {"model":"model_x"}                   |
      | a name in capitals is no model name                   | {"model":"Claude-Opus"}                  | {"model":"\u0022Claude-Opus\u0022"}   |
      | an answer that names no model                         | {"usage":{"input_tokens":1}}             | {}                                    |
      | a model that is no string                             | {"model":5}                              | {}                                    |
      | a model of another form is quoted                     | {"model":"claude opus 5"}                | {"model":"\u0022claude opus 5\u0022"} |
      | 16 characters of the credential sent                  | {"model":"Kq7mZ2vXp9LwR4tY"}             | {}                                    |
      | 16 characters of the credential sent, as an identifier | {"model":"kq7mz2vxp9lwr4ty"}            | {}                                    |
      | 15 characters of the credential sent                  | {"model":"kq7mz2vxp9lwr4t"}              | {"model":"kq7mz2vxp9lwr4t"}           |
      | a credential shape                                    | {"model":"<github token>"}               | {}                                    |

  Scenario: a model name is kept as it is up to 128 code points, searched whole, and cut and quoted past them
    Then the model of 128 times "a" is kept as it is
    And the model of 129 times "a" is kept as 128 times "a" then "…", quoted
    And the model of 112 times "a" then "kq7mz2vxp9lwr4ty", with the credential sent "Kq7mZ2vXp9LwR4tYb8NcJ1hGf6DsA3eU0iOoPkLmNnBbVvCcXxZzQqWwEeRrTtYy", is not kept

  # expected because: « une copie cassée à chaque nouvelle frontière » (journal 284) : une ligne forgée du journal d'usage n'atteint jamais le terminal brute
  Scenario Outline: what the operator reads of a line of the usage journal: <case>
    When I read the refusals of the usage lines:
      """
      <line>
      """
    Then the refusals are <count>, the last read '<text>'

    Examples:
      | case                                           | line                                                                                                     | count | text                                                                                                   |
      | a refusal the proxy wrote                      | {"status":400,"error_type":"invalid_request_error","error_message":"\\"too low\\"","request_id":"req_1"} | 1     | 400 invalid_request_error "too low" request-id req_1                                                   |
      | a withheld message                             | {"status":401,"error_type":"authentication_error","error_message_withheld":"anthropic-key"}              | 1     | 401 authentication_error message withheld: it carries a credential shape (anthropic-key) no request-id |
      | a raw message is never shown                   | {"status":400,"error_message":"\\u001b[2J raw"}                                                          | 1     | 400 no error type error_message unreadable no request-id                                               |
      | a quote that is not the proxy's own            | {"status":400,"error_message":"\\"\\u001b[2J\\""}                                                        | 1     | 400 no error type error_message unreadable no request-id                                               |
      | a message that is no string                    | {"status":400,"error_message":5}                                                                         | 1     | 400 no error type error_message unreadable no request-id                                               |
      | a raw type and a hostile request id            | {"status":500,"error_type":"x\\u202ey","request_id":"req\\nSPEC_OK"}                                     | 1     | 500 error_type unreadable no error message request_id unreadable                                       |
      | a hostile withheld name                        | {"status":401,"error_message_withheld":"\\u001b[0m"}                                                     | 1     | 401 no error type error_message_withheld unreadable no request-id                                      |
      | values of no string where the proxy writes one | {"status":400,"error_type":true,"error_message_withheld":true,"request_id":5}                            | 1     | 400 error_type unreadable error_message_withheld unreadable request_id unreadable                      |
      | a message that is JSON but no quoted string    | {"status":400,"error_message":"5"}                                                                       | 1     | 400 no error type error_message unreadable no request-id                                               |
      | a withheld name that goes on past its form     | {"status":401,"error_message_withheld":"ab\\u001b"}                                                      | 1     | 401 no error type error_message_withheld unreadable no request-id                                      |
      | a quote JSON reads that the proxy writes otherwise | {"status":400,"error_message":"\\"\\u202eevil\\""}                                                 | 1     | 400 no error type error_message unreadable no request-id                                               |
      | a type quote JSON reads that the proxy writes otherwise | {"status":400,"error_type":"\\"\\u202eevil\\""}                                              | 1     | 400 error_type unreadable no error message no request-id                                               |

  Scenario Outline: a line that is no refusal is not counted: <case>
    When I read the refusals of the usage lines:
      """
      <line>
      """
    Then no refusal is counted

    Examples:
      | case                           | line                                            |
      | an answer                      | {"status":200,"model":"m"}                      |
      | a status in text               | {"status":"400"}                                |
      | a fractional status            | {"status":400.5}                                |
      | no status                      | {"error_type":"api_error"}                      |
      | not JSON                       | 400 invalid_request_error                       |
      | an array                       | [{"status":400}]                                |
      | null                           | null                                            |
      | the proxy's own policy refusal | {"status":403,"error_type":"refused_by_policy"} |

  Scenario: the refusals of several lines are counted, and the last is the one named
    When I read the refusals of the usage lines:
      """
      {"status":529,"error_type":"overloaded_error"}
      {"status":200,"model":"m"}
      {"status":400,"error_type":"invalid_request_error","request_id":"req_2"}
      """
    Then the operator reads "2 answers of this command refused; the last: 400 invalid_request_error no error message request-id req_2"

  Scenario: one refusal is said in the singular, and no refusal says nothing
    When I read the refusals of the usage lines:
      """
      {"status":529,"error_type":"overloaded_error"}
      """
    Then the operator reads "1 answer of this command refused; the last: 529 overloaded_error no error message no request-id"
    When I read the refusals of the usage lines:
      """
      {"status":200}
      """
    Then the operator reads nothing
