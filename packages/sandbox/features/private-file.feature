Feature: the one bounded reader of a file the host names (journal, §191)
  readBoundedFile is how every consumer reads a file named by its path: the intent of a delivery, the private files
  of the host (readPrivateText), the files of Spec's planning journal. One descriptor, opened without following a final
  link and without waiting; a regular file the consumer's rule admits; never a byte read past the bound.

  Scenario: a file of exactly the bound is read whole through one descriptor opened without following a link or waiting
    Given a file of 4096 bytes for the bounded reader
    When the bounded reader reads it with a bound of 4096 bytes, watching the descriptor
    Then the bounded reader returned the 4096 bytes of the file
    And the bounded reader opened one descriptor without following a link or waiting, and closed it

  Scenario Outline: the bounded reader refuses by its caller's name and never reads past the bound
    Given a file of 4096 bytes for the bounded reader
    When the bounded reader reads it with a bound of 4096 bytes, watching the descriptor, after "<change>"
    Then the bounded reader refused with "FIXTURE_REFUSED" having read at most 4097 bytes
    And the bounded reader opened one descriptor without following a link or waiting, and closed it

    Examples:
      | change                                      |
      | the file grows to one mebibyte              |
      | the file grows by one byte                  |
      | the size is announced one byte short        |
      | the size is announced one byte long         |
      | the rule of the caller refuses the file     |
      | the path names a directory                  |

  Scenario: the reader of an intent refuses by its own name what is no file
    Given a file of 4096 bytes for the bounded reader
    Then reading the directory "drafts" beside it as an intent is refused with "INTENT_FILE_REFUSED"

  Scenario: a file one byte over the bound is refused before any byte is read
    Given a file of 4097 bytes for the bounded reader
    When the bounded reader reads it with a bound of 4096 bytes, watching the descriptor
    Then the bounded reader refused with "FIXTURE_REFUSED" having read at most 0 bytes

  Scenario Outline: a private file of the host is one of this account that no other account may read or write
    Given a file of 4096 bytes for the bounded reader
    When the private rule of this account judges that file with "<change>"
    Then the private rule answers "<answer>"

    Examples:
      | change                  | answer  |
      | mode 0600               | admits  |
      | mode 0400               | admits  |
      | mode 0640               | refuses |
      | mode 0604               | refuses |
      | mode 0610               | refuses |
      | mode 0601               | refuses |
      | another owner           | refuses |
