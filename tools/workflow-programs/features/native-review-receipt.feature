Feature: A native provider review has a mandatory signed receipt for the complete input
  The future resolver must verify the approved provider, exact head and complete observed sessions. These are offline
  verification fixtures; no signer or model is invoked.

  Scenario Outline: Provider receipt verifies only its exact bound subject and evidence
    Then the native review receipt fixture "<case>" is decided without a fallback

    Examples:
      | case |
      | approve |
      | block |
      | gemini |
      | no signature |
      | foreign provider |
      | wrong head |
      | wrong pr |
      | wrong attempt |
      | wrong signer |
      | wrong kind |
      | incomplete |
      | wrong model |
      | duplicate session |
      | missing part |
      | wrong input |
      | wrong tally |
      | unobserved receipt |
      | wrong policy |
      | approve with blocker |
      | same builder |
      | conflicting receipt |
      | verifier refusal |
      | cut approval |
      | cut block |
      | declared block |
