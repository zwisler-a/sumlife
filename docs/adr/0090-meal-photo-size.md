# ADR-0090: Use a smaller image for meal analysis

- Status: Accepted
- Date: 2026-12-20

## Context

The owner wants to reduce image input to the AI without making small nutrition text harder to read.

## Decision

Limit the longest edge of meal photos to 1024 px before queueing. Both label flows retain the
1600 px default. Preserve aspect ratio, JPEG quality 0.8, the no-upscaling rule and the existing
fallback for files the browser cannot decode. The server limit stays unchanged.

## Consequences

Large meal photos contain about 59% fewer pixels. Fine details may be harder to identify.
Actual token savings depend on provider processing; browser tests verify upload dimensions only.
