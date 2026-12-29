Feature: The longest wait a timer of Node takes

  # A timer set for more than 2^31 - 1 ms fires after 1 ms (nodejs.org/api/timers.html, setTimeout): a session given one
  # second more would stop as it starts
  Scenario: The longest wait in milliseconds and in whole seconds arms a timer, and one unit more does not
    Then the longest timer is 2147483647 milliseconds and 2147483 whole seconds
    And a request that waits for its answer names 2147483647 milliseconds
    And Node arms 2147483 seconds as they are, and 2147484 seconds as 1 millisecond
