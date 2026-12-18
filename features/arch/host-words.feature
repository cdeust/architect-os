Feature: the check of the words of the host, by the type checker, over the production sources and its fixtures (journal, §287)
  The types `Said`, `Quoted` and `PageLine` keep a value of the step out of the words of the host; this check reads
  every production source of the components with the type checker of TypeScript and refuses the ways around them it
  names. It is a guard of maintenance, not the boundary, which is the exit of Deliver (tools/deliver/features/body.feature).

  It is under features/arch, which the mutation profile leaves out; why is written in cucumber.mjs.

  Rule: outside the layout of the contracts, no source goes around the types of the words of the host that the check names

    Scenario: only the layout of the contracts makes words of the host out of a text
      The type of the words of the host (`Said`) keeps a value out of them: a value enters a line of the host only in a
      code span or a quoted block (`Quoted`, which `textBlock` alone makes), and a free text does not compile there. The
      type checker of TypeScript reads every production source of the components and finds no way around the types
      outside the three files of the contracts that make them: no conversion to a type that carries `Said`, `Quoted` or
      `PageLine`, and none where one is expected (a value between the parts of a template of `say` is one); no value
      typed `any` or `unknown`, or a list or a union that holds one, where one is expected; in a source that
      lays out a page, no conversion to `any` or `never`; no `say`, by any name or namespace, used otherwise than as the
      tag of a template; no `worded`. It reads types, so it sees what a pattern over the text missed (an alias, a namespace, `any` from JSON).

      This check is a guard of maintenance, not the boundary: it keeps an honest change from writing a free text among the
      words of the host. TypeScript does not hold a brand against code that goes around it on purpose, and a list of ways
      around it always misses one more. It does not see a generic function that converts in its body, a type predicate
      or an assertion function that says a text is `Said`, an overload that declares `Said` and returns any text, a
      value converted to `never` in a module that lays out no page and used in one that does, or a way that crosses no
      type at all, such as a value the host prints without a page. The boundary is where the text leaves the host:
      Deliver makes inert every word that ends an issue in the whole title and body it sends to GitHub
      (`tools/deliver/features/body.feature`), whatever wrote them.

      Then the check of the words of the host finds nothing in the production sources, but in "packages/contracts/src/forms.ts, packages/contracts/src/markdown.ts, packages/contracts/src/said.ts"

    Scenario Outline: a source that goes around the types of the words of the host on purpose is not seen: <way>
      The limits of the guard, written down: each source compiles and goes around the types, and the check finds
      nothing in it. The boundary at the exit of Deliver holds what these let through.

      Then the check of the words of the host finds nothing in the sources "<sources>"

      Examples:
        | way                                                         | sources                                          |
        | a generic function that converts in its body                | unseen-generic-cast.ts                           |
        | a type predicate that says a text is Said                   | unseen-predicate.ts                              |
        | an assertion function that says a text is Said              | unseen-assertion.ts                              |
        | an overload that declares Said and returns any text         | unseen-overload.ts                               |
        | a value converted to never in a module that lays out no page | unseen-never-source.ts, unseen-never-page.ts     |

    Scenario Outline: a source that goes around the types of the words of the host is refused: <way>
      Then the check of the words of the host refuses the source "<source>"

      Examples:
        | way                                                  | source                     |
        | a value typed any where a line is expected           | any-value.ts               |
        | a line of a page converted from an object            | page-line-cast.ts          |
        | a line converted inside a list                       | page-line-in-list.ts       |
        | a value converted to never                           | never-cast.ts              |
        | say through a namespace, called as a function        | namespace-say.ts           |
        | say under another name, called as a function         | renamed-say.ts             |
        | a value converted in a template of say               | converted-interpolation.ts |
        | worded on a text                                     | worded-text.ts             |
        | a value converted to never in a list                 | never-in-list.ts           |
        | a value typed any in a list                          | any-in-list.ts             |
        | a line converted to a type written out              | structural-line.ts         |
        | a text converted to the brand under no name         | unnamed-brand.ts           |
