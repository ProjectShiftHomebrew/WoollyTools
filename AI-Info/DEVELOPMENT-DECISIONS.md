# Development decisions

## Keep format support explicit

The browser tools support documented subsets of their file formats. They
preserve or report unsupported data rather than guessing at its structure.
Descriptions identify extract-only, read-only, and editable workflows
separately.

## Keep browser work local where practical

Standalone editor operations run in the browser and keep selected files on
the user's device. Operations that require server-side extraction, audio
conversion, or private storage are not part of the single-file offline
edition.

## Separate source from the offline release

The editor source is maintained on named source branches. The `release/1.0.0`
branch contains the self-contained offline HTML build and distribution
notices, not the portal website or editor source trees. The offline file
disables network access and bundles its browser runtime dependencies.

## Do not redistribute unlicensed upstream projects

Only WoollyTools browser-port code and third-party material with documented
redistribution terms are included in the source branches. Supplied desktop
source archives without a redistribution license and game files are not
included.

## Keep rebuilds loss-aware

Where an editor rebuilds a container, it creates a new output rather than
silently overwriting the input. Format-specific limitations and unconverted
content are reported to the user.
