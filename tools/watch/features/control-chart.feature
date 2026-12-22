Feature: The control chart of the bands (journal §406): a rolling baseline and the Western Electric zone tests
  A series lists one day after another, refused/judged commits, `-` for a day nothing was judged. The expected
  distances were computed by a separate program from the definition (mean, deviation of a sample), not by this code.

  Scenario Outline: the last day of a series: <what>
    When the chart reads the series "<series>" against 30 days of at least 3 points
    Then its last reading is "<reading>"

    Examples:
      | what                                           | series                  | reading                                                                                               |
      | too few points                                 | 0/4 1/4 4/4             | insufficient history, 2 points                                                                        |
      | one deviation exactly is inside the band       | 0/4 1/4 2/4 2/4         | distance 1.0000, none:                                                                                |
      | two deviations exactly are not beyond two      | 0/4 1/4 2/4 3/4         | distance 2.0000, 1sigma: latest-beyond-1-sigma                                                        |
      | three deviations exactly are not beyond three  | 0/4 1/4 2/4 4/4         | distance 3.0000, 2sigma: latest-beyond-2-sigma latest-beyond-1-sigma                                  |
      | a baseline that never moved, and a day like it | 1/4 1/4 1/4 1/4         | flat baseline at 0.25, not left                                                                       |
      | a baseline that never moved, and a worse day   | 1/4 1/4 1/4 2/4         | flat baseline at 0.25, left                                                                           |
      | a baseline that never moved, and a better day  | 1/4 1/4 1/4 0/4         | flat baseline at 0.25, not left                                                                       |
      | equal rates over different counts              | 1/4 2/8 3/12 2/4        | flat baseline at 0.25, left                                                                           |
      | days without a measure are no points           | 0/4 - 1/4 - 2/4 - - 4/4 | distance 3.0000, 2sigma: latest-beyond-2-sigma latest-beyond-1-sigma                                  |

  Scenario Outline: after 20 days that alternate 0 and 20 refusals of 100: <what>
    When the chart reads 20 days alternating "0/100 20/100", then "<series>"
    Then its last reading is "<reading>"

    Examples:
      | what                                              | series                                                         | reading                                                                                      |
      | a better day is no signal                         | 0/100                                                          | distance -0.9747, none:                                                                      |
      | beyond one deviation                              | 21/100                                                         | distance 1.0721, 1sigma: latest-beyond-1-sigma                                               |
      | beyond two deviations                             | 31/100                                                         | distance 2.0468, 2sigma: latest-beyond-2-sigma latest-beyond-1-sigma                         |
      | beyond three deviations                           | 41/100                                                         | distance 3.0215, 3sigma: 1-beyond-3-sigma latest-beyond-2-sigma latest-beyond-1-sigma        |
      | two of three beyond two, the last among them      | 32/100 5/100 34/100                                            | distance 2.1306, 2sigma: 2-of-3-beyond-2-sigma latest-beyond-2-sigma latest-beyond-1-sigma   |
      | two of three beyond two, and a last day inside    | 32/100 34/100 5/100                                            | distance -0.5969, none:                                                                      |
      | two of four beyond two                            | 32/100 5/100 5/100 34/100                                      | distance 2.1903, 2sigma: latest-beyond-2-sigma latest-beyond-1-sigma                         |
      | four of five beyond one: a drift                  | 24/100 24/100 5/100 26/100 27/100                              | distance 1.4434, 2sigma: 4-of-5-beyond-1-sigma latest-beyond-1-sigma                         |
      | three of five beyond one                          | 24/100 5/100 5/100 26/100 27/100                               | distance 1.5552, 1sigma: latest-beyond-1-sigma                                               |
      | four of six beyond one                            | 24/100 5/100 24/100 5/100 26/100 27/100                        | distance 1.4879, 1sigma: latest-beyond-1-sigma                                               |
      | eight days above the centre: a drift              | 14/100 14/100 14/100 14/100 14/100 14/100 14/100 14/100        | distance 0.3310, 2sigma: 8-above-centre                                                      |
      | seven days above the centre                       | 14/100 14/100 14/100 14/100 14/100 14/100 14/100               | distance 0.3378, none:                                                                       |
      | a day below breaks the eight                      | 14/100 14/100 14/100 14/100 5/100 14/100 14/100 14/100 14/100  | distance 0.3589, none:                                                                       |

  Scenario: a point without a distance keeps its place among the last three
    The fourth point is 8.08 deviations above its baseline. The fifth has too few days behind it: no distance. The last,
    at 2.89, comes three points after the fourth: they are not two of three.
    When the chart reads the series "0/10 1/10 - 0/10 5/10 - 1/10 1/10 9/10" against 4 days of at least 3 points
    Then its last reading is "distance 2.8868, 2sigma: latest-beyond-2-sigma latest-beyond-1-sigma"

  Scenario: a day is not in its own baseline, and the thirtieth day before it is the last one in
    When the chart reads the series "4/4 0/4 1/4 2/4 1/4" against 4 days of at least 3 points
    Then its last reading is "distance -0.4392, none:"
    When the chart reads the series "4/4 0/4 1/4 2/4 1/4" against 3 days of at least 3 points
    Then its last reading is "distance 0.0000, none:"

  Scenario: the breaches of a history, the highest tier first, then the oldest
    A day that enters 2 sigma from below, or 3 sigma from anything, opens one. Staying, or coming down from 3, does not.
    Then readings of these tiers open these breaches from "2026-03-03" on:
      | tiers from 2026-03-01                    | breaches                                              |
      | none none none 1sigma                    |                                                       |
      | none none 2sigma 2sigma 2sigma           | m-2026-03-03-2sigma                                   |
      | none none 1sigma 2sigma none 2sigma      | m-2026-03-04-2sigma m-2026-03-06-2sigma               |
      | none none 2sigma 3sigma 3sigma           | m-2026-03-04-3sigma m-2026-03-03-2sigma               |
      | none none 3sigma 2sigma 1sigma           | m-2026-03-03-3sigma                                   |
      | none none 2sigma none 3sigma none 3sigma | m-2026-03-05-3sigma m-2026-03-07-3sigma m-2026-03-03-2sigma |
      | none 2sigma 2sigma none 2sigma           | m-2026-03-05-2sigma                                   |
      | none none unread 2sigma                  | m-2026-03-04-2sigma                                   |
      | 2sigma                                   |                                                       |
