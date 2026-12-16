# Viewer invitations

From a checkout with dependencies and the web adapter’s Chromium installed, run:

```sh
node --import tsx examples/invitations/generate.ts
node --test demo/verify-fixture.test.mjs
```

The generator serves a fictional project on loopback. The owner invites Sage as a Viewer. The same browser test checks the invited role, accepts, and expects **View only**. The baseline also verifies that **Edit project** is disabled. The regression shows **Can edit** and enables editing. Both the initial attempt and one native retry must fail that exact text assertion. Declining the invitation must pass in both runs.

The reporter runs with sync off. The generator prints a temporary directory containing the local bundles and a `candidate` folder, never replacing the reviewed demo. Each run has fresh IDs and timing. Review all candidate metadata and PNGs before changing any pins in `demo/verify-fixture.mjs`. The static example needs only the history and the referenced PNGs, not this app or its server.
