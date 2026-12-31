Feature: A conversation the host holds with a model of the Responses API
  The API stores nothing of it: each request gives the model everything again, as it came. What the model publishes as
  its largest input is where the host asks for a compaction, never where it ends a session.

  Scenario: A session can rely on any host of the Responses API
    Then the in-memory host keeps the contract of the host of the Responses API

  Scenario: Each request gives the whole conversation, item by item
    Then a conversation sends what it counted, with every item the model gave before

  Scenario: What the model already answered is compacted once it no longer fits
    Then a conversation compacts at the published figure, by a request of its own

  Scenario: What still does not fit is sent, and the API is the one that refuses it
    Then a conversation never ends on its own size

  Scenario: An answer is read whole, and only when it is complete
    Then the reader of a turn keeps every item and refuses an answer it does not know

  Scenario: The report is the last message, not the comments before it
    Then the final text of an answer is the one of its last message
