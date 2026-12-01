Feature: A receipt the gate cannot write whole leaves no temporary file behind
  `Workspace.replace` of tools/test-gate writes a receipt to a temporary file it creates exclusively, then renames it
  over the receipt. A write that fails after the open (a file size limit, a full disk) must remove that temporary file,
  or every later call of the same process finds its name taken. The limit needs a process of its own, started under
  `ulimit -f`, so the scenario lives here and not in tools/test-gate, whose steps start no process.

  Scenario: the workspace that cannot write the whole temporary receipt keeps the old one and leaves no temporary file
    Then the workspace under a file size limit fails to replace a receipt with "EFBIG", then replaces it, leaving the old receipt whole and no temporary file
