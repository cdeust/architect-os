Feature: A signal of the terminal reaches the host, never the commands of its cleanup
  A Ctrl-C and a closed terminal send their signal to every process of the host's group. A removal under way would end
  with it, whatever the host does with its own signal.

  Scenario Outline: A command of the host goes on when "<signal>" reaches the whole group of the host
    When "<signal>" reaches the group of a host that waits for a command
    Then the command ends by itself and the host has what it printed

    Examples:
      | signal |
      | SIGINT |
      | SIGHUP |

  Scenario Outline: A command that "<signal>" ends before its program starts is started again
    Then a command ended by "<signal>" at its birth is started again and gives its answer

    Examples:
      | signal  |
      | SIGINT  |
      | SIGHUP  |
      | SIGTERM |
      | SIGQUIT |

  Scenario: The host alone ends a command, and learns how the others end
    Then the host ends a command that never answers, and has the code, the whole output or the failure of the others
