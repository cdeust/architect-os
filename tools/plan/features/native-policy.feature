Feature: Native Plan credentials stay with trusted CLI installations
  Scenario: Validate path, ownership and profile policy before provider execution
    Then native drafts reject redirected executables and active Google integrations

  Scenario: A native draft drains bounded output and stops its whole process group
    Then a controlled provider respects its environment, output bound and timeout

  # expected because: journal §492, an answer that no JavaScript text can hold is an answer refused, never the end of the command
  Scenario: A native draft too long for a text is a named failure
    Then a provider that writes 512 MiB fails as an invalid response, and as a failed process when it exits with 3
