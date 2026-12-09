Feature: A publication (the page of an article that links to a PDF, and whose own text is never the same twice)
  The text of the page changes with every request, a nonce in each answer, so its hash says nothing. What is compared is
  the addresses of the documents it links to, on assets.claude.com, against the list committed in the repository. A
  document is named by the SHA-1 of its bytes: a new edition of the document has a new address, and the old one keeps
  its bytes. The address is matched in the text and never asked.

  Background:
    Given a watch repository on disk holding the register:
      """
      {
        "sources": [
          {
            "id": "playbook",
            "kind": "publication",
            "url": "https://claude.com/resources/articles/p",
            "documents": "tools/watch/documents/playbook.txt",
            "mechanisms": [
              "a.ts",
              "b.ts"
            ],
            "relies": "The pages the bricks cite."
          }
        ]
      }
      """
    And the watch repository on disk holds the file "a.ts" with "x"
    And the watch repository on disk holds the file "b.ts" with "x"

  Rule: a publication never read is behind, and a reading records its documents and nothing else

    Scenario: the reading writes the list of the documents, and the check that follows is up to date
      Given the watch source "https://claude.com/resources/articles/p" answers "<link nonce=\u0022aaa\u0022><a href=\u0022https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf\u0022>PDF</a>"
      When I run watch with the arguments "check"
      Then the watch exit code is 1
      And the watch stdout is:
        """
        veille : 1 sources
        - playbook : en retard, jamais lu
        """
      And the watch repository on disk is unchanged
      When I run watch with the arguments "read playbook"
      Then the watch exit code is 0
      And the watch stdout is:
        """
        lu : playbook
        """
      And the watch repository on disk changed only "tools/watch/documents/playbook.txt"
      And the watch file "tools/watch/documents/playbook.txt" of the repository on disk reads "https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf\n"
      When I run watch with the arguments "check"
      Then the watch exit code is 0
      And the watch stdout is:
        """
        veille : 1 sources
        - playbook : à jour
        """

    Scenario: the reading of a page that links several documents writes them sorted, once each, one per line
      Given the watch source "https://claude.com/resources/articles/p" answers "https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf https://assets.claude.com/0123456789abcdef0123456789abcdef01234567.pdf https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf https://assets.claude.com/0123456789abcdef0123456789abcdef01234567.pdf"
      When I run watch with the arguments "read playbook"
      Then the watch file "tools/watch/documents/playbook.txt" of the repository on disk reads "https://assets.claude.com/0123456789abcdef0123456789abcdef01234567.pdf\nhttps://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf\n"

    Scenario: the register keeps no date nor hash for a publication, the list is its state
      Given the watch source "https://claude.com/resources/articles/p" answers "https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf"
      When I run watch with the arguments "read playbook"
      Then the watch register on disk is byte for byte what it was

    Scenario: the text of the page is kept beside the reading, outside the repository, and nowhere else
      Given the watch source "https://claude.com/resources/articles/p" answers "<p>https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf</p>"
      When I run watch with the arguments "read playbook --keep keep"
      Then the watch keep folder holds only "playbook.txt"
      And the watch keep file "playbook.txt" reads "<p>https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf</p>"

  Rule: the page is up to date while it links to the committed documents, whatever else its text says

    Scenario: a page that is never the same twice
      Given the watch repository on disk holds the file "tools/watch/documents/playbook.txt" with "https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf\n"
      And the watch source "https://claude.com/resources/articles/p" answers "nonce=aaa https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf"
      When I run watch with the arguments "check"
      Then the watch exit code is 0
      Given the watch source "https://claude.com/resources/articles/p" answers "nonce=bbb https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf more text"
      When I run watch with the arguments "check"
      Then the watch exit code is 0
      And the watch stdout is:
        """
        veille : 1 sources
        - playbook : à jour
        """
      And the watch repository on disk is unchanged

    Scenario: a new edition has a new address, and the check names the files that rely on the pages
      Given the watch repository on disk holds the file "tools/watch/documents/playbook.txt" with "https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf\n"
      And the watch source "https://claude.com/resources/articles/p" answers "https://assets.claude.com/0123456789abcdef0123456789abcdef01234567.pdf"
      When I run watch with the arguments "check --keep keep"
      Then the watch exit code is 1
      And the watch stdout is:
        """
        veille : 1 sources
        - playbook : en retard, 1 document ajouté, 1 retiré ; à relire : a.ts, b.ts
            + https://assets.claude.com/0123456789abcdef0123456789abcdef01234567.pdf
            - https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf
        """
      And the watch keep folder does not exist
      And the watch repository on disk is unchanged

    Scenario: a page that links to a second document as well as the committed one
      Given the watch repository on disk holds the file "tools/watch/documents/playbook.txt" with "https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf\n"
      And the watch source "https://claude.com/resources/articles/p" answers "https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf https://assets.claude.com/0123456789abcdef0123456789abcdef01234567.pdf"
      When I run watch with the arguments "check"
      Then the watch exit code is 1
      And the watch output holds "- playbook : en retard, 1 document ajouté, 0 retiré ; à relire : a.ts, b.ts\n"

  Rule: a page that cannot be read, or that links to no document, is unreadable, never up to date and never behind

    Scenario Outline: the ways the page is unreadable
      Given the watch repository on disk holds the file "tools/watch/documents/playbook.txt" with "https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf\n"
      And <given>
      When I run watch with the arguments "check"
      Then the watch exit code is 3
      And the watch stdout is:
        """
        veille : 1 sources
        <line>
        """

      Examples:
        | given                                                                                          | line                                  |
        | the watch source "https://claude.com/resources/articles/p" answers with the status 403         | - playbook : illisible, statut 403    |
        | the watch source "https://claude.com/resources/articles/p" answers with the status 404         | - playbook : illisible, statut 404    |
        | the watch source "https://claude.com/resources/articles/p" answers "nothing to see"            | - playbook : illisible, contenu refusé |
        | the watch source "https://claude.com/resources/articles/p" redirects to "https://example.org/p" | - playbook : illisible, redirection refusée |
        | the watch source "https://claude.com/resources/articles/p" fails with the error "::error::x"   | - playbook : illisible, réseau        |

    Scenario: a reading of a page that links to no document writes nothing
      Given the watch source "https://claude.com/resources/articles/p" answers "https://evil.example/5f640b0ae71b855ddd9989d43952da707f62866f.pdf"
      When I run watch with the arguments "read playbook --keep keep"
      Then the watch exit code is 3
      And the watch stdout is:
        """
        - playbook : illisible, contenu refusé
        """
      And the watch repository on disk is unchanged
      And the watch keep folder does not exist

  Rule: the list committed is read as strictly as the page

    Scenario: a line of the list that is not a document address is not a document committed
      Given the watch repository on disk holds the file "tools/watch/documents/playbook.txt" with "https://evil.example/x.pdf\nhttps://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf\nhttps://assets.claude.com/AAAA.pdf\n"
      And the watch source "https://claude.com/resources/articles/p" answers "https://assets.claude.com/5f640b0ae71b855ddd9989d43952da707f62866f.pdf"
      When I run watch with the arguments "check"
      Then the watch exit code is 0
