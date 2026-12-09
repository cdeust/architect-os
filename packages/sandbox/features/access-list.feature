Feature: The access lists that let another account into a private directory are read as the platform prints them

  The mode bits of a directory do not tell who else an access list lets in (journal, section 200). The host reads the
  listing of `ls -lde`, or `ls -ld` where `-e` is no option, and where that only marks a `+` it reads the entries with
  `getfacl`. A probe that cannot be read refuses. The rows below play the reading with probes that print what each
  system prints; the real access lists are played in features/infra.

  Scenario Outline: The probe of the access lists is called as the host means it and read as it prints: <probe>
    Then the check of the access lists with "<probe>" gives "<verdict>"

    Examples:
      | probe                                                                                          | verdict               |
      | the real ls                                                                                    | accepted              |
      | a macOS probe that lists an allowing entry                                                     | refused as open       |
      | a macOS probe that lists a deny entry only                                                     | accepted              |
      | a probe without -e that shows none                                                             | accepted              |
      | a probe that fails                                                                             | refused as unreadable |
      | a probe without -e that shows a plus and getfacl that finds no other account                   | accepted              |
      | a probe without -e that shows a plus and getfacl that finds another account that can write     | refused as open       |
      | a probe without -e that shows a plus and getfacl that is absent                                | refused as unreadable |
      | a probe without -e that shows a plus and getfacl that fails                                    | refused as unreadable |

  Scenario Outline: An access list that ls prints is exposing only where it allows: <listing>
    Then the access list read as "<listing>" is "<verdict>"

    Examples:
      | listing                                                        | verdict  |
      | a macOS entry that allows                                      | exposed  |
      | a macOS entry that only denies                                 | harmless |
      | a macOS directory without entry                                | harmless |
      | a macOS deny entry then an allowing entry of another directory | exposed  |

  Scenario Outline: A plus that ls does not explain is left to getfacl: <listing>
    Then the listing read as "<listing>" leaves an access list unread: "<unread>"

    Examples:
      | listing                                  | unread |
      | a Linux mode with a plus                 | yes    |
      | a Linux mode without a plus              | no     |
      | a macOS directory with entries printed   | no     |

  Scenario Outline: A posix access list exposes a directory only where it lets another account in: <list>
    Then the posix access list of "<list>" read for the account 1001 is "<verdict>"

    Examples:
      | list                                                    | verdict  |
      | only the base entries                                   | harmless |
      | the account itself named                                | harmless |
      | another account named on the parent                     | exposed  |
      | another account named on an ancestor that cannot write  | harmless |
      | another account named on an ancestor that can write     | exposed  |
      | another account named whose write the mask removes      | harmless |
      | a named group on an ancestor that can write             | exposed  |
      | a default entry on the parent                           | exposed  |
      | a default entry on an ancestor                          | harmless |
