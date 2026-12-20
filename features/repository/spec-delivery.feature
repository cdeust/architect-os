Feature: publish the reviewed Spec as one proposal rooted at the accepted intent
  # §361. A trusted job has already checked the three documents with readSpecStage.
  Scenario Outline: the hosted Git writer keeps the validated parent and never replaces an existing proposal
    Then publishing Spec with "<case>" leaves "<result>" on the Git remote

    Examples:
      | case                  | result          |
      | original              | proposal        |
      | advanced outside step | proposal        |
      | lost response         | proposal        |
      | retry                 | proposal        |
      | changed retry         | REF_OCCUPIED    |
      | rejected push         | PUSH_FAILED     |
      | reset step            | BASE_DIVERGED   |
      | raced step            | BASE_MOVED      |
      | occupied proposal     | REF_OCCUPIED    |
      | hard link             | FILE_INVALID    |
      | missing step          | STEP_MISSING    |
      | unrelated step        | BASE_DIVERGED   |
      | changed intent        | BASE_DIVERGED   |
      | reverted intent       | BASE_DIVERGED   |
      | merged change         | BASE_DIVERGED   |
      | folded change         | BASE_DIVERGED   |
      | occupied path         | PATH_OCCUPIED   |
      | executable intent     | PATH_OCCUPIED   |
      | linked intent         | PATH_OCCUPIED   |
      | invalid name          | REF_INVALID     |
      | invalid parent        | REF_INVALID     |
      | missing file          | FILE_INVALID    |
      | extra file            | FILE_INVALID    |
      | extra directory       | FILE_INVALID    |
      | linked file           | FILE_INVALID    |
      | linked folder         | FILE_INVALID    |
      | linked root           | FILE_INVALID    |
      | executable file       | FILE_INVALID    |
      | invalid utf8          | FILE_INVALID    |
      | oversized file        | FILE_INVALID    |
      | missing LF            | FILE_INVALID    |
