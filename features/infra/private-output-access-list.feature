Feature: A private host output refuses a directory that an access list opens to another account

  The mode bits of a directory do not tell who else an access list lets in: on macOS a parent whose entry is
  inheritable gives it to the private directory made under it and to the file made in that (journal, §200). The
  host reads the access list of the private directory and of every directory above it (`requirePrivateOutputs`);
  its reading of a listing, and a probe that fails, are played in tools/plan. These rows give a real access list,
  in the form of the platform (`chmod +a` on macOS, `setfacl` elsewhere), which only a process of the suite can
  do; the unit of tools/plan does not start processes.

  Scenario Outline: The host refuses a private output whose <place> directory has an access list
    Given a private directory in a temporary directory of its own
    When an access list that lets another account write is given to the <place> directory
    Then the check of the private output refuses it as opening the directory to another account

    Examples:
      | place    |
      | private  |
      | ancestor |
