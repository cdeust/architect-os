Feature: the identity a delivery acts under is a requirement of its target (docs/design/journal/213.md)
  A target writes `requires.identity`: "operator", the credential of the host, of which nothing is required and which
  a key left out means too, or the declaration of a GitHub App by its name, never inferred. An application is checked before any push: the one effective push address
  is the https address of the repository, the forge answers for the account `<app>[bot]`, and git is given the token
  the client of the forge takes from the host, by its environment, with no other credential. The schema and its broken
  copies are in packages/sandbox/features/delivery-target.feature; the committed files in target.feature.

  Rule: Forge.identity

    Scenario Outline: the account the forge answers for (<adapter>, <account>)
      Given a delivery forge of the <adapter> adapter
      And the delivery forge answers for the account "<account>"
      Then the delivery forge identity is "<account>"

      Examples:
        | adapter   | account                   |
        | in-memory | aos-livraison-cdeust[bot] |
        | gh        | aos-livraison-cdeust[bot] |
        | in-memory | cdeust                    |
        | gh        | cdeust                    |
        | in-memory | none                      |
        | gh        | none                      |

    Scenario: gh identity asks the GraphQL API for the login of the viewer, and nothing else
      Given a delivery forge of the gh adapter
      And the delivery forge answers for the account "cdeust"
      When I ask the gh forge for the identity
      Then the gh forge was last asked "api graphql -f query=query { viewer { login } }"

    Scenario: gh identity throws an identity error when the program cannot run
      Given a delivery forge over the program "/no-such-gh-binary"
      When I ask the gh forge for the identity
      Then the gh forge failed with "the forge did not answer: identity"

    Scenario Outline: gh identity throws an identity error when the forge answers another shape: <answer>
      Given a delivery forge of the gh adapter
      And the gh forge answers the identity of "" with '<answer>'
      When I ask the gh forge for the identity
      Then the gh forge failed with "the forge did not answer: identity"

      Examples:
        | answer                         |
        | not-json                       |
        | {}                             |
        | {"data":{}}                    |
        | {"data":{"viewer":{}}}         |
        | {"data":{"viewer":{"login":7}}} |

  Rule: the account of an application is its name and "[bot]", and only the https address is pushed with a token

    Scenario Outline: the push addresses "<addresses>" of "cdeust/architect-os" are its https address alone: <https>
      Then the push addresses "<addresses>" are the https address of "cdeust/architect-os" alone: <https>

      Examples:
        | addresses                                                                              | https |
        | https://github.com/cdeust/architect-os                                                 | yes   |
        | https://github.com/cdeust/architect-os.git                                             | yes   |
        | git@github.com:cdeust/architect-os.git                                                 | no    |
        | ssh://git@github.com/cdeust/architect-os.git                                           | no    |
        | https://github.com/cdeust/architect-os.git, https://github.com/cdeust/architect-os.git | no    |
        |                                                                                        | no    |
        | https://github.com/cdeust/other.git                                                    | no    |
        | http://github.com/cdeust/architect-os.git                                              | no    |
        | https://x-access-token:t@github.com/cdeust/architect-os.git                            | no    |

    Scenario: the account the forge must answer for an application
      Then the account of the application "aos-livraison-cdeust" is "aos-livraison-cdeust[bot]"

  Rule: under an application, the forge and the push address are checked before any push

    Scenario: the forge answers for the application: the delivery is made, and its entry names the application
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And the delivery target requires the identity of the application "aos-livraison-cdeust"
      And the forge of the delivery answers for the account "aos-livraison-cdeust[bot]"
      When I deliver "step" until "end"
      Then the delivery calls named "pushAddresses, canonicalName, identity" are:
        """
        pushAddresses
        canonicalName
        identity
        """
      And the delivery entry names the identity '{"app":"aos-livraison-cdeust"}'
      And the delivery forge holds 1 pull request, none a draft
      And the body of the delivery pull request holds "| Identity of the delivery | the GitHub App `aos-livraison-cdeust`, answered for by the forge before any push |"
      And the body of the delivery pull request does not hold "credential of the operator"

    Scenario Outline: the forge answers for <account>, not for the application: stopped before any push
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And the delivery target requires the identity of the application "aos-livraison-cdeust"
      And the forge of the delivery answers for the account "<account>"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "la forge n'agit pas sous l'identité que la cible exige"
      And the delivery acts are:
        """
        """
      And the delivery log holds no entry

      Examples:
        | account                  |
        | cdeust                   |
        | aos-livraison-cdeust     |
        | aos-verdict-cdeust[bot]  |
        | Aos-Livraison-Cdeust[bot] |

    Scenario: the forge does not say whom it answers for: stopped before any push
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And the delivery target requires the identity of the application "aos-livraison-cdeust"
      And the forge of the delivery does not say whom it answers for
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "la forge n'agit pas sous l'identité que la cible exige"
      And the delivery acts are:
        """
        """

    Scenario Outline: under an application, the push address <addresses> is refused before the forge is asked: git would push with a key of the operator
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And the delivery target requires the identity of the application "aos-livraison-cdeust"
      And the forge of the delivery answers for the account "aos-livraison-cdeust[bot]"
      And the delivery remote push addresses are "<addresses>"
      When I deliver "step" until "end"
      Then the delivery stopped at the phase "préalables" because "sous une application, le distant n'est pas l'adresse https du dépôt de la cible"
      And the delivery calls named "identity" are:
        """
        """
      And the delivery acts are:
        """
        """

      Examples:
        | addresses                                    |
        | git@github.com:cdeust/architect-os.git       |
        | ssh://git@github.com/cdeust/architect-os.git |

    Scenario: under the identity of the operator the forge is not asked whom it answers for, whatever it would say
      Given a delivery over the in-memory ports, the commit "h1" ahead of the destination at "p0"
      And the forge of the delivery answers for the account "someone-else"
      And the delivery remote push addresses are "git@github.com:cdeust/architect-os.git"
      When I deliver "step" until "end"
      Then the delivery calls named "identity" are:
        """
        """
      And the delivery entry names the identity '"operator"'
      And the delivery forge holds 1 pull request, none a draft
      And the body of the delivery pull request holds "| Identity of the delivery | `operator` |"
      And the body of the delivery pull request holds "- The delivery acted with the credential of the operator: the forge attributes the work branch and this pull request to the operator, not to an identity of the agent."

  Rule: under an application, git is given the token of the forge by its environment, and no other credential

    Scenario Outline: the token git is given is the one the client of the forge takes from the host: <host> gives <token>
      Given the host of the delivery repository sets "<host>"
      Then the token of the forge the host gives is "<token>"

      Examples:
        | host                               | token |
        | PATH=/bin,GH_TOKEN=a,GITHUB_TOKEN=b | a     |
        | PATH=/bin,GITHUB_TOKEN=b            | b     |
        | PATH=/bin,GH_TOKEN=,GITHUB_TOKEN=b  | b     |
        | PATH=/bin,GH_TOKEN=a,GITHUB_TOKEN=  | a     |
        | PATH=/bin,GH_TOKEN=,GITHUB_TOKEN=   | none  |
        | PATH=/bin                           | none  |
        | PATH=/bin,GH_ENTERPRISE_TOKEN=c     | none  |

    Scenario Outline: the call <method> receives the configuration of the token in its environment, and its command line never holds it
      Given the host of the delivery repository sets "PATH=/bin,GH_TOKEN=secret-token-1"
      And a delivery repository over a git that records its environment and its arguments, with the token of the host for "https://github.com/cdeust/architect-os"
      When I call "<method>" on the delivery repository
      Then every call of the git of the delivery received the configuration:
        """
        credential.helper=
        http.https://github.com/cdeust/architect-os.extraHeader=
        http.https://github.com/cdeust/architect-os.extraHeader=Authorization: Basic eC1hY2Nlc3MtdG9rZW46c2VjcmV0LXRva2VuLTE=
        http.https://github.com/cdeust/architect-os.git.extraHeader=
        http.https://github.com/cdeust/architect-os.git.extraHeader=Authorization: Basic eC1hY2Nlc3MtdG9rZW46c2VjcmV0LXRva2VuLTE=
        """
      And no argument of the git of the delivery holds "secret-token-1" nor "eC1hY2Nlc3MtdG9rZW46c2VjcmV0LXRva2VuLTE="

      Examples:
        | method             |
        | fetch              |
        | push               |
        | deleteRemoteBranch |

    Scenario: without a token credential, git receives no configuration from its environment
      Given the host of the delivery repository sets "PATH=/bin,GH_TOKEN=secret-token-1"
      And a delivery repository over a git that records the names of its environment
      When I call "push" on the delivery repository
      Then every call of the git of the delivery received exactly the names "GH_TOKEN, GIT_ATTR_NOSYSTEM, GIT_NO_REPLACE_OBJECTS, GIT_TERMINAL_PROMPT, LANGUAGE, PATH"

    Scenario: a real git sends the token and nothing the host configured: neither its headers nor its credential helper
      Given a host whose git configuration holds a credential helper, a header for every address and a header for the address of the repository
      And a real delivery repository whose remote is a local http server, with the token "secret-token-2" for its address
      When the real delivery repository fetches from that server
      Then the server received exactly one authorization, the token "secret-token-2" as the password of "x-access-token"

    Scenario: the same git, without the token credential, sends what the host configured, so that the scenario above can fail
      Given a host whose git configuration holds a credential helper, a header for every address and a header for the address of the repository
      And a real delivery repository whose remote is a local http server, without a token
      When the real delivery repository fetches from that server
      Then the server received the two authorizations the host configured

    # expected because: git 2.54.0 ends with 128 for a server that failed and for a repository it does not find
    Scenario: a real git whose server failed: no answer, where the scenarios above, at 404, are a refusal
      Given a host whose git configuration holds a credential helper, a header for every address and a header for the address of the repository
      And a real delivery repository whose remote is a local http server that answers 502
      Then the fetch of the real delivery repository is "unanswered"

  Rule: the command gives git the token only when the target requires an application, and refuses without one

    Scenario: a target that requires an application, on a host that gives no token, is refused before any act
      Given a delivery command over a throwaway repository, the commit "h1" ahead of the destination at "p0"
      And the target description of the delivery command has "requires.identity" set to '{"app":"aos-livraison-cdeust"}'
      And the process of the delivery command has no variable "GH_TOKEN" nor "GITHUB_TOKEN"
      When I run the delivery command with "step"
      Then the delivery command exited 2
      And the delivery command printed nothing on its standard output
      And the delivery command wrote on its standard error:
        """
        architect-os deliver: the target requires the GitHub App aos-livraison-cdeust and the host gives no GH_TOKEN nor GITHUB_TOKEN
        """
      And the remote of the delivery command has no branch "deliver/step"
      And the scripted forge of the delivery command was asked for 0 new pull requests

    Scenario: with a token and a forge that answers for the application, the command delivers, and its git received the token configuration
      Given a delivery command over a throwaway repository, the commit "h1" ahead of the destination at "p0"
      And the target description of the delivery command has "requires.identity" set to '{"app":"aos-livraison-cdeust"}'
      And the process of the delivery command has the variable "GH_TOKEN" set to "secret-token-3"
      And the scripted forge of the delivery command answers for the account "aos-livraison-cdeust[bot]"
      And the git of the delivery command records the configuration its environment gives it
      When I run the delivery command with "step"
      Then the delivery command exited 0
      And the remote of the delivery command holds "deliver/step" at the commit "h1"
      And the scripted forge of the delivery command was asked for 1 new pull requests
      And every fetch and push of the git of the delivery command received 5 configuration entries from its environment
      And every fetch and push of the git of the delivery command received the configuration of the token "secret-token-3" for the https address of its target, entry by entry

    Scenario: under the identity of the operator, a token of the host is left to the client of the forge: git receives no configuration from its environment
      Given a delivery command over a throwaway repository, the commit "h1" ahead of the destination at "p0"
      And the process of the delivery command has the variable "GH_TOKEN" set to "secret-token-3"
      And the git of the delivery command records the configuration its environment gives it
      When I run the delivery command with "step"
      Then the delivery command exited 0
      And the remote of the delivery command holds "deliver/step" at the commit "h1"
      And no call of the git of the delivery command received a configuration from its environment

    Scenario: with a token of another account, the command stops before any push
      Given a delivery command over a throwaway repository, the commit "h1" ahead of the destination at "p0"
      And the target description of the delivery command has "requires.identity" set to '{"app":"aos-livraison-cdeust"}'
      And the process of the delivery command has the variable "GH_TOKEN" set to "secret-token-3"
      And the scripted forge of the delivery command answers for the account "cdeust"
      When I run the delivery command with "step"
      Then the delivery command exited 1
      And the delivery command wrote on its standard error:
        """
        préalables
        stopped at préalables: la forge n'agit pas sous l'identité que la cible exige
        """
      And the remote of the delivery command has no branch "deliver/step"
      And the scripted forge of the delivery command was asked for 0 new pull requests
