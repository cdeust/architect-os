Feature: the shapes of a credential the repository recognises, in one module
  `findCredential` (src/credential-shapes.ts) names the first shape of a credential a text holds, as it reads: format
  characters removed, compatibility forms folded. The shapes are those of the guard of the comments of the CI review
  (.github/claude-review/comment-guard.py): the keys and OAuth tokens of the Claude Console, and GitHub tokens.

  Scenario Outline: a credential is found, and named: <case>
    Then the text "<text>" holds the credential "<name>"

    Examples:
      | case                                     | text                                              | name                      |
      | an OAuth token of the subscription       | export TOKEN=sk-ant-oat01-abcdefgh                | anthropic-oauth-token     |
      | an API key                               | key: sk-ant-api03-ab-cd_efgh                      | anthropic-api-key         |
      | another key of the Console               | sk-ant-admin01-abcdefgh                           | anthropic-key             |
      | an OAuth prefix with one digit           | sk-ant-oat1-abcdefgh                              | anthropic-key             |
      | an OAuth token one character short       | sk-ant-oat01-abcdefg                              | anthropic-key             |
      | an API key one character short           | sk-ant-api03-abcdefg                              | anthropic-key             |
      | a key whose body has a dash first        | sk-ant--abcdefg                                   | anthropic-key             |
      | a key whose body has an underscore first | sk-ant-_abcdefg                                   | anthropic-key             |
      | a personal token of GitHub               | ghp_abcdefghij0123456789                          | github-token              |
      | an OAuth token of GitHub                 | gho_ABCDEFGHIJ0123456789                          | github-token              |
      | a token of a GitHub app                  | ghs_abcdefghij0123456789                          | github-token              |
      | a user token of a GitHub app             | ghu_abcdefghij0123456789                          | github-token              |
      | a refresh token of GitHub                | ghr_abcdefghij0123456789                          | github-token              |
      | a fine-grained token of GitHub           | github_pat_abc_defghij0123456789                  | github-fine-grained-token |
      | a key cut by a zero width space          | sk-ant-\u200babcdefgh                            | anthropic-key             |
      | a prefix cut by a zero width space       | sk-\u200bant-abcdefgh                            | anthropic-key             |
      | a key in full width letters              | \uff53\uff4b-ant-abcdefgh                        | anthropic-key             |

  Scenario Outline: a text without a credential holds none: <case>
    Then the text "<text>" holds no credential

    Examples:
      | case                                 | text                                 |
      | prose                                | the key is in the vault              |
      | a Console prefix with seven after it | sk-ant-abcdefg                       |
      | a Console prefix cut by a sign       | sk-ant-abc!defgh                     |
      | a GitHub token one character short   | ghp_abcdefghij012345678              |
      | another GitHub prefix                | ghx_abcdefghij0123456789             |
      | a GitHub token with an underscore    | ghp_abcdefghij_123456789             |
      | a fine-grained token one short       | github_pat_abcdefghij012345678       |
      | an empty text                        |                                      |
